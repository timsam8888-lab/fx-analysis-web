import { readReplayArchive } from './replay-archive.mjs?v=20261203';
import { readRecentReplayRange } from './replay-recent.mjs?v=20261205';
import { fetchCryptoCandles } from './crypto-candles.mjs?v=20261204btc';

const step = 300;
const day = 86400;

function parseCandle(time, prices, volume) {
  const [open, high, low, close] = prices.map(Number);
  if (!Number.isFinite(time) || ![open, high, low, close].every(value => Number.isFinite(value) && value > 0)
    || high < Math.max(open, close) || low > Math.min(open, close)) return null;
  return { time, open, high, low, close, volume: Number(volume) || 0 };
}

async function readOanda(pair, from, end, token, live, specialInstruments) {
  const host = live ? 'api-fxtrade.oanda.com' : 'api-fxpractice.oanda.com';
  const instrument = specialInstruments[pair]?.oanda ?? pair.replace('/', '_');
  const url = new URL(`https://${host}/v3/instruments/${instrument}/candles`);
  const bars = [];
  for (let start = from; start < end; start += 14 * day) {
    const to = Math.min(start + 14 * day, end);
    url.search = new URLSearchParams({
      from: new Date(start * 1000).toISOString(),
      to: new Date(to * 1000).toISOString(),
      granularity: 'M5',
      price: 'M',
    });
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`OANDA HTTP ${response.status}`);
    const payload = await response.json();
    if (payload.instrument !== instrument || payload.granularity !== 'M5' || !Array.isArray(payload.candles)) {
      throw new Error('OANDA 回傳的商品或週期不符');
    }
    for (const row of payload.candles) {
      if (!row.complete || !row.mid) continue;
      const time = Date.parse(row.time) / 1000;
      if (time < start || time >= to) continue;
      const bar = parseCandle(time, [row.mid.o, row.mid.h, row.mid.l, row.mid.c], row.volume);
      if (bar) bars.push(bar);
    }
  }
  return bars.sort((a, b) => a.time - b.time);
}

export function createReviewSeriesLoader({ archivePairs, token, live }, { cryptoInstruments, specialInstruments, peers }) {
  const pairedSymbols = new Set(Object.values(peers));
  const shared = new Map();
  const availableArchives = new Set(archivePairs);
  let recentRange;

  async function load(pair, from, end) {
    if (cryptoInstruments[pair]) {
      const limit = Math.ceil((end - from) / step);
      const bars = await fetchCryptoCandles(pair, '5m', { before: end, limit });
      return { name: 'Bitstamp', bars };
    }

    recentRange ??= readRecentReplayRange(from, end).catch(() => []);
    const symbol = pair.replace('/', '');
    const recent = (await recentRange).flatMap(chunk => Array.isArray(chunk[symbol]) ? chunk[symbol] : [])
      .filter(row => Array.isArray(row) && row[0] >= from && row[0] + step <= end)
      .map(([time, open, high, low, close, volume]) => parseCandle(time, [open, high, low, close], volume))
      .filter(Boolean);
    const minute = Math.floor(Date.now() / 1000 / step) * step;
    const usableEnd = Math.min(end, minute);
    const covers = bars => bars.length && bars[0].time <= from + 3 * day && bars.at(-1).time + step >= usableEnd - 3 * day;
    const recentName = '網站近期歷史（OANDA 行情）';
    if (covers(recent)) return { name: recentName, bars: recent };

    let historical = [];
    if (availableArchives.has(pair)) {
      try {
        historical = (await readReplayArchive(pair, '5m', new AbortController().signal))
          .filter(bar => bar.time >= from && bar.time + step <= end);
      } catch { /* The recent archive may still cover this period. */ }
    }
    const store = new Map([...historical, ...recent].map(bar => [bar.time, bar]));
    const archive = [...store.values()].sort((a, b) => a.time - b.time);
    const name = historical.length && recent.length ? '歷史資料庫＋網站近期歷史' : recent.length ? recentName : '歷史資料庫';
    if (covers(archive)) return { name, bars: archive };
    if (token && from < usableEnd) {
      try {
        const bars = await readOanda(pair, from, usableEnd, token, live, specialInstruments);
        const inPeriod = series => series.filter(bar => bar.time >= from + 7 * day).length;
        if (inPeriod(bars) > inPeriod(archive) || (bars.length > archive.length && inPeriod(bars) === inPeriod(archive))) {
          return { name: 'OANDA', bars };
        }
      } catch (error) {
        if (!archive.length) return { name: 'OANDA', bars: [], reason: error.message };
      }
    }
    return {
      name: archive.length ? name : '',
      bars: archive,
      reason: archive.length || token ? '區間內無五分 K' : '此區間缺歷史資料，可使用首頁已設定的 OANDA Token',
    };
  }

  return (pair, from, end) => {
    if (!pairedSymbols.has(pair)) return load(pair, from, end);
    if (!shared.has(pair)) shared.set(pair, load(pair, from, end));
    return shared.get(pair);
  };
}
