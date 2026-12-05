const step = 300;
const day = 86400;
const taipeiOffset = 8 * 3600;
const ratios = [1, 1.3, 1.5, 1.7, 2, 3];
const hoursList = [24, 48, 72];

const localDayStart = time => Math.floor((time + taipeiOffset) / day) * day - taipeiOffset;
const entrySlot = time => Math.floor(((time + taipeiOffset) % day) / (4 * 3600));

function sliceBefore(bars, end) {
  const index = bars.findIndex(bar => bar.time + step > end);
  return index < 0 ? bars : bars.slice(0, index);
}

function summarize(trades) {
  let netR = 0;
  let peak = 0;
  let drawdownR = 0;
  let wins = 0;
  let closed = 0;
  const ordered = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  for (const trade of ordered) {
    if (!Number.isFinite(trade.rMultiple)) continue;
    closed += 1;
    wins += Number(trade.rMultiple > 1e-12);
    netR += trade.rMultiple;
    peak = Math.max(peak, netR);
    drawdownR = Math.max(drawdownR, peak - netR);
  }
  return { closed, wins, netR, drawdownR, open: trades.length - closed };
}

function rankDay(pair, byRatio, cutoff, tools) {
  const allRrs = Object.fromEntries(byRatio.map(({ rr, strategies }) => [
    rr,
    Object.fromEntries(hoursList.map(hours => [hours, {
      [pair]: Object.fromEntries(strategies.map(({ id, closedTrades }) => {
        const trades = closedTrades.filter(t => t.entryTime >= cutoff - hours * 3600 && t.exitTime + step <= cutoff);
        return [id, {
          closed: hours === 72 && trades.length < 3 ? 0 : trades.length,
          wins: trades.filter(t => t.rMultiple > 1e-12).length,
          netR: trades.reduce((total, trade) => total + trade.rMultiple, 0),
        }];
      })),
    }])),
  ]));

  const choose = byRr => tools.computeDailyRotation({ cutoff, byRr }, [pair], 'balanced', {
    maxPerPair: Infinity,
    minWinRate: 75,
    rankByWinRate: true,
    rejectNegativeWindows: true,
    strategyIds: tools.strategyGroups.all,
  }).primary[0];
  return {
    auto: choose(allRrs),
    fixed: new Map(ratios.map(rr => [rr, choose({ [rr]: allRrs[rr] })])),
  };
}

function collectTrades(byRatio, selections, start, end, fixedRatio) {
  const matching = [];
  for (const { rr, strategies } of byRatio) {
    if (fixedRatio != null && fixedRatio !== rr) continue;
    for (const { id, trades } of strategies) {
      for (const trade of trades) {
        const signalAt = trade.formedTime + step;
        if (!(signalAt >= start && signalAt <= trade.entryTime && trade.entryTime + step <= end)) continue;
        const selection = selections.get(localDayStart(signalAt));
        const pick = fixedRatio == null ? selection?.auto : selection?.fixed.get(rr);
        if (pick?.stratId === id && pick.rr === rr) matching.push({ ...trade, rr, id });
      }
    }
  }

  // Each simulated comparison has one position at a time, even across rotation days.
  matching.sort((a, b) => a.entryTime - b.entryTime || a.formedTime - b.formedTime || a.id - b.id);
  const accepted = [];
  let availableFrom = start;
  for (const trade of matching) {
    if (trade.formedTime + step < availableFrom) continue;
    accepted.push(trade);
    availableFrom = Number.isFinite(trade.exitTime) ? trade.exitTime + step : Infinity;
  }
  return accepted;
}

async function loadReviewSeries(pair, start, end, tools) {
  if (tools.cryptoInstruments[pair] || pair === 'ETH/USD') {
    const { fetchCryptoCandles } = await import('./crypto-candles.mjs?v=20261204btc');
    const limit = Math.ceil((end - start) / step);
    return fetchCryptoCandles(pair, '5m', { before: end, limit });
  }
  return tools.readArchive(pair, '5m');
}

export async function runReplayReview(pair, { start, end }, tools) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start || end - start > 90 * day
    || localDayStart(start) !== start || localDayStart(end) !== end) {
    throw new Error('請選擇 1 到 90 天的日期區間。');
  }

  const warmStart = start - 7 * day;
  const peerPair = tools.peers[pair];
  const [source, peerSource] = await Promise.all([
    loadReviewSeries(pair, warmStart, end, tools),
    peerPair ? loadReviewSeries(peerPair, warmStart, end, tools).catch(() => []) : [],
  ]);
  const bars = sliceBefore(source.filter(bar => bar.time >= warmStart), end);
  const periodBars = bars.filter(bar => bar.time >= start);
  if (!periodBars.length) throw new Error('所選日期範圍內沒有歷史五分 K。');
  const peerBars = sliceBefore(peerSource.filter(bar => bar.time >= warmStart), end);
  const strategyIds = tools.strategyGroups.all.filter(id => id !== 4 || peerBars.length > 0);
  const coverageEnd = periodBars.at(-1).time + step;
  const byRatio = ratios.map(rr => ({
    rr,
    strategies: strategyIds.map(id => {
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
      return { id, trades, closedTrades };
    }),
  }));

  const selections = new Map();
  const availableSince = Math.max(bars[0].time + 72 * 3600, (bars[205]?.time ?? Infinity) + step);
  const tradingDays = new Set(periodBars.map(bar => localDayStart(bar.time)));
  for (const cutoff of tradingDays) {
    if (cutoff >= availableSince) selections.set(cutoff, rankDay(pair, byRatio, cutoff, tools));
  }

  const auto = collectTrades(byRatio, selections, start, end);
  const bySession = trades => Array.from({ length: 6 }, (_, slot) => ({
    slot,
    ...summarize(trades.filter(trade => entrySlot(trade.entryTime) === slot)),
  }));
  const fixed = ratios.map(rr => {
    const trades = collectTrades(byRatio, selections, start, end, rr);
    return { rr, ...summarize(trades), sessions: bySession(trades) };
  });
  const sessions = bySession(auto);
  return {
    auto: summarize(auto), fixed, sessions,
    first: periodBars[0].time, last: coverageEnd,
    scannedDays: selections.size, tradingDays: tradingDays.size, includedSmt: strategyIds.includes(4),
  };
}
