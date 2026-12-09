// research/ibs-combo runner. Usage: IBS_M1_DIR=<dir with SPXUSD.csv, NSXUSD.csv (minute-since-epoch EST clock,o,h,l,c)>
//   node run.mjs power   -> label counts and minimum detectable D only (no returns printed)
//   node run.mjs run     -> full pre-registered run, writes results.json
import fs from 'node:fs';
import {dailyBars, trades, toET, US_RATE} from '../ibs/ibs_engine.mjs';
import {rng, bootCI, sharpe, maxDD} from '../pattern-mtf/runner.mjs';
import {smaLabels, vixLabels, diffStat, permP, nightsHeld, swapRate, mt5Daily, mde, holm, deflatedSharpe} from './combo_engine.mjs';

const MODE = 'export';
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


const SEED = 20261210;
const swapOpts = sym => ({longPts: MT5[sym].longPts, contract: MT5[sym].contract, Pref: Pref[sym], rateNow: US_RATE[2026], rates: US_RATE});
const costOf = cm => t => { const s = MT5[t.sym]; return {frac: cm * (s.spread / Pref[t.sym] + 6 / (s.contract * t.P)), fin: cm * nightsHeld(t.day, t.exitDay) * swapRate(t.year, swapOpts(t.sym)) / 360}; };
const ks = [...dayKeysAll].filter(d => inW(d, 'full')).sort();
const sets = {baseline: base, C1: base.filter(t => c1.get(key(t)) === true), C2: base.filter(t => c2.get(key(t)) === true)};
const cols = Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, mt5Daily(v.filter(t => inW(t.day, 'full')), ks, {G: 2, costOf: costOf(1)})]));
fs.writeFileSync('daily_full.csv', 'day,baseline,C1,C2\n' + ks.map((d, i) => [d, cols.baseline[i], cols.C1[i], cols.C2[i]].join(',')).join('\n') + '\n');
console.log('rows', ks.length);
