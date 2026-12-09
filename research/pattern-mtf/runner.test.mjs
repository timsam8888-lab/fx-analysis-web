import assert from 'node:assert/strict';
import { aggregateTyped, processInstrument, analyze, ruleB, dailyReturns, rng } from './runner.mjs';

let pass = 0; const t = (name, fn) => { fn(); pass++; console.log('ok', name); };

function synthM1(days, seed, drift = 0) {
  const r = rng(seed), n = days * 1440, m = { t: new Int32Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n) };
  let p = 100; const t0 = Math.floor(Date.UTC(2014, 0, 1) / 60000);
  for (let i = 0; i < n; i++) { const o = p; p = p * (1 + drift + (r() - 0.5) * 0.0012); const hi = Math.max(o, p) * (1 + r() * 0.0003), lo = Math.min(o, p) * (1 - r() * 0.0003);
    m.t[i] = t0 + i; m.o[i] = o; m.h[i] = hi; m.l[i] = lo; m.c[i] = p; }
  return m;
}

t('aggregateTyped matches manual 60-minute OHLC', () => {
  const m = synthM1(1, 1), h = aggregateTyped(m, 60);
  assert.equal(h.length, 24);
  assert.equal(h[0][1], m.o[0]); assert.equal(h[0][4], m.c[59]);
  assert.equal(h[0][2], Math.max(...m.h.slice(0, 60)));
});

const A = processInstrument('SYN', 'fx', synthM1(400, 7), 0.0);
t('random-walk instrument yields trades with no look-ahead fields and finite R', () => {
  assert.ok(A.trades.length > 50);
  for (const tr of A.trades.slice(0, 50)) { assert.ok(Number.isFinite(tr.R)); assert.ok(tr.tExit > tr.t); assert.equal(tr.f.length, 6); }
});

t('trades do not overlap within an instrument', () => {
  for (let i = 1; i < A.trades.length; i++) assert.ok(A.trades[i].t >= A.trades[i - 1].tExit - 60);
});

t('on a random walk with zero cost, base mean R is near the null', () => {
  const pools = { SYN: A.pool };
  const ys = Object.keys(A.pool[1]).length; assert.ok(ys >= 1);
  const mr = A.trades.reduce((s, x) => s + x.R, 0) / A.trades.length;
  assert.ok(Math.abs(mr) < 0.25, 'mean R ' + mr);
});

t('dailyReturns books on exit day and skips weekends', () => {
  const d0 = Math.floor(Date.UTC(2024, 0, 1) / 86400000); // Monday
  const tr = [{ tExit: (d0 + 2) * 1440 + 600, Rg: 1, costR: 0 }];
  const x = dailyReturns(tr, d0, d0 + 6);
  assert.equal(x.length, 5); assert.equal(x[2], 0.005);
});

console.log(`${pass} tests passed`);
