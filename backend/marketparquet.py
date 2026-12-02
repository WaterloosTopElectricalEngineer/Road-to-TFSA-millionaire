"""Free-tier end-of-day bars for computing publishable derived statistics."""
import io
import json
from datetime import date, datetime, timedelta
from urllib.parse import urlencode, urlsplit

from .providers import price_bar, request

BASE = 'https://marketparquet.com'


def daily_rows(payload, expected_day, symbols):
    from pyarrow.parquet import ParquetFile

    file = ParquetFile(io.BytesIO(payload))
    day_column = 'date' if 'date' in file.schema_arrow.names else 'timestamp'
    table = file.read(columns=[day_column, 'symbol', 'open', 'close'])
    bars = {}
    for row in table.to_pylist():
        ticker = row['symbol']
        if ticker not in symbols:
            continue
        stamp = row[day_column]
        session = stamp.date() if isinstance(stamp, datetime) else stamp
        day, opening, closing = price_bar(session.isoformat(), row['open'], row['close'])
        if day != expected_day or ticker in bars:
            raise ValueError('Unexpected day or duplicate symbol in MarketParquet file')
        bars[ticker] = (opening, closing)
    return bars


def free_prices(asof, key, symbols):
    end = date.fromisoformat(asof) - timedelta(days=1)
    start = end - timedelta(days=362)
    query = urlencode({'start': start.isoformat(), 'end': end.isoformat()})
    headers = {'Authorization': 'Bearer ' + key}
    result = {}
    for category, selected in [('stock_daily', set(symbols) - {'SPY'}), ('etf_daily', {'SPY'})]:
        manifest = json.loads(request(f'{BASE}/api/v1/manifest/{category}?{query}', headers))
        files = manifest['files']
        if not 1 <= len(files) <= 400:
            raise ValueError('MarketParquet manifest returned an unexpected number of files')
        for item in files:
            day = date.fromisoformat(item['date'])
            url = item['download_url']
            parsed = urlsplit(url)
            if (not start <= day <= end or parsed.scheme != 'https' or not parsed.hostname
                    or parsed.username or parsed.password
                    or not (parsed.hostname.endswith('.r2.cloudflarestorage.com') or parsed.hostname == 'marketparquet.com')):
                raise ValueError('Unexpected file in MarketParquet manifest')
            payload = request(url)
            if len(payload) != item['file_size_bytes']:
                raise ValueError('Incomplete MarketParquet file')
            for ticker, bar in daily_rows(payload, day.isoformat(), selected).items():
                series = result.setdefault(ticker, {})
                if day.isoformat() in series:
                    raise ValueError('Duplicate MarketParquet session')
                series[day.isoformat()] = bar
    if len(result.get('SPY', {})) < 43:
        raise ValueError('MarketParquet returned insufficient SPY sessions for two-month gains')
    return result
