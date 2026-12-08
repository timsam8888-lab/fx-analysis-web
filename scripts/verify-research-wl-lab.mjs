/**
 * Tests for research-wl-lab.mjs: trade-for-trade parity with the page's simulateV1Engine (commodity cost model),
 * USD conversion in the Pro cost model, the page whitelist rule, portfolio cap, and the walk-forward driver.
 */
import * as W from '../research-wl-lab.mjs';
import * as G from '../research-tw-grid-lab.mjs';
import { simulateV1Engine, V1_ENGINES } from '../replay-v1-dualtrack.mjs';
import { replayStrategyBars } from '../replay-csv-history.mjs';
import { loadEngine } from './research-load-engine.mjs';
let failed = 0; const ok = (n, c, d = '') => { console.log(`${c ? '✅' : '❌'} ${n} ${d}`); if (!c) failed++; };
const rng = s => { let x = s; return () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296; };
function genRows(seed, start, n, vol, tf) { const r = rng(seed); let p = start, ts = 1577836800; const out = []; let drift = 0;
  for (let i = 0; i < n; i++) { if (i % 150 === 0) drift = (r() - 0.5) * vol * 0.5; const o = p, c = Math.max(o * 0.3, o + drift + (r() - 0.5) * vol * 2); out.push([ts, o, Math.max(o, c) + r() * vol, Math.min(o, c) - r() * vol, c, 100]); p = c; ts += tf; } return out; }

// 1. parity with the page engine, every v1 engine, both with M5-only input and with native higher-period imports
const cm = W.v1CostModel();
const famOf = s => (s === 'ORB' ? 'ORB' : s);
for (const mode of ['m5', 'imports']) {
  for (const cfg of V1_ENGINES) {
    const start = { XAUUSD: 1900, BRUSD: 80, XTIUSD: 75, BTCUSD: 30000 }[cfg.symbol];
    let page = [], mine = [], same = false;
    for (let k = 0; k < 6 && page.length === 0; k++) {
      const m5 = mode === 'm5' ? genRows(7 + cfg.priority + 31 * k, start, 60000, start * 0.0012 * (1 + k * 0.5), 300) : [];
      const imports = mode === 'imports' ? new Map([[cfg.tfSec, genRows(9 + cfg.priority + 31 * k, start, 6000, start * 0.004 * Math.sqrt(cfg.tfSec / 900), cfg.tfSec)]]) : undefined;
      page = simulateV1Engine(cfg, m5, 3000, imports, { minLotSkips: 0 });
      const bars = replayStrategyBars(m5, cfg.tfSec, imports);
      mine = W.simulateWl(cfg.symbol, famOf(cfg.strat), { tfSec: cfg.tfSec, intradayOnly: cfg.intradayOnly, carry: 'v1' }, bars, cm,
        { capital: 3000, riskPct: cfg.riskPct, maxRiskCap: cfg.maxRiskCap, usesHigherBars: mode === 'imports' });
      same = page.length === mine.length && page.every((t, i) => t.entryTs === mine[i].entryTs && t.exitTs === mine[i].exitTs && t.lots === +mine[i].lots.toFixed(2) && Math.abs(t.net - mine[i].net) < 0.011 && t.reason.replace('DC10', 'DC') === mine[i].reason);
      if (!same) break;
    }
    ok(`parity ${mode} ${cfg.id}`, same && page.length > 0, `${page.length} vs ${mine.length}`);
  }
}

// 2. Pro cost model: JPY-quoted P&L converted to USD through the rate function
{
  const eng = await loadEngine(); G.applyProSpreads(eng);
  const rate = (s, t) => (s.endsWith('JPY') ? 1 / 150 : 1);
  const pm = W.proCostModel(eng, rate, 0);
  ok('usdPerUnit EURJPY = 100000/150', Math.abs(pm.usdPerUnit('EURJPY', 160, 0) - 100000 / 150) < 1e-6);
  ok('usdPerUnit EURUSD = 100000', pm.usdPerUnit('EURUSD', 1.1, 0) === 100000);
  ok('negative carry from real swap sign (EURUSD long negative, short positive)', pm.negativeCarry('EURUSD', 1) && !pm.negativeCarry('EURUSD', -1));
  const rows = genRows(3, 150, 8000, 0.6, 14400).map(r => ({ t: r[0], openAt: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
  const tr = W.simulateWl('EURJPY', 'H4_Donchian', { carry: 'off' }, rows, pm, { edgeMode: true });
  const t0 = tr[0];
  ok('EURJPY gross USD = price move x 1 lot / 150', tr.length > 0 && Math.abs(t0.gross - (t0.exit - t0.entry) * t0.side * 100000 / 150) < 1e-6);
  ok('R = net / risk', Math.abs(t0.R - t0.net / t0.riskUsd) < 1e-12 && t0.Rstress < t0.R);
}

// 3. page whitelist rule
{
  const mk = nets => nets.map((n, i) => ({ net: n, entryTs: i }));
  ok('rule passes a steady winner', W.pageWhitelistRule(mk([10, -5, 10, -5, 10, -5, 10, -5, 10, -5, 10, 10]), 3000, 6).qualified);
  ok('rule rejects when 2nd half loses', !W.pageWhitelistRule(mk([20, 20, 20, 20, 20, 20, -5, -5, -5, -5, -5, -5]), 3000, 6).qualified);
  ok('rule rejects < 10 trades', !W.pageWhitelistRule(mk([10, 10, 10]), 3000, 1).qualified);
}

// 4. portfolio: 2% concurrent cap shrinks or skips the third overlapping 1% trade
{
  const t = (e, x, net) => ({ entryTs: e, exitTs: x, riskUsd: 30, riskPerLot: 300, lots: 0.1, net });
  const p = W.portfolio([t(0, 100, 10), t(1, 100, 10), t(2, 100, 10)], 3000, { capPct: 2 });
  ok('portfolio cap: 3rd trade skipped at 2% cap', p.taken === 2 && p.skipped === 1 && Math.abs(p.endEq - 3020) < 1e-9);
}

// 5. driver end-to-end on synthetic data
{
  const eng = await loadEngine(); G.applyProSpreads(eng);
  const toObj = rows => rows.map(r => ({ t: r[0], openAt: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
  const bars = new Map([['EURUSD', { H4: toObj(genRows(1, 1.1, 9000, 0.004, 14400)), H1: toObj(genRows(2, 1.1, 30000, 0.002, 3600)) }],
    ['USDJPY', { H4: toObj(genRows(4, 140, 9000, 0.5, 14400)) }], ['XAUUSD', { H4: toObj(genRows(5, 1900, 9000, 8, 14400)), M15: toObj(genRows(6, 1900, 60000, 1.5, 900)) }]]);
  const rate = (s, t) => (s.endsWith('JPY') ? 1 / 140 : 1);
  const res = await W.runWlCore({ bars, cm: W.proCostModel(eng, rate, 0), splitTs: 1577836800 + 0.6 * 9000 * 14400, isStart: 1577836800 });
  ok('driver: plans for H4/H1/M15 families', res.nPlans === 2 * 64 + 12 + 64 + 36 + 12 + 24 || res.nPlans > 150, `${res.nPlans}`);
  ok('driver: summary has PBO and verdicts', Number.isFinite(res.summary.ALL.pbo.pbo) && res.rows.every(r => r.verdict));
  ok('driver: sizing for 5 capitals', res.sizing.A.length === 5 && res.sizing.CUR.length === 5);
  ok('driver: walk-forward sets defined', res.wf.A && res.wf.B && Number.isFinite(res.wf.ALLDEF.oos.avgR));
}
if (failed) { console.error(`${failed} failed`); process.exit(1); } console.log('ALL WL LAB TESTS PASSED');
