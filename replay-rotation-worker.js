'use strict';
importScripts('./instruments.js?v=20261204btc', './range-scan.js?v=20261205periods', './daily-rotation.js?v=20261205review');

const stepByInterval = { '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400 };
const peers = { 'BTC/USD': cryptoInstruments['BTC/USD'].peer, 'GBP/USD': 'EUR/USD', 'XAU/USD': 'XAG/USD', 'XAG/USD': 'XAU/USD' };
const pipSizes = { 'USD/JPY': 0.01, 'AUD/JPY': 0.01, 'XAU/USD': 0.01, 'XAG/USD': 0.001 };
const models = [
  null,
  [backtestSmcStrategy, scanFreshSmcBull, scanFreshSmcBear],
  [backtestAsianOrbStrategy, scanFreshAsianOrbBull, scanFreshAsianOrbBear],
  [backtestTripleStStrategy, scanFreshTripleStBull, scanFreshTripleStBear],
  [backtestSmtDivergenceStrategy, scanFreshSmtBull, scanFreshSmtBear],
  [backtestZoneRejectionStrategy, scanFreshZoneRejectBull, scanFreshZoneRejectBear],
  [backtestDonchianCompressionStrategy, scanFreshDonchianBull, scanFreshDonchianBear],
  [backtestMarketPullbackWindowStrategy, scanFreshMarketPullbackBull, scanFreshMarketPullbackBear],
  [backtestMarketTrendPullStrategy, scanFreshMarketTrendPullBull, scanFreshMarketTrendPullBear],
  [backtestMarketEmaCrossStrategy, scanFreshMarketEmaCrossBull, scanFreshMarketEmaCrossBear],
  [backtestMarketRsi2Strategy, scanFreshMarketRsi2Bull, scanFreshMarketRsi2Bear],
  [backtestMarketReverseRsiStrategy, scanFreshMarketReverseRsiBull, scanFreshMarketReverseRsiBear],
  [backtestMarketBbReversionStrategy, scanFreshMarketBbReversionBull, scanFreshMarketBbReversionBear],
];
const hoursList = [24, 48, 72];
const archives = new Map();
let snapshot;
const cryptoWindows = new Map();

async function cryptoWindow(pair, interval, cutoff, count) {
  const key = `${pair}:${interval}`;
  const step = stepByInterval[interval];
  const cached = cryptoWindows.get(key);
  if (cached && cached.cutoff >= cutoff && cached.bars[0]?.time <= cutoff - step * count) {
    return cached.bars;
  }
  const { fetchCryptoCandles } = await import('./crypto-candles.mjs?v=20261204btc');
  // Warm the cache with future bars already in history. closedWindow gates all calculations at cutoff.
  const end = cutoff + 100 * step;
  const bars = await fetchCryptoCandles(pair, interval, { limit: count + 100, before: end });
  cryptoWindows.set(key, { cutoff: Math.min(end, (bars.at(-1)?.time ?? 0) + step), bars });
  return bars;
}

function readArchive(pair, interval) {
  const key = interval + ':' + pair;
  if (!archives.has(key)) {
    const promise = import('./replay-archive.mjs?v=20261203')
      .then(({ readReplayArchive }) => readReplayArchive(pair, interval, new AbortController().signal))
      .catch(() => {
        archives.delete(key);
        return [];
      });
    archives.set(key, promise);
  }
  return archives.get(key);
}

function afterTime(bars, time) {
  let low = 0;
  let high = bars.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (bars[mid].time <= time) low = mid + 1;
    else high = mid;
  }
  return low;
}

function closedWindow(bars, cutoff, step, maxBars, startTime) {
  const end = afterTime(bars, cutoff - step);
  const start = startTime == null ? end - maxBars : afterTime(bars, startTime - 1) - maxBars;
  return bars.slice(Math.max(0, start), end);
}

function optionsFor(pair, rr) {
  const pipSize = specialInstruments[pair]?.pip ?? pipSizes[pair] ?? (pair.endsWith('/JPY') ? 0.01 : 0.0001);
  return { rr, pipSize, spread: proTradeCost(pipSize, pair), isMetal: pair.startsWith('XA'), killzoneOnly: true };
}

async function buildSnapshot(pairs, cutoff) {
  const step = 300;
  const start = cutoff - 72 * 3600;
  const symbols = [...new Set([...pairs, ...pairs.map(pair => peers[pair]).filter(Boolean)])];
  const series = new Map();
  // Bound concurrent downloads and Parquet decodes.
  for (let i = 0; i < symbols.length; i += 3) {
    await Promise.all(symbols.slice(i, i + 3).map(async (pair) => {
      const bars = cryptoInstruments[pair] ? await cryptoWindow(pair, '5m', cutoff, 1500) : await readArchive(pair, '5m');
      if (!bars.length || bars[0].time > start || cutoff > bars.at(-1).time + step + 3 * 3600) return;
      const closed = closedWindow(bars, cutoff, step, 450, start);
      if (closed.length >= 200) series.set(pair, closed);
    }));
  }
  const covered = pairs.filter(pair => series.has(pair));
  const byRr = Object.fromEntries((pairs.some(pair => cryptoInstruments[pair]) ? [1, 1.3, 1.5, 1.7, 2, 3] : [1, 1.5, 2, 3]).map(rr => [
    rr,
    Object.fromEntries(hoursList.map(hours => [hours, {}])),
  ]));
  for (const pair of covered) {
    const bars = series.get(pair);
    const peerBars = series.get(peers[pair]);
    for (const [rr, windows] of Object.entries(byRr)) {
      for (const hours of hoursList) windows[hours][pair] = {};
      for (const id of (cryptoInstruments[pair] ? strategyGroups.all : strategyGroups.limit)) {
        if (id === 4 && !peerBars) continue;
        const [backtest] = models[id];
        const options = optionsFor(pair, Number(rr));
        const result = id === 4 ? backtest(bars, peerBars, options) : backtest(bars, options);
        for (const hours of hoursList) {
          const startTime = cutoff - hours * 3600;
          const trades = result.trades.filter(trade => trade.entryTime >= startTime && trade.exitTime + step <= cutoff);
          windows[hours][pair][id] = {
            closed: trades.length,
            wins: trades.filter(trade => trade.rMultiple > 1e-12).length,
            netR: trades.reduce((sum, trade) => sum + trade.rMultiple, 0),
          };
        }
      }
    }
  }
  return { cutoff, covered, byRr };
}

function scanWeekend(time) {
  const date = new Date(time * 1000);
  const day = date.getUTCDay();
  const hour = date.getUTCHours();
  return day === 6 || (day === 5 && hour >= 22) || (day === 0 && hour < 21);
}

async function scanWindow(pair, interval, cutoff) {
  const step = stepByInterval[interval];
  if (cryptoInstruments[pair]) return closedWindow(await cryptoWindow(pair, interval, cutoff, 500), cutoff, step, 500);
  const rawInterval = interval === '3m' ? '1m' : interval;
  const bars = await readArchive(pair, rawInterval);
  if (interval !== '3m') return closedWindow(bars, cutoff, step, 500);

  const closed = closedWindow(bars, Math.floor(cutoff / step) * step, 60, 1500);
  const combined = [];
  for (const bar of closed) {
    const time = Math.floor(bar.time / step) * step;
    const last = combined.at(-1);
    if (last?.time !== time) {
      combined.push({ ...bar, time });
    } else {
      last.high = Math.max(last.high, bar.high);
      last.low = Math.min(last.low, bar.low);
      last.close = bar.close;
      last.volume += bar.volume;
    }
  }
  return combined;
}

async function scanSelected(job, interval, cutoff) {
  const step = stepByInterval[interval];
  const peer = job.stratId === 4 ? peers[job.pair] : null;
  const [bars, peerData] = await Promise.all([
    scanWindow(job.pair, interval, cutoff),
    peer ? scanWindow(peer, interval, cutoff) : [],
  ]);
  if (!bars.length || bars.at(-1).time + step < cutoff - step) return { ready: false, signals: [] };
  const options = { ...optionsFor(job.pair, job.rr), peerData };
  let ready = false;
  const signals = [];
  for (const scan of models[job.stratId].slice(1)) {
    const result = scan(bars, step, cutoff, cryptoInstruments[job.pair] ? () => false : scanWeekend, options);
    ready ||= result.ready;
    if (result.match?.smcPlan && (result.match.signalStatus === 'pending' || (result.match.signalStatus === 'fresh-entry' && result.match.smcPlan.orderType === 'market'))) {
      signals.push({ pair: job.pair, label: job.stratLabel, rr: job.rr, order: result.match.smcPlan });
    }
  }
  return { ready, signals };
}

let replayTimeline = null;
self.onmessage = async ({ data: { id, cutoff, interval, pair, style, includeWatch, review, seek } }) => {
  try {
    if (seek && replayTimeline) {
      const { getTimelinePicks } = await import('./replay-review.mjs?v=20261205periods');
      const { series, style: timelineStyle, tools } = replayTimeline;
      let covered = 0;
      const picks = getTimelinePicks(series, cutoff, timelineStyle, tools, count => { covered = count; });
      self.postMessage({ id, cutoff, picks, covered });
      return;
    }
    if (review) {
      const [{ runReplayReview }, { createReviewSeriesLoader }] = await Promise.all([
        import('./replay-review.mjs?v=20261205periods'),
        import('./replay-review-data.mjs?v=20261205history'),
      ]);
      const loadSeries = createReviewSeriesLoader(review, { cryptoInstruments, specialInstruments, peers });
      const tools = { models, peers, optionsFor, loadSeries, strategyGroups, cryptoInstruments, scanWeekend };
      const series = [];
      const result = await runReplayReview(review.pairs, review, tools,
        (done, total) => self.postMessage({ id, progress: { done, total } }),
        item => series.push(item));
      if (review.timeline) replayTimeline = { series, style: review.style, tools };
      self.postMessage({ id, result });
      return;
    }
    const fileInterval = interval === '3m' ? '1m' : interval;
    for (const key of archives.keys()) {
      const [cachedInterval, cachedPair] = key.split(':');
      const neededPair = cachedPair === pair || cachedPair === peers[pair];
      if (!neededPair || (cachedInterval !== '5m' && cachedInterval !== fileInterval)) archives.delete(key);
    }
    const rankCutoff = Math.floor(cutoff / 300) * 300;
    if (snapshot?.cutoff !== rankCutoff || snapshot.pair !== pair) {
      snapshot = { ...await buildSnapshot([pair], rankCutoff), pair };
    }
    const { primary, watch, avoid } = computeDailyRotation(snapshot, snapshot.covered, style, cryptoInstruments[pair] ? { strategyIds: strategyGroups.all } : {});
    const jobs = includeWatch ? [...primary, ...watch] : primary;
    const signals = [];
    const scanned = [];
    if (stepByInterval[interval]) {
      for (let i = 0; i < jobs.length; i += 3) {
        const results = await Promise.all(jobs.slice(i, i + 3).map(job => scanSelected(job, interval, cutoff)));
        for (const [index, result] of results.entries()) {
          if (result.ready) scanned.push(jobs[i + index].pair);
          signals.push(...result.signals);
        }
      }
    }
    self.postMessage({ id, result: { primary, watch, avoid, covered: snapshot.covered.length, scanned, jobs: jobs.length, signals } });
  } catch (error) {
    self.postMessage({ id, error: error.message || '計算失敗' });
  }
};
