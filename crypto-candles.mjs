const steps = { '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };

export async function fetchCryptoCandles(pair, interval, { limit = 500, before, signal, closedOnly = true } = {}) {
  const step = steps[interval];
  if (!step || !['BTC/USD', 'ETH/USD'].includes(pair)) throw new Error('Bitstamp 商品或週期不支援');
  const end = typeof before === 'string' ? Date.parse(before) / 1000 : before;
  let cursor = end;
  const candles = new Map();
  for (let remaining = limit; remaining > 0; remaining -= 1000) {
    const count = Math.min(remaining, 1000);
    const url = new URL(`https://www.bitstamp.net/api/v2/ohlc/${pair.replace('/', '').toLowerCase()}/`);
    url.search = new URLSearchParams({ step, limit: count, exclude_current_candle: closedOnly });
    if (Number.isFinite(cursor)) url.searchParams.set('end', cursor - 1);
    const timeout = AbortSignal.timeout(12000);
    const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) {
      const error = new Error(`Bitstamp HTTP ${response.status}`);
      error.code = response.status;
      const retry = Number(response.headers.get('Retry-After'));
      if (retry > 0) error.retryAfterMs = retry * 1000;
      throw error;
    }

    const { data } = await response.json();
    if (data?.pair !== pair || !Array.isArray(data.ohlc)) throw new Error('Bitstamp 回傳的商品或資料不符');
    let earliest = Infinity;
    for (const row of data.ohlc) {
      const [ts, open, high, low, close, volume] = [row.timestamp, row.open, row.high, row.low, row.close, row.volume].map(Number);
      if (!Number.isFinite(ts) || ts >= (cursor ?? Infinity)
        || ![open, high, low, close].every(price => Number.isFinite(price) && price > 0)
        || low > Math.min(open, close) || high < Math.max(open, close)) continue;
      const time = interval === '1d' ? new Date(ts * 1000).toISOString().slice(0, 10) : ts;
      candles.set(time, { time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
      earliest = Math.min(earliest, ts);
    }
    if (!Number.isFinite(earliest) || data.ohlc.length < count) break;
    cursor = earliest;
  }
  return [...candles.values()].sort((a, b) => a.time < b.time ? -1 : Number(a.time > b.time));
}
