/** research/ibs-combo engine (pure; Node and browser). Rules: PREREG.md. */
const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);

/** day -> true if P_{t-1} > mean(P_{t-n}..P_{t-1}), false otherwise, null if fewer than n prior days. */
export function smaLabels(days, n = 200) {
  const m = new Map();
  for (let i = 0; i < days.length; i++) {
    if (i < n) { m.set(days[i].day, null); continue; }
    let s = 0; for (let j = i - n; j < i; j++) s += days[j].P;
    m.set(days[i].day, days[i - 1].P > s / n);
  }
  return m;
}

/** vix: [[YYYYMMDD, close]] sorted. day -> true if the latest VIX close dated before `day` exceeds the mean of the n
 *  closes ending at that date; null if not enough history. */
export function vixLabels(vix, dayList, n = 20) {
  const m = new Map(); let k = -1;
  for (const day of [...dayList].sort()) {
    while (k + 1 < vix.length && vix[k + 1][0] < day) k++;
    if (k < n - 1) { m.set(day, null); continue; }
    let s = 0; for (let j = k - n + 1; j <= k; j++) s += vix[j][1];
    m.set(day, vix[k][1] > s / n);
  }
  return m;
}

/** D = mean u of kept trades - mean u of removed trades (unlabeled trades excluded). */
export function diffStat(trades, labels, key = t => t.day) {
  const k = [], r = [];
  for (const t of trades) { const l = labels.get(key(t)); if (l === true) k.push(t.u); else if (l === false) r.push(t.u); }
  return {nk: k.length, nr: r.length, meanK: mean(k), meanR: mean(r), D: mean(k) - mean(r)};
}

/** One-sided permutation p for D > 0: shuffle keep/drop labels across labelled trades within each instrument. */
export function permP(trades, labels, n, rand, key = t => t.day) {
  const groups = new Map();
  for (const t of trades) { const l = labels.get(key(t)); if (l !== true && l !== false) continue;
    if (!groups.has(t.sym)) groups.set(t.sym, {u: [], l: []}); const g = groups.get(t.sym); g.u.push(t.u); g.l.push(l); }
  const stat = () => { let sk = 0, nk = 0, sr = 0, nr = 0;
    for (const g of groups.values()) for (let i = 0; i < g.u.length; i++) if (g.l[i]) { sk += g.u[i]; nk++; } else { sr += g.u[i]; nr++; }
    return sk / (nk || 1) - sr / (nr || 1); };
  const obs = stat(); let ge = 0;
  for (let r = 0; r < n; r++) {
    for (const g of groups.values()) for (let i = g.l.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [g.l[i], g.l[j]] = [g.l[j], g.l[i]]; }
    if (stat() >= obs - 1e-12) ge++;
  }
  return (1 + ge) / (1 + n);
}

const utc = d => Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8));
/** Broker rollovers paid from entry day (inclusive) to exit day (exclusive): Mon-Thu 1, Fri 3. */
export function nightsHeld(entry, exit) {
  let n = 0;
  for (let t = utc(entry); t < utc(exit); t += 864e5) { const w = new Date(t).getUTCDay(); if (w >= 1 && w <= 4) n += 1; else if (w === 5) n += 3; }
  return n;
}

/** Annual long swap rate (fraction): year's US 3M rate + markup, markup = current implied rate - current US 3M. */
export function swapRate(year, o) {
  const implied = Math.abs(o.longPts) * 360 / (o.contract * o.Pref);
  const markup = implied - o.rateNow / 100;
  return (o.rates[year] ?? o.rateNow) / 100 + markup;
}

/** Daily portfolio returns (booked on exit day): w = min(0.01/sig,5), same-entry-day weights scaled to sum <= G,
 *  r = w*(raw - frac - fin), costOf(t) -> {frac, fin} as fractions of notional. */
export function mt5Daily(set, dayKeys, o) {
  const byEntry = new Map();
  for (const t of set) { if (!byEntry.has(t.day)) byEntry.set(t.day, []); byEntry.get(t.day).push(t); }
  const book = new Map();
  for (const ts of byEntry.values()) {
    const w = ts.map(t => Math.min(0.01 / t.sig, 5)); const s = w.reduce((a, b) => a + b, 0); const k = s > o.G ? o.G / s : 1;
    ts.forEach((t, i) => { const c = o.costOf(t); book.set(t.exitDay, (book.get(t.exitDay) || 0) + w[i] * k * (t.raw - c.frac - c.fin)); });
  }
  return dayKeys.map(d => book.get(d) || 0);
}

/** Minimum detectable difference in mean u (sd(u) ~ 1 by construction), one-sided alpha, power 0.8. */
export function mde(nk, nr, zAlpha = 1.6449, zPow = 0.8416) { return (zAlpha + zPow) * Math.sqrt(1 / nk + 1 / nr); }

/** Holm step-down adjusted p-values (same order as input). */
export function holm(ps) {
  const idx = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]); const out = new Array(ps.length); let run = 0;
  idx.forEach(([p, i], r) => { run = Math.max(run, Math.min(1, p * (ps.length - r))); out[i] = run; }); return out;
}

function normInv(p) { // Acklam
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924],
    b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857],
    c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878],
    d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const q = p < 0.5 ? p : 1 - p;
  if (q < 0.02425) { const t = Math.sqrt(-2 * Math.log(q)); const x = (((((c[0] * t + c[1]) * t + c[2]) * t + c[3]) * t + c[4]) * t + c[5]) / ((((d[0] * t + d[1]) * t + d[2]) * t + d[3]) * t + 1); return p < 0.5 ? x : -x; }
  const t = q - 0.5, r = t * t; const x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * t / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  return p < 0.5 ? x : -x;
}
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const y = 1 - 0.3989422804 * Math.exp(-x * x / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? y : 1 - y; }

/** Deflated Sharpe ratio (Bailey & Lopez de Prado 2014) for daily returns x and N trials; trial-SR variance taken as 1/(T-1). */
export function deflatedSharpe(x, N) {
  const T = x.length, m = mean(x), sd = Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (T - 1));
  const sr = m / sd, g3 = x.reduce((s, v) => s + ((v - m) / sd) ** 3, 0) / T, g4 = x.reduce((s, v) => s + ((v - m) / sd) ** 4, 0) / T;
  const e = 0.5772156649, v = 1 / (T - 1);
  const sr0 = N <= 1 ? 0 : Math.sqrt(v) * ((1 - e) * normInv(1 - 1 / N) + e * normInv(1 - 1 / (N * Math.E)));
  return normCdf((sr - sr0) * Math.sqrt(T - 1) / Math.sqrt(1 - g3 * sr + (g4 - 1) / 4 * sr * sr));
}
