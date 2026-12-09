import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ibsOf, sigma20, trades, nullMeans, portfolio } from './etf_engine.mjs';

function t(name, fn) { test(name, fn); }

t('ibsOf: IBS = (C-L)/(H-L), clamps-free, matches hand calc', () => {
  assert.equal(ibsOf({H: 10, L: 8, C: 8.4}), (8.4 - 8) / (10 - 8));
  assert.equal(ibsOf({H: 10, L: 8, C: 10}), 1);
  assert.equal(ibsOf({H: 10, L: 8, C: 8}), 0);
});

t('sigma20: stdev of trailing 20 daily returns before day i (sample stdev, divisor 19)', () => {
  // 21 flat days then one +1% day; sigma measured BEFORE the jump must be 0-ish (flat history)
  const bars = [];
  let p = 100;
  for (let i = 0; i < 22; i++) { bars.push({C: p}); } // all flat
  const rets = bars.map((b, i) => (i ? b.C / bars[i - 1].C - 1 : NaN));
  const s = sigma20(rets, 21);
  assert.ok(s === 0, 'flat history has zero vol');
});

t('trades: only fires when IBS<0.2, entry=exit at closes as pre-registered (signal close = entry close)', () => {
  // Build 25 days: first 21 days flat (to seed vol window with nonzero vol), then day 21 has IBS<0.2 (should trade),
  // day 22 has IBS=0.5 (should NOT trade).
  const bars = [];
  let p = 100;
  for (let i = 0; i < 21; i++) { // oscillate so sigma20 > 0
    p = 100 * (1 + (i % 2 === 0 ? 0.01 : -0.01));
    bars.push({day: `D${i}`, O: p, H: p * 1.01, L: p * 0.99, C: p});
  }
  // day 21: low-IBS day (close near the low) -> should trigger long
  bars.push({day: 'D21', O: 101, H: 102, L: 98, C: 98.3}); // IBS = 0.3/4 = 0.075 < 0.2
  bars.push({day: 'D22', O: 99, H: 101, L: 97, C: 99});    // exit price for the D21 trade
  // day 22 itself: IBS = (99-97)/(101-97) = 0.5 -> should NOT trigger a new trade
  bars.push({day: 'D23', O: 99, H: 100, L: 98, C: 99.5});  // would-be exit for a D22 trade (none expected)

  const out = trades(bars, 'TEST', 3);
  const days = out.filter(x => x.side !== 0).map(x => x.day);
  assert.deepEqual(days, ['D21'], 'only the IBS<0.2 day should produce a nonzero-side trade');
  const tr = out.find(x => x.day === 'D21');
  assert.equal(tr.side, 1);
  assert.ok(tr.sig > 0, 'vol window must be nonzero given the oscillating seed data');
  const rawExpected = 99 / 98.3 - 1;
  assert.ok(Math.abs(tr.raw - rawExpected) < 1e-9);
  const costU = 3 / 10000 / tr.sig;
  assert.ok(Math.abs(tr.u - (tr.side * tr.raw / tr.sig - costU)) < 1e-9, 'u formula matches pre-registered formula');
});

t('trades: skips a trade when the gap to next day exceeds 4 calendar days', () => {
  const bars = [];
  let p = 100;
  for (let i = 0; i < 21; i++) { p = 100 * (1 + (i % 2 === 0 ? 0.01 : -0.01)); bars.push({day: `2024-01-${String(i + 1).padStart(2, '0')}`, H: p * 1.01, L: p * 0.99, C: p}); }
  bars.push({day: '2024-02-01', H: 102, L: 98, C: 98.3}); // IBS<0.2, but next bar is far away
  bars.push({day: '2024-02-10', H: 101, L: 97, C: 99});   // 9 days later -> gap guard should drop it
  const out = trades(bars, 'TEST', 3);
  assert.equal(out.filter(x => x.side !== 0 && x.day === '2024-02-01').length, 0, 'gap > 4 days must be skipped entirely (not even as a side=0 row with wrong exit)');
});

t('nullMeans: random-day null is centered near zero mean-u for a symmetric synthetic series', () => {
  const rand = (() => { let s = 42; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  const days = [];
  for (let i = 0; i < 500; i++) days.push({sym: 'X', year: 2020, side: (i % 5 === 0 ? 1 : 0), raw: (i % 2 === 0 ? 0.01 : -0.01), sig: 0.01, costU: 0});
  const nm = nullMeans(days.filter(d => d.side !== 0), days, 2000, rand);
  const m = nm.reduce((a, b) => a + b, 0) / nm.length;
  assert.ok(Math.abs(m) < 0.3, `null mean should be small, got ${m}`);
});

t('portfolio: booked on the exit day, weight = min(0.01/sig, 5)', () => {
  const set = [{exitDay: 'D1', side: 1, raw: 0.02, sig: 0.01, costU: 0.03}];
  const p = portfolio(set, ['D0', 'D1', 'D2']);
  const w = Math.min(0.01 / 0.01, 5); // = 1 (capped)
  const expected = w * (1 * 0.02 - 1 * 0.03 * 0.01);
  assert.equal(p[0], 0); assert.ok(Math.abs(p[1] - expected) < 1e-9); assert.equal(p[2], 0);
});
