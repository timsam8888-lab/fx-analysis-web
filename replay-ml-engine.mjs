import { DAY, STEP, PRODUCTS, STRATEGIES, normalizeRows, buildSignals } from './replay-combo-engine.mjs?v=4';
import { makeSignals as makeResearchSignals, rollingWindows } from './replay-research-engine.mjs?v=20261206res1';

export { DAY, STEP, normalizeRows };

export const ML_SYMBOLS = [
  { symbol: 'XAUUSD', pair: 'XAU/USD', group: 'metals', units: 100,   digits: 2, spreadBps: 2.5 },
  { symbol: 'XAGUSD', pair: 'XAG/USD', group: 'metals', units: 5000,  digits: 3, spreadBps: 4.5 },
  { symbol: 'BRUSD',  pair: 'XBR/USD', group: 'energy', units: 1000,  digits: 3, spreadBps: 4.0 },
  { symbol: 'XTIUSD', pair: 'XTI/USD', group: 'energy', units: 1000,  digits: 3, spreadBps: 4.0 },
  { symbol: 'XNGUSD', pair: 'XNG/USD', group: 'energy', units: 10000, digits: 4, spreadBps: 8.0 },
  { symbol: 'BTCUSD', pair: 'BTC/USD', group: 'btc',    units: 1,     digits: 2, spreadBps: 6.0 },
];

export const STRATEGY_META = {
  // Metals
  pull:      { name: '均線回踩突破', style: 'trend' },
  range:     { name: '20根區間突破', style: 'trend' },
  macd:      { name: 'MACD動能', style: 'trend' },
  goldCross: { name: 'EMA9/21結構', style: 'trend' },
  asia:      { name: '亞洲箱突破', style: 'trend' },
  retest:    { name: '箱體突破回踩', style: 'trend' },
  goldRsi:   { name: 'EMA/RSI反轉', style: 'revert' },
  reentry:   { name: '首4H假突破', style: 'revert' },
  // Energy
  sma:       { name: 'SMA10/30交叉', style: 'trend' },
  oilEma:    { name: 'EMA10/30交叉', style: 'trend' },
  opening:   { name: '首小時突破', style: 'trend' },
  sweep:     { name: '掃亞洲箱反轉', style: 'revert' },
  oilRsi:    { name: 'RSI30/70回歸', style: 'revert' },
  crows:     { name: '三根同色反轉', style: 'revert' },
  vwap:      { name: 'VWAP耗竭回歸', style: 'revert' },
  zrev:      { name: 'Z分數均值回歸', style: 'revert' },
  // BTC
  cofi:      { name: 'CofiBit動能', style: 'trend' },
  umacd:     { name: 'UMACD比率', style: 'trend' },
  btcBand:   { name: '布林RSI/EMA', style: 'revert' },
  btcRsi:    { name: 'RSI7極值反轉', style: 'revert' },
  cluc:      { name: 'Cluc布林超跌', style: 'revert' },
  contra:    { name: '短均線逆向', style: 'revert' },
  // GitHub Research Candidates
  resPoc:      { name: 'GitHub POC收復', style: 'revert' },
  resIchimoku: { name: 'GitHub 一目趨勢H1', style: 'trend' },
  resSweep:    { name: 'GitHub 掃箱吞噬', style: 'revert' },
  resVwap:     { name: 'GitHub VWAP耗竭', style: 'revert' },
  resGas:      { name: 'GitHub 高波動突破', style: 'trend' },
};

const RESEARCH_ID_BY_SYM = {
  XAUUSD: 'resPoc',
  XAGUSD: 'resIchimoku',
  BRUSD:  'resSweep',
  XTIUSD: 'resVwap',
  XNGUSD: 'resGas',
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/**
 * Exact Gaussian elimination with partial pivoting for small p x p Ridge systems (p = 6).
 */
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) continue;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const div = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (!f) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map(row => (Number.isFinite(row[n]) ? row[n] : 0));
}

function createRidgeState(dim, lambda = 6.0) {
  const A = Array.from({ length: dim }, (_, i) =>
    Array.from({ length: dim }, (_, j) => (i === j ? lambda : 0))
  );
  const b = new Array(dim).fill(0);
  return { dim, A, b, n: 0 };
}

function updateRidge(ridge, x, y, weight = 1.0) {
  const { dim, A, b } = ridge;
  for (let i = 0; i < dim; i++) {
    const wx = weight * x[i];
    b[i] += wx * y;
    for (let j = 0; j < dim; j++) {
      A[i][j] += wx * x[j];
    }
  }
  ridge.n += weight;
}

function predictRidge(ridge, x) {
  const w = solveLinearSystem(ridge.A, ridge.b);
  let mean = 0;
  for (let i = 0; i < ridge.dim; i++) mean += w[i] * x[i];
  // Uncertainty term: sqrt(x^T A^{-1} x)
  const AinvX = solveLinearSystem(ridge.A, x);
  let q = 0;
  for (let i = 0; i < ridge.dim; i++) q += x[i] * AinvX[i];
  const se = Math.sqrt(Math.max(0, q));
  return { mean, se };
}

/**
 * Strictly Causal Daily Market-Regime Features:
 * Uses ONLY bars strictly closed before dayStart (t + STEP <= dayStart).
 * Returns Map<dayIdx, { trendEff, volRatio, autoCorr, momNorm, label }>
 */
function computeCausalDailyRegimes(bars) {
  const byDay = new Map();
  if (!bars.length) return byDay;

  // Build hourly closes & daily ATR-like range series strictly chronologically
  const dayBuckets = new Map();
  for (const bar of bars) {
    const d = Math.floor(bar[0] / DAY);
    let arr = dayBuckets.get(d);
    if (!arr) { arr = []; dayBuckets.set(d, arr); }
    arr.push(bar);
  }
  const sortedDays = [...dayBuckets.keys()].sort((a, b) => a - b);
  const daySummaries = [];

  for (const d of sortedDays) {
    const list = dayBuckets.get(d);
    if (list.length < 12) continue;
    const close = list.at(-1)[4];
    let hi = -Infinity, lo = Infinity;
    let trSum = 0;
    const hCloses = [];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b[2] > hi) hi = b[2];
      if (b[3] < lo) lo = b[3];
      if (i > 0) trSum += Math.abs(b[4] - list[i - 1][4]);
      if ((i + 1) % 12 === 0) hCloses.push(b[4]);
    }
    const rangePct = close > 0 ? (hi - lo) / close : 0;
    daySummaries.push({ d, close, rangePct, pathMove: trSum, hCloses });
  }

  for (let idx = 0; idx < daySummaries.length; idx++) {
    const targetDay = daySummaries[idx].d + 1; // Features computed at end of day d -> strictly known before day d+1 opens!
    if (idx < 10) continue;

    // 1. 3-day Kaufman Efficiency Ratio (trend clarity)
    const cur = daySummaries[idx];
    const prev3 = daySummaries[Math.max(0, idx - 3)];
    let sumAbsDayMove = 0;
    for (let k = Math.max(1, idx - 2); k <= idx; k++) {
      sumAbsDayMove += Math.abs(daySummaries[k].close - daySummaries[k - 1].close);
    }
    const net3d = Math.abs(cur.close - prev3.close);
    const effRaw = sumAbsDayMove > 1e-9 ? net3d / sumAbsDayMove : 0.5;
    const trendEff = clamp((effRaw - 0.5) * 2, -1, 1);

    // 2. Short (3d) vs Long (20d) Volatility Ratio
    let vShort = 0, cShort = 0;
    for (let k = Math.max(0, idx - 2); k <= idx; k++) { vShort += daySummaries[k].rangePct; cShort++; }
    let vLong = 0, cLong = 0;
    for (let k = Math.max(0, idx - 19); k <= idx; k++) { vLong += daySummaries[k].rangePct; cLong++; }
    const avgS = cShort ? vShort / cShort : 0.01;
    const avgL = cLong ? vLong / cLong : 0.01;
    const volRatio = clamp(Math.log((avgS + 1e-6) / (avgL + 1e-6)), -1.5, 1.5);

    // 3. Lag-1 Hourly Return Autocorrelation over past 4 days (>0 trending, <0 mean-reverting)
    const hSeq = [];
    for (let k = Math.max(0, idx - 3); k <= idx; k++) {
      for (const hc of daySummaries[k].hCloses) hSeq.push(hc);
    }
    const rets = [];
    for (let k = 1; k < hSeq.length; k++) {
      if (hSeq[k - 1] > 0) rets.push(hSeq[k] / hSeq[k - 1] - 1);
    }
    let autoCorr = 0;
    if (rets.length >= 12) {
      let mean = 0;
      for (const r of rets) mean += r;
      mean /= rets.length;
      let num = 0, den = 0;
      for (let k = 1; k < rets.length; k++) {
        num += (rets[k] - mean) * (rets[k - 1] - mean);
      }
      for (let k = 0; k < rets.length; k++) {
        den += (rets[k] - mean) ** 2;
      }
      autoCorr = den > 1e-12 ? clamp(num / den, -0.8, 0.8) : 0;
    }

    // 4. Volatility-normalized 5d momentum magnitude
    const prev5 = daySummaries[Math.max(0, idx - 5)];
    const ret5 = prev5.close > 0 ? Math.abs(cur.close / prev5.close - 1) : 0;
    const momNorm = clamp(avgL > 1e-6 ? (ret5 / (avgL * 2.2)) - 0.8 : 0, -1.5, 1.5);

    const regimeTag =
      trendEff > 0.25 && autoCorr >= -0.05 ? '順勢趨勢' :
      autoCorr < -0.08 && trendEff < 0.2 ? '震盪回歸' :
      volRatio > 0.35 ? '高波擴張' : '常態盤整';

    byDay.set(targetDay, { trendEff, volRatio, autoCorr, momNorm, regimeTag });
  }
  return byDay;
}

/**
 * Simulate standalone 1R stream for a single arm (used ONLY for strictly causal past scoring & signal list).
 */
function buildArmStandaloneStream(bars, rawSigs, rr, meta, feePer01, slipBps, maxHoldMin, isResearch = false) {
  const commissionPerLot = feePer01 * 10;
  const feePrice = commissionPerLot / meta.units;
  const slipRate = (slipBps + meta.spreadBps * 0.5) / 10000;
  const maxHoldSec = maxHoldMin > 0 ? maxHoldMin * 60 : Infinity;

  const trades = [];
  const execSignals = []; // Ready-to-execute chronological signals at exact entryIdx
  let freeUntil = -Infinity;

  for (const sig of rawSigs) {
    const entryIdx = sig.entryIdx;
    if (entryIdx < 0 || entryIdx >= bars.length) continue;
    const entryBar = bars[entryIdx];
    const entryTime = entryBar[0];
    if (entryTime < freeUntil) continue;

    const price = entryBar[1];
    if (!Number.isFinite(price) || price <= 0) continue;

    const stop = sig.stop != null ? sig.stop : price - sig.side * (sig.distance ?? price * 0.01);
    const risk = (price - stop) * sig.side;
    if (!Number.isFinite(risk) || risk <= 0) continue;

    // Extra structural guards from research candidates
    if (isResearch && meta.symbol === 'XAUUSD' && (risk < 0.30 || risk > 15 || (sig.reference != null && Math.abs(price - sig.reference) > 0.20 * risk))) {
      continue;
    }
    if (isResearch && meta.symbol === 'BRUSD' && (risk < (sig.min || 0.1) || risk > (sig.max || Infinity))) {
      continue;
    }

    const effRr = sig.rr ?? rr;
    const target = sig.reward != null ? price + sig.side * sig.reward : price + sig.side * risk * effRr;
    const holdLimit = sig.duration ? Math.min(maxHoldSec, sig.duration) : maxHoldSec;
    const maxHoldTime = entryTime + holdLimit;

    execSignals.push({
      entryIdx,
      entryTime,
      side: sig.side,
      stop,
      target,
      holdLimit,
    });

    for (let k = entryIdx; k < bars.length; k++) {
      const [t, o, h, l] = bars[k];
      let ex = null;
      if (k > entryIdx && (sig.side > 0 ? o <= stop : o >= stop)) ex = o;
      else if (k > entryIdx && (sig.side > 0 ? o >= target : o <= target)) ex = target;
      else if (t >= maxHoldTime) ex = o;
      else if (sig.side > 0 ? l <= stop : h >= stop) ex = stop;
      else if (sig.side > 0 ? h >= target : l <= target) ex = target;
      if (ex != null) {
        const cost = feePrice + ((price + ex) / 2) * slipRate;
        const r = ((ex - price) * sig.side - cost) / risk;
        trades.push({ entryTime, exitTime: t + STEP, r, day: Math.floor(entryTime / DAY) });
        freeUntil = t + STEP;
        break;
      }
    }
  }
  return { trades, execSignals };
}

const _armPrecomputeCache = new Map();

function getPrecomputedArmBundle(barsBySym, feePer01, slipBps, maxHoldMin) {
  const keyParts = ML_SYMBOLS.map(m => {
    const b = barsBySym.get(m.symbol);
    return b && b.length ? `${m.symbol}:${b.length}:${b[0][0]}:${b.at(-1)[0]}` : `${m.symbol}:0`;
  });
  const cacheKey = `${keyParts.join('|')}|${feePer01}|${slipBps}|${maxHoldMin}`;
  if (_armPrecomputeCache.has(cacheKey)) return _armPrecomputeCache.get(cacheKey);

  let latestEnd = 0;
  const regimesBySym = new Map();
  const barIdxBySym = new Map();
  const arms = [];

  for (const meta of ML_SYMBOLS) {
    const bars = barsBySym.get(meta.symbol) || [];
    if (bars.length < 500) continue;
    if (bars.at(-1)[0] + STEP > latestEnd) latestEnd = bars.at(-1)[0] + STEP;

    const idxMap = new Map();
    for (let i = 0; i < bars.length; i++) idxMap.set(bars[i][0], i);
    barIdxBySym.set(meta.symbol, idxMap);
    regimesBySym.set(meta.symbol, computeCausalDailyRegimes(bars));

    const groupStratIds = Object.entries(STRATEGIES)
      .filter(([id, s]) => id !== 'bookImbalance' && id !== 'walkMl' && s.groups.includes(meta.group) && STRATEGY_META[id])
      .map(([id]) => id);

    const classicSigs = buildSignals(bars, groupStratIds);
    const sigsByStrat = new Map();
    for (const id of groupStratIds) sigsByStrat.set(id, []);

    for (const s of classicSigs) {
      if (s.limit != null) continue;
      const entryIdx = s.i + 1;
      if (entryIdx < bars.length && bars[entryIdx][0] === bars[s.i][0] + STEP) {
        sigsByStrat.get(s.id)?.push({ entryIdx, side: s.side, stop: s.stop });
      }
    }

    const rrs = meta.symbol === 'BTCUSD' ? [1.5, 2] : [2, 3];
    for (const id of groupStratIds) {
      const list = sigsByStrat.get(id) || [];
      if (list.length < 15) continue;
      for (const rr of rrs) {
        const { trades, execSignals } = buildArmStandaloneStream(bars, list, rr, meta, feePer01, slipBps, maxHoldMin, false);
        if (trades.length < 10) continue;
        arms.push({
          armId: `${meta.symbol}:${id}:${rr}`,
          symbol: meta.symbol,
          pair: meta.pair,
          group: meta.group,
          units: meta.units,
          digits: meta.digits,
          spreadBps: meta.spreadBps,
          strategyId: id,
          strategyName: STRATEGY_META[id].name,
          style: STRATEGY_META[id].style,
          rr,
          trades,
          execSignals,
        });
      }
    }

    const resId = RESEARCH_ID_BY_SYM[meta.symbol];
    if (resId) {
      try {
        const resMap = makeResearchSignals(meta.symbol, bars);
        const resList = [];
        for (const [due, s] of resMap.entries()) {
          const entryIdx = idxMap.get(due);
          if (entryIdx != null) {
            resList.push({
              entryIdx,
              side: s.side,
              stop: s.stop,
              distance: s.distance,
              rr: s.rr,
              reward: s.reward,
              duration: s.duration,
              reference: s.reference,
              min: s.min,
              max: s.max,
            });
          }
        }
        resList.sort((a, b) => a.entryIdx - b.entryIdx);
        if (resList.length >= 10) {
          const defaultRr = meta.symbol === 'XAGUSD' ? 1.67 : 2;
          const { trades, execSignals } = buildArmStandaloneStream(bars, resList, defaultRr, meta, feePer01, slipBps, maxHoldMin, true);
          if (trades.length >= 6) {
            arms.push({
              armId: `${meta.symbol}:${resId}:${defaultRr}`,
              symbol: meta.symbol,
              pair: meta.pair,
              group: meta.group,
              units: meta.units,
              digits: meta.digits,
              spreadBps: meta.spreadBps,
              strategyId: resId,
              strategyName: STRATEGY_META[resId].name,
              style: STRATEGY_META[resId].style,
              rr: defaultRr,
              trades,
              execSignals,
            });
          }
        }
      } catch {}
    }
  }

  for (const arm of arms) {
    arm.tradesByDay = new Map();
    for (const tr of arm.trades) {
      let arr = arm.tradesByDay.get(tr.day);
      if (!arr) { arr = []; arm.tradesByDay.set(tr.day, arr); }
      arr.push(tr);
    }
    arm.sigByTime = new Map();
    for (const s of arm.execSignals) arm.sigByTime.set(s.entryTime, s);
  }

  const bundle = { latestEnd, regimesBySym, barIdxBySym, arms };
  if (_armPrecomputeCache.size > 3) _armPrecomputeCache.clear();
  _armPrecomputeCache.set(cacheKey, bundle);
  return bundle;
}

/**
 * Main Entry: Build candidate arms across all 6 symbols, run strictly causal
 * Online Ridge Contextual Bandit + Anti-Drawdown Portfolio Simulator.
 */
export function runMlRegimePortfolio(barsBySym, config) {
  const {
    capital = 3000,
    accountType = 'standard',
    baseRiskPct = 0.6,
    maxDdCapPct = 10.0,
    dailyLossPct = 2.0,
    minConfidence = 0.08,
    maxDailyArms = 3,
    maxOpenPos = 2,
    feePer01 = 0.60,
    slipBps = 1.0,
    maxHoldMin = 240,
    warmupDays = 35,
    testDays = 150,
  } = config;

  const minLot = accountType === 'cent' ? 0.0001 : 0.01;
  const lotScale = accountType === 'cent' ? 10000 : 100;
  const volDecimals = accountType === 'cent' ? 4 : 2;
  const commissionPerLot = feePer01 * 10;

  // 1. Reuse cached arms & causal regimes for instant parameter sweeps
  const { latestEnd, regimesBySym, barIdxBySym, arms } = getPrecomputedArmBundle(barsBySym, feePer01, slipBps, maxHoldMin);

  if (!latestEnd || !arms.length) {
    return { error: '找不到足夠的 5 分 K 歷史資料進行 ML 訓練' };
  }

  // Compute causal feature vector x for an arm on day d (using strictly closed trades <= dayStart)
  const buildFeatureVec = (arm, dayIdx, dayStart) => {
    const reg = regimesBySym.get(arm.symbol)?.get(dayIdx) || {
      trendEff: 0, volRatio: 0, autoCorr: 0, momNorm: 0, regimeTag: '常態盤整',
    };
    const look28 = dayStart - 28 * DAY;
    const look7 = dayStart - 7 * DAY;
    let wSum = 0, wrSum = 0, wr2Sum = 0, n28 = 0;
    let r7Sum = 0, n7 = 0;
    for (const tr of arm.trades) {
      if (tr.exitTime <= dayStart && tr.exitTime >= look28) {
        const ageDays = (dayStart - tr.exitTime) / DAY;
        const w = Math.exp(-ageDays / 12);
        wSum += w;
        wrSum += w * tr.r;
        wr2Sum += w * tr.r * tr.r;
        n28++;
        if (tr.exitTime >= look7) { r7Sum += tr.r; n7++; }
      }
    }
    const mu = wSum > 0 ? wrSum / wSum : 0;
    const variance = wSum > 0 ? Math.max(0.25, wr2Sum / wSum - mu * mu) : 1.0;
    const shrunkMean = (n28 / (n28 + 5)) * mu;
    const se = Math.sqrt(variance / (n28 + 5));
    const armLcb = n28 >= 4 ? shrunkMean - 0.55 * se : -0.5;
    const mean7 = n7 >= 2 ? (n7 / (n7 + 3)) * (r7Sum / n7) : shrunkMean;
    const slope = clamp(mean7 - shrunkMean, -1.0, 1.0);

    // 6-dim feature vector
    const x = [
      1.0,
      reg.trendEff,
      reg.volRatio,
      reg.autoCorr,
      clamp(shrunkMean, -1.5, 1.5),
      slope,
    ];
    return { x, reg, n28, shrunkMean, armLcb };
  };

  // 2. Strictly Causal Walk-Forward Online Ridge Training & Daily Allocation
  const simEnd = latestEnd;
  const simStart = simEnd - testDays * DAY;
  const trainStartDay = Math.floor((simStart - warmupDays * DAY) / DAY);
  const simStartDay = Math.floor(simStart / DAY);
  const simEndDay = Math.floor((simEnd - 1) / DAY);

  const ridgeByStyle = {
    trend: createRidgeState(6, 10.0),
    revert: createRidgeState(6, 10.0),
  };

  // Pending samples queued to be added to Ridge ONLY after all their trades have closed (exitTime <= currentDayStart)
  const pendingUpdates = [];
  const dailySelections = new Map(); // dayIdx -> { selectedArms, regimeSummary, avgConf }

  const scoreDay = (dayIdx, dayStart) => {
    const scored = [];
    for (const arm of arms) {
      const fv = buildFeatureVec(arm, dayIdx, dayStart);
      if (fv.n28 < 4) continue;
      const ridge = ridgeByStyle[arm.style];
      const pred = predictRidge(ridge, fv.x);
      // Conservative Contextual Lower-Confidence Bound
      const regimeLcb = ridge.n >= 20 ? (pred.mean - 0.55 * pred.se) : fv.armLcb;
      const mlScore = 0.50 * regimeLcb + 0.50 * fv.armLcb;
      scored.push({
        arm,
        mlScore,
        regimeLcb,
        armLcb: fv.armLcb,
        n28: fv.n28,
        reg: fv.reg,
        x: fv.x,
      });
    }
    scored.sort((a, b) => b.mlScore - a.mlScore);

    // Pick top arms respecting: mlScore >= minConfidence, max 1 per symbol, max 1 per asset group (metals/energy/btc)
    const picked = [];
    const usedGroup = new Set();
    const usedSym = new Set();
    for (const item of scored) {
      if (item.mlScore < minConfidence) break;
      if (usedSym.has(item.arm.symbol)) continue;
      if (usedGroup.has(item.arm.group)) continue;
      picked.push(item);
      usedSym.add(item.arm.symbol);
      usedGroup.add(item.arm.group);
      if (picked.length >= maxDailyArms) break;
    }

    // Build compact regime summary across groups
    const regTags = [];
    for (const sym of ['XAUUSD', 'BRUSD', 'BTCUSD']) {
      const r = regimesBySym.get(sym)?.get(dayIdx);
      if (r) regTags.push(`${sym.slice(0, 3)}:${r.regimeTag}`);
    }
    return { picked, scored, regimeSummary: regTags.join(' · ') || '常態盤整' };
  };

  for (let d = trainStartDay; d <= simEndDay; d++) {
    const dayStart = d * DAY;

    // Step A: Flush strictly closed past observations into Online Ridge (Zero Look-Ahead!)
    for (let i = pendingUpdates.length - 1; i >= 0; i--) {
      const item = pendingUpdates[i];
      if (item.maxExitTime <= dayStart) {
        updateRidge(ridgeByStyle[item.style], item.x, clamp(item.dayMeanR, -2.5, 3.0), 1.0);
        pendingUpdates.splice(i, 1);
      }
    }

    // Step B: If inside OOS evaluation period, make today's strictly causal allocation
    if (d >= simStartDay) {
      const sel = scoreDay(d, dayStart);
      dailySelections.set(d, sel);
    }

    // Step C: Record today's realized arm outcomes into pending queue (will ONLY enter Ridge on future days after exitTime <= futureDayStart!)
    for (const arm of arms) {
      const dayTrades = arm.tradesByDay.get(d);
      if (!dayTrades || !dayTrades.length) continue;
      const fv = buildFeatureVec(arm, d, dayStart);
      let sumR = 0, maxExit = 0;
      for (const tr of dayTrades) {
        sumR += tr.r;
        if (tr.exitTime > maxExit) maxExit = tr.exitTime;
      }
      pendingUpdates.push({
        style: arm.style,
        x: fv.x,
        dayMeanR: sumR / dayTrades.length,
        maxExitTime: maxExit,
      });
    }
  }

  // Live Today / Tomorrow Recommendation as of latestEnd
  for (let i = pendingUpdates.length - 1; i >= 0; i--) {
    if (pendingUpdates[i].maxExitTime <= latestEnd) {
      const item = pendingUpdates[i];
      updateRidge(ridgeByStyle[item.style], item.x, clamp(item.dayMeanR, -2.5, 3.0), 1.0);
      pendingUpdates.splice(i, 1);
    }
  }
  const todayDayIdx = Math.floor(latestEnd / DAY);
  const liveRecommendation = scoreDay(todayDayIdx, latestEnd);

  // 3. Chronological Portfolio Execution with Anti-Drawdown Engine
  const allTimesSet = new Set();
  for (const meta of ML_SYMBOLS) {
    const bars = barsBySym.get(meta.symbol) || [];
    for (const b of bars) {
      if (b[0] >= simStart && b[0] < simEnd) allTimesSet.add(b[0]);
    }
  }
  const timeline = [...allTimesSet].sort((a, b) => a - b);

  let equity = capital;
  let peakEquity = capital;
  let maxDdPct = 0;
  let maxDdUsd = 0;
  let consecLosses = 0;
  let cooldownMode = false;
  let virtualRecoveryWins = 0;

  let curDayKey = -1;
  let dayStartEquity = capital;
  let dayHalted = false;

  const openPositions = []; // { arm, side, entry, stop, target, lots, riskUsd, entryTime, maxHoldTime }
  const closedTrades = [];
  const dailyEquityMap = new Map(); // utcDay -> { dateKey, dayStart, equity, ddPct, pnlUsd, pnlR, trades, wins, riskScale }
  const dayStats = new Map(); // utcDay -> { pnlUsd, pnlR, trades, wins, riskScaleSum, riskScaleCnt }
  const dailyMarkedSeries = []; // [ts, eq] for rollingWindows(7, 30, 90)
  const styleStats = { trend: { trades: 0, wins: 0, netUsd: 0, netR: 0 }, revert: { trades: 0, wins: 0, netUsd: 0, netR: 0 } };
  let skippedByDdBrake = 0;
  let skippedByMinLot = 0;
  let skippedByGroupCap = 0;
  let cashDaysCount = 0;

  const computeRiskScale = () => {
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (cooldownMode || ddPct >= maxDdCapPct) {
      cooldownMode = true;
      return 0; // Hard drawdown shield active!
    }
    let scale = 1.0;
    const ratio = ddPct / maxDdCapPct;
    if (ratio >= 0.75) scale = 0.20;
    else if (ratio >= 0.55) scale = 0.40;
    else if (ratio >= 0.30) scale = 0.65;
    if (consecLosses >= 2) scale *= 0.50;
    return scale;
  };

  const closePos = (pos, exitPrice, exitTime, reason) => {
    const { arm } = pos;
    const slipRate = (slipBps + arm.spreadBps * 0.5) / 10000;
    const slipCost = ((pos.entry + exitPrice) / 2) * slipRate * arm.units * pos.lots;
    const feeCost = commissionPerLot * pos.lots;
    const gross = (exitPrice - pos.entry) * pos.side * arm.units * pos.lots;
    const netUsd = gross - slipCost - feeCost;
    const rMult = pos.riskUsd > 0 ? netUsd / pos.riskUsd : 0;

    equity += netUsd;
    if (equity > peakEquity) {
      peakEquity = equity;
      cooldownMode = false;
      virtualRecoveryWins = 0;
    }
    const ddUsd = Math.max(0, peakEquity - equity);
    const ddPct = peakEquity > 0 ? (ddUsd / peakEquity) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;

    if (netUsd > 0) consecLosses = 0;
    else consecLosses++;

    const tradeDay = Math.floor(pos.entryTime / DAY);
    const ds = dayStats.get(tradeDay);
    if (ds) {
      ds.pnlUsd += netUsd;
      ds.pnlR += rMult;
      ds.trades++;
      if (netUsd > 0) ds.wins++;
    }

    const st = styleStats[arm.style];
    if (st) {
      st.trades++;
      if (netUsd > 0) st.wins++;
      st.netUsd += netUsd;
      st.netR += rMult;
    }

    closedTrades.push({
      id: closedTrades.length + 1,
      symbol: arm.symbol,
      pair: arm.pair,
      group: arm.group,
      strategyName: arm.strategyName,
      style: arm.style,
      rr: arm.rr,
      side: pos.side,
      lots: pos.lots,
      volDecimals,
      digits: arm.digits,
      entryTime: pos.entryTime,
      exitTime,
      entry: pos.entry,
      stop: pos.stop,
      target: pos.target,
      exit: exitPrice,
      reason,
      riskScale: pos.riskScale,
      netUsd,
      rMult,
      balanceAfter: equity,
    });
  };

  let lastTwDay = null;
  let lastT = simStart;
  const equityPoints = [{ time: simStart, value: Number(capital.toFixed(2)) }];

  for (const t of timeline) {
    const utcDay = Math.floor(t / DAY);
    const twDay = Math.floor((t + 28800) / DAY);

    if (utcDay !== curDayKey) {
      curDayKey = utcDay;
      dayStartEquity = equity;
      dayHalted = false;
      if (!dayStats.has(utcDay)) {
        dayStats.set(utcDay, { pnlUsd: 0, pnlR: 0, trades: 0, wins: 0, riskScale: computeRiskScale() });
      }
      const sel = dailySelections.get(utcDay);
      if (!sel || !sel.picked.length) cashDaysCount++;
    }

    if (twDay !== lastTwDay) {
      if (lastTwDay != null) {
        const markTs = twDay * DAY - 28800;
        dailyMarkedSeries.push([markTs, equity]);
        equityPoints.push({ time: markTs, value: Number(equity.toFixed(2)) });
      }
      lastTwDay = twDay;
    }

    // 1. Check Bar-Open Gap / Timeout Exits
    for (let i = openPositions.length - 1; i >= 0; i--) {
      const pos = openPositions[i];
      const idx = barIdxBySym.get(pos.arm.symbol)?.get(t);
      if (idx == null) continue;
      const bar = barsBySym.get(pos.arm.symbol)[idx];
      const o = bar[1];
      if (pos.side > 0 ? o <= pos.stop : o >= pos.stop) {
        closePos(pos, o, t, '開盤跳空停損');
        openPositions.splice(i, 1);
      } else if (pos.side > 0 ? o >= pos.target : o <= pos.target) {
        closePos(pos, pos.target, t, '開盤跳空止盈');
        openPositions.splice(i, 1);
      } else if (t >= pos.maxHoldTime) {
        closePos(pos, o, t, '逾時平倉');
        openPositions.splice(i, 1);
      }
    }

    // 2. Daily Loss Halt Check
    if (dailyLossPct > 0 && dayStartEquity > 0) {
      const dayLoss = ((dayStartEquity - equity) / dayStartEquity) * 100;
      if (dayLoss >= dailyLossPct) dayHalted = true;
    }

    // 3. New Bar-Open Entries strictly from Today's ML-Selected Arms
    const sel = dailySelections.get(utcDay);
    if (!dayHalted && sel && sel.picked.length) {
      for (const pick of sel.picked) {
        const arm = pick.arm;
        const sig = arm.sigByTime.get(t);
        if (!sig) continue;

        // If in Hard Drawdown Cooldown Mode, track virtual outcome to exit cooldown safely
        const riskScale = computeRiskScale();
        if (riskScale <= 0) {
          skippedByDdBrake++;
          // Check standalone outcome of this trade to detect regime recovery
          const matchTr = arm.tradesByDay.get(utcDay)?.find(tr => tr.entryTime === t);
          if (matchTr) {
            if (matchTr.r > 0) {
              virtualRecoveryWins++;
              if (virtualRecoveryWins >= 2) {
                cooldownMode = false;
                virtualRecoveryWins = 0;
                // Re-anchor peak slightly below old peak so system can resume at small size
                peakEquity = Math.min(peakEquity, equity / (1 - (maxDdCapPct * 0.72) / 100));
              }
            } else {
              virtualRecoveryWins = 0;
            }
          }
          continue;
        }

        // Group mutual exclusion + maxOpenPos
        if (openPositions.length >= maxOpenPos) { skippedByGroupCap++; continue; }
        if (openPositions.some(p => p.arm.group === arm.group || p.arm.symbol === arm.symbol)) {
          skippedByGroupCap++;
          continue;
        }

        const idx = barIdxBySym.get(arm.symbol)?.get(t);
        if (idx == null) continue;
        const bar = barsBySym.get(arm.symbol)[idx];
        const entry = bar[1];
        const stopDist = (entry - sig.stop) * sig.side;
        if (!Number.isFinite(stopDist) || stopDist <= 0) continue;

        const targetRiskUsd = equity * ((baseRiskPct * riskScale) / 100);
        const slipRate = (slipBps + arm.spreadBps * 0.5) / 10000;
        const lotRisk = stopDist * arm.units + commissionPerLot + entry * slipRate * arm.units;
        if (lotRisk <= 0) continue;

        let lots = Math.floor((targetRiskUsd / lotRisk) * lotScale + 1e-9) / lotScale;
        if (lots < minLot) {
          // Allow 1.25x tolerance only when NOT in heavy drawdown
          if (riskScale >= 0.65 && minLot * lotRisk <= targetRiskUsd * 1.25) {
            lots = minLot;
          } else {
            skippedByMinLot++;
            continue;
          }
        }
        lots = Math.min(0.20, lots);

        openPositions.push({
          arm,
          side: sig.side,
          entry,
          stop: sig.stop,
          target: sig.target,
          lots,
          riskUsd: lots * lotRisk,
          riskScale,
          entryTime: t,
          maxHoldTime: t + sig.holdLimit,
        });
      }
    }

    // 4. Intra-bar SL / TP Exits
    for (let i = openPositions.length - 1; i >= 0; i--) {
      const pos = openPositions[i];
      const idx = barIdxBySym.get(pos.arm.symbol)?.get(t);
      if (idx == null) continue;
      const bar = barsBySym.get(pos.arm.symbol)[idx];
      const [, , h, l] = bar;
      if (pos.side > 0 ? l <= pos.stop : h >= pos.stop) {
        closePos(pos, pos.stop, t + STEP, '觸發停損 SL');
        openPositions.splice(i, 1);
      } else if (pos.side > 0 ? h >= pos.target : l <= pos.target) {
        closePos(pos, pos.target, t + STEP, '觸發止盈 TP');
        openPositions.splice(i, 1);
      }
    }

    lastT = t;
  }

  // Final mark point
  if (lastT > (equityPoints.at(-1)?.time || 0)) {
    equityPoints.push({ time: lastT, value: Number(equity.toFixed(2)) });
    dailyMarkedSeries.push([lastT, equity]);
  }

  // Build daily allocation audit log
  const dailyLog = [];
  for (let d = simStartDay; d <= simEndDay; d++) {
    const sel = dailySelections.get(d);
    const ds = dayStats.get(d);
    if (!sel && !ds) continue;
    dailyLog.push({
      dayIdx: d,
      dayStart: d * DAY,
      regimeSummary: sel?.regimeSummary || '—',
      picked: sel?.picked || [],
      pnlUsd: ds?.pnlUsd || 0,
      pnlR: ds?.pnlR || 0,
      trades: ds?.trades || 0,
      wins: ds?.wins || 0,
      riskScale: ds?.riskScale ?? 1,
    });
  }

  const wins = closedTrades.filter(t => t.netUsd > 0).length;
  const grossWin = closedTrades.filter(t => t.netUsd > 0).reduce((s, t) => s + t.netUsd, 0);
  const grossLoss = closedTrades.filter(t => t.netUsd <= 0).reduce((s, t) => s + Math.abs(t.netUsd), 0);
  const netUsd = equity - capital;
  const retPct = capital > 0 ? (netUsd / capital) * 100 : 0;
  const netR = closedTrades.reduce((s, t) => s + t.rMult, 0);
  const pf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
  const calmar = maxDdPct > 0.1 ? retPct / maxDdPct : (retPct > 0 ? 99 : 0);

  return {
    armCount: arms.length,
    simStart,
    simEnd,
    capital,
    endEquity: equity,
    netUsd,
    retPct,
    netR,
    maxDdPct,
    maxDdUsd,
    pf,
    calmar,
    winRate: closedTrades.length ? (wins / closedTrades.length) * 100 : 0,
    wins,
    losses: closedTrades.length - wins,
    trades: closedTrades,
    openCount: openPositions.length,
    equityPoints,
    windows: [7, 30, 90].map(n => rollingWindows(dailyMarkedSeries, n)),
    dailyLog,
    liveRecommendation,
    styleStats,
    cashDaysCount,
    totalSimDays: simEndDay - simStartDay + 1,
    skippedByDdBrake,
    skippedByMinLot,
    skippedByGroupCap,
  };
}
