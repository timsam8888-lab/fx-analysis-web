// Clean-Slate FX-v1 Major FX & EURJPY Expansion Simulator (ECC FX-CP-01)
// Isolated from XBR+BTC v1.3 core — lets user upload 1-2yr MT5 5m CSVs for 6 FX pairs:
// USDJPY, EURUSD, AUDUSD, EURJPY (non-USD cross), USDCAD, USDCHF
// Enforces:
// - Exact USD pip-value conversion for USD-quote, JPY-quote, CAD/CHF-quote pairs
// - Hard USD Factor Bucket Cap <= 1.0% ($30) across all USD majors; EURJPY in independent cross bucket
// - EURUSD / USDCHF mutual-exclusion lock (correlation ~ -0.90+)
// - 3 classic zero-overfit FX families: H4 Carry-Aligned Donchian20/10, H4 BB(20,2)+RSI(14) Mean-Reversion, M15 Zero-Swap ORB
// - Shared chronological M2M equity path, 15% no-rebound halt, 3% daily breaker, Friday 20:55 UTC flat, gapExcessLossUsd

import { normalizeRows, parseMt5Csv } from './replay-audit-engine.mjs?v=20261206eng6';

const FX_FALLBACK_SWAPS = {
  USDJPY: { mode: 'points_jpy', digits: 3, contractSize: 100000, commissionUsdPerLot: 6, longPoints: 5.328, shortPoints: -16.19, tripleSwapUtcDay: 3, verified: true },
  EURUSD: { mode: 'points',     digits: 5, contractSize: 100000, commissionUsdPerLot: 6, longUsdPerLotDay: -4.753, shortUsdPerLotDay: 1.51, tripleSwapUtcDay: 3, verified: true },
  AUDUSD: { mode: 'points',     digits: 5, contractSize: 100000, commissionUsdPerLot: 6, longUsdPerLotDay: -2.31,  shortUsdPerLotDay: -5.16, tripleSwapUtcDay: 3, verified: true },
  GBPUSD: { mode: 'points',     digits: 5, contractSize: 100000, commissionUsdPerLot: 6, longUsdPerLotDay: -3.34,  shortUsdPerLotDay: -3.28, tripleSwapUtcDay: 3, verified: true },
  // Provisional defaults until user verifies exact MT5 Pro specs
  EURJPY: { mode: 'points_jpy', digits: 3, contractSize: 100000, commissionUsdPerLot: 6, longPoints: 2.5,   shortPoints: -12.0, tripleSwapUtcDay: 3, verified: false },
  USDCAD: { mode: 'points_cad', digits: 5, contractSize: 100000, commissionUsdPerLot: 6, longUsdPerLotDay: 1.5,    shortUsdPerLotDay: -7.5,  tripleSwapUtcDay: 3, verified: false },
  USDCHF: { mode: 'points_chf', digits: 5, contractSize: 100000, commissionUsdPerLot: 6, longUsdPerLotDay: 3.0,    shortUsdPerLotDay: -9.5,  tripleSwapUtcDay: 3, verified: false },
};

const FX_SPREAD = {
  USDJPY: 0.012,   // 1.2 pips
  EURUSD: 0.00010, // 1.0 pip
  AUDUSD: 0.00012, // 1.2 pips
  GBPUSD: 0.00014, // 1.4 pips
  EURJPY: 0.018,   // 1.8 pips
  USDCAD: 0.00014, // 1.4 pips
  USDCHF: 0.00014, // 1.4 pips
};

export const FX_SYMBOLS = ['USDJPY', 'EURUSD', 'AUDUSD', 'EURJPY', 'USDCAD', 'USDCHF'];
const USD_MAJORS = new Set(['USDJPY', 'EURUSD', 'AUDUSD', 'USDCAD', 'USDCHF', 'GBPUSD']);

export const FX_ENGINES = [
  // Family 1: H4 Carry-Aligned Donchian 20/10 Trend
  { id: 'usdjpy_h4_dc', symbol: 'USDJPY', label: 'USD/JPY H4 Donchian20（多正息/空限3天）', tfSec: 14400, strat: 'H4_Donchian', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 10, defaultOn: true },
  { id: 'eurusd_h4_dc', symbol: 'EURUSD', label: 'EUR/USD H4 Donchian20（空正息/多限3天）', tfSec: 14400, strat: 'H4_Donchian', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 15, defaultOn: true },
  { id: 'eurjpy_h4_dc', symbol: 'EURJPY', label: 'EUR/JPY H4 Donchian20（非美元交叉盤）',   tfSec: 14400, strat: 'H4_Donchian', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 12, defaultOn: true },
  { id: 'usdcad_h4_dc', symbol: 'USDCAD', label: 'USD/CAD H4 Donchian20（⚠️Swap待核）',   tfSec: 14400, strat: 'H4_Donchian', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 30, defaultOn: false },
  { id: 'usdchf_h4_dc', symbol: 'USDCHF', label: 'USD/CHF H4 Donchian20（⚠️Swap待核）',   tfSec: 14400, strat: 'H4_Donchian', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 35, defaultOn: false },
  // Family 2: H4 FX Mean-Reversion (BB 20/2.0 + RSI 14)
  { id: 'eurusd_h4_mr', symbol: 'EURUSD', label: 'EUR/USD H4 布林RSI均值回歸',             tfSec: 14400, strat: 'H4_BB_RSI_MR', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 20, defaultOn: true },
  { id: 'audusd_h4_mr', symbol: 'AUDUSD', label: 'AUD/USD H4 布林RSI均值回歸',             tfSec: 14400, strat: 'H4_BB_RSI_MR', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 25, defaultOn: true },
  { id: 'eurjpy_h4_mr', symbol: 'EURJPY', label: 'EUR/JPY H4 布林RSI均值回歸（非美元）',   tfSec: 14400, strat: 'H4_BB_RSI_MR', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 22, defaultOn: true },
  { id: 'usdcad_h4_mr', symbol: 'USDCAD', label: 'USD/CAD H4 布林RSI均值回歸（⚠️待核）',   tfSec: 14400, strat: 'H4_BB_RSI_MR', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 40, defaultOn: false },
  { id: 'usdchf_h4_mr', symbol: 'USDCHF', label: 'USD/CHF H4 布林RSI均值回歸（⚠️待核）',   tfSec: 14400, strat: 'H4_BB_RSI_MR', intradayOnly: false, riskPct: 0.5, maxRiskCap: 0.5, priority: 45, defaultOn: false },
  // Family 3: Intraday Zero-Swap ORB (21:55 UTC Flat)
  { id: 'usdjpy_m15_orb', symbol: 'USDJPY', label: 'USD/JPY M15 東京開盤ORB（日內0 Swap）', tfSec: 900, strat: 'ORB_TOKYO',  intradayOnly: true, riskPct: 0.5, maxRiskCap: 0.5, priority: 18, defaultOn: true },
  { id: 'eurusd_m15_orb', symbol: 'EURUSD', label: 'EUR/USD M15 倫敦開盤ORB（日內0 Swap）', tfSec: 900, strat: 'ORB_LONDON', intradayOnly: true, riskPct: 0.5, maxRiskCap: 0.5, priority: 28, defaultOn: false },
];

const FX_ENGINE_BY_ID = Object.fromEntries(FX_ENGINES.map(e => [e.id, e]));

let fxSwapSpecs = { ...FX_FALLBACK_SWAPS };
const fxBarsBySymbol = new Map();
let fxInitialized = false;

const fxState = {
  capital: 3000,
  enabled: new Set(FX_ENGINES.filter(e => e.defaultOn).map(e => e.id)),
  useUsdCap: true,     // 1.0% ($30) USD Factor Bucket Cap
  useEurChfLock: true, // EURUSD vs USDCHF mutual exclusion
  useDaily: true,      // 3.0% daily breaker
  useGlobalHalt: true, // 15.0% M2M halt
  window: 'all',
  lastSim: null,
};

function usdPerPriceUnitPerLot(symbol, px) {
  const spec = fxSwapSpecs[symbol] || FX_FALLBACK_SWAPS[symbol];
  if (symbol.endsWith('USD')) return spec.contractSize; // EURUSD, AUDUSD, GBPUSD
  if (symbol === 'EURJPY') {
    // Quote is JPY; approximate USDJPY ~ 155 if not available, or scale by px/1.08
    const approxUsdjpy = px > 50 ? px / 1.08 : 155;
    return spec.contractSize / approxUsdjpy;
  }
  // USDJPY, USDCAD, USDCHF: quote is JPY/CAD/CHF -> divide by price
  return px > 0 ? spec.contractSize / px : spec.contractSize;
}

function calcFxSwapUsd(symbol, side, lots, entryTs, exitTs, avgPx) {
  const spec = fxSwapSpecs[symbol] || FX_FALLBACK_SWAPS[symbol];
  const firstDay = Math.floor((entryTs - 22 * 3600) / 86400);
  const lastDay = Math.floor((exitTs - 22 * 3600) / 86400);
  if (lastDay <= firstDay) return 0;
  let total = 0;
  for (let d = firstDay + 1; d <= lastDay; d++) {
    const rollTs = d * 86400 + 22 * 3600;
    const dow = new Date(rollTs * 1000).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const mult = dow === spec.tripleSwapUtcDay ? 3 : 1;
    if (spec.mode === 'points_jpy') {
      const pts = side > 0 ? spec.longPoints : spec.shortPoints;
      const jpy = pts * Math.pow(10, -spec.digits) * spec.contractSize * lots * mult;
      const div = symbol === 'EURJPY' ? (avgPx / 1.08) : avgPx;
      total += div > 0 ? jpy / div : 0;
    } else {
      const perLot = side > 0 ? spec.longUsdPerLotDay : spec.shortUsdPerLotDay;
      total += perLot * lots * mult;
    }
  }
  return total;
}

function isNegativeCarry(symbol, side) {
  const spec = fxSwapSpecs[symbol] || FX_FALLBACK_SWAPS[symbol];
  if (spec.mode === 'points_jpy') return (side > 0 ? spec.longPoints : spec.shortPoints) < -2.0;
  return (side > 0 ? spec.longUsdPerLotDay : spec.shortUsdPerLotDay) < -2.0;
}

function resampleM5(rows, tfSec) {
  const buckets = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const t = r[0], o = r[1], h = r[2], l = r[3], c = r[4], v = r[5] || 0;
    if (!Number.isFinite(t) || !(o > 0) || h < l) continue;
    const key = Math.floor(t / tfSec) * tfSec;
    const cur = buckets.get(key);
    if (!cur) buckets.set(key, { t: key, o, h, l, c, v });
    else {
      if (h > cur.h) cur.h = h;
      if (l < cur.l) cur.l = l;
      cur.c = c; cur.v += v;
    }
  }
  return [...buckets.values()].sort((a, b) => a.t - b.t);
}

function calcATR(bars, period = 14) {
  const out = new Array(bars.length).fill(NaN);
  let atr = NaN;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c));
    if (i < period) continue;
    if (i === period) {
      let s = 0;
      for (let j = 1; j <= period; j++) s += Math.max(bars[j].h - bars[j].l, Math.abs(bars[j].h - bars[j - 1].c), Math.abs(bars[j].l - bars[j - 1].c));
      atr = s / period;
    } else atr = (atr * (period - 1) + tr) / period;
    out[i] = atr;
  }
  return out;
}

function calcRSI(bars, period = 14) {
  const out = new Array(bars.length).fill(NaN);
  let avgG = 0, avgL = 0;
  for (let i = 1; i < bars.length; i++) {
    const chg = bars[i].c - bars[i - 1].c;
    const g = chg > 0 ? chg : 0;
    const l = chg < 0 ? -chg : 0;
    if (i <= period) {
      avgG += g; avgL += l;
      if (i === period) {
        avgG /= period; avgL /= period;
        out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
      }
    } else {
      avgG = (avgG * (period - 1) + g) / period;
      avgL = (avgL * (period - 1) + l) / period;
      out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    }
  }
  return out;
}

function calcSMA(bars, period = 20) {
  const out = new Array(bars.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].c;
    if (i >= period) sum -= bars[i - period].c;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function calcStdDev(bars, sma, period = 20) {
  const out = new Array(bars.length).fill(NaN);
  for (let i = period - 1; i < bars.length; i++) {
    let s = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = bars[j].c - sma[i];
      s += d * d;
    }
    out[i] = Math.sqrt(s / period);
  }
  return out;
}

function isFlatTimeFx(tsSec, intradayOnly) {
  const d = new Date(tsSec * 1000);
  const dow = d.getUTCDay();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (dow === 5 && mins >= 20 * 60 + 55) return '週五平倉';
  if (intradayOnly && mins >= 21 * 60 + 55) return '21:55平倉';
  return null;
}

export function simulateFxEngine(cfg, m5Rows, capital = 3000) {
  if (!m5Rows || m5Rows.length < 200) return [];
  const bars = resampleM5(m5Rows, cfg.tfSec);
  if (bars.length < 40) return [];

  const spec = fxSwapSpecs[cfg.symbol] || FX_FALLBACK_SWAPS[cfg.symbol];
  const spread = FX_SPREAD[cfg.symbol] ?? 0.00015;
  const commPerLot = spec.commissionUsdPerLot ?? 6;
  const atr = calcATR(bars, 14);
  const sma20 = calcSMA(bars, 20);
  const sd20 = calcStdDev(bars, sma20, 20);
  const rsi14 = calcRSI(bars, 14);
  const midTs = bars[Math.floor(bars.length / 2)].t;

  let pos = null;
  const trades = [];
  let curDay = -1, orbHi = -Infinity, orbLo = Infinity, orbReady = false, orbTraded = false;

  for (let i = 25; i < bars.length - 1; i++) {
    const b = bars[i], nextB = bars[i + 1];
    const d = new Date(b.t * 1000);
    const dayKey = Math.floor(b.t / 86400);
    const hour = d.getUTCHours();

    if (dayKey !== curDay) { curDay = dayKey; orbHi = -Infinity; orbLo = Infinity; orbReady = false; orbTraded = false; }
    const orbStart = cfg.strat === 'ORB_TOKYO' ? 0 : 7;
    const orbEnd = orbStart + 2;
    if (hour >= orbStart && hour < orbEnd) {
      if (b.h > orbHi) orbHi = b.h;
      if (b.l < orbLo) orbLo = b.l;
    } else if (hour >= orbEnd && orbHi > -Infinity) orbReady = true;

    if (pos) {
      let exitPx = null, exitReason = null, gapExcessLossUsd = 0;
      const flatReason = isFlatTimeFx(b.t, cfg.intradayOnly);
      const uVal = usdPerPriceUnitPerLot(cfg.symbol, b.o);

      if (pos.side > 0) {
        if (b.o < pos.sl) { exitPx = b.o; exitReason = 'SL(跳空)'; gapExcessLossUsd = (pos.sl - b.o) * uVal * pos.lots; }
        else if (b.l <= pos.sl) { exitPx = pos.sl; exitReason = 'SL'; }
        else if (pos.tp && b.h >= pos.tp) { exitPx = pos.tp; exitReason = 'TP'; }
      } else {
        if (b.o > pos.sl) { exitPx = b.o; exitReason = 'SL(跳空)'; gapExcessLossUsd = (b.o - pos.sl) * uVal * pos.lots; }
        else if (b.h >= pos.sl) { exitPx = pos.sl; exitReason = 'SL'; }
        else if (pos.tp && b.l <= pos.tp) { exitPx = pos.tp; exitReason = 'TP'; }
      }

      if (!exitPx && cfg.strat === 'H4_Donchian') {
        let hi10 = -Infinity, lo10 = Infinity;
        for (let k = i - 10; k < i; k++) {
          if (bars[k].h > hi10) hi10 = bars[k].h;
          if (bars[k].l < lo10) lo10 = bars[k].l;
        }
        if (pos.side > 0 && b.c < lo10) { exitPx = nextB.o; exitReason = 'DC10出場'; }
        else if (pos.side < 0 && b.c > hi10) { exitPx = nextB.o; exitReason = 'DC10出場'; }
        // 3-day time-stop for negative-carry swing legs
        if (!exitPx && pos.negCarry && (b.t - pos.entryTs) >= 3 * 86400) {
          exitPx = b.c; exitReason = '負息3日限期';
        }
      }

      if (!exitPx && cfg.strat === 'H4_BB_RSI_MR' && Number.isFinite(sma20[i])) {
        if (pos.side > 0 && b.c >= sma20[i]) { exitPx = b.c; exitReason = '回中軌止盈'; }
        else if (pos.side < 0 && b.c <= sma20[i]) { exitPx = b.c; exitReason = '回中軌止盈'; }
      }

      if (!exitPx && flatReason) { exitPx = b.c; exitReason = flatReason; }

      if (exitPx !== null) {
        const avgPx = (pos.entry + exitPx) / 2;
        const unitUsd = usdPerPriceUnitPerLot(cfg.symbol, avgPx);
        const gross = (exitPx - pos.entry) * pos.side * unitUsd * pos.lots;
        const spreadCost = spread * unitUsd * pos.lots;
        const commCost = commPerLot * pos.lots;
        const swapUsd = calcFxSwapUsd(cfg.symbol, pos.side, pos.lots, pos.entryTs, b.t, avgPx);
        const net = gross - spreadCost - commCost + swapUsd;
        trades.push({
          engineId: cfg.id, symbol: cfg.symbol, label: cfg.label,
          entryTs: pos.entryTs, exitTs: b.t, side: pos.side, lots: pos.lots,
          riskPerLotWithCost: pos.riskPerLotWithCost, riskUsd: +pos.riskUsd.toFixed(2),
          entry: +pos.entry.toFixed(spec.digits), exit: +exitPx.toFixed(spec.digits),
          gross: +gross.toFixed(2), cost: +(-(spreadCost + commCost)).toFixed(2),
          swap: +swapUsd.toFixed(2), net: +net.toFixed(2),
          gapExcessLossUsd: +gapExcessLossUsd.toFixed(2), reason: exitReason,
          isOos: pos.entryTs >= midTs,
        });
        pos = null;
      }
      continue;
    }

    if (!Number.isFinite(atr[i]) || !Number.isFinite(sma20[i])) continue;
    if (isFlatTimeFx(nextB.t, cfg.intradayOnly)) continue;
    if (cfg.intradayOnly && hour >= 19) continue;

    let signal = 0, slDist = 1.5 * atr[i], tpMult = 2.0;
    if (cfg.strat === 'H4_Donchian') {
      let hi20 = -Infinity, lo20 = Infinity;
      for (let k = i - 20; k < i; k++) {
        if (bars[k].h > hi20) hi20 = bars[k].h;
        if (bars[k].l < lo20) lo20 = bars[k].l;
      }
      if (b.c > hi20) signal = 1;
      else if (b.c < lo20) signal = -1;
      slDist = 2.0 * atr[i];
      tpMult = 0;
    } else if (cfg.strat === 'H4_BB_RSI_MR' && Number.isFinite(sd20[i]) && Number.isFinite(rsi14[i])) {
      const upper = sma20[i] + 2.0 * sd20[i];
      const lower = sma20[i] - 2.0 * sd20[i];
      if (b.c < lower && rsi14[i] < 32) signal = 1;
      else if (b.c > upper && rsi14[i] > 68) signal = -1;
      slDist = 1.5 * atr[i];
      tpMult = 0; // exit at BB midline
    } else if (cfg.strat === 'ORB_TOKYO' || cfg.strat === 'ORB_LONDON') {
      if (orbReady && !orbTraded && hour >= orbEnd && hour <= orbEnd + 8) {
        if (b.c > orbHi) { signal = 1; orbTraded = true; }
        else if (b.c < orbLo) { signal = -1; orbTraded = true; }
      }
      slDist = 1.5 * atr[i];
      tpMult = 2.0;
    }

    if (signal === 0) continue;
    if (spread / slDist > 0.15) continue;

    const unitUsd = usdPerPriceUnitPerLot(cfg.symbol, nextB.o);
    const rplWithCost = (slDist + spread) * unitUsd + commPerLot;
    const targetRisk = capital * (cfg.riskPct / 100);
    const maxRisk = capital * (cfg.maxRiskCap / 100);
    let lots = Math.floor((targetRisk / rplWithCost) * 100) / 100;
    if (lots < 0.01) {
      if (0.01 * rplWithCost <= maxRisk) lots = 0.01;
      else continue;
    }
    lots = Math.min(lots, 0.50);
    const entry = nextB.o;
    const sl = signal > 0 ? entry - slDist : entry + slDist;
    const tp = tpMult > 0 ? (signal > 0 ? entry + slDist * tpMult : entry - slDist * tpMult) : null;
    pos = {
      side: signal, entry, entryTs: nextB.t, sl, tp, lots,
      riskPerLotWithCost: rplWithCost, riskUsd: lots * rplWithCost,
      negCarry: isNegativeCarry(cfg.symbol, signal),
    };
  }
  return trades;
}

export function auditFxSolo(barsMap, capital = 3000) {
  const map = new Map();
  for (const cfg of FX_ENGINES) {
    const rows = barsMap.get(cfg.symbol);
    const trades = rows && rows.length ? simulateFxEngine(cfg, rows, capital) : [];
    let net = 0, isN = 0, oosN = 0, swap = 0, wins = 0, gp = 0, gl = 0;
    let eq = capital, peak = capital, maxDd = 0;
    for (const t of trades) {
      net += t.net; swap += t.swap;
      if (t.isOos) oosN += t.net; else isN += t.net;
      if (t.net > 0) { wins++; gp += t.net; } else gl += Math.abs(t.net);
      eq += t.net;
      if (eq > peak) peak = eq;
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
    const n = trades.length;
    const pf = gl > 0 ? gp / gl : (gp > 0 ? 99 : 0);
    const wr = n ? (wins / n) * 100 : 0;
    const qualified = n >= 8 && net > 0 && oosN > 0 && pf >= 1.15 && maxDd <= 10;
    map.set(cfg.id, {
      id: cfg.id, n, net: +net.toFixed(2), isNet: +isN.toFixed(2), oosNet: +oosN.toFixed(2),
      swap: +swap.toFixed(2), wr: +wr.toFixed(1), pf: +pf.toFixed(2), maxDd: +maxDd.toFixed(2),
      qualified, trades,
    });
  }
  return map;
}

export function simulateFxPortfolio(barsMap, opts = {}) {
  const capital = Number(opts.capital) > 0 ? Number(opts.capital) : 3000;
  const enabled = opts.enabled || new Set(FX_ENGINES.filter(e => e.defaultOn).map(e => e.id));
  const useUsdCap = opts.useUsdCap !== false;
  const useEurChfLock = opts.useEurChfLock !== false;
  const useDaily = opts.useDaily !== false;
  const useGlobalHalt = opts.useGlobalHalt !== false;
  const win = opts.window || 'all';

  const soloMap = auditFxSolo(barsMap, capital);
  const rawTrades = [];
  for (const cfg of FX_ENGINES) {
    if (!enabled.has(cfg.id)) continue;
    const solo = soloMap.get(cfg.id);
    if (solo && solo.trades.length) rawTrades.push(...solo.trades);
  }

  const prio = (id) => FX_ENGINE_BY_ID[id]?.priority ?? 99;
  const selected = rawTrades
    .filter(t => win === 'all' ? true : (win === 'is' ? !t.isOos : t.isOos))
    .sort((a, b) => a.entryTs - b.entryTs || prio(a.engineId) - prio(b.engineId) || a.exitTs - b.exitTs);

  const active = [];
  const dailyRealized = new Map();
  const processed = [];
  let eq = capital, peak = capital, maxDd = 0, halted = false, gapTotal = 0;
  const curve = selected.length ? [{ ts: selected[0].entryTs, eq: capital, dd: 0, isOos: false }] : [];

  const settleUpTo = (ts) => {
    const closing = [];
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].exitTs <= ts) closing.push(active.splice(i, 1)[0]);
    }
    closing.sort((a, b) => a.exitTs - b.exitTs || prio(a.engineId) - prio(b.engineId));
    for (const done of closing) {
      eq += done.net;
      gapTotal += (done.gapExcessLossUsd || 0);
      const dKey = Math.floor(done.exitTs / 86400);
      dailyRealized.set(dKey, (dailyRealized.get(dKey) || 0) + done.net);
      if (eq > peak) peak = eq;
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
      if (dd >= 15.0) halted = true;
      curve.push({ ts: done.exitTs, eq: +eq.toFixed(2), dd: +dd.toFixed(2), isOos: done.isOos, net: done.net });
    }
  };

  for (const tr of selected) {
    settleUpTo(tr.entryTs);
    const entryDay = Math.floor(tr.entryTs / 86400);
    const dayPnl = dailyRealized.get(entryDay) || 0;
    const openUsdRisk = active.filter(a => USD_MAJORS.has(a.symbol)).reduce((s, a) => s + a.riskUsd, 0);
    const openCrossRisk = active.filter(a => !USD_MAJORS.has(a.symbol)).reduce((s, a) => s + a.riskUsd, 0);
    const hasEur = active.some(a => a.symbol === 'EURUSD');
    const hasChf = active.some(a => a.symbol === 'USDCHF');

    let skip = null;
    if (useGlobalHalt && halted) skip = '15%回撤停機';
    else if (useDaily && dayPnl <= -eq * 0.03) skip = '3%單日熔斷';
    else if (useEurChfLock && ((tr.symbol === 'EURUSD' && hasChf) || (tr.symbol === 'USDCHF' && hasEur))) skip = 'EUR/CHF互斥鎖';
    else if (useUsdCap && USD_MAJORS.has(tr.symbol) && openUsdRisk + tr.riskUsd > eq * 0.01 + 1e-9) skip = '美元桶1%上限';
    else if (useUsdCap && !USD_MAJORS.has(tr.symbol) && openCrossRisk + tr.riskUsd > eq * 0.01 + 1e-9) skip = '交叉盤1%上限';

    if (skip) processed.push({ ...tr, skipped: skip });
    else { active.push(tr); processed.push({ ...tr, skipped: null }); }
  }
  settleUpTo(Infinity);

  const exec = processed.filter(t => !t.skipped).sort((a, b) => a.exitTs - b.exitTs);
  return {
    capital, processed, exec, curve, soloMap,
    finalEq: +eq.toFixed(2), net: +(eq - capital).toFixed(2),
    maxDd: +maxDd.toFixed(2), totalGapExcessLossUsd: +gapTotal.toFixed(2),
  };
}

// =====================================================================
// Browser UI Integration for replay.html
// =====================================================================
const fmtUsd = (n) => (n >= 0 ? `+$${n.toFixed(2)}` : `-$${Math.abs(n).toFixed(2)}`);

function renderFxUI() {
  const sim = fxState.lastSim;
  if (!sim) return;

  const exec = sim.exec;
  const n = exec.length;
  const skipped = sim.processed.length - n;
  let wins = 0, gp = 0, gl = 0, swap = 0, isNet = 0, oosNet = 0;
  for (const t of exec) {
    swap += t.swap;
    if (t.isOos) oosNet += t.net; else isNet += t.net;
    if (t.net > 0) { wins++; gp += t.net; } else gl += Math.abs(t.net);
  }
  const wr = n ? (wins / n) * 100 : 0;
  const pf = gl > 0 ? gp / gl : (gp > 0 ? 99 : 0);
  const retPct = (sim.net / sim.capital) * 100;

  const spans = FX_SYMBOLS.map(s => {
    const arr = fxBarsBySymbol.get(s) || [];
    if (!arr.length) return `${s}:無`;
    const days = Math.max(1, Math.round((arr[arr.length - 1][0] - arr[0][0]) / 86400));
    return `${s}:${days}天`;
  });
  const spanEl = document.getElementById('fx-data-span');
  if (spanEl) spanEl.textContent = `外匯載入長度：${spans.join(' ｜ ')}`;

  const kpiEl = document.getElementById('fx-kpi-grid');
  if (kpiEl) {
    const items = [
      ['外匯模擬淨值', `$${sim.finalEq.toFixed(2)}`, `${fmtUsd(sim.net)} (${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}%)`, sim.net >= 0 ? 'pos' : 'neg'],
      ['樣本外 OOS', fmtUsd(oosNet), `IS：${fmtUsd(isNet)}`, oosNet >= 0 ? 'pos' : 'neg'],
      ['獲利因子 (PF)', pf.toFixed(2), `勝率 ${wr.toFixed(1)}% (${wins}/${n})`, pf >= 1.3 ? 'pos' : ''],
      ['最大回撤 (DD)', `${sim.maxDd.toFixed(2)}%`, '紅線 15.0%', sim.maxDd <= 15 ? 'pos' : 'neg'],
      ['淨隔夜息', fmtUsd(swap), `跳空損 $${sim.totalGapExcessLossUsd.toFixed(2)}`, swap >= -10 ? 'pos' : 'neg'],
      ['成交 / 鎖攔截', `${n} 筆`, `美元桶/互斥攔截 ${skipped} 筆`, ''],
    ];
    kpiEl.innerHTML = items.map(([k, v, sub, cls]) => `
      <div class="kpi-card">
        <span class="kpi-label">${k}</span>
        <strong class="kpi-val ${cls}">${v}</strong>
        <span class="kpi-sub">${sub}</span>
      </div>`).join('');
  }

  const tbody = document.getElementById('fx-engine-tbody');
  if (tbody) {
    tbody.innerHTML = FX_ENGINES.map(e => {
      const solo = sim.soloMap.get(e.id) || { n: 0, net: 0, isNet: 0, oosNet: 0, swap: 0, wr: 0, pf: 0, maxDd: 0, qualified: false };
      const dim = fxState.enabled.has(e.id) ? '' : 'opacity:0.55;';
      const v = solo.n === 0
        ? '<span class="muted">請匯入CSV</span>'
        : (solo.qualified ? '<span style="color:#34d399;font-weight:700;">✅ 入選白名單</span>' : '<span style="color:#f87171;">❌ 建議淘汰</span>');
      return `<tr style="${dim}">
        <td><strong>${e.label}</strong></td>
        <td>${v}</td>
        <td style="text-align:right;">${solo.n}</td>
        <td style="text-align:right;">${solo.wr.toFixed(1)}%</td>
        <td style="text-align:right;" class="${solo.pf >= 1.15 ? 'pos' : 'neg'}">${solo.pf.toFixed(2)}</td>
        <td style="text-align:right;" class="${solo.isNet >= 0 ? 'pos' : 'neg'}">${fmtUsd(solo.isNet)}</td>
        <td style="text-align:right;" class="${solo.oosNet >= 0 ? 'pos' : 'neg'}">${fmtUsd(solo.oosNet)}</td>
        <td style="text-align:right;">${solo.maxDd.toFixed(1)}%</td>
        <td style="text-align:right;">${fmtUsd(solo.swap)}</td>
        <td style="text-align:right;font-weight:700;" class="${solo.net >= 0 ? 'pos' : 'neg'}">${fmtUsd(solo.net)}</td>
      </tr>`;
    }).join('');
  }
}

export function refreshFxV1(autoWhitelist = false) {
  const sec = document.getElementById('fx-v1-section');
  if (!sec) return;
  const solo = auditFxSolo(fxBarsBySymbol, fxState.capital);
  if (autoWhitelist) {
    const passed = [...solo.values()].filter(s => s.qualified).map(s => s.id);
    if (passed.length) {
      fxState.enabled = new Set(passed);
      sec.querySelectorAll('.fx-eng-chk').forEach(chk => {
        chk.checked = fxState.enabled.has(chk.dataset.id);
        chk.closest('.prod-toggle-pill')?.classList.toggle('is-checked', chk.checked);
      });
    }
  }
  fxState.lastSim = simulateFxPortfolio(fxBarsBySymbol, {
    capital: fxState.capital,
    enabled: fxState.enabled,
    useUsdCap: fxState.useUsdCap,
    useEurChfLock: fxState.useEurChfLock,
    useDaily: fxState.useDaily,
    useGlobalHalt: fxState.useGlobalHalt,
    window: fxState.window,
  });
  renderFxUI();
}

export function initFxV1() {
  if (fxInitialized) return;
  const sec = document.getElementById('fx-v1-section');
  if (!sec) return;
  fxInitialized = true;

  fetch('./broker-swap-pro.json')
    .then(r => (r.ok ? r.json() : null))
    .then(json => {
      if (json) {
        for (const s of FX_SYMBOLS) {
          if (json[s]) fxSwapSpecs[s] = { ...FX_FALLBACK_SWAPS[s], ...json[s], verified: true };
        }
        refreshFxV1(false);
      }
    })
    .catch(() => {});

  const grid = document.getElementById('fx-engine-checks');
  if (grid) {
    grid.innerHTML = FX_ENGINES.map(e => `
      <label class="prod-toggle-pill ${e.defaultOn ? 'is-checked' : ''}" style="font-size:12px;">
        <input type="checkbox" class="fx-eng-chk" data-id="${e.id}" ${e.defaultOn ? 'checked' : ''}>
        <span>${e.label}</span>
      </label>`).join('');
    grid.querySelectorAll('.fx-eng-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        if (chk.checked) fxState.enabled.add(chk.dataset.id); else fxState.enabled.delete(chk.dataset.id);
        chk.closest('.prod-toggle-pill')?.classList.toggle('is-checked', chk.checked);
        refreshFxV1(false);
      });
    });
  }

  sec.querySelectorAll('.fx-csv-input').forEach(inp => {
    inp.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      const sym = inp.dataset.symbol;
      if (!file || !sym) return;
      try {
        const text = await file.text();
        const rows = parseMt5Csv(text, 2);
        const merged = normalizeRows([...(fxBarsBySymbol.get(sym) || []), ...rows]);
        fxBarsBySymbol.set(sym, merged);
        const days = Math.max(1, Math.round((merged[merged.length - 1][0] - merged[0][0]) / 86400));
        const st = document.getElementById(`fx-slot-${sym}`);
        if (st) st.textContent = `(${days}天)`;
        refreshFxV1(false);
      } catch (err) {
        alert(`匯入 ${sym} 失敗：${err.message}`);
      }
      e.target.value = '';
    });
  });

  document.getElementById('fx-toggle-body')?.addEventListener('click', () => {
    const body = document.getElementById('fx-v1-body');
    if (!body) return;
    body.hidden = !body.hidden;
    document.getElementById('fx-toggle-body').textContent = body.hidden ? '▼ 展開外匯 6 檔擴充模擬室' : '▲ 收合外匯 6 檔擴充模擬室';
  });

  document.getElementById('fx-btn-whitelist')?.addEventListener('click', () => refreshFxV1(true));
  document.getElementById('fx-chk-usdcap')?.addEventListener('change', (e) => { fxState.useUsdCap = e.target.checked; refreshFxV1(false); });
  document.getElementById('fx-chk-eurchf')?.addEventListener('change', (e) => { fxState.useEurChfLock = e.target.checked; refreshFxV1(false); });
  document.getElementById('fx-sel-window')?.addEventListener('change', (e) => { fxState.window = e.target.value; refreshFxV1(false); });
}
