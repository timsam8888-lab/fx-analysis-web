"""Collect read-only, public OANDA chart candles for the strategy dashboard."""
import asyncio
import json
import re
import secrets
import sys
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import urlopen

import websockets

SYMBOLS = json.loads(subprocess.check_output(
    ['node', '-p', "JSON.stringify(require('./instruments.js').flatMap(([, rows]) => rows.map(([pair]) => pair.replace('/', ''))))"],
    cwd=Path(__file__).resolve().parent.parent,
))
ENERGY_ALIASES = {'BRUSD': 'BCOUSD', 'XNGUSD': 'NATGASUSD', 'XTIUSD': 'WTICOUSD'}
CRYPTO_SYMBOLS = {'BTCUSD': 'BTC/USD', 'ETHUSD': 'ETH/USD'}
ENDPOINT = 'wss://data.tradingview.com/socket.io/websocket'


def packet(method, args):
    body = json.dumps({'m': method, 'p': args}, separators=(',', ':'))
    return f'~m~{len(body)}~m~{body}'


async def candles(symbol):
    session = 'cs_' + secrets.token_hex(6)
    ticker = 'OANDA:' + symbol
    query = '=' + json.dumps({'symbol': ticker, 'adjustment': 'splits', 'session': 'regular'})
    requests = [
        ('set_auth_token', ['unauthorized_user_token']),
        ('chart_create_session', [session, '']),
        ('switch_timezone', [session, 'Etc/UTC']),
        ('resolve_symbol', [session, 'symbol', query]),
        ('create_series', [session, 's1', 's1', 'symbol', '5', 2200, '']),
    ]
    rows = {}
    async with asyncio.timeout(24):
        async with websockets.connect(
            ENDPOINT, origin='https://www.tradingview.com', open_timeout=10, close_timeout=1
        ) as socket:
            for method, args in requests:
                await socket.send(packet(method, args))
            async for message in socket:
                for part in re.split(r'~m~\d+~m~', message):
                    if part.startswith('~h~'):
                        await socket.send(f'~m~{len(part)}~m~{part}')
                    if not part.startswith('{'):
                        continue
                    update = json.loads(part)
                    method, args = update.get('m'), update.get('p', [])
                    if method in ('symbol_error', 'series_error', 'critical_error'):
                        raise RuntimeError(f'{ticker} {method}')
                    if method == 'symbol_resolved' and args[2].get('full_name') != ticker:
                        raise RuntimeError(f'Unexpected chart symbol for {ticker}')
                    if method in ('timescale_update', 'du') and len(args) > 1:
                        for bar in args[1].get('s1', {}).get('s', []):
                            values = bar.get('v')
                            if values and len(values) >= 5:
                                rows[values[0]] = values
                    if method == 'series_completed' and len(args) >= 2 and args[1] == 's1':
                        if len(rows) < 1000:
                            raise RuntimeError(f'{ticker} returned only {len(rows)} bars')
                        return [rows[t] for t in sorted(rows)]
    raise RuntimeError(f'{ticker} did not finish loading')


def crypto_candles(symbol):
    pair = CRYPTO_SYMBOLS[symbol]
    rows = {}
    end = None
    for limit in (1000, 1000, 200):
        params = {'step': 300, 'limit': limit, 'exclude_current_candle': 'true'}
        if end is not None:
            params['end'] = end
        url = f'https://www.bitstamp.net/api/v2/ohlc/{symbol.lower()}/?{urlencode(params)}'
        with urlopen(url, timeout=12) as response:
            data = json.load(response)['data']
        if data['pair'] != pair:
            raise RuntimeError(f'Unexpected Bitstamp symbol for {symbol}')
        batch = data['ohlc']
        if not batch:
            break
        for bar in batch:
            time = int(bar['timestamp'])
            rows[time] = [time, *[float(bar[key]) for key in ('open', 'high', 'low', 'close', 'volume')]]
        end = min(int(bar['timestamp']) for bar in batch) - 1
    if len(rows) < 1000:
        raise RuntimeError(f'{symbol} returned only {len(rows)} bars')
    return [rows[t] for t in sorted(rows)]


async def collect(output):
    started = datetime.now(timezone.utc)
    slots = asyncio.Semaphore(3)

    async def fetch(symbol):
        async with slots:
            for attempt in range(3):
                try:
                    rows = await asyncio.to_thread(crypto_candles, symbol) if symbol in CRYPTO_SYMBOLS else await candles(ENERGY_ALIASES.get(symbol, symbol))
                    print(f'{symbol} {len(rows)} bars', flush=True)
                    return symbol, rows
                except (OSError, RuntimeError, TimeoutError, URLError, ValueError, KeyError, websockets.WebSocketException) as error:
                    if attempt == 2:
                        print(f'Unable to load {symbol}: {error}', file=sys.stderr, flush=True)
                        return symbol, None
                    await asyncio.sleep(2 ** attempt)

    batches = await asyncio.gather(*(fetch(symbol) for symbol in dict.fromkeys([*SYMBOLS, *CRYPTO_SYMBOLS])))
    payload = {'provider': 'OANDA（TradingView）／Bitstamp', 'fetchedAt': int(started.timestamp()), 'symbols': {symbol: rows for symbol, rows in batches if rows is not None}}
    output.write_text(json.dumps(payload, separators=(',', ':')), encoding='utf-8')


if __name__ == '__main__':
    asyncio.run(collect(Path(sys.argv[1])))
