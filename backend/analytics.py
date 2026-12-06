"""Aligned price returns and descriptive transaction statistics."""
from bisect import bisect_left, bisect_right
from datetime import date, datetime
from zoneinfo import ZoneInfo
from statistics import mean, median, stdev

HORIZONS = (1, 5, 10, 21, 42, 63, 126, 252)


def days(start, end):
    return (date.fromisoformat(end) - date.fromisoformat(start)).days


def inside(day, asof, window):
    return day is not None and 0 <= days(day, asof) < window


def percentage(start, end):
    return round(100 * (end / start - 1), 6)


def eastern_day(value):
    if len(value) == 10:
        return date.fromisoformat(value).isoformat()
    return datetime.fromisoformat(value).astimezone(ZoneInfo('America/New_York')).date().isoformat()


def metrics(trade, prices, sessions, mode):
    bars = prices.get(trade['ticker'], {}) if trade['asset'] == 'ST' else {}
    benchmark = prices.get('SPY', {})
    published = eastern_day(trade['publication']) if trade['publication'] else None
    available = published or (trade['filed'] if mode == 'filing' else eastern_day(trade['discovered']))
    entry_idx = bisect_right(sessions, available)
    entry = sessions[entry_idx] if entry_idx < len(sessions) else None
    result = dict(delay=days(trade['trade'], trade['filed']),
                  publicDelay=days(trade['trade'], published) if published else None,
                  available=available, entry=entry, entryPrice=None, executionPrice=None, latestPrice=None,
                  priceDate=None, executionReturn=None, executionExcess=None, post=None, excess=None, horizons={})
    if not bars:
        return result
    latest = max(bars)
    result.update(latestPrice=bars[latest][1], priceDate=latest)
    def returns(start, end, price_index):
        if start not in bars or end not in bars or end < start:
            return None, None
        value = percentage(bars[start][price_index], bars[end][1])
        excess = value - percentage(benchmark[start][price_index], benchmark[end][1]) if start in benchmark and end in benchmark else None
        return value, excess
    if trade['trade'] in bars:
        result['executionPrice'] = bars[trade['trade']][1]
        result['executionReturn'], result['executionExcess'] = returns(trade['trade'], latest, 1)
    if entry in bars:
        result['entryPrice'] = bars[entry][0]
        result['post'], result['excess'] = returns(entry, latest, 0)
        for horizon in HORIZONS:
            index = entry_idx + horizon
            if index < len(sessions):
                value, excess = returns(entry, sessions[index], 0)
                if value is not None:
                    result['horizons'][str(horizon)] = dict(value=value, excess=excess, date=sessions[index])
    return result


def dashboard_gains(trade, prices, sessions, previous=None):
    """Retain completed returns and extend them across overlapping free price windows."""
    if trade['action'] != 'Purchase' or trade['asset'] != 'ST':
        return {}, None, {}
    available = eastern_day(trade['publication']) if trade['publication'] else trade['filed']
    previous = previous or {}
    checkpoint = previous.get('dashboardGainCheckpoint')
    if checkpoint and checkpoint['available'] != available:
        checkpoint, previous = None, {}
    gains = dict(previous.get('dashboardGains', {})) if checkpoint else {}
    dates = dict(previous.get('dashboardGainDates', {})) if checkpoint else {}
    if checkpoint:
        dates[str(checkpoint['sessions'])] = checkpoint['date']
    bars = prices.get(trade['ticker'], {})
    if not sessions or not bars or ('252' in gains and len(dates) >= len(gains)):
        return gains, checkpoint, dates

    entry = bisect_right(sessions, available)
    if available >= sessions[0] and entry < len(sessions) and sessions[entry] in bars:
        anchor = entry
        elapsed = 0
        base = bars[sessions[entry]][0]
        factor = 1.0
    elif checkpoint and checkpoint['date'] in bars:
        anchor = bisect_right(sessions, checkpoint['date']) - 1
        if anchor < 0 or sessions[anchor] != checkpoint['date']:
            return gains, checkpoint, dates
        elapsed = checkpoint['sessions']
        base = bars[checkpoint['date']][1]
        factor = 1 + gains[str(elapsed)] / 100
    else:
        return gains, checkpoint, dates

    for horizon in range(21, 253, 21):
        target = anchor + horizon - elapsed
        if horizon <= elapsed or target >= len(sessions) or sessions[target] not in bars:
            continue
        close = bars[sessions[target]][1]
        dates[str(horizon)] = sessions[target]
        gains[str(horizon)] = percentage(base, factor * close)
        if not checkpoint or horizon >= checkpoint['sessions']:
            checkpoint = {'available': available, 'date': sessions[target], 'sessions': horizon}
    return gains, checkpoint, dates


def approval_returns(approvals, prices, sessions):
    """Publish percentage moves only, using comparable adjusted closing prices."""
    result = {}
    if not sessions:
        return result
    for approval in approvals:
        signed = approval['date']
        if signed < sessions[0]:
            continue
        index = bisect_left(sessions, signed)
        if index >= len(sessions) - 1:
            continue
        entry, latest = sessions[index], sessions[-1]
        moves = []
        for ticker in (value.strip() for value in approval['ticker'].split(',')):
            bars = prices.get(ticker, {})
            if entry in bars and latest in bars:
                moves.append({'ticker': ticker, 'value': percentage(bars[entry][1], bars[latest][1]),
                              'start': entry, 'end': latest})
        if moves:
            result[approval['id']] = moves
    return result


def member_stats(rows, asof, start):
    delay = [row['delay'] for row in rows]
    buys = [row for row in rows if row['action'] == 'Purchase' and row['asset'] == 'ST']
    samples = [row['horizons']['21'] for row in buys if '21' in row['horizons']]
    returns = [sample['value'] for sample in samples]
    excess = [sample['excess'] for sample in samples if sample['excess'] is not None]
    return dict(trades=len(rows), recent=sum(inside(row['trade'], asof, 30) for row in rows),
                avgDelay=mean(delay) if delay else None, medDelay=median(delay) if delay else None,
                monthly=len(rows) / max(1, (days(start, asof) + 1) / 30.4375),
                sample=len(samples), mean21=mean(returns) if returns else None, median21=median(returns) if returns else None,
                deviation21=stdev(returns) if len(returns) > 1 else None,
                win=100 * mean(value > 0 for value in returns) if returns else None,
                beat=100 * mean(value > 0 for value in excess) if excess else None,
                excess21=mean(excess) if excess else None)
