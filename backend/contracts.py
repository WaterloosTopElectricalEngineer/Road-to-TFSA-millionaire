"""Refresh the bounded public USAspending prime-contract snapshot."""
import csv
import io
import json
import os
import re
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

from .providers import request

API = 'https://api.usaspending.gov/api/v2'
CBOE = 'https://cdn.cboe.com/data/us/options/market_statistics/symbol_reference'
OUTPUT = Path('frontend/public/data/contracts.json')
FIELDS = ['Award ID', 'Recipient Name', 'Base Obligation Date', 'Start Date', 'Award Amount',
          'Awarding Agency', 'Contract Award Type', 'Description', 'NAICS', 'Recipient UEI', 'Last Modified Date']
RECENT_LIMIT = 300
LARGE_LIMIT = 200


def government_awards(start, end):
    result = {}
    capped = False
    for sort, limit in [('Base Obligation Date', RECENT_LIMIT), ('Award Amount', LARGE_LIMIT)]:
        capped |= collect_awards(result, start, end, sort, limit)
    return list(result.values()), capped


def collect_awards(result, start, end, sort, limit):
    for page in range(1, limit // 100 + 1):
        payload = dict(filters={'award_type_codes': ['A', 'B', 'C', 'D'],
                               'time_period': [{'start_date': start, 'end_date': end, 'date_type': 'new_awards_only'}]},
                       fields=FIELDS, sort=sort, order='desc', limit=100, page=page)
        req = urllib.request.Request(API + '/search/spending_by_award/', data=json.dumps(payload).encode(),
                                     headers={'Content-Type': 'application/json', 'User-Agent': 'Road to TFSA Millionaire'})
        with urllib.request.urlopen(req, timeout=40) as response:
            data = json.load(response)
        for award in data['results']:
            result[award['generated_internal_id']] = award
        if not data['page_metadata']['hasNext']:
            return False
    return True


def company_key(value):
    words = re.findall(r'[a-z0-9]+', unicodedata.normalize('NFKD', value).lower().replace('&', ' and '))
    if words and words[-1] in {'incorporated', 'inc', 'corporation', 'corp'}:
        words[-1] = 'inc'
    return ' '.join(words)


def stock_index(entries):
    names = {}
    for row in entries:
        key = company_key(row['title'])
        names.setdefault(key, {}).setdefault(row['cik_str'], []).append(row['ticker'])
    return {key: sorted(next(iter(groups.values()))) for key, groups in names.items() if len(groups) == 1}


def market_sources(pool):
    sec = pool.submit(request, 'https://www.sec.gov/files/company_tickers.json',
                      {'User-Agent': 'Road to TFSA Millionaire public research contact: github.com/WaterloosTopElectricalEngineer/Road-to-TFSA-millionaire'})
    venues = [pool.submit(request, f'{CBOE}/{venue}-underlying.csv') for venue in ('cone', 'ctwo', 'opt', 'exo')]
    cached_date = None
    try:
        stocks = stock_index(json.loads(sec.result()).values())
    except (OSError, TypeError, ValueError, KeyError):
        backup = json.loads(Path(__file__).with_name('sec_contract_tickers.json').read_text())
        stocks, cached_date = backup['names'], backup['date']
    listed = set()
    count = 0
    for venue in venues:
        try:
            rows = list(csv.DictReader(io.StringIO(venue.result().decode('utf-8-sig'))))
            if rows and 'Symbol' in rows[0]:
                listed.update(row['Symbol'].strip() for row in rows if row.get('Symbol'))
                count += 1
        except (OSError, UnicodeError):
            continue
    return stocks, listed, count, cached_date


def enrich(raw, old):
    key = raw['generated_internal_id']
    modified = raw.get('Last Modified Date')
    detail = None
    if old and modified and old.get('modified') == modified and old.get('businessCategories'):
        return old['parent'], old['businessCategories']
    try:
        detail = json.loads(request(f'{API}/awards/{quote(key, safe="")}/'))['recipient']
    except (OSError, ValueError, KeyError):
        return None, []
    return detail.get('parent_recipient_name'), detail.get('business_categories') or []


def normalize(raw, parent, categories, stocks, listed, venues):
    name = raw['Recipient Name']
    tickers = stocks.get(company_key(name), [])
    match = 'Recipient' if tickers else None
    if not tickers and parent:
        tickers = stocks.get(company_key(parent), [])
        match = 'Reported parent' if tickers else None
    normalized = {category.casefold() for category in categories}
    size = 'Not designated small' if 'not designated a small business' in normalized else (
        'Small business' if normalized.intersection({'small business', 'small business concern'}) else 'Unknown')
    option_tickers = [ticker for ticker in tickers if ticker.replace('.', '').replace('-', '') in listed]
    options = 'Listed on Cboe' if option_tickers else 'No Cboe match' if tickers and venues == 4 else 'Unknown'
    naics = raw.get('NAICS') or {}
    return dict(id=raw['generated_internal_id'], award=raw['Award ID'], company=name, parent=parent,
                date=raw.get('Base Obligation Date') or raw.get('Start Date'), modified=raw.get('Last Modified Date'),
                amount=raw.get('Award Amount'), agency=raw.get('Awarding Agency'), contractType=raw.get('Contract Award Type'),
                description=raw.get('Description'), naics=naics.get('code'), industry=naics.get('description'),
                size=size, businessCategories=categories, tickers=tickers, match=match, options=options,
                optionTickers=option_tickers)


def main():
    now = datetime.now(timezone.utc)
    old = json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {}
    if os.environ.get('GITHUB_EVENT_NAME') == 'schedule' and old.get('updated') and not old.get('error'):
        if now - datetime.fromisoformat(old['updated']) < timedelta(hours=5, minutes=50):
            return 0
    today = now.astimezone(ZoneInfo('America/Toronto')).date()
    start, end = (today - timedelta(days=29)).isoformat(), today.isoformat()
    try:
        records, capped = government_awards(start, end)
        previous = {row['id']: row for row in old.get('awards', [])}
        with ThreadPoolExecutor(max_workers=6) as pool:
            stocks, listed, venues, cached_date = market_sources(pool)
            details = pool.map(lambda row: enrich(row, previous.get(row['generated_internal_id'])), records)
            awards = [normalize(row, parent, categories, stocks, listed, venues)
                      for row, (parent, categories) in zip(records, details)]
        output = dict(updated=now.isoformat(), start=start, end=end, capped=capped, recentLimit=RECENT_LIMIT, largeLimit=LARGE_LIMIT,
                      stockSource=bool(stocks), stockSourceCached=cached_date, optionVenues=venues, awards=awards)
        print(f'USAspending: {len(awards)} awards, {sum(bool(row["tickers"]) for row in awards)} ticker matches, {venues} options directories.')
    except (OSError, ValueError, KeyError) as error:
        output = {**old, 'error': 'USAspending refresh failed. The last available results are shown.'}
        print(f'USAspending refresh failed ({type(error).__name__}).')
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    temp = OUTPUT.with_suffix('.tmp')
    temp.write_text(json.dumps(output, separators=(',', ':')))
    temp.replace(OUTPUT)
    return int('error' in output)


if __name__ == '__main__':
    raise SystemExit(main())
