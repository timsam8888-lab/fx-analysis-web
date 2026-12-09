import assert from 'node:assert/strict';
import { dstOn, toLocal, dailyBarsLocal, SESSIONS, studyIntl, trades } from './ibs_intl.mjs';
import { rng } from '../pattern-mtf/runner.mjs';

let pass = 0; const t = (name, fn) => { fn(); pass++; console.log('ok', name); };
const est = (y, mo, d, h, mi) => Math.floor(Date.UTC(y, mo - 1, d, h, mi) / 60000) - 300; // EST clock minute for a UTC time

t('EU and AU summer time boundaries (2024)', () => {
  assert.equal(dstOn('eu', 2024, 3, 30), false); assert.equal(dstOn('eu', 2024, 3, 31), true);
  assert.equal(dstOn('eu', 2024, 10, 26), true); assert.equal(dstOn('eu', 2024, 10, 27), false);
  assert.equal(dstOn('au', 2024, 4, 6), true); assert.equal(dstOn('au', 2024, 4, 7), false);
  assert.equal(dstOn('au', 2024, 10, 5), false); assert.equal(dstOn('au', 2024, 10, 6), true);
});

t('local clocks: Frankfurt summer = UTC+2, Tokyo = UTC+9, Sydney January = UTC+11', () => {
  const S = SESSIONS;
  assert.equal(toLocal(est(2024, 7, 1, 7, 0), S.GRXEUR) % 1440, 9 * 60);
  assert.equal(toLocal(est(2024, 1, 15, 0, 0), S.JPXJPY) % 1440, 9 * 60);
  assert.equal(toLocal(est(2024, 1, 15, 0, 0), S.AUXAUD) % 1440, 11 * 60);
});

function mk(rows) { const n = rows.length, m = { t: new Int32Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n) };
  rows.forEach((r, i) => { m.t[i] = r[0]; m.o[i] = r[1]; m.h[i] = r[2]; m.l[i] = r[3]; m.c[i] = r[4]; }); return m; }

t('DAX winter day: IBS window to 17:24, price = last bar before 17:30, after-hours ignored', () => {
  const rows = [];
  for (let k = 0; k < 9 * 60; k++) { const tE = est(2024, 1, 10, 8, 0) + k; // 09:00 CET onwards
    const local = toLocal(tE, SESSIONS.GRXEUR) % 1440; let px = 100;
    if (local === 12 * 60) px = 104; if (local === 17 * 60 + 24) px = 98; if (local === 17 * 60 + 29) px = 101; if (local === 17 * 60 + 45) px = 300;
    rows.push([tE, px, Math.max(px, 100), Math.min(px, 100), px]); }
  const [d] = dailyBarsLocal(mk(rows), SESSIONS.GRXEUR);
  assert.equal(d.day, '20240110'); assert.equal(d.H, 104); assert.equal(d.L, 98); assert.equal(d.Csig, 98); assert.equal(d.P, 101);
});

t('Tokyo close moves to 15:30 from 2024-11-05', () => {
  assert.equal(SESSIONS.JPXJPY.close('20241104'), 900); assert.equal(SESSIONS.JPXJPY.close('20241105'), 930);
});

t('pooled study on noise is not significant', () => {
  const r = rng(5), all = [];
  for (const sym of ['A', 'B']) { const days = []; let p = 100;
    for (let i = 0; i < 6000; i++) { const dd = new Date(Date.UTC(2010, 0, 1 + i)); if (dd.getUTCDay() === 0 || dd.getUTCDay() === 6) continue;
      const o = p; p *= 1 + (r() - 0.5) * 0.02; days.push({ day: dd.toISOString().slice(0, 10).replace(/-/g, ''), H: Math.max(o, p) * 1.003, L: Math.min(o, p) * 0.997, Csig: p, P: p }); }
    all.push(...trades(days, sym, 'intl', 0)); }
  const S = studyIntl(all, { nNull: 500 });
  assert.ok(S.H1_pooled_2010_2026.p > 0.01);
});

console.log(`${pass} tests passed`);
