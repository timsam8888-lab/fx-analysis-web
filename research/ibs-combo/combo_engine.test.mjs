import test from 'node:test';
import assert from 'node:assert/strict';
import {smaLabels, vixLabels, diffStat, permP, nightsHeld, swapRate, mt5Daily, mde, holm, deflatedSharpe} from './combo_engine.mjs';
import {rng} from '../pattern-mtf/runner.mjs';

const mkDays = ps => ps.map((P, i) => ({day: String(20200101 + i), P}));

test('smaLabels uses only prior days (no look-ahead)', () => {
  const days = mkDays([1, 2, 3, 4, 100]);
  const m = smaLabels(days, 3);
  assert.equal(m.get('20200101'), null);           // not enough history
  assert.equal(m.get('20200104'), true);           // P_{t-1}=3 > mean(1,2,3)=2
  assert.equal(m.get('20200105'), true);           // P_{t-1}=4 > mean(2,3,4)=3; today's 100 unused
  const down = smaLabels(mkDays([5, 4, 3, 2, 1]), 3);
  assert.equal(down.get('20200104'), false);       // 3 < mean(5,4,3)
});

test('vixLabels uses the latest VIX date strictly before the signal day', () => {
  const vix = [['20200101', 10], ['20200102', 10], ['20200103', 30], ['20200106', 10]];
  const m = vixLabels(vix, ['20200106', '20200107'], 3);
  assert.equal(m.get('20200106'), true);   // last before = 0103: 30 > mean(10,10,30)
  assert.equal(m.get('20200107'), false);  // last before = 0106: 10 < mean(10,30,10)
});

test('diffStat and permutation p', () => {
  const tr = [], lab = new Map();
  for (let i = 0; i < 200; i++) { const day = 'd' + i, k = i % 2 === 0; tr.push({sym: 'S', day, u: k ? 0.5 : -0.5}); lab.set(day, k); }
  const s = diffStat(tr, lab);
  assert.equal(s.nk, 100); assert.equal(s.nr, 100); assert.ok(Math.abs(s.D - 1) < 1e-12);
  assert.ok(permP(tr, lab, 500, rng(1)) < 0.01);
  const flat = tr.map(t => ({...t, u: 0.1}));
  assert.ok(permP(flat, lab, 500, rng(1)) > 0.9);   // ties count as >=
  const nul = new Map(lab); nul.set('d0', null);
  assert.equal(diffStat(tr, nul).nk, 99);           // unlabeled trades excluded
});

test('nightsHeld counts Friday triple', () => {
  assert.equal(nightsHeld('20261204', '20261207'), 3);  // Fri -> Mon
  assert.equal(nightsHeld('20261207', '20261208'), 1);  // Mon -> Tue
  assert.equal(nightsHeld('20261210', '20261211'), 1);  // Thu -> Fri
});

test('swapRate = year rate + markup implied from current points', () => {
  const r = swapRate(2026, {longPts: -128.022, contract: 100, Pref: 7000, rateNow: 3.81, rates: {2026: 3.81, 2012: 0.2}});
  assert.ok(Math.abs(r - 128.022 * 360 / 700000) < 1e-12);
  const r12 = swapRate(2012, {longPts: -128.022, contract: 100, Pref: 7000, rateNow: 3.81, rates: {2026: 3.81, 2012: 0.2}});
  assert.ok(Math.abs(r12 - (r - 0.0361)) < 1e-12);
});

test('mt5Daily applies gross cap and costs', () => {
  const set = [{sym: 'A', day: '20261207', exitDay: '20261208', raw: 0.01, sig: 0.001, P: 100},
               {sym: 'B', day: '20261207', exitDay: '20261208', raw: 0.01, sig: 0.001, P: 100}];
  const cost = () => ({frac: 0, fin: 0});
  const d = mt5Daily(set, ['20261208'], {G: 2, costOf: cost});
  assert.ok(Math.abs(d[0] - 0.02) < 1e-12);   // each w=5, capped to total 2 -> 2*0.01
});

test('mde shrinks with n', () => {
  assert.ok(mde(100, 100) > mde(400, 400));
  assert.ok(Math.abs(mde(100, 100) - (1.6449 + 0.8416) * Math.sqrt(0.02)) < 1e-3);
});

test('holm adjusts step-down and keeps order', () => {
  assert.deepEqual(holm([0.04, 0.01]), [0.04, 0.02]);
  assert.deepEqual(holm([0.03, 0.04]), [0.06, 0.06]);
});

test('custom key separates instruments', () => {
  const tr = [{sym: 'A', day: 'd', u: 1}, {sym: 'B', day: 'd', u: -1}];
  const lab = new Map([['A|d', true], ['B|d', false]]);
  assert.equal(diffStat(tr, lab, t => t.sym + '|' + t.day).D, 2);
});

test('deflated Sharpe falls with more trials and is in (0,1)', () => {
  const r = rng(3), x = Array.from({length: 2000}, () => 0.0005 + 0.01 * (r() - 0.5) * 3.46);
  const a = deflatedSharpe(x, 1), b = deflatedSharpe(x, 24);
  assert.ok(a > b && a < 1 && b > 0);
});
