/** Out-of-sample IBS test on non-US equity indices (pure; Node and browser).
 *  Rules identical to research/ibs H1: long when IBS < 0.2 measured just before the cash close, enter at the close,
 *  exit at the next day's close. HistData timestamps are EST without DST (UTC-5 fixed).
 */
import { trades, nullMeans, portfolio } from '../ibs/ibs_engine.mjs';
import { rng, bootCI, sharpe, maxDD } from '../pattern-mtf/runner.mjs';
import { holm } from '../pattern-mtf/pattern_engine.mjs';

const lastSunday = (y, m) => { const d = new Date(Date.UTC(y, m, 0)); return d.getUTCDate() - d.getUTCDay(); }; // m = 1..12
const nthSunday = (y, m, n) => { const f = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); return 1 + ((7 - f) % 7) + 7 * (n - 1); };

/** Summer-time flag by UTC date (date-level, good enough for daytime sessions). */
export function dstOn(rule, y, m, d) {
  if (rule === 'eu') { if (m < 3 || m > 10) return false; if (m > 3 && m < 10) return true;
    return m === 3 ? d >= lastSunday(y, 3) : d < lastSunday(y, 10); }
  if (rule === 'au') { if (m > 4 && m < 10) return false; if (m < 4 || m > 10) return true;
    return m === 10 ? d >= nthSunday(y, 10, 1) : d < nthSunday(y, 4, 1); }
  return false;
}

/** Cash sessions in local time (minutes). closeFn may depend on the date (Tokyo extended to 15:30 on 2024-11-05). */
export const SESSIONS = {
  GRXEUR: { name: 'DAX', std: 60, rule: 'eu', open: 540, close: () => 1050 },
  FRXEUR: { name: 'CAC 40', std: 60, rule: 'eu', open: 540, close: () => 1050 },
  ETXEUR: { name: 'Euro Stoxx 50', std: 60, rule: 'eu', open: 540, close: () => 1050 },
  UKXGBP: { name: 'FTSE 100', std: 0, rule: 'eu', open: 480, close: () => 990 },
  JPXJPY: { name: 'Nikkei 225', std: 540, rule: 'none', open: 540, close: day => (day >= '20241105' ? 930 : 900) },
  AUXAUD: { name: 'ASX 200', std: 600, rule: 'au', open: 600, close: () => 960 },
  HKXHKD: { name: 'Hang Seng', std: 480, rule: 'none', open: 570, close: () => 960 },
};

/** EST-clock minute -> local minute for a session spec. */
export function toLocal(tEst, spec) {
  const utc = tEst + 300; const dt = new Date(utc * 60000);
  const on = dstOn(spec.rule, dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  return utc + spec.std + (on ? 60 : 0);
}

/** Daily bars: IBS window = bars starting in [open, close-6min], C = close of the bar starting at close-6min;
 *  trade price P = close of the last bar starting before the cash close. */
export function dailyBarsLocal(m, spec) {
  const days = new Map();
  for (let i = 0; i < m.t.length; i++) {
    const lt = toLocal(m.t[i], spec), mod = ((lt % 1440) + 1440) % 1440;
    const dayKey = new Date(lt * 60000).toISOString().slice(0, 10).replace(/-/g, '');
    const close = spec.close(dayKey);
    if (mod < spec.open || mod >= close) continue;
    let d = days.get(dayKey); if (!d) { d = { day: dayKey, H: -Infinity, L: Infinity, Csig: NaN, P: NaN }; days.set(dayKey, d); }
    if (mod <= close - 6) { if (m.h[i] > d.H) d.H = m.h[i]; if (m.l[i] < d.L) d.L = m.l[i]; d.Csig = m.c[i]; }
    d.P = m.c[i];
  }
  return [...days.values()].filter(d => Number.isFinite(d.Csig) && Number.isFinite(d.P) && d.H > d.L).sort((a, b) => (a.day < b.day ? -1 : 1));
}

const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);

function summarize(set, conf, dayKeys, rand, nNull) {
  const obs = mean(set.map(t => t.u)), nm = nullMeans(set, conf, nNull, rand);
  const daily = portfolio(set, dayKeys), daily2 = portfolio(set, dayKeys, 2);
  const bySym = {}; for (const s of [...new Set(set.map(t => t.sym))]) { const ss = set.filter(t => t.sym === s);
    bySym[s] = { n: ss.length, meanU: +mean(ss.map(t => t.u)).toFixed(4), hit: +(ss.filter(t => t.raw > 0).length / ss.length).toFixed(3) }; }
  const byYear = {}; for (const t of set) (byYear[t.year] ||= []).push(t.u);
  return { n: set.length, hitRate: +(set.filter(t => t.raw > 0).length / (set.length || 1)).toFixed(3), meanU: +obs.toFixed(4),
    nullMeanU: +mean(Array.from(nm)).toFixed(4), p: (1 + Array.from(nm).filter(v => v >= obs).length) / (1 + nm.length),
    SR: +sharpe(daily).toFixed(3), CI90: bootCI(daily, rand).map(v => +v.toFixed(3)), annRetPct: +(mean(daily) * 252 * 100).toFixed(2),
    maxDDpct: +(maxDD(daily) * 100).toFixed(1), SR2xCost: +sharpe(daily2).toFixed(3), bySym,
    yearsPositive: Object.values(byYear).filter(a => mean(a) > 0).length + '/' + Object.keys(byYear).length };
}

/** H1: pooled long IBS < 0.2 over the whole period; H2: the same from 2016 (the US study's window). */
export function studyIntl(allDays, opts = {}) {
  const rand = rng(opts.seed ?? 20261209), nNull = opts.nNull ?? 5000;
  const out = {};
  for (const [k, a, b] of [['H1_pooled_2010_2026', '20100101', '20261130'], ['H2_pooled_2016_2026', '20160101', '20261130']]) {
    const conf = allDays.filter(t => t.day >= a && t.day <= b), dayKeys = [...new Set(conf.map(t => t.exitDay))].sort();
    out[k] = summarize(conf.filter(t => t.side === 1), conf, dayKeys, rand, nNull);
  }
  const h = holm({ H1_pooled_2010_2026: out.H1_pooled_2010_2026.p, H2_pooled_2016_2026: out.H2_pooled_2016_2026.p });
  for (const k of Object.keys(out)) { out[k].holm = +h[k].toFixed(4); out[k].p = +out[k].p.toFixed(4); }
  return out;
}

export { trades };
