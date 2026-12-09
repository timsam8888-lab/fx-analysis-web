import assert from 'node:assert/strict';
import { isDST, toET, dailyBars, trades, study } from './ibs_engine.mjs';
import { rng } from '../pattern-mtf/runner.mjs';

let pass = 0; const t = (name, fn) => { fn(); pass++; console.log('ok', name); };
const minOf = (y, mo, d, h, mi) => Math.floor(Date.UTC(y, mo - 1, d, h, mi) / 60000);

t('DST dates (2024: Mar 10 - Nov 3)', () => {
  assert.equal(isDST(2024, 3, 9), false); assert.equal(isDST(2024, 3, 10), true);
  assert.equal(isDST(2024, 11, 2), true); assert.equal(isDST(2024, 11, 3), false);
  assert.equal(toET(minOf(2024, 7, 1, 8, 30)), minOf(2024, 7, 1, 9, 30)); // EST 08:30 in summer = 09:30 ET
});

function mk(rows) { const n = rows.length, m = {t: new Int32Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n)};
  rows.forEach((r, i) => { m.t[i] = r[0]; m.o[i] = r[1]; m.h[i] = r[2]; m.l[i] = r[3]; m.c[i] = r[4]; }); return m; }

t('index daily bar: IBS window ends before 15:55 ET, trade price = last bar before 16:00 ET (winter)', () => {
  const rows = [];
  for (let k = 0; k < 400; k++) { const est = minOf(2024, 1, 10, 9, 30) + k; const et = toET(est); const mod = et % 1440;
    let px = 100; if (mod === 15 * 60 + 54) px = 99; if (mod === 15 * 60 + 59) px = 101; if (mod === 12 * 60) px = 105; if (mod === 15 * 60 + 56) px = 200;
    rows.push([est, px, Math.max(px, 100), Math.min(px, 100), px]); }
  const [d] = dailyBars(mk(rows), 'index');
  assert.equal(d.day, '20240110'); assert.equal(d.H, 105); assert.equal(d.L, 99); assert.equal(d.Csig, 99); assert.equal(d.P, 101);
});

t('fx session day starts at 17:00 ET of the previous calendar day', () => {
  const rows = [[minOf(2024, 1, 9, 17, 0), 1, 1.1, 0.9, 1], [minOf(2024, 1, 10, 16, 0), 1, 1.2, 0.95, 1.05], [minOf(2024, 1, 10, 16, 54), 1, 1, 1, 1.07]];
  const [d] = dailyBars(mk(rows), 'fx');
  assert.equal(d.day, '20240110'); assert.equal(d.H, 1.2); assert.equal(d.Csig, 1.05); assert.equal(d.P, 1.07);
});

t('trades: long on low IBS, exit next day, sigma from prior days only, costs and financing signs', () => {
  const days = []; let p = 100; const r = rng(3);
  for (let i = 0; i < 40; i++) { p *= 1 + (r() - 0.5) * 0.02; const dd = new Date(Date.UTC(2024, 0, 2 + i)); if (dd.getUTCDay() === 0 || dd.getUTCDay() === 6) continue;
    days.push({day: dd.toISOString().slice(0, 10).replace(/-/g, ''), H: p * 1.01, L: p * 0.99, Csig: p * 0.991, P: p}); }
  const tr = trades(days, 'X', 'index', 0.1);
  const x = tr.find(z => z.side === 1); assert.ok(x);
  assert.ok(x.costU > 0 && x.finU > 0);
  assert.ok(Math.abs(x.u - (x.raw / x.sig - x.costU - x.finU)) < 1e-12);
});

t('study on pure noise: no hypothesis looks significant', () => {
  const all = []; const r = rng(11);
  for (const [sym, kind] of [['A', 'index'], ['B', 'index'], ['C', 'fx']]) {
    const days = []; let p = 100;
    for (let i = 0; i < 4200; i++) { const dd = new Date(Date.UTC(2014, 0, 1 + i)); if (dd.getUTCDay() === 0 || dd.getUTCDay() === 6) continue;
      const o = p; p *= 1 + (r() - 0.5) * 0.02; const H = Math.max(o, p) * (1 + r() * 0.005), L = Math.min(o, p) * (1 - r() * 0.005);
      days.push({day: dd.toISOString().slice(0, 10).replace(/-/g, ''), H, L, Csig: p, P: p}); }
    all.push(...trades(days, sym, kind, 0));
  }
  const S = study(all, {nNull: 500});
  for (const v of Object.values(S)) assert.ok(v.p > 0.01, JSON.stringify(v.p));
});

console.log(`${pass} tests passed`);
