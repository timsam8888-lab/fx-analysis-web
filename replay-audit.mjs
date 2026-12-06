import { DAY, STEP, PRODUCTS, STRATEGIES, normalizeRows, buildSignals } from './replay-combo-engine.mjs?v=4';
import { walkForwardSignals } from './replay-advanced.mjs?v=3';
import { readRecentReplayIndex, readRecentReplayRange } from './replay-recent.mjs?v=1';

const LC = window.LightweightCharts;
const $ = id => document.getElementById(id);

const DEFAULT_COMBOS = [
  {
    symbol: 'XAUUSD',
    pair: 'XAU/USD',
    mt5Symbol: 'XAUUSD',
    strategies: ['range', 'macd', 'asia'],
    rr: 3,
    score: 98.9,
    digits: 2,
    label: '20根區間突破＋MACD＋亞洲箱突破',
  },
  {
    symbol: 'XAGUSD',
    pair: 'XAG/USD',
    mt5Symbol: 'XAGUSD',
    strategies: ['pull', 'range', 'goldRsi', 'goldCross'],
    rr: 3,
    score: 99.9,
    digits: 3,
    defaultEnabled: false,
    label: '均線回踩突破＋20根突破＋EMA/RSI/Stoch＋EMA9/21（備選）',
  },
  {
    symbol: 'BRUSD',
    pair: 'XBR/USD',
    mt5Symbol: 'XBRUSD',
    strategies: ['sma', 'walkMl'],
    rr: 2,
    score: 99.3,
    digits: 3,
    label: 'SMA10/30交叉＋逐日機器學習',
  },
  {
    symbol: 'XTIUSD',
    pair: 'XTI/USD',
    mt5Symbol: 'XTIUSD',
    strategies: ['crows', 'zrev'],
    rr: 3,
    score: 99.4,
    digits: 3,
    defaultEnabled: false,
    label: '三根同色反轉＋Z分數均值回歸（備選）',
  },
  {
    symbol: 'XNGUSD',
    pair: 'XNG/USD',
    mt5Symbol: 'XNGUSD',
    strategies: ['oilRsi', 'crows', 'vwap', 'zrev'],
    rr: 3,
    score: 99.4,
    digits: 4,
    defaultEnabled: false,
    label: 'RSI30/70＋三根同色＋VWAP耗竭＋Z分數回歸（備選）',
  },
  {
    symbol: 'BTCUSD',
    pair: 'BTC/USD',
    mt5Symbol: 'BTCUSD',
    strategies: ['btcBand', 'cofi', 'walkMl'],
    rr: 1,
    score: 96.2,
    digits: 2,
    label: '布林RSI/EMA＋CofiBit＋逐日機器學習',
  },
];

const PRESETS = {
  '500u-demo': {
    capital: 500,
    accountType: 'standard',
    sizingMode: 'pct',
    riskPct: 2.0,
    fixedRiskUsd: 10.0,
    skipMinLot: true,
    minLotTol: 1.5,
    maxLot: 0.10,
    maxOpenPos: 2,
    maxPerSym: 1,
    dailyLossPct: 8.0,
    maxHoldMin: 240,
  },
  '3000u-strict': {
    capital: 3000,
    accountType: 'standard',
    sizingMode: 'pct',
    riskPct: 1.0,
    fixedRiskUsd: 30.0,
    skipMinLot: true,
    minLotTol: 1.0,
    maxLot: 0.10,
    maxOpenPos: 2,
    maxPerSym: 1,
    dailyLossPct: 5.0,
    maxHoldMin: 240,
  },
  '100u-cent': {
    capital: 100,
    accountType: 'cent',
    sizingMode: 'pct',
    riskPct: 1.0,
    fixedRiskUsd: 1.0,
    skipMinLot: true,
    minLotTol: 1.0,
    maxLot: 0.10,
    maxOpenPos: 2,
    maxPerSym: 1,
    dailyLossPct: 5.0,
    maxHoldMin: 240,
  },
  '100u-std': {
    capital: 100,
    accountType: 'standard',
    sizingMode: 'pct',
    riskPct: 5.0,
    fixedRiskUsd: 5.0,
    skipMinLot: true,
    minLotTol: 1.5,
    maxLot: 0.05,
    maxOpenPos: 2,
    maxPerSym: 1,
    dailyLossPct: 15.0,
    maxHoldMin: 240,
  },
};

const THEMES = {
  dark: {
    bg: '#131926',
    text: '#cbd5e1',
    grid: '#1e293b',
    border: '#243045',
    up: '#10b981',
    down: '#f43f5e',
    areaLine: '#14b8a6',
    areaTop: 'rgba(20, 184, 166, 0.34)',
    areaBottom: 'rgba(20, 184, 166, 0.02)',
  },
  light: {
    bg: '#ffffff',
    text: '#334155',
    grid: '#e2e8f0',
    border: '#cbd5e1',
    up: '#059669',
    down: '#e11d48',
    areaLine: '#0d9488',
    areaTop: 'rgba(13, 148, 136, 0.25)',
    areaBottom: 'rgba(13, 148, 136, 0.02)',
  },
};

const state = {
  theme: 'dark',
  chartView: 'equity', // 'equity' | 'trade'
  activeTab: 'trades', // 'trades' | 'combos' | 'daily' | 'skips' | 'mt5'
  filterSymbol: 'ALL',
  filterDate: 'ALL',
  combos: DEFAULT_COMBOS.map(c => ({ ...c, enabled: c.defaultEnabled !== false })),
  comboRankings: [],
  comboPoolPairs: [],
  archiveBarsBySymbol: new Map(), // symbol -> [t,o,h,l,c,v][] from GitHub replay-m5
  customBarsBySymbol: new Map(),  // symbol -> [t,o,h,l,c,v][] imported from MT5 CSV (saved in IndexedDB)
  rawBarsBySymbol: new Map(),     // symbol -> merged normalized [t,o,h,l,c,v][]
  signalCache: new Map(),         // cacheKey -> precomputed signals
  soloTradeCache: new Map(),      // cacheKey -> standalone 1R trade stream for Walk-Forward scoring
  macroEvents: [],
  latestEnd: 0,
  loadedDays: 0,
  simResult: null,
  selectedTradeIdx: -1,
  replaySlice: [],
  replayCursor: 0,
  replayTimer: null,
  mt5Trades: [],
};

const taipeiFullFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const taipeiShortFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const taipeiDateFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const taipeiWeekdayFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  weekday: 'short',
});
const taipeiHmFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const fmtFull = sec => (Number.isFinite(sec) ? taipeiFullFmt.format(sec * 1000) : '—');
const fmtTime = sec => (Number.isFinite(sec) ? taipeiShortFmt.format(sec * 1000) : '—');
const fmtDateKey = sec => (Number.isFinite(sec) ? taipeiDateFmt.format(sec * 1000) : '—');
const fmtDateWithDay = sec => (Number.isFinite(sec) ? `${taipeiDateFmt.format(sec * 1000)} (${taipeiWeekdayFmt.format(sec * 1000).replace('週', '')})` : '—');
const fmtRange = (startSec, endSec) => {
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) return '—';
  const d1 = fmtDateKey(startSec);
  const d2 = fmtDateKey(endSec);
  return d1 === d2
    ? `${fmtFull(startSec)} → ${taipeiHmFmt.format(endSec * 1000)}`
    : `${fmtFull(startSec)} → ${fmtTime(endSec)}`;
};
const fmtMoney = v => `${v >= 0 ? '+' : ''}${v.toFixed(2)} u`;
const fmtR = v => `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;
const fmtPrice = (v, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : '—');

function setStatus(text, mode = 'ok') {
  const dot = $('status-dot');
  const el = $('status-text');
  if (el) el.textContent = text;
  if (dot) {
    dot.className = 'status-dot' + (mode === 'busy' ? ' busy' : mode === 'err' ? ' err' : '');
  }
}

// =====================================================================
// Charts Setup (LightweightCharts v5)
// =====================================================================
let equityChart = null;
let equitySeries = null;
let equityBaseline = null;

let tradeChart = null;
let candleSeries = null;
let candleMarkers = null;
let tradePriceLines = [];

function getThemeColors() {
  return THEMES[state.theme] || THEMES.dark;
}

function initCharts() {
  const t = getThemeColors();
  const baseOpts = {
    layout: { background: { color: t.bg }, textColor: t.text, fontSize: 11.5 },
    grid: { vertLines: { color: t.grid }, horzLines: { color: t.grid } },
    rightPriceScale: { borderColor: t.border },
    timeScale: {
      borderColor: t.border,
      timeVisible: true,
      secondsVisible: false,
      tickMarkFormatter: time => fmtTime(time),
    },
    localization: {
      timeFormatter: time => fmtFull(time),
    },
    crosshair: { mode: LC.CrosshairMode.Normal },
    autoSize: true,
  };

  equityChart = LC.createChart($('equity-chart'), baseOpts);
  equitySeries = equityChart.addSeries(LC.AreaSeries, {
    lineColor: t.areaLine,
    topColor: t.areaTop,
    bottomColor: t.areaBottom,
    lineWidth: 2,
    priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
  });

  tradeChart = LC.createChart($('trade-chart'), baseOpts);
  candleSeries = tradeChart.addSeries(LC.CandlestickSeries, {
    upColor: t.up,
    downColor: t.down,
    borderUpColor: t.up,
    borderDownColor: t.down,
    wickUpColor: t.up,
    wickDownColor: t.down,
  });
  candleMarkers = LC.createSeriesMarkers(candleSeries, []);
}

function applyTheme(next) {
  state.theme = next === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  $('theme-btn').textContent = state.theme === 'dark' ? '☀️ 淺色' : '🌙 深色';
  try { localStorage.setItem('fx_replay_theme_v1', state.theme); } catch {}
  const t = getThemeColors();
  const opts = {
    layout: { background: { color: t.bg }, textColor: t.text },
    grid: { vertLines: { color: t.grid }, horzLines: { color: t.grid } },
    rightPriceScale: { borderColor: t.border },
    timeScale: { borderColor: t.border },
  };
  equityChart?.applyOptions(opts);
  equitySeries?.applyOptions({ lineColor: t.areaLine, topColor: t.areaTop, bottomColor: t.areaBottom });
  tradeChart?.applyOptions(opts);
  candleSeries?.applyOptions({
    upColor: t.up, downColor: t.down, borderUpColor: t.up, borderDownColor: t.down,
    wickUpColor: t.up, wickDownColor: t.down,
  });
}

function switchChartView(view) {
  state.chartView = view;
  $('view-equity-btn').classList.toggle('is-active', view === 'equity');
  $('view-trade-btn').classList.toggle('is-active', view === 'trade');
  $('equity-chart').hidden = view !== 'equity';
  $('trade-chart').hidden = view !== 'trade';
  $('trade-replay-bar').hidden = view !== 'trade';
  $('trade-meta-strip').hidden = view !== 'trade' || state.selectedTradeIdx < 0;
  $('chart-empty').hidden = !(view === 'trade' && state.selectedTradeIdx < 0);
  if (view === 'equity') {
    stopReplay();
    equityChart?.timeScale().fitContent();
  } else if (state.selectedTradeIdx >= 0) {
    renderSelectedTradeChart(false);
  }
}

// =====================================================================
// News & Signal Engine (100% matching replay-combo-engine.mjs + EA v2.0)
// =====================================================================
function eventAffectsPair(ev, pair) {
  const p = String(pair || '').toUpperCase();
  if (p === 'XAU/USD' || p === 'XAG/USD') {
    return ev.currency === 'USD' || ev.category === 'rate';
  }
  const [base, quote] = p.split('/');
  return Boolean(ev.currency && (ev.currency === base || ev.currency === quote));
}

function getNewsPause(pair, sec) {
  const halfHour = 30 * 60;
  for (const ev of state.macroEvents) {
    if (ev.impact !== 'high' || !Number.isFinite(ev.timestamp)) continue;
    if (!eventAffectsPair(ev, pair)) continue;
    if (sec >= ev.timestamp - halfHour && sec < ev.timestamp + halfHour) {
      return `${ev.currency} ${ev.titleZh || ev.title || '重大數據'}`;
    }
  }
  return null;
}

function getPrecomputedSignals(combo, bars, commissionPerLot, slipRate) {
  const key = `${combo.symbol}:${bars.length}:${bars.at(-1)?.[0]}:${commissionPerLot}:${slipRate}`;
  if (state.signalCache.has(key)) return state.signalCache.get(key);

  const product = PRODUCTS[combo.symbol];
  const allOrder = Object.keys(STRATEGIES);
  const stratOrder = new Map(allOrder.map((id, idx) => [id, idx]));

  const normalIds = combo.strategies.filter(id => id !== 'walkMl' && id !== 'bookImbalance');
  const raw = buildSignals(bars, normalIds);
  if (combo.strategies.includes('walkMl') && bars.length > 60) {
    const fee = product.units ? commissionPerLot / product.units : 0;
    const feeRate = fee / bars[0][4] + slipRate;
    raw.push(...walkForwardSignals(bars, feeRate));
  }

  // Group by bar index i and apply exact conflict resolution from replay-combo-engine.mjs
  const byBar = new Map();
  for (const s of raw) {
    if (!byBar.has(s.i)) byBar.set(s.i, []);
    byBar.get(s.i).push(s);
  }

  // Map entryBarTime -> chosen signal
  const byEntryTime = new Map();
  for (const [i, candidates] of byBar) {
    const entryIdx = i + 1;
    if (entryIdx >= bars.length) continue;
    if (bars[entryIdx][0] !== bars[i][0] + STEP) continue;

    candidates.sort((a, b) => (stratOrder.get(a.id) ?? 999) - (stratOrder.get(b.id) ?? 999));
    let chosen = null;
    let agreedSide = null;
    let conflict = false;
    for (const c of candidates) {
      if (agreedSide != null && c.side !== agreedSide) {
        conflict = true;
        break;
      }
      agreedSide = c.side;
      if (!chosen) chosen = c;
    }
    if (conflict || !chosen) continue;

    const entryTime = bars[entryIdx][0];
    byEntryTime.set(entryTime, {
      ...chosen,
      entryIdx,
      entryTime,
      stratName: STRATEGIES[chosen.id]?.name || chosen.id,
    });
  }

  state.signalCache.set(key, byEntryTime);
  return byEntryTime;
}

function getSoloTradeStream(combo, bars, commissionPerLot, slipRate, maxHoldMin) {
  const key = `${combo.symbol}:${combo.rr}:${bars.length}:${bars.at(-1)?.[0]}:${commissionPerLot}:${slipRate}:${maxHoldMin}`;
  if (state.soloTradeCache.has(key)) return state.soloTradeCache.get(key);

  const product = PRODUCTS[combo.symbol];
  const fee = product.units ? commissionPerLot / product.units : 0;
  const sigMap = getPrecomputedSignals(combo, bars, commissionPerLot, slipRate);
  const entries = [...sigMap.values()].sort((a, b) => a.entryTime - b.entryTime);

  const stream = [];
  let freeUntil = -Infinity;
  for (const sig of entries) {
    if (sig.entryTime < freeUntil) continue;
    const entryBar = bars[sig.entryIdx];
    const price = entryBar[1];
    const stop = sig.stop;
    const risk = (price - stop) * sig.side;
    if (!(risk > price * 1e-10)) continue;
    const target = price + sig.side * risk * combo.rr;
    const maxHoldTime = maxHoldMin > 0 ? sig.entryTime + maxHoldMin * 60 : Infinity;

    for (let k = sig.entryIdx; k < bars.length; k++) {
      const [t, o, h, l] = bars[k];
      let ex = null;
      if (k > sig.entryIdx && (sig.side > 0 ? o <= stop : o >= stop)) ex = o;
      else if (k > sig.entryIdx && (sig.side > 0 ? o >= target : o <= target)) ex = target;
      else if (t >= maxHoldTime) ex = o;
      else if (sig.side > 0 ? l <= stop : h >= stop) ex = stop;
      else if (sig.side > 0 ? h >= target : l <= target) ex = target;
      if (ex != null) {
        const cost = fee + ((price + ex) / 2) * slipRate;
        const r = ((ex - price) * sig.side - cost) / risk;
        stream.push({ entryTime: sig.entryTime, exitTime: t + STEP, r });
        freeUntil = t + STEP;
        break;
      }
    }
  }

  state.soloTradeCache.set(key, stream);
  return stream;
}

/**
 * Strictly Causal (Zero Look-Ahead) Bayesian EWMA Lower-Confidence-Bound (LCB) Scorer:
 * Uses ONLY trades with exitTime <= asOfSec inside [asOfSec - lookbackDays*DAY, asOfSec].
 *   1. Exponential decay weight w_i = exp(-ageDays / halfDecay) emphasizes recent market regime
 *   2. Empirical Bayes shrinkage toward 0 prior (strength k=3) penalizes tiny lucky samples
 *   3. Lower Confidence Bound: LCB = shrunkMean - 0.45 * SE > 0 filters out high-variance flukes
 */
function scoreWalkForwardPool(poolCombos, asOfSec, p) {
  const commissionPerLot = p.feePer01 * 10;
  const slipRate = p.slipBps / 10000;
  const lookbackSec = p.wfLookback * DAY;
  const halfDecayDays = Math.max(3, p.wfLookback * 0.45);

  const scored = [];
  for (const combo of poolCombos) {
    const bars = state.rawBarsBySymbol.get(combo.symbol) || [];
    const stream = getSoloTradeStream(combo, bars, commissionPerLot, slipRate, p.maxHoldMin);
    const hist = stream.filter(tr => tr.exitTime <= asOfSec && tr.exitTime >= asOfSec - lookbackSec);
    const n = hist.length;
    if (n < 4) {
      scored.push({ combo, n, meanR: 0, lcb: -999, eligible: false });
      continue;
    }
    let wSum = 0;
    let wrSum = 0;
    let wr2Sum = 0;
    for (const tr of hist) {
      const ageDays = (asOfSec - tr.exitTime) / DAY;
      const w = Math.exp(-ageDays / halfDecayDays);
      wSum += w;
      wrSum += w * tr.r;
      wr2Sum += w * tr.r * tr.r;
    }
    const mu = wrSum / wSum;
    const variance = Math.max(0.25, wr2Sum / wSum - mu * mu);
    const shrunkMean = (n / (n + 3)) * mu;
    const se = Math.sqrt(variance / (n + 3));
    const lcb = shrunkMean - 0.45 * se;
    scored.push({
      combo,
      n,
      meanR: shrunkMean,
      lcb,
      eligible: lcb > 0,
    });
  }

  scored.sort((a, b) => b.lcb - a.lcb || b.meanR - a.meanR);
  const selected = scored.filter(x => x.eligible).slice(0, p.wfTopK);
  return { scored, selected };
}

function readParams() {
  const rawDays = Math.round(Number($('p-days').value) || 20);
  const days = Math.max(1, Math.min(180, rawDays));
  $('p-days').value = days;
  return {
    days,
    capital: Math.max(10, Number($('p-capital').value) || 500),
    accountType: $('p-account-type').value, // 'standard' | 'cent'
    sizingMode: $('p-sizing-mode').value,   // 'pct' | 'usd'
    riskPct: Math.max(0.1, Number($('p-risk-pct').value) || 3.0),
    fixedRiskUsd: Math.max(0.5, Number($('p-fixed-usd').value) || 15.0),
    skipMinLot: $('p-skip-minlot').checked,
    minLotTol: Math.max(1.0, Number($('p-minlot-tol').value) || 1.5),
    maxLot: Math.max(0.01, Number($('p-max-lot').value) || 0.10),
    maxOpenPos: Math.max(1, Number($('p-max-pos').value) || 2),
    maxPerSym: Math.max(1, Number($('p-max-per-sym').value) || 1),
    dailyLossPct: Math.max(0, Number($('p-daily-loss').value) || 10.0),
    maxHoldMin: Math.max(0, Number($('p-max-hold').value) || 240),
    feePer01: Math.max(0, Number($('p-fee').value) || 0.60),
    slipBps: Math.max(0, Number($('p-slip').value) || 1.0),
    skipNews: $('p-skip-news').checked,
    wfEnable: Boolean($('p-wf-enable')?.checked),
    wfLookback: Number($('p-wf-lookback')?.value) || 14,
    wfTopK: Number($('p-wf-topk')?.value) || 3,
  };
}

function simulatePortfolio(enabledCombos, p) {
  const end = state.latestEnd;
  const windowStart = end - p.days * DAY;
  const commissionPerLot = p.feePer01 * 10;
  const slipRate = p.slipBps / 10000;
  const minLot = p.accountType === 'cent' ? 0.0001 : 0.01;
  const volStep = p.accountType === 'cent' ? 0.0001 : 0.01;
  const volDecimals = p.accountType === 'cent' ? 4 : 2;

  // Index bars & precomputed signals per enabled symbol
  const barIndexMap = new Map(); // symbol -> Map(time -> idx)
  const signalsBySym = new Map();
  const allTimesSet = new Set();

  for (const combo of enabledCombos) {
    const bars = state.rawBarsBySymbol.get(combo.symbol) || [];
    const idxMap = new Map();
    for (let i = 0; i < bars.length; i++) {
      const t = bars[i][0];
      idxMap.set(t, i);
      if (t >= windowStart && t < end) allTimesSet.add(t);
    }
    barIndexMap.set(combo.symbol, idxMap);
    signalsBySym.set(combo.symbol, getPrecomputedSignals(combo, bars, commissionPerLot, slipRate));
  }

  const timeline = [...allTimesSet].sort((a, b) => a - b);

  let balance = p.capital;
  let peakEquity = p.capital;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  let dayKey = -1;
  let dayStartEquity = p.capital;
  let dailyHalted = false;
  let activeTodaySyms = new Set(enabledCombos.map(c => c.symbol));
  const dailyPicksByDate = new Map(); // YYYY/MM/DD -> string label

  const openPositions = []; // active trades
  const closedTrades = [];
  const skippedSignals = [];
  const equityPoints = [{ time: windowStart, value: p.capital }];

  const perProduct = new Map();
  for (const combo of state.combos) {
    perProduct.set(combo.symbol, {
      combo,
      trades: 0,
      wins: 0,
      netUsd: 0,
      netR: 0,
      skips: 0,
      totalHoldMin: 0,
    });
  }

  function calcUnrealized(t) {
    let upnl = 0;
    for (const pos of openPositions) {
      const bars = state.rawBarsBySymbol.get(pos.symbol);
      const idx = barIndexMap.get(pos.symbol)?.get(t);
      const px = idx != null ? bars[idx][1] : pos.lastPrice;
      upnl += (px - pos.entry) * pos.side * pos.units * pos.lots;
    }
    return upnl;
  }

  function closePosition(pos, exitPrice, exitTime, exitIdx, reason) {
    const grossUsd = (exitPrice - pos.entry) * pos.side * pos.units * pos.lots;
    const commUsd = commissionPerLot * pos.lots;
    const slipUsd = ((pos.entry + exitPrice) / 2) * slipRate * pos.units * pos.lots;
    const netUsd = grossUsd - commUsd - slipUsd;
    const rMultiple = pos.plannedRiskUsd > 0 ? netUsd / pos.plannedRiskUsd : 0;

    balance += netUsd;
    peakEquity = Math.max(peakEquity, balance);
    const ddUsd = peakEquity - balance;
    const ddPct = peakEquity > 0 ? (ddUsd / peakEquity) * 100 : 0;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    const holdMin = Math.max(5, Math.round((exitTime - pos.entryTime) / 60));
    const trade = {
      id: closedTrades.length + 1,
      symbol: pos.symbol,
      pair: pos.pair,
      digits: pos.digits,
      side: pos.side,
      stratKey: pos.stratKey,
      stratName: pos.stratName,
      rr: pos.rr,
      lots: pos.lots,
      volDecimals,
      entry: pos.entry,
      sl: pos.sl,
      tp: pos.tp,
      exit: exitPrice,
      entryTime: pos.entryTime,
      exitTime,
      entryIdx: pos.entryIdx,
      exitIdx,
      holdMin,
      reason,
      plannedRiskUsd: pos.plannedRiskUsd,
      netUsd,
      rMultiple,
      balanceAfter: balance,
    };
    closedTrades.push(trade);
    equityPoints.push({ time: exitTime, value: Number(balance.toFixed(2)) });

    const stat = perProduct.get(pos.symbol);
    if (stat) {
      stat.trades++;
      if (netUsd > 0) stat.wins++;
      stat.netUsd += netUsd;
      stat.netR += rMultiple;
      stat.totalHoldMin += holdMin;
    }
  }

  function checkBarOpenExit(pos, bar, barIdx) {
    const [t, open] = bar;
    let exitPrice = null;
    let reason = '';

    if (pos.side > 0 ? open <= pos.sl : open >= pos.sl) {
      exitPrice = open;
      reason = '停損 SL (跳空)';
    } else if (pos.side > 0 ? open >= pos.tp : open <= pos.tp) {
      exitPrice = pos.tp;
      reason = '止盈 TP';
    } else if (pos.maxHoldTime > 0 && t >= pos.maxHoldTime) {
      exitPrice = open;
      reason = `${Math.round(p.maxHoldMin / 60)}h 時間平倉`;
    }

    if (exitPrice != null) {
      closePosition(pos, exitPrice, t, barIdx, reason);
      return true;
    }
    return false;
  }

  function checkIntraBarExit(pos, bar, barIdx) {
    const [t, , high, low, close] = bar;
    pos.lastPrice = close;
    let exitPrice = null;
    let reason = '';

    if (pos.side > 0 ? low <= pos.sl : high >= pos.sl) {
      exitPrice = pos.sl;
      reason = '停損 SL';
    } else if (pos.side > 0 ? high >= pos.tp : low <= pos.tp) {
      exitPrice = pos.tp;
      reason = '止盈 TP';
    }

    if (exitPrice != null) {
      closePosition(pos, exitPrice, t + STEP, barIdx, reason);
      return true;
    }
    return false;
  }

  for (const t of timeline) {
    // 1. UTC Day tracker + Walk-Forward Daily Scientific Selection
    const currentDay = Math.floor(t / DAY);
    const curEqStart = balance + calcUnrealized(t);
    if (currentDay !== dayKey) {
      dayKey = currentDay;
      dayStartEquity = Math.max(balance, curEqStart);
      dailyHalted = false;
      if (p.wfEnable) {
        const dayOpenUtc = currentDay * DAY;
        const { selected } = scoreWalkForwardPool(enabledCombos, dayOpenUtc, p);
        activeTodaySyms = new Set(selected.map(x => x.combo.symbol));
        const pickLabel = selected.length
          ? selected.map(x => `${x.combo.pair.replace('/USD', '')}(+${x.lcb.toFixed(2)}R)`).join(' · ')
          : '⏸ 空手觀望（無 LCB>0 標的）';
        dailyPicksByDate.set(fmtDateKey(t), pickLabel);
      } else {
        activeTodaySyms = new Set(enabledCombos.map(c => c.symbol));
        dailyPicksByDate.set(fmtDateKey(t), enabledCombos.map(c => c.pair.replace('/USD', '')).join(' + '));
      }
    }

    // 2. Check bar-OPEN exits (gap SL/TP or max-hold timeout at open t)
    for (let i = openPositions.length - 1; i >= 0; i--) {
      const pos = openPositions[i];
      const idx = barIndexMap.get(pos.symbol)?.get(t);
      if (idx == null) continue;
      const bar = state.rawBarsBySymbol.get(pos.symbol)[idx];
      if (checkBarOpenExit(pos, bar, idx)) {
        openPositions.splice(i, 1);
      }
    }

    // Check daily drawdown at bar open t before opening new positions
    const curEquity = balance + calcUnrealized(t);
    if (p.dailyLossPct > 0 && dayStartEquity > 0) {
      const ddToday = ((dayStartEquity - curEquity) / dayStartEquity) * 100;
      if (ddToday >= p.dailyLossPct) dailyHalted = true;
    }

    // 3. Evaluate new signals firing at bar open t (positions still open at t remain occupied!)
    for (const combo of enabledCombos) {
      const sig = signalsBySym.get(combo.symbol)?.get(t);
      if (!sig) continue;

      const bars = state.rawBarsBySymbol.get(combo.symbol);
      const entryBar = bars[sig.entryIdx];
      const entryPrice = entryBar[1];
      const sl = sig.stop;
      const riskDist = (entryPrice - sl) * sig.side;
      if (!(riskDist > entryPrice * 1e-10)) continue;

      const recordSkip = (category, detail) => {
        skippedSignals.push({
          time: t,
          symbol: combo.symbol,
          pair: combo.pair,
          side: sig.side,
          stratName: sig.stratName,
          rr: combo.rr,
          entry: entryPrice,
          sl,
          digits: combo.digits,
          category,
          detail,
        });
        const stat = perProduct.get(combo.symbol);
        if (stat) stat.skips++;
      };

      if (p.wfEnable && !activeTodaySyms.has(combo.symbol)) {
        recordSkip('科學選品未入選', `當日過去 ${p.wfLookback} 天信賴下界 LCB 未擠進前 ${p.wfTopK} 名或 ≤ 0`);
        continue;
      }

      if (dailyHalted) {
        recordSkip('單日虧損熔斷', `當日已達 -${p.dailyLossPct}% 停手線`);
        continue;
      }

      if (p.skipNews) {
        const news = getNewsPause(combo.pair, t);
        if (news) {
          recordSkip('重大新聞避險', news);
          continue;
        }
      }

      const symOpen = openPositions.filter(x => x.symbol === combo.symbol).length;
      if (symOpen >= p.maxPerSym) {
        recordSkip('同商品持倉中', `${combo.pair} 已有持倉`);
        continue;
      }

      if (openPositions.length >= p.maxOpenPos) {
        recordSkip('達最大同時持倉', `目前已有 ${openPositions.length}/${p.maxOpenPos} 筆持倉`);
        continue;
      }

      // Position sizing (exact MT5 CalculateLots mirror)
      const units = PRODUCTS[combo.symbol].units;
      const liveEquity = Math.max(0, balance + calcUnrealized(t));
      const riskMoney = p.sizingMode === 'usd' ? p.fixedRiskUsd : liveEquity * (p.riskPct / 100);
      const lossPerLot = riskDist * units;
      if (!(riskMoney > 0 && lossPerLot > 0)) continue;

      let rawLots = riskMoney / lossPerLot;
      if (rawLots < minLot) {
        const minLotRisk = minLot * lossPerLot;
        const limitUsd = riskMoney * p.minLotTol;
        if (p.skipMinLot && minLotRisk > limitUsd) {
          recordSkip(
            '最小手數風險超標',
            `${minLot} 手風險 $${minLotRisk.toFixed(2)} > 上限 $${limitUsd.toFixed(2)}`
          );
          continue;
        }
        rawLots = minLot;
      }
      const stepped = Math.floor(rawLots / volStep) * volStep;
      const lots = Number(Math.max(minLot, Math.min(p.maxLot, stepped)).toFixed(volDecimals));
      const plannedRiskUsd = lots * lossPerLot;
      const tp = entryPrice + sig.side * riskDist * combo.rr;

      openPositions.push({
        symbol: combo.symbol,
        pair: combo.pair,
        digits: combo.digits,
        units,
        side: sig.side,
        stratKey: sig.id,
        stratName: sig.stratName,
        rr: combo.rr,
        lots,
        entry: entryPrice,
        sl,
        tp,
        entryTime: t,
        entryIdx: sig.entryIdx,
        maxHoldTime: p.maxHoldMin > 0 ? t + p.maxHoldMin * 60 : 0,
        plannedRiskUsd,
        lastPrice: entryBar[4],
      });
    }

    // 4. Check intra-bar SL / TP exits during [t, t + STEP) for all open positions
    for (let i = openPositions.length - 1; i >= 0; i--) {
      const pos = openPositions[i];
      const idx = barIndexMap.get(pos.symbol)?.get(t);
      if (idx == null) continue;
      const bar = state.rawBarsBySymbol.get(pos.symbol)[idx];
      if (checkIntraBarExit(pos, bar, idx)) {
        openPositions.splice(i, 1);
      }
    }
  }

  // Deduplicate timestamps for LightweightCharts (strictly increasing time)
  const dedupEquity = [];
  for (const pt of equityPoints) {
    if (dedupEquity.length && dedupEquity.at(-1).time === pt.time) {
      dedupEquity[dedupEquity.length - 1].value = pt.value;
    } else if (!dedupEquity.length || pt.time > dedupEquity.at(-1).time) {
      dedupEquity.push({ ...pt });
    }
  }
  if (!dedupEquity.length || dedupEquity.at(-1).time < end) {
    dedupEquity.push({ time: end, value: Number(balance.toFixed(2)) });
  }

  const wins = closedTrades.filter(x => x.netUsd > 0);
  const losses = closedTrades.filter(x => x.netUsd <= 0);
  const grossWin = wins.reduce((s, x) => s + x.netUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, x) => s + x.netUsd, 0));
  const netUsd = balance - p.capital;
  const netR = closedTrades.reduce((s, x) => s + x.rMultiple, 0);
  const avgHoldMin = closedTrades.length
    ? Math.round(closedTrades.reduce((s, x) => s + x.holdMin, 0) / closedTrades.length)
    : 0;

  return {
    params: p,
    symbols: enabledCombos.map(c => c.symbol),
    pairs: enabledCombos.map(c => c.pair),
    windowStart,
    end,
    finalBalance: balance,
    openCount: openPositions.length,
    netUsd,
    returnPct: (netUsd / p.capital) * 100,
    netR,
    trades: closedTrades,
    winsCount: wins.length,
    lossesCount: losses.length,
    winRate: closedTrades.length ? (wins.length / closedTrades.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0),
    maxDdUsd,
    maxDdPct,
    avgHoldMin,
    skips: skippedSignals,
    perProduct,
    dailyPicksByDate,
    equityPoints: dedupEquity,
  };
}

function runPortfolioSimulation({ rerank = false } = {}) {
  if (!state.rawBarsBySymbol.size || !state.latestEnd) return;
  const p = readParams();
  const enabledCombos = state.combos.filter(c => c.enabled);
  state.simResult = simulatePortfolio(enabledCombos, p);
  state.selectedTradeIdx = state.simResult.trades.length ? state.simResult.trades.length - 1 : -1;
  renderAll();
  if (rerank) {
    computeComboRankings(false);
  } else if (state.comboRankings.length) {
    renderComboRankingsTable();
  }
}

function computeComboRankings(switchToTab = true) {
  if (!state.rawBarsBySymbol.size || !state.latestEnd) return;
  const p = readParams();
  const pool = state.combos.filter(c => c.enabled);
  if (!pool.length) {
    state.comboRankings = [];
    state.comboPoolPairs = [];
    renderComboRankingsTable();
    return;
  }

  const totalMasks = (1 << pool.length) - 1;
  const results = [];
  for (let mask = 1; mask <= totalMasks; mask++) {
    const subset = [];
    for (let bit = 0; bit < pool.length; bit++) {
      if (mask & (1 << bit)) subset.push(pool[bit]);
    }
    const sim = simulatePortfolio(subset, p);
    const calmar = sim.maxDdPct > 0.01 ? sim.returnPct / sim.maxDdPct : (sim.netUsd > 0 ? 999 : 0);
    results.push({
      key: subset.map(c => c.symbol).join(','),
      symbols: subset.map(c => c.symbol),
      pairs: subset.map(c => c.pair),
      count: subset.length,
      finalBalance: sim.finalBalance,
      netUsd: sim.netUsd,
      returnPct: sim.returnPct,
      netR: sim.netR,
      winRate: sim.winRate,
      winsCount: sim.winsCount,
      lossesCount: sim.lossesCount,
      profitFactor: sim.profitFactor,
      maxDdPct: sim.maxDdPct,
      maxDdUsd: sim.maxDdUsd,
      calmar,
      tradesCount: sim.trades.length,
      skipsCount: sim.skips.length,
    });
  }

  state.comboRankings = results;
  state.comboPoolPairs = pool.map(c => c.pair);
  renderComboRankingsTable();
  if (switchToTab) setLedgerTab('combos');
}

function renderComboRankingsTable() {
  const tbody = $('combos-tbody');
  const summary = $('combo-rank-summary');
  if (!tbody) return;
  const rows = [...state.comboRankings];
  $('cnt-combos').textContent = rows.length;
  tbody.replaceChildren();

  if (!rows.length) {
    if (summary) summary.textContent = '請至少勾選 1 個商品後，點上方「🔀 排列組合排名」計算全部組合績效';
    tbody.innerHTML = '<tr><td colspan="10" class="empty-cell">請先勾選商品並點擊「🔀 排列組合排名」</td></tr>';
    return;
  }

  const sortBy = $('combo-sort')?.value || 'netUsd';
  rows.sort((a, b) => {
    if (sortBy === 'calmar') return b.calmar - a.calmar || b.netUsd - a.netUsd;
    if (sortBy === 'netR') return b.netR - a.netR || b.netUsd - a.netUsd;
    if (sortBy === 'pf') return (b.profitFactor === Infinity ? 1e9 : b.profitFactor) - (a.profitFactor === Infinity ? 1e9 : a.profitFactor) || b.netUsd - a.netUsd;
    if (sortBy === 'maxDdPct') return a.maxDdPct - b.maxDdPct || b.netUsd - a.netUsd;
    if (sortBy === 'winRate') return b.winRate - a.winRate || b.netUsd - a.netUsd;
    return b.netUsd - a.netUsd || a.maxDdPct - b.maxDdPct;
  });

  if (summary) {
    summary.textContent = `來源候選：${state.comboPoolPairs.join('、')}（共 ${rows.length} 種排列組合）· 點任一列立即套用到上方資金曲線與明細`;
  }

  const activeKey = state.combos.filter(c => c.enabled).map(c => c.symbol).join(',');
  rows.forEach((r, i) => {
    const tr = document.createElement('tr');
    tr.className = 'is-clickable' + (r.key === activeKey ? ' is-active-row' : '');
    const pfStr = r.profitFactor === Infinity ? '∞' : r.profitFactor.toFixed(2);
    tr.innerHTML = `
      <td><strong>#${i + 1}</strong></td>
      <td><strong>${r.pairs.join(' ＋ ')}</strong></td>
      <td>${r.count} 種</td>
      <td>${r.finalBalance.toFixed(2)} u</td>
      <td class="${r.netUsd >= 0 ? 'pos' : 'neg'}"><strong>${fmtMoney(r.netUsd)}</strong> (${r.returnPct >= 0 ? '+' : ''}${r.returnPct.toFixed(1)}%)</td>
      <td class="${r.netR >= 0 ? 'pos' : 'neg'}"><strong>${fmtR(r.netR)}</strong></td>
      <td>${r.winRate.toFixed(1)}% <span class="muted">(${r.winsCount}/${r.lossesCount})</span></td>
      <td>${pfStr}</td>
      <td class="${r.maxDdPct <= 15 ? '' : 'neg'}">-${r.maxDdPct.toFixed(1)}% <span class="muted">(-${r.maxDdUsd.toFixed(1)}u)</span></td>
      <td>${r.tradesCount} / <span class="muted">${r.skipsCount}</span></td>
    `;
    tr.addEventListener('click', () => {
      const symSet = new Set(r.symbols);
      for (const c of state.combos) c.enabled = symSet.has(c.symbol);
      state.filterSymbol = 'ALL';
      renderProductCheckStrip();
      buildComboControls();
      runPortfolioSimulation({ rerank: false });
    });
    tbody.append(tr);
  });
}

// =====================================================================
// Rendering UI
// =====================================================================
function renderAll() {
  const res = state.simResult;
  if (!res) return;

  // 0. Update range status with exact start & end dates
  const actualStart = res.trades[0]?.entryTime
    ? Math.min(res.trades[0].entryTime, res.equityPoints[0]?.time ?? res.windowStart)
    : res.windowStart;
  const activePairs = res.pairs.length ? res.pairs.join(' + ') : '未勾選商品';
  setStatus(
    `模擬區間（近 ${res.params.days} 天）：${fmtFull(actualStart)} ～ ${fmtFull(res.end)}（台灣）· 目前組合（${res.pairs.length}）：${activePairs}`,
    'ok'
  );

  // 1. KPIs
  $('kpi-equity').textContent = `${res.finalBalance.toFixed(2)} u`;
  $('kpi-equity').className = `kpi-val ${res.netUsd >= 0 ? 'pos' : 'neg'}`;
  $('kpi-ret').textContent = `起始 ${res.params.capital} u · ${res.returnPct >= 0 ? '+' : ''}${res.returnPct.toFixed(1)}%`;

  $('kpi-netu').textContent = fmtMoney(res.netUsd);
  $('kpi-netu').className = `kpi-val ${res.netUsd >= 0 ? 'pos' : 'neg'}`;
  $('kpi-netu-sub').textContent = `已含手續費 & 滑價${res.openCount ? ` · 未平倉 ${res.openCount}` : ''}`;

  $('kpi-netr').textContent = fmtR(res.netR);
  $('kpi-netr').className = `kpi-val ${res.netR >= 0 ? 'pos' : 'neg'}`;
  $('kpi-netr-sub').textContent = res.trades.length ? `平均每筆 ${fmtR(res.netR / res.trades.length)}` : '尚無平倉';

  $('kpi-wr').textContent = res.trades.length ? `${res.winRate.toFixed(1)}%` : '—';
  $('kpi-wr-sub').textContent = `${res.winsCount} 勝 / ${res.lossesCount} 負`;

  $('kpi-pf').textContent = res.profitFactor === Infinity ? '∞' : res.profitFactor.toFixed(2);
  $('kpi-pf').className = `kpi-val ${res.profitFactor >= 1.5 ? 'pos' : res.profitFactor >= 1 ? '' : 'neg'}`;
  $('kpi-pf-sub').textContent = res.profitFactor >= 1.5 ? '正期望強健' : (res.profitFactor >= 1 ? '小幅正期望' : '需調整風控');

  $('kpi-dd').textContent = `-${res.maxDdPct.toFixed(1)}%`;
  $('kpi-dd').className = `kpi-val ${res.maxDdPct <= 10 ? '' : 'neg'}`;
  $('kpi-dd-sub').textContent = `最大回撤 -${res.maxDdUsd.toFixed(2)} u`;

  $('kpi-count').textContent = `${res.trades.length} 筆`;
  $('kpi-hold').textContent = `平均持倉 ${res.avgHoldMin} 分鐘`;

  $('kpi-skips').textContent = `${res.skips.length} 筆`;
  $('kpi-skips-sub').textContent = res.skips.length ? '點下方「風控跳過」看原因' : '無任何訊號被攔截';

  // 2. Equity Chart
  equitySeries.setData(res.equityPoints);
  if (equityBaseline) {
    equitySeries.removePriceLine(equityBaseline);
    equityBaseline = null;
  }
  equityBaseline = equitySeries.createPriceLine({
    price: res.params.capital,
    color: '#64748b',
    lineWidth: 1,
    lineStyle: LC.LineStyle.Dashed,
    title: `起始 ${res.params.capital}u`,
  });
  equityChart.timeScale().fitContent();

  // 3. Per-product sidebar, Walk-Forward banner & date filter
  renderProductCards();
  renderTodayWfBanner();
  renderDateFilter();

  // 4. Tables
  renderTradesTable();
  renderDailyTable();
  renderSkipsTable();
  renderWalkForwardAudit();

  if (state.chartView === 'trade' && state.selectedTradeIdx >= 0) {
    renderSelectedTradeChart(false);
  }
}

function renderTodayWfBanner() {
  const el = $('wf-today-pick');
  const pill = $('wf-toggle-pill');
  if (!el || !state.latestEnd) return;
  const p = readParams();
  if (pill) pill.classList.toggle('is-checked', p.wfEnable);

  // Score all 6 products as of latestEnd ("Today / Tomorrow Live Recommendation")
  const { scored, selected } = scoreWalkForwardPool(state.combos, state.latestEnd, p);
  if (!selected.length) {
    el.innerHTML = `<span class="warn">🎯 最新科學推斷：暫時空手觀望（近 ${p.wfLookback} 天無 LCB &gt; 0 正期望商品）</span>`;
    return;
  }
  const picksHtml = selected
    .map(x => `<span class="pos">${x.combo.pair}</span> <span class="muted">(LCB +${x.lcb.toFixed(2)}R / ${x.n}筆)</span>`)
    .join(' ＋ ');
  const applyId = 'btn-apply-wf-today';
  el.innerHTML = `🎯 最新科學推斷今日最優：${picksHtml} <button type="button" id="${applyId}" class="btn btn-sm" style="margin-left:6px;padding:2px 8px;">一鍵勾選此組</button>`;
  const btn = $(applyId);
  if (btn) {
    btn.addEventListener('click', () => {
      const symSet = new Set(selected.map(x => x.combo.symbol));
      for (const c of state.combos) c.enabled = symSet.has(c.symbol);
      $('p-wf-enable').checked = false;
      renderProductCheckStrip();
      buildComboControls();
      runPortfolioSimulation({ rerank: false });
    });
  }
}

/**
 * Out-of-Sample Next-Day Effectiveness Validator:
 * For each day d in [windowStart, end), selects Top-K products with LCB > 0
 * using ONLY trades closed on or before dayStart (zero look-ahead bias),
 * then measures actual next-24h ([dayStart, dayStart + DAY)) 1R performance
 * of Selected vs Rejected vs All-Pool.
 */
function evaluateWalkForwardScorecard(poolCombos, p) {
  const end = state.latestEnd;
  const windowStart = end - p.days * DAY;
  const commissionPerLot = p.feePer01 * 10;
  const slipRate = p.slipBps / 10000;

  const streamsBySym = new Map();
  for (const combo of poolCombos) {
    const bars = state.rawBarsBySymbol.get(combo.symbol) || [];
    streamsBySym.set(combo.symbol, getSoloTradeStream(combo, bars, commissionPerLot, slipRate, p.maxHoldMin));
  }

  const startDay = Math.floor(windowStart / DAY);
  const endDay = Math.floor((end - 1) / DAY);
  const rows = [];

  let activeDays = 0;
  let tradedDays = 0;
  let posDays = 0;
  let beatDays = 0;
  let effectiveDays = 0;
  let cashDays = 0;
  let cashSavedR = 0;
  let totalSelR = 0;
  let totalRejR = 0;
  let totalAllR = 0;
  let sumDeltaAvgR = 0;

  for (let d = startDay; d <= endDay; d++) {
    const dayStart = d * DAY;
    const dayEnd = dayStart + DAY;
    const { selected } = scoreWalkForwardPool(poolCombos, dayStart, p);
    const selSet = new Set(selected.map(x => x.combo.symbol));

    let selR = 0;
    let selTrades = 0;
    let selWins = 0;
    let rejR = 0;
    let rejTrades = 0;
    let rejWins = 0;

    for (const combo of poolCombos) {
      const stream = streamsBySym.get(combo.symbol) || [];
      const isSel = selSet.has(combo.symbol);
      for (const tr of stream) {
        if (tr.entryTime >= dayStart && tr.entryTime < dayEnd) {
          if (isSel) {
            selR += tr.r;
            selTrades++;
            if (tr.r > 0) selWins++;
          } else {
            rejR += tr.r;
            rejTrades++;
            if (tr.r > 0) rejWins++;
          }
        }
      }
    }

    // Skip silent weekend/holiday days with zero signals across all 6 products
    if (selTrades === 0 && rejTrades === 0) continue;

    activeDays++;
    const selCount = selected.length;
    const rejCount = poolCombos.length - selCount;
    const allR = selR + rejR;
    const selAvgR = selCount > 0 ? selR / selCount : 0;
    const rejAvgR = rejCount > 0 ? rejR / rejCount : 0;
    const allAvgR = poolCombos.length > 0 ? allR / poolCombos.length : 0;
    const deltaAvgR = selCount > 0 ? (selAvgR - (rejCount > 0 ? rejAvgR : 0)) : (0 - allAvgR);

    totalSelR += selR;
    totalRejR += rejR;
    totalAllR += allR;
    sumDeltaAvgR += deltaAvgR;

    let verdict = '';
    let verdictClass = 'muted';
    let isEffective = false;
    let didBeat = deltaAvgR > 0;

    if (selCount === 0) {
      cashDays++;
      cashSavedR += -allR;
      if (allR < 0) {
        verdict = `🛡️ 空手避險成功（躲過 ${fmtR(allR)}）`;
        verdictClass = 'pos';
        isEffective = true;
      } else if (allR > 0) {
        verdict = `⏸ 空手錯過（全場 ${fmtR(allR)}）`;
        verdictClass = 'warn';
      } else {
        verdict = '⏸ 空手平盤';
        verdictClass = 'muted';
        isEffective = true;
      }
    } else {
      if (selTrades > 0) tradedDays++;
      if (selR > 0) posDays++;
      if (selR > 0 && selAvgR >= rejAvgR) {
        verdict = '✅ 精準命中（賺錢＋跑贏）';
        verdictClass = 'pos';
        isEffective = true;
      } else if (selR > 0) {
        verdict = '➕ 隔日獲利';
        verdictClass = 'pos';
        isEffective = true;
      } else if (selR === 0) {
        verdict = '➖ 無成交 / 打平';
        verdictClass = 'muted';
      } else if (selAvgR > rejAvgR) {
        verdict = '🛡️ 抗跌少賠（勝過淘汰組）';
        verdictClass = 'warn';
        isEffective = true;
      } else {
        verdict = '❌ 選品失效（虧損且跑輸）';
        verdictClass = 'neg';
      }
    }

    if (didBeat) beatDays++;
    if (isEffective) effectiveDays++;

    rows.push({
      dayStart,
      dateKey: fmtDateKey(dayStart + 8 * 3600),
      dateLabel: fmtDateWithDay(dayStart + 8 * 3600),
      selected,
      selR,
      selTrades,
      selWins,
      rejR,
      rejTrades,
      rejWins,
      allR,
      deltaAvgR,
      verdict,
      verdictClass,
    });
  }

  return {
    rows,
    activeDays,
    tradedDays,
    posDays,
    beatDays,
    effectiveDays,
    cashDays,
    cashSavedR,
    totalSelR,
    totalRejR,
    totalAllR,
    avgDailyDeltaR: activeDays > 0 ? sumDeltaAvgR / activeDays : 0,
  };
}

function renderWalkForwardAudit() {
  const kpiHost = $('wf-audit-kpis');
  const matrixTbody = $('wf-matrix-tbody');
  const dailyTbody = $('wf-daily-tbody');
  if (!kpiHost || !matrixTbody || !dailyTbody || !state.latestEnd) return;

  const p = readParams();
  const sc = evaluateWalkForwardScorecard(state.combos, p);
  $('cnt-wf-audit').textContent = sc.activeDays;

  const posRate = sc.tradedDays > 0 ? (sc.posDays / sc.tradedDays) * 100 : 0;
  const beatRate = sc.activeDays > 0 ? (sc.beatDays / sc.activeDays) * 100 : 0;
  const effRate = sc.activeDays > 0 ? (sc.effectiveDays / sc.activeDays) * 100 : 0;

  // 1. Summary KPI Cards
  kpiHost.innerHTML = `
    <div class="kpi-card">
      <span class="kpi-label">入選組隔日累計淨 R（回看 ${p.wfLookback}天·前${p.wfTopK}）</span>
      <strong class="kpi-val ${sc.totalSelR >= 0 ? 'pos' : 'neg'}">${fmtR(sc.totalSelR)}</strong>
      <span class="kpi-sub">淘汰組 ${fmtR(sc.totalRejR)} ｜ 全6品基準 ${fmtR(sc.totalAllR)}</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">隔日正報酬日勝率</span>
      <strong class="kpi-val ${posRate >= 50 ? 'pos' : 'neg'}">${sc.tradedDays ? posRate.toFixed(1) + '%' : '—'}</strong>
      <span class="kpi-sub">${sc.posDays} / ${sc.tradedDays} 個入選交易日獲利</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">入選 vs 淘汰每日超額勝算</span>
      <strong class="kpi-val ${sc.avgDailyDeltaR >= 0 ? 'pos' : 'neg'}">${sc.avgDailyDeltaR >= 0 ? '+' : ''}${sc.avgDailyDeltaR.toFixed(2)} R/品</strong>
      <span class="kpi-sub">跑贏淘汰組 ${sc.beatDays} / ${sc.activeDays} 天 (${beatRate.toFixed(1)}%)</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">空手觀望避險成效</span>
      <strong class="kpi-val ${sc.cashSavedR >= 0 ? 'pos' : 'warn'}">${sc.cashDays ? (sc.cashSavedR >= 0 ? '擋下 +' : '錯過 ') + sc.cashSavedR.toFixed(1) + 'R' : '0 天空手'}</strong>
      <span class="kpi-sub">共 ${sc.cashDays} 天全體 LCB ≤ 0 建議觀望</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">選品綜合有效率</span>
      <strong class="kpi-val ${effRate >= 55 ? 'pos' : effRate >= 45 ? '' : 'neg'}">${sc.activeDays ? effRate.toFixed(1) + '%' : '—'}</strong>
      <span class="kpi-sub">命中＋獲利＋避險＋抗跌共 ${sc.effectiveDays} / ${sc.activeDays} 天</span>
    </div>
  `;

  // 2. Parameter Matrix (Lookback × Top-K)
  const lookbacks = [3, 5, 7, 10, 14, 21, 30];
  const topKs = [1, 2, 3];
  const matrix = [];
  for (const lb of lookbacks) {
    for (const k of topKs) {
      const m = evaluateWalkForwardScorecard(state.combos, { ...p, wfLookback: lb, wfTopK: k });
      matrix.push({ lb, k, ...m });
    }
  }
  matrix.sort((a, b) => b.totalSelR - a.totalSelR || b.avgDailyDeltaR - a.avgDailyDeltaR);

  matrixTbody.replaceChildren();
  for (let i = 0; i < Math.min(10, matrix.length); i++) {
    const m = matrix[i];
    const isCur = m.lb === p.wfLookback && m.k === p.wfTopK;
    const mPosRate = m.tradedDays > 0 ? ((m.posDays / m.tradedDays) * 100).toFixed(1) + '%' : '—';
    const mEffRate = m.activeDays > 0 ? ((m.effectiveDays / m.activeDays) * 100).toFixed(1) + '%' : '—';
    const tr = document.createElement('tr');
    tr.className = 'is-clickable' + (isCur ? ' is-active-row' : '');
    tr.title = `點擊套用「回看 ${m.lb} 天 · 挑前 ${m.k} 個」並重新模擬`;
    tr.innerHTML = `
      <td><strong>#${i + 1}</strong>${isCur ? ' <span class="pill pill-buy">目前</span>' : ''}</td>
      <td><strong>回看 ${m.lb} 天 × 挑前 ${m.k} 個</strong></td>
      <td class="${m.totalSelR >= 0 ? 'pos' : 'neg'}"><strong>${fmtR(m.totalSelR)}</strong></td>
      <td class="${m.totalRejR >= 0 ? 'pos' : 'neg'}">${fmtR(m.totalRejR)}</td>
      <td class="${m.avgDailyDeltaR >= 0 ? 'pos' : 'neg'}"><strong>${m.avgDailyDeltaR >= 0 ? '+' : ''}${m.avgDailyDeltaR.toFixed(2)} R/品</strong></td>
      <td>${mPosRate} (${m.posDays}/${m.tradedDays})</td>
      <td>${mEffRate}</td>
      <td class="${m.cashSavedR >= 0 ? 'pos' : 'warn'}">${m.cashDays} 天 (${m.cashSavedR >= 0 ? '+' : ''}${m.cashSavedR.toFixed(1)}R)</td>
    `;
    tr.addEventListener('click', () => {
      $('p-wf-lookback').value = String(m.lb);
      $('p-wf-topk').value = String(m.k);
      $('p-wf-enable').checked = true;
      for (const c of state.combos) c.enabled = true;
      renderProductCheckStrip();
      buildComboControls();
      runPortfolioSimulation({ rerank: false });
    });
    matrixTbody.append(tr);
  }

  // 3. Day-by-Day Table (Newest First)
  dailyTbody.replaceChildren();
  if (!sc.rows.length) {
    dailyTbody.innerHTML = '<tr><td colspan="6" class="empty-cell">此區間無交易資料</td></tr>';
    return;
  }

  for (const r of [...sc.rows].reverse()) {
    const picksHtml = r.selected.length
      ? r.selected.map(x => `<strong>${x.combo.pair}</strong><span class="muted">(${x.lcb >= 0 ? '+' : ''}${x.lcb.toFixed(2)})</span>`).join(' · ')
      : '<span class="warn">⏸ 空手觀望（全體 LCB ≤ 0）</span>';
    const tr = document.createElement('tr');
    tr.className = 'is-clickable';
    tr.title = `點擊跳轉查看 ${r.dateKey} 成交明細`;
    tr.innerHTML = `
      <td><strong>${r.dateLabel}</strong></td>
      <td style="font-size:11.5px;">${picksHtml}</td>
      <td class="${r.selR > 0 ? 'pos' : r.selR < 0 ? 'neg' : 'muted'}"><strong>${fmtR(r.selR)}</strong> <span class="muted">(${r.selTrades}筆 / ${r.selWins}勝)</span></td>
      <td class="${r.rejR > 0 ? 'pos' : r.rejR < 0 ? 'neg' : 'muted'}">${fmtR(r.rejR)} <span class="muted">(${r.rejTrades}筆 / ${r.rejWins}勝)</span></td>
      <td class="${r.deltaAvgR > 0 ? 'pos' : r.deltaAvgR < 0 ? 'neg' : 'muted'}"><strong>${r.deltaAvgR >= 0 ? '+' : ''}${r.deltaAvgR.toFixed(2)} R</strong></td>
      <td class="${r.verdictClass}"><strong>${r.verdict}</strong></td>
    `;
    tr.addEventListener('click', () => {
      state.filterDate = r.dateKey;
      if ($('filter-date')) $('filter-date').value = r.dateKey;
      setLedgerTab('trades');
      renderTradesTable();
      renderDailyTable();
      renderSkipsTable();
    });
    dailyTbody.append(tr);
  }
}

let lastRetrainResults = [];

function evaluateSignalList(bars, sigs, rr, commissionPerLot, slipRate, maxHoldMin, units) {
  const fee = commissionPerLot / (units || 100);
  const maxHoldSec = maxHoldMin > 0 ? maxHoldMin * 60 : Infinity;
  const trades = [];
  let freeUntil = -Infinity;

  for (const sig of sigs) {
    if (sig.entryTime < freeUntil) continue;
    const price = bars[sig.entryIdx]?.[1];
    if (!Number.isFinite(price)) continue;
    const stop = sig.stop;
    const risk = Math.abs(price - stop);
    if (!Number.isFinite(risk) || risk <= 0) continue;
    const target = price + sig.side * risk * rr;
    const maxHoldTime = sig.entryTime + maxHoldSec;

    for (let k = sig.entryIdx; k < bars.length; k++) {
      const [t, o, h, l] = bars[k];
      let ex = null;
      if (k > sig.entryIdx && (sig.side > 0 ? o <= stop : o >= stop)) ex = o;
      else if (k > sig.entryIdx && (sig.side > 0 ? o >= target : o <= target)) ex = target;
      else if (t >= maxHoldTime) ex = o;
      else if (sig.side > 0 ? l <= stop : h >= stop) ex = stop;
      else if (sig.side > 0 ? h >= target : l <= target) ex = target;
      if (ex != null) {
        const cost = fee + ((price + ex) / 2) * slipRate;
        const r = ((ex - price) * sig.side - cost) / risk;
        trades.push({ entryTime: sig.entryTime, exitTime: t + STEP, r });
        freeUntil = t + STEP;
        break;
      }
    }
  }
  return trades;
}

function summarizeTradeSlice(trades, fromSec, toSec) {
  let count = 0;
  let wins = 0;
  let netR = 0;
  let r2 = 0;
  for (const tr of trades) {
    if (tr.entryTime >= fromSec && tr.entryTime < toSec) {
      count++;
      if (tr.r > 0) wins++;
      netR += tr.r;
      r2 += tr.r * tr.r;
    }
  }
  const meanR = count ? netR / count : 0;
  const variance = count ? Math.max(0.25, r2 / count - meanR * meanR) : 1;
  const shrunk = count ? (count / (count + 5)) * meanR : 0;
  const se = Math.sqrt(variance / (count + 5));
  const score = count >= 5 ? (shrunk - 0.35 * se) * Math.sqrt(count) : -999;
  return { count, wins, winRate: count ? (wins / count) * 100 : 0, netR, score };
}

async function runLongTermRetrain() {
  if (!state.latestEnd) return;
  setLedgerTab('retrain');
  document.querySelector('.ledger-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const tbody = $('retrain-tbody');
  const summaryEl = $('retrain-summary');
  const runBtn = $('btn-run-retrain');
  const topBtn = $('btn-retrain-180');
  const applyBtn = $('btn-apply-retrain');
  if (runBtn) runBtn.disabled = true;
  if (topBtn) topBtn.disabled = true;
  if (applyBtn) applyBtn.disabled = true;

  const p = readParams();
  const commissionPerLot = p.feePer01 * 10;
  const slipRate = p.slipBps / 10000;
  const end = state.latestEnd;

  // Use full imported span up to 180 days (minimum 30 days)
  let maxSpanDays = p.days;
  for (const c of state.combos) {
    const b = state.rawBarsBySymbol.get(c.symbol) || [];
    if (b.length > 10) {
      const span = Math.floor((b.at(-1)[0] - b[0][0]) / DAY);
      if (span > maxSpanDays) maxSpanDays = span;
    }
  }
  const totalDays = Math.min(180, Math.max(30, maxSpanDays));
  const trainDays = Math.round(totalDays * 0.67);
  const testDays = totalDays - trainDays;
  const trainStart = end - totalDays * DAY;
  const splitTime = trainStart + trainDays * DAY;

  tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">正在執行 ${totalDays} 天長週期重訓（前 ${trainDays} 天訓練 → 後 ${testDays} 天樣本外盲測）…</td></tr>`;
  summaryEl.textContent = `正在掃描 6 個商品 × 全策略 × 盈虧比 1:1/1:2/1:3（前 ${trainDays} 天訓練 → 後 ${testDays} 天盲測）…`;

  const results = [];
  for (let idx = 0; idx < state.combos.length; idx++) {
    const combo = state.combos[idx];
    summaryEl.textContent = `正在重訓 ${combo.pair} (${idx + 1}/${state.combos.length})…`;
    await new Promise(r => setTimeout(r, 15));

    const bars = state.rawBarsBySymbol.get(combo.symbol) || [];
    const prod = PRODUCTS[combo.symbol];
    const group = prod?.group || 'metals';
    const units = prod?.units || 100;

    // All eligible strategies for this product group (exclude bookImbalance which needs L2 orderbook)
    const eligibleIds = Object.entries(STRATEGIES)
      .filter(([id, s]) => id !== 'bookImbalance' && s.groups.includes(group))
      .map(([id]) => id);
    const baseIds = eligibleIds.filter(id => id !== 'walkMl');

    const baseSigs = buildSignals(bars, baseIds);
    const mlSigs = eligibleIds.includes('walkMl') ? walkForwardSignals(bars) : [];
    const allSigs = [...baseSigs, ...mlSigs].sort((a, b) => a.entryIdx - b.entryIdx || a.entryTime - b.entryTime);

    const sigsByStrat = new Map();
    for (const id of eligibleIds) sigsByStrat.set(id, []);
    for (const s of allSigs) sigsByStrat.get(s.strategy)?.push(s);

    let best = null;
    for (const rr of [1, 2, 3]) {
      // 1. Score each single strategy strictly on Train period
      const singles = [];
      for (const id of eligibleIds) {
        const sList = sigsByStrat.get(id) || [];
        if (sList.length < 5) continue;
        const tr = evaluateSignalList(bars, sList, rr, commissionPerLot, slipRate, p.maxHoldMin, units);
        const trainStat = summarizeTradeSlice(tr, trainStart, splitTime);
        if (trainStat.netR > 0 && trainStat.count >= 5) {
          singles.push({ id, trainStat, sigs: sList });
        }
      }
      singles.sort((a, b) => b.trainStat.score - a.trainStat.score);

      // 2. Build candidate sets: Top single, Top 2, Top 3 positive strategies
      const candSets = [];
      if (singles.length >= 1) candSets.push([singles[0].id]);
      if (singles.length >= 2) candSets.push([singles[0].id, singles[1].id]);
      if (singles.length >= 3) candSets.push([singles[0].id, singles[1].id, singles[2].id]);
      if (singles.length >= 2) candSets.push([singles[1].id]);

      for (const ids of candSets) {
        const idSet = new Set(ids);
        const merged = allSigs.filter(s => idSet.has(s.strategy));
        const tr = evaluateSignalList(bars, merged, rr, commissionPerLot, slipRate, p.maxHoldMin, units);
        const train = summarizeTradeSlice(tr, trainStart, splitTime);
        const test = summarizeTradeSlice(tr, splitTime, end);
        if (train.netR > 0 && train.count >= 5) {
          const cand = { ids, rr, train, test, totalNetR: train.netR + test.netR };
          if (!best || cand.train.score > best.train.score) best = cand;
        }
      }
    }

    const passed = Boolean(best && best.train.netR > 0 && best.test.netR > 0);
    results.push({
      symbol: combo.symbol,
      pair: combo.pair,
      oldLabel: `${combo.strategies.join('+')} (1:${combo.rr})`,
      best,
      passed,
    });
  }

  lastRetrainResults = results;
  const passCount = results.filter(r => r.passed).length;
  $('cnt-retrain').textContent = `${passCount}/${results.length}`;
  summaryEl.innerHTML = `✅ 重訓完成（前 <strong>${trainDays} 天訓練</strong> → 後 <strong>${testDays} 天樣本外盲測</strong>）：共有 <strong class="${passCount > 0 ? 'pos' : 'neg'}">${passCount} / ${results.length}</strong> 個商品通過雙期正期望驗證！`;

  tbody.replaceChildren();
  for (const r of results) {
    const tr = document.createElement('tr');
    if (!r.best) {
      tr.innerHTML = `
        <td><strong>${r.pair}</strong></td>
        <td class="muted" style="font-size:11.5px;">${r.oldLabel}</td>
        <td class="muted">無正期望策略</td>
        <td class="neg">訓練期全負</td>
        <td class="muted">—</td>
        <td class="muted">—</td>
        <td class="neg"><strong>❌ 半年無正期望（建議停用）</strong></td>
      `;
    } else {
      const stratNames = r.best.ids.map(id => STRATEGIES[id]?.name || id).join('＋');
      const verdictHtml = r.passed
        ? '<span class="pos"><strong>✅ 雙期正期望（推薦啟用）</strong></span>'
        : '<span class="warn"><strong>⚠️ 樣本外轉弱（建議停用）</strong></span>';
      tr.innerHTML = `
        <td><strong>${r.pair}</strong></td>
        <td class="muted" style="font-size:11.5px;">${r.oldLabel}</td>
        <td><strong>${stratNames}</strong> <span class="prod-rr">1:${r.best.rr}</span></td>
        <td class="pos"><strong>${fmtR(r.best.train.netR)}</strong> <span class="muted">(${r.best.train.winRate.toFixed(1)}% / ${r.best.train.count}筆)</span></td>
        <td class="${r.best.test.netR > 0 ? 'pos' : 'neg'}"><strong>${fmtR(r.best.test.netR)}</strong> <span class="muted">(${r.best.test.winRate.toFixed(1)}% / ${r.best.test.count}筆)</span></td>
        <td class="${r.best.totalNetR > 0 ? 'pos' : 'neg'}"><strong>${fmtR(r.best.totalNetR)}</strong></td>
        <td>${verdictHtml}</td>
      `;
    }
    tbody.append(tr);
  }

  if (runBtn) runBtn.disabled = false;
  if (topBtn) topBtn.disabled = false;
  if (applyBtn) applyBtn.disabled = passCount === 0;
}

function applyRetrainedCombos() {
  if (!lastRetrainResults.length) return;
  const bySym = new Map(lastRetrainResults.map(r => [r.symbol, r]));
  let enabledCount = 0;
  for (const combo of state.combos) {
    const r = bySym.get(combo.symbol);
    if (r?.passed && r.best) {
      combo.strategies = [...r.best.ids];
      combo.rr = r.best.rr;
      combo.label = r.best.ids.map(id => STRATEGIES[id]?.name || id).join('＋') + '（180天重訓）';
      combo.enabled = true;
      enabledCount++;
    } else {
      combo.enabled = false;
    }
  }
  if (enabledCount === 0) return;
  state.signalCache.clear();
  state.soloTradeCache.clear();
  $('p-wf-enable').checked = false;
  renderProductCheckStrip();
  buildComboControls();
  runPortfolioSimulation({ rerank: true });
  setStatus(`已套用 ${enabledCount} 個通過 180 天雙期驗證的新策略配方並完成重新模擬！`, 'ok');
}

function resetDefaultCombos() {
  state.combos = DEFAULT_COMBOS.map(c => ({ ...c, strategies: [...c.strategies], enabled: c.defaultEnabled !== false }));
  state.signalCache.clear();
  state.soloTradeCache.clear();
  renderProductCheckStrip();
  buildComboControls();
  runPortfolioSimulation({ rerank: true });
  setStatus('已還原預設策略配方。', 'ok');
}

function renderDateFilter() {
  const res = state.simResult;
  const sel = $('filter-date');
  if (!sel || !res) return;
  const dateSet = new Set();
  for (const t of res.trades) dateSet.add(fmtDateKey(t.entryTime));
  for (const s of res.skips) dateSet.add(fmtDateKey(s.time));
  const dates = [...dateSet].sort().reverse();

  const prev = state.filterDate;
  sel.replaceChildren(new Option(`全部日期 (${dates.length} 天)`, 'ALL'));
  for (const d of dates) sel.add(new Option(d, d));
  state.filterDate = dates.includes(prev) ? prev : 'ALL';
  sel.value = state.filterDate;
}

function renderDailyTable() {
  const res = state.simResult;
  const tbody = $('daily-tbody');
  if (!tbody || !res) return;

  const byDay = new Map();
  let runningStart = res.params.capital;
  for (const t of res.trades) {
    if (state.filterSymbol !== 'ALL' && t.symbol !== state.filterSymbol) continue;
    const key = fmtDateKey(t.entryTime);
    let row = byDay.get(key);
    if (!row) {
      row = {
        key,
        label: fmtDateWithDay(t.entryTime),
        trades: 0,
        wins: 0,
        netUsd: 0,
        netR: 0,
        startBal: runningStart,
        endBal: t.balanceAfter,
        skips: 0,
      };
      byDay.set(key, row);
    }
    row.trades++;
    if (t.netUsd > 0) row.wins++;
    row.netUsd += t.netUsd;
    row.netR += t.rMultiple;
    row.endBal = t.balanceAfter;
    runningStart = t.balanceAfter;
  }

  for (const s of res.skips) {
    if (state.filterSymbol !== 'ALL' && s.symbol !== state.filterSymbol) continue;
    const key = fmtDateKey(s.time);
    let row = byDay.get(key);
    if (!row) {
      row = {
        key,
        label: fmtDateWithDay(s.time),
        trades: 0,
        wins: 0,
        netUsd: 0,
        netR: 0,
        startBal: runningStart,
        endBal: runningStart,
        skips: 0,
      };
      byDay.set(key, row);
    }
    row.skips++;
  }

  const days = [...byDay.values()].sort((a, b) => b.key.localeCompare(a.key));
  $('cnt-daily').textContent = days.length;
  tbody.replaceChildren();

  if (!days.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty-cell">此條件下無每日統計資料</td></tr>';
    return;
  }

  for (const d of days) {
    const wr = d.trades ? `${((d.wins / d.trades) * 100).toFixed(1)}%` : '—';
    const pct = d.startBal > 0 ? (d.netUsd / d.startBal) * 100 : 0;
    const picks = res.dailyPicksByDate?.get(d.key) || '—';
    const tr = document.createElement('tr');
    tr.className = 'is-clickable' + (state.filterDate === d.key ? ' is-active-row' : '');
    tr.title = `點擊查看 ${d.key} 當日所有交易明細`;
    tr.innerHTML = `
      <td><strong>${d.label}</strong></td>
      <td style="font-size:11.5px;">${picks}</td>
      <td>${d.trades} 筆（${d.wins} 勝 / ${d.trades - d.wins} 負）</td>
      <td>${wr}</td>
      <td class="${d.netR > 0 ? 'pos' : d.netR < 0 ? 'neg' : 'muted'}"><strong>${fmtR(d.netR)}</strong></td>
      <td class="${d.netUsd > 0 ? 'pos' : d.netUsd < 0 ? 'neg' : 'muted'}"><strong>${fmtMoney(d.netUsd)}</strong></td>
      <td class="${pct > 0 ? 'pos' : pct < 0 ? 'neg' : 'muted'}">${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%</td>
      <td>${d.endBal.toFixed(2)} u</td>
      <td class="muted">${d.skips} 筆</td>
    `;
    tr.addEventListener('click', () => {
      state.filterDate = d.key;
      $('filter-date').value = d.key;
      setLedgerTab('trades');
      renderTradesTable();
      renderDailyTable();
      renderSkipsTable();
    });
    tbody.append(tr);
  }
}

function renderProductCards() {
  const res = state.simResult;
  const host = $('product-list');
  host.replaceChildren();

  const allCard = document.createElement('div');
  allCard.className = 'prod-card' + (state.filterSymbol === 'ALL' ? ' is-selected' : '');
  allCard.innerHTML = `
    <div class="prod-card-top">
      <span class="prod-sym">全部 ${state.combos.length} 商品合計</span>
      <span class="prod-pnl ${res.netUsd >= 0 ? 'pos' : 'neg'}">${fmtMoney(res.netUsd)}</span>
    </div>
    <div class="prod-metrics">
      <span>${res.trades.length} 筆 · 勝率 ${res.winRate.toFixed(1)}%</span>
      <span>${fmtR(res.netR)} · 跳過 ${res.skips.length}</span>
    </div>
  `;
  allCard.addEventListener('click', () => {
    state.filterSymbol = 'ALL';
    renderProductCards();
    renderTradesTable();
    renderDailyTable();
    renderSkipsTable();
  });
  host.append(allCard);

  for (const combo of state.combos) {
    const stat = res.perProduct.get(combo.symbol);
    const wr = stat.trades ? ((stat.wins / stat.trades) * 100).toFixed(1) + '%' : '—';
    const card = document.createElement('div');
    card.className = 'prod-card' + (state.filterSymbol === combo.symbol ? ' is-selected' : '');
    if (!combo.enabled) card.style.opacity = '0.45';
    card.innerHTML = `
      <div class="prod-card-top">
        <div>
          <span class="prod-sym">${combo.pair}</span>
          <span class="prod-rr">1:${combo.rr}</span>
        </div>
        <span class="prod-pnl ${stat.netUsd > 0 ? 'pos' : stat.netUsd < 0 ? 'neg' : 'muted'}">${fmtMoney(stat.netUsd)}</span>
      </div>
      <div class="prod-metrics">
        <span>${stat.trades} 筆 · 勝率 ${wr}</span>
        <span>${fmtR(stat.netR)} · 跳過 ${stat.skips}</span>
      </div>
      <div class="prod-combo" title="${combo.label}">${combo.label}</div>
    `;
    card.addEventListener('click', () => {
      state.filterSymbol = state.filterSymbol === combo.symbol ? 'ALL' : combo.symbol;
      renderProductCards();
      renderTradesTable();
      renderDailyTable();
      renderSkipsTable();
    });
    host.append(card);
  }
}

function renderTradesTable() {
  const res = state.simResult;
  const tbody = $('trades-tbody');
  const filtered = res.trades.filter(t =>
    (state.filterSymbol === 'ALL' || t.symbol === state.filterSymbol) &&
    (state.filterDate === 'ALL' || fmtDateKey(t.entryTime) === state.filterDate)
  );
  $('cnt-trades').textContent = filtered.length;
  tbody.replaceChildren();

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="12" class="empty-cell">此日期與風控條件下無成交紀錄 — 可切換「全部日期」或查看「風控跳過紀錄」</td></tr>';
    return;
  }

  // Show newest first
  const rows = [...filtered].reverse();
  for (const t of rows) {
    const idx = res.trades.indexOf(t);
    const tr = document.createElement('tr');
    tr.className = 'is-clickable' + (idx === state.selectedTradeIdx ? ' is-active-row' : '');
    const reasonClass = t.reason.includes('止盈') ? 'pill-tp' : (t.reason.includes('停損') ? 'pill-sl' : 'pill-time');
    tr.innerHTML = `
      <td>#${t.id}</td>
      <td><strong>${t.pair}</strong></td>
      <td>${t.stratName}</td>
      <td><span class="pill ${t.side > 0 ? 'pill-buy' : 'pill-sell'}">${t.side > 0 ? '做多' : '做空'}</span></td>
      <td>${t.lots.toFixed(t.volDecimals)}</td>
      <td>${fmtRange(t.entryTime, t.exitTime)}</td>
      <td>${fmtPrice(t.entry, t.digits)}</td>
      <td>${fmtPrice(t.sl, t.digits)} / ${fmtPrice(t.tp, t.digits)}</td>
      <td>${fmtPrice(t.exit, t.digits)}</td>
      <td><span class="pill ${reasonClass}">${t.reason}</span></td>
      <td class="${t.netUsd >= 0 ? 'pos' : 'neg'}"><strong>${fmtMoney(t.netUsd)}</strong> (${fmtR(t.rMultiple)})</td>
      <td>${t.balanceAfter.toFixed(2)} u</td>
    `;
    tr.addEventListener('click', () => {
      state.selectedTradeIdx = idx;
      switchChartView('trade');
      renderSelectedTradeChart(false);
      renderTradesTable();
    });
    tbody.append(tr);
  }
}

function renderSkipsTable() {
  const res = state.simResult;
  const filtered = res.skips.filter(s =>
    (state.filterSymbol === 'ALL' || s.symbol === state.filterSymbol) &&
    (state.filterDate === 'ALL' || fmtDateKey(s.time) === state.filterDate)
  );
  $('cnt-skips').textContent = filtered.length;

  // Category breakdown pills
  const counts = new Map();
  for (const s of filtered) counts.set(s.category, (counts.get(s.category) || 0) + 1);
  const summaryEl = $('skip-summary-bar');
  summaryEl.replaceChildren();
  if (!counts.size) {
    summaryEl.innerHTML = '<span class="muted">無風控跳過紀錄</span>';
  } else {
    for (const [cat, cnt] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
      const span = document.createElement('span');
      span.className = 'skip-tag';
      span.innerHTML = `<strong>${cat}</strong>：${cnt} 筆`;
      summaryEl.append(span);
    }
  }

  const tbody = $('skips-tbody');
  tbody.replaceChildren();
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">此日期與條件內沒有被風控攔截的訊號</td></tr>';
    return;
  }

  for (const s of [...filtered].reverse().slice(0, 300)) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${fmtFull(s.time)}</td>
      <td><strong>${s.pair}</strong></td>
      <td>${s.stratName} (1:${s.rr})</td>
      <td><span class="pill ${s.side > 0 ? 'pill-buy' : 'pill-sell'}">${s.side > 0 ? '做多' : '做空'}</span></td>
      <td>${fmtPrice(s.entry, s.digits)} / SL ${fmtPrice(s.sl, s.digits)}</td>
      <td><span class="pill pill-skip">${s.category}</span></td>
      <td class="muted">${s.detail}</td>
    `;
    tbody.append(tr);
  }
}

// =====================================================================
// Single-Trade 5m K-Bar Replay View
// =====================================================================
function stopReplay() {
  if (state.replayTimer) {
    clearInterval(state.replayTimer);
    state.replayTimer = null;
  }
  const btn = $('rp-play');
  if (btn) btn.textContent = '▶ 重播';
}

function clearTradePriceLines() {
  for (const line of tradePriceLines) {
    try { candleSeries.removePriceLine(line); } catch {}
  }
  tradePriceLines = [];
}

function renderSelectedTradeChart(startFromEntry = false) {
  stopReplay();
  const res = state.simResult;
  if (!res || state.selectedTradeIdx < 0 || state.selectedTradeIdx >= res.trades.length) return;
  const trade = res.trades[state.selectedTradeIdx];
  const bars = state.rawBarsBySymbol.get(trade.symbol) || [];
  if (!bars.length) return;

  const fromIdx = Math.max(0, trade.entryIdx - 40);
  const toIdx = Math.min(bars.length - 1, trade.exitIdx + 20);
  state.replaySlice = bars.slice(fromIdx, toIdx + 1).map(b => ({
    time: b[0], open: b[1], high: b[2], low: b[3], close: b[4],
  }));

  const entryRel = trade.entryIdx - fromIdx;
  const exitRel = trade.exitIdx - fromIdx;
  state.replayCursor = startFromEntry ? entryRel : state.replaySlice.length - 1;

  candleSeries.applyOptions({
    priceFormat: {
      type: 'price',
      precision: trade.digits,
      minMove: Number((10 ** -trade.digits).toFixed(trade.digits)),
    },
  });

  clearTradePriceLines();
  tradePriceLines.push(
    candleSeries.createPriceLine({
      price: trade.entry, color: '#3b82f6', lineWidth: 1.5, lineStyle: LC.LineStyle.Dashed, title: `進場 ${fmtPrice(trade.entry, trade.digits)}`,
    }),
    candleSeries.createPriceLine({
      price: trade.sl, color: '#f43f5e', lineWidth: 1.5, lineStyle: LC.LineStyle.Solid, title: `SL ${fmtPrice(trade.sl, trade.digits)}`,
    }),
    candleSeries.createPriceLine({
      price: trade.tp, color: '#10b981', lineWidth: 1.5, lineStyle: LC.LineStyle.Solid, title: `TP ${fmtPrice(trade.tp, trade.digits)} (1:${trade.rr})`,
    }),
  );

  $('trade-meta-strip').hidden = false;
  $('chart-empty').hidden = true;
  $('trade-meta-text').innerHTML =
    `<strong>#${trade.id} ${trade.pair}</strong> · <span>📅 ${fmtRange(trade.entryTime, trade.exitTime)}（台灣）</span> · ${trade.stratName} · ` +
    `<span class="pill ${trade.side > 0 ? 'pill-buy' : 'pill-sell'}">${trade.side > 0 ? '做多' : '做空'} ${trade.lots.toFixed(trade.volDecimals)} 手</span> · ` +
    `1:${trade.rr} · <span class="${trade.netUsd >= 0 ? 'pos' : 'neg'}"><strong>${fmtMoney(trade.netUsd)} (${fmtR(trade.rMultiple)})</strong></span> · ${trade.reason}（持倉 ${trade.holdMin}m）`;

  drawReplayFrame(trade, entryRel, exitRel);
  tradeChart.timeScale().fitContent();
}

function drawReplayFrame(trade, entryRel, exitRel) {
  const visible = state.replaySlice.slice(0, state.replayCursor + 1);
  candleSeries.setData(visible);

  const markers = [];
  if (state.replayCursor >= entryRel && visible[entryRel]) {
    markers.push({
      time: visible[entryRel].time,
      position: trade.side > 0 ? 'belowBar' : 'aboveBar',
      color: '#3b82f6',
      shape: trade.side > 0 ? 'arrowUp' : 'arrowDown',
      text: `${trade.side > 0 ? 'BUY' : 'SELL'} ${trade.stratName}`,
    });
  }
  if (state.replayCursor >= exitRel && visible[exitRel]) {
    markers.push({
      time: visible[exitRel].time,
      position: trade.side > 0 ? 'aboveBar' : 'belowBar',
      color: trade.netUsd >= 0 ? '#10b981' : '#f43f5e',
      shape: 'circle',
      text: `${trade.reason} ${fmtR(trade.rMultiple)}`,
    });
  }
  candleMarkers.setMarkers(markers);
  const curBarTime = visible.at(-1)?.time;
  $('rp-progress').textContent = `${fmtFull(curBarTime)} · ${state.replayCursor + 1}/${state.replaySlice.length} 根`;
}

function stepReplay(delta) {
  const res = state.simResult;
  if (!res || state.selectedTradeIdx < 0 || !state.replaySlice.length) return;
  const trade = res.trades[state.selectedTradeIdx];
  const fromIdx = Math.max(0, trade.entryIdx - 40);
  const entryRel = trade.entryIdx - fromIdx;
  const exitRel = trade.exitIdx - fromIdx;
  state.replayCursor = Math.max(entryRel, Math.min(state.replaySlice.length - 1, state.replayCursor + delta));
  drawReplayFrame(trade, entryRel, exitRel);
  if (state.replayCursor >= state.replaySlice.length - 1) stopReplay();
}

function toggleReplayPlay() {
  if (state.replayTimer) {
    stopReplay();
    return;
  }
  const res = state.simResult;
  if (!res || state.selectedTradeIdx < 0) return;
  const trade = res.trades[state.selectedTradeIdx];
  const fromIdx = Math.max(0, trade.entryIdx - 40);
  const entryRel = trade.entryIdx - fromIdx;
  if (state.replayCursor >= state.replaySlice.length - 1) {
    state.replayCursor = entryRel;
  }
  $('rp-play').textContent = '⏸ 暫停';
  state.replayTimer = setInterval(() => stepReplay(1), 280);
}

// =====================================================================
// MT5 Report Importer (HTML Statement or CSV)
// =====================================================================
function parseMt5Report(text, fileName) {
  const trades = [];
  if (/\.csv$/i.test(fileName) || !/<table|<tr/i.test(text)) {
    const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    const sep = lines[0]?.includes('\t') ? '\t' : ',';
    const headers = (lines[0] || '').toLowerCase().split(sep).map(s => s.trim());
    const col = (...names) => headers.findIndex(h => names.some(n => h.includes(n)));
    const iSym = col('symbol', '商品', '品種');
    const iType = col('type', '類型', '方向');
    const iVol = col('volume', '手數', '交易量');
    const iTime = col('time', '時間');
    const iPrice = col('price', '價');
    const iProfit = col('profit', '盈利', '損益', '獲利');
    const iComm = col('commission', '手續費', '佣金');
    const iSwap = col('swap', '隔夜', '庫存費');

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(sep).map(s => s.trim().replace(/^"|"$/g, ''));
      const sym = cols[iSym] || '';
      const type = (cols[iType] || '').toLowerCase();
      const profit = Number((cols[iProfit] || '0').replace(/\s+/g, ''));
      if (!sym || !(type.includes('buy') || type.includes('sell')) || !Number.isFinite(profit)) continue;
      const comm = iComm >= 0 ? Number((cols[iComm] || '0').replace(/\s+/g, '')) || 0 : 0;
      const swap = iSwap >= 0 ? Number((cols[iSwap] || '0').replace(/\s+/g, '')) || 0 : 0;
      trades.push({
        time: cols[iTime] || '—',
        symbol: sym,
        type: type.includes('buy') ? 'BUY' : 'SELL',
        volume: cols[iVol] || '—',
        price: cols[iPrice] || '—',
        net: profit + comm + swap,
      });
    }
    return trades;
  }

  // Parse MT5 exported HTML ReportHistory (Positions table)
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const rows = [...doc.querySelectorAll('tr')];
  let inPositions = false;
  let colMap = null;

  for (const tr of rows) {
    const cells = [...tr.querySelectorAll('td,th')].map(c => c.textContent.trim());
    if (!cells.length) continue;
    const joined = cells.join(' ').toLowerCase();

    if (cells.length <= 2 && (joined.includes('positions') || joined.includes('持倉') || joined.includes('倉位'))) {
      inPositions = true;
      colMap = null;
      continue;
    }
    if (cells.length <= 2 && (joined.includes('orders') || joined.includes('deals') || joined.includes('委託') || joined.includes('成交') || joined.includes('訂單'))) {
      if (inPositions && trades.length) break;
      inPositions = false;
      continue;
    }
    if (!inPositions) continue;

    if (!colMap && (joined.includes('symbol') || joined.includes('品種') || joined.includes('商品')) && (joined.includes('profit') || joined.includes('盈利') || joined.includes('獲利'))) {
      const lower = cells.map(s => s.toLowerCase());
      const find = (...keys) => lower.findIndex(h => keys.some(k => h.includes(k)));
      colMap = {
        time: find('time', '時間'),
        symbol: find('symbol', '品種', '商品'),
        type: find('type', '類型'),
        vol: find('volume', '交易量', '手數'),
        price: find('price', '價'),
        comm: find('commission', '手續費', '佣金'),
        swap: find('swap', '隔夜', '庫存費'),
        profit: lower.lastIndexOf(lower.find(h => h.includes('profit') || h.includes('盈利') || h.includes('獲利'))),
      };
      continue;
    }

    if (colMap && cells.length >= 8) {
      const sym = cells[colMap.symbol] || '';
      const type = (cells[colMap.type] || '').toLowerCase();
      if (!sym || !(type === 'buy' || type === 'sell')) continue;
      const num = idx => (idx >= 0 && cells[idx] ? Number(cells[idx].replace(/\s+/g, '')) || 0 : 0);
      const net = num(colMap.profit) + num(colMap.comm) + num(colMap.swap);
      trades.push({
        time: cells[colMap.time] || '—',
        symbol: sym,
        type: type.toUpperCase(),
        volume: cells[colMap.vol] || '—',
        price: cells[colMap.price] || '—',
        net,
      });
    }
  }
  return trades;
}

function renderMt5Imported() {
  const trades = state.mt5Trades;
  $('cnt-mt5').textContent = trades.length;
  const kpiWrap = $('mt5-kpi-row');
  const tbody = $('mt5-tbody');
  tbody.replaceChildren();

  if (!trades.length) {
    kpiWrap.hidden = true;
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">尚未匯入 MT5 報表 — 在 MT5「歷史」分頁按右鍵 → 報告 → HTML 儲存後匯入即可比對實戰績效</td></tr>';
    return;
  }

  const wins = trades.filter(t => t.net > 0);
  const net = trades.reduce((s, t) => s + t.net, 0);
  const gWin = wins.reduce((s, t) => s + t.net, 0);
  const gLoss = Math.abs(trades.filter(t => t.net <= 0).reduce((s, t) => s + t.net, 0));
  const pf = gLoss > 0 ? (gWin / gLoss).toFixed(2) : '∞';
  const wr = ((wins.length / trades.length) * 100).toFixed(1);

  kpiWrap.hidden = false;
  kpiWrap.innerHTML = `
    <div class="kpi-card"><span class="kpi-label">MT5 實戰總筆數</span><strong class="kpi-val">${trades.length} 筆</strong></div>
    <div class="kpi-card"><span class="kpi-label">MT5 實戰勝率</span><strong class="kpi-val">${wr}%</strong><span class="kpi-sub">${wins.length} 勝 / ${trades.length - wins.length} 負</span></div>
    <div class="kpi-card"><span class="kpi-label">MT5 實戰淨損益</span><strong class="kpi-val ${net >= 0 ? 'pos' : 'neg'}">${fmtMoney(net)}</strong></div>
    <div class="kpi-card"><span class="kpi-label">MT5 獲利因子 PF</span><strong class="kpi-val">${pf}</strong></div>
  `;

  for (const t of [...trades].reverse()) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${t.time}</td>
      <td><strong>${t.symbol}</strong></td>
      <td><span class="pill ${t.type === 'BUY' ? 'pill-buy' : 'pill-sell'}">${t.type}</span></td>
      <td>${t.volume}</td>
      <td>${t.price}</td>
      <td class="${t.net >= 0 ? 'pos' : 'neg'}"><strong>${fmtMoney(t.net)}</strong></td>
    `;
    tbody.append(tr);
  }
}

// =====================================================================
// Controls & Data Loading
// =====================================================================
function renderProductCheckStrip() {
  const host = $('product-check-group');
  if (!host) return;
  host.replaceChildren();
  for (const combo of state.combos) {
    const label = document.createElement('label');
    label.className = 'prod-toggle-pill' + (combo.enabled ? ' is-checked' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = combo.enabled;
    cb.addEventListener('change', () => {
      combo.enabled = cb.checked;
      label.classList.toggle('is-checked', combo.enabled);
      buildComboControls();
      runPortfolioSimulation({ rerank: false });
    });
    const name = document.createElement('span');
    name.textContent = combo.pair;
    const rr = document.createElement('span');
    rr.className = 'prod-toggle-rr';
    rr.textContent = `1:${combo.rr}`;
    label.append(cb, name, rr);
    if (combo.symbol === 'XTIUSD') {
      label.title = 'XTI/USD 僅供回測觀察，未加入 MT5 實盤自動交易';
    }
    host.append(label);
  }
}

function buildComboControls() {
  const host = $('combo-config-bar');
  host.replaceChildren();
  for (const combo of state.combos) {
    const chip = document.createElement('div');
    chip.className = 'combo-chip';

    const left = document.createElement('label');
    left.className = 'combo-chip-left';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = combo.enabled;
    cb.addEventListener('change', () => {
      combo.enabled = cb.checked;
      renderProductCheckStrip();
      runPortfolioSimulation({ rerank: false });
    });
    const info = document.createElement('div');
    info.innerHTML = `<div class="combo-chip-name">${combo.pair}</div><div class="combo-chip-sub" title="${combo.label}">${combo.label}</div>`;
    left.append(cb, info);

    const sel = document.createElement('select');
    sel.className = 'ctrl';
    sel.style.padding = '3px 6px';
    for (const rr of [1, 1.3, 1.5, 1.7, 2, 3]) {
      sel.add(new Option(`1:${rr}`, rr, false, rr === combo.rr));
    }
    sel.addEventListener('change', () => {
      combo.rr = Number(sel.value);
      renderProductCheckStrip();
      runPortfolioSimulation({ rerank: state.comboRankings.length > 0 });
    });

    chip.append(left, sel);
    host.append(chip);
  }
}

function applyPreset(name) {
  const cfg = PRESETS[name];
  if (!cfg) return;
  $('p-capital').value = cfg.capital;
  $('p-account-type').value = cfg.accountType;
  $('p-sizing-mode').value = cfg.sizingMode;
  $('p-risk-pct').value = cfg.riskPct;
  $('p-fixed-usd').value = cfg.fixedRiskUsd;
  $('p-skip-minlot').checked = cfg.skipMinLot;
  $('p-minlot-tol').value = cfg.minLotTol;
  $('p-max-lot').value = cfg.maxLot;
  $('p-max-pos').value = cfg.maxOpenPos;
  $('p-max-per-sym').value = cfg.maxPerSym;
  $('p-daily-loss').value = cfg.dailyLossPct;
  $('p-max-hold').value = cfg.maxHoldMin;

  document.querySelectorAll('.btn-preset').forEach(b => {
    b.classList.toggle('is-active', b.dataset.preset === name);
  });
  runPortfolioSimulation({ rerank: state.comboRankings.length > 0 });
}

// =====================================================================
// MT5 5m CSV History Importer + IndexedDB Local Persistence
// =====================================================================
const IDB_NAME = 'fx_audit_mt5_bars_v1';
const IDB_STORE = 'bars';

function openBarsDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadSavedCustomBars() {
  try {
    const db = await openBarsDb();
    return await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const out = new Map();
      const req = store.openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) {
          if (Array.isArray(cur.value) && cur.value.length) out.set(String(cur.key), cur.value);
          cur.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => resolve(out);
    });
  } catch {
    return new Map();
  }
}

async function saveCustomBarsSymbol(symbol, rows) {
  try {
    const db = await openBarsDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(rows, symbol);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

async function clearSavedCustomBars() {
  try {
    const db = await openBarsDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

function detectSymbolFromFilename(filename) {
  const up = String(filename || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (up.includes('XAUUSD') || up.includes('GOLD')) return 'XAUUSD';
  if (up.includes('XAGUSD') || up.includes('SILVER')) return 'XAGUSD';
  if (up.includes('XBRUSD') || up.includes('BRUSD') || up.includes('UKOIL') || up.includes('BRENT') || up.includes('BCOUSD')) return 'BRUSD';
  if (up.includes('XTIUSD') || up.includes('USOIL') || up.includes('WTI')) return 'XTIUSD';
  if (up.includes('XNGUSD') || up.includes('NATGAS') || up.includes('NGAS')) return 'XNGUSD';
  if (up.includes('BTCUSD') || up.includes('BTCUSDT') || up.includes('BITCOIN')) return 'BTCUSD';
  return null;
}

function parseMt5BarsCsv(text, archiveUtcBars = []) {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (lines.length < 2) return { rows: [], offsetHours: 0 };

  const headerLine = lines[0];
  const sep = headerLine.includes('\t') ? '\t' : (headerLine.includes(';') ? ';' : ',');
  const headers = headerLine.split(sep).map(s => s.trim().replace(/[<>"']/g, '').toLowerCase());

  const findCol = (...keys) => headers.findIndex(h => keys.some(k => h === k || h.includes(k)));
  const iDate = findCol('date', '日期');
  const iTime = findCol('time', '時間');
  const iOpen = findCol('open', '開');
  const iHigh = findCol('high', '高');
  const iLow = findCol('low', '低');
  const iClose = findCol('close', '收');
  const iTick = findCol('tickvol', 'tick_volume', 'tick');
  const iVol = headers.findIndex(h => h === 'vol' || h === 'volume' || h === '成交量');

  const rawParsed = [];
  const startLine = iOpen >= 0 ? 1 : 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(sep).map(s => s.trim().replace(/^"|"$/g, ''));

    let t = NaN;
    if (iDate >= 0 && iTime >= 0 && iDate !== iTime) {
      const d = (cols[iDate] || '').replace(/\./g, '-').replace(/\//g, '-');
      const tm = cols[iTime] || '00:00:00';
      t = Math.floor(Date.parse(`${d}T${tm.length === 5 ? tm + ':00' : tm}Z`) / 1000);
    } else {
      const stamp = (cols[iDate >= 0 ? iDate : (iTime >= 0 ? iTime : 0)] || '').replace(/\./g, '-').replace(/\//g, '-');
      if (/^\d{10,13}$/.test(stamp)) {
        const n = Number(stamp);
        t = Math.floor(n > 1e12 ? n / 1000 : n);
      } else {
        t = Math.floor(Date.parse(stamp.includes('T') ? (stamp.endsWith('Z') ? stamp : stamp + 'Z') : stamp.replace(' ', 'T') + 'Z') / 1000);
      }
    }

    const o = Number(cols[iOpen >= 0 ? iOpen : 1]);
    const h = Number(cols[iHigh >= 0 ? iHigh : 2]);
    const l = Number(cols[iLow >= 0 ? iLow : 3]);
    const c = Number(cols[iClose >= 0 ? iClose : 4]);
    const v1 = iVol >= 0 ? Number(cols[iVol]) : 0;
    const v2 = iTick >= 0 ? Number(cols[iTick]) : 0;
    const vol = (Number.isFinite(v1) && v1 > 0) ? v1 : ((Number.isFinite(v2) && v2 > 0) ? v2 : 0);

    if (Number.isInteger(t) && t % STEP === 0 && [o, h, l, c].every(n => Number.isFinite(n) && n > 0) &&
        h >= Math.max(o, c) && l <= Math.min(o, c)) {
      rawParsed.push([t, o, h, l, c, vol]);
    }
  }

  if (!rawParsed.length) return { rows: [], offsetHours: 0 };

  // Auto-detect broker server UTC offset by comparing overlapping close prices with archiveUtcBars
  let bestOffsetHours = 0;
  if (archiveUtcBars.length) {
    const archiveMap = new Map(archiveUtcBars.map(b => [b[0], b[4]]));
    let bestScore = Infinity;
    for (const offsetH of [0, 2, 3, 1, -2, -3, -4, -5, 8]) {
      const shift = offsetH * 3600;
      let matched = 0;
      let errSum = 0;
      const step = Math.max(1, Math.floor(rawParsed.length / 400));
      for (let i = 0; i < rawParsed.length; i += step) {
        const [t, , , , c] = rawParsed[i];
        const ref = archiveMap.get(t - shift);
        if (ref != null) {
          matched++;
          errSum += Math.abs(c - ref) / ref;
        }
      }
      if (matched >= 10) {
        const avgErr = errSum / matched;
        if (avgErr < bestScore) {
          bestScore = avgErr;
          bestOffsetHours = offsetH;
        }
      }
    }
  }

  const shiftSec = bestOffsetHours * 3600;
  const aligned = shiftSec === 0
    ? rawParsed
    : rawParsed.map(([t, o, h, l, c, v]) => [t - shiftSec, o, h, l, c, v]);

  return { rows: aligned, offsetHours: bestOffsetHours };
}

function rebuildMergedBars() {
  state.rawBarsBySymbol.clear();
  state.signalCache.clear();
  state.soloTradeCache.clear();

  let latestCommon = state.latestEnd;
  const endCandidates = [];
  for (const combo of state.combos) {
    const arch = state.archiveBarsBySymbol.get(combo.symbol) ?? [];
    const custom = state.customBarsBySymbol.get(combo.symbol) ?? [];
    const byT = new Map();
    for (const r of custom) byT.set(r[0], r);
    // Keep GitHub archive as authoritative where overlapping, custom extends older (or newer) history
    for (const r of arch) byT.set(r[0], r);
    const merged = normalizeRows([...byT.values()]);
    state.rawBarsBySymbol.set(combo.symbol, merged);
    if (merged.length) endCandidates.push(merged.at(-1)[0] + STEP);
  }
  if (endCandidates.length) {
    latestCommon = Math.min(...endCandidates);
    state.latestEnd = latestCommon;
  }

  const clearBtn = $('btn-clear-mt5-bars');
  if (clearBtn) {
    const nCustom = state.customBarsBySymbol.size;
    clearBtn.hidden = nCustom === 0;
    if (nCustom > 0) clearBtn.textContent = `清除匯入 K 線 (${nCustom})`;
  }

  for (const sym of ['XAUUSD', 'XAGUSD', 'BRUSD', 'XTIUSD', 'XNGUSD', 'BTCUSD']) {
    const el = $(`slot-status-${sym}`);
    if (!el) continue;
    const merged = state.rawBarsBySymbol.get(sym) ?? [];
    const hasCustom = (state.customBarsBySymbol.get(sym)?.length ?? 0) > 0;
    if (!merged.length) {
      el.textContent = '(無資料)';
      el.className = 'muted';
      continue;
    }
    const spanDays = Math.round((merged.at(-1)[0] - merged[0][0]) / DAY);
    el.textContent = hasCustom ? `✅ 已匯入 (${spanDays}天)` : `(雲端 ${spanDays}天)`;
    el.className = hasCustom ? 'pos' : 'muted';
  }
}

async function loadHistoricalData(daysNeeded = 20) {
  setStatus('正在讀取 5 分 K 歷史存檔與財經週曆…', 'busy');
  $('btn-run').disabled = true;
  try {
    const [index, calResp, savedCustom] = await Promise.all([
      readRecentReplayIndex(),
      fetch('./economic-calendar.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      state.customBarsBySymbol.size ? Promise.resolve(state.customBarsBySymbol) : loadSavedCustomBars(),
    ]);
    state.macroEvents = Array.isArray(calResp?.events) ? calResp.events : [];
    state.customBarsBySymbol = savedCustom;

    const ranges = state.combos.map(c => index.coverage?.[c.symbol]?.[1]).filter(Number.isFinite);
    if (!ranges.length) throw new Error('找不到 5 分 K 歷史存檔索引');
    const latestCommon = Math.min(...ranges) + STEP;
    state.latestEnd = latestCommon;

    const loadDays = Math.max(20, Math.min(120, daysNeeded));
    const blocks = await readRecentReplayRange(latestCommon - (loadDays + 18) * DAY, latestCommon, { strict: false });

    state.archiveBarsBySymbol.clear();
    for (const combo of state.combos) {
      const merged = blocks.flatMap(b => b[combo.symbol] ?? []);
      state.archiveBarsBySymbol.set(combo.symbol, normalizeRows(merged, latestCommon));
    }
    state.loadedDays = Math.max(loadDays, 180);

    rebuildMergedBars();
    runPortfolioSimulation({ rerank: true });
  } catch (err) {
    setStatus(`資料載入失敗：${err.message}`, 'err');
  } finally {
    $('btn-run').disabled = false;
  }
}

function setLedgerTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('[data-ledger-tab]').forEach(b => {
    b.classList.toggle('is-active', b.dataset.ledgerTab === tab);
  });
  $('pane-trades').hidden = tab !== 'trades';
  $('pane-wf-audit').hidden = tab !== 'wf-audit';
  $('pane-retrain').hidden = tab !== 'retrain';
  $('pane-combos').hidden = tab !== 'combos';
  $('pane-daily').hidden = tab !== 'daily';
  $('pane-skips').hidden = tab !== 'skips';
  $('pane-mt5').hidden = tab !== 'mt5';
}

function triggerSimulationWithDays() {
  const days = Math.max(1, Math.min(180, Math.round(Number($('p-days').value) || 20)));
  $('p-days').value = days;
  if (days > state.loadedDays) {
    void loadHistoricalData(days);
  } else {
    runPortfolioSimulation({ rerank: state.comboRankings.length > 0 });
  }
}

function wireEvents() {
  $('theme-btn').addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));

  $('toggle-settings-btn').addEventListener('click', () => {
    const body = $('settings-body');
    const collapsed = !body.hidden;
    body.hidden = collapsed;
    $('toggle-settings-btn').textContent = collapsed ? '⚙ 展開 EA 參數' : '⚙ 收合 EA 參數';
  });

  document.querySelectorAll('.mt5-slot-input').forEach(input => {
    input.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      const sym = input.dataset.symbol;
      if (!file || !sym) return;
      setStatus(`正在解析 ${sym}（${file.name}）…`, 'busy');
      const text = await file.text();
      const arch = state.archiveBarsBySymbol.get(sym) ?? [];
      const { rows, offsetHours } = parseMt5BarsCsv(text, arch);
      e.target.value = '';
      if (!rows.length) {
        setStatus(`匯入失敗：${file.name} 找不到有效的 5 分 K 資料`, 'err');
        return;
      }
      const mergedCustom = normalizeRows([...(state.customBarsBySymbol.get(sym) ?? []), ...rows]);
      state.customBarsBySymbol.set(sym, mergedCustom);
      await saveCustomBarsSymbol(sym, mergedCustom);
      rebuildMergedBars();
      runPortfolioSimulation({ rerank: true });
      const totalBars = state.rawBarsBySymbol.get(sym) ?? [];
      const spanDays = totalBars.length ? Math.round((totalBars.at(-1)[0] - totalBars[0][0]) / DAY) : 0;
      setStatus(`已成功匯入 ${sym}：共 ${totalBars.length} 根 5 分 K（涵蓋 ${spanDays} 天，自動修正時差 UTC${offsetHours >= 0 ? '+' : ''}${offsetHours}）`, 'ok');
    });
  });

  $('btn-clear-mt5-bars').addEventListener('click', async () => {
    state.customBarsBySymbol.clear();
    await clearSavedCustomBars();
    rebuildMergedBars();
    runPortfolioSimulation({ rerank: true });
  });

  document.querySelectorAll('.btn-preset').forEach(btn => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  $('btn-select-all').addEventListener('click', () => {
    for (const c of state.combos) c.enabled = true;
    renderProductCheckStrip();
    buildComboControls();
    runPortfolioSimulation({ rerank: false });
  });

  $('btn-select-5').addEventListener('click', () => {
    for (const c of state.combos) c.enabled = c.defaultEnabled !== false;
    renderProductCheckStrip();
    buildComboControls();
    runPortfolioSimulation({ rerank: false });
  });

  $('btn-rank-combos').addEventListener('click', () => computeComboRankings(true));
  $('btn-retrain-180')?.addEventListener('click', () => void runLongTermRetrain());
  $('btn-run-retrain')?.addEventListener('click', () => void runLongTermRetrain());
  $('btn-apply-retrain')?.addEventListener('click', () => applyRetrainedCombos());
  $('btn-reset-combos')?.addEventListener('click', () => resetDefaultCombos());
  $('combo-sort').addEventListener('change', () => renderComboRankingsTable());

  $('btn-run').addEventListener('click', () => triggerSimulationWithDays());
  $('p-days').addEventListener('change', () => triggerSimulationWithDays());
  $('p-days').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      triggerSimulationWithDays();
    }
  });

  $('p-wf-enable').addEventListener('change', e => {
    if (e.target.checked) {
      // When enabling Walk-Forward meta-selection, include all 6 candidate products in the pool!
      for (const c of state.combos) c.enabled = true;
      renderProductCheckStrip();
      buildComboControls();
    }
    runPortfolioSimulation({ rerank: false });
  });
  $('p-wf-lookback').addEventListener('change', () => runPortfolioSimulation({ rerank: false }));
  $('p-wf-topk').addEventListener('change', () => runPortfolioSimulation({ rerank: false }));
  $('btn-open-wf-audit')?.addEventListener('click', () => {
    setLedgerTab('wf-audit');
    document.querySelector('.ledger-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  for (const id of ['p-capital', 'p-account-type', 'p-sizing-mode', 'p-risk-pct', 'p-fixed-usd',
    'p-skip-minlot', 'p-minlot-tol', 'p-max-lot', 'p-max-pos', 'p-max-per-sym',
    'p-daily-loss', 'p-max-hold', 'p-fee', 'p-slip', 'p-skip-news']) {
    $(id).addEventListener('change', () => {
      document.querySelectorAll('.btn-preset').forEach(b => b.classList.remove('is-active'));
      runPortfolioSimulation({ rerank: state.comboRankings.length > 0 });
    });
  }

  $('view-equity-btn').addEventListener('click', () => switchChartView('equity'));
  $('view-trade-btn').addEventListener('click', () => switchChartView('trade'));

  $('rp-prev-trade').addEventListener('click', () => {
    if (!state.simResult?.trades.length) return;
    state.selectedTradeIdx = Math.max(0, state.selectedTradeIdx - 1);
    renderSelectedTradeChart(false);
    renderTradesTable();
  });
  $('rp-next-trade').addEventListener('click', () => {
    if (!state.simResult?.trades.length) return;
    state.selectedTradeIdx = Math.min(state.simResult.trades.length - 1, state.selectedTradeIdx + 1);
    renderSelectedTradeChart(false);
    renderTradesTable();
  });
  $('rp-start-entry').addEventListener('click', () => renderSelectedTradeChart(true));
  $('rp-prev-bar').addEventListener('click', () => stepReplay(-1));
  $('rp-play').addEventListener('click', () => toggleReplayPlay());
  $('rp-next-bar').addEventListener('click', () => stepReplay(1));
  $('rp-show-full').addEventListener('click', () => renderSelectedTradeChart(false));

  document.querySelectorAll('[data-ledger-tab]').forEach(btn => {
    btn.addEventListener('click', () => setLedgerTab(btn.dataset.ledgerTab));
  });

  $('filter-date').addEventListener('change', e => {
    state.filterDate = e.target.value;
    renderTradesTable();
    renderDailyTable();
    renderSkipsTable();
  });

  $('mt5-file').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    state.mt5Trades = parseMt5Report(text, file.name);
    renderMt5Imported();
    $('mt5-import-status').textContent = state.mt5Trades.length
      ? `已匯入 ${file.name}：解析出 ${state.mt5Trades.length} 筆平倉紀錄`
      : `找不到已平倉紀錄，請確認是由 MT5「歷史」分頁右鍵匯出的 HTML 報告或 CSV`;
  });
}

// Boot
(() => {
  try {
    const saved = localStorage.getItem('fx_replay_theme_v1');
    if (saved === 'light' || saved === 'dark') state.theme = saved;
  } catch {}
  document.documentElement.setAttribute('data-theme', state.theme);
  $('theme-btn').textContent = state.theme === 'dark' ? '☀️ 淺色' : '🌙 深色';

  renderProductCheckStrip();
  buildComboControls();
  initCharts();
  wireEvents();
  applyPreset('500u-demo');
  void loadHistoricalData(104);
})();
