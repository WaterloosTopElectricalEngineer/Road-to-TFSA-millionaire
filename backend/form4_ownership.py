"""Estimate the ownership reported on a Form 4 transaction line."""
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

from .providers import request

CACHE = Path('data/cache/form4-shares.json')
SEC_FACTS = 'https://data.sec.gov/api/xbrl/companyfacts'


def share_facts(payload):
    facts = payload.get('facts', {})
    for namespace, name in [('dei', 'EntityCommonStockSharesOutstanding'), ('us-gaap', 'CommonStockSharesOutstanding')]:
        for point in facts.get(namespace, {}).get(name, {}).get('units', {}).get('shares', []):
            value = point.get('val')
            if point.get('form') not in {'10-K', '10-Q', '20-F', '40-F', '10-K/A', '10-Q/A'} or not isinstance(value, int) or value <= 0:
                continue
            if not point.get('end') or not point.get('filed') or not point.get('accn'):
                continue
            yield {'asof': point['end'], 'filed': point['filed'], 'shares': value,
                   'accession': point['accn'], 'cover': namespace == 'dei'}


def ownership(row, facts):
    following, bought = row.get('following'), row.get('shares')
    executed, filed = row['date'], row['filed']
    if (following is None or bought is None or bought > following
            or re.search(r'\b(?:preferred|warrants?|options?|units?)\b', row.get('title', ''), re.I)):
        return None
    usable = [point for point in facts if point['asof'] <= executed and point['filed'] <= filed]
    if not usable:
        return None
    latest = max(usable, key=lambda point: (point['asof'], point['cover'], point['filed']))
    same_period = {point['shares'] for point in usable
                   if (point['asof'], point['cover'], point['filed']) == (latest['asof'], latest['cover'], latest['filed'])}
    outstanding = latest['shares']
    if (len(same_period) != 1 or outstanding < following
            or (date.fromisoformat(executed)-date.fromisoformat(latest['asof'])).days > 150):
        return None
    return {'after': 100*following/outstanding, 'change': 100*bought/outstanding,
            'before': 100*(following-bought)/outstanding, 'sharesOutstanding': outstanding,
            'asof': latest['asof'], 'accession': latest['accession']}


def add_ownership(rows, today, headers):
    seed_path = Path(__file__).with_name('market_event_seeds') / 'form4-shares.json'
    seed = json.loads(seed_path.read_text()) if seed_path.exists() else {}
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    ciks = {row.get('issuerCik') for row in rows}
    ciks = sorted(cik for cik in ciks if cik and re.fullmatch(r'\d{1,10}', cik))

    lock = threading.Lock()
    next_request = 0.0

    def fetch(cik):
        nonlocal next_request
        saved = cache.get(cik) or seed.get(cik, {})
        if saved.get('checked') == today.isoformat():
            return cik, saved
        with lock:
            time.sleep(max(0, next_request-time.monotonic()))
            next_request = time.monotonic()+0.17
        try:
            payload = json.loads(request(f'{SEC_FACTS}/CIK{int(cik):010}.json', headers))
            floor = (today.replace(year=today.year-1, day=min(today.day, 28))).isoformat()
            return cik, {'checked': today.isoformat(), 'facts': [x for x in share_facts(payload) if x['asof'] >= floor]}
        except (OSError, ValueError, KeyError):
            return cik, saved

    with ThreadPoolExecutor(max_workers=4) as pool:
        matched = dict(pool.map(fetch, ciks))
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    temp = CACHE.with_suffix('.tmp')
    temp.write_text(json.dumps({cik: record for cik, record in matched.items() if record}, separators=(',', ':')))
    temp.replace(CACHE)
    for row in rows:
        row['ownershipEstimate'] = ownership(row, matched.get(row.get('issuerCik'), {}).get('facts', []))
    return sum(row['ownershipEstimate'] is not None for row in rows)
