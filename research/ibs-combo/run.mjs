// research/ibs-combo runner. Usage: IBS_M1_DIR=<dir with SPXUSD.csv, NSXUSD.csv (minute-since-epoch EST clock,o,h,l,c)>
//   node run.mjs power   -> label counts and minimum detectable D only (no returns printed)
//   node run.mjs run     -> full pre-registered run, writes results.json
import fs from 'node:fs';
import {dailyBars, trades, toET, US_RATE} from '../ibs/ibs_engine.mjs';
import {rng, bootCI, sharpe, maxDD} from '../pattern-mtf/runner.mjs';
import {smaLabels, vixLabels, diffStat, permP, nightsHeld, swapRate, mt5Daily, mde, holm, deflatedSharpe} from './combo_engine.mjs';

const MODE = process.argv[2] || 'power';
const DIR = process.env.IBS_M1_DIR || '.';
const SYMS = ['SPXUSD', 'NSXUSD'];
const RESEARCH_COST = {SPXUSD: 0.35, NSXUSD: 1.0};
const MT5 = {SPXUSD: {spread: 0.5, contract: 100, longPts: -128.022}, NSXUSD: {spread: 1.5, contract: 10, longPts: -47.084}};
const W = {strict: ['20101114', '20151231'], recent: ['20160101', '20261130'], full: ['20101114', '20261130']};
const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const inW = (d, w) => d >= W[w][0] && d <= W[w][1];

function load(sym) {
  const L = fs.readFileSync(`${DIR}/${sym}.csv`, 'utf8').split('\n'); const n = L.length - 1;
  const m = {t: new Float64Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n)}; let k = 0;
  for (const ln of L) { if (!ln) continue; const p = ln.split(','); m.t[k] = +p[0]; m.o[k] = +p[1]; m.h[k] = +p[2]; m.l[k] = +p[3]; m.c[k] = +p[4]; k++; }
  return m;
}
/** day -> close of the last 1-minute bar starting in [09:25, 09:35) ET (the 09:35 price). */
function price935(m) {
  const out = new Map();
  for (let i = 0; i < m.t.length; i++) { const et = toET(m.t[i]), mod = ((et % 1440) + 1440) % 1440;
    if (mod >= 565 && mod < 575) out.set(new Date(et * 60000).toISOString().slice(0, 10).replace(/-/g, ''), m.c[i]); }
  return out;
}
const vix = fs.readFileSync('vix_daily.csv', 'utf8').trim().split('\n').slice(1).map(l => { const [d, c] = l.split(','); return [d, +c]; });

const all = [], base = [], c1 = new Map(), c2 = new Map(), P = {}, Pref = {}, p935 = {}, dayKeysAll = new Set();
for (const sym of SYMS) {
  const m = load(sym), days = dailyBars(m, 'index');
  P[sym] = new Map(days.map(d => [d.day, d.P]));
  Pref[sym] = mean(days.slice(-20).map(d => d.P));
  for (const [d, l] of smaLabels(days, 200)) c1.set(sym + '|' + d, l);
  for (const [d, l] of vixLabels(vix, days.map(d => d.day), 20)) c2.set(sym + '|' + d, l);
  if (MODE === 'run') p935[sym] = price935(m);
  const tr = trades(days, sym, 'index', RESEARCH_COST[sym], 0.2, 0.8);
  for (const t of tr) { dayKeysAll.add(t.exitDay); all.push(t); if (t.side === 1) base.push({...t, P: P[sym].get(t.day)}); }
}
const key = t => t.sym + '|' + t.day;
const CANDS = {C1_trend_sma200: c1, C2_vix_above_20d: c2};

if (MODE === 'power') {
  const out = {};
  for (const [name, lab] of Object.entries(CANDS)) { out[name] = {};
    for (const w of Object.keys(W)) { const set = base.filter(t => inW(t.day, w));
      let nk = 0, nr = 0, nu = 0; for (const t of set) { const l = lab.get(key(t)); if (l === true) nk++; else if (l === false) nr++; else nu++; }
      out[name][w] = {nk, nr, unlabeled: nu, mdeD: +mde(nk, nr).toFixed(3)}; } }
  out.Pref = Pref; out.baseN = Object.fromEntries(Object.keys(W).map(w => [w, base.filter(t => inW(t.day, w)).length]));
  console.log(JSON.stringify(out, null, 1)); process.exit(0);
}

// ---------- full run ----------
const SEED = 20261210, NPERM = 10000;
const swapOpts = sym => ({longPts: MT5[sym].longPts, contract: MT5[sym].contract, Pref: Pref[sym], rateNow: US_RATE[2026], rates: US_RATE});
const costOf = cm => t => {
  const s = MT5[t.sym];
  const frac = s.spread / Pref[t.sym] + 6 / (s.contract * t.P);
  const fin = nightsHeld(t.day, t.exitDay) * swapRate(t.year, swapOpts(t.sym)) / 360;
  return {frac: cm * frac, fin: cm * fin};
};
const keysIn = w => [...dayKeysAll].filter(d => inW(d, w)).sort();
function strat(set, w, cm = 1) {
  const rand = rng(SEED);
  const daily = mt5Daily(set.filter(t => inW(t.day, w)), keysIn(w), {G: 2, costOf: costOf(cm)});
  return {n: set.filter(t => inW(t.day, w)).length, SR: +sharpe(daily).toFixed(3), CI90: bootCI(daily, rand, 4000).map(v => +v.toFixed(3)),
    annPct: +(mean(daily) * 252 * 100).toFixed(2), maxDDpct: +(maxDD(daily) * 100).toFixed(1), daily};
}
const res = {Pref, candidates: {}, baseline: {}, descriptive: {}};
for (const w of Object.keys(W)) { const s = strat(base, w), s2 = strat(base, w, 2);
  res.baseline[w] = {n: s.n, meanU: +mean(base.filter(t => inW(t.day, w)).map(t => t.u)).toFixed(4), SR: s.SR, CI90: s.CI90, SR2x: s2.SR, annPct: s.annPct, maxDDpct: s.maxDDpct,
    DSR24: +deflatedSharpe(s.daily, 24).toFixed(3)}; }

const strictP = [];
for (const [name, lab] of Object.entries(CANDS)) {
  const r = {}; const kept = base.filter(t => lab.get(key(t)) === true);
  for (const w of Object.keys(W)) {
    const set = base.filter(t => inW(t.day, w)); const st = diffStat(set, lab, key);
    const p = permP(set, lab, NPERM, rng(SEED), key);
    const s = strat(kept, w), s2 = strat(kept, w, 2);
    r[w] = {nk: st.nk, nr: st.nr, meanKept: +st.meanK.toFixed(4), meanRemoved: +st.meanR.toFixed(4), D: +st.D.toFixed(4), p: +p.toFixed(4), mdeD: +mde(st.nk, st.nr).toFixed(3),
      SR: s.SR, CI90: s.CI90, SR2x: s2.SR, annPct: s.annPct, maxDDpct: s.maxDDpct, DSR24: +deflatedSharpe(s.daily, 24).toFixed(3)};
  }
  const years = {}; for (let y = 2011; y <= 2026; y++) { const set = base.filter(t => t.year === y); const st = diffStat(set, lab, key); years[y] = {nk: st.nk, nr: st.nr, D: +st.D.toFixed(3)}; }
  r.years = years; res.candidates[name] = r; strictP.push(r.strict.p);
}
const hp = holm(strictP);
Object.keys(CANDS).forEach((name, i) => {
  const r = res.candidates[name]; r.strict.holmP = +hp[i].toFixed(4);
  const strictPass = hp[i] < 0.05 && r.recent.D > 0 && r.full.SR2x > 0;
  const lenientPass = r.recent.p < 0.10 && r.recent.SR >= res.baseline.recent.SR && r.recent.SR2x > 0;
  r.verdict = strictPass ? 'STRICT PASS' : lenientPass ? 'LENIENT PASS (demo only)' : 'NOT SUPPORTED';
  r.checks = {strict: {holm: hp[i] < 0.05, recentDpos: r.recent.D > 0, full2x: r.full.SR2x > 0}, lenient: {p10: r.recent.p < 0.10, srVsBase: r.recent.SR >= res.baseline.recent.SR, sr2x: r.recent.SR2x > 0}};
});

// descriptive
const desc = res.descriptive;
for (const w of Object.keys(W)) {
  const set = base.filter(t => inW(t.day, w));
  const legs = set.map(t => { const o = p935[t.sym].get(t.exitDay); return o ? {on: o / t.P - 1, dy: P[t.sym].get(t.exitDay) / o - 1} : null; }).filter(Boolean);
  const lo = set.filter(t => t.ibs < 0.1), hi = set.filter(t => t.ibs >= 0.1);
  const net = t => { const c = costOf(1)(t); return t.raw - c.frac - c.fin; };
  const fri = set.filter(t => new Date(Date.UTC(+t.day.slice(0, 4), +t.day.slice(4, 6) - 1, +t.day.slice(6))).getUTCDay() === 5), oth = set.filter(t => !fri.includes(t));
  desc[w] = {legsN: legs.length, overnightBp: +(mean(legs.map(x => x.on)) * 1e4).toFixed(2), dayBp: +(mean(legs.map(x => x.dy)) * 1e4).toFixed(2),
    dose: {ibsBelow010: {n: lo.length, meanU: +mean(lo.map(t => t.u)).toFixed(4)}, ibs010to020: {n: hi.length, meanU: +mean(hi.map(t => t.u)).toFixed(4)}},
    friday: {n: fri.length, netBp: +(mean(fri.map(net)) * 1e4).toFixed(2)}, otherDays: {n: oth.length, netBp: +(mean(oth.map(net)) * 1e4).toFixed(2)}};
  const ks = keysIn(w), bh = [];
  for (let i = 1; i < ks.length; i++) { const r = SYMS.map(s => { const a = P[s].get(ks[i - 1]), b = P[s].get(ks[i]); return a && b ? b / a - 1 : null; }).filter(v => v !== null); if (r.length) bh.push(mean(r)); }
  desc[w].buyHoldSR = +sharpe(bh).toFixed(3);
}
fs.writeFileSync('results.json', JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
