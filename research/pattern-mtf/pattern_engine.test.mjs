import assert from 'node:assert/strict';
import { aggregate, wilderAtr, trendStates, lastClosedIndex, detectAt, simulate, fitLogit, holm } from './pattern_engine.mjs';

let pass = 0; const t = (name, fn) => { fn(); pass++; console.log('ok', name); };

t('aggregate builds OHLC by bucket start', () => {
  const m1 = [[0, 1, 2, 0.5, 1.5], [1, 1.5, 3, 1, 2], [5, 2, 2.5, 1.8, 2.2]];
  assert.deepEqual(aggregate(m1, 5), [[0, 1, 3, 0.5, 2], [5, 2, 2.5, 1.8, 2.2]]);
});

t('lastClosedIndex never returns a bar still open at T', () => {
  const h1 = [[0, 1, 1, 1, 1], [60, 1, 1, 1, 1], [120, 1, 1, 1, 1]];
  assert.deepEqual([...lastClosedIndex(h1, 60, [59, 60, 119, 180])], [-1, 0, 0, 2]);
});

t('trendStates up for a rising series', () => {
  const bars = Array.from({ length: 60 }, (_, i) => [i, i, i + 1, i - 1, i + 0.5]);
  assert.equal(trendStates(bars).at(-1), 1);
});

t('squeeze breakout detected and uses only bars <= i', () => {
  const bars = [];
  for (let i = 0; i < 80; i++) bars.push([i * 60, 100, 100.2, 99.8, 100 + (i % 2 ? 0.05 : -0.05)]);
  bars[79] = [79 * 60, 100, 101, 99.9, 100.9]; // breakout bar, bullish close above box
  const atr = wilderAtr(bars);
  const sig = detectAt(bars, atr, 79);
  assert.equal(sig.side, 1);
  const future = bars.concat([[80 * 60, 50, 50, 50, 50]]);
  assert.deepEqual(detectAt(future, wilderAtr(future), 79), sig);
});

t('spring_sweep (false breakdown) detected', () => {
  const bars = [];
  for (let i = 0; i < 80; i++) bars.push([i * 60, 100, 101.5, 98.5, 100]); // wide box (not a squeeze)
  bars[79] = [79 * 60, 98.8, 99.5, 98.0, 99.2]; // dips below 98.5, closes back above, bullish
  const sig = detectAt(bars, wilderAtr(bars), 79);
  assert.equal(sig.pattern, 'spring_sweep'); assert.equal(sig.side, 1);
});

t('simulate: same-bar stop and target counts as stop; time stop exits at close', () => {
  const bars = [[0, 100, 100, 100, 100], [60, 100, 103, 97, 100]];
  assert.equal(simulate(bars, 1, 1, 1.5, 2.5).gross, -1.5);
  const flat = [[0, 100, 100, 100, 100], [60, 100, 100.5, 99.9, 100.2], [120, 100.2, 100.4, 100, 100.3]];
  assert.ok(Math.abs(simulate(flat, 1, 1, 1.5, 2.5, 2).gross - 0.3) < 1e-9);
});

t('simulate: gap through stop fills at the open', () => {
  const bars = [[0, 100, 100, 100, 100], [60, 100, 100.5, 99.9, 100], [120, 97, 97.5, 96, 97]];
  assert.equal(simulate(bars, 1, 1, 1.5, 2.5).gross, -3);
});

t('logistic learns a separable signal', () => {
  const X = [], y = []; for (let i = 0; i < 400; i++) { const x = (i % 2) ? 1 : -1; X.push([x]); y.push(x > 0 ? 1 : 0); }
  const f = fitLogit(X, y, 0.1, 500, 0.5);
  assert.ok(f([1]) > 0.8 && f([-1]) < 0.2);
});

t('holm adjustment', () => {
  const h = holm({ a: 0.01, b: 0.04, c: 0.5 });
  assert.ok(Math.abs(h.a - 0.03) < 1e-12 && Math.abs(h.b - 0.08) < 1e-12 && h.c === 0.5);
});

console.log(`${pass} tests passed`);
