import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cappedPortfolio, study } from './tech_cap.mjs';
import { trades } from '../ibs-etf-screen/etf_engine.mjs';

const close = (a, b, tol = 1e-12) => Math.abs(a - b) < tol;

test('cappedPortfolio: under the cap, weights are min(0.01/sig,5) and booked on exit day', () => {
  const set = [
    {day: 'D0', exitDay: 'D1', side: 1, raw: 0.02, sig: 0.01},   // w = 1
    {day: 'D0', exitDay: 'D1', side: 1, raw: -0.01, sig: 0.02},  // w = 0.5
  ];
  const {daily, gross} = cappedPortfolio(set, ['D0', 'D1'], 2.0, 3, 1);
  const exp = 1 * (0.02 - 0.0003) + 0.5 * (-0.01 - 0.0003);
  assert.equal(daily[0], 0);
  assert.ok(close(daily[1], exp));
  assert.ok(close(gross[0].g, 1.5));
  assert.equal(gross[0].capped, false);
});

test('cappedPortfolio: above the cap, all weights scale so gross == G', () => {
  const set = [
    {day: 'D0', exitDay: 'D1', side: 1, raw: 0.01, sig: 0.004}, // w = 2.5
    {day: 'D0', exitDay: 'D1', side: 1, raw: 0.01, sig: 0.004}, // w = 2.5
  ];
  const {daily, gross} = cappedPortfolio(set, ['D1'], 2.0, 0, 1);
  // scaled: each 1.0 -> total 2.0 * 0.01
  assert.ok(close(daily[0], 0.02));
  assert.ok(close(gross[0].g, 2.0));
  assert.equal(gross[0].capped, true);
});

test('cappedPortfolio: per-trade cap of 5x still applies before the gross cap', () => {
  const set = [{day: 'D0', exitDay: 'D1', side: 1, raw: 0.01, sig: 0.0001}]; // 0.01/sig = 100 -> 5 -> capped to G=2
  const {daily} = cappedPortfolio(set, ['D1'], 2.0, 0, 1);
  assert.ok(close(daily[0], 0.02));
  const {daily: d10} = cappedPortfolio(set, ['D1'], 10, 0, 1);
  assert.ok(close(d10[0], 0.05)); // 5x per-trade cap binds when G is loose
});

test('cappedPortfolio: cost multiplier doubles the cost term', () => {
  const set = [{day: 'D0', exitDay: 'D1', side: 1, raw: 0, sig: 0.01}];
  const a = cappedPortfolio(set, ['D1'], 2, 3, 1).daily[0];
  const b = cappedPortfolio(set, ['D1'], 2, 3, 2).daily[0];
  assert.ok(close(a, -0.0003)); assert.ok(close(b, -0.0006));
});

test('study: pure random-walk data shows no edge (p not tiny) and respects the window', () => {
  let s = 7; const r = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const bySym = {};
  for (const sym of ['A', 'B', 'C']) {
    const bars = []; let p = 100; const d0 = Date.UTC(2004, 0, 1);
    for (let i = 0; i < 3000; i++) {
      const dt = new Date(d0 + i * 864e5); if (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) continue;
      const o = p; p = p * (1 + (r() - 0.5) * 0.02);
      const h = Math.max(o, p) * (1 + r() * 0.005), l = Math.min(o, p) * (1 - r() * 0.005);
      bars.push({day: dt.toISOString().slice(0, 10).replace(/-/g, ''), H: h, L: l, C: p});
    }
    bySym[sym] = trades(bars, sym, 3);
  }
  const all = Object.values(bySym).flat();
  const S = study(all, {from: '20050101', to: '20101231', G: 2, cost_bps: 3, nNull: 400, nBoot: 400, seed: 1});
  assert.ok(S.n > 50);
  assert.ok(S.firstDay >= '20050101' && S.lastDay <= '20101231');
  assert.ok(S.p > 0.01, `noise should not look significant, p=${S.p}`);
  assert.ok(S.maxGross <= 2 + 1e-9);
});
