import * as L from '../research-tw-grid-lab.mjs';
import { loadEngine } from './research-load-engine.mjs';
let failed = 0; const ok = (n, c, d = '') => { console.log(`${c ? '✅' : '❌'} ${n} ${d}`); if (!c) failed++; };
const rng = (seed) => { let x = seed; return () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296; };
const gauss = (r) => () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

// stats primitives against known values
ok('normCdf(1.96)≈0.975', Math.abs(L.normCdf(1.96) - 0.9750) < 1e-3);
ok('normInv(0.975)≈1.96', Math.abs(L.normInv(0.975) - 1.95996) < 1e-3);
ok('spearman perfect = 1', L.spearman([1, 2, 3, 4], [10, 20, 30, 40]) === 1);
ok('spearman reversed = -1', L.spearman([1, 2, 3, 4], [4, 3, 2, 1]) === -1);
ok('holm: [0.001,0.02,0.04] -> 3; [0.001,0.03,0.04] -> 1', L.holmCount([0.001, 0.02, 0.04]).rejected === 3 && L.holmCount([0.001, 0.03, 0.04]).rejected === 1);

// PBO: pure noise ~0.5; one truly good config among noise -> ~0
{
  const g = gauss(rng(7)); const M = Array.from({ length: 40 }, () => Array.from({ length: 96 }, () => g()));
  const p = L.cscvPbo(M, 16).pbo; ok('PBO pure noise in [0.3,0.7]', p > 0.3 && p < 0.7, p.toFixed(3));
  const M2 = M.map(r => r.slice()); M2[3] = M2[3].map(v => v + 1.0);
  const p2 = L.cscvPbo(M2, 16).pbo; ok('PBO with a real edge < 0.1', p2 < 0.1, p2.toFixed(3));
}
// DSR: noise best-of-N gets low DSR; strong edge high
{
  const g = gauss(rng(11)); const fam = Array.from({ length: 100 }, () => Array.from({ length: 84 }, () => g()));
  const srs = fam.map(s => s.reduce((a, b) => a + b, 0) / 84 / Math.sqrt(s.reduce((a, b) => a + b * b, 0) / 84));
  const best = fam[srs.indexOf(Math.max(...srs))]; const v = (() => { const m = srs.reduce((a, b) => a + b, 0) / srs.length; return srs.reduce((a, b) => a + (b - m) ** 2, 0) / (srs.length - 1); })();
  const d = L.deflatedSharpe(best, 100, v).dsr; ok('DSR of best noise config < 0.95', d < 0.95, d.toFixed(3));
  const strong = Array.from({ length: 84 }, () => g() + 0.8); const d2 = L.deflatedSharpe(strong, 100, v).dsr; ok('DSR strong edge > 0.95', d2 > 0.95, d2.toFixed(3));
}
// clustering: two latent factors
{
  const g = gauss(rng(3)); const f1 = [], f2 = []; for (let i = 0; i < 600; i++) { f1.push(g()); f2.push(g()); }
  const ret = new Map(); const mk = (f, s, sign) => { const m = new Map(); f.forEach((v, i) => m.set(i, sign * v + 0.4 * g() * s)); return m; };
  ret.set('A1', mk(f1, 1, 1)); ret.set('A2', mk(f1, 1, -1)); ret.set('A3', mk(f1, 1, 1)); ret.set('B1', mk(f2, 1, 1)); ret.set('B2', mk(f2, 1, 1)); ret.set('C', mk(f1.map(() => g()), 1, 1));
  const { syms, C } = L.corrMatrix(ret); const cl = L.clusterSymbols(syms, C, 0.5);
  const names = cl.map(c => c.members.sort().join(',')).sort();
  ok('clusters: {A1,A2,A3} (sign-agnostic), {B1,B2}, {C}', JSON.stringify(names) === JSON.stringify(['A1,A2,A3', 'B1,B2', 'C']), JSON.stringify(names));
}
// engine integration on synthetic bars
{
  const eng = await loadEngine(); const sp = L.applyProSpreads(eng);
  ok('pro spreads: EURUSD observed, CADJPY 0.002', sp.EURUSD.source === 'observed' && eng.TW_SPECS.CADJPY.spread === 0.002);
  const gen = (seed, start, n, vol) => { const r = rng(seed); let p = start, ts = 1600000000 - (1600000000 % 14400); const b = []; let drift = 0;
    for (let i = 0; i < n; i++) { if (i % 80 === 0) drift = (r() - 0.5) * vol * 0.6; const o = p, c = o + drift + (r() - 0.5) * vol * 2; b.push([ts, o, Math.max(o, c) + r() * vol, Math.min(o, c) - r() * vol, c, 100 + r() * 500]); p = c; ts += 14400; } return b; };
  const bars = new Map([['EURUSD', gen(1, 1.1, 4000, 0.002)], ['GBPUSD', gen(4, 1.27, 4000, 0.0025)], ['USDJPY', gen(5, 140, 4000, 0.3)], ['EURJPY', gen(6, 150, 4000, 0.3)]]);
  const ctx = L.prepareTf(eng, bars, 4);
  const syms = [...ctx.bars.keys()];
  const c = { scaleMode: 'atr', pattern: 'both', firstOnly: true, exitSel: 'ma5' };
  const e = L.evalEdge(eng, ctx, syms, c);
  // cross-check against the public engine path (uncapped, 1%, big capital): same trade count and same mean R
  const pub = eng.runTwStructureEvaluation(bars, { capital: 1e7, riskPct: 1, maxOpenPos: Infinity, maxTotalRiskPct: Infinity, rateBars: bars, exitMaPeriod: 5 }, eng.DEFAULT_TW_RULES);
  const pubR = pub.full.trades.filter(t => t.reason !== '期末平倉'); const pubAvg = pubR.reduce((s, t) => s + t.rMult, 0) / pubR.length;
  ok('evalEdge matches public engine (n, avgR)', e.n === pubR.length && Math.abs(e.avgR - pubAvg) < 1e-9, `${e.n} ${e.avgR.toFixed(4)} vs ${pubR.length} ${pubAvg.toFixed(4)}`);
  ok('IS + OOS = all', e.isN + e.oosN === e.n);
  ok('monthly sums = total R', Math.abs(e.monthly.reduce((a, b) => a + b, 0) - e.sumR) < 1e-6);
  ok('grossR - costR = avgR', Math.abs(e.grossR - e.costR - e.avgR) < 1e-9, `${e.grossR.toFixed(4)}-${e.costR.toFixed(4)}`);
  const e30 = L.evalEdge(eng, ctx, syms, { ...c, exitSel: '120' });
  ok('120h on H4 uses SMA30', e30.exitLabel === 'SMA30');
  const p = L.evalPortfolio(eng, ctx, syms, c, { riskPct: 2, capital: 3000, maxOpen: 2, cap: 4 });
  const pubP = eng.runTwStructureEvaluation(bars, { capital: 3000, riskPct: 2, maxOpenPos: 2, maxTotalRiskPct: 4, rateBars: bars }, eng.DEFAULT_TW_RULES);
  ok('evalPortfolio full return matches public engine', Math.abs(p.fullRet - pubP.full.returnPct) < 1e-9, `${p.fullRet.toFixed(3)} vs ${pubP.full.returnPct.toFixed(3)}`);
}
if (failed) { console.error(`${failed} failed`); process.exit(1); } console.log('ALL LAB TESTS PASSED');
