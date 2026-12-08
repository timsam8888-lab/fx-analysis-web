/**
 * Pure Technical Price-Action Core Engine (Zero-Repaint, Strictly Causal)
 *
 * Implements LLM Council Verdict + User Grill-Me Alignment (CP-PA-01):
 *   1. ATR(14) / Total Friction Cost feasibility gate across M5 / M15 / H1
 *   2. Two strictly causal, zero-repaint mathematical primitives:
 *        - `squeeze_break`: Volatility compression (N-bar range <= k * ATR14) + confirmation close breakout
 *        - `spring_sweep` : Liquidity sweep / false breakdown (intrabar break below N-bar low + close back above)
 *   3. Chronological portfolio simulation with real MT5 Pro costs (spread + $6/lot comm + 1bps/side slip + swap),
 *      0.01 min-lot enforcement, 70/30 In-Sample / Out-of-Sample split, and 2x slippage stress test.
 */

export const PA_SYMBOLS = ['XAUUSD', 'BRUSD', 'XTIUSD', 'BTCUSD'];

export const PA_SPECS = {
  XAUUSD: { label: 'XAU/USD', units: 100,  digits: 2, spread: 0.25, commPerLot: 6, longSwap: -52.973, shortSwap: 28.89,   tripleDay: 3, swapMode: 'points' },
  BRUSD:  { label: 'XBR/USD', units: 1000, digits: 3, spread: 0.04, commPerLot: 6, longSwap: 49.848,  shortSwap: -136.563, tripleDay: 3, swapMode: 'points' },
  XTIUSD: { label: 'XTI/USD', units: 1000, digits: 3, spread: 0.04, commPerLot: 6, longSwap: 19.752,  shortSwap: -59.535,  tripleDay: 3, swapMode: 'points' },
  BTCUSD: { label: 'BTC/USD', units: 1,    digits: 2, spread: 25.0, commPerLot: 6, longAnnualPct: -15.5, shortAnnualPct: 2.0, tripleDay: 5, swapMode: 'pct_current' },
};

export const DEFAULT_PA_RULES = Object.freeze({
  lookbackN: 12,        // Prior N completed bars for range / swing high-low
  squeezeAtrMult: 2.5,  // Compression threshold: boxRange <= 2.5 * ATR(14)
  slAtrMult: 1.5,       // Initial protective SL = 1.5 * ATR(14)
  tpAtrMult: 2.5,       // Initial TP = 2.5 * ATR(14)
  enableSqueeze: true,
  enableSpring: true,
  allowShort: true,
});

/**
 * Strictly causal Wilder ATR(14) array (same length as bars; null for index < 14).
 */
export function calcWilderAtr(bars, period = 14) {
  const n = bars.length;
  const atr = new Array(n).fill(null);
  if (n <= period) return atr;
  const tr = new Array(n);
  tr[0] = bars[0][2] - bars[0][3];
  for (let i = 1; i < n; i++) {
    const [, , h, l] = bars[i];
    const pc = bars[i - 1][4];
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  atr[period] = sum / period;
  for (let i = period + 1; i < n; i++) {
    atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
  }
  return atr;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * LLM Council #1 Gate: Evaluates ATR(14) / Total Round-Turn Friction Cost.
 * Ratio < 8: structurally unviable; 8..15: tight; >= 15: passes physical friction gate.
 */
export function evaluateAtrCostGate(bars, symbol, tfLabel, opts = {}) {
  const spec = PA_SPECS[symbol];
  if (!spec || !bars || bars.length < 30) {
    return { symbol, tfLabel, barsCount: bars?.length || 0, days: 0, medianAtr: 0, totalCostPx: 0, ratio: 0, status: 'nodata' };
  }
  const slipBpsRT = opts.slipBpsRT ?? 2.0; // 1 bps/side = 2 bps round-turn
  const atrArr = calcWilderAtr(bars, 14);
  const validAtr = [];
  const closes = [];
  for (let i = 14; i < bars.length; i++) {
    if (atrArr[i] > 0) {
      validAtr.push(atrArr[i]);
      closes.push(bars[i][4]);
    }
  }
  const medAtr = median(validAtr);
  const medClose = median(closes);
  const spreadPx = spec.spread;
  const commPx = spec.commPerLot / spec.units;
  const slipPx = medClose * (slipBpsRT / 10000);
  const totalCostPx = spreadPx + commPx + slipPx;
  const ratio = totalCostPx > 0 ? medAtr / totalCostPx : 0;
  const days = (bars.at(-1)[0] - bars[0][0]) / 86400;
  const status = ratio >= 15 ? 'pass' : (ratio >= 8 ? 'tight' : 'fail');
  return {
    symbol,
    label: spec.label,
    tfLabel,
    barsCount: bars.length,
    days,
    medianAtr: medAtr,
    spreadPx,
    commPx,
    slipPx,
    totalCostPx,
    ratio,
    status,
  };
}

/**
 * Strictly causal, zero-repaint signal detector for:
 *   1) `squeeze_break`: Volatility compression + confirmation close breakout
 *   2) `spring_sweep` : Liquidity sweep / false breakdown reversal (破底翻 / 假突破翻空)
 * Every signal confirmed at bar `i` close executes at bar `i + 1` open.
 */
export function detectPriceActionSignals(bars, rules = DEFAULT_PA_RULES) {
  const N = rules.lookbackN ?? 12;
  const k = rules.squeezeAtrMult ?? 2.5;
  const slMult = rules.slAtrMult ?? 1.5;
  const tpMult = rules.tpAtrMult ?? 2.5;
  const enableSqueeze = rules.enableSqueeze ?? true;
  const enableSpring = rules.enableSpring ?? true;
  const allowShort = rules.allowShort ?? true;

  const signals = [];
  const n = bars.length;
  const startIdx = Math.max(15, N + 1);
  if (n <= startIdx + 1) return signals;

  const atr = calcWilderAtr(bars, 14);

  for (let i = startIdx; i < n - 1; i++) {
    const aPrev = atr[i - 1];
    const aCur = atr[i];
    if (!(aPrev > 0 && aCur > 0)) continue;

    // Prior N completed bars strictly excluding bar i: [i - N .. i - 1]
    let boxHigh = -Infinity;
    let boxLow = Infinity;
    for (let j = i - N; j < i; j++) {
      if (bars[j][2] > boxHigh) boxHigh = bars[j][2];
      if (bars[j][3] < boxLow) boxLow = bars[j][3];
    }
    const boxRange = boxHigh - boxLow;
    const [, o, h, l, c] = bars[i];
    const nextBar = bars[i + 1];
    const entryTime = nextBar[0];
    const entryOpen = nextBar[1];

    let pattern = null;
    let side = 0;

    // 1. Volatility Compression + Range Breakout (captures consolidation / triangle / wedge compression)
    if (enableSqueeze && boxRange > 0 && boxRange <= k * aPrev) {
      if (c > boxHigh && c > o) {
        pattern = 'squeeze_break';
        side = 1;
      } else if (allowShort && c < boxLow && c < o) {
        pattern = 'squeeze_break';
        side = -1;
      }
    }

    // 2. False Breakdown Reversal / Spring (破底翻 / 假突破翻空)
    if (!pattern && enableSpring && boxRange > 0) {
      if (l < boxLow && c > boxLow && c > o) {
        pattern = 'spring_sweep';
        side = 1;
      } else if (allowShort && h > boxHigh && c < boxHigh && c < o) {
        pattern = 'spring_sweep';
        side = -1;
      }
    }

    if (!pattern || side === 0) continue;

    const slDist = slMult * aCur;
    const tpDist = tpMult * aCur;
    const sl = side > 0 ? entryOpen - slDist : entryOpen + slDist;
    const tp = side > 0 ? entryOpen + tpDist : entryOpen - tpDist;
    if (!(sl > 0 && tp > 0)) continue;

    signals.push({
      pattern,
      patternLabel: pattern === 'squeeze_break' ? '壓縮突破' : '破底翻',
      side,
      signalIdx: i,
      entryIdx: i + 1,
      entryTime,
      entryOpen,
      sl,
      tp,
      atr14: aCur,
    });
  }
  return signals;
}

function countRolloverDays(entryTime, exitTime, tripleDay) {
  if (!(exitTime > entryTime)) return 0;
  const rolloverOffset = 22 * 3600; // 22:00 UTC
  let r = Math.floor((entryTime - rolloverOffset) / 86400) * 86400 + rolloverOffset + 86400;
  let days = 0;
  while (r <= exitTime) {
    const wd = new Date(r * 1000).getUTCDay();
    if (wd !== 6 && wd !== 0) {
      days += (wd === tripleDay ? 3 : 1);
    }
    r += 86400;
  }
  return days;
}

function calcSwapUsd(spec, side, lots, entryTime, exitTime, exitPx) {
  const swapDays = countRolloverDays(entryTime, exitTime, spec.tripleDay);
  if (swapDays <= 0) return { swapDays: 0, swapUsd: 0 };
  if (spec.swapMode === 'pct_current') {
    const pct = side > 0 ? spec.longAnnualPct : spec.shortAnnualPct;
    return { swapDays, swapUsd: exitPx * spec.units * (pct / 100) / 360 * lots * swapDays };
  }
  const rate = side > 0 ? spec.longSwap : spec.shortSwap;
  return { swapDays, swapUsd: rate * lots * swapDays };
}

/**
 * Simulates a single contiguous segment [startTime, endTime] chronologically across selected symbols.
 */
function runSegmentSimulation(barsBySym, signalsBySym, opts, startTime, endTime) {
  const capital = opts.capital ?? 3000;
  const riskPct = opts.riskPct ?? 1.0;
  const maxOpenPos = opts.maxOpenPos ?? 2;
  const maxTotalRiskPct = opts.maxTotalRiskPct ?? 2.0;
  const minLot = 0.01;
  const maxLot = opts.maxLot ?? 0.50;
  const slipBpsRT = opts.slipBpsRT ?? 2.0;
  const includeSwap = opts.includeSwap ?? true;
  const maxHoldBars = opts.maxHoldBars ?? 48;

  // Build unified sorted bar timeline
  const barIdxBySym = new Map();
  const sigMapBySym = new Map();
  const timeSet = new Set();

  for (const [sym, bars] of barsBySym) {
    const idxMap = new Map();
    for (let i = 0; i < bars.length; i++) {
      const t = bars[i][0];
      if (t >= startTime && t <= endTime) {
        idxMap.set(t, i);
        timeSet.add(t);
      }
    }
    barIdxBySym.set(sym, idxMap);
    const sMap = new Map();
    for (const s of (signalsBySym.get(sym) || [])) {
      if (s.entryTime >= startTime && s.entryTime <= endTime) sMap.set(s.entryTime, s);
    }
    sigMapBySym.set(sym, sMap);
  }

  const timeline = [...timeSet].sort((a, b) => a - b);
  let balance = capital;
  let peakEquity = capital;
  let maxDdPct = 0;
  const openPos = [];
  const trades = [];
  const equityCurve = [{ time: startTime, equity: capital }];
  let minLotSkips = 0;
  let maxPosSkips = 0;
  const perSym = new Map();
  for (const sym of barsBySym.keys()) {
    perSym.set(sym, { sym, label: PA_SPECS[sym].label, trades: 0, wins: 0, minLotSkips: 0, gross: 0, spread: 0, comm: 0, slip: 0, swap: 0, net: 0 });
  }

  const closeTrade = (pos, exitPx, exitTime, reason) => {
    const spec = PA_SPECS[pos.sym];
    const grossUsd = (exitPx - pos.entry) * pos.side * spec.units * pos.lots;
    const spreadUsd = spec.spread * spec.units * pos.lots;
    const commUsd = spec.commPerLot * pos.lots;
    const slipUsd = ((pos.entry + exitPx) / 2) * (slipBpsRT / 10000) * spec.units * pos.lots;
    const { swapDays, swapUsd } = includeSwap
      ? calcSwapUsd(spec, pos.side, pos.lots, pos.entryTime, exitTime, exitPx)
      : { swapDays: 0, swapUsd: 0 };
    const netUsd = grossUsd - spreadUsd - commUsd - slipUsd + swapUsd;
    const rMult = pos.plannedRiskUsd > 0 ? netUsd / pos.plannedRiskUsd : 0;
    balance += netUsd;

    const tr = {
      id: trades.length + 1,
      sym: pos.sym,
      label: spec.label,
      pattern: pos.pattern,
      patternLabel: pos.patternLabel,
      side: pos.side,
      lots: pos.lots,
      entry: pos.entry,
      exit: exitPx,
      sl: pos.sl,
      tp: pos.tp,
      entryTime: pos.entryTime,
      exitTime,
      reason,
      grossUsd,
      spreadUsd,
      commUsd,
      slipUsd,
      swapUsd,
      swapDays,
      netUsd,
      rMult,
      balanceAfter: balance,
    };
    trades.push(tr);
    const st = perSym.get(pos.sym);
    if (st) {
      st.trades++;
      if (netUsd > 0) st.wins++;
      st.gross += grossUsd;
      st.spread += spreadUsd;
      st.comm += commUsd;
      st.slip += slipUsd;
      st.swap += swapUsd;
      st.net += netUsd;
    }
  };

  for (let ti = 0; ti < timeline.length; ti++) {
    const t = timeline[ti];

    // 1. Check bar-open gap SL/TP on EXISTING open positions
    for (let pi = openPos.length - 1; pi >= 0; pi--) {
      const pos = openPos[pi];
      const idx = barIdxBySym.get(pos.sym)?.get(t);
      if (idx == null) continue;
      const [, o] = barsBySym.get(pos.sym)[idx];
      if (pos.side > 0 ? o <= pos.sl : o >= pos.sl) {
        closeTrade(pos, o, t, '停損(跳空)');
        openPos.splice(pi, 1);
        continue;
      }
      if (pos.side > 0 ? o >= pos.tp : o <= pos.tp) {
        closeTrade(pos, o, t, '止盈(跳空)');
        openPos.splice(pi, 1);
      }
    }

    // 2. Open new entries at bar `t` open
    for (const [sym, sMap] of sigMapBySym) {
      const sig = sMap.get(t);
      if (!sig) continue;
      if (openPos.some(p => p.sym === sym)) continue;
      if (openPos.length >= maxOpenPos) {
        maxPosSkips++;
        continue;
      }
      const spec = PA_SPECS[sym];
      const slDist = Math.abs(sig.entryOpen - sig.sl);
      const slRiskPerLot =
        slDist * spec.units +
        spec.spread * spec.units +
        spec.commPerLot +
        ((sig.entryOpen + sig.sl) / 2) * (slipBpsRT / 10000) * spec.units;
      if (!(slRiskPerLot > 0)) continue;

      const eqNow = Math.max(0, balance + openPos.reduce((s, p) => s + (p.lastPx - p.entry) * p.side * PA_SPECS[p.sym].units * p.lots, 0));
      const usedRisk = openPos.reduce((s, p) => s + p.plannedRiskUsd, 0);
      const remBudget = Math.max(0, eqNow * (maxTotalRiskPct / 100) - usedRisk);
      const targetRisk = Math.min(eqNow * (riskPct / 100), remBudget);
      const minLotRisk = minLot * slRiskPerLot;

      if (minLotRisk > targetRisk + 1e-9) {
        minLotSkips++;
        perSym.get(sym).minLotSkips++;
        continue;
      }

      const rawLots = targetRisk / slRiskPerLot;
      const lots = Number(Math.max(minLot, Math.min(maxLot, Math.floor(rawLots * 100 + 1e-9) / 100)).toFixed(2));
      openPos.push({
        sym,
        pattern: sig.pattern,
        patternLabel: sig.patternLabel,
        side: sig.side,
        lots,
        entry: sig.entryOpen,
        sl: sig.sl,
        tp: sig.tp,
        entryTime: t,
        plannedRiskUsd: lots * slRiskPerLot,
        barsHeld: 0,
        lastPx: sig.entryOpen,
      });
    }

    // 3. Check intrabar SL/TP and maxHold on ALL open positions (including newly entered on bar `t`)
    for (let pi = openPos.length - 1; pi >= 0; pi--) {
      const pos = openPos[pi];
      const idx = barIdxBySym.get(pos.sym)?.get(t);
      if (idx == null) continue;
      const [, , h, l, c] = barsBySym.get(pos.sym)[idx];
      pos.barsHeld++;
      pos.lastPx = c;

      // Conservative: check intrabar SL before TP
      if (pos.side > 0 ? l <= pos.sl : h >= pos.sl) {
        closeTrade(pos, pos.sl, t, '停損 SL');
        openPos.splice(pi, 1);
        continue;
      }
      if (pos.side > 0 ? h >= pos.tp : l <= pos.tp) {
        closeTrade(pos, pos.tp, t, '止盈 TP');
        openPos.splice(pi, 1);
        continue;
      }
      if (maxHoldBars > 0 && pos.barsHeld >= maxHoldBars) {
        closeTrade(pos, c, t, `持倉超時(${maxHoldBars}棒)`);
        openPos.splice(pi, 1);
      }
    }

    // 4. Track MTM equity & DD
    let upnl = 0;
    for (const p of openPos) {
      const spec = PA_SPECS[p.sym];
      upnl += (p.lastPx - p.entry) * p.side * spec.units * p.lots - spec.spread * spec.units * p.lots - spec.commPerLot * p.lots;
    }
    const eq = balance + upnl;
    if (eq > peakEquity) peakEquity = eq;
    const dd = peakEquity > 0 ? ((peakEquity - eq) / peakEquity) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;
    if (ti % Math.max(1, Math.floor(timeline.length / 400)) === 0 || ti === timeline.length - 1) {
      equityCurve.push({ time: t, equity: Number(eq.toFixed(2)) });
    }
  }

  const finalEquity = balance + openPos.reduce((s, p) => {
    const spec = PA_SPECS[p.sym];
    return s + (p.lastPx - p.entry) * p.side * spec.units * p.lots - spec.spread * spec.units * p.lots - spec.commPerLot * p.lots;
  }, 0);
  const returnPct = capital > 0 ? ((finalEquity - capital) / capital) * 100 : 0;
  const days = Math.max(1, (endTime - startTime) / 86400);
  const annPct = (1 + returnPct / 100) > 0 ? (Math.pow(1 + returnPct / 100, 365 / days) - 1) * 100 : -100;
  const calmar = maxDdPct > 0 ? annPct / maxDdPct : 0;
  const wins = trades.filter(t => t.netUsd > 0);
  const losses = trades.filter(t => t.netUsd <= 0);
  const winRate = trades.length ? (wins.length / trades.length) * 100 : 0;
  const grossWin = wins.reduce((s, t) => s + t.netUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netUsd, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0);
  const avgR = trades.length ? trades.reduce((s, t) => s + t.rMult, 0) / trades.length : 0;
  const totalCostUsd = trades.reduce((s, t) => s + t.spreadUsd + t.commUsd + t.slipUsd - t.swapUsd, 0);
  const monthlyTrades = trades.length / (days / 30.4375);

  return {
    capital,
    finalBalance: balance,
    finalEquity,
    returnPct,
    annPct,
    maxDdPct,
    calmar,
    days,
    tradesCount: trades.length,
    openCount: openPos.length,
    monthlyTrades,
    winRate,
    profitFactor,
    avgR,
    totalCostUsd,
    minLotSkips,
    maxPosSkips,
    perSym: [...perSym.values()],
    trades,
    equityCurve,
  };
}

/**
 * Normalizes bars returned by replayStrategyBars ({ t, o, h, l, c, v }) or raw M5 tuples into [t, o, h, l, c, v].
 */
export function normalizeToOhlcTuples(bars) {
  if (!Array.isArray(bars) || !bars.length) return [];
  if (Array.isArray(bars[0])) return bars;
  return bars.map(b => [b.t, b.o, b.h, b.l, b.c, b.v || 0]);
}

/**
 * Full Price-Action Evaluation:
 *   - Optionally enforces `minAtrCostRatio` gate (evaluated strictly on the first 70% training slice to avoid OOS leakage)
 *   - Runs Full Span, 70% In-Sample, 30% Out-of-Sample, AND 30% OOS under 2x Slippage Stress!
 */
export function runPriceActionEvaluation(barsBySym, opts = {}, rules = DEFAULT_PA_RULES) {
  const minAtrCostRatio = opts.minAtrCostRatio ?? 0;
  const validSyms = new Map();
  const excludedByCostGate = [];
  const signalsBySym = new Map();
  let minStart = Infinity;
  let maxEnd = -Infinity;

  for (const [sym, rawBars] of barsBySym) {
    const bars = normalizeToOhlcTuples(rawBars);
    if (!PA_SPECS[sym] || bars.length < 30) continue;
    if (minAtrCostRatio > 0) {
      // Evaluate ATR/Cost gate strictly on first 70% training bars (no OOS leakage)
      const trainCut = Math.max(30, Math.floor(bars.length * 0.70));
      const gate = evaluateAtrCostGate(bars.slice(0, trainCut), sym, opts.tfLabel || '', { slipBpsRT: opts.slipBpsRT ?? 2.0 });
      if (gate.ratio < minAtrCostRatio) {
        excludedByCostGate.push({ sym, ratio: gate.ratio });
        continue;
      }
    }
    validSyms.set(sym, bars);
    signalsBySym.set(sym, detectPriceActionSignals(bars, rules));
    if (bars[0][0] < minStart) minStart = bars[0][0];
    if (bars.at(-1)[0] > maxEnd) maxEnd = bars.at(-1)[0];
  }
  if (!validSyms.size || !(maxEnd > minStart)) {
    return { empty: true, excludedByCostGate };
  }

  const splitTime = minStart + Math.floor((maxEnd - minStart) * 0.70);
  const full = runSegmentSimulation(validSyms, signalsBySym, opts, minStart, maxEnd);
  const inSample = runSegmentSimulation(validSyms, signalsBySym, opts, minStart, splitTime);
  const outOfSample = runSegmentSimulation(validSyms, signalsBySym, opts, splitTime, maxEnd);
  const oosStress2x = runSegmentSimulation(
    validSyms,
    signalsBySym,
    { ...opts, slipBpsRT: (opts.slipBpsRT ?? 2.0) * 2 },
    splitTime,
    maxEnd
  );

  return { empty: false, excludedByCostGate, startTime: minStart, splitTime, endTime: maxEnd, full, inSample, outOfSample, oosStress2x };
}
