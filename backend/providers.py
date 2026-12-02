"""Source adapters. No credentials are exposed to the client."""
import csv
import hashlib
import io
import json
import math
import re
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import date, datetime
from pathlib import Path

HOUSE = 'https://disclosures-clerk.house.gov/public_disc'
ROSTER = 'https://unitedstates.github.io/congress-legislators'
DATE = r'\d{1,2}/\d{1,2}/\d{4}'
ROW = re.compile(rf'^(?P<left>.*?)\s+(?P<action>P|E|S(?:\s*\((?:partial|full)\))?)\s+'
                 rf'(?P<trade>{DATE})\s+(?:(?:{DATE})\s+)?(?P<amount>\$[\d,]+.*)$')
MONEY = re.compile(r'\$([\d,]+)')
ASSET = re.compile(r'(?:\(([A-Z][A-Z0-9.$\-]{0,11})\)\s*)?\[([A-Z]{2,3})\]')
TICKER = re.compile(r'[A-Z][A-Z0-9.\-]{0,11}\Z')


def request(url, headers=None):
    req = urllib.request.Request(url, headers={'User-Agent': 'CapitolSignal research/0.1', **(headers or {})})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=25) as response:
                return response.read(30_000_001)
        except (OSError, TimeoutError) as error:
            if isinstance(error, urllib.error.HTTPError) and error.code not in {429, 500, 502, 503, 504}:
                raise
            if attempt == 2:
                raise
            retry = getattr(error, 'headers', {}).get('Retry-After', '') if hasattr(error, 'headers') else ''
            if retry.isdigit() and int(retry) > 60:
                raise
            time.sleep(max(2 ** attempt, int(retry) if retry.isdigit() else 0))


def parse_date(value):
    return datetime.strptime(value.strip(), '%m/%d/%Y').date().isoformat()


def stable(*fields):
    return hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()[:24]


def house_index(year):
    data = request(f'{HOUSE}/financial-pdfs/{year}FD.zip')
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        name = f'{year}FD.txt'
        if archive.getinfo(name).file_size > 10_000_000:
            raise ValueError('Unexpected House index size')
        rows = list(csv.DictReader(io.StringIO(archive.read(name).decode('utf-8-sig', errors='replace')), delimiter='\t'))
    valid = [row for row in rows if row.get('FilingType') == 'P' and re.fullmatch(r'\d{5,10}', row.get('DocID', ''))]
    if not valid:
        raise ValueError(f'House index {year} contains no recognizable PTR records')
    return valid


def roster():
    people = [json.loads(request(f'{ROSTER}/legislators-{kind}.json')) for kind in ('current', 'historical')]
    return people


def identity(meta, filed, people):
    district = meta['StateDst'].strip()
    last = meta['Last'].strip()
    first = meta['First'].strip()
    def clean(value):
        return re.sub(r'[^a-z]', '', value.lower())
    matches = []
    for current, members in zip((True, False), people):
        for member in members:
            name = member['name']
            if clean(name['last']) != clean(last):
                continue
            for term in member['terms']:
                if term['type'] != 'rep' or not term['start'] <= filed <= term['end']:
                    continue
                if f"{term['state']}{term.get('district', 0):02}" != district:
                    continue
                active = current and member['terms'][-1]['type'] == 'rep'
                matches.append((member, term, active))
    if len({match[0]['id']['bioguide'] for match in matches}) == 1:
        member, term, current = matches[-1]
        name = member['name']
        return dict(member=member['id']['bioguide'], name=name.get('official_full') or f"{name['first']} {name['last']}",
                    state=term['state'], party=term['party'], current=current, chamber='House')
    return dict(member='house-' + stable(first, last, district), name=f'{first} {last}'.strip(),
                state=district[:2], party=None, current=None, chamber='House')


def parse_house(text, meta, url, observed, people):
    # Require the electronic PTR table format. Image scans go to review.
    if not re.search(r'Status:\s+Member\b', text):
        return []
    filed = parse_date(meta['FilingDate'])
    person = identity(meta, filed, people)
    rows = []
    lines = text.splitlines()
    for i, line in enumerate(lines):
        match = ROW.match(line)
        if not match:
            continue
        left = match['left'].strip()
        previous = lines[i - 1] if i else ''
        # Some wrapped asset names begin immediately above the transaction line.
        if not left and previous.strip():
            left = previous.strip()
        owner = 'Self'
        owner_match = re.match(r'^(SP|JT|DC|TR)\s{2,}', left)
        if owner_match:
            owner = {'SP': 'Spouse', 'JT': 'Joint', 'DC': 'Dependent', 'TR': 'Trust'}[owner_match[1]]
            left = left[owner_match.end():]
        amount = match['amount']
        status = 'new'
        for extra in lines[i + 1:i + 7]:
            if ROW.match(extra) or not extra.strip() or extra.lstrip().startswith('*'):
                break
            if re.search(r'F(?:iling)?\s+S(?:tatus)?\s*:', extra):
                ending = extra.rsplit(':', 1)[-1].strip().lower()
                status = 'new' if ending == 'new' else 'review'
                break
            if re.search(r'S(?:ub)?\s+O(?:wner)?\s*:', extra):
                continue
            if '$' in extra:
                asset_part, _, amount_part = extra.partition('$')
                amount += ' $' + amount_part
                if asset_part.strip() and not ASSET.search(left):
                    left += ' ' + asset_part.strip()
            elif not ASSET.search(left):
                left += ' ' + extra.strip()
        amounts = [int(x.replace(',', '')) for x in MONEY.findall(amount)]
        if len(amounts) not in (1, 2) or amounts != sorted(amounts):
            continue
        above = 'over' in amount.lower() or '+' in amount or 'more' in amount.lower()
        if len(amounts) == 1 and not above:
            continue
        trade = parse_date(match['trade'])
        if trade > filed:
            continue
        asset = ASSET.search(left)
        ticker = asset[1] if asset else None
        company = left[:asset.start()].strip() if asset else left
        if not company:
            continue
        lo, hi = amounts[0], amounts[1] if len(amounts) == 2 else None
        action = {'P': 'Purchase', 'E': 'Exchange', 'S': 'Sale'}.get(match['action'], 'Partial sale' if 'partial' in match['action'] else 'Full sale')
        rows.append(dict(**person, id=stable(meta['DocID'], len(rows)), filingId=meta['DocID'], ticker=ticker, company=company,
                         asset=asset[2] if asset else None, action=action, trade=trade, filed=filed, publication=None,
                         discovered=observed, retrieved=observed, low=lo, high=hi,
                         midpoint=(lo + hi) / 2 if hi is not None else None, owner=owner, source='House Clerk', url=url,
                         amendment=status))
    return rows


def pdf(year, doc, cache):
    url = f'{HOUSE}/ptr-pdfs/{year}/{doc}.pdf'
    path = cache / f'{year}-{doc}.pdf'
    if not path.exists():
        time.sleep(0.25)
        data = request(url)
        if not data.startswith(b'%PDF-') or len(data) > 25_000_000:
            raise ValueError('Invalid House PDF')
        path.write_bytes(data)
    output = subprocess.run(['pdftotext', '-layout', str(path), '-'], capture_output=True, check=True, timeout=25)
    return url, output.stdout.decode('utf-8', errors='replace')


def price_bar(day, opening, closing):
    day = date.fromisoformat(day).isoformat()
    opening, closing = float(opening), float(closing)
    if not all(math.isfinite(x) and x > 0 for x in (opening, closing)):
        raise ValueError('Prices must be finite and positive')
    return day, opening, closing


def csv_prices(path):
    prices = {}
    with Path(path).open(newline='', encoding='utf-8-sig') as file:
        for row in csv.DictReader(file):
            symbol = row['ticker'].strip().upper()
            if not TICKER.fullmatch(symbol):
                raise ValueError('Invalid ticker in pricing CSV')
            day, opening, closing = price_bar(row['date'], row['open'], row['close'])
            bucket = prices.setdefault(symbol, {})
            if day in bucket:
                raise ValueError(f'Duplicate price bar for {symbol} on {day}')
            bucket[day] = (opening, closing)
    if not prices.get('SPY'):
        raise ValueError('Pricing CSV requires SPY bars')
    return prices


def alpaca_prices(symbols, start, end, key, secret):
    prices = {}
    headers = {'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret}
    # End before today's UTC session to avoid incomplete daily bars.
    for offset in range(0, len(symbols), 30):
        params = dict(symbols=','.join(symbols[offset:offset + 30]), start=start, end=f'{end}T00:00:00Z',
                      timeframe='1Day', adjustment='split', feed='iex', limit=10000)
        seen = set()
        while True:
            time.sleep(0.35)
            response = json.loads(request('https://data.alpaca.markets/v2/stocks/bars?' + urllib.parse.urlencode(params), headers))
            for ticker, bars in (response.get('bars') or {}).items():
                for bar in bars:
                    day, opening, closing = price_bar(bar['t'][:10], bar['o'], bar['c'])
                    prices.setdefault(ticker, {})[day] = (opening, closing)
            token = response.get('next_page_token')
            if not token:
                break
            if token in seen:
                raise ValueError('Repeated Alpaca pagination token')
            seen.add(token)
            params['page_token'] = token
    if not prices.get('SPY'):
        raise ValueError('Alpaca returned no SPY data')
    return prices
