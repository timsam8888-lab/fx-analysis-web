/** IBS long on 5 tech ETFs with a portfolio gross-exposure cap (research/ibs-tech-cap).
 *  Pure; runs in Node and in the browser. Rules: PREREG.md.
 */
import { nullMeans } from '../ibs-etf-screen/etf_engine.mjs';
import { rng, bootCI, sharpe, maxDD } from '../pattern-mtf/runner.mjs';

const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);

/** Trades entered the same day share one budget: w = min(0.01/sig,5), scaled so sum(w) <= G.
 *  Returns daily (aligned to dayKeys, booked on exit day) and per-signal-day gross info. */
export function cappedPortfolio(set, dayKeys, G, cost_bps, cm = 1) {
  const byEntry = new Map();
  for (const t of set) { if (!byEntry.has(t.day)) byEntry.set(t.day, []); byEntry.get(t.day).push(t); }
  const book = new Map(), gross = [];
  for (const [day, ts] of [...byEntry].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const w = ts.map(t => Math.min(0.01 / t.sig, 5));
    const sum = w.reduce((a, b) => a + b, 0);
    const k = sum > G ? G / sum : 1;
    gross.push({day, g: sum * k, capped: sum > G});
    ts.forEach((t, i) => {
      const r = w[i] * k * (t.side * t.raw - cm * cost_bps / 10000);
      book.set(t.exitDay, (book.get(t.exitDay) || 0) + r);
    });
  }
  return {daily: dayKeys.map(d => book.get(d) || 0), gross};
}

/** H1 statistics over [from,to] (signal day). allRows = trades() output incl. side 0 rows (null pool). */
export function study(allRows, o) {
  const rand = rng(o.seed ?? 20261209);
  const rows = allRows.filter(t => t.day >= o.from && t.day <= o.to);
  const set = rows.filter(t => t.side === 1);
  const dayKeys = [...new Set(rows.map(t => t.exitDay))].sort();
  const obs = mean(set.map(t => t.u));
  const nm = Array.from(nullMeans(set, rows, o.nNull ?? 5000, rand));
  const base = cappedPortfolio(set, dayKeys, o.G, o.cost_bps, 1), stress = cappedPortfolio(set, dayKeys, o.G, o.cost_bps, 2);
  const meanIn = (a, b) => mean(set.filter(t => t.day >= a && t.day <= b).map(t => t.u));
  const bySym = {};
  for (const s of [...new Set(set.map(t => t.sym))].sort()) {
    const ss = set.filter(t => t.sym === s);
    bySym[s] = {n: ss.length, hit: +(ss.filter(t => t.raw > 0).length / ss.length).toFixed(3), meanU: +mean(ss.map(t => t.u)).toFixed(4)};
  }
  const g = base.gross;
  return {
    n: set.length, firstDay: set.length ? set.reduce((m, t) => (t.day < m ? t.day : m), '99999999') : null,
    lastDay: set.length ? set.reduce((m, t) => (t.day > m ? t.day : m), '00000000') : null,
    hit: +(set.filter(t => t.raw > 0).length / (set.length || 1)).toFixed(3),
    meanU: +obs.toFixed(4), nullMeanU: +mean(nm).toFixed(4),
    p: +((1 + nm.filter(v => v >= obs).length) / (1 + nm.length)).toFixed(4),
    SR: +sharpe(base.daily).toFixed(3), CI90: bootCI(base.daily, rand, o.nBoot ?? 4000).map(v => +v.toFixed(3)),
    SR2xCost: +sharpe(stress.daily).toFixed(3),
    annRetPct: +(mean(base.daily) * 252 * 100).toFixed(2), maxDDpct: +(maxDD(base.daily) * 100).toFixed(1),
    avgGross: +mean(g.map(x => x.g)).toFixed(3), maxGross: g.length ? Math.max(...g.map(x => x.g)) : 0,
    cappedShare: +(g.filter(x => x.capped).length / (g.length || 1)).toFixed(3), signalDays: g.length,
    halves: (o.halves || []).map(([a, b]) => ({from: a, to: b, meanU: +meanIn(a, b).toFixed(4)})), bySym,
  };
}
