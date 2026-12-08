/**
 * Taiwan-Stock Structure & Floor-Reversion Engine for FX / Commodities / Crypto (H1 / H4)
 *
 * Ported from timsam8888-lab/taiwan-stock-analysis (workbench/historical.mjs)
 * with Superpowers + LLM Council + User-Approved Specs (1A / 2A / 3A):
 *   - 1A: Structural SL (pullback_long -> L, bounce_short -> H, floor_long -> 2*ATR)
 *         + dynamic lot sizing at 2% account risk (0.01 min lot, skip if 0.01 lot exceeds budget)
 *   - 2A: First-Pullback / First-Bounce Only per trend cycle (resets only when structure breaks)
 *   - 3A: Close-based MA5 exit (pullback_long: C < MA5; bounce_short: C > MA5; floor_long: C >= MA5)
 *   - Floor Stock (地板股): Close < Open (red/down bar) + Volume >= 2x 20-bar avg + Close <= BB(20, 2σ)
 *   - Strictly causal (zero repaint): pivots confirmed at k = i - 2 (5 left, 2 right); signals at bar i close
 *     execute at bar i + 1 open, with same-bar entry SL checked on bar i + 1.
 */

import {
  PA_SYMBOLS,
  PA_SPECS,
  calcWilderAtr,
  normalizeToOhlcTuples,
} from './price-action-core.mjs?v=20261207pa2';

export { PA_SYMBOLS, PA_SPECS, normalizeToOhlcTuples };

export const DEFAULT_TW_RULES = Object.freeze({
  enablePullbackLong: true,
  enableBounceShort: true,
  enableFloorLong: true,
  scaleMode: 'atr',       // 'atr' (recommended for H1/H4 FX/CFD) | 'raw_tw_pct' (original 3%/1% comparison)
  pullbackAtrMult: 1.0,   // min pullback depth from H (or bounce from L) in ATR mode
  confirmAtrMult: 0.4,    // min signal bar close-to-close move in ATR mode
  floorSlAtrMult: 2.0,    // floor_long protective SL = entry - 2.0 * ATR(14)
  floorVolMult: 2.0,      // floor_long volume >= 2.0 * avg(prev 20 bars)
  floorVolWindow: 20,     // 20-bar window avoids H1 5-bar session-open bias
  trendVolMult: 1.3,      // pullback/bounce volume >= 1.3 * prev bar volume
  bbPeriod: 20,
  bbStdMult: 2.0,
  maxPivotAge: 30,
  firstPullbackOnly: true, // 2A: only first pullback/bounce per confirmed trend cycle
});

function calcSma(bars, period) {
  const n = bars.length;
  const out = new Array(n).fill(null);
  if (n < period) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += bars[i][4];
    if (i >= period) sum -= bars[i - period][4];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function calcBbLower(bars, period = 20, stdMult = 2.0) {
  const n = bars.length;
  const out = new Array(n).fill(null);
  if (n < period) return out;
  for (let i = period - 1; i < n; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j][4];
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = bars[j][4] - mean;
      varSum += d * d;
    }
    out[i] = mean - stdMult * Math.sqrt(varSum / period);
  }
  return out;
}

function calcAvgVolPrev(bars, window = 20) {
  const n = bars.length;
  const out = new Array(n).fill(null);
  if (n <= window) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (i >= window) out[i] = sum / window;
    sum += (bars[i][5] || 0);
    if (i >= window) sum -= (bars[i - window][5] || 0);
  }
  return out;
}

/**
 * Strictly causal signal & indicator precomputation for a single symbol.
 * Returns { signals, ma5, atr } where signals are confirmed at bar `i` close
 * and meant to execute at bar `i + 1` open.
 */
export function detectTwStructureSignals(bars, rules = DEFAULT_TW_RULES) {
  const cfg = { ...DEFAULT_TW_RULES, ...rules };
  const n = bars.length;
  const atr = calcWilderAtr(bars, 14);
  const ma5 = calcSma(bars, 5);
  const ma20 = calcSma(bars, 20);
  const ma60 = calcSma(bars, 60);
  const bbLower = calcBbLower(bars, cfg.bbPeriod, cfg.bbStdMult);
  const avgVol = calcAvgVolPrev(bars, cfg.floorVolWindow);

  const signals = [];
  const points = []; // rolling last 4 alternating pivots: { high, value, k }

  // 2A Regime state machine: at most 1 pullback_long per bull cycle, 1 bounce_short per bear cycle
  let bullCycleUsed = false;
  let activeBullL = null;
  let bearCycleUsed = false;
  let activeBearH = null;

  for (let i = 0; i < n; i++) {
    const b = bars[i];
    const [t, o, h, l, c, v = 0] = b;

    // 1. Causal pivot confirmation at k = i - 2 (5 bars left, 2 bars right -> zero lookahead)
    if (i >= 7) {
      const k = i - 2;
      let maxH = -Infinity;
      let minL = Infinity;
      for (let j = i - 7; j <= i; j++) {
        if (bars[j][2] > maxH) maxH = bars[j][2];
        if (bars[j][3] < minL) minL = bars[j][3];
      }
      const isHigh = bars[k][2] === maxH;
      const isLow = bars[k][3] === minL;
      if (isHigh !== isLow) {
        const value = isHigh ? bars[k][2] : bars[k][3];
        const last = points.at(-1);
        const point = { high: isHigh, value, k };
        if (!last || last.high !== isHigh) {
          points.push(point);
          if (points.length > 4) points.shift();
        } else if (isHigh ? value >= last.value : value <= last.value) {
          points[points.length - 1] = point;
        }
      }
    }

    // 2. Check 2A cycle reset conditions on bar close
    if (bullCycleUsed && activeBullL != null && c < activeBullL) {
      bullCycleUsed = false;
      activeBullL = null;
    }
    if (bearCycleUsed && activeBearH != null && c > activeBearH) {
      bearCycleUsed = false;
      activeBearH = null;
    }

    // Also reset opposite cycle if new opposite confirmed trend structure appears
    if (points.length === 4) {
      const [a, f, d, e] = points;
      if (e.high && e.value > f.value && d.value > a.value) {
        // Confirmed HH + HL
        bearCycleUsed = false;
        activeBearH = null;
        if (bullCycleUsed && activeBullL != null && d.value > activeBullL) {
          activeBullL = d.value; // trail structural bull floor as higher lows form
        }
      } else if (!e.high && e.value < f.value && d.value < a.value) {
        // Confirmed LL + LH
        bullCycleUsed = false;
        activeBullL = null;
        if (bearCycleUsed && activeBearH != null && d.value < activeBearH) {
          activeBearH = d.value;
        }
      }
    }

    // Signal must have a next bar to execute at bar[i+1].open
    if (i >= n - 1) continue;
    const curAtr = atr[i];
    if (!curAtr || curAtr <= 0) continue;

    let firedTrend = false;

    // 3. Trend-Pullback / Bounce (回後買上漲 / 彈後空下跌)
    if (i >= 60 && points.length === 4 && ma20[i] != null && ma60[i] != null) {
      const [a, f, d, e] = points;
      const isLong = e.high;
      const prev = bars[i - 1];
      const prev2 = bars[i - 2];
      const prevV = prev[5] || 0;
      const volOk = prevV > 0 ? (v / prevV >= cfg.trendVolMult) : true;

      if (i - e.k <= cfg.maxPivotAge && i - e.k >= 2 && volOk) {
        const H = isLong ? e.value : d.value;
        const L = isLong ? d.value : e.value;
        const body = c - o;
        const gain = (c - prev[4]) / Math.max(1e-9, prev[4]);

        if (isLong && cfg.enablePullbackLong && (!cfg.firstPullbackOnly || !bullCycleUsed)) {
          const isHHHL = H > f.value && L > a.value;
          if (isHHHL && c > prev[2] && prev[4] < H && prev[4] <= prev2[4] && body > 0 && (h - c) <= 1.2 * body && c > ma20[i] && ma20[i] > ma60[i]) {
            let brokeL = false;
            let minSwingL = Infinity;
            for (let j = e.k + 1; j <= i; j++) {
              if (bars[j][4] < L) { brokeL = true; break; }
              if (bars[j][3] < minSwingL) minSwingL = bars[j][3];
            }
            const depthOk = cfg.scaleMode === 'raw_tw_pct'
              ? ((H - minSwingL) / H >= 0.03)
              : ((H - minSwingL) >= cfg.pullbackAtrMult * curAtr);
            const moveOk = cfg.scaleMode === 'raw_tw_pct'
              ? (gain >= 0.01)
              : ((c - prev[4]) >= cfg.confirmAtrMult * curAtr);

            if (!brokeL && depthOk && moveOk && c > L) {
              signals.push({
                barIndex: i,
                execIndex: i + 1,
                signalTime: t,
                execTime: bars[i + 1][0],
                pattern: 'pullback_long',
                patternLabel: '回後買上漲',
                side: 1,
                slPrice: L,
                atr: curAtr,
                structH: H,
                structL: L,
              });
              bullCycleUsed = true;
              activeBullL = L;
              firedTrend = true;
            }
          }
        } else if (!isLong && cfg.enableBounceShort && (!cfg.firstPullbackOnly || !bearCycleUsed)) {
          const isLLLH = L < f.value && H < a.value;
          if (isLLLH && c < prev[3] && prev[4] > L && prev[4] >= prev2[4] && body < 0 && (c - l) <= 1.2 * (-body) && c < ma20[i] && ma20[i] < ma60[i]) {
            let brokeH = false;
            let maxSwingH = -Infinity;
            for (let j = e.k + 1; j <= i; j++) {
              if (bars[j][4] > H) { brokeH = true; break; }
              if (bars[j][2] > maxSwingH) maxSwingH = bars[j][2];
            }
            const depthOk = cfg.scaleMode === 'raw_tw_pct'
              ? ((maxSwingH - L) / L >= 0.03)
              : ((maxSwingH - L) >= cfg.pullbackAtrMult * curAtr);
            const moveOk = cfg.scaleMode === 'raw_tw_pct'
              ? (-gain >= 0.01)
              : ((prev[4] - c) >= cfg.confirmAtrMult * curAtr);

            if (!brokeH && depthOk && moveOk && c < H) {
              signals.push({
                barIndex: i,
                execIndex: i + 1,
                signalTime: t,
                execTime: bars[i + 1][0],
                pattern: 'bounce_short',
                patternLabel: '彈後空下跌',
                side: -1,
                slPrice: H,
                atr: curAtr,
                structH: H,
                structL: L,
              });
              bearCycleUsed = true;
              activeBearH = H;
              firedTrend = true;
            }
          }
        }
      }
    }

    // 4. Floor Stock (地板股): Close < Open (紅K/跌K) + Volume >= 2x avg + Close <= BB Lower
    if (!firedTrend && cfg.enableFloorLong && bbLower[i] != null && avgVol[i] != null && avgVol[i] > 0) {
      if (c < o && c <= bbLower[i] && v >= cfg.floorVolMult * avgVol[i]) {
        signals.push({
          barIndex: i,
          execIndex: i + 1,
          signalTime: t,
          execTime: bars[i + 1][0],
          pattern: 'floor_long',
          patternLabel: '地板股',
          side: 1,
          slPrice: null, // set relative to execution open: entryOpen - floorSlAtrMult * curAtr
          slAtrDist: cfg.floorSlAtrMult * curAtr,
          atr: curAtr,
        });
      }
    }
  }

  return { signals, ma5, atr };
}

function calcRolloverSwapUsd(sym, side, lots, refPrice, rolloverUtcDay) {
  const spec = PA_SPECS[sym];
  if (!spec) return 0;
  const mult = rolloverUtcDay === spec.tripleDay ? 3 : 1;
  if (spec.swapMode === 'pct_current') {
    const annPct = side > 0 ? spec.longAnnualPct : spec.shortAnnualPct;
    return (lots * spec.units * refPrice * (annPct / 100) / 360) * mult;
  }
  const pts = side > 0 ? spec.longSwap : spec.shortSwap;
  const pointSize = Math.pow(10, -spec.digits);
  return pts * pointSize * spec.units * lots * mult;
}

function rolloverDayKey(sec) {
  // MT5 server rollover at 21:00 UTC (US DST approx)
  return Math.floor((sec + 3 * 3600) / 86400);
}

function runTwSegment(barsBySym, precomputed, opts, segStart, segEnd) {
  const capital = opts.capital ?? 3000;
  const riskPct = opts.riskPct ?? 2.0;       // 1A default: 2% account risk
  const slipBpsRT = opts.slipBpsRT ?? 2.0;   // 1 bps/side = 2 bps round-turn
  const maxOpenPos = opts.maxOpenPos ?? 2;
  const maxTotalRiskPct = opts.maxTotalRiskPct ?? (riskPct * maxOpenPos);

  const syms = [...barsBySym.keys()];
  const barIdxBySymTime = new Map();
  const sigBySymExecTime = new Map();
  const timeSet = new Set();

  for (const sym of syms) {
    const bars = barsBySym.get(sym);
    const idxMap = new Map();
    for (let i = 0; i < bars.length; i++) {
      const t = bars[i][0];
      if (t >= segStart && t <= segEnd) {
        idxMap.set(t, i);
        timeSet.add(t);
      }
    }
    barIdxBySymTime.set(sym, idxMap);

    const sMap = new Map();
    for (const sig of precomputed.get(sym).signals) {
      if (sig.execTime >= segStart && sig.execTime <= segEnd) {
        sMap.set(sig.execTime, sig);
      }
    }
    sigBySymExecTime.set(sym, sMap);
  }

  const timeline = [...timeSet].sort((a, b) => a - b);
  let equity = capital;
  let peakEq = capital;
  let maxDdPct = 0;
  let minLotSkips = 0;
  let tradeSeq = 0;

  const openPos = new Map(); // sym -> pos (max 1 per sym)
  const trades = [];
  const equityCurve = timeline.length ? [{ time: timeline[0], equity }] : [];

  const perSym = {};
  for (const sym of syms) {
    perSym[sym] = {
      sym, label: PA_SPECS[sym].label,
      trades: 0, wins: 0, minLotSkips: 0,
      gross: 0, spread: 0, comm: 0, slip: 0, swap: 0, net: 0,
    };
  }
  const perPattern = {
    pullback_long: { key: 'pullback_long', label: '回後買上漲', trades: 0, wins: 0, net: 0, sumR: 0 },
    bounce_short:  { key: 'bounce_short',  label: '彈後空下跌', trades: 0, wins: 0, net: 0, sumR: 0 },
    floor_long:    { key: 'floor_long',    label: '地板股',     trades: 0, wins: 0, net: 0, sumR: 0 },
  };

  function closePosition(pos, exitPx, exitTime, reason) {
    const spec = PA_SPECS[pos.sym];
    const grossUsd = pos.side * (exitPx - pos.entryPx) * spec.units * pos.lots;
    const spreadUsd = spec.spread * spec.units * pos.lots;
    const commUsd = spec.commPerLot * pos.lots;
    const slipUsd = ((pos.entryPx + exitPx) * 0.5) * (slipBpsRT / 10000) * spec.units * pos.lots;
    const netUsd = grossUsd - spreadUsd - commUsd - slipUsd + pos.swapUsd;
    const rMult = pos.riskBudget > 0 ? netUsd / pos.riskBudget : 0;

    equity += netUsd;
    if (equity > peakEq) peakEq = equity;
    const dd = peakEq > 0 ? ((peakEq - equity) / peakEq) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;

    tradeSeq += 1;
    trades.push({
      id: tradeSeq,
      sym: pos.sym,
      label: spec.label,
      pattern: pos.pattern,
      patternLabel: pos.patternLabel,
      side: pos.side,
      entryTime: pos.entryTime,
      exitTime,
      entryPx: pos.entryPx,
      exitPx,
      slPx: pos.slPx,
      lots: pos.lots,
      grossUsd,
      spreadUsd,
      commUsd,
      slipUsd,
      swapUsd: pos.swapUsd,
      netUsd,
      rMult,
      reason,
      equityAfter: equity,
    });

    const st = perSym[pos.sym];
    st.trades += 1;
    if (netUsd > 0) st.wins += 1;
    st.gross += grossUsd;
    st.spread += spreadUsd;
    st.comm += commUsd;
    st.slip += slipUsd;
    st.swap += pos.swapUsd;
    st.net += netUsd;

    const ps = perPattern[pos.pattern];
    if (ps) {
      ps.trades += 1;
      if (netUsd > 0) ps.wins += 1;
      ps.net += netUsd;
      ps.sumR += rMult;
    }

    openPos.delete(pos.sym);
  }

  for (const t of timeline) {
    // 1. Existing open positions: rollover swap + pending MA5 exit at open + open-gap SL
    for (const [sym, pos] of [...openPos.entries()]) {
      const idx = barIdxBySymTime.get(sym).get(t);
      if (idx == null) continue;
      const [, o, , , c] = barsBySym.get(sym)[idx];

      // Accrue overnight swap on rollover boundary
      const curDay = rolloverDayKey(t);
      while (pos.lastRollDay < curDay) {
        pos.lastRollDay += 1;
        const utcDow = new Date(pos.lastRollDay * 86400 * 1000).getUTCDay();
        if (utcDow !== 0 && utcDow !== 6) {
          pos.swapUsd += calcRolloverSwapUsd(sym, pos.side, pos.lots, o, utcDow);
        }
      }

      // Open-gap SL takes priority over pending MA5 exit
      if ((pos.side > 0 && o <= pos.slPx) || (pos.side < 0 && o >= pos.slPx)) {
        closePosition(pos, o, t, '跳空停損');
        continue;
      }

      // Pending MA5 exit triggered on previous bar close -> fill at current bar open
      if (pos.pendingExitReason) {
        closePosition(pos, o, t, pos.pendingExitReason);
        continue;
      }
    }

    // 2. New entries at bar t open
    for (const sym of syms) {
      if (openPos.has(sym)) continue;
      if (openPos.size >= maxOpenPos) break;
      const sig = sigBySymExecTime.get(sym).get(t);
      if (!sig) continue;

      const idx = barIdxBySymTime.get(sym).get(t);
      if (idx == null) continue;
      const [, o] = barsBySym.get(sym)[idx];
      const spec = PA_SPECS[sym];

      const slPx = sig.slPrice != null ? sig.slPrice : (o - sig.side * sig.slAtrDist);
      const slDist = sig.side > 0 ? (o - slPx) : (slPx - o);
      if (slDist <= 0) continue;

      const openRiskPct = [...openPos.values()].reduce((s, p) => s + p.riskPctUsed, 0);
      const availRiskPct = Math.min(riskPct, maxTotalRiskPct - openRiskPct);
      if (availRiskPct <= 0 || equity <= 0) continue;

      const riskBudget = equity * (availRiskPct / 100);
      const costPerLot = (spec.spread + o * (slipBpsRT / 10000)) * spec.units + spec.commPerLot;
      const riskPerLot = slDist * spec.units + costPerLot;
      const minLotRisk = riskPerLot * 0.01;

      if (minLotRisk > riskBudget) {
        minLotSkips += 1;
        perSym[sym].minLotSkips += 1;
        continue;
      }

      const lots = Math.max(0.01, Math.floor((riskBudget / riskPerLot) * 100) / 100);
      openPos.set(sym, {
        sym,
        pattern: sig.pattern,
        patternLabel: sig.patternLabel,
        side: sig.side,
        entryTime: t,
        entryPx: o,
        slPx,
        lots,
        riskBudget: riskPerLot * lots,
        riskPctUsed: (riskPerLot * lots / equity) * 100,
        swapUsd: 0,
        lastRollDay: rolloverDayKey(t),
        pendingExitReason: null,
      });
    }

    // 3. Intrabar SL check (including newly entered positions on bar t!) + close-based 3A MA5 exit scheduling
    for (const [sym, pos] of [...openPos.entries()]) {
      const idx = barIdxBySymTime.get(sym).get(t);
      if (idx == null) continue;
      const [, , h, l, c] = barsBySym.get(sym)[idx];

      // Intrabar SL check
      if ((pos.side > 0 && l <= pos.slPx) || (pos.side < 0 && h >= pos.slPx)) {
        closePosition(pos, pos.slPx, t, '結構停損');
        continue;
      }

      // 3A: Close-based MA5 exit (checked at bar t close -> executes at bar t+1 open)
      const ma5Val = precomputed.get(sym).ma5[idx];
      if (ma5Val != null) {
        if (pos.pattern === 'pullback_long' && c < ma5Val) {
          pos.pendingExitReason = 'MA5跌破出場';
        } else if (pos.pattern === 'bounce_short' && c > ma5Val) {
          pos.pendingExitReason = 'MA5站上出場';
        } else if (pos.pattern === 'floor_long' && c >= ma5Val) {
          pos.pendingExitReason = 'MA5回歸止盈';
        }
      }
    }

    if (equityCurve.length === 0 || equityCurve.at(-1).equity !== equity) {
      equityCurve.push({ time: t, equity });
    }
  }

  // Mark-to-market close any remaining open positions at segment end
  for (const [sym, pos] of [...openPos.entries()]) {
    const bars = barsBySym.get(sym);
    let lastBar = null;
    for (let i = bars.length - 1; i >= 0; i--) {
      if (bars[i][0] <= segEnd) { lastBar = bars[i]; break; }
    }
    if (lastBar) closePosition(pos, lastBar[4], lastBar[0], '期末平倉');
  }

  if (timeline.length && equityCurve.at(-1)?.time !== timeline.at(-1)) {
    equityCurve.push({ time: timeline.at(-1), equity });
  }

  const days = timeline.length >= 2 ? Math.max(1, (timeline.at(-1) - timeline[0]) / 86400) : 1;
  const returnPct = ((equity - capital) / capital) * 100;
  const annPct = (Math.pow(Math.max(0.01, equity / capital), 365 / days) - 1) * 100;
  const calmar = maxDdPct > 0 ? annPct / maxDdPct : 0;
  const wins = trades.filter(tr => tr.netUsd > 0);
  const losses = trades.filter(tr => tr.netUsd <= 0);
  const winRate = trades.length ? (wins.length / trades.length) * 100 : 0;
  const grossWin = wins.reduce((s, tr) => s + tr.netUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, tr) => s + tr.netUsd, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0);
  const avgR = trades.length ? trades.reduce((s, tr) => s + tr.rMult, 0) / trades.length : 0;
  const monthlyTrades = trades.length / Math.max(1 / 30, days / 30.4375);

  return {
    capital,
    endEquity: equity,
    returnPct,
    annPct,
    maxDdPct,
    calmar,
    days,
    tradesCount: trades.length,
    monthlyTrades,
    minLotSkips,
    winRate,
    profitFactor,
    avgR,
    perSym: Object.values(perSym),
    perPattern: Object.values(perPattern),
    trades,
    equityCurve,
  };
}

/**
 * Full 70/30 In-Sample / Out-of-Sample evaluation + 2x slippage stress test (4 bps RT).
 */
export function runTwStructureEvaluation(barsBySymInput, opts = {}, rules = DEFAULT_TW_RULES) {
  const barsBySym = new Map();
  let minT = Infinity;
  let maxT = -Infinity;

  for (const [sym, rawBars] of barsBySymInput.entries()) {
    const bars = normalizeToOhlcTuples(rawBars);
    if (bars.length < 70) continue;
    barsBySym.set(sym, bars);
    if (bars[0][0] < minT) minT = bars[0][0];
    if (bars.at(-1)[0] > maxT) maxT = bars.at(-1)[0];
  }

  if (barsBySym.size === 0 || !Number.isFinite(minT)) {
    return { empty: true };
  }

  const splitTime = minT + (maxT - minT) * 0.7;
  const precomputed = new Map();
  for (const [sym, bars] of barsBySym.entries()) {
    precomputed.set(sym, detectTwStructureSignals(bars, rules));
  }

  const full = runTwSegment(barsBySym, precomputed, opts, minT, maxT);
  const inSample = runTwSegment(barsBySym, precomputed, opts, minT, splitTime);
  const outOfSample = runTwSegment(barsBySym, precomputed, opts, splitTime, maxT);
  const oosStress2x = runTwSegment(barsBySym, precomputed, { ...opts, slipBpsRT: 4.0 }, splitTime, maxT);

  return {
    empty: false,
    minT,
    maxT,
    splitTime,
    full,
    inSample,
    outOfSample,
    oosStress2x,
  };
}
