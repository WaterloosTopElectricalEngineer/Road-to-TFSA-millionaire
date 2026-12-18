"""Fetch official filings, keep incremental state, and atomically publish a snapshot."""
import argparse
import fcntl
import json
import os
import re
import sys
import subprocess
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from .analytics import event_returns, dashboard_gains, eastern_day, metrics
from .marketparquet import free_prices
from .public_snapshot import SOURCE, public_rows
from .providers import alpaca_prices, csv_prices, house_index, parse_date, parse_house, pdf, roster, TICKER

DEFAULT_OUTPUT = Path('frontend/public/data/snapshot.json')


def read(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False))
    temporary.replace(path)


def normalize(filings, replacements):
    """Preserve legitimate repeated rows inside one filing. Review ambiguous changes."""
    output = []
    fingerprints = set()
    for doc, rows in sorted(filings.items(), key=lambda item: (item[1][0]['filed'] if item[1] else '', item[0])):
        if doc in replacements and filings.get(replacements[doc]) and all(row['amendment'] == 'new' for row in filings[replacements[doc]]):
            continue
        found = set()
        for row in rows:
            if row['amendment'] != 'new':
                continue
            fields = (row['member'], row['ticker'] or row['company'].casefold(), row['trade'],
                      row['action'], row['low'], row['high'], row['owner'])
            if fields not in fingerprints:
                output.append(row)
            found.add(fields)
        fingerprints.update(found)
    return output


def update(args):
    now = datetime.now(timezone.utc).isoformat(timespec='seconds')
    asof = datetime.fromisoformat(now).astimezone(ZoneInfo('America/New_York')).date().isoformat()
    args.state.mkdir(parents=True, exist_ok=True)
    state = args.state / 'filings.json'
    previous = read(args.output, None)
    filings = read(state, {})
    replacements = read(args.amendments, {})
    cache = args.state / 'pdf'
    cache.mkdir(exist_ok=True)
    failures = []
    try:
        history = []
        provider, generated, last_check = 'U.S. House Clerk', None, None
        if args.source == 'public':
            previous_rows = read(args.state / 'public-observations.json', [])
            rows, generated, reviewed, last_check = public_rows(args.state / 'public', args.years,
                                                                roster(), now, previous_rows)
            if previous and previous.get('provider') == SOURCE and previous.get('sourceGenerated', '') > generated:
                raise ValueError('The public dataset is older than the current snapshot')
            observations = {row['id']: row for row in previous_rows}
            observations.update({row['id']: dict(id=row['id'], discovered=row['discovered']) for row in rows})
            if previous and previous.get('provider') == SOURCE:
                active_ids = {row['id'] for row in rows}
                history = [row for row in previous.get('history', []) if row['id'] not in active_ids]
                if previous.get('sourceGenerated') != generated:
                    history += [{**row, 'retired': eastern_day(now)} for row in previous.get('trades', [])
                                if row['id'] not in active_ids and int(row['filed'][:4]) in args.years]
            write(args.state / 'public-observations.json', list(observations.values()))
            provider = SOURCE
            count_description = 'audited public data'
        else:
            entries = [row for year in args.years for row in house_index(year)]
            entries.sort(key=lambda row: parse_date(row['FilingDate']), reverse=True)
            entries = entries[:args.limit] if args.limit else entries
            people = roster()
            for meta in entries:
                doc = meta['DocID']
                if doc in filings and not args.reparse:
                    continue
                try:
                    url, content = pdf(meta['Year'], doc, cache)
                    observed = filings.get(doc, [{}])[0].get('discovered', now) if filings.get(doc) else now
                    rows = parse_house(content, meta, url, observed, people)
                    filings[doc] = rows
                except (OSError, ValueError, subprocess.SubprocessError) as error:
                    failures.append(doc)
                    print(f'Could not ingest House filing {doc} ({type(error).__name__})', file=sys.stderr)
            write(state, filings)
            if failures and not args.allow_partial:
                raise RuntimeError(f'{len(failures)} House filings could not be retrieved or decoded')
            selected = {row['DocID'] for row in entries}
            rows = normalize({doc: trades for doc, trades in filings.items() if doc in selected}, replacements)
            reviewed = sum(not filings[doc] or any(row['amendment'] != 'new' for row in filings[doc])
                           for doc in selected if doc in filings)
            count_description = f'{len(selected):,} indexed reports'
            if not rows:
                raise ValueError('House ingestion yielded no usable records')
        source = 'Unconfigured'
        prices = {}
        price_checked = None
        if os.environ.get('CAPITOL_PRICE_CSV'):
            source = 'Authorized CSV'
            prices = csv_prices(os.environ['CAPITOL_PRICE_CSV'])
            price_checked = asof
        elif os.environ.get('APCA_API_KEY_ID') or os.environ.get('APCA_API_SECRET_KEY'):
            source = 'Alpaca IEX daily, split-adjusted'
            key, secret = os.environ.get('APCA_API_KEY_ID'), os.environ.get('APCA_API_SECRET_KEY')
            if not key or not secret:
                raise ValueError('Both Alpaca credentials are required')
            symbols = sorted({'SPY'} | {row['ticker'] for row in rows + history if row['ticker'] and TICKER.fullmatch(row['ticker']) and row['asset'] == 'ST'})
            if previous and previous.get('pricing') == source and previous.get('priceChecked') == asof and previous.get('prices'):
                prices = previous['prices']
            else:
                prices = alpaca_prices(symbols, max('2016-01-01', min(row['trade'] for row in rows + history)), asof, key, secret)
            price_checked = asof
        if previous and previous.get('prices') and not prices and not args.clear_prices:
            raise ValueError('Previously available prices are absent. Use --clear-prices to intentionally remove them')
        sessions = sorted(prices.get('SPY', {}))
        if sessions and previous and previous.get('pricing') == source and previous.get('pricingDate', '') > sessions[-1]:
            raise ValueError('The incoming benchmark history is older than the last successful price snapshot')
        market_key = os.environ.get('MARKETPARQUET_API_KEY')
        market_metadata = None
        gains_by_id = {}
        feeds = {name: read(args.output.with_name(f'{name}.json'), {}).get('items', [])
                 for name in ('fda', 'form4')}
        returns = {f'{name}Returns': event_returns(events, prices, sessions) for name, events in feeds.items()}
        prior_trades = {row['id']: row for row in (previous or {}).get('trades', [])}
        if market_key:
            event_symbols = {ticker.strip() for events in feeds.values() for row in events
                             for ticker in row['ticker'].split(',')}
            if previous and (previous.get('dashboardPricing') or {}).get('checked') == asof and previous['dashboardPricing'].get('version') == 5:
                market_metadata = previous['dashboardPricing']
                for name, events in feeds.items():
                    key = f'{name}Returns'
                    cached = previous.get(key, {})
                    returns[key] = {**{row['id']: cached[row['id']] for row in events if row['id'] in cached},
                                    **returns[key]}
                gains_by_id = {key: (row.get('dashboardGains', {}), row.get('dashboardGainCheckpoint'), row.get('dashboardGainDates', {}))
                               for key, row in prior_trades.items()}
            else:
                market_prices = free_prices(asof, market_key, {row['ticker'] for row in rows
                                                  if row['asset'] == 'ST' and row['ticker']} | event_symbols)
                market_sessions = sorted(market_prices['SPY'])
                for name, events in feeds.items():
                    key = f'{name}Returns'
                    returns[key] = {**event_returns(events, market_prices, market_sessions), **returns[key]}
                market_metadata = {'source': 'MarketParquet', 'checked': asof, 'version': 5,
                                   'start': market_sessions[0], 'end': market_sessions[-1]}
                gains_by_id = {row['id']: dashboard_gains(row, market_prices, market_sessions, prior_trades.get(row['id']))
                               for row in rows}
        filing_start = min(row['filed'] for row in rows)
        data = dict(status='partial' if failures else 'ok', error=None, attempted=now, updated=now, asof=asof,
                    provider=provider, sourceGenerated=generated, sourceChecked=last_check, pricing=source, priceChecked=price_checked, filingStart=filing_start, pricingDate=sessions[-1] if sessions else None,
                    mode=args.availability, years=args.years, limit=args.limit, reviewed=reviewed, failed=len(failures),
                    dashboardPricing=market_metadata, **returns, coverage=[min(row['trade'] for row in rows), max(row['trade'] for row in rows)], prices=prices,
                    history=[{**row, **metrics(row, prices, sessions, args.availability)} for row in history],
                    trades=[{**row, **metrics(row, prices, sessions, args.availability),
                             'dashboardGains': gains_by_id.get(row['id'], ({}, None, {}))[0],
                             'dashboardGainCheckpoint': gains_by_id.get(row['id'], ({}, None, {}))[1],
                             'dashboardGainDates': gains_by_id.get(row['id'], ({}, None, {}))[2],
                             'amendment': 'replacement' if row['filingId'] in replacements.values() else row['amendment']}
                            for row in rows])
        write(args.output, data)
        print(f"Published {len(rows):,} trades from {count_description}. Review/no eligible rows: {reviewed}. Price symbols: {len(prices)}.")
        return True
    except Exception as error:
        print(f'Update failed ({type(error).__name__}): {error}' if isinstance(error, (ValueError, RuntimeError)) else f'Update failed ({type(error).__name__})', file=sys.stderr)
        write(args.output, {**(previous or {'trades': [], 'prices': {}, 'updated': None}), 'attempted': now,
                            'status': 'failed', 'error': f'Update failed ({type(error).__name__}). Last successful snapshot retained.'})
        return False


def alert(data, state, webhook, max_delay, minimum, tickers, members, actions):
    if not re.fullmatch(r'https://(?:canary\.|ptb\.)?discord\.com/api/webhooks/\d+/[\w-]+', webhook):
        raise ValueError('Discord webhook must use the official Discord HTTPS endpoint')
    acknowledged = set(read(state, []))
    first_run = not state.exists()
    cutoff = datetime.fromisoformat(data['attempted'])
    today = cutoff.astimezone(ZoneInfo('America/Toronto')).date()
    first_date = (today - timedelta(days=2)).isoformat()
    final_date = today.isoformat()
    for row in data['trades']:
        key = row['id']
        if key in acknowledged:
            continue
        detected = datetime.fromisoformat(row['discovered'])
        recent = 0 <= (cutoff - detected).total_seconds() < 86_400
        matches = (row['delay'] <= max_delay and row['low'] >= minimum
                   and (not tickers or row['ticker'] in tickers)
                   and (not members or row['member'] in members)
                   and row['action'].lower() in actions)
        disclosed = eastern_day(row['publication']) if row.get('publication') else row['filed']
        if not first_run and recent and matches and first_date <= disclosed <= final_date:
            amount = f"${row['low']:,}" + (f"–${row['high']:,}" if row['high'] else '+')
            content = f"CONGRESSIONAL {row['action'].upper()}\n{row['name']} · {row['ticker'] or row['company']}\n{amount}\nExecuted {row['trade']} · Filed {row['filed']} · Discovered {row['discovered']}\nFiling delay {row['delay']} days\n{row['url']}"
            greeting = os.environ.get('DISCORD_ALERT_GREETING', '').strip()
            content = '\n'.join(part for part in ('@everyone', greeting, content) if part)
            request = urllib.request.Request(webhook, data=json.dumps(dict(content=content[:1900],
                                                allowed_mentions={'parse': ['everyone']})).encode(),
                                             headers={'Content-Type': 'application/json', 'User-Agent': 'CapitolSignal'})
            try:
                with urllib.request.urlopen(request, timeout=15) as response:
                    if response.status not in (200, 204):
                        raise RuntimeError('Discord did not acknowledge alert')
            except OSError:
                print('Discord delivery failed. The unacknowledged alert will be retried.', file=sys.stderr)
                return False
            acknowledged.add(key)
            write(state, sorted(acknowledged))
        else:
            acknowledged.add(key)
    write(state, sorted(acknowledged))
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--years', nargs='+', type=int, default=[datetime.now(timezone.utc).year - 1, datetime.now(timezone.utc).year])
    parser.add_argument('--source', choices=['public', 'house'], default='public')
    parser.add_argument('--limit', type=int, default=0, help='Limit to latest indexed PTRs for initial evaluation')
    parser.add_argument('--availability', choices=['observed', 'filing'], default='observed')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument('--state', type=Path, default=Path('data/cache'))
    parser.add_argument('--amendments', type=Path, default=Path('amendments.json'))
    parser.add_argument('--reparse', action='store_true', help='Reparse cached House filings and preserve available discovery timestamps')
    parser.add_argument('--clear-prices', action='store_true')
    parser.add_argument('--allow-partial', action='store_true', help='Publish a partial import with failed filing count')
    parser.add_argument('--alerts', action='store_true')
    args = parser.parse_args()
    if args.source == 'public' and args.limit:
        parser.error('--limit applies only to the House adapter')
    if args.limit < 0:
        parser.error('--limit must be nonnegative')
    args.state.mkdir(parents=True, exist_ok=True)
    with (args.state / 'update.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not update(args):
            return 1
        if args.alerts and os.environ.get('DISCORD_WEBHOOK'):
            split = lambda key, default='': {value.strip() for value in os.environ.get(key, default).split(',') if value.strip()}
            ok = alert(read(args.output, {}), args.state / 'alerts.json', os.environ['DISCORD_WEBHOOK'],
                       int(os.environ.get('ALERT_MAX_DELAY') or 14), int(os.environ.get('ALERT_MIN_AMOUNT') or 1001),
                       split('ALERT_TICKERS'), split('ALERT_MEMBER_IDS'), split('ALERT_ACTIONS', 'purchase'))
            return 0 if ok else 2
        return 0


if __name__ == '__main__':
    sys.exit(main())
