"""Collect FDA approval actions and SEC Form 4 non-derivative purchases."""
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

from .contracts import company_key
from .form4_ownership import add_ownership
from .providers import request

SITE = 'github.com/WaterloosTopElectricalEngineer/Road-to-TFSA-millionaire'
SEC = 'https://www.sec.gov/Archives/'
SEC_HEADERS = {'User-Agent': f'Road to TFSA Millionaire research contact: https://{SITE}'}
DATA = Path('frontend/public/data')
CACHE = Path('data/cache/form4-filings.json')
FILE_LIMIT = 700
SEC_INTERVAL = 0.17
INDEX = re.compile(r'^4\s+.*?\s+\d+\s+(\d{8})\s+(edgar/data/\d+/(\d{10}-\d{2}-\d{6})\.txt)\s*$', re.M)
XML = re.compile(rb'<ownershipDocument\b.*?</ownershipDocument>', re.S)
FDA_ALIASES = {'regeneron': 'regeneron pharmaceuticals inc',
               'merck sharp and dohme llc': 'merck and co inc',
               'bms': 'bristol myers squibb co',
               'novo nordisk inc': 'novo nordisk a s'}


def read(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(data, separators=(',', ':'), allow_nan=False))
    temp.replace(path)


def identity(*parts):
    return hashlib.sha256('|'.join(parts).encode()).hexdigest()[:20]


def iso(value):
    return date.fromisoformat(value).isoformat()


def fda_rows(today, names):
    first = (today - timedelta(days=89)).strftime('%Y%m%d')
    last = today.strftime('%Y%m%d')
    results = []
    seen = set()
    labels = {}
    for skip in range(0, 2000, 100):
        query = urlencode({'search': f'submissions.submission_status_date:[{first} TO {last}]', 'skip': skip, 'limit': 100})
        try:
            page = json.loads(request('https://api.fda.gov/drug/drugsfda.json?' + query))
        except urllib.error.HTTPError as error:
            if error.code == 404 and skip == 0:
                return []
            raise
        for record in page['results']:
            sponsor = record['sponsor_name']
            name = company_key(sponsor)
            tickers = names.get(name) or names.get(FDA_ALIASES.get(name, ''))
            if not tickers:
                continue
            app = record['application_number']
            for submission in record.get('submissions', []):
                day = submission.get('submission_status_date', '')
                action = submission.get('submission_type')
                initial = action == 'ORIG'
                efficacy = action == 'SUPPL' and submission.get('submission_class_code') in {'EFFICACY', 'EFFIC'}
                if submission.get('submission_status') != 'AP' or not first <= day <= last or not (initial or efficacy):
                    continue
                key = identity(app, action, submission['submission_number'], day)
                if key in seen:
                    continue
                seen.add(key)
                if app not in labels:
                    labels[app] = fda_label(app)
                products = record.get('products', [])
                # The current application record can contain discontinued strengths.
                products = [p for p in products if p.get('marketing_status') != 'Discontinued'] or products[:1]
                results.append(dict(id=key, company=sponsor, ticker=', '.join(tickers), date=iso(day),
                                    title=', '.join(sorted({p['brand_name'] for p in products if p.get('brand_name')})) or app,
                                    kind='Original approval' if initial else 'Efficacy supplement',
                                    application=app, classification=submission.get('submission_class_code_description'),
                                    products=products, indication=labels[app],
                                    url=f'https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo={app[3:]}'))
        if skip + 100 >= page['meta']['results']['total']:
            break
    return sorted(results, key=lambda row: row['date'], reverse=True)


def fda_label(app):
    query = urlencode({'search': f'openfda.application_number:"{app}"', 'sort': 'effective_time:desc', 'limit': 1})
    try:
        data = json.loads(request('https://api.fda.gov/drug/label.json?' + query))
        label = data['results'][0].get('indications_and_usage') or []
        return ' '.join(label)[:4500]
    except (OSError, ValueError, KeyError, IndexError):
        return ''


def positive_number(text):
    try:
        value = float(text)
        return value if 0 <= value < 1e20 else None
    except (TypeError, ValueError):
        return None


def purchases(payload, filed, path, accession, public_tickers):
    match = XML.search(payload)
    if not match:
        raise ValueError('No ownership document in EDGAR filing')
    root = ElementTree.fromstring(match[0])
    issuer = root.find('issuer')
    if issuer is None:
        return []
    ticker = (issuer.findtext('issuerTradingSymbol') or '').strip().upper()
    if ticker not in public_tickers:
        return []
    owners = []
    for owner in root.findall('reportingOwner'):
        relationship = owner.find('reportingOwnerRelationship')
        roles = []
        if relationship is not None:
            if relationship.findtext('isOfficer', '').lower() in {'1', 'true'}:
                roles.append(relationship.findtext('officerTitle') or 'Officer')
            for field, title in [('isDirector', 'Director'), ('isTenPercentOwner', '10% owner'), ('isOther', 'Other insider')]:
                if relationship.findtext(field, '').lower() in {'1', 'true'}:
                    reported_title = relationship.findtext('otherText') if field == 'isOther' else None
                    roles.append(reported_title or title)
        if owner_name := owner.findtext('reportingOwnerId/rptOwnerName'):
            owners.append({'name': owner_name, 'role': ', '.join(roles) or 'Relationship not specified'})
    if not owners:
        return []
    footnotes = {row.attrib.get('id'): ''.join(row.itertext()).strip() for row in root.findall('footnotes/footnote')}
    rows = []
    for index, txn in enumerate(root.findall('nonDerivativeTable/nonDerivativeTransaction')):
        if txn.findtext('transactionCoding/transactionCode') != 'P' or txn.findtext('transactionAmounts/transactionAcquiredDisposedCode/value') != 'A':
            continue
        try:
            transaction_date = iso(txn.findtext('transactionDate/value', ''))
        except ValueError:
            continue
        shares = positive_number(txn.findtext('transactionAmounts/transactionShares/value'))
        price = positive_number(txn.findtext('transactionAmounts/transactionPricePerShare/value'))
        ids = {item.attrib.get('id') for item in txn.iter('footnoteId')}
        rows.append(dict(id=identity(accession, str(index)), company=issuer.findtext('issuerName'), ticker=ticker, issuerCik=issuer.findtext('issuerCik'),
                         date=transaction_date, filed=iso(filed), owners=owners,
                         title=txn.findtext('securityTitle/value') or 'Security purchase', shares=shares, price=price,
                         amount=round(shares * price, 2) if shares is not None and price is not None else None,
                         following=positive_number(txn.findtext('postTransactionAmounts/sharesOwnedFollowingTransaction/value')),
                         ownership={'D': 'Direct', 'I': 'Indirect'}.get(txn.findtext('ownershipNature/directOrIndirectOwnership/value')),
                         nature=txn.findtext('ownershipNature/natureOfOwnership/value'),
                         notes=[note for key, note in footnotes.items() if key in ids and note],
                         planned=root.findtext('aff10b5One', '').lower() in {'1', 'true'},
                         remarks=root.findtext('remarks'), accession=accession, url=SEC+path))
    return rows


def sec_rows(today, public_tickers):
    cache = read(CACHE, {})
    filings = {}
    days_found = 0
    for offset in range(8):
        day = today - timedelta(days=offset)
        if day.weekday() >= 5:
            continue
        quarter = (day.month - 1) // 3 + 1
        try:
            index = request(f'{SEC}edgar/daily-index/{day.year}/QTR{quarter}/form.{day:%Y%m%d}.idx', SEC_HEADERS).decode('latin-1')
        except urllib.error.HTTPError as error:
            if error.code == 404:
                continue
            raise
        for filed, path, accession in INDEX.findall(index):
            filings.setdefault(accession, (filed, path))
        days_found += 1
        if days_found == 2:
            break
    if not filings:
        raise ValueError('No recent SEC Form 4 filings found')
    next_request = 0.0
    lock = threading.Lock()

    def collect(item):
        nonlocal next_request
        accession, (filed, path) = item
        if accession in cache:
            return accession, cache[accession]
        with lock:
            time.sleep(max(0, next_request - time.monotonic()))
            next_request = time.monotonic() + SEC_INTERVAL
        try:
            return accession, purchases(request(SEC+path, SEC_HEADERS), filed, path, accession, public_tickers)
        except (OSError, ValueError, ElementTree.ParseError):
            return accession, None

    selected = sorted(filings.items(), key=lambda pair: (pair[1][0], pair[0]), reverse=True)[:FILE_LIMIT]
    with ThreadPoolExecutor(max_workers=4) as pool:
        records = {key: rows for key, rows in pool.map(collect, selected) if rows is not None}
    if not records or len(records) < len(selected) * 0.8:
        raise ValueError('Too few SEC filings could be retrieved and parsed')
    save(CACHE, records)
    details = {'indexed': len(filings), 'scanned': len(records),
               'from': iso(min(filed for _, (filed, _) in selected))}
    return sorted([row for rows in records.values() for row in rows],
                  key=lambda row: (row['date'], row['filed']), reverse=True), details


def tracefour_rows(today, public_tickers):
    """Use the licensed, normalized EDGAR feed if the SEC archive is unavailable."""
    since = today - timedelta(days=14)
    query = urlencode({'since': since.isoformat(), 'direction': 'P', 'limit': 500})
    data = json.loads(request('https://tracefour.com/v1/filings?' + query))
    records = {}
    for row in data['data']:
        ticker = (row.get('issuerTicker') or '').upper()
        url = row.get('rawFilingUrl') or ''
        accession = re.match(r'\d{10}-\d{2}-\d{6}', row.get('filingId') or '')
        if (ticker not in public_tickers or row.get('formType') != '4' or row.get('transactionCode') != 'P'
                or not accession or not url.startswith(SEC+'edgar/data/') or not row.get('ownerName')):
            continue
        roles = []
        if row.get('isOfficer'):
            roles.append(row.get('ownerTitle') or 'Officer')
        if row.get('isDirector'):
            roles.append('Director')
        if row.get('isTenPercentOwner'):
            roles.append('10% owner')
        if row.get('isOther'):
            roles.append(row.get('otherText') or 'Other insider')
        shares, price = positive_number(row.get('shares')), positive_number(row.get('pricePerShare'))
        filed = datetime.fromisoformat(row['filedAt']).astimezone(ZoneInfo('America/New_York')).date().isoformat()
        key = identity(row['filingId'], row['ownerName'])
        records[key] = dict(id=key, company=row.get('issuerName') or ticker, ticker=ticker,
                            issuerCik=str(row.get('cik') or ''),
                            date=iso(row['transactionDate']), filed=filed, title='Reported security purchase',
                            owners=[{'name': row['ownerName'], 'role': ', '.join(roles) or 'Relationship not specified'}],
                            shares=shares, price=price,
                            amount=round(shares*price, 2) if shares is not None and price is not None else None,
                            following=positive_number(row.get('sharesOwnedAfter')),
                            ownership={'D': 'Direct', 'I': 'Indirect'}.get(row.get('ownershipType')),
                            planned=bool(row.get('is10b5_1')),
                            notes=['Reported under a Rule 10b5-1 plan.'] if row.get('is10b5_1') else [],
                            accession=accession[0], url=url)
    return sorted(records.values(), key=lambda row: (row['date'], row['filed']), reverse=True), {
        'provider': 'Tracefour', 'from': since.isoformat()
    }


def main(mode):
    now = datetime.now(timezone.utc)
    today = now.date()
    names = read(Path(__file__).with_name('sec_contract_tickers.json'), {})['names']
    path = DATA / (mode + '.json')
    prior = read(path, {})
    if not prior:
        prior = read(Path(__file__).with_name('market_event_seeds') / path.name, {})
    if os.environ.get('GITHUB_EVENT_NAME') == 'schedule' and prior.get('updated') and not prior.get('error'):
        if now - datetime.fromisoformat(prior['updated']) < timedelta(hours=5, minutes=50):
            return 0
    try:
        details = {}
        if mode == 'fda':
            rows = fda_rows(today, names)
        else:
            public_tickers = {ticker for tickers in names.values() for ticker in tickers}
            try:
                rows, details = sec_rows(today, public_tickers)
            except (OSError, ValueError, KeyError) as error:
                print(f'SEC archive unavailable ({type(error).__name__}); using the Tracefour EDGAR feed.')
                rows, details = tracefour_rows(today, public_tickers)
            details['ownershipEstimates'] = add_ownership(rows, today, SEC_HEADERS)
            print(f'Form 4 ownership estimates: {details["ownershipEstimates"]} of {len(rows)} purchases.')
        save(path, dict(updated=now.isoformat(), items=rows, **details))
        print(f'{mode}: {len(rows)} records.')
    except (OSError, ValueError, KeyError) as error:
        print(f'{mode}: refresh failed ({type(error).__name__}).', file=sys.stderr)
        save(path, {**prior, 'error': f'{mode.upper()} refresh failed. Showing the saved snapshot.'})
        return 1
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 2 or sys.argv[1] not in {'fda', 'form4'}:
        raise SystemExit('Usage: python -m backend.market_events fda|form4')
    raise SystemExit(main(sys.argv[1]))
