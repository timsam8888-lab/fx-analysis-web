/** IBS (internal bar strength) mean-reversion study engine (pure; Node and browser).
 *  Input: typed 1-minute arrays {t,o,h,l,c}, t = minutes since epoch on a fixed EST clock (no DST), as HistData ships.
 */
import { rng, bootCI, sharpe, maxDD } from '../pattern-mtf/runner.mjs';
import { holm } from '../pattern-mtf/pattern_engine.mjs';

export const US_RATE = {2009: 0.42, 2010: 0.29, 2011: 0.21, 2012: 0.2, 2013: 0.14, 2014: 0.12, 2015: 0.23, 2016: 0.64, 2017: 1.15, 2018: 2.19,
  2019: 2.21, 2020: 0.5, 2021: 0.12, 2022: 2.59, 2023: 5.23, 2024: 4.97, 2025: 4.11, 2026: 3.81}; // % p.a., FRED US 3M yearly mean
export const DIV_YIELD = 1.5; // % p.a. assumed index dividend yield (futures carry = r - d)

export function isDST(y, m, d) { // US rules since 2007, date-level
  const nthSun = (yy, mm, n) => { const f = new Date(Date.UTC(yy, mm - 1, 1)).getUTCDay(); return 1 + ((7 - f) % 7) + 7 * (n - 1); };
  if (m < 3 || m > 11) return false; if (m > 3 && m < 11) return true;
  return m === 3 ? d >= nthSun(y, 3, 2) : d < nthSun(y, 11, 1);
}

/** Convert an EST-clock minute to New York local minute (adds 60 during DST, judged on the EST date). */
export function toET(tEst) { const dt = new Date(tEst * 60000); return tEst + (isDST(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()) ? 60 : 0); }

/**
 * Daily bars.
 *  kind 'index': session 09:30-16:00 ET; IBS from bars starting in [09:30, 15:55); signal close = close of the 15:54 bar;
 *                entry/exit price = close of the last bar starting before 16:00.
 *  kind 'fx':    session 17:00 (previous day) - 17:00 ET; IBS from bars in [17:00, 16:50); signal close = close of the 16:49 bar;
 *                entry/exit price = close of the last bar starting before 16:55.
 *  Returns [{day:'YYYYMMDD', H, L, Csig, P}] with IBS = (Csig-L)/(H-L).
 */
export function dailyBars(m, kind) {
  const days = new Map();
  for (let i = 0; i < m.t.length; i++) {
    const et = toET(m.t[i]); let mod, dayKey;
    if (kind === 'index') {
      mod = ((et % 1440) + 1440) % 1440; if (mod < 570 || mod >= 960) continue;
      const dt = new Date(et * 60000); dayKey = dt.toISOString().slice(0, 10).replace(/-/g, '');
    } else {
      const shifted = et + 7 * 60; // 17:00 ET -> 00:00 of the session day
      mod = ((shifted % 1440) + 1440) % 1440; // 0 = 17:00 ET, 1435 = 16:55 ET
      const dt = new Date(shifted * 60000); dayKey = dt.toISOString().slice(0, 10).replace(/-/g, '');
    }
    let d = days.get(dayKey); if (!d) { d = {day: dayKey, H: -Infinity, L: Infinity, Csig: NaN, P: NaN}; days.set(dayKey, d); }
    const sigEnd = kind === 'index' ? 955 : 1430;    // bars starting before 15:55 / 16:50 count for IBS
    const entryEnd = kind === 'index' ? 960 : 1435; // last bar before 16:00 / 16:55 gives the trade price
    if (mod < sigEnd) { if (m.h[i] > d.H) d.H = m.h[i]; if (m.l[i] < d.L) d.L = m.l[i]; d.Csig = m.c[i]; }
    if (mod < entryEnd) d.P = m.c[i];
  }
  return [...days.values()].filter(d => Number.isFinite(d.Csig) && Number.isFinite(d.P) && d.H > d.L).sort((a, b) => (a.day < b.day ? -1 : 1));
}

/**
 * Trades for one instrument. Long when IBS < lo, short when IBS > hi; enter at day t price P, exit at next day's P.
 * Return in "risk units": side*(Pexit/P - 1)/sigma - cost/(P*sigma) - financing/sigma, sigma = std of the last 20 daily returns (days < t).
 */
export function trades(days, sym, kind, cost, lo = 0.2, hi = 0.8) {
  const out = [], ret = days.map((d, i) => (i ? d.P / days[i - 1].P - 1 : NaN));
  for (let i = 21; i < days.length - 1; i++) {
    const d = days[i], nx = days[i + 1];
    const gapDays = (Date.UTC(+nx.day.slice(0, 4), +nx.day.slice(4, 6) - 1, +nx.day.slice(6)) - Date.UTC(+d.day.slice(0, 4), +d.day.slice(4, 6) - 1, +d.day.slice(6))) / 864e5;
    if (gapDays > 4) continue;
    const w = ret.slice(i - 20, i); const mu = w.reduce((a, b) => a + b, 0) / 20;
    const sig = Math.sqrt(w.reduce((a, b) => a + (b - mu) ** 2, 0) / 19); if (!(sig > 0)) continue;
    const ibs = (d.Csig - d.L) / (d.H - d.L);
    const side = ibs < lo ? 1 : ibs > hi ? -1 : 0;
    const y = +d.day.slice(0, 4);
    const fin = kind === 'index' ? ((US_RATE[y] ?? 2) - DIV_YIELD) / 100 / 365 * gapDays : 0; // long pays, short earns
    const raw = nx.P / d.P - 1;
    out.push({sym, kind, day: d.day, year: y, ibs, side, sig, raw, costU: cost / (d.P * sig), finU: fin / sig,
      u: side === 0 ? 0 : side * raw / sig - cost / (d.P * sig) - side * fin / sig, exitDay: nx.day});
  }
  return out; // includes side 0 days (needed for the random-day null)
}

const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const uOf = (x, side, cm = 1) => side * x.raw / x.sig - cm * x.costU - side * x.finU;

/** Random-day null: same number of trades per (instrument, year, side), drawn from all eligible days of that instrument-year. */
export function nullMeans(set, allDays, n, rand) {
  const groups = new Map(); for (const t of set) { const k = t.sym + '|' + t.year + '|' + t.side; groups.set(k, (groups.get(k) || 0) + 1); }
  const pools = new Map(); for (const d of allDays) { const k = d.sym + '|' + d.year; if (!pools.has(k)) pools.set(k, []); pools.get(k).push(d); }
  const res = new Float64Array(n);
  for (let r = 0; r < n; r++) { let s = 0, c = 0;
    for (const [k, cnt] of groups) { const [sym, year, side] = k.split('|'); const p = pools.get(sym + '|' + year); if (!p) continue;
      for (let j = 0; j < cnt; j++) { s += uOf(p[Math.floor(rand() * p.length)], +side); c++; } }
    res[r] = s / (c || 1); }
  return res;
}

/** Portfolio daily returns: each trade weight = 1% daily-vol target / sigma (cap 5x), booked on the exit day. */
export function portfolio(set, allDayKeys, cm = 1) {
  const m = new Map();
  for (const t of set) { const w = Math.min(0.01 / t.sig, 5); const r = w * (t.side * t.raw - cm * t.costU * t.sig - t.side * t.finU * t.sig); m.set(t.exitDay, (m.get(t.exitDay) || 0) + r); }
  return allDayKeys.map(k => m.get(k) || 0);
}

export function study(allDays, opts = {}) {
  const rand = rng(opts.seed ?? 20261209), C0 = '20160101', C1 = '20261130';
  const conf = allDays.filter(t => t.day >= C0 && t.day <= C1);
  const dayKeys = [...new Set(conf.map(t => t.exitDay))].sort();
  const sets = {
    H1_index_long: conf.filter(t => t.kind === 'index' && t.side === 1),
    H2_index_short: conf.filter(t => t.kind === 'index' && t.side === -1),
    H3_fx_gold_both: conf.filter(t => t.kind === 'fx' && t.side !== 0),
  };
  const S = {};
  for (const [k, set] of Object.entries(sets)) {
    const obs = mean(set.map(t => t.u)), nm = nullMeans(set, conf, opts.nNull ?? 5000, rand);
    const daily = portfolio(set, dayKeys), daily2 = portfolio(set, dayKeys, 2);
    const half = (a, b) => mean(set.filter(t => t.day >= a && t.day <= b).map(t => t.u));
    const bySym = {}; for (const s of [...new Set(set.map(t => t.sym))]) { const ss = set.filter(t => t.sym === s); bySym[s] = {n: ss.length, meanU: +mean(ss.map(t => t.u)).toFixed(4), hit: +(ss.filter(t => t.side * t.raw > 0).length / ss.length).toFixed(3)}; }
    S[k] = {n: set.length, perYear: +(set.length / 10.9).toFixed(1), hitRate: +(set.filter(t => t.side * t.raw > 0).length / (set.length || 1)).toFixed(3),
      meanU: +obs.toFixed(4), meanCostU: +mean(set.map(t => t.costU)).toFixed(4), nullMeanU: +mean(Array.from(nm)).toFixed(4),
      p: (1 + Array.from(nm).filter(v => v >= obs).length) / (1 + nm.length), SR: +sharpe(daily).toFixed(3), CI90: bootCI(daily, rand).map(v => +v.toFixed(3)),
      annRetPct: +(mean(daily) * 252 * 100).toFixed(2), maxDDpct: +(maxDD(daily) * 100).toFixed(1), SR2xCost: +sharpe(daily2).toFixed(3),
      half1MeanU: +half('20160101', '20201231').toFixed(4), half2MeanU: +half('20210101', C1).toFixed(4), bySym};
  }
  const h = holm(Object.fromEntries(Object.entries(S).map(([k, v]) => [k, v.p])));
  for (const k of Object.keys(S)) { S[k].holm = +h[k].toFixed(4); S[k].p = +S[k].p.toFixed(4); }
  return S;
}
