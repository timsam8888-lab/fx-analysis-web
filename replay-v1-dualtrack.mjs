import { latestCompletedPrices, replayHistoryLabel, replayStrategyBars } from './replay-csv-history.mjs?v=1';

// Clean-Slate v1.3 Dual-Track Automated Strategy Simulator for replay.html
// Implements ECC Frozen Spec v1 (CP-02) + LLM Council #2 Governance (CP-05) + Codex Audit Spec (CP-08):
// - Shared chronological Mark-to-Market (M2M) equity path between chart and 15% halt breaker
// - Exact exitTs chronological settlement (fixes reverse-entryTs splice order bug)
// - M2M unrealized valuation using latest known M5 close <= t; intrabar stress DD tracked separately
// - 15.0% M2M DD halt locks new entries until end of run (no unlock on rebound); open trades exit normally
// - Gap-past-SL fills at gapped bar open and records gapExcessLossUsd separately
// - Brent shared 1.0% risk bucket (with spread+comm included in SL risk) inside 2.0% portfolio cap;
//   simultaneous entries prioritize Donchian20 > EMA, dynamically shrinking EMA to >= 0.01 lot or skipping
// - Formal Unseal Gate (Q7: >=180d, >=35 H4 baseline, >=60 USD/JPY) & USD/JPY Inclusion Gate (Q8)

const FALLBACK_SWAPS = {
  XAUUSD: { mode: 'points', digits: 2, contractSize: 100, commissionUsdPerLot: 6, longUsdPerLotDay: -52.973, shortUsdPerLotDay: 28.89, tripleSwapUtcDay: 3 },
  XAGUSD: { mode: 'points', digits: 3, contractSize: 5000, commissionUsdPerLot: 6, longUsdPerLotDay: -52.635, shortUsdPerLotDay: -11.45, tripleSwapUtcDay: 3 },
  BRUSD:  { mode: 'points', digits: 3, contractSize: 1000, commissionUsdPerLot: 6, longUsdPerLotDay: 49.848, shortUsdPerLotDay: -136.563, tripleSwapUtcDay: 3 },
  XTIUSD: { mode: 'points', digits: 3, contractSize: 1000, commissionUsdPerLot: 6, longUsdPerLotDay: 19.752, shortUsdPerLotDay: -59.535, tripleSwapUtcDay: 3 },
  XNGUSD: { mode: 'points', digits: 4, contractSize: 10000, commissionUsdPerLot: 6, longUsdPerLotDay: 31.411, shortUsdPerLotDay: -243.114, tripleSwapUtcDay: 3 },
  BTCUSD: { mode: 'pct_current', digits: 2, contractSize: 1, commissionAssumptionUsdPerLot: 6, longAnnualPct: -15.5, shortAnnualPct: 2.0, tripleSwapUtcDay: 5 },
};

export const TYPICAL_SPREAD = {
  XAUUSD: 0.25,
  XAGUSD: 0.025,
  BRUSD: 0.04,
  XTIUSD: 0.04,
  XNGUSD: 0.008,
  BTCUSD: 25.0,
};

export const V1_ENGINES = [
  // Core Intraday (Zero Swap, 21:55 UTC flat)
  { id: 'xau_m15_orb',  symbol: 'XAUUSD', label: 'XAU/USD M15 歐美盤ORB突破（日內）', tfSec: 900,   strat: 'ORB',          intradayOnly: true,  riskPct: 0.5, maxRiskCap: 0.5, priority: 50, defaultOn: false, tier: 'v1' },
  { id: 'xau_m15_ema',  symbol: 'XAUUSD', label: 'XAU/USD M15 EMA回踩（日內）',       tfSec: 900,   strat: 'EMA_Pullback', intradayOnly: true,  riskPct: 0.5, maxRiskCap: 0.5, priority: 60, defaultOn: false, tier: 'v1' },
  { id: 'btc_h1_ema',   symbol: 'BTCUSD', label: 'BTC/USD H1 EMA回踩（日內）',        tfSec: 3600,  strat: 'EMA_Pullback', intradayOnly: true,  riskPct: 0.5, maxRiskCap: 0.5, priority: 55, defaultOn: false, tier: 'v1' },
  { id: 'btc_m15_orb',  symbol: 'BTCUSD', label: 'BTC/USD M15 ORB突破（日內）',       tfSec: 900,   strat: 'ORB',          intradayOnly: true,  riskPct: 0.5, maxRiskCap: 0.5, priority: 65, defaultOn: false, tier: 'v1' },
  { id: 'xbr_m15_orb',  symbol: 'BRUSD',  label: 'XBR/USD M15 ORB突破（日內）',       tfSec: 900,   strat: 'ORB',          intradayOnly: true,  riskPct: 0.5, maxRiskCap: 0.5, priority: 40, defaultOn: false, tier: 'v1' },
  // Core Swing (Carry-Filtered, Fri 20:55 flat for commodities)
  { id: 'xbr_h4_dc',    symbol: 'BRUSD',  label: 'XBR/USD H4 Donchian20正息多（波段）', tfSec: 14400, strat: 'H4_Donchian', intradayOnly: false, riskPct: 0.5, maxRiskCap: 1.0, priority: 10, defaultOn: true,  tier: 'v1' },
  { id: 'btc_h4_dc',    symbol: 'BTCUSD', label: 'BTC/USD H4 Donchian20突破（波段）', tfSec: 14400, strat: 'H4_Donchian',  intradayOnly: false, riskPct: 0.5, maxRiskCap: 1.0, priority: 15, defaultOn: true,  tier: 'v1' },
  { id: 'xbr_h4_long',  symbol: 'BRUSD',  label: 'XBR/USD H4 正息多頭波段（波段）',   tfSec: 14400, strat: 'H4_EmaTrail',  intradayOnly: false, riskPct: 0.5, maxRiskCap: 1.0, priority: 20, defaultOn: true,  tier: 'v1' },
  { id: 'btc_h4_trail', symbol: 'BTCUSD', label: 'BTC/USD H4 趨勢回踩追蹤（波段）',   tfSec: 14400, strat: 'H4_EmaTrail',  intradayOnly: false, riskPct: 0.5, maxRiskCap: 1.0, priority: 70, defaultOn: false, tier: 'v1' },
  // v2 Reference
  { id: 'xti_h4_long',  symbol: 'XTIUSD', label: 'XTI/USD H4 正息多頭波段（v2 參考）', tfSec: 14400, strat: 'H4_EmaTrail',  intradayOnly: false, riskPct: 0.5, maxRiskCap: 1.0, priority: 80, defaultOn: false, tier: 'v2' },
];

const ENGINE_BY_ID = Object.fromEntries(V1_ENGINES.map(e => [e.id, e]));

let swapSpecs = { ...FALLBACK_SWAPS };
let getBarsFn = () => new Map();
let getHigherBars = () => new Map();
let initialized = false;

const v1State = {
  capital: 3000,
  enabled: new Set(V1_ENGINES.filter(e => e.defaultOn).map(e => e.id)),
  useCap: true,
  useDaily: true,
  useGov30: true,
  useGlobalHalt: true,
  window: 'all',
  filterEngine: 'all',
  filterStatus: 'executed',
  lastSim: null,
  soloStats: new Map(),
};

// =====================================================================
// Q7 & Q8 Formal Governance Evaluators (Codex CP-08 Spec)
// =====================================================================
export function evaluateFormalUnseal({
  elapsedCalendarDays = 0,
  baselineClosedTrades = 0,
  usdjpyClosedTrades = 0,
  minDays = 180,
  minBaselineTrades = 35,
  minUsdjpyTrades = 60,
  reviewCadenceDays = 30,
} = {}) {
  const missing = [];
  if (elapsedCalendarDays < minDays) missing.push(`日曆天數不足(${elapsedCalendarDays}/${minDays})`);
  if (baselineClosedTrades < minBaselineTrades) missing.push(`H4基準筆數不足(${baselineClosedTrades}/${minBaselineTrades})`);
  if (usdjpyClosedTrades < minUsdjpyTrades) missing.push(`USD/JPY筆數不足(${usdjpyClosedTrades}/${minUsdjpyTrades})`);
  const unsealed = missing.length === 0;
  return {
    unsealed,
    metricsSealed: !unsealed,
    nextReviewOffsetDays: unsealed ? 0 : reviewCadenceDays,
    missing,
  };
}

export function evaluateUsdJpyInclusion({
  baseMaxDdPct,
  candMaxDdPct,
  baseStressNetUsd,
  candStressNetUsd,
  minRelReduction = 0.15,
  minAbsReductionPp = 1.0,
}) {
  const EPS = 1e-9;
  const maxAllowedRel = baseMaxDdPct * (1 - minRelReduction);
  const maxAllowedAbs = baseMaxDdPct - minAbsReductionPp;
  const requiredMaxDdPct = Math.min(maxAllowedRel, maxAllowedAbs);
  const relPass = baseMaxDdPct > 0 && ((baseMaxDdPct - candMaxDdPct) / baseMaxDdPct) + EPS >= minRelReduction;
  const absPass = (baseMaxDdPct - candMaxDdPct) + EPS >= minAbsReductionPp;
  const netPass = candStressNetUsd + EPS >= baseStressNetUsd;
  return {
    accepted: relPass && absPass && netPass,
    relPass,
    absPass,
    netPass,
    requiredMaxDdPct: +requiredMaxDdPct.toFixed(4),
  };
}

// =====================================================================
// Core Indicators & Cost Helpers
// =====================================================================
function calcEMA(bars, period) {
  const out = new Array(bars.length).fill(NaN);
  const k = 2 / (period + 1);
  let ema = NaN;
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) continue;
    if (i === period - 1) {
      let s = 0;
      for (let j = 0; j < period; j++) s += bars[j].c;
      ema = s / period;
    } else ema = bars[i].c * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcATR(bars, period = 14) {
  const out = new Array(bars.length).fill(NaN);
  let atr = NaN;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - bars[i - 1].c),
      Math.abs(bars[i].l - bars[i - 1].c)
    );
    if (i < period) continue;
    if (i === period) {
      let s = 0;
      for (let j = 1; j <= period; j++) {
        s += Math.max(
          bars[j].h - bars[j].l,
          Math.abs(bars[j].h - bars[j - 1].c),
          Math.abs(bars[j].l - bars[j - 1].c)
        );
      }
      atr = s / period;
    } else atr = (atr * (period - 1) + tr) / period;
    out[i] = atr;
  }
  return out;
}

function calcSwapUsd(symbol, side, lots, entryTs, exitTs, avgPx) {
  const spec = swapSpecs[symbol] || FALLBACK_SWAPS[symbol];
  if (!spec) return 0;
  const firstDay = Math.floor((entryTs - 22 * 3600) / 86400);
  const lastDay = Math.floor((exitTs - 22 * 3600) / 86400);
  if (lastDay <= firstDay) return 0;
  let total = 0;
  for (let d = firstDay + 1; d <= lastDay; d++) {
    const rollTs = d * 86400 + 22 * 3600;
    const dow = new Date(rollTs * 1000).getUTCDay();
    if (symbol !== 'BTCUSD' && (dow === 0 || dow === 6)) continue;
    let mult = dow === spec.tripleSwapUtcDay ? 3 : 1;
    if (symbol === 'BTCUSD' && (dow === 0 || dow === 6)) mult = 0;
    if (spec.mode === 'pct_current') {
      const pct = side > 0 ? spec.longAnnualPct : spec.shortAnnualPct;
      total += avgPx * spec.contractSize * lots * (pct / 100) / 360 * mult;
    } else {
      const perLot = side > 0 ? spec.longUsdPerLotDay : spec.shortUsdPerLotDay;
      total += perLot * lots * mult;
    }
  }
  return total;
}

function isFlatTime(symbol, tsSec, intradayOnly) {
  const d = new Date(tsSec * 1000);
  const dow = d.getUTCDay();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (symbol !== 'BTCUSD' && dow === 5 && mins >= 20 * 60 + 55) return '週五平倉';
  if (intradayOnly && mins >= 21 * 60 + 55) return '21:55平倉';
  return null;
}

function canHoldOvernight(symbol, side) {
  if (symbol === 'XAUUSD' && side > 0) return false;
  if (symbol === 'XAGUSD' && side > 0) return false;
  if (symbol === 'BRUSD' && side < 0) return false;
  if (symbol === 'XTIUSD' && side < 0) return false;
  if (symbol === 'XNGUSD' && side < 0) return false;
  return true;
}

export function getRiskPerLotWithCost(symbol, slDist) {
  const spec = swapSpecs[symbol] || FALLBACK_SWAPS[symbol];
  const spread = TYPICAL_SPREAD[symbol] ?? 0.04;
  const commPerLot = spec.commissionUsdPerLot ?? spec.commissionAssumptionUsdPerLot ?? 6;
  return (slDist + spread) * spec.contractSize + commPerLot;
}

// Binary search latest M5 bar with t <= targetTs
function findLatestBarAtOrBefore(rows, targetTs) {
  if (!rows || !rows.length) return null;
  let lo = 0, hi = rows.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid][0] <= targetTs) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? rows[ans] : null;
}

function scaleTradeByLots(tr, newLots) {
  if (Math.abs(newLots - tr.lots) < 1e-9) return tr;
  const ratio = tr.lots > 0 ? newLots / tr.lots : 0;
  return {
    ...tr,
    lots: +newLots.toFixed(2),
    riskUsd: +(tr.riskUsd * ratio).toFixed(2),
    gross: +(tr.gross * ratio).toFixed(2),
    cost: +(tr.cost * ratio).toFixed(2),
    swap: +(tr.swap * ratio).toFixed(2),
    net: +(tr.net * ratio).toFixed(2),
    gapExcessLossUsd: +((tr.gapExcessLossUsd || 0) * ratio).toFixed(2),
  };
}

// =====================================================================
// Single Engine Signal & Trade Generator (includes Gap-Past-SL tracking)
// =====================================================================
export function simulateV1Engine(cfg, m5Rows, capital = 3000, imports, diagnostics) {
  const bars = replayStrategyBars(m5Rows, cfg.tfSec, imports);
  if (bars.length < 60) return [];

  const spec = swapSpecs[cfg.symbol] || FALLBACK_SWAPS[cfg.symbol];
  const spread = TYPICAL_SPREAD[cfg.symbol] ?? 0.04;
  const commPerLot = spec.commissionUsdPerLot ?? spec.commissionAssumptionUsdPerLot ?? 6;
  const atr = calcATR(bars, 14);
  const ema20 = calcEMA(bars, 20);
  const ema50 = calcEMA(bars, 50);
  const midTs = bars[Math.floor(bars.length / 2)].t;
  const usesHigherBars = [...(imports?.keys() || [])].some(seconds => seconds <= cfg.tfSec);

  let pos = null;
  const trades = [];
  let curDay = -1, orbHigh = -Infinity, orbLow = Infinity, orbReady = false, orbTraded = false;

  for (let i = 52; i < bars.length - 1; i++) {
    const b = bars[i], nextB = bars[i + 1];
    const nextEntryTs = usesHigherBars ? nextB.openAt : nextB.t;
    const d = new Date(b.t * 1000);
    const dayKey = Math.floor(b.t / 86400);
    const hour = d.getUTCHours();

    if (dayKey !== curDay) {
      curDay = dayKey;
      orbHigh = -Infinity; orbLow = Infinity; orbReady = false; orbTraded = false;
    }
    const orbStart = cfg.symbol === 'BTCUSD' ? 0 : 7;
    const orbEnd = orbStart + 2;
    if (hour >= orbStart && hour < orbEnd) {
      if (b.h > orbHigh) orbHigh = b.h;
      if (b.l < orbLow) orbLow = b.l;
    } else if (hour >= orbEnd && orbHigh > -Infinity) orbReady = true;

    if (pos) {
      let exitPx = null, exitReason = null, gapExcessLossUsd = 0;
      const flatReason = isFlatTime(cfg.symbol, b.t, cfg.intradayOnly);
      if (pos.side > 0) {
        if (b.o < pos.sl) {
          exitPx = b.o;
          exitReason = 'SL(跳空)';
          gapExcessLossUsd = (pos.sl - b.o) * spec.contractSize * pos.lots;
        } else if (b.l <= pos.sl) {
          exitPx = pos.sl; exitReason = 'SL';
        } else if (pos.tp && b.o > pos.tp) {
          exitPx = b.o; exitReason = 'TP(跳空)';
        } else if (pos.tp && b.h >= pos.tp) {
          exitPx = pos.tp; exitReason = 'TP';
        }
      } else {
        if (b.o > pos.sl) {
          exitPx = b.o;
          exitReason = 'SL(跳空)';
          gapExcessLossUsd = (b.o - pos.sl) * spec.contractSize * pos.lots;
        } else if (b.h >= pos.sl) {
          exitPx = pos.sl; exitReason = 'SL';
        } else if (pos.tp && b.o < pos.tp) {
          exitPx = b.o; exitReason = 'TP(跳空)';
        } else if (pos.tp && b.l <= pos.tp) {
          exitPx = pos.tp; exitReason = 'TP';
        }
      }

      if (!exitPx && cfg.strat === 'H4_Donchian') {
        let hi10 = -Infinity, lo10 = Infinity;
        for (let k = i - 10; k < i; k++) {
          if (bars[k].h > hi10) hi10 = bars[k].h;
          if (bars[k].l < lo10) lo10 = bars[k].l;
        }
        if (pos.side > 0 && b.c < lo10) { exitPx = nextB.o; exitReason = 'DC10出場'; }
        else if (pos.side < 0 && b.c > hi10) { exitPx = nextB.o; exitReason = 'DC10出場'; }
      }
      if (!exitPx && cfg.strat === 'H4_EmaTrail' && Number.isFinite(atr[i])) {
        const moveR = pos.side > 0 ? (b.h - pos.entry) / pos.initRisk : (pos.entry - b.l) / pos.initRisk;
        if (moveR >= 1.0) {
          const newSl = pos.side > 0 ? b.c - 1.5 * atr[i] : b.c + 1.5 * atr[i];
          if (pos.side > 0 && newSl > pos.sl) pos.sl = newSl;
          if (pos.side < 0 && newSl < pos.sl) pos.sl = newSl;
        }
      }
      if (!exitPx && flatReason) { exitPx = b.c; exitReason = flatReason; }
      if (exitPx !== null) {
        // Exit information from a higher-period candle becomes available at its close.
        let exitTs = b.t;
        if (usesHigherBars) {
          if (exitReason === 'DC10出場') exitTs = nextEntryTs;
          else if (exitReason.includes('跳空')) exitTs = b.openAt;
          else exitTs += cfg.tfSec;
        }
        const gross = (exitPx - pos.entry) * pos.side * spec.contractSize * pos.lots;
        const spreadCost = spread * spec.contractSize * pos.lots;
        const commCost = commPerLot * pos.lots;
        const swapUsd = calcSwapUsd(cfg.symbol, pos.side, pos.lots, pos.entryTs, exitTs, (pos.entry + exitPx) / 2);
        const net = gross - spreadCost - commCost + swapUsd;
        trades.push({
          engineId: cfg.id,
          symbol: cfg.symbol,
          label: cfg.label,
          entryTs: pos.entryTs,
          exitTs,
          side: pos.side,
          lots: pos.lots,
          slDist: pos.initRisk,
          riskPerLotWithCost: pos.riskPerLotWithCost,
          riskUsd: +pos.riskUsd.toFixed(2),
          entry: +pos.entry.toFixed(spec.digits),
          exit: +exitPx.toFixed(spec.digits),
          gross: +gross.toFixed(2),
          cost: +(-(spreadCost + commCost)).toFixed(2),
          swap: +swapUsd.toFixed(2),
          net: +net.toFixed(2),
          gapExcessLossUsd: +gapExcessLossUsd.toFixed(2),
          reason: exitReason,
          isOos: pos.entryTs >= midTs,
        });
        pos = null;
      }
      continue;
    }

    if (!Number.isFinite(atr[i]) || !Number.isFinite(ema50[i])) continue;
    if (isFlatTime(cfg.symbol, nextEntryTs, cfg.intradayOnly)) continue;
    if (cfg.intradayOnly && hour >= 19) continue;

    let signal = 0, slDist = 1.5 * atr[i], tpMult = 2.0;
    if (cfg.strat === 'ORB') {
      if (orbReady && !orbTraded && hour >= orbEnd && hour <= orbEnd + 8) {
        if (b.c > orbHigh && b.c > ema50[i]) { signal = 1; orbTraded = true; }
        else if (b.c < orbLow && b.c < ema50[i]) { signal = -1; orbTraded = true; }
      }
    } else if (cfg.strat === 'EMA_Pullback') {
      if (ema20[i] > ema50[i] && b.l <= ema20[i] && b.c > ema20[i] && b.c > b.o) signal = 1;
      else if (ema20[i] < ema50[i] && b.h >= ema20[i] && b.c < ema20[i] && b.c < b.o) signal = -1;
    } else if (cfg.strat === 'H4_EmaTrail') {
      if (ema20[i] > ema50[i] && b.l <= ema20[i] && b.c > ema20[i] && b.c > b.o) signal = 1;
      else if (ema20[i] < ema50[i] && b.h >= ema20[i] && b.c < ema20[i] && b.c < b.o) signal = -1;
      tpMult = 3.0;
    } else if (cfg.strat === 'H4_Donchian') {
      let hi20 = -Infinity, lo20 = Infinity;
      for (let k = i - 20; k < i; k++) {
        if (bars[k].h > hi20) hi20 = bars[k].h;
        if (bars[k].l < lo20) lo20 = bars[k].l;
      }
      if (b.c > hi20) signal = 1;
      else if (b.c < lo20) signal = -1;
      slDist = 2.0 * atr[i];
      tpMult = 0;
    }

    if (signal === 0) continue;
    if (!cfg.intradayOnly && !canHoldOvernight(cfg.symbol, signal)) continue;
    if (spread / slDist > 0.15) continue;

    // Risk per lot INCLUDES spread + commission (Q5 spec)
    const riskPerLotWithCost = getRiskPerLotWithCost(cfg.symbol, slDist);
    const targetRisk = capital * (cfg.riskPct / 100);
    const maxRisk = capital * (cfg.maxRiskCap / 100);
    let lots = Math.floor((targetRisk / riskPerLotWithCost) * 100) / 100;
    if (lots < 0.01) {
      if (0.01 * riskPerLotWithCost <= maxRisk) lots = 0.01;
      else {
        if (diagnostics) diagnostics.minLotSkips++;
        continue;
      }
    }
    lots = Math.min(lots, 0.50);
    const entry = nextB.o;
    const sl = signal > 0 ? entry - slDist : entry + slDist;
    const tp = tpMult > 0 ? (signal > 0 ? entry + slDist * tpMult : entry - slDist * tpMult) : null;
    pos = {
      side: signal, entry, entryTs: nextEntryTs, sl, tp, lots,
      initRisk: slDist, riskPerLotWithCost, riskUsd: lots * riskPerLotWithCost,
    };
  }
  return trades;
}

export function auditSoloEngines(rawBarsBySymbol, capital = 3000, higherBars) {
  const map = new Map();
  for (const cfg of V1_ENGINES) {
    const rows = rawBarsBySymbol.get(cfg.symbol);
    const diagnostics = { minLotSkips: 0 };
    const trades = simulateV1Engine(cfg, rows, capital, higherBars?.get(cfg.symbol), diagnostics);
    let net = 0, isN = 0, oosN = 0, swap = 0, wins = 0, gp = 0, gl = 0, gapLoss = 0;
    let eq = capital, peak = capital, maxDd = 0;
    for (const t of trades) {
      net += t.net; swap += t.swap; gapLoss += (t.gapExcessLossUsd || 0);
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
    const qualified = n >= 10 && net > 0 && oosN > 0 && pf >= 1.15 && maxDd <= 10;
    map.set(cfg.id, {
      id: cfg.id, n, net: +net.toFixed(2), isNet: +isN.toFixed(2), oosNet: +oosN.toFixed(2),
      swap: +swap.toFixed(2), wr: +wr.toFixed(1), pf: +pf.toFixed(2), maxDd: +maxDd.toFixed(2),
      gapExcessLossUsd: +gapLoss.toFixed(2), qualified, trades, ...diagnostics,
    });
  }
  return map;
}

// =====================================================================
// Portfolio Event Simulator (Shared Chronological M2M Path + Brent Bucket)
// =====================================================================
export function simulatePortfolioTrades(rawTrades, rawBarsBySymbol, opts = {}) {
  const capital = Number(opts.capital) > 0 ? Number(opts.capital) : 3000;
  const useCap = opts.useCap !== false;
  const useBrentCap = opts.useBrentCap !== false;
  const useDaily = opts.useDaily !== false;
  const useGov30 = opts.useGov30 !== false;
  const useGlobalHalt = opts.useGlobalHalt !== false;
  const brentCapPct = Number(opts.brentCapPct) > 0 ? Number(opts.brentCapPct) : 1.0;
  const portfolioCapPct = Number(opts.portfolioCapPct) > 0 ? Number(opts.portfolioCapPct) : 2.0;
  const haltDdPct = Number(opts.haltDdPct) > 0 ? Number(opts.haltDdPct) : 15.0;
  const win = opts.window || 'all';
  const markPriceFn = opts.markPriceFn || null; // optional (symbol, ts) => { close, high, low } for tests

  const priorityOf = (engId) => ENGINE_BY_ID[engId]?.priority ?? 99;

  // Deterministic order: entryTs ASC -> engine priority ASC (Donchian20 before EMA) -> exitTs ASC
  const selected = rawTrades
    .filter(t => win === 'all' ? true : (win === 'is' ? !t.isOos : t.isOos))
    .sort((a, b) => a.entryTs - b.entryTs || priorityOf(a.engineId) - priorityOf(b.engineId) || a.exitTs - b.exitTs);

  const active = [];
  const dailyRealized = new Map();
  const engHistory = new Map();
  const processed = [];
  let realizedEq = capital;
  let m2mPeak = capital;
  let maxM2mDd = 0;
  let intrabarMaxDd = 0;
  let globalHalted = false;
  let totalGapExcessLossUsd = 0;
  const curve = [];

  const getEngState = (id) => {
    if (!engHistory.has(id)) engHistory.set(id, { eq: capital, peak: capital, closedNets: [], paused: null });
    return engHistory.get(id);
  };

  const getBarPrices = (symbol, ts) => {
    if (markPriceFn) return markPriceFn(symbol, ts);
    const m5Rows = rawBarsBySymbol?.get(symbol);
    const imports = opts.higherBars?.get(symbol);
    if (imports?.size) return latestCompletedPrices(m5Rows, imports, ts);
    const bar = findLatestBarAtOrBefore(m5Rows, ts);
    if (!bar) return null;
    return { close: bar[4], high: bar[2], low: bar[3] };
  };

  const calcUnrealizedAt = (ts, stressWorst = false) => {
    let total = 0;
    for (const pos of active) {
      const pxObj = getBarPrices(pos.symbol, ts);
      if (!pxObj) continue;
      const spec = swapSpecs[pos.symbol] || FALLBACK_SWAPS[pos.symbol];
      const spread = TYPICAL_SPREAD[pos.symbol] ?? 0.04;
      const commPerLot = spec.commissionUsdPerLot ?? spec.commissionAssumptionUsdPerLot ?? 6;
      const markPx = pxObj.knownAt <= pos.entryTs
        ? pos.entry
        : stressWorst ? (pos.side > 0 ? pxObj.low : pxObj.high) : pxObj.close;
      const gross = (markPx - pos.entry) * pos.side * spec.contractSize * pos.lots;
      const estCost = (spread * spec.contractSize + commPerLot) * pos.lots;
      total += gross - estCost;
    }
    return total;
  };

  const recordM2mPoint = (ts, isOos, label, net) => {
    const m2mEq = realizedEq + calcUnrealizedAt(ts, false);
    if (m2mEq > m2mPeak) m2mPeak = m2mEq;
    const dd = m2mPeak > 0 ? ((m2mPeak - m2mEq) / m2mPeak) * 100 : 0;
    if (dd > maxM2mDd) maxM2mDd = dd;
    if (dd + 1e-9 >= haltDdPct) globalHalted = true;

    // Intrabar stress DD (tracked separately per Q6)
    const stressEq = realizedEq + calcUnrealizedAt(ts, true);
    const stressDd = m2mPeak > 0 ? ((m2mPeak - stressEq) / m2mPeak) * 100 : 0;
    if (stressDd > intrabarMaxDd) intrabarMaxDd = stressDd;

    curve.push({
      ts,
      eq: +m2mEq.toFixed(2),
      realizedEq: +realizedEq.toFixed(2),
      dd: +dd.toFixed(2),
      isOos: Boolean(isOos),
      label,
      net,
    });
    return { m2mEq, dd };
  };

  if (selected.length) {
    curve.push({ ts: selected[0].entryTs, eq: capital, realizedEq: capital, dd: 0, isOos: false });
  }

  // Helper: settle all active trades closing <= upToTs strictly in exitTs ASC order
  const settleUpTo = (upToTs) => {
    const closing = [];
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].exitTs <= upToTs) {
        closing.push(active.splice(i, 1)[0]);
      }
    }
    closing.sort((a, b) => a.exitTs - b.exitTs || priorityOf(a.engineId) - priorityOf(b.engineId));

    for (const done of closing) {
      realizedEq += done.net;
      totalGapExcessLossUsd += (done.gapExcessLossUsd || 0);
      const dKey = Math.floor(done.exitTs / 86400);
      dailyRealized.set(dKey, (dailyRealized.get(dKey) || 0) + done.net);

      // Update shared M2M equity path & 15% halt check at exact exitTs
      recordM2mPoint(done.exitTs, done.isOos, done.label, done.net);

      // Per-engine governance (30-trade PF < 0.95 or 8% per-engine DD)
      const es = getEngState(done.engineId);
      es.eq += done.net;
      if (es.eq > es.peak) es.peak = es.eq;
      const engDd = ((es.peak - es.eq) / es.peak) * 100;
      es.closedNets.push(done.net);
      if (engDd >= 8.0) {
        es.paused = '單引擎8%熔斷';
      } else if (es.closedNets.length >= 30 && es.closedNets.length % 10 === 0) {
        const last30 = es.closedNets.slice(-30);
        let gp = 0, gl = 0;
        for (const v of last30) { if (v > 0) gp += v; else gl += Math.abs(v); }
        const rPf = gl > 0 ? gp / gl : 99;
        if (rPf < 0.95) es.paused = `30筆治理暫停(PF ${rPf.toFixed(2)})`;
      }
    }
  };

  for (const tr of selected) {
    // 1. Settle all trades that exited <= tr.entryTs in strict chronological exitTs order
    settleUpTo(tr.entryTs);

    // 2. Evaluate M2M equity INCLUDING unrealized floating PnL at tr.entryTs (Q6)
    const curM2mEq = realizedEq + calcUnrealizedAt(tr.entryTs, false);
    if (curM2mEq > m2mPeak) m2mPeak = curM2mEq;
    const curM2mDd = m2mPeak > 0 ? ((m2mPeak - curM2mEq) / m2mPeak) * 100 : 0;
    if (curM2mDd > maxM2mDd) maxM2mDd = curM2mDd;
    if (curM2mDd + 1e-9 >= haltDdPct) globalHalted = true;

    const stressEq = realizedEq + calcUnrealizedAt(tr.entryTs, true);
    const stressDd = m2mPeak > 0 ? ((m2mPeak - stressEq) / m2mPeak) * 100 : 0;
    if (stressDd > intrabarMaxDd) intrabarMaxDd = stressDd;

    const entryDay = Math.floor(tr.entryTs / 86400);
    const dayPnl = dailyRealized.get(entryDay) || 0;
    const dailyLimit = -Math.max(curM2mEq, 1) * 0.03;
    const es = getEngState(tr.engineId);

    let skip = null;
    let finalTrade = tr;

    if (useGlobalHalt && globalHalted) {
      skip = '15%總回撤停機';
    } else if (useGov30 && es.paused) {
      skip = es.paused;
    } else if (useDaily && dayPnl <= dailyLimit) {
      skip = '3%單日熔斷';
    } else {
      // Q5: Dynamic Brent 1.0% shared bucket + 2.0% portfolio concurrent risk cap (based on current M2M equity)
      const openPortRisk = active.reduce((s, a) => s + a.riskUsd, 0);
      const openBrentRisk = active.filter(a => a.symbol === 'BRUSD').reduce((s, a) => s + a.riskUsd, 0);
      const portCapUsd = curM2mEq * (portfolioCapPct / 100);
      const brentCapUsd = curM2mEq * (brentCapPct / 100);

      let availRisk = Infinity;
      let capReason = null;
      if (useCap) {
        const remPort = Math.max(0, portCapUsd - openPortRisk);
        if (remPort < availRisk) { availRisk = remPort; capReason = '2%總敞口鎖'; }
      }
      if (useBrentCap && tr.symbol === 'BRUSD') {
        const remBrent = Math.max(0, brentCapUsd - openBrentRisk);
        if (remBrent < availRisk) { availRisk = remBrent; capReason = 'Brent1%額度不足'; }
      }

      if (tr.riskUsd > availRisk + 1e-9) {
        const rpl = tr.riskPerLotWithCost || (tr.lots > 0 ? tr.riskUsd / tr.lots : Infinity);
        const shrunkLots = Math.floor(((availRisk + 1e-9) / rpl) * 100) / 100;
        if (shrunkLots >= 0.01) {
          finalTrade = scaleTradeByLots(tr, shrunkLots);
        } else {
          skip = capReason || '2%總敞口鎖';
        }
      }
    }

    if (skip) {
      processed.push({ ...tr, skipped: skip });
    } else {
      active.push(finalTrade);
      processed.push({ ...finalTrade, skipped: null });
    }
  }

  // 3. Settle all remaining open trades in chronological exitTs order
  settleUpTo(Infinity);

  const exec = processed.filter(t => !t.skipped).sort((a, b) => a.exitTs - b.exitTs);
  return {
    capital,
    processed,
    exec,
    curve,
    finalEq: +realizedEq.toFixed(2),
    net: +(realizedEq - capital).toFixed(2),
    maxDd: +maxM2mDd.toFixed(2),
    intrabarMaxDd: +intrabarMaxDd.toFixed(2),
    totalGapExcessLossUsd: +totalGapExcessLossUsd.toFixed(2),
    globalHalted,
  };
}

export function simulateV1Portfolio(rawBarsBySymbol, opts = {}) {
  const capital = Number(opts.capital) > 0 ? Number(opts.capital) : 3000;
  const enabled = opts.enabled || new Set(V1_ENGINES.filter(e => e.defaultOn).map(e => e.id));
  const soloMap = opts.soloStats || auditSoloEngines(rawBarsBySymbol, capital, opts.higherBars);

  const rawTrades = [];
  for (const cfg of V1_ENGINES) {
    if (!enabled.has(cfg.id)) continue;
    const solo = soloMap.get(cfg.id);
    if (solo && solo.trades.length) rawTrades.push(...solo.trades);
  }

  const res = simulatePortfolioTrades(rawTrades, rawBarsBySymbol, opts);
  return { ...res, soloMap };
}

// =====================================================================
// Browser UI Integration for replay.html
// =====================================================================
const fmtTs = (s) => {
  const d = new Date(s * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const fmtUsd = (n) => (n >= 0 ? `+$${n.toFixed(2)}` : `-$${Math.abs(n).toFixed(2)}`);

function syncCheckboxesUI() {
  document.querySelectorAll('.v1-eng-chk').forEach(chk => {
    const on = v1State.enabled.has(chk.dataset.id);
    chk.checked = on;
    chk.closest('.prod-toggle-pill')?.classList.toggle('is-checked', on);
  });
}

function renderV1UI() {
  const sim = v1State.lastSim;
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

  const barsMap = getBarsFn();
  const spans = ['XAUUSD', 'BRUSD', 'BTCUSD', 'XTIUSD'].map(s => {
    return `${s}:${replayHistoryLabel(barsMap.get(s), getHigherBars().get(s)) || '無'}`;
  });
  const qualifiedCount = [...sim.soloMap.values()].filter(s => s.qualified).length;
  const spanEl = document.getElementById('v1-data-span');
  if (spanEl) {
    spanEl.textContent = `載入歷史：${spans.join(' ｜ ')} ｜ 獨立達標：${qualifiedCount} 顆 ｜ 跳空超額損：$${sim.totalGapExcessLossUsd.toFixed(2)} ｜ 盤中壓力DD：${sim.intrabarMaxDd.toFixed(2)}%`;
  }

  const kpiEl = document.getElementById('v1-kpi-grid');
  if (kpiEl) {
    const items = [
      ['期末淨值 / 淨利', `$${sim.finalEq.toFixed(2)}`, `${fmtUsd(sim.net)} (${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}%)`, sim.net >= 0 ? 'pos' : 'neg'],
      ['樣本外 OOS 淨利', fmtUsd(oosNet), `樣本內 IS：${fmtUsd(isNet)}`, oosNet >= 0 ? 'pos' : 'neg'],
      ['獲利因子 (PF)', n ? pf.toFixed(2) : '—', n ? `勝率 ${wr.toFixed(1)}% (${wins}/${n})` : '無已平倉交易', pf >= 1.3 ? 'pos' : ''],
      ['盯市最大回撤 (DD)', `${sim.maxDd.toFixed(2)}%`, `盤中壓力 ${sim.intrabarMaxDd.toFixed(2)}% · 紅線 15%`, sim.maxDd <= 15 ? 'pos' : 'neg'],
      ['淨隔夜息 / 跳空損', fmtUsd(swap), `跳空超額損 $${sim.totalGapExcessLossUsd.toFixed(2)}`, swap >= -10 ? 'pos' : 'neg'],
      ['成交 / 風控攔截', `${n} 筆`, `Brent1%/2%鎖/治理擋下 ${skipped} 筆`, ''],
    ];
    kpiEl.innerHTML = items.map(([k, v, sub, cls]) => `
      <div class="kpi-card">
        <span class="kpi-label">${k}</span>
        <strong class="kpi-val ${cls}">${v}</strong>
        <span class="kpi-sub">${sub}</span>
      </div>`).join('');
  }

  const checks = [
    { ok: sim.net > 0 && pf >= 1.3, title: '總體正期望 & PF ≥ 1.3', desc: `淨利 ${fmtUsd(sim.net)} · PF ${pf.toFixed(2)}` },
    { ok: v1State.window === 'is' ? true : oosNet > 0, title: '樣本外 OOS 維持正報酬', desc: `OOS ${fmtUsd(oosNet)}` },
    { ok: sim.maxDd <= 15, title: '盯市回撤 ≤ 15% 紅線', desc: `M2M MaxDD ${sim.maxDd.toFixed(2)}%` },
    { ok: swap >= -10, title: 'Swap 拖累可控 (≥ -$10)', desc: `淨 Swap ${fmtUsd(swap)}` },
  ];
  const allPass = checks.every(c => c.ok) && n > 0;
  const badge = document.getElementById('v1-overall-badge');
  if (badge) {
    badge.textContent = allPass ? '✅ 白名單全數達標（共用盯市路徑）' : '⚠️ 未完全達標（請點「✨ 一鍵套用靜態白名單」）';
    badge.style.background = allPass ? 'rgba(16,185,129,0.2)' : 'rgba(245,158,11,0.2)';
    badge.style.color = allPass ? '#34d399' : '#fbbf24';
  }
  const scEl = document.getElementById('v1-scorecard');
  if (scEl) {
    scEl.innerHTML = checks.map(c => `
      <div style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--panel-2);font-size:12px;">
        <div style="font-weight:600;">${c.ok ? '✅' : '❌'} ${c.title}</div>
        <div class="muted" style="margin-top:2px;">${c.desc}</div>
      </div>`).join('');
  }

  const etb = document.getElementById('v1-engine-tbody');
  if (etb) {
    etb.innerHTML = V1_ENGINES.map(e => {
      const solo = sim.soloMap.get(e.id) || { n: 0, net: 0, isNet: 0, oosNet: 0, swap: 0, wr: 0, pf: 0, maxDd: 0, qualified: false };
      const list = sim.processed.filter(t => t.engineId === e.id);
      const ex = list.filter(t => !t.skipped);
      const sk = list.length - ex.length;
      const net = ex.reduce((s, t) => s + t.net, 0);
      const dim = v1State.enabled.has(e.id) ? '' : 'opacity:0.55;';
      const verdict = solo.n === 0
        ? '<span class="muted">無資料</span>'
        : (solo.qualified
          ? '<span style="color:#34d399;font-weight:700;">✅ 入選白名單</span>'
          : '<span style="color:#f87171;">❌ 建議淘汰</span>');
      return `<tr style="${dim}">
        <td><strong>${e.label}</strong></td>
        <td>${verdict}</td>
        <td style="text-align:right;">${solo.n}${solo.minLotSkips ? `<br><span class="muted" title="獨立回測中，0.01 手的預估停損風險超過單筆上限">最小手數跳過 ${solo.minLotSkips}</span>` : ''}</td>
        <td style="text-align:right;">${solo.wr.toFixed(1)}%</td>
        <td style="text-align:right;font-weight:600;" class="${solo.pf >= 1.15 ? 'pos' : 'neg'}">${solo.pf.toFixed(2)}</td>
        <td style="text-align:right;" class="${solo.isNet >= 0 ? 'pos' : 'neg'}">${fmtUsd(solo.isNet)}</td>
        <td style="text-align:right;" class="${solo.oosNet >= 0 ? 'pos' : 'neg'}">${fmtUsd(solo.oosNet)}</td>
        <td style="text-align:right;">${solo.maxDd.toFixed(1)}%</td>
        <td style="text-align:right;">${fmtUsd(solo.swap)}</td>
        <td style="text-align:right;font-weight:700;" class="${solo.net >= 0 ? 'pos' : 'neg'}">${fmtUsd(solo.net)}</td>
        <td style="text-align:right;" class="muted">${v1State.enabled.has(e.id) ? `${ex.length}/${sk} (${fmtUsd(net)})` : '未勾選'}</td>
      </tr>`;
    }).join('');
  }

  renderV1Trades();
  drawV1Chart();
}

function renderV1Trades() {
  const sim = v1State.lastSim;
  const tbody = document.getElementById('v1-trade-tbody');
  if (!sim || !tbody) return;
  const rows = sim.processed.filter(t => {
    if (v1State.filterEngine !== 'all' && t.engineId !== v1State.filterEngine) return false;
    if (v1State.filterStatus === 'executed' && t.skipped) return false;
    if (v1State.filterStatus === 'skipped' && !t.skipped) return false;
    return true;
  }).slice(-300).reverse();

  tbody.innerHTML = rows.map((t, i) => `
    <tr style="${t.skipped ? 'opacity:0.5;' : ''}">
      <td class="muted">${rows.length - i}</td>
      <td>${fmtTs(t.entryTs)}</td>
      <td>${fmtTs(t.exitTs)}</td>
      <td>${t.label}</td>
      <td class="${t.side > 0 ? 'pos' : 'neg'}">${t.side > 0 ? 'LONG' : 'SHORT'}</td>
      <td style="text-align:right;">${t.lots.toFixed(2)}</td>
      <td style="text-align:right;">${t.entry}</td>
      <td style="text-align:right;">${t.exit}</td>
      <td style="text-align:right;" class="muted">${fmtUsd(t.cost)}</td>
      <td style="text-align:right;">${fmtUsd(t.swap)}</td>
      <td style="text-align:right;font-weight:700;" class="${t.skipped ? 'muted' : (t.net >= 0 ? 'pos' : 'neg')}">${t.skipped ? 'SKIP' : fmtUsd(t.net)}</td>
      <td>${t.skipped ? `🛡️ ${t.skipped}` : `${t.reason}${t.gapExcessLossUsd > 0 ? ` (跳空損$${t.gapExcessLossUsd.toFixed(2)})` : ''} · ${t.isOos ? 'OOS' : 'IS'}`}</td>
    </tr>`).join('');
}

function drawV1Chart() {
  const canvas = document.getElementById('v1-eq-canvas');
  const sim = v1State.lastSim;
  if (!canvas || !sim) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(rect.width * dpr);
  canvas.height = Math.floor(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width, H = rect.height;
  ctx.clearRect(0, 0, W, H);

  const pts = sim.curve;
  if (pts.length < 2) {
    ctx.fillStyle = '#9ca3af';
    ctx.font = '12px sans-serif';
    ctx.fillText('尚無成交資料（請勾選至少一個入選白名單的引擎）', 16, 36);
    return;
  }

  const padL = 58, padR = 16, padT = 16, padB = 24;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const eqVals = pts.map(p => p.eq);
  const minEq = Math.min(sim.capital, ...eqVals) - 20;
  const maxEq = Math.max(sim.capital, ...eqVals) + 20;
  const xOf = (i) => padL + (i / (pts.length - 1)) * plotW;
  const yOf = (v) => padT + (1 - (v - minEq) / (maxEq - minEq)) * plotH;

  ctx.strokeStyle = 'rgba(148,163,184,0.2)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px monospace';
  for (let g = 0; g <= 4; g++) {
    const val = minEq + (maxEq - minEq) * (g / 4);
    const y = yOf(val);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillText(`$${val.toFixed(0)}`, 4, y + 4);
  }

  const oosIdx = pts.findIndex(p => p.isOos);
  if (oosIdx > 0 && v1State.window === 'all') {
    const xSplit = xOf(oosIdx);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(226,232,240,0.45)';
    ctx.beginPath(); ctx.moveTo(xSplit, padT); ctx.lineTo(xSplit, H - padB); ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('← IS | OOS →', Math.max(padL + 4, xSplit - 36), padT + 12);
    ctx.restore();
  }

  ctx.save();
  ctx.fillStyle = 'rgba(239,68,68,0.18)';
  ctx.beginPath();
  ctx.moveTo(xOf(0), H - padB);
  pts.forEach((p, i) => {
    const ddH = Math.min(1, p.dd / 15) * (plotH * 0.35);
    ctx.lineTo(xOf(i), H - padB - ddH);
  });
  ctx.lineTo(xOf(pts.length - 1), H - padB);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = '#14b8a6';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = xOf(i), y = yOf(p.eq);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  canvas.onmousemove = (ev) => {
    const r = canvas.getBoundingClientRect();
    const idx = Math.max(0, Math.min(pts.length - 1, Math.round(((ev.clientX - r.left - padL) / plotW) * (pts.length - 1))));
    const p = pts[idx];
    const hEl = document.getElementById('v1-chart-hover');
    if (hEl) {
      hEl.textContent = `#${idx} ${p.ts ? fmtTs(p.ts) : '起始'} | 盯市淨值 $${p.eq.toFixed(2)} | DD ${p.dd.toFixed(2)}%${p.net !== undefined ? ` | 本筆 ${fmtUsd(p.net)}` : ''}`;
    }
  };
}

export function refreshV1DualTrack(autoSelectWhitelist = false) {
  const section = document.getElementById('v1-dualtrack-section');
  if (!section) return;
  const barsMap = getBarsFn();
  if (!barsMap || !barsMap.size) return;

  const higherBars = getHigherBars();
  const soloStats = auditSoloEngines(barsMap, v1State.capital, higherBars);
  v1State.soloStats = soloStats;

  if (autoSelectWhitelist) {
    const passed = [...soloStats.values()].filter(s => s.qualified).map(s => s.id);
    if (passed.length) {
      v1State.enabled = new Set(passed);
      syncCheckboxesUI();
    }
  }

  v1State.lastSim = simulateV1Portfolio(barsMap, {
    capital: v1State.capital,
    enabled: v1State.enabled,
    useCap: v1State.useCap,
    useBrentCap: true,
    useDaily: v1State.useDaily,
    useGov30: v1State.useGov30,
    useGlobalHalt: v1State.useGlobalHalt,
    window: v1State.window,
    soloStats,
    higherBars,
  });
  renderV1UI();
}

export function initV1DualTrack(getRawBarsFn, getHigherBarsFn = () => new Map()) {
  getBarsFn = getRawBarsFn;
  getHigherBars = getHigherBarsFn;
  if (initialized) return;
  const section = document.getElementById('v1-dualtrack-section');
  if (!section) return;
  initialized = true;

  fetch('./broker-swap-pro.json')
    .then(r => (r.ok ? r.json() : null))
    .then(json => {
      if (json) {
        swapSpecs = { ...FALLBACK_SWAPS, ...json };
        refreshV1DualTrack(false);
      }
    })
    .catch(() => {});

  const grid = document.getElementById('v1-engine-checks');
  const selFilter = document.getElementById('v1-filter-engine');
  if (grid) {
    grid.innerHTML = V1_ENGINES.map(e => `
      <label class="prod-toggle-pill ${e.defaultOn ? 'is-checked' : ''}" style="font-size:12px;">
        <input type="checkbox" class="v1-eng-chk" data-id="${e.id}" ${e.defaultOn ? 'checked' : ''}>
        <span>${e.label}</span>
      </label>`).join('');
    grid.querySelectorAll('.v1-eng-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        const id = chk.dataset.id;
        if (chk.checked) v1State.enabled.add(id); else v1State.enabled.delete(id);
        chk.closest('.prod-toggle-pill')?.classList.toggle('is-checked', chk.checked);
        refreshV1DualTrack(false);
      });
    });
  }
  if (selFilter) {
    for (const e of V1_ENGINES) {
      const opt = document.createElement('option');
      opt.value = e.id;
      opt.textContent = e.label;
      selFilter.appendChild(opt);
    }
    selFilter.addEventListener('change', () => { v1State.filterEngine = selFilter.value; renderV1Trades(); });
  }

  document.getElementById('v1-toggle-body')?.addEventListener('click', () => {
    const body = document.getElementById('v1-dualtrack-body');
    if (!body) return;
    body.hidden = !body.hidden;
    document.getElementById('v1-toggle-body').textContent = body.hidden ? '▼ 展開 v1.2 白名單模擬室' : '▲ 收合 v1.2 白名單模擬室';
    if (!body.hidden) drawV1Chart();
  });

  document.getElementById('v1-capital')?.addEventListener('change', (e) => {
    const val = Number(e.target.value);
    if (Number.isFinite(val) && val >= 100) { v1State.capital = val; refreshV1DualTrack(false); }
  });
  document.getElementById('v1-chk-cap')?.addEventListener('change', (e) => { v1State.useCap = e.target.checked; refreshV1DualTrack(false); });
  document.getElementById('v1-chk-daily')?.addEventListener('change', (e) => { v1State.useDaily = e.target.checked; refreshV1DualTrack(false); });
  document.getElementById('v1-chk-gov30')?.addEventListener('change', (e) => { v1State.useGov30 = e.target.checked; refreshV1DualTrack(false); });
  document.getElementById('v1-chk-halt')?.addEventListener('change', (e) => { v1State.useGlobalHalt = e.target.checked; refreshV1DualTrack(false); });
  document.getElementById('v1-sel-window')?.addEventListener('change', (e) => { v1State.window = e.target.value; refreshV1DualTrack(false); });
  document.getElementById('v1-filter-status')?.addEventListener('change', (e) => { v1State.filterStatus = e.target.value; renderV1Trades(); });

  section.querySelectorAll('.v1-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      if (p === 'whitelist') {
        refreshV1DualTrack(true);
        return;
      }
      v1State.enabled.clear();
      if (p === 'all') V1_ENGINES.filter(e => e.tier === 'v1').forEach(e => v1State.enabled.add(e.id));
      else if (p === 'intraday') V1_ENGINES.filter(e => e.tier === 'v1' && e.intradayOnly).forEach(e => v1State.enabled.add(e.id));
      else if (p === 'swing') V1_ENGINES.filter(e => e.tier === 'v1' && !e.intradayOnly).forEach(e => v1State.enabled.add(e.id));
      syncCheckboxesUI();
      refreshV1DualTrack(false);
    });
  });

  window.addEventListener('resize', drawV1Chart);
}
