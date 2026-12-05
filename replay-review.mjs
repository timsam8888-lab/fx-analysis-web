const baseStep = 300;
const replaySteps = { '5m': 300, '30m': 1800, '1h': 3600, '4h': 14400 };

function aggregateReplayBars(bars, step) {
  if (step === baseStep) return bars;
  const buckets = [];
  let candle;
  let count = 0;
  for (const bar of bars) {
    const time = Math.floor(bar.time / step) * step;
    if (candle?.time !== time) {
      candle = { ...bar, time };
      count = 1;
    } else {
      candle.high = Math.max(candle.high, bar.high);
      candle.low = Math.min(candle.low, bar.low);
      candle.close = bar.close;
      candle.volume = (candle.volume || 0) + (bar.volume || 0);
      count += 1;
    }
    if (count === step / baseStep) buckets.push(candle);
  }
  return buckets;
}
const day = 86400;
const taipeiOffset = 8 * 3600;
const ratios = [1, 1.3, 1.5, 1.7, 2, 3];
const hoursList = [24, 48, 72];

const localDayStart = time => Math.floor((time + taipeiOffset) / day) * day - taipeiOffset;
const entrySlot = time => Math.floor(((time + taipeiOffset) % day) / 3600);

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
  return Array.from({ length: 24 }, (_, slot) => ({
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

function eligibleStats(trades, cutoff, step) {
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
    ? { ...row72, closed24: windows[24].closed, netR24: windows[24].netR, weightedR: 0.5 * windows[24].netR + 0.3 * windows[48].netR + 0.2 * row72.netR }
    : null;
}

function rankSignal(books, cutoff, style, step) {
  // The live rotation compares win rate, net R, sample size, then its tie preference.
  const preferred = style === 'steady' ? [1, 1.3, 1.5] : style === 'aggressive' ? [2, 3] : ratios;
  return books.flatMap(book => {
    const stats = eligibleStats(book.closedTrades, cutoff, step);
    return stats ? [{ id: book.id, rr: book.rr, stats, preferred: Number(preferred.includes(book.rr)) }] : [];
  }).sort((a, b) => b.stats.wins / b.stats.closed - a.stats.wins / a.stats.closed
    || b.stats.netR - a.stats.netR || b.stats.closed - a.stats.closed || b.preferred - a.preferred
    || b.stats.weightedR - a.stats.weightedR
    || Number(Number.isInteger(b.rr)) - Number(Number.isInteger(a.rr)) || a.rr - b.rr || a.id - b.id);
}

function onePositionAtATime(trades, step) {
  let availableFrom = -Infinity;
  return [...trades].sort((a, b) => a.entryTime - b.entryTime || a.formedTime - b.formedTime)
    .filter(trade => {
      if (trade.formedTime + step < availableFrom) return false;
      availableFrom = Number.isFinite(trade.exitTime) ? trade.exitTime + step : Infinity;
      return true;
    });
}

function readTrades(id, rr, pair, bars, peerBars, step, tools) {
  const [backtest] = tools.models[id];
  const options = { ...tools.optionsFor(pair, rr), barStepSeconds: step };
  const { trades: closedTrades, openPosition } = id === 4
    ? backtest(bars, peerBars, options)
    : backtest(bars, options);
  const trades = [...closedTrades];
  if (openPosition) {
    trades.push({
      formedTime: openPosition.formedTime ?? bars[openPosition.formedIdx]?.time,
      entryTime: openPosition.entryTime ?? openPosition.fillTime,
      dir: openPosition.dir,
      entry: openPosition.entry,
      slPrice: openPosition.initialSl ?? openPosition.slPrice ?? openPosition.sl,
      tpPrice: openPosition.tpPrice ?? openPosition.tp,
    });
  }
  return { id, rr, trades, closedTrades };
}

function scanBestAtCutoff(pick, pair, bars, peerBars, cutoff, step, tools) {
  const options = { ...tools.optionsFor(pair, pick.rr), peerData: peerBars.slice(-500) };
  const isClosed = tools.cryptoInstruments?.[pair] ? () => false : tools.scanWeekend;
  const window = bars.slice(-500);
  const signals = tools.models[pick.id].slice(1).flatMap(scan => {
    const match = scan(window, step, cutoff, isClosed, options).match;
    const plan = match?.smcPlan;
    if (!plan || !['pending', 'fresh-entry'].includes(match.signalStatus)
      || ![plan.entry, plan.sl, plan.tp].every(Number.isFinite)) return [];
    return [{ dir: plan.dir, type: plan.orderType, entry: plan.entry, sl: plan.sl, tp: plan.tp }];
  });
  return { ...pick, cutoff, signals };
}

async function reviewPair(pair, { start, end, style, timeline, targets, step, strategyIds }, tools) {
  const warmStart = start - Math.max(7 * day, Math.ceil(220 * step / day * 1.6) * day);
  const peer = strategyIds.includes(4) ? tools.peers[pair] : null;
  const [source, peerSource] = await Promise.all([
    tools.loadSeries(pair, warmStart, end),
    peer ? tools.loadSeries(peer, warmStart, end).catch(() => ({ bars: [] })) : { bars: [] },
  ]);
  const bars = aggregateReplayBars(source.bars, step).filter(bar => bar.time >= warmStart && bar.time + step <= end);
  const periodBars = bars.filter(bar => bar.time >= start);
  const coverage = { pair, source: source.name, first: periodBars[0]?.time, last: periodBars.at(-1)?.time };
  if (!periodBars.length) return { ...coverage, reason: source.reason || (step === baseStep ? '區間內無五分 K' : '區間內無完整 K 棒') };

  const warmupEnd = Math.max(bars[0].time + 72 * 3600, (bars[205]?.time ?? Infinity) + step);
  if (periodBars.at(-1).time + step < warmupEnd) return { ...coverage, strategyStart: warmupEnd, reason: step === baseStep ? '有 K 線，但前 72 小時行情不足' : '此週期的歷史 K 棒不足，請試較短週期或其他日期' };
  const peerBars = aggregateReplayBars(peerSource.bars, step).filter(bar => bar.time >= warmStart && bar.time + step <= end);
  const availableIds = strategyIds.filter(id => id !== 4 || peerBars.length > 0);
  const books = availableIds.flatMap(id => targets.map(rr => readTrades(id, rr, pair, bars, peerBars, step, tools)));
  const auto = [];
  const fixed = targets.map(() => []);
  const rankings = new Map();
  const outcomes = new Map();
  for (const book of books) {
    const eligibleTrades = [];
    for (const trade of book.trades) {
      const signalAt = trade.formedTime + step;
      if (!(signalAt >= Math.max(start, warmupEnd) && signalAt <= trade.entryTime && trade.entryTime + step <= end)) continue;
      if (!rankings.has(signalAt)) {
        const ranked = rankSignal(books, signalAt, style, step);
        rankings.set(signalAt, { eligible: ranked, auto: ranked[0], fixed: targets.map(rr => ranked.find(pick => pick.rr === rr)) });
      }
      const ranked = rankings.get(signalAt);
      const index = targets.indexOf(book.rr);
      if (timeline && Number.isFinite(trade.rMultiple) && ranked.eligible.some(candidate => candidate.id === book.id && candidate.rr === book.rr)) {
        eligibleTrades.push({ exitTime: trade.exitTime, rMultiple: trade.rMultiple });
      }
      if (ranked.fixed[index]?.id === book.id) fixed[index].push(trade);
      if (ranked.auto?.id === book.id && ranked.auto.rr === book.rr) auto.push(timeline ? { ...trade, pair, strategy: book.id, rr: book.rr } : trade);
    }
    if (eligibleTrades.length) outcomes.set(`${book.id}:${book.rr}`, eligibleTrades);
  }

  const cutoff = coverage.last + step;
  const selectedDay = localDayStart(coverage.last) === end - day;
  const pick = selectedDay && cutoff >= warmupEnd ? rankSignal(books, cutoff, style, step)[0] : null;
  const closingPlan = pick ? scanBestAtCutoff(pick, pair, bars, peerBars, cutoff, step, tools) : null;
  return { ...coverage, strategyStart: Math.max(start, warmupEnd), closingPlan, selectedDay,
    auto: onePositionAtATime(auto, step), fixed: fixed.map(trades => onePositionAtATime(trades, step)),
    timeline: timeline ? { pair, bars, peerBars, warmupEnd, outcomes, step, books: books.map(({ id, rr, closedTrades }) => ({ id, rr, closedTrades })) } : null };
}

export async function runReplayReview(pairs, { start, end, style, timeline = false, selectedRatios = ratios, interval = '5m', strategyGroup = 'all' }, tools, onProgress = () => {}, onTimeline = () => {}) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start || end - start > 90 * day
    || localDayStart(start) !== start || localDayStart(end) !== end) {
    throw new Error('請選擇 1 到 90 天的日期區間。');
  }
  const step = replaySteps[interval];
  if (!step) throw new Error('不支援的覆盤週期。');
  const strategyIds = Object.hasOwn(tools.strategyGroups, strategyGroup) ? tools.strategyGroups[strategyGroup] : null;
  if (!strategyIds) throw new Error('不支援的掃描方案。');
  const targets = ratios.filter(rr => selectedRatios.includes(rr));
  if (!targets.length) throw new Error('請至少勾選一種停損停利比。');
  const wanted = [...new Set(pairs)];
  const auto = [];
  const fixed = targets.map(() => []);
  const products = [];
  let cursor = 0;

  async function next() {
    while (cursor < wanted.length) {
      const pair = wanted[cursor++];
      let product;
      try {
        product = await reviewPair(pair, { start, end, style, timeline, targets, step, strategyIds }, tools);
      } catch (error) {
        product = { pair, reason: error.message || '資料暫時無法取得' };
      }
      const { auto: trades, fixed: byRatio, timeline: series, ...coverage } = product;
      if (trades) {
        auto.push(...trades);
        if (series) onTimeline(series);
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
    fixed: fixed.map((trades, index) => ({ rr: targets[index], ...summarize(trades), sessions: bySession(trades) })),
    sessions: bySession(auto),
    products,
    ...(timeline ? { trades: auto.map(trade => ({
      pair: trade.pair, strategy: trade.strategy, rr: trade.rr, dir: trade.dir,
      formedTime: trade.formedTime, entryTime: trade.entryTime, exitTime: trade.exitTime,
      entry: trade.entry, exit: trade.exit, sl: trade.slPrice ?? trade.sl, tp: trade.tpPrice ?? trade.tp,
      rMultiple: trade.rMultiple, reason: trade.reason,
    })).sort((a, b) => a.entryTime - b.entryTime || a.pair.localeCompare(b.pair)) } : {}),
  };
}

export function getTimelinePicks(series, cutoff, style, tools, onCoverage = () => {}) {
  const jobs = [];
  let covered = 0;
  for (const { pair, bars, peerBars, warmupEnd, books, outcomes, step = baseStep } of series) {
    if (cutoff < warmupEnd) continue;
    let low = 0;
    let high = bars.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (bars[middle].time + step <= cutoff) low = middle + 1;
      else high = middle;
    }
    const latest = bars[low - 1];
    if (!latest) continue;
    const isCrypto = Boolean(tools.cryptoInstruments?.[pair]);
    const closure = !isCrypto && tools.scanWeekend?.(cutoff - 1);
    const freshness = cutoff - (latest.time + step);
    if (freshness > (closure ? 72 * 3600 : isCrypto ? step : 90 * 60)) continue;
    covered += 1;
    const ranked = rankSignal(books, cutoff, style, step);
    if (!ranked.length) continue;
    // Like the live rotation, keep the highest-ranked qualifying target per strategy.
    const seen = new Set();
    const window = bars.slice(Math.max(0, low - 500), low);
    const peerWindow = peerBars.filter(bar => bar.time + step <= cutoff).slice(-500);
    for (const pick of ranked) {
      if (seen.has(pick.id)) continue;
      seen.add(pick.id);
      const result = !closure && freshness <= step
        ? scanBestAtCutoff(pick, pair, window, peerWindow, cutoff, step, tools)
        : { ...pick, cutoff, signals: [] };
      const settled = outcomes?.get(`${pick.id}:${pick.rr}`)?.filter(trade => trade.exitTime + step <= cutoff) ?? [];
      jobs.push({ pair, ...result, period: {
        closed: settled.length,
        wins: settled.filter(trade => trade.rMultiple > 1e-12).length,
        netR: settled.reduce((sum, trade) => sum + trade.rMultiple, 0),
      } });
    }
  }
  onCoverage(covered);
  return jobs.sort((a, b) => b.stats.wins / b.stats.closed - a.stats.wins / a.stats.closed || b.stats.netR - a.stats.netR);
}
