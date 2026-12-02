"""Import the verified congressional-disclosures SQLite snapshot without scraping Senate."""
import json
import math
import re
import hashlib

from .providers import TICKER, request

SOURCE = 'austin-starks/congressional-stock-trades'
HOUSE_URL = re.compile(r'https://disclosures-clerk\.house\.gov/public_disc/ptr-pdfs/\d{4}/\d+\.pdf\Z')
SENATE_URL = re.compile(r'https://efdsearch\.senate\.gov/search/view/(?:ptr|paper)/[\da-f-]{36}/\Z')
ACTIONS = {'purchase': 'Purchase', 'sale': 'Sale', 'exchange': 'Exchange'}


MIRROR = 'https://huggingface.co/datasets/' + SOURCE + '/resolve/main'
EVENTS = 'political_trade_events'
FILINGS = 'political_filings'


def download_rows(manifest, table, years, cache):
    import pyarrow.parquet as parquet
    plan = manifest['tables'][table]
    for year in plan['manifests']:
        if year['year'] not in years:
            continue
        for file in year['files']:
            path = file['publicPath']
            digest = file['sha256']
            if not re.fullmatch(rf'data/{table}/[0-9-]+of-[0-9]+\.parquet', path) or not re.fullmatch(r'[a-f0-9]{64}', digest):
                raise ValueError('Unexpected path or digest in public manifest')
            if not 0 < file['size'] <= 30_000_000:
                raise ValueError('Unexpected public shard size')
            local = cache / (digest + '.parquet')
            content = local.read_bytes() if local.exists() else request(f'{MIRROR}/{path}')
            if len(content) != file['size'] or hashlib.sha256(content).hexdigest() != digest:
                raise ValueError('Public disclosure shard failed checksum validation')
            if not local.exists():
                temp = local.with_suffix('.tmp')
                temp.write_bytes(content)
                temp.replace(local)
            for batch in parquet.ParquetFile(local).iter_batches():
                yield from batch.to_pylist()


def public_rows(cache, years, people, now, previous):
    manifest = json.loads(request(f'{MIRROR}/snapshot.json'))
    if manifest.get('dataset') != SOURCE or not manifest.get('audit', {}).get('passed'):
        raise ValueError('Unrecognized or unaudited public disclosure snapshot')
    generated = manifest['generatedAt']
    if not set(years).intersection(manifest['tables'][EVENTS]['years']):
        raise ValueError('No selected years in public snapshot')
    cache.mkdir(parents=True, exist_ok=True)
    roster = {person['id']['bioguide']: (current, person['terms']) for current, bucket in zip((True, False), people)
              for person in bucket}
    observed = {row['id']: row['discovered'] for row in previous}
    filings = {(row['chamber'], row['docId']): row for row in download_rows(manifest, FILINGS, years, cache)}
    captures = []
    for row in download_rows(manifest, EVENTS, years, cache):
        if row['supersededAt'] is not None or not row['memberId']:
            continue
        chamber = row['chamber']
        filing = filings.get((chamber, row['sourceDocId']))
        if not filing:
            continue
        filed = filing['filingDate'].isoformat()
        trade = row['transactionDate']
        low, high = row['amountLow'], row['amountHigh']
        action = ACTIONS.get(row['action'])
        if action is None or not trade or trade.isoformat() > filed or low is None or not math.isfinite(low) or low < 0:
            continue
        if high is not None and (not math.isfinite(high) or high < low):
            continue
        rule = HOUSE_URL if chamber == 'house' else SENATE_URL if chamber == 'senate' else None
        if rule is None or not rule.fullmatch(row['sourceUrl']):
            continue
        if action == 'Sale' and row['partialSale']:
            action = 'Partial sale'
        current, terms = roster.get(row['memberId'], (None, []))
        term_kind = 'rep' if chamber == 'house' else 'sen'
        matching = [term for term in terms if term['type'] == term_kind and term['start'] <= filed <= term['end']]
        term = matching[-1] if matching else {}
        raw_ticker = (row['ticker'] or '').upper()
        ticker = raw_ticker if TICKER.fullmatch(raw_ticker) else None
        code = row['assetTypeCode']
        label = (row['assetTypeLabel'] or '').lower()
        if code is None and label in {'stock', 'common stock', 'stocks'}:
            code = 'ST'
        version = row['version']
        key = f"public-{row['eventId']}-{version}"
        owner = {'dependent_child': 'Dependent', 'not_indicated': 'Unspecified'}.get(row['owner'], row['owner'].replace('_', ' ').title())
        captures.append(dict(id=key, signalKey=row['eventId'], member=row['memberId'], name=row['displayName'],
                             state=term.get('state') or (filing['stateDistrict'] or '')[:2],
                             party=term.get('party'), current=current, chamber=chamber.title(),
                             filingId=row['sourceDocId'], ticker=ticker, company=row['assetDescription'],
                             asset=code or row['assetTypeLabel'], action=action, trade=trade.isoformat(), filed=filed,
                             publication=None, discovered=observed.get(key, now), retrieved=now,
                             low=low, high=high, midpoint=(low+high)/2 if high is not None else None,
                             owner=owner, source=SOURCE, url=row['sourceUrl'],
                             amendment='replacement' if version > 1 else 'new'))
    if not captures:
        raise ValueError('Public snapshot yielded no usable active rows')
    return captures, generated, manifest['totals']['failedFilings'], manifest.get('lastSourceCheckAt')
