/**
 * Whitelist (v1.2 / FX-v1) research lab: a parameterised, faithful port of simulateV1Engine / simulateFxEngine
 * so the same engine families can be gridded over commodities AND the 36 FX pairs, with real USD conversion.
 * With params = page defaults and costModel = v1CostModel it reproduces replay-v1-dualtrack.simulateV1Engine
 * trade-for-trade (see scripts/verify-research-wl-lab.mjs).
 */

// ---------- indicators (identical to the page) ----------
export function calcEMA(bars, period) {
  const out = new Array(bars.length).fill(NaN); const k = 2 / (period + 1); let ema = NaN;
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) continue;
    if (i === period - 1) { let s = 0; for (let j = 0; j < period; j++) s += bars[j].c; ema = s / period; } else ema = bars[i].c * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}
export function calcATR(bars, period = 14) {
  const out = new Array(bars.length).fill(NaN); let atr = NaN;
  const trAt = j => Math.max(bars[j].h - bars[j].l, Math.abs(bars[j].h - bars[j - 1].c), Math.abs(bars[j].l - bars[j - 1].c));
  for (let i = 1; i < bars.length; i++) {
    if (i < period) continue;
    if (i === period) { let s = 0; for (let j = 1; j <= period; j++) s += trAt(j); atr = s / period; } else atr = (atr * (period - 1) + trAt(i)) / period;
    out[i] = atr;
  }
  return out;
}
export function calcSMA(bars, period = 20) {
  const out = new Array(bars.length).fill(NaN); let sum = 0;
  for (let i = 0; i < bars.length; i++) { sum += bars[i].c; if (i >= period) sum -= bars[i - period].c; if (i >= period - 1) out[i] = sum / period; }
  return out;
}
export function calcStd(bars, sma, period = 20) {
  const out = new Array(bars.length).fill(NaN);
  for (let i = period - 1; i < bars.length; i++) { let s = 0; for (let j = i - period + 1; j <= i; j++) { const d = bars[j].c - sma[i]; s += d * d; } out[i] = Math.sqrt(s / period); }
  return out;
}
export function calcRSI(bars, period = 14) {
  const out = new Array(bars.length).fill(NaN); let ag = 0, al = 0;
  for (let i = 1; i < bars.length; i++) {
    const ch = bars[i].c - bars[i - 1].c, g = ch > 0 ? ch : 0, l = ch < 0 ? -ch : 0;
    if (i <= period) { ag += g; al += l; if (i === period) { ag /= period; al /= period; out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); } }
    else { ag = (ag * (period - 1) + g) / period; al = (al * (period - 1) + l) / period; out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
  }
  return out;
}

// ---------- page-default parameters per family ----------
export const FAMILY_DEFAULTS = {
  ORB:          { tfSec: 900,   intradayOnly: true,  slAtr: 1.5, tpR: 2, orbShift: 0, orbLen: 2, emaFilter: true, emaFast: 20, emaSlow: 50, carry: 'v1' },
  EMA_Pullback: { tfSec: 900,   intradayOnly: true,  slAtr: 1.5, tpR: 2, emaFast: 20, emaSlow: 50, carry: 'v1' },
  H4_EmaTrail:  { tfSec: 14400, intradayOnly: false, slAtr: 1.5, tpR: 3, trailAtr: 1.5, emaFast: 20, emaSlow: 50, carry: 'v1' },
  H4_Donchian:  { tfSec: 14400, intradayOnly: false, slAtr: 2.0, tpR: 0, dcEntry: 20, dcExit: 10, emaFast: 20, emaSlow: 50, carry: 'v1' },
  H4_BB_RSI_MR: { tfSec: 14400, intradayOnly: false, slAtr: 1.5, tpR: 0, bbStd: 2.0, rsiLo: 32, rsiHi: 68, emaFast: 20, emaSlow: 50, carry: 'off' },
};

// ---------- cost models ----------
const V1_SWAPS = {
  XAUUSD: { mode: 'points', digits: 2, contractSize: 100, comm: 6, longDay: -52.973, shortDay: 28.89, triple: 3 },
  XAGUSD: { mode: 'points', digits: 3, contractSize: 5000, comm: 6, longDay: -52.635, shortDay: -11.45, triple: 3 },
  BRUSD:  { mode: 'points', digits: 3, contractSize: 1000, comm: 6, longDay: 49.848, shortDay: -136.563, triple: 3 },
  XTIUSD: { mode: 'points', digits: 3, contractSize: 1000, comm: 6, longDay: 19.752, shortDay: -59.535, triple: 3 },
  BTCUSD: { mode: 'pct_current', digits: 2, contractSize: 1, comm: 6, longAnn: -15.5, shortAnn: 2.0, triple: 5 },
};
const V1_SPREAD = { XAUUSD: 0.25, XAGUSD: 0.025, BRUSD: 0.04, XTIUSD: 0.04, BTCUSD: 25.0 };

function v1CanHoldOvernight(symbol, side) {
  if (symbol === 'XAUUSD' && side > 0) return false;
  if (symbol === 'XAGUSD' && side > 0) return false;
  if (symbol === 'BRUSD' && side < 0) return false;
  if (symbol === 'XTIUSD' && side < 0) return false;
  return true;
}

/** Exact replica of the page's commodity cost model (TYPICAL_SPREAD, FALLBACK_SWAPS, 22:00 UTC rollover). */
export function v1CostModel() {
  return {
    name: 'v1',
    spread: s => V1_SPREAD[s] ?? 0.04,
    usdPerUnit: (s) => V1_SWAPS[s].contractSize,
    digits: s => V1_SWAPS[s].digits,
    comm: s => V1_SWAPS[s].comm,
    swapUsd(s, side, lots, entryTs, exitTs, avgPx) {
      const sp = V1_SWAPS[s]; const first = Math.floor((entryTs - 22 * 3600) / 86400), last = Math.floor((exitTs - 22 * 3600) / 86400);
      if (last <= first) return 0; let tot = 0;
      for (let d = first + 1; d <= last; d++) {
        const dow = new Date((d * 86400 + 22 * 3600) * 1000).getUTCDay();
        if (s !== 'BTCUSD' && (dow === 0 || dow === 6)) continue;
        let m = dow === sp.triple ? 3 : 1; if (s === 'BTCUSD' && (dow === 0 || dow === 6)) m = 0;
        if (sp.mode === 'pct_current') tot += avgPx * sp.contractSize * lots * ((side > 0 ? sp.longAnn : sp.shortAnn) / 100) / 360 * m;
        else tot += (side > 0 ? sp.longDay : sp.shortDay) * lots * m;
      }
      return tot;
    },
    negativeCarry: (s, side) => !v1CanHoldOvernight(s, side),
    v1Hold: v1CanHoldOvernight,
    slipBpsSide: 0,
    flatFridayExempt: s => s === 'BTCUSD',
  };
}

/**
 * Pro cost model for every instrument: TW_SPECS (Pro spreads applied by the caller), $6/lot, MT5 swap points with
 * USD conversion through rateFn(sym, t) (USD per 1 unit of quote currency), optional slippage in bps per side.
 */
export function proCostModel(eng, rateFn, slipBpsSide = 0) {
  const S = eng.TW_SPECS;
  return {
    name: `pro${slipBpsSide ? `+slip${slipBpsSide}` : ''}`,
    spread: s => S[s].spread,
    usdPerUnit: (s, px, t) => S[s].units * rateFn(s, t),
    digits: s => S[s].digits ?? 5,
    comm: s => S[s].commPerLot ?? 6,
    swapUsd(s, side, lots, entryTs, exitTs, avgPx) {
      const spec = S[s]; const first = Math.floor((entryTs - 22 * 3600) / 86400), last = Math.floor((exitTs - 22 * 3600) / 86400);
      if (last <= first) return 0; let tot = 0;
      for (let d = first + 1; d <= last; d++) {
        const ts = d * 86400 + 22 * 3600; const dow = new Date(ts * 1000).getUTCDay();
        if (s !== 'BTCUSD' && (dow === 0 || dow === 6)) continue;
        if (s === 'BTCUSD' && (dow === 0 || dow === 6)) continue;
        tot += eng.calcRolloverSwapUsd(s, side, lots, avgPx, dow) * rateFn(s, ts);
      }
      return tot;
    },
    negativeCarry(s, side) {
      const spec = S[s]; if (!spec) return false;
      if (spec.swapMode === 'pct_current') return (side > 0 ? spec.longAnnualPct : spec.shortAnnualPct) < 0;
      return (side > 0 ? spec.longSwap : spec.shortSwap) < 0;
    },
    v1Hold: v1CanHoldOvernight,
    slipBpsSide,
    flatFridayExempt: s => s === 'BTCUSD',
  };
}

function isFlatTime(cm, symbol, ts, intradayOnly) {
  const d = new Date(ts * 1000); const dow = d.getUTCDay(); const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (!cm.flatFridayExempt(symbol) && dow === 5 && mins >= 20 * 60 + 55) return '週五平倉';
  if (intradayOnly && mins >= 21 * 60 + 55) return '21:55平倉';
  return null;
}

/**
 * Simulate one engine on prepared bars ({t,o,h,l,c,openAt}).
 * opts: { capital, riskPct=0.5, maxRiskCap, lotCap=0.5, edgeMode (1 lot, no sizing limits), usesHigherBars=true }
 * Returns trades with net USD and R (= net / risk-with-cost at entry).
 */
export function simulateWl(symbol, family, params, bars, cm, opts = {}) {
  const p = { ...FAMILY_DEFAULTS[family], ...params };
  if (bars.length < 60) return [];
  const capital = opts.capital ?? 3000, riskPct = opts.riskPct ?? 0.5;
  const maxRiskCap = opts.maxRiskCap ?? (p.intradayOnly ? riskPct : Math.max(riskPct, 1.0));
  const lotCap = opts.lotCap ?? 0.5;
  const usesHigher = opts.usesHigherBars !== false;
  const spread = cm.spread(symbol), commPerLot = cm.comm(symbol), slipFrac = (cm.slipBpsSide || 0) / 10000;
  const atr = calcATR(bars, 14), emaF = calcEMA(bars, p.emaFast), emaS = calcEMA(bars, p.emaSlow);
  const needBB = family === 'H4_BB_RSI_MR';
  const sma20 = needBB ? calcSMA(bars, 20) : null, sd20 = needBB ? calcStd(bars, sma20, 20) : null, rsi = needBB ? calcRSI(bars, 14) : null;
  const dcE = p.dcEntry || 20, dcX = p.dcExit || 10;
  const start = Math.max(52, dcE + 1, p.emaSlow + 2);
  let pos = null; const trades = [];
  let curDay = -1, orbHigh = -Infinity, orbLow = Infinity, orbReady = false, orbTraded = false;
  const baseOrbStart = symbol === 'BTCUSD' ? 0 : 7;
  const orbStart = baseOrbStart + (p.orbShift || 0), orbEnd = orbStart + (p.orbLen || 2);

  for (let i = start; i < bars.length - 1; i++) {
    const b = bars[i], nb = bars[i + 1];
    const nextEntryTs = usesHigher ? nb.openAt : nb.t;
    const hour = new Date(b.t * 1000).getUTCHours();
    const dayKey = Math.floor(b.t / 86400);
    if (dayKey !== curDay) { curDay = dayKey; orbHigh = -Infinity; orbLow = Infinity; orbReady = false; orbTraded = false; }
    if (hour >= orbStart && hour < orbEnd) { if (b.h > orbHigh) orbHigh = b.h; if (b.l < orbLow) orbLow = b.l; }
    else if (hour >= orbEnd && orbHigh > -Infinity) orbReady = true;

    if (pos) {
      let exitPx = null, reason = null, gapUnits = 0;
      const flat = isFlatTime(cm, symbol, b.t, p.intradayOnly);
      if (pos.side > 0) {
        if (b.o < pos.sl) { exitPx = b.o; reason = 'SL(跳空)'; gapUnits = pos.sl - b.o; }
        else if (b.l <= pos.sl) { exitPx = pos.sl; reason = 'SL'; }
        else if (pos.tp && b.o > pos.tp) { exitPx = b.o; reason = 'TP(跳空)'; }
        else if (pos.tp && b.h >= pos.tp) { exitPx = pos.tp; reason = 'TP'; }
      } else {
        if (b.o > pos.sl) { exitPx = b.o; reason = 'SL(跳空)'; gapUnits = b.o - pos.sl; }
        else if (b.h >= pos.sl) { exitPx = pos.sl; reason = 'SL'; }
        else if (pos.tp && b.o < pos.tp) { exitPx = b.o; reason = 'TP(跳空)'; }
        else if (pos.tp && b.l <= pos.tp) { exitPx = pos.tp; reason = 'TP'; }
      }
      if (!exitPx && family === 'H4_Donchian') {
        let hi = -Infinity, lo = Infinity; for (let k = i - dcX; k < i; k++) { if (bars[k].h > hi) hi = bars[k].h; if (bars[k].l < lo) lo = bars[k].l; }
        if (pos.side > 0 && b.c < lo) { exitPx = nb.o; reason = 'DC出場'; }
        else if (pos.side < 0 && b.c > hi) { exitPx = nb.o; reason = 'DC出場'; }
        if (!exitPx && p.carry === 'time3d' && pos.negCarry && (b.t - pos.entryTs) >= 3 * 86400) { exitPx = b.c; reason = '負息3日限期'; }
      }
      if (!exitPx && family === 'H4_EmaTrail' && Number.isFinite(atr[i])) {
        const moveR = pos.side > 0 ? (b.h - pos.entry) / pos.initRisk : (pos.entry - b.l) / pos.initRisk;
        if (moveR >= 1.0) {
          const ns = pos.side > 0 ? b.c - p.trailAtr * atr[i] : b.c + p.trailAtr * atr[i];
          if (pos.side > 0 && ns > pos.sl) pos.sl = ns; if (pos.side < 0 && ns < pos.sl) pos.sl = ns;
        }
        if (!exitPx && p.carry === 'time3d' && pos.negCarry && (b.t - pos.entryTs) >= 3 * 86400) { exitPx = b.c; reason = '負息3日限期'; }
      }
      if (!exitPx && family === 'H4_BB_RSI_MR' && Number.isFinite(sma20[i])) {
        if ((pos.side > 0 && b.c >= sma20[i]) || (pos.side < 0 && b.c <= sma20[i])) { exitPx = b.c; reason = '回中軌止盈'; }
      }
      if (!exitPx && flat) { exitPx = b.c; reason = flat; }
      if (exitPx !== null) {
        let exitTs = b.t;
        if (usesHigher) { if (reason === 'DC出場') exitTs = nextEntryTs; else if (reason.includes('跳空')) exitTs = b.openAt; else exitTs += p.tfSec; }
        const avgPx = (pos.entry + exitPx) / 2;
        const uExit = cm.usdPerUnit(symbol, exitPx, exitTs);
        const gross = (exitPx - pos.entry) * pos.side * uExit * pos.lots;
        const spreadCost = spread * pos.uEntry * pos.lots;
        const slipCost = (pos.entry + exitPx) * slipFrac * uExit * pos.lots;
        const commCost = commPerLot * pos.lots;
        const swap = cm.swapUsd(symbol, pos.side, pos.lots, pos.entryTs, exitTs, avgPx);
        const net = gross - spreadCost - commCost - slipCost + swap;
        const slipStress = (pos.entry + exitPx) * 1e-4 * uExit * pos.lots; // extra 1 bp per side
        trades.push({ symbol, family, entryTs: pos.entryTs, exitTs, side: pos.side, lots: pos.lots, riskUsd: pos.riskUsd, riskPerLot: pos.rpl,
          gross, spread: spreadCost, comm: commCost, slip: slipCost, swap, net, R: pos.riskUsd > 0 ? net / pos.riskUsd : 0,
          Rstress: pos.riskUsd > 0 ? (net - slipStress) / pos.riskUsd : 0, grossR: pos.riskUsd > 0 ? gross / pos.riskUsd : 0,
          gapExcessLossUsd: gapUnits * uExit * pos.lots, reason, entry: pos.entry, exit: exitPx });
        pos = null;
      }
      continue;
    }

    if (!Number.isFinite(atr[i]) || !Number.isFinite(emaS[i])) continue;
    if (isFlatTime(cm, symbol, nextEntryTs, p.intradayOnly)) continue;
    if (p.intradayOnly && hour >= 19) continue;

    let signal = 0; const slDist = p.slAtr * atr[i]; const tpR = p.tpR;
    if (family === 'ORB') {
      if (orbReady && !orbTraded && hour >= orbEnd && hour <= orbEnd + 8) {
        if (b.c > orbHigh && (!p.emaFilter || b.c > emaS[i])) { signal = 1; orbTraded = true; }
        else if (b.c < orbLow && (!p.emaFilter || b.c < emaS[i])) { signal = -1; orbTraded = true; }
      }
    } else if (family === 'EMA_Pullback' || family === 'H4_EmaTrail') {
      if (emaF[i] > emaS[i] && b.l <= emaF[i] && b.c > emaF[i] && b.c > b.o) signal = 1;
      else if (emaF[i] < emaS[i] && b.h >= emaF[i] && b.c < emaF[i] && b.c < b.o) signal = -1;
    } else if (family === 'H4_Donchian') {
      let hi = -Infinity, lo = Infinity; for (let k = i - dcE; k < i; k++) { if (bars[k].h > hi) hi = bars[k].h; if (bars[k].l < lo) lo = bars[k].l; }
      if (b.c > hi) signal = 1; else if (b.c < lo) signal = -1;
    } else if (family === 'H4_BB_RSI_MR' && Number.isFinite(sd20[i]) && Number.isFinite(rsi[i])) {
      const up = sma20[i] + p.bbStd * sd20[i], lo = sma20[i] - p.bbStd * sd20[i];
      if (b.c < lo && rsi[i] < p.rsiLo) signal = 1; else if (b.c > up && rsi[i] > p.rsiHi) signal = -1;
    }
    if (signal === 0) continue;
    if (!p.intradayOnly) {
      if (p.carry === 'v1' && !cm.v1Hold(symbol, signal)) continue;
      if (p.carry === 'posOnly' && cm.negativeCarry(symbol, signal)) continue;
    }
    if (spread / slDist > 0.15) continue;

    const uEntry = cm.usdPerUnit(symbol, nb.o, nextEntryTs);
    const rpl = (slDist + spread) * uEntry + commPerLot;
    let lots;
    if (opts.edgeMode) lots = 1;
    else {
      const target = capital * (riskPct / 100), maxRisk = capital * (maxRiskCap / 100);
      lots = Math.floor((target / rpl) * 100) / 100;
      if (lots < 0.01) { if (0.01 * rpl <= maxRisk) lots = 0.01; else { if (opts.diag) opts.diag.minLotSkips++; continue; } }
      lots = Math.min(lots, lotCap);
    }
    const entry = nb.o;
    pos = { side: signal, entry, entryTs: nextEntryTs, sl: signal > 0 ? entry - slDist : entry + slDist,
      tp: tpR > 0 ? (signal > 0 ? entry + slDist * tpR : entry - slDist * tpR) : null, lots, initRisk: slDist, rpl, riskUsd: lots * rpl, uEntry,
      negCarry: cm.negativeCarry(symbol, signal) };
  }
  return trades;
}

// ---------- grid ----------
const prod = (o) => Object.entries(o).reduce((acc, [k, vs]) => acc.flatMap(a => vs.map(v => ({ ...a, [k]: v }))), [{}]);
export const WL_GRID = {
  H4_Donchian:  prod({ dcEntry: [20, 55], dcExit: [10, 20], slAtr: [2, 3], carry: ['off', 'posOnly', 'time3d'] }),
  H4_EmaTrail:  prod({ ema: ['20/50', '10/30'], slAtr: [1.5, 2], tpR: [3, 0], trailAtr: [1.5, 2.5], carry: ['off', 'posOnly'] }),
  H4_BB_RSI_MR: prod({ bbStd: [2, 2.5], rsi: ['32/68', '25/75'], slAtr: [1.5, 2.5] }),
  EMA_Pullback: prod({ tf: ['H1', 'M15'], ema: ['20/50', '10/30'], slAtr: [1.5, 2], tpR: [1.5, 2, 3] }),
  ORB:          prod({ orbShift: [0, 1], orbLen: [1, 2], tpR: [1.5, 2, 3], emaFilter: [true, false] }),
};
export function expandParams(family, g) {
  const p = { ...g };
  if (g.ema) { const [f, s] = g.ema.split('/').map(Number); p.emaFast = f; p.emaSlow = s; delete p.ema; }
  if (g.rsi) { const [lo, hi] = g.rsi.split('/').map(Number); p.rsiLo = lo; p.rsiHi = hi; delete p.rsi; }
  if (family === 'EMA_Pullback') { p.tfSec = g.tf === 'H1' ? 3600 : 900; delete p.tf; }
  return p;
}
export const paramKey = g => Object.entries(g).map(([k, v]) => `${k}=${v}`).join(',');
/** The page's own engine settings expressed in this grid (to flag where the current whitelist sits). */
export const PAGE_DEFAULT_KEYS = {
  H4_Donchian: 'dcEntry=20,dcExit=10,slAtr=2,carry=posOnly', H4_EmaTrail: 'ema=20/50,slAtr=1.5,tpR=3,trailAtr=1.5,carry=posOnly',
  H4_BB_RSI_MR: 'bbStd=2,rsi=32/68,slAtr=1.5', EMA_Pullback: 'tf=M15,ema=20/50,slAtr=1.5,tpR=2', ORB: 'orbShift=0,orbLen=2,tpR=2,emaFilter=true',
};

/** The page's static-whitelist rule (auditSoloEngines): n>=10, net>0, OOS(2nd half)>0, PF>=1.15, solo DD<=10%. */
export function pageWhitelistRule(trades, capital, midTs) {
  let net = 0, oos = 0, gp = 0, gl = 0, eq = capital, peak = capital, dd = 0;
  for (const t of trades) { net += t.net; if (t.entryTs >= midTs) oos += t.net; if (t.net > 0) gp += t.net; else gl -= t.net; eq += t.net; peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / peak * 100); }
  const pf = gl > 0 ? gp / gl : (gp > 0 ? 99 : 0);
  return { n: trades.length, net, oos, pf, dd, qualified: trades.length >= 10 && net > 0 && oos > 0 && pf >= 1.15 && dd <= 10 };
}

/** Portfolio of fixed-capital trades with a concurrent-risk cap and a realized-equity halt (simplified page rules). */
export function portfolio(trades, capital, { capPct = 2, haltPct = 15, fromTs = -Infinity } = {}) {
  const sel = trades.filter(t => t.entryTs >= fromTs).sort((a, b) => a.entryTs - b.entryTs || a.exitTs - b.exitTs);
  const active = []; let eq = capital, peak = capital, dd = 0, halted = false, taken = 0, skipped = 0; const curve = [];
  const settle = ts => { active.sort((a, b) => a.exitTs - b.exitTs); while (active.length && active[0].exitTs <= ts) { const d = active.shift(); eq += d.net; peak = Math.max(peak, eq); const x = (peak - eq) / peak * 100; dd = Math.max(dd, x); if (x >= haltPct) halted = true; curve.push([d.exitTs, eq]); } };
  for (const t of sel) {
    settle(t.entryTs);
    if (halted) { skipped++; continue; }
    const open = active.reduce((s, a) => s + a.riskUsd, 0); const avail = eq * capPct / 100 - open;
    let tr = t;
    if (t.riskUsd > avail + 1e-9) { const lots = Math.floor((Math.max(0, avail) / t.riskPerLot) * 100) / 100; if (lots < 0.01) { skipped++; continue; } const r = lots / t.lots; tr = { ...t, lots, riskUsd: t.riskUsd * r, net: t.net * r }; }
    active.push(tr); taken++;
  }
  settle(Infinity);
  return { endEq: eq, retPct: (eq / capital - 1) * 100, maxDd: dd, taken, skipped, halted, curve };
}

// ---------- research driver (pure; IO lives in the runner) ----------
import * as G from './research-tw-grid-lab.mjs?v=1';

const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const sdv = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const monthIdx = t => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };

/** Which (family, grid-point) combos can run on a symbol given the timeframes it has. */
export function plansFor(symbol, tfs) {
  const out = [];
  for (const [family, grid] of Object.entries(WL_GRID)) for (const g of grid) {
    const p = expandParams(family, g); const tf = p.tfSec || FAMILY_DEFAULTS[family].tfSec;
    const tfName = tf === 14400 ? 'H4' : tf === 3600 ? 'H1' : 'M15';
    if (!tfs.has(tfName)) continue;
    out.push({ symbol, family, g, p, tfName, key: `${symbol}|${family}|${paramKey(g)}` });
  }
  return out;
}

export function edgeRow(plan, trades, splitTs, months) {
  const T = months.length, m0 = months[0]; const monthly = new Array(T).fill(0);
  const R = [], Ris = [], Roos = [], Rs = []; let gross = 0;
  for (const t of trades) { R.push(t.R); gross += t.grossR; const mi = monthIdx(t.exitTs) - m0; if (mi >= 0 && mi < T) monthly[mi] += t.R; if (t.entryTs < splitTs) Ris.push(t.R); else { Roos.push(t.R); Rs.push(t.Rstress); } }
  const n = R.length, avgR = mean(R), s = sdv(R); const wins = R.filter(x => x > 0), losses = R.filter(x => x <= 0);
  const k = months.findIndex(m => m >= monthIdx(splitTs));
  const sr = a => { const v = sdv(a); return v > 0 ? mean(a) / v : 0; };
  return { key: plan.key, symbol: plan.symbol, family: plan.family, g: plan.g, tf: plan.tfName, n, avgR, t: s > 0 ? avgR / (s / Math.sqrt(n)) : 0,
    pf: losses.length ? wins.reduce((a, b) => a + b, 0) / -losses.reduce((a, b) => a + b, 0) : (wins.length ? 99 : 0),
    isN: Ris.length, isAvgR: mean(Ris), oosN: Roos.length, oosAvgR: mean(Roos), oosStressAvgR: mean(Rs), grossR: n ? gross / n : 0,
    monthly, oosR: Roos, srMonthly: sr(monthly), isSR: sr(monthly.slice(0, k)), oosSR: sr(monthly.slice(k)),
    isEntries: trades.filter(t => t.entryTs < splitTs).map(t => [t.entryTs, t.R]) };
}

/** Page whitelist rule applied to in-sample R trades only (capital-normalised: 1R = riskPct of capital). */
export function ruleOnIs(row, isStart, splitTs, riskPct = 0.5) {
  const mid = isStart + (splitTs - isStart) / 2; let net = 0, oos = 0, gp = 0, gl = 0, eq = 1, peak = 1, dd = 0;
  for (const [ts, r] of row.isEntries) { const u = r * riskPct / 100; net += u; if (ts >= mid) oos += u; if (u > 0) gp += u; else gl -= u; eq += u; peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / peak * 100); }
  const pf = gl > 0 ? gp / gl : (gp > 0 ? 99 : 0);
  return row.isEntries.length >= 10 && net > 0 && oos > 0 && pf >= 1.15 && dd <= 10;
}

function neighboursWl(rows) {
  const by = new Map(rows.map(r => [r.key, r]));
  for (const r of rows) {
    const grid = WL_GRID[r.family]; const nb = [];
    for (const [k, v] of Object.entries(r.g)) {
      const vals = [...new Set(grid.map(x => x[k]))]; const i = vals.indexOf(v);
      for (const j of [i - 1, i + 1]) if (j >= 0 && j < vals.length) { const o = by.get(`${r.symbol}|${r.family}|${paramKey({ ...r.g, [k]: vals[j] })}`); if (o) nb.push(o); }
    }
    r.nbShare = nb.length ? nb.filter(x => x.oosAvgR > 0).length / nb.length : 0; r.nbOos = mean(nb.map(x => x.oosAvgR));
  }
}

export function summarise(rows) {
  const valid = rows.filter(r => r.n >= 30 && r.isN >= 15 && r.oosN >= 10);
  const varSR = sdv(valid.map(r => r.srMonthly)) ** 2;
  for (const r of rows) { const d = G.deflatedSharpe(r.monthly, Math.max(2, valid.length), varSR); r.dsr = d.dsr; r.pOne = 1 - G.normCdf(r.t); }
  const holm = G.holmCount(valid.map(r => r.pOne)); const hk = new Set(holm.survivors.map(i => valid[i].key)); for (const r of rows) r.holm = hk.has(r.key);
  neighboursWl(rows);
  for (const r of rows) {
    r.verdict = (r.n < 30 || r.isN < 15 || r.oosN < 10) ? '樣本不足'
      : r.oosAvgR <= 0 ? (r.isAvgR > 0 ? '過度擬合（樣本內好、樣本外虧）' : '無優勢')
      : (r.oosStressAvgR > 0 && r.nbShare >= 0.6 && r.isAvgR > 0) ? ((r.holm || r.dsr >= 0.95) ? '可能是真的（通過多重比較）' : '有希望但未通過多重比較')
      : '可疑（鄰近參數、壓測或樣本內不穩）';
  }
  return { nValid: valid.length, pbo: G.cscvPbo(valid.map(r => r.monthly)), holm: holm.rejected,
    spearmanAvgR: G.spearman(valid.map(r => r.isAvgR), valid.map(r => r.oosAvgR)), spearmanSR: G.spearman(valid.map(r => r.isSR), valid.map(r => r.oosSR)),
    isPos: valid.filter(r => r.isAvgR > 0).length / Math.max(1, valid.length), oosPos: valid.filter(r => r.oosAvgR > 0).length / Math.max(1, valid.length) };
}

/** Out-of-sample R of a selected set of rows: mean per-trade R and total R per year. */
export function oosOfSet(rows) { const R = rows.flatMap(r => r.oosR || []); return { n: R.length, avgR: mean(R), sumR: R.reduce((a, b) => a + b, 0) }; }

/** Random-selection benchmark: share of random k-subsets of `pool` whose OOS mean R is >= the selected set's. */
export function randomBenchmark(pool, k, target, draws = 2000, seed = 12345) {
  let x = seed; const rnd = () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296; let ge = 0; const vals = [];
  if (k <= 0 || pool.length < k) return { p: NaN, median: NaN };
  for (let d = 0; d < draws; d++) { const idx = new Set(); while (idx.size < k) idx.add(Math.floor(rnd() * pool.length)); const v = oosOfSet([...idx].map(i => pool[i])).avgR; vals.push(v); if (v >= target) ge++; }
  vals.sort((a, b) => a - b); return { p: ge / draws, median: vals[Math.floor(draws / 2)], p90: vals[Math.floor(draws * 0.9)] };
}

export const CURRENT_WHITELIST = [
  { id: 'xbr_h4_dc', symbol: 'BRUSD', family: 'H4_Donchian' }, { id: 'btc_h4_dc', symbol: 'BTCUSD', family: 'H4_Donchian' }, { id: 'xbr_h4_long', symbol: 'BRUSD', family: 'H4_EmaTrail' },
];

/**
 * Full study. bars: Map sym -> { H4?, H1?, M15? } (objects with t,o,h,l,c,openAt). cm: cost model. Returns everything needed for the report.
 * splitTs: selection/holdout boundary. capitals: sizing study.
 */
export async function runWlCore({ bars, cm, splitTs, isStart, capitals = [1000, 2000, 3000, 4000, 5000], onProgress = () => {}, yieldFn = async () => {} }) {
  const syms = [...bars.keys()];
  let t0 = Infinity, t1 = -Infinity; for (const s of syms) for (const tf of Object.keys(bars.get(s))) { const b = bars.get(s)[tf]; if (b?.length) { t0 = Math.min(t0, b[0].t); t1 = Math.max(t1, b.at(-1).t); } }
  const months = []; for (let m = monthIdx(t0); m <= monthIdx(t1); m++) months.push(m);
  const plans = syms.flatMap(s => plansFor(s, new Set(Object.keys(bars.get(s)).filter(k => bars.get(s)[k]?.length >= 60))));
  const rows = []; let done = 0;
  for (const pl of plans) {
    const tr = simulateWl(pl.symbol, pl.family, pl.p, bars.get(pl.symbol)[pl.tfName], cm, { edgeMode: true });
    rows.push(edgeRow(pl, tr, splitTs, months)); done++;
    if (done % 10 === 0) { onProgress(done, plans.length); await yieldFn(); }
  }
  const byFamily = {}; for (const r of rows) (byFamily[r.family] ||= []).push(r);
  const summary = { ALL: summarise(rows) }; for (const [f, rs] of Object.entries(byFamily)) summary[f] = summarise(rs);
  // re-run summarise on ALL last so per-row DSR/Holm/verdict reflect the whole family of trials
  summary.ALL = summarise(rows);

  // ---- walk-forward whitelist procedures ----
  const isDefault = r => paramKey(r.g) === PAGE_DEFAULT_KEYS[r.family] || (r.family === 'EMA_Pullback' && paramKey(r.g) === 'tf=H1,ema=20/50,slAtr=1.5,tpR=2' && !bars.get(r.symbol).M15);
  const defaults = rows.filter(isDefault);
  const selA = defaults.filter(r => ruleOnIs(r, isStart, splitTs));
  const bestPer = new Map();
  for (const r of rows) { if (r.isN < 20) continue; const k = `${r.symbol}|${r.family}`; const b = bestPer.get(k); if (!b || r.isAvgR > b.isAvgR) bestPer.set(k, r); }
  const selB = [...bestPer.values()].filter(r => ruleOnIs(r, isStart, splitTs));
  const current = CURRENT_WHITELIST.map(c => defaults.find(r => r.symbol === c.symbol && r.family === c.family)).filter(Boolean);
  const pool = defaults.filter(r => r.oosN > 0);
  const wf = {
    A: { name: '頁面規則＋頁面預設參數（只用樣本內挑）', rows: selA, oos: oosOfSet(selA), bench: randomBenchmark(pool, selA.length, oosOfSet(selA).avgR) },
    B: { name: '每檔每招挑樣本內最佳參數＋頁面規則', rows: selB, oos: oosOfSet(selB), bench: randomBenchmark(pool, selB.length, oosOfSet(selB).avgR) },
    CUR: { name: '目前 v1.2 白名單（3 個引擎）', rows: current, oos: oosOfSet(current) },
    ALLDEF: { name: '全部預設引擎不挑', rows: pool, oos: oosOfSet(pool) },
  };

  // ---- capital study (real sizing, 0.5% risk, 2% concurrent cap, 15% halt) ----
  const sizing = {};
  for (const [k, set] of Object.entries({ A: selA, B: selB, CUR: current })) {
    sizing[k] = [];
    for (const cap of capitals) {
      const diag = { minLotSkips: 0 }; const all = [];
      for (const r of set) { const pl = plans.find(p => p.key === r.key); all.push(...simulateWl(pl.symbol, pl.family, pl.p, bars.get(pl.symbol)[pl.tfName], cm, { capital: cap, diag })); }
      const full = portfolio(all, cap), oos = portfolio(all, cap, { fromTs: splitTs });
      sizing[k].push({ capital: cap, fullRet: full.retPct, fullDD: full.maxDd, oosRet: oos.retPct, oosDD: oos.maxDd, taken: full.taken, skipped: full.skipped, minLotSkips: diag.minLotSkips, halted: full.halted });
    }
  }
  return { rows, summary, wf, sizing, months, t0, t1, nPlans: plans.length };
}
