/**
 * Chart-pattern breakout + multi-timeframe trend filter engine (pure functions; Node and browser).
 * Bars are arrays [tMin, o, h, l, c] with tMin = minutes since epoch (bar START, fixed EST clock).
 * A signal on 1H bar i uses bars <= i only; entry at the open of bar i+1.
 */

export const TFS = [1, 5, 15, 30, 60, 240];
export const PATTERNS = ['pennant', 'triangle', 'wedge', 'squeeze_break', 'spring_sweep'];

export function aggregate(m1, tf) {
  const out = [];
  let cur = null;
  for (const b of m1) {
    const k = Math.floor(b[0] / tf) * tf;
    if (!cur || cur[0] !== k) { if (cur) out.push(cur); cur = [k, b[1], b[2], b[3], b[4]]; }
    else { if (b[2] > cur[2]) cur[2] = b[2]; if (b[3] < cur[3]) cur[3] = b[3]; cur[4] = b[4]; }
  }
  if (cur) out.push(cur);
  return out;
}

export function wilderAtr(bars, n = 14) {
  const atr = new Array(bars.length).fill(NaN);
  let s = 0;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(bars[i][2] - bars[i][3], Math.abs(bars[i][2] - bars[i - 1][4]), Math.abs(bars[i][3] - bars[i - 1][4]));
    if (i <= n) { s += tr; if (i === n) atr[i] = s / n; }
    else atr[i] = (atr[i - 1] * (n - 1) + tr) / n;
  }
  return atr;
}

export function ema(values, n) {
  const a = 2 / (n + 1), out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = i === 0 ? values[0] : a * values[i] + (1 - a) * out[i - 1];
  return out;
}

/** Trend state of a TF series: +1 close>EMA20 and EMA20 rising over 3 bars, -1 mirror, else 0. */
export function trendStates(bars, n = 20) {
  const c = bars.map(b => b[4]), e = ema(c, n), st = new Int8Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    if (i < n + 3) continue;
    const up = c[i] > e[i] && e[i] > e[i - 3], dn = c[i] < e[i] && e[i] < e[i - 3];
    st[i] = up ? 1 : dn ? -1 : 0;
  }
  return st;
}

/** For each decision time T (minutes), index of the last bar of `bars` (tf minutes) that has CLOSED by T. */
export function lastClosedIndex(bars, tf, times) {
  const out = new Int32Array(times.length);
  let j = -1;
  for (let k = 0; k < times.length; k++) {
    while (j + 1 < bars.length && bars[j + 1][0] + tf <= times[k]) j++;
    out[k] = j;
  }
  return out;
}

function linfit(xs, ys) {
  const n = xs.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
  const d = n * sxx - sx * sx; if (d === 0) return null;
  const b = (n * sxy - sx * sy) / d; return { b, a: (sy - b * sx) / n };
}

/** Fractal pivots (k bars each side) inside [s, e]; a pivot at j needs bars up to j+k <= e. */
function pivots(bars, s, e, k = 2) {
  const hi = [], lo = [];
  for (let j = s + k; j <= e - k; j++) {
    let isH = true, isL = true;
    for (let m = j - k; m <= j + k; m++) { if (m === j) continue; if (bars[m][2] >= bars[j][2]) isH = false; if (bars[m][3] <= bars[j][3]) isL = false; }
    if (isH) hi.push(j); if (isL) lo.push(j);
  }
  return { hi, lo };
}

/** Detect at most one pattern on bar i (priority order PATTERNS). Returns {pattern, side} or null. */
export function detectAt(bars, atr, i, P = {}) {
  const a = atr[i - 1], [, o, , , c] = bars[i];
  if (!(a > 0) || i < 60) return null;
  const bull = c > o, bear = c < o;
  // 1. Pennant / flag: pole of >= 3 ATR within <= 10 bars ending 5..15 bars ago, tight consolidation, breakout in pole direction
  for (let L = 5; L <= 15; L++) {
    const pe = i - 1 - L; // pole end index; consolidation = pe+1 .. i-1
    let ps = -1, dir = 0;
    for (let w = 3; w <= 10; w++) {
      const mv = bars[pe][4] - bars[pe - w][4];
      if (Math.abs(mv) >= 3 * a) { ps = pe - w; dir = Math.sign(mv); break; }
    }
    if (dir === 0) continue;
    const pole = Math.abs(bars[pe][4] - bars[ps][4]);
    let hh = -Infinity, ll = Infinity;
    for (let j = pe + 1; j <= i - 1; j++) { hh = Math.max(hh, bars[j][2]); ll = Math.min(ll, bars[j][3]); }
    if (hh - ll > 0.5 * pole) continue;
    if (dir > 0 && ll < bars[pe][4] - 0.5 * pole) continue;
    if (dir < 0 && hh > bars[pe][4] + 0.5 * pole) continue;
    if (dir > 0 && c > hh && bull) return { pattern: 'pennant', side: 1 };
    if (dir < 0 && c < ll && bear) return { pattern: 'pennant', side: -1 };
    break; // only the most recent qualifying pole is considered
  }
  // 2/3. Triangle and wedge from pivot trendlines over the prior 30 bars
  const s = i - 30, e = i - 1, pv = pivots(bars, s, e, 2);
  if (pv.hi.length >= 2 && pv.lo.length >= 2) {
    const fh = linfit(pv.hi, pv.hi.map(j => bars[j][2])), fl = linfit(pv.lo, pv.lo.map(j => bars[j][3]));
    if (fh && fl) {
      const up = fh.a + fh.b * i, lo = fl.a + fl.b * i, w0 = (fh.a + fh.b * s) - (fl.a + fl.b * s), w1 = up - lo;
      const flat = 0.02 * a;
      if (w1 > 0 && w0 > 0 && w1 < 0.6 * w0) {
        const isTriangle = fh.b <= flat && fl.b >= -flat;
        const rising = fh.b > flat && fl.b > flat, falling = fh.b < -flat && fl.b < -flat;
        if (isTriangle) {
          if (c > up && bull) return { pattern: 'triangle', side: 1 };
          if (c < lo && bear) return { pattern: 'triangle', side: -1 };
        } else if (falling && c > up && bull) return { pattern: 'wedge', side: 1 };
        else if (rising && c < lo && bear) return { pattern: 'wedge', side: -1 };
      }
    }
  }
  // 4/5. User's own definitions (price-action-core.mjs): squeeze_break and spring_sweep over prior N = 12 bars
  const N = P.lookbackN ?? 12, k = P.squeezeAtrMult ?? 2.5;
  let bh = -Infinity, bl = Infinity;
  for (let j = i - N; j < i; j++) { bh = Math.max(bh, bars[j][2]); bl = Math.min(bl, bars[j][3]); }
  const box = bh - bl, h = bars[i][2], l = bars[i][3];
  if (box > 0 && box <= k * a) {
    if (c > bh && bull) return { pattern: 'squeeze_break', side: 1 };
    if (c < bl && bear) return { pattern: 'squeeze_break', side: -1 };
  }
  if (box > 0) {
    if (l < bl && c > bl && bull) return { pattern: 'spring_sweep', side: 1 };
    if (h > bh && c < bh && bear) return { pattern: 'spring_sweep', side: -1 };
  }
  return null;
}

/**
 * Simulate from entry at open of bar e with stop/target distances; max `hold` bars; same-bar SL&TP -> SL.
 * Returns {exitIdx, gross: price move in trade direction}.
 */
export function simulate(bars, e, side, slDist, tpDist, hold = 48) {
  const entry = bars[e][1], sl = entry - side * slDist, tp = entry + side * tpDist;
  const last = Math.min(bars.length - 1, e + hold - 1);
  for (let j = e; j <= last; j++) {
    const [, o, h, l, c] = bars[j];
    if (j > e) { // gap through a level at the open
      if (side > 0 && o <= sl) return { exitIdx: j, gross: o - entry };
      if (side < 0 && o >= sl) return { exitIdx: j, gross: entry - o };
      if (side > 0 && o >= tp) return { exitIdx: j, gross: o - entry };
      if (side < 0 && o <= tp) return { exitIdx: j, gross: entry - o };
    }
    const hitSL = side > 0 ? l <= sl : h >= sl, hitTP = side > 0 ? h >= tp : l <= tp;
    if (hitSL) return { exitIdx: j, gross: -slDist };
    if (hitTP) return { exitIdx: j, gross: tpDist };
    if (j === last) return { exitIdx: j, gross: side * (c - entry) };
  }
  return null;
}

/** Logistic regression (L2, gradient descent). X: array of feature arrays; y: 0/1. */
export function fitLogit(X, y, lambda = 1.0, iters = 300, lr = 0.1) {
  const d = X[0].length, w = new Float64Array(d + 1), n = X.length;
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(d + 1);
    for (let r = 0; r < n; r++) {
      let z = w[0]; for (let k = 0; k < d; k++) z += w[k + 1] * X[r][k];
      const p = 1 / (1 + Math.exp(-z)), err = p - y[r];
      g[0] += err; for (let k = 0; k < d; k++) g[k + 1] += err * X[r][k];
    }
    w[0] -= lr * g[0] / n;
    for (let k = 1; k <= d; k++) w[k] -= lr * (g[k] / n + lambda * w[k] / n);
  }
  return x => { let z = w[0]; for (let k = 0; k < d; k++) z += w[k + 1] * x[k]; return 1 / (1 + Math.exp(-z)); };
}

export function holm(pvals) {
  const keys = Object.keys(pvals).sort((a, b) => pvals[a] - pvals[b]), m = keys.length, out = {};
  let run = 0; keys.forEach((k, i) => { run = Math.max(run, Math.min(1, (m - i) * pvals[k])); out[k] = run; });
  return out;
}
