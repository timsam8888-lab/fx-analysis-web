/** Per-instrument processing and pre-registered analysis for the pattern-MTF study (pure; Node and browser). */
import { TFS, PATTERNS, wilderAtr, trendStates, lastClosedIndex, detectAt, simulate, fitLogit, holm } from './pattern_engine.mjs';

export const SL_ATR = 1.5, TP_ATR = 2.5, HOLD = 48, RISK = 0.005;
export const CLASSES = ['fx', 'metal', 'index', 'energy'];

/** Aggregate typed 1-minute arrays {t,o,h,l,c} into tf-minute bars [[t,o,h,l,c],...]. */
export function aggregateTyped(m, tf) {
  const out = []; let cur = null;
  for (let i = 0; i < m.t.length; i++) {
    const k = Math.floor(m.t[i] / tf) * tf;
    if (!cur || cur[0] !== k) { if (cur) out.push(cur); cur = [k, m.o[i], m.h[i], m.l[i], m.c[i]]; }
    else { if (m.h[i] > cur[2]) cur[2] = m.h[i]; if (m.l[i] < cur[3]) cur[3] = m.l[i]; cur[4] = m.c[i]; }
  }
  if (cur) out.push(cur); return out;
}

const yearOf = tMin => new Date(tMin * 60000).getUTCFullYear();

/** Build candidate trades and a null pool for one instrument. cost = round-trip cost in price units. */
export function processInstrument(sym, cls, m, cost) {
  const tfBars = {}, tfState = {};
  for (const tf of TFS) { tfBars[tf] = tf === 1 ? null : aggregateTyped(m, tf); }
  // 1-minute trend state straight from typed arrays (avoid a 5M-element array of arrays)
  tfBars[1] = { length: m.t.length, typed: m };
  const m1Bars = { length: m.t.length };
  const m1Close = Array.from(m.c);
  { const n = 20, a = 2 / (n + 1), e = new Float64Array(m1Close.length), st = new Int8Array(m1Close.length);
    for (let i = 0; i < m1Close.length; i++) { e[i] = i ? a * m1Close[i] + (1 - a) * e[i - 1] : m1Close[0];
      if (i >= n + 3) st[i] = (m1Close[i] > e[i] && e[i] > e[i - 3]) ? 1 : (m1Close[i] < e[i] && e[i] < e[i - 3]) ? -1 : 0; }
    tfState[1] = st; }
  for (const tf of TFS) if (tf !== 1) tfState[tf] = trendStates(tfBars[tf]);
  const h1 = tfBars[60], atr = wilderAtr(h1);
  const decisionTimes = h1.map(b => b[0] + 60); // close of each 1H bar
  const idx = {};
  for (const tf of TFS) {
    if (tf === 1) { const out = new Int32Array(decisionTimes.length); let j = -1;
      for (let k = 0; k < decisionTimes.length; k++) { while (j + 1 < m.t.length && m.t[j + 1] + 1 <= decisionTimes[k]) j++; out[k] = j; } idx[1] = out; }
    else idx[tf] = lastClosedIndex(tfBars[tf], tf, decisionTimes);
  }
  // rolling median ATR (500 bars) for a volatility regime feature
  const atrRel = new Float64Array(h1.length).fill(NaN);
  for (let i = 500; i < h1.length; i += 1) {
    if (i % 24 === 0 || isNaN(atrRel[i - 1])) { const w = atr.slice(i - 500, i).filter(x => x > 0).sort((a, b) => a - b); atrRel._med = w[w.length >> 1]; }
    atrRel[i] = atr[i - 1] / atrRel._med;
  }
  const trades = [];
  let busyUntil = -1;
  for (let i = 60; i < h1.length - 2; i++) {
    if (i <= busyUntil) continue;
    const sig = detectAt(h1, atr, i); if (!sig) continue;
    const a = atr[i - 1], e = i + 1;
    // skip if next bar is a weekend/holiday gap (> 1 hour later)
    if (h1[e][0] - h1[i][0] > 60 * 6) continue;
    const res = simulate(h1, e, sig.side, SL_ATR * a, TP_ATR * a, HOLD); if (!res) continue;
    const costR = cost / (SL_ATR * a), Rg = res.gross / (SL_ATR * a);
    const f = TFS.map(tf => { const j = idx[tf][i]; return j >= 0 ? tfState[tf][j] * sig.side : 0; });
    const hour = Math.floor(((h1[i][0] + 60) % 1440) / 60);
    trades.push({ sym, cls, pattern: sig.pattern, side: sig.side, t: h1[e][0], year: yearOf(h1[e][0]), tExit: h1[res.exitIdx][0] + 60,
      Rg, costR, R: Rg - costR, f, aligned: f.filter(v => v > 0).length, atrRel: atrRel[i], hour });
    busyUntil = res.exitIdx;
  }
  // null pool: every entry bar, both sides, same exits and cost, keyed by year
  const pool = { 1: {}, '-1': {} };
  for (let e = 61; e < h1.length - 1; e += 1) {
    const a = atr[e - 2]; if (!(a > 0)) continue;
    const y = yearOf(h1[e][0]);
    for (const side of [1, -1]) {
      const r = simulate(h1, e, side, SL_ATR * a, TP_ATR * a, HOLD); if (!r) continue;
      (pool[side][y] ||= []).push(r.gross / (SL_ATR * a) - cost / (SL_ATR * a));
    }
  }
  return { trades, pool, nH1: h1.length };
}

// ---------- analysis ----------
const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1)); };

export function features(tr) {
  const pat = PATTERNS.map(p => (tr.pattern === p ? 1 : 0)), cl = CLASSES.map(c => (tr.cls === c ? 1 : 0));
  const ar = Number.isFinite(tr.atrRel) ? Math.min(3, tr.atrRel) - 1 : 0;
  return [...pat, ...tr.f, ar, Math.sin(2 * Math.PI * tr.hour / 24), Math.cos(2 * Math.PI * tr.hour / 24), ...cl];
}

/** Rule B: walk-forward logit; returns the set of trades (from `fromYear`) passing the expected-value gate. */
export function ruleB(trades, fromYear = 2013, margin = 0.10) {
  const out = []; const years = [...new Set(trades.map(t => t.year))].sort();
  for (const Y of years) {
    if (Y < fromYear) continue;
    const train = trades.filter(t => yearOf(t.tExit) < Y); const test = trades.filter(t => t.year === Y);
    if (train.length < 300 || !test.length) continue;
    const f = fitLogit(train.map(features), train.map(t => (t.Rg > 0 ? 1 : 0)), 1.0, 300, 0.2);
    for (const t of test) { const p = f(features(t)); if (p * (TP_ATR / SL_ATR) - (1 - p) - t.costR > margin) out.push({ ...t, p }); }
  }
  return out;
}

export function nullMeans(trades, pools, n, rand) {
  const res = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0, c = 0;
    for (const t of trades) { const arr = pools[t.sym]?.[t.side]?.[t.year]; if (!arr || !arr.length) continue; s += arr[Math.floor(rand() * arr.length)]; c++; }
    res[k] = s / (c || 1);
  }
  return res;
}

/** Daily portfolio returns (fixed capital, RISK per trade) booked on exit day, over all weekdays in [d0, d1]. */
export function dailyReturns(trades, d0, d1, costMult = 1) {
  const m = new Map();
  for (const t of trades) { const d = Math.floor(t.tExit / 1440); m.set(d, (m.get(d) || 0) + RISK * (t.Rg - costMult * t.costR)); }
  const out = [];
  for (let d = d0; d <= d1; d++) { const wd = new Date(d * 86400000).getUTCDay(); if (wd === 0 || wd === 6) continue; out.push(m.get(d) || 0); }
  return out;
}

export function sharpe(x) { const s = sd(x); return s > 0 ? mean(x) / s * Math.sqrt(252) : NaN; }
export function maxDD(x) { let eq = 0, pk = 0, dd = 0; for (const v of x) { eq += v; pk = Math.max(pk, eq); dd = Math.min(dd, eq - pk); } return dd; }
export function bootCI(x, rand, n = 4000, block = 10) {
  const T = x.length, out = new Float64Array(n);
  for (let b = 0; b < n; b++) { let i = Math.floor(rand() * T), s = 0, s2 = 0;
    for (let t = 0; t < T; t++) { if (t > 0) i = rand() < 1 / block ? Math.floor(rand() * T) : (i + 1) % T; s += x[i]; s2 += x[i] * x[i]; }
    const m = s / T; out[b] = m / Math.sqrt(Math.max(1e-18, (s2 - T * m * m) / (T - 1))) * Math.sqrt(252); }
  out.sort(); return [out[Math.floor(0.05 * n)], out[Math.floor(0.95 * n)]];
}
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

export function summarize(set, pools, d0, d1, rand, nNull = 2000) {
  const R = set.map(t => t.R), daily = dailyReturns(set, d0, d1), daily2 = dailyReturns(set, d0, d1, 2);
  const nm = nullMeans(set, pools, nNull, rand), obs = mean(R);
  return { n: set.length, perYear: +(set.length / ((d1 - d0) / 365.25)).toFixed(1), winRate: +(set.filter(t => t.Rg > 0).length / (set.length || 1)).toFixed(3),
    meanR: +obs.toFixed(4), meanRgross: +mean(set.map(t => t.Rg)).toFixed(4), meanCostR: +mean(set.map(t => t.costR)).toFixed(4),
    nullMeanR: +mean(Array.from(nm)).toFixed(4), p: (1 + Array.from(nm).filter(v => v >= obs).length) / (1 + nNull),
    SR: +sharpe(daily).toFixed(3), CI90: bootCI(daily, rand).map(v => +v.toFixed(3)), annRet: +(mean(daily) * 252 * 100).toFixed(2),
    maxDDpct: +(maxDD(daily) * 100).toFixed(1), SR2xCost: +sharpe(daily2).toFixed(3), _daily: daily };
}

export function analyze(trades, pools, opts = {}) {
  const rand = rng(opts.seed ?? 20261209), C0 = Math.floor(Date.UTC(2016, 0, 1) / 86400000), C1 = Math.floor(Date.UTC(2026, 10, 30) / 86400000);
  const inConf = t => t.t >= C0 * 1440 && t.t <= (C1 + 1) * 1440;
  const base = trades.filter(inConf), A = base.filter(t => t.aligned >= 4), B = ruleB(trades).filter(inConf);
  const S = { H1_base: summarize(base, pools, C0, C1, rand), H2_ruleA: summarize(A, pools, C0, C1, rand), H3_ruleB: summarize(B, pools, C0, C1, rand) };
  const h = holm({ H1_base: S.H1_base.p, H2_ruleA: S.H2_ruleA.p, H3_ruleB: S.H3_ruleB.p });
  for (const k of Object.keys(S)) S[k].holm = +h[k].toFixed(4);
  // halves and classes for tier B
  const mid = Math.floor(Date.UTC(2021, 0, 1) / 86400000);
  for (const k of Object.keys(S)) {
    const set = k === 'H1_base' ? base : k === 'H2_ruleA' ? A : B;
    S[k].half1MeanR = +mean(set.filter(t => t.t < mid * 1440).map(t => t.R)).toFixed(4);
    S[k].half2MeanR = +mean(set.filter(t => t.t >= mid * 1440).map(t => t.R)).toFixed(4);
    S[k].byClassMeanR = Object.fromEntries(CLASSES.map(c => [c, +mean(set.filter(t => t.cls === c).map(t => t.R)).toFixed(4)]));
    S[k].byPattern = Object.fromEntries(PATTERNS.map(p => { const s = set.filter(t => t.pattern === p); return [p, { n: s.length, win: +(s.filter(t => t.Rg > 0).length / (s.length || 1)).toFixed(3), meanR: +mean(s.map(t => t.R)).toFixed(4) }]; }));
    delete S[k]._daily;
  }
  return S;
}
