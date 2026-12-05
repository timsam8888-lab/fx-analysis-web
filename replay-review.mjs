const step = 300;
const day = 86400;
const taipeiOffset = 8 * 3600;
const ratios = [1, 1.3, 1.5, 1.7, 2, 3];
const hoursList = [24, 48, 72];

const localDayStart = time => Math.floor((time + taipeiOffset) / day) * day - taipeiOffset;
const entrySlot = time => Math.floor(((time + taipeiOffset) % day) / (4 * 3600));

function summarize(trades) {
  const closes = new Map();
  let wins = 0;
  let closed = 0;
  for (const trade of trades) {
    if (!Number.isFinite(trade.rMultiple)) continue;
    wins += Number(trade.rMultiple > 1e-12);
    closed += 1;
    closes.set(trade.exitTime, (closes.get(trade.exitTime) ?? 0) + trade.rMultiple);
  }
  let netR = 0;
  let peakR = 0;
  let drawdownR = 0;
  for (const [, result] of [...closes].sort(([a], [b]) => a - b)) {
    netR += result;
    peakR = Math.max(peakR, netR);
    drawdownR = Math.max(drawdownR, peakR - netR);
  }
  return { closed, wins, netR, drawdownR, open: trades.length - closed };
}

function bySession(trades) {
  return Array.from({ length: 6 }, (_, slot) => ({
    slot,
    ...summarize(trades.filter(trade => entrySlot(trade.entryTime) === slot)),
  }));
}

function firstTradeAtOrAfter(trades, time) {
  let low = 0;
  let high = trades.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (trades[mid].entryTime < time) low = mid + 1;
    else high = mid;
  }
  return low;
}

function eligibleStats(trades, cutoff) {
  const windows = Object.fromEntries(hoursList.map(hours => [hours, { closed: 0, wins: 0, netR: 0 }]));
  for (let i = firstTradeAtOrAfter(trades, cutoff - 72 * 3600); i < trades.length; i += 1) {
    const trade = trades[i];
    if (trade.entryTime >= cutoff) break;
    if (!(trade.exitTime + step <= cutoff)) continue;
    for (const hours of hoursList) {
      if (trade.entryTime < cutoff - hours * 3600) continue;
      const row = windows[hours];
      row.closed += 1;
      row.wins += Number(trade.rMultiple > 1e-12);
      row.netR += trade.rMultiple;
    }
  }
  const row72 = windows[72];
  return row72.closed >= 3 && 4 * row72.wins >= 3 * row72.closed
    && row72.netR > 0 && windows[48].netR >= 0 && windows[24].netR >= 0
    ? { ...row72, weightedR: 0.5 * windows[24].netR + 0.3 * windows[48].netR + 0.2 * row72.netR }
    : null;
}

function rankSignal(books, cutoff, style) {
  // The live rotation compares win rate, net R, sample size, then its tie preference.
  const preferred = style === 'steady' ? [1, 1.3, 1.5] : style === 'aggressive' ? [2, 3] : ratios;
  return books.flatMap(book => {
    const stats = eligibleStats(book.closedTrades, cutoff);
    return stats ? [{ rr: book.rr, stats, preferred: Number(preferred.includes(book.rr)) }] : [];
  }).sort((a, b) => b.stats.wins / b.stats.closed - a.stats.wins / a.stats.closed
    || b.stats.netR - a.stats.netR || b.stats.closed - a.stats.closed || b.preferred - a.preferred
    || b.stats.weightedR - a.stats.weightedR
    || Number(Number.isInteger(b.rr)) - Number(Number.isInteger(a.rr)) || a.rr - b.rr);
}

function firstPerStrategy(trades) {
  let availableFrom = -Infinity;
  return [...trades].sort((a, b) => a.entryTime - b.entryTime || a.formedTime - b.formedTime)
    .filter(trade => {
      if (trade.formedTime + step < availableFrom) return false;
      availableFrom = Number.isFinite(trade.exitTime) ? trade.exitTime + step : Infinity;
      return true;
    });
}

function readTrades(id, rr, pair, bars, peerBars, tools) {
  const [backtest] = tools.models[id];
  const options = tools.optionsFor(pair, rr);
  const { trades: closedTrades, openPosition } = id === 4
    ? backtest(bars, peerBars, options)
    : backtest(bars, options);
  const trades = [...closedTrades];
  if (openPosition) {
    trades.push({
      formedTime: openPosition.formedTime ?? bars[openPosition.formedIdx]?.time,
      entryTime: openPosition.entryTime ?? openPosition.fillTime,
    });
  }
  return { rr, trades, closedTrades };
}

async function reviewPair(pair, { start, end, style, category }, tools) {
  const warmStart = start - 7 * day;
  const peer = tools.peers[pair];
  const [source, peerSource] = await Promise.all([
    tools.loadSeries(pair, warmStart, end),
    peer ? tools.loadSeries(peer, warmStart, end).catch(() => ({ bars: [] })) : { bars: [] },
  ]);
  const bars = source.bars.filter(bar => bar.time >= warmStart && bar.time + step <= end);
  const periodBars = bars.filter(bar => bar.time >= start);
  const coverage = { pair, source: source.name, first: periodBars[0]?.time, last: periodBars.at(-1)?.time };
  if (!periodBars.length) return { ...coverage, reason: source.reason || '區間內無五分 K' };

  const warmupEnd = Math.max(bars[0].time + 72 * 3600, (bars[205]?.time ?? Infinity) + step);
  if (periodBars.at(-1).time < warmupEnd) return { ...coverage, reason: '資料不足以重建前 72 小時' };
  const peerBars = peerSource.bars.filter(bar => bar.time >= warmStart && bar.time + step <= end);
  const strategyIds = (tools.strategyGroups[category] ?? tools.strategyGroups.limit)
    .filter(id => id !== 4 || peerBars.length > 0);

  const auto = [];
  const fixed = ratios.map(() => []);
  for (const id of strategyIds) {
    const books = ratios.map(rr => readTrades(id, rr, pair, bars, peerBars, tools));
    const autoStrategy = [];
    const rankings = new Map();
    for (const [index, { rr, trades }] of books.entries()) {
      for (const trade of trades) {
        const signalAt = trade.formedTime + step;
        if (!(signalAt >= Math.max(start, warmupEnd) && signalAt <= trade.entryTime && trade.entryTime + step <= end)) continue;
        if (!rankings.has(signalAt)) rankings.set(signalAt, rankSignal(books, signalAt, style));
        const eligible = rankings.get(signalAt);
        if (!eligible.some(item => item.rr === rr)) continue;
        fixed[index].push(trade);
        if (eligible[0]?.rr === rr) autoStrategy.push(trade);
      }
    }
    auto.push(...firstPerStrategy(autoStrategy));
  }

  return { ...coverage, strategyStart: Math.max(start, warmupEnd), auto, fixed };
}

export async function runReplayReview(pairs, { start, end, style, category }, tools, onProgress = () => {}) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start || end - start > 90 * day
    || localDayStart(start) !== start || localDayStart(end) !== end) {
    throw new Error('請選擇 1 到 90 天的日期區間。');
  }
  const wanted = [...new Set(pairs)];
  const auto = [];
  const fixed = ratios.map(() => []);
  const products = [];
  let cursor = 0;

  async function next() {
    while (cursor < wanted.length) {
      const pair = wanted[cursor++];
      let product;
      try {
        product = await reviewPair(pair, { start, end, style, category }, tools);
      } catch (error) {
        product = { pair, reason: error.message || '資料暫時無法取得' };
      }
      const { auto: trades, fixed: byRatio, ...coverage } = product;
      if (trades) {
        auto.push(...trades);
        byRatio.forEach((rows, index) => fixed[index].push(...rows));
        Object.assign(coverage, summarize(trades));
      }
      products.push(coverage);
      onProgress(products.length, wanted.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(wanted.length, 3) }, next));
  products.sort((a, b) => a.pair.localeCompare(b.pair));
  return {
    auto: summarize(auto),
    fixed: fixed.map((trades, index) => ({ rr: ratios[index], ...summarize(trades), sessions: bySession(trades) })),
    sessions: bySession(auto),
    products,
  };
}
