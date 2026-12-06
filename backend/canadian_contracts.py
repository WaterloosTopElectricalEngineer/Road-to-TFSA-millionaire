"""Refresh Canadian federal contract disclosures from the Open Government Portal."""
import json
import math
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote, urlencode

from .contracts import company_key
from .providers import request

RESOURCE = 'fac950c0-00d5-4ec1-a4d3-9cbebf98a305'
API = 'https://open.canada.ca/data/api/action/datastore_search'
DIRECTORY = 'https://www.tsx.com/json/company-directory/search'
OPTIONS = 'https://www.m-x.ca/en/trading/data/options-list'
OUTPUT = Path('frontend/public/data/canadian-contracts.json')
PAGE_SIZE = 1000
PAGE_COUNT = 5
FIELDS = '_id,reference_number,procurement_id,vendor_name,contract_date,contract_value,description_en,comments_en,additional_comments_en,owner_org,owner_org_title,instrument_type,reporting_period'
INSTRUMENTS = {'C': 'Contract', 'A': 'Amendment', 'SOSA': 'Standing offer or supply arrangement'}


class EquityOptions(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_table = False
        self.in_cell = False
        self.cells = []
        self.symbols = set()

    def handle_starttag(self, tag, attrs):
        if tag == 'table' and dict(attrs).get('id') == 'tequity':
            self.in_table = True
        elif self.in_table and tag == 'tr':
            self.cells = []
        elif self.in_table and tag == 'td':
            self.in_cell = True
            self.cells.append('')

    def handle_endtag(self, tag):
        if self.in_table and tag == 'td':
            self.in_cell = False
        elif self.in_table and tag == 'tr' and len(self.cells) == 3:
            self.symbols.add(self.cells[2].strip())
        elif tag == 'table':
            self.in_table = False

    def handle_data(self, data):
        if self.in_table and self.in_cell:
            self.cells[-1] += data


def listing_key(value):
    words = company_key(value).split()
    if words and words[-1] in {'ltd', 'limited'}:
        words[-1] = 'limited'
    return ' '.join(words)


def listings():
    names = {}
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(request, f'{DIRECTORY}/{exchange}/%2A') for exchange in ('tsx', 'tsxv')]
        for exchange, response in zip(('TSX', 'TSXV'), results):
            data = json.loads(response.result())
            if len(data['results']) < 500:
                raise ValueError('Toronto exchange directory is unexpectedly small')
            for row in data['results']:
                key = listing_key(row['name'])
                names.setdefault(key, set()).add((row['symbol'], exchange))
    return {key: next(iter(markets)) for key, markets in names.items() if len(markets) == 1}


def amount(raw):
    try:
        value = float(raw)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def awards(records, canadian, american, options):
    results = {}
    for row in records:
        vendor = row.get('vendor_name') or ''
        organization = row.get('owner_org') or ''
        reference = row.get('reference_number') or ''
        if not vendor or not organization or not reference:
            continue
        try:
            signed = date.fromisoformat(row['contract_date']).isoformat()
        except (ValueError, TypeError):
            continue
        match = canadian.get(listing_key(vendor))
        tickers = [match[0]] if match else american.get(company_key(vendor), [])
        if not tickers:
            continue
        symbol_list = [match[0]] if match and match[0] in options else []
        status = 'Listed on Montréal Exchange' if symbol_list else 'No Montréal Exchange match' if match and options else 'Unknown'
        instrument = row.get('instrument_type')
        procurement = row.get('procurement_id') or ''
        # These records arrive latest-first. Keep the latest published value for a procurement and recipient.
        award_group = procurement if procurement.casefold().strip() not in {'', 'n/a', 'na', 'none', 'not applicable', '0', '-'} else reference
        key = (organization, award_group, listing_key(vendor))
        source = 'https://search.open.canada.ca/contracts/record/' + quote(organization+','+reference, safe='')
        description = ' · '.join(dict.fromkeys(value for value in (row.get('description_en'), row.get('comments_en'), row.get('additional_comments_en')) if value))
        results.setdefault(key, dict(id='CA:'+organization+':'+reference, award=reference, company=vendor,
                                     parent=None, date=signed, amount=amount(row.get('contract_value')),
                                     agency=(row.get('owner_org_title') or organization).split(' | ')[0],
                                     contractType=INSTRUMENTS.get(instrument, instrument),
                                     description=description or None, naics=None, industry=None, size='Unknown',
                                     businessCategories=[], tickers=tickers, match='Recipient', options=status,
                                     optionTickers=symbol_list, country='Canada', currency='CAD', url=source,
                                     exchange=match[1] if match else None, reportingPeriod=row.get('reporting_period')))
    return list(results.values())


def main():
    now = datetime.now(timezone.utc)
    old = json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {}
    if os.environ.get('GITHUB_EVENT_NAME') == 'schedule' and old.get('updated') and not old.get('error'):
        if now - datetime.fromisoformat(old['updated']) < timedelta(hours=5, minutes=50):
            return 0
    try:
        records = []
        for page in range(PAGE_COUNT):
            query = urlencode({'resource_id': RESOURCE, 'limit': PAGE_SIZE, 'offset': page*PAGE_SIZE,
                               'sort': 'contract_date desc, _id desc', 'include_total': 'false', 'fields': FIELDS})
            results = json.loads(request(API+'?'+query))['result']['records']
            records.extend(results)
            if len(results) < PAGE_SIZE:
                break
        names = listings()
        american = json.loads(Path(__file__).with_name('sec_contract_tickers.json').read_text())['names']
        parser = EquityOptions()
        try:
            parser.feed(request(OPTIONS).decode('utf-8'))
        except (OSError, UnicodeError):
            pass
        matched = awards(records, names, american, parser.symbols)
        if not matched:
            raise ValueError('No publicly matched Canadian records')
        result = dict(updated=now.isoformat(), start=min(row['date'] for row in matched),
                      end=max(row['date'] for row in matched), reviewed=len(records), optionsSource=bool(parser.symbols),
                      awards=matched)
        print(f'Canada: {len(matched)} disclosed contracts matched to listed companies from {len(records)} records.')
    except (OSError, ValueError, KeyError) as error:
        result = {**old, 'error': 'Canadian contract refresh failed. The last available results are shown.'}
        print(f'Canada contract refresh failed ({type(error).__name__}).')
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    temp = OUTPUT.with_suffix('.tmp')
    temp.write_text(json.dumps(result, separators=(',', ':')))
    temp.replace(OUTPUT)
    return int('error' in result)


if __name__ == '__main__':
    raise SystemExit(main())
