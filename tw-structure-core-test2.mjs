/**
 * [TEST VERSION] Taiwan-Stock Structure Engine for FX / Commodities / Crypto (H1 / H4)
 *   - Floor Stock (地板股) strategy REMOVED in this test version.
 *   - 36 FX pairs added (crosses / USD majors / USD exotics); P&L converted to USD via the quote-currency rate.
 *
 * Ported from timsam8888-lab/taiwan-stock-analysis (workbench/historical.mjs)
 * with Superpowers + LLM Council + User-Approved Specs (1A / 2A / 3A):
 *   - 1A: Structural SL (pullback_long -> L, bounce_short -> H)
 *         + dynamic lot sizing at 2% account risk (0.01 min lot, skip if 0.01 lot exceeds budget)
 *   - 2A: First-Pullback / First-Bounce Only per trend cycle (resets only when structure breaks)
 *   - 3A: Close-based MA exit (default MA5; test2: selectable length via opts.exitMaPeriod, e.g. 120h = SMA30 on H4 / SMA120 on H1)
 *   - test2: opts.maxOpenPos / opts.maxTotalRiskPct may be Infinity (uncapped comparison); capBlocks counts blocked signals
 *   - Strictly causal (zero repaint): pivots confirmed at k = i - 2 (5 left, 2 right); signals at bar i close
 *     execute at bar i + 1 open, with same-bar entry SL checked on bar i + 1.
 */

import {
  PA_SYMBOLS,
  PA_SPECS,
  calcWilderAtr,
  normalizeToOhlcTuples,
} from './price-action-core.mjs?v=20261207pa2';

// ---- FX universe (36 pairs). Spreads are PROVISIONAL placeholders (price units) - replace with your MT5 values. ----
export const FX_CROSS_SYMBOLS = [
  'AUDNZD', 'AUDCAD', 'AUDCHF', 'AUDJPY', 'CHFJPY', 'EURGBP', 'EURAUD', 'EURCHF', 'EURJPY', 'EURNZD', 'EURCAD',
  'GBPCHF', 'GBPJPY', 'CADCHF', 'CADJPY', 'GBPAUD', 'GBPCAD', 'GBPNZD', 'NZDCAD', 'NZDCHF', 'NZDJPY',
];
export const FX_MAJOR_SYMBOLS = ['EURUSD', 'GBPUSD', 'USDCHF', 'USDJPY', 'USDCAD', 'AUDUSD', 'NZDUSD'];
export const FX_EXOTIC_SYMBOLS = ['USDCNH', 'USDHKD', 'USDNOK', 'USDPLN', 'USDSEK', 'USDSGD', 'USDZAR', 'USDMXN'];
export const TW_FX_SYMBOLS = [...FX_MAJOR_SYMBOLS, ...FX_CROSS_SYMBOLS, ...FX_EXOTIC_SYMBOLS];
export const TW_SYMBOLS = [...PA_SYMBOLS, ...TW_FX_SYMBOLS];

const FX_SPREAD_PRICE = {
  EURUSD: 0.00010, GBPUSD: 0.00014, USDCHF: 0.00014, USDJPY: 0.012, USDCAD: 0.00014, AUDUSD: 0.00012, NZDUSD: 0.00018,
  AUDNZD: 0.00025, AUDCAD: 0.00022, AUDCHF: 0.00022, AUDJPY: 0.018, CHFJPY: 0.025, EURGBP: 0.00015, EURAUD: 0.00025,
  EURCHF: 0.00018, EURJPY: 0.018, EURNZD: 0.00035, EURCAD: 0.00025, GBPCHF: 0.00030, GBPJPY: 0.026, CADCHF: 0.00025,
  CADJPY: 0.022, GBPAUD: 0.00035, GBPCAD: 0.00035, GBPNZD: 0.00050, NZDCAD: 0.00030, NZDCHF: 0.00030, NZDJPY: 0.025,
  USDCNH: 0.0025, USDHKD: 0.0008, USDNOK: 0.0150, USDPLN: 0.0060, USDSEK: 0.0150, USDSGD: 0.0004, USDZAR: 0.0200, USDMXN: 0.0200,
};
// Quote currency -> USD conversion pair. inv=true means USD per quote = 1 / pairPrice.
export const TW_QUOTE_CONVERSION = {
  JPY: { sym: 'USDJPY', inv: true }, CHF: { sym: 'USDCHF', inv: true }, CAD: { sym: 'USDCAD', inv: true },
  GBP: { sym: 'GBPUSD', inv: false }, AUD: { sym: 'AUDUSD', inv: false }, NZD: { sym: 'NZDUSD', inv: false },
  CNH: { sym: 'USDCNH', inv: true }, HKD: { sym: 'USDHKD', inv: true }, NOK: { sym: 'USDNOK', inv: true },
  PLN: { sym: 'USDPLN', inv: true }, SEK: { sym: 'USDSEK', inv: true }, SGD: { sym: 'USDSGD', inv: true },
  ZAR: { sym: 'USDZAR', inv: true }, MXN: { sym: 'USDMXN', inv: true },
};

// Real MT5 Pro swap (points mode, long / short) read from the user's spec screenshots (2026-12-08).
// Triple-swap weekday: Wednesday (3) for every pair except USDCAD (Thursday = 4).
// [longPoints, shortPoints]
export const TW_FX_SWAP_POINTS = {
  AUDUSD: [-2.32, -5.16], USDCAD: [3.52, -9.31], CADCHF: [2.28, -6.395], USDCHF: [4.11, -12.6], USDZAR: [-237.164, 71.304],
  NZDCAD: [-1.575, -2.919], USDSGD: [1.952, -14.553], AUDJPY: [5.733, -12.968], EURCAD: [-2.457, -4.179], GBPCHF: [3.36, -19.604],
  USDHKD: [0.494, -54.747], USDPLN: [-4.284, -11.886], GBPNZD: [1.862, -15.845], USDJPY: [5.226, -16], AUDCHF: [5.605, -9.849],
  GBPUSD: [-3.32, -3.31], EURJPY: [2.135, -9.681], NZDCHF: [1.929, -5.555], EURUSD: [-4.795, 1.56], CADJPY: [0.784, -6.017],
  USDSEK: [19.6, -84.326], EURGBP: [-6.437, 0.285], AUDCAD: [3.971, -8.726], NZDJPY: [1.074, -5.838], USDMXN: [-233.006, 26.712],
  CHFJPY: [-11.75, 3.477], EURAUD: [-13.997, 6.346], USDCNH: [12.952, -72.4], EURNZD: [-6.08, -4.62], GBPCAD: [2.641, -14.406],
  AUDNZD: [3.61, -10.994], GBPAUD: [-10.584, -1.607], EURCHF: [3.572, -10.836], GBPJPY: [8.015, -21.672], USDNOK: [-37.968, -17.598],
  NZDUSD: [-4, -0.1],
};

function fxSpec(sym) {
  const base = sym.slice(0, 3);
  const quote = sym.slice(3);
  const digits = quote === 'JPY' ? 3 : 5;
  return {
    label: `${base}/${quote}`, units: 100000, digits, spread: FX_SPREAD_PRICE[sym], commPerLot: 6,
    quote, tripleDay: sym === 'USDCAD' ? 4 : 3, swapMode: 'points',
    longSwap: TW_FX_SWAP_POINTS[sym][0], shortSwap: TW_FX_SWAP_POINTS[sym][1],
    swapSource: 'MT5 規格截圖 2026-12-08',
  };
}

export const TW_SPECS = { ...PA_SPECS };
for (const sym of TW_FX_SYMBOLS) TW_SPECS[sym] = fxSpec(sym);

/**
 * Apply the verified broker-swap-pro.json on top of the built-in table. Only symbols that exist in TW_SPECS and are
 * present in the JSON are touched; everything else keeps the built-in (screenshot) value.
 * Returns the list of symbols that were taken from the JSON.
 */
export function applyBrokerSwapOverrides(json) {
  const applied = [];
  if (!json || typeof json !== 'object') return applied;
  for (const [sym, src] of Object.entries(json)) {
    const spec = TW_SPECS[sym];
    if (!spec || sym.startsWith('_') || !src || typeof src !== 'object') continue;
    if (src.mode === 'pct_current') {
      if (!Number.isFinite(src.longAnnualPct) || !Number.isFinite(src.shortAnnualPct)) continue;
      spec.swapMode = 'pct_current';
      spec.longAnnualPct = src.longAnnualPct;
      spec.shortAnnualPct = src.shortAnnualPct;
    } else if (src.mode === 'points' || src.mode === 'points_jpy') {
      // points_jpy swaps are JPY-denominated points; the USD conversion happens through usdPerQuote().
      if (!Number.isFinite(src.longPoints) || !Number.isFinite(src.shortPoints)) continue;
      spec.swapMode = 'points';
      spec.longSwap = src.longPoints;
      spec.shortSwap = src.shortPoints;
    } else continue;
    if (Number.isFinite(src.tripleSwapUtcDay)) spec.tripleDay = src.tripleSwapUtcDay;
    spec.swapSource = 'broker-swap-pro.json';
    applied.push(sym);
  }
  return applied;
}

/** Total open-risk ceiling used by the simulator: never above (per-trade risk x max positions), nor above the chosen cap. */
// test2: exit length in hours -> bars for the timeframe. 'ma5' keeps the original 5-bar MA5.
export function exitPeriodBars(exitSel, tfHours) {
  if (!exitSel || exitSel === 'ma5') return 5;
  const h = Number(exitSel);
  if (!Number.isFinite(h) || h <= 0) return 5;
  return Math.max(2, Math.round(h / Math.max(1, tfHours)));
}

export function effectiveTotalRiskPct(riskPct, maxOpenPos, capPct) {
  const byCount = riskPct * maxOpenPos;
  return Number.isFinite(capPct) && capPct > 0 ? Math.min(byCount, capPct) : byCount;
}

/** Symbols whose bars are needed to convert this symbol's P&L into USD ([] when quote is USD). */
export function conversionSymbolFor(sym) {
  const q = TW_SPECS[sym]?.quote;
  return q && q !== 'USD' ? TW_QUOTE_CONVERSION[q]?.sym || null : null;
}

export { PA_SYMBOLS, normalizeToOhlcTuples };

export const DEFAULT_TW_RULES = Object.freeze({
  enablePullbackLong: true,
  enableBounceShort: true,
  scaleMode: 'atr',       // 'atr' (recommended for H1/H4 FX/CFD) | 'raw_tw_pct' (original 3%/1% comparison)
  pullbackAtrMult: 1.0,   // min pullback depth from H (or bounce from L) in ATR mode
  confirmAtrMult: 0.4,    // min signal bar close-to-close move in ATR mode
  trendVolMult: 1.3,      // pullback/bounce volume >= 1.3 * prev bar volume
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
  }

  return { signals, ma5, atr };
}

export function calcRolloverSwapUsd(sym, side, lots, refPrice, rolloverUtcDay) {
  const spec = TW_SPECS[sym];
  if (!spec || spec.swapMode == null) return 0;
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

function serverDayKey(time, offsetHours) {
  return Math.floor((time + offsetHours(time) * 3600) / 86400);
}

function serverMinute(time, offsetHours) {
  const local = time + offsetHours(time) * 3600;
  return Math.floor((local - serverDayKey(time, offsetHours) * 86400) / 60);
}

function runTwSegment(barsBySym, precomputed, opts, segStart, segEnd) {
  const capital = opts.capital ?? 3000;
  const riskPct = opts.riskPct ?? 2.0;       // 1A default: 2% account risk
  const slipBpsRT = opts.slipBpsRT ?? 2.0;   // 1 bps/side = 2 bps round-turn
  const maxOpenPos = opts.maxOpenPos ?? 2;
  const usdPerQuote = opts.usdPerQuote || (() => 1);
  const maxTotalRiskPct = opts.maxTotalRiskPct ?? (riskPct * maxOpenPos);
  const session = opts.session;
  const serverOffset = opts.serverOffset;
  const rollKey = serverOffset ? time => serverDayKey(time, serverOffset) : rolloverDayKey;
  const exitName = opts.exitLabel || 'MA5';
  let capBlocks = 0;

  const syms = [...barsBySym.keys()];
  const barIdxBySymTime = new Map();
  const sigBySymExecTime = new Map();
  const m5ByTime = new Map();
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

    if (session) {
      const execution = new Map();
      for (const bar of session.bars.get(sym)) {
        if (bar[0] >= segStart && bar[0] <= segEnd) {
          execution.set(bar[0], bar);
          timeSet.add(bar[0]);
        }
      }
      m5ByTime.set(sym, execution);
    }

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
      sym, label: TW_SPECS[sym].label,
      trades: 0, wins: 0, minLotSkips: 0,
      gross: 0, spread: 0, comm: 0, slip: 0, swap: 0, net: 0,
    };
  }
  const perPattern = {
    pullback_long: { key: 'pullback_long', label: '回後買上漲', trades: 0, wins: 0, net: 0, sumR: 0 },
    bounce_short:  { key: 'bounce_short',  label: '彈後空下跌', trades: 0, wins: 0, net: 0, sumR: 0 },
  };

  function closePosition(pos, exitPx, exitTime, reason) {
    const spec = TW_SPECS[pos.sym];
    const rExit = usdPerQuote(pos.sym, exitTime);
    const grossUsd = pos.side * (exitPx - pos.entryPx) * spec.units * pos.lots * rExit;
    const spreadUsd = spec.spread * spec.units * pos.lots * pos.rEntry;
    const commUsd = spec.commPerLot * pos.lots;
    const slipUsd = ((pos.entryPx + exitPx) * 0.5) * (slipBpsRT / 10000) * spec.units * pos.lots * rExit;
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

  const executionBar = (sym, t) => session
    ? m5ByTime.get(sym).get(t)
    : barsBySym.get(sym)[barIdxBySymTime.get(sym).get(t)];
  let delayedSessionExits = 0;
  for (const t of timeline) {
    const minute = session ? serverMinute(t, serverOffset) : 0;
    const tradeDay = session ? serverDayKey(t, serverOffset) : 0;
    // 1. Existing open positions: rollover swap + pending MA5 exit at open + open-gap SL
    for (const [sym, pos] of [...openPos.entries()]) {
      const idx = barIdxBySymTime.get(sym).get(t);
      if (session && idx > 0 && !pos.pendingExitReason) {
        const previous = barsBySym.get(sym)[idx - 1];
        const ma = (precomputed.get(sym).exitMa || precomputed.get(sym).ma5)[idx - 1];
        if (ma != null && previous[0] >= pos.entryTime) {
          if (pos.pattern === 'pullback_long' && previous[4] < ma) pos.pendingExitReason = `${exitName}跌破出場`;
          else if (pos.pattern === 'bounce_short' && previous[4] > ma) pos.pendingExitReason = `${exitName}站上出場`;
        }
      }
      const bar = executionBar(sym, t);
      if (!bar) continue;
      const [, o] = bar;

      // Accrue overnight swap on rollover boundary
      const curDay = rollKey(t);
      while (pos.lastRollDay < curDay) {
        pos.lastRollDay += 1;
        // A booking at server midnight belongs to the preceding trading day.
        const utcDow = new Date((pos.lastRollDay - (serverOffset ? 1 : 0)) * 86400 * 1000).getUTCDay();
        if (utcDow !== 0 && utcDow !== 6) {
          pos.swapUsd += calcRolloverSwapUsd(sym, pos.side, pos.lots, o, utcDow) * usdPerQuote(sym, t);
        }
      }

      // Open-gap SL takes priority over pending MA5 exit
      if ((pos.side > 0 && o <= pos.slPx) || (pos.side < 0 && o >= pos.slPx)) {
        closePosition(pos, o, t, '跳空停損');
        continue;
      }

      if (session && (tradeDay > pos.sessionDay || minute >= 7 * 60)) {
        if (tradeDay > pos.sessionDay || minute > 7 * 60) delayedSessionExits++;
        closePosition(pos, o, t, '亞洲時段 07:00 平倉');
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
      if (session && (minute < 60 || minute >= 7 * 60)) continue;
      if (openPos.has(sym)) continue;
      const sig = sigBySymExecTime.get(sym).get(t);
      if (!sig) continue;
      if (openPos.size >= maxOpenPos) { capBlocks += 1; continue; }

      const bar = executionBar(sym, t);
      if (!bar) continue;
      const [, o] = bar;
      const spec = TW_SPECS[sym];

      const slPx = sig.slPrice != null ? sig.slPrice : (o - sig.side * sig.slAtrDist);
      const slDist = sig.side > 0 ? (o - slPx) : (slPx - o);
      if (slDist <= 0) continue;

      const openRiskPct = [...openPos.values()].reduce((s, p) => s + p.riskPctUsed, 0);
      const availRiskPct = Math.min(riskPct, maxTotalRiskPct - openRiskPct);
      if (equity <= 0) continue;
      if (availRiskPct <= 0) { capBlocks += 1; continue; }

      const riskBudget = equity * (availRiskPct / 100);
      const rEntry = usdPerQuote(sym, t);
      const costPerLotQuote = (spec.spread + o * (slipBpsRT / 10000)) * spec.units;
      const riskPerLot = (slDist * spec.units + costPerLotQuote) * rEntry + spec.commPerLot;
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
        rEntry,
        riskBudget: riskPerLot * lots,
        riskPctUsed: (riskPerLot * lots / equity) * 100,
        swapUsd: 0,
        lastRollDay: rollKey(t),
        sessionDay: tradeDay,
        pendingExitReason: null,
      });
    }

    // 3. Intrabar SL check (including newly entered positions on bar t!) + close-based 3A MA5 exit scheduling
    for (const [sym, pos] of [...openPos.entries()]) {
      const bar = executionBar(sym, t);
      if (!bar) continue;
      const [, , h, l, c] = bar;

      // Intrabar SL check
      if ((pos.side > 0 && l <= pos.slPx) || (pos.side < 0 && h >= pos.slPx)) {
        closePosition(pos, pos.slPx, t, '結構停損');
        continue;
      }

      if (session) continue;

      const idx = barIdxBySymTime.get(sym).get(t);
      // 3A: Close-based MA5 exit (checked at bar t close -> executes at bar t+1 open)
      const pc = precomputed.get(sym);
      const ma5Val = (pc.exitMa || pc.ma5)[idx];
      if (ma5Val != null) {
        if (pos.pattern === 'pullback_long' && c < ma5Val) {
          pos.pendingExitReason = `${exitName}跌破出場`;
        } else if (pos.pattern === 'bounce_short' && c > ma5Val) {
          pos.pendingExitReason = `${exitName}站上出場`;
        }
      }
    }

    if (equityCurve.length === 0 || equityCurve.at(-1).equity !== equity) {
      equityCurve.push({ time: t, equity });
    }
  }

  // Mark-to-market close any remaining open positions at segment end
  for (const [sym, pos] of [...openPos.entries()]) {
    const bars = session ? session.bars.get(sym) : barsBySym.get(sym);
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
  const avgHoldHours = trades.length ? trades.reduce((s, tr) => s + (tr.exitTime - tr.entryTime), 0) / trades.length / 3600 : 0;
  const totalSwap = trades.reduce((s, tr) => s + tr.swapUsd, 0);
  const totalSpreadComm = trades.reduce((s, tr) => s + tr.spreadUsd + tr.commUsd + tr.slipUsd, 0);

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
    capBlocks,
    avgHoldHours,
    delayedSessionExits,
    totalSwap,
    avgSwapPerTrade: trades.length ? totalSwap / trades.length : 0,
    totalSpreadComm,
    winRate,
    profitFactor,
    avgR,
    perSym: Object.values(perSym),
    perPattern: Object.values(perPattern),
    trades,
    equityCurve,
  };
}

export function makeUsdPerQuote(barsBySym, rateBars, barSeconds = 0) {
  const series = new Map(); // quote currency -> { times, opens, closes, inv }
  const rateFn = (sym, t) => {
    const ccy = TW_SPECS[sym]?.quote;
    if (!ccy || ccy === 'USD') return 1;
    const sr = series.get(ccy);
    if (!sr) return 1;
    const { times, opens, closes, inv } = sr;
    let lo = 0, hi = times.length - 1, idx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const px = times[idx] >= t || (barSeconds > 0 && t < times[idx] + barSeconds) ? opens[idx] : closes[idx];
    return inv ? 1 / px : px;
  };
  for (const [ccy, conv] of Object.entries(TW_QUOTE_CONVERSION)) {
    const bars = rateBars?.get(conv.sym) || barsBySym.get(conv.sym);
    if (!bars || bars.length < 2) continue;
    const norm = normalizeToOhlcTuples(bars);
    series.set(ccy, { times: norm.map(b => b[0]), opens: norm.map(b => b[1]), closes: norm.map(b => b[4]), inv: conv.inv });
  }
  return { rateFn, hasRate: ccy => series.has(ccy) };
}

/**
 * Full 70/30 In-Sample / Out-of-Sample evaluation + 2x slippage stress test (4 bps RT).
 * opts.rateBars (optional Map sym -> bars) supplies conversion pairs even when they are not traded.
 * Symbols whose quote-currency conversion pair has no data are skipped and listed in `skipped`.
 */
export function runTwStructureEvaluation(barsBySymInput, opts = {}, rules = DEFAULT_TW_RULES) {
  const loaded = new Map();
  for (const [sym, rawBars] of barsBySymInput.entries()) {
    if (!TW_SPECS[sym]) continue;
    const bars = normalizeToOhlcTuples(rawBars);
    if (bars.length >= 70) loaded.set(sym, bars);
  }
  const { rateFn, hasRate } = makeUsdPerQuote(loaded, opts.rateBars);

  const barsBySym = new Map();
  const skipped = [];
  let minT = Infinity;
  let maxT = -Infinity;
  for (const [sym, bars] of loaded.entries()) {
    const ccy = TW_SPECS[sym].quote;
    if (ccy && ccy !== 'USD' && !hasRate(ccy)) {
      skipped.push({ sym, label: TW_SPECS[sym].label, reason: `缺少換算匯率：請匯入 ${TW_QUOTE_CONVERSION[ccy]?.sym || ccy}` });
      continue;
    }
    barsBySym.set(sym, bars);
    if (bars[0][0] < minT) minT = bars[0][0];
    if (bars.at(-1)[0] > maxT) maxT = bars.at(-1)[0];
  }

  if (barsBySym.size === 0 || !Number.isFinite(minT)) {
    return { empty: true, skipped };
  }

  const segOpts = { ...opts, usdPerQuote: rateFn };
  const splitTime = minT + (maxT - minT) * 0.7;
  const precomputed = new Map();
  for (const [sym, bars] of barsBySym.entries()) {
    const pc = detectTwStructureSignals(bars, rules);
    const exitP = Math.max(2, Math.round(opts.exitMaPeriod || 5));
    pc.exitMa = exitP === 5 ? pc.ma5 : calcSma(bars, exitP);
    precomputed.set(sym, pc);
  }

  const full = runTwSegment(barsBySym, precomputed, segOpts, minT, maxT);
  const inSample = runTwSegment(barsBySym, precomputed, segOpts, minT, splitTime);
  const outOfSample = runTwSegment(barsBySym, precomputed, segOpts, splitTime, maxT);
  const oosStress2x = runTwSegment(barsBySym, precomputed, { ...segOpts, slipBpsRT: 4.0 }, splitTime, maxT);

  let asia = null;
  if (opts.asia) {
    const { bars, serverOffset } = opts.asia;
    const symbols = [...barsBySym.keys()];
    const required = new Set(symbols.flatMap(sym => [sym, conversionSymbolFor(sym)].filter(Boolean)));
    const missing = [...required].filter(sym => !(bars.get(sym)?.length));
    const execution = new Map([...required].filter(sym => !missing.includes(sym))
      .map(sym => [sym, normalizeToOhlcTuples(bars.get(sym))]));
    const start = Math.max(splitTime, ...[...execution.values()].map(rows => rows[0][0]));
    const end = Math.min(maxT, ...[...execution.values()].map(rows => rows.at(-1)[0]));
    if (missing.length || skipped.length || !(end > start)) {
      asia = { missing, unavailable: skipped, noOverlap: !(end > start) };
    } else {
      const comparable = new Map([...barsBySym].map(([sym, rows]) => [
        sym, rows.filter(row => row[0] + (opts.asia.signalSeconds ?? 14400) <= end + 300),
      ]));
      const compareOpts = { ...segOpts, serverOffset, usdPerQuote: makeUsdPerQuote(barsBySym, execution, 300).rateFn };
      const run = (extra, slipBpsRT) => runTwSegment(comparable, precomputed,
        { ...compareOpts, ...extra, slipBpsRT }, start, end);
      const window = { session: { bars: execution } };
      asia = {
        start, end,
        baseline: run({}, 2), baselineStress: run({}, 4),
        session: run(window, 2), sessionStress: run(window, 4),
      };
    }
  }

  return {
    empty: false,
    skipped,
    symbolsUsed: [...barsBySym.keys()],
    minT,
    maxT,
    splitTime,
    full,
    inSample,
    outOfSample,
    oosStress2x,
    asia,
  };
}
