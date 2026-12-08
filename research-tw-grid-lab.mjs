/**
 * TW structure grid lab: clustering + full parameter grid + overfitting diagnostics.
 * Pure functions; the engine (patched tw-structure-core-test2 with runTwSegment exported) is passed in.
 * Works in Node and in the browser.
 */

// ---------- MT5 Pro spreads (price units) ----------
// Observed from the user's Pro quote screenshots, 2026-12-08 ~15:02 server time (London/NY overlap).
export const PRO_SPREAD_OBSERVED = {
  EURUSD: 0.00001, // shown 0.0; floored at 0.1 pip
  CADJPY: 0.002, GBPCAD: 0.00013, USDMXN: 0.00344, XAUUSD: 0.09, BRUSD: 0.013,
};
export const PRO_SCALE_UNOBSERVED = 0.30; // median observed/provisional ratio was ~0.25; 0.30 is slightly conservative

export function applyProSpreads(eng, scale = PRO_SCALE_UNOBSERVED) {
  const table = {};
  for (const [sym, spec] of Object.entries(eng.TW_SPECS)) {
    let spread;
    if (PRO_SPREAD_OBSERVED[sym] != null) spread = PRO_SPREAD_OBSERVED[sym];
    else if (sym === 'XTIUSD') spread = PRO_SPREAD_OBSERVED.BRUSD;
    else if (sym === 'BTCUSD') spread = spec.spread;
    else spread = spec.spread * scale;
    // clone so the page's own spec objects are never mutated
    eng.TW_SPECS[sym] = { ...spec, spread };
    table[sym] = { spread, source: PRO_SPREAD_OBSERVED[sym] != null ? 'observed' : (sym === 'XTIUSD' ? 'XBR proxy' : (sym === 'BTCUSD' ? 'unchanged' : `provisional×${scale}`)) };
  }
  return table;
}

// ---------- small stats helpers ----------
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
function sd(a) { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); }
function skewKurt(a) {
  const n = a.length; if (n < 3) return { skew: 0, kurt: 3 };
  const m = mean(a); let m2 = 0, m3 = 0, m4 = 0;
  for (const x of a) { const d = x - m; m2 += d * d; m3 += d ** 3; m4 += d ** 4; }
  m2 /= n; m3 /= n; m4 /= n;
  return m2 > 0 ? { skew: m3 / m2 ** 1.5, kurt: m4 / (m2 * m2) } : { skew: 0, kurt: 3 };
}
export function normCdf(x) {
  // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
export function normInv(p) {
  // Acklam
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
export function spearman(x, y) {
  const rank = v => { const idx = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]); const r = new Array(v.length); let i = 0;
    while (i < idx.length) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = avg; i = j + 1; } return r; };
  if (x.length < 3) return NaN;
  const rx = rank(x), ry = rank(y), mx = mean(rx), my = mean(ry);
  let num = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { num += (rx[i] - mx) * (ry[i] - my); dx += (rx[i] - mx) ** 2; dy += (ry[i] - my) ** 2; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : NaN;
}

// ---------- clustering ----------
export function dailyReturns(bars) {
  const byDay = new Map();
  for (const b of bars) byDay.set(Math.floor(b[0] / 86400), b[4]);
  const days = [...byDay.keys()].sort((a, b) => a - b);
  const r = new Map();
  for (let i = 1; i < days.length; i++) if (days[i] - days[i - 1] <= 4) r.set(days[i], Math.log(byDay.get(days[i]) / byDay.get(days[i - 1])));
  return r;
}
export function corrMatrix(retBySym) {
  const syms = [...retBySym.keys()];
  const n = syms.length; const C = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    C[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      const a = retBySym.get(syms[i]), b = retBySym.get(syms[j]);
      const xs = [], ys = [];
      for (const [d, v] of a) { const w = b.get(d); if (w != null && Number.isFinite(v) && Number.isFinite(w)) { xs.push(v); ys.push(w); } }
      let c = 0;
      if (xs.length >= 120) { const mx = mean(xs), my = mean(ys); let num = 0, dx = 0, dy = 0;
        for (let k = 0; k < xs.length; k++) { num += (xs[k] - mx) * (ys[k] - my); dx += (xs[k] - mx) ** 2; dy += (ys[k] - my) ** 2; }
        c = dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0; }
      C[i][j] = C[j][i] = c;
    }
  }
  return { syms, C };
}
/** Average-linkage agglomerative clustering on distance 1-|rho|, cut at `cut`. */
export function clusterSymbols(syms, C, cut = 0.5) {
  let clusters = syms.map((s, i) => [i]);
  const dist = (A, B) => { let s = 0; for (const i of A) for (const j of B) s += 1 - Math.abs(C[i][j]); return s / (A.length * B.length); };
  for (;;) {
    let best = null;
    for (let a = 0; a < clusters.length; a++) for (let b = a + 1; b < clusters.length; b++) {
      const d = dist(clusters[a], clusters[b]); if (!best || d < best.d) best = { a, b, d };
    }
    if (!best || best.d > cut) break;
    clusters[best.a] = [...clusters[best.a], ...clusters[best.b]]; clusters.splice(best.b, 1);
  }
  return clusters.map(cl => {
    const members = cl.map(i => syms[i]);
    let s = 0, k = 0; for (const i of cl) for (const j of cl) if (i < j) { s += Math.abs(C[i][j]); k++; }
    return { members, avgAbsCorr: k ? s / k : 1 };
  }).sort((x, y) => y.members.length - x.members.length);
}

// ---------- grid ----------
export const GRID_DIMS = {
  scaleMode: ['atr', 'raw_tw_pct'],
  pattern: ['both', 'long', 'short'],
  firstOnly: [true, false],
  exitSel: ['ma5', '40', '80', '120', '240'],
};
export function* gridConfigs() {
  for (const scaleMode of GRID_DIMS.scaleMode) for (const pattern of GRID_DIMS.pattern)
    for (const firstOnly of GRID_DIMS.firstOnly) for (const exitSel of GRID_DIMS.exitSel) yield { scaleMode, pattern, firstOnly, exitSel };
}
export const cfgKey = c => `${c.scaleMode}|${c.pattern}|${c.firstOnly ? 'first' : 'all'}|${c.exitSel}`;

function rulesFor(eng, c) {
  return { ...eng.DEFAULT_TW_RULES, scaleMode: c.scaleMode, enablePullbackLong: c.pattern !== 'short', enableBounceShort: c.pattern !== 'long', firstPullbackOnly: c.firstOnly };
}
const monthIdx = t => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };

/**
 * Prepare per-timeframe context: normalized bars, USD rate function, split time, month list, signal cache.
 */
export function prepareTf(eng, barsMap, tfHours) {
  const loaded = new Map();
  for (const [sym, raw] of barsMap) { if (!eng.TW_SPECS[sym]) continue; const b = eng.normalizeToOhlcTuples(raw); if (b.length >= 70) loaded.set(sym, b); }
  const { rateFn, hasRate } = eng.makeUsdPerQuote(loaded, loaded);
  const usable = new Map(); const skipped = [];
  let minT = Infinity, maxT = -Infinity;
  for (const [sym, b] of loaded) {
    const ccy = eng.TW_SPECS[sym].quote;
    if (ccy && ccy !== 'USD' && !hasRate(ccy)) { skipped.push(sym); continue; }
    usable.set(sym, b); minT = Math.min(minT, b[0][0]); maxT = Math.max(maxT, b.at(-1)[0]);
  }
  const splitTime = minT + (maxT - minT) * 0.7;
  const months = []; for (let m = monthIdx(minT); m <= monthIdx(maxT); m++) months.push(m);
  return { tfHours, bars: usable, rateFn, splitTime, minT, maxT, months, skipped, sigCache: new Map(), maCache: new Map() };
}

function precomputedFor(eng, ctx, syms, c) {
  const rk = `${c.scaleMode}|${c.pattern}|${c.firstOnly}`;
  const period = eng.exitPeriodBars(c.exitSel, ctx.tfHours);
  const out = new Map();
  for (const sym of syms) {
    const bars = ctx.bars.get(sym);
    const sk = `${sym}|${rk}`;
    let pc = ctx.sigCache.get(sk);
    if (!pc) { pc = eng.detectTwStructureSignals(bars, rulesFor(eng, c)); ctx.sigCache.set(sk, pc); }
    const mk = `${sym}|${period}`;
    let ma = ctx.maCache.get(mk);
    if (!ma) { ma = period === 5 ? pc.ma5 : eng.calcSmaExport(bars, period); ctx.maCache.set(mk, ma); }
    out.set(sym, { ...pc, exitMa: ma });
  }
  return { out, period };
}

/** Edge measurement in R: uncapped, fixed 1% risk on a large account (no min-lot distortion). */
export function evalEdge(eng, ctx, syms, c, slipBpsRT = 2) {
  const barsBySym = new Map(syms.map(s => [s, ctx.bars.get(s)]));
  const { out, period } = precomputedFor(eng, ctx, syms, c);
  const label = c.exitSel === 'ma5' ? 'MA5' : `SMA${period}`;
  const seg = eng.runTwSegment(barsBySym, out, { capital: 1e7, riskPct: 1, slipBpsRT, maxOpenPos: Infinity, maxTotalRiskPct: Infinity, usdPerQuote: ctx.rateFn, exitLabel: label }, ctx.minT, ctx.maxT);
  const T = ctx.months.length, m0 = ctx.months[0];
  const monthly = new Array(T).fill(0);
  const R = [], Ris = [], Roos = [], RoosStress = [];
  let gross = 0, cost = 0, holdH = 0;
  for (const tr of seg.trades) {
    if (tr.reason === '期末平倉') continue;
    const rb = tr.rMult !== 0 ? tr.netUsd / tr.rMult : 0;
    if (!(rb > 0)) continue;
    const r = tr.rMult; R.push(r);
    const mi = monthIdx(tr.exitTime) - m0; if (mi >= 0 && mi < T) monthly[mi] += r;
    gross += tr.grossUsd / rb; cost += (tr.spreadUsd + tr.commUsd + tr.slipUsd - tr.swapUsd) / rb;
    holdH += (tr.exitTime - tr.entryTime) / 3600;
    if (tr.entryTime < ctx.splitTime) Ris.push(r); else { Roos.push(r); RoosStress.push(r - tr.slipUsd / rb); }
  }
  const n = R.length, avgR = mean(R), s = sd(R);
  const wins = R.filter(x => x > 0), losses = R.filter(x => x <= 0);
  const pf = losses.length ? wins.reduce((a, b) => a + b, 0) / Math.abs(losses.reduce((a, b) => a + b, 0)) : (wins.length ? 99 : 0);
  const mS = sd(monthly), mM = mean(monthly);
  return {
    key: cfgKey(c), cfg: c, exitLabel: label, n, avgR, sumR: avgR * n, winRate: n ? wins.length / n : 0, pf,
    t: s > 0 ? avgR / (s / Math.sqrt(n)) : 0,
    isN: Ris.length, isAvgR: mean(Ris), oosN: Roos.length, oosAvgR: mean(Roos), oosStressAvgR: mean(RoosStress),
    grossR: n ? gross / n : 0, costR: n ? cost / n : 0, avgHoldH: n ? holdH / n : 0,
    srMonthly: mS > 0 ? mM / mS : 0, monthly,
    isSR: (() => { const k = Math.max(0, ctx.months.findIndex(m => m >= monthIdx(ctx.splitTime))); const a = monthly.slice(0, k); const sa = sd(a); return sa > 0 ? mean(a) / sa : 0; })(),
    oosSR: (() => { const k = Math.max(0, ctx.months.findIndex(m => m >= monthIdx(ctx.splitTime))); const a = monthly.slice(k); const sa = sd(a); return sa > 0 ? mean(a) / sa : 0; })(),
  };
}

/** Portfolio (USD) run for the sizing dimensions; returns full / OOS return, DD, skips, blocks. */
export function evalPortfolio(eng, ctx, syms, c, p, slipBpsRT = 2) {
  const barsBySym = new Map(syms.map(s => [s, ctx.bars.get(s)]));
  const { out, period } = precomputedFor(eng, ctx, syms, c);
  const maxTot = p.uncapped ? Infinity : eng.effectiveTotalRiskPct(p.riskPct, p.maxOpen, p.cap);
  const seg = eng.runTwSegment(barsBySym, out, { capital: p.capital, riskPct: p.riskPct, slipBpsRT, maxOpenPos: p.uncapped ? Infinity : p.maxOpen, maxTotalRiskPct: maxTot, usdPerQuote: ctx.rateFn, exitLabel: c.exitSel === 'ma5' ? 'MA5' : `SMA${period}` }, ctx.minT, ctx.maxT);
  const curve = seg.equityCurve;
  let eqSplit = p.capital, peak = 0, ddO = 0;
  for (const pt of curve) { if (pt.time <= ctx.splitTime) eqSplit = pt.equity; }
  peak = eqSplit;
  for (const pt of curve) if (pt.time > ctx.splitTime) { peak = Math.max(peak, pt.equity); ddO = Math.max(ddO, peak > 0 ? (peak - pt.equity) / peak * 100 : 0); }
  return { ...p, fullRet: seg.returnPct, fullDD: seg.maxDdPct, oosRet: eqSplit > 0 ? (seg.endEquity / eqSplit - 1) * 100 : -100, oosDD: ddO,
    trades: seg.tradesCount, minLotSkips: seg.minLotSkips, capBlocks: seg.capBlocks, calmar: seg.calmar };
}

// ---------- overfitting diagnostics ----------
function combos(n, k) { const res = []; const cur = []; (function rec(s) { if (cur.length === k) { res.push(cur.slice()); return; } for (let i = s; i < n; i++) { cur.push(i); rec(i + 1); cur.pop(); } })(0); return res; }
/** CSCV probability of backtest overfitting (Bailey, Borwein, Lopez de Prado, Zhu 2014). M: array of monthly series (one per config). */
export function cscvPbo(M, S = 16) {
  const N = M.length; if (N < 2) return { pbo: NaN };
  const T = M[0].length; const L = Math.floor(T / S); if (L < 2) return { pbo: NaN };
  const off = T - L * S;
  const bs = Array.from({ length: S }, () => new Float64Array(N)), bq = Array.from({ length: S }, () => new Float64Array(N));
  for (let n = 0; n < N; n++) for (let s = 0; s < S; s++) for (let t = off + s * L; t < off + (s + 1) * L; t++) { const v = M[n][t]; bs[s][n] += v; bq[s][n] += v * v; }
  const half = S / 2, cs = combos(S, half), cnt = L * half;
  const sr = (sum, sq) => { const m = sum / cnt; const v = sq / cnt - m * m; return v > 1e-12 ? m / Math.sqrt(v) : 0; };
  let below = 0; const logits = []; let degrade = [];
  const isS = new Float64Array(N), isQ = new Float64Array(N), osS = new Float64Array(N), osQ = new Float64Array(N);
  for (const C of cs) {
    isS.fill(0); isQ.fill(0); osS.fill(0); osQ.fill(0);
    const inC = new Array(S).fill(false); for (const s of C) inC[s] = true;
    for (let s = 0; s < S; s++) { const tS = inC[s] ? isS : osS, tQ = inC[s] ? isQ : osQ; const a = bs[s], b = bq[s]; for (let n = 0; n < N; n++) { tS[n] += a[n]; tQ[n] += b[n]; } }
    let best = 0, bv = -Infinity; for (let n = 0; n < N; n++) { const v = sr(isS[n], isQ[n]); if (v > bv) { bv = v; best = n; } }
    const target = sr(osS[best], osQ[best]); let rank = 0; for (let n = 0; n < N; n++) if (sr(osS[n], osQ[n]) <= target) rank++;
    const w = rank / (N + 1); const lg = Math.log(w / (1 - w)); logits.push(lg); if (lg <= 0) below++;
    degrade.push([bv, target]);
  }
  const oosOfBest = degrade.map(d => d[1]);
  return { pbo: below / cs.length, nSplits: cs.length, medianLogit: logits.sort((a, b) => a - b)[Math.floor(logits.length / 2)],
    probOosLoss: oosOfBest.filter(v => v < 0).length / oosOfBest.length, meanIsBestSR: mean(degrade.map(d => d[0])), meanOosOfBestSR: mean(oosOfBest) };
}
/** Deflated Sharpe ratio (Bailey & Lopez de Prado 2014) for one monthly series given the trial family's SR variance. */
export function deflatedSharpe(series, nTrials, varSR) {
  const T = series.length; const s = sd(series); if (!(s > 0) || T < 12) return { dsr: NaN, sr: 0, sr0: NaN };
  const sr = mean(series) / s; const { skew, kurt } = skewKurt(series);
  const g = 0.5772156649;
  const sr0 = Math.sqrt(Math.max(varSR, 1e-12)) * ((1 - g) * normInv(1 - 1 / nTrials) + g * normInv(1 - 1 / (nTrials * Math.E)));
  const den = Math.sqrt(Math.max(1e-12, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return { dsr: normCdf((sr - sr0) * Math.sqrt(T - 1) / den), sr, sr0 };
}
/** Holm step-down: number of hypotheses rejected at alpha given one-sided p-values. */
export function holmCount(ps, alpha = 0.05) {
  const s = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]); let k = 0;
  for (let i = 0; i < s.length; i++) { if (s[i][0] <= alpha / (s.length - i)) k++; else break; }
  return { rejected: k, survivors: s.slice(0, k).map(x => x[1]) };
}
/** Parameter neighbourhood: configs differing in exactly one dimension (exit only to the adjacent length). */
export function neighbours(rows) {
  const byKey = new Map(rows.map(r => [`${r.group}|${r.key}`, r]));
  const ex = GRID_DIMS.exitSel;
  for (const r of rows) {
    const c = r.cfg; const ks = [];
    for (const v of GRID_DIMS.scaleMode) if (v !== c.scaleMode) ks.push({ ...c, scaleMode: v });
    for (const v of GRID_DIMS.pattern) if (v !== c.pattern && (v === 'both' || c.pattern === 'both')) ks.push({ ...c, pattern: v });
    ks.push({ ...c, firstOnly: !c.firstOnly });
    const i = ex.indexOf(c.exitSel); for (const j of [i - 1, i + 1]) if (j >= 0 && j < ex.length) ks.push({ ...c, exitSel: ex[j] });
    const nb = ks.map(k => byKey.get(`${r.group}|${cfgKey(k)}`)).filter(Boolean);
    r.nbOosAvgR = mean(nb.map(x => x.oosAvgR)); r.nbPositiveShare = nb.length ? nb.filter(x => x.oosAvgR > 0).length / nb.length : 0;
  }
}

/** Summarise a family (one timeframe) of edge rows. */
export function summariseFamily(rows) {
  const valid = rows.filter(r => r.n >= 30);
  const srs = valid.map(r => r.srMonthly); const varSR = sd(srs) ** 2;
  for (const r of rows) { const d = deflatedSharpe(r.monthly, Math.max(2, valid.length), varSR); r.dsr = d.dsr; r.pOne = 1 - normCdf(r.t); }
  const holm = holmCount(valid.map(r => r.pOne));
  const holmKeys = new Set(holm.survivors.map(i => `${valid[i].group}|${valid[i].key}`));
  for (const r of rows) r.holm = holmKeys.has(`${r.group}|${r.key}`);
  neighbours(rows);
  const pbo = cscvPbo(valid.map(r => r.monthly));
  const both = valid.filter(r => r.isN >= 20 && r.oosN >= 10);
  return {
    nConfigs: rows.length, nValid: valid.length, pbo,
    spearmanIsOosAvgR: spearman(both.map(r => r.isAvgR), both.map(r => r.oosAvgR)),
    spearmanIsOosSR: spearman(both.map(r => r.isSR), both.map(r => r.oosSR)),
    shareOosPositive: both.length ? both.filter(r => r.oosAvgR > 0).length / both.length : 0,
    shareIsPositive: both.length ? both.filter(r => r.isAvgR > 0).length / both.length : 0,
    holmSurvivors: holm.rejected,
  };
}

/** Verdict per row, using all diagnostics. */
export function verdict(r) {
  if (r.n < 30 || r.oosN < 10) return '樣本不足';
  if (r.oosAvgR <= 0) return r.isAvgR > 0 ? '過度擬合（樣本內好、樣本外虧）' : '無優勢';
  const robust = r.oosStressAvgR > 0 && r.nbPositiveShare >= 0.6 && r.grossR > 0;
  if (robust && (r.holm || r.dsr >= 0.95)) return '可能是真的（通過多重比較）';
  if (robust) return '有希望但未通過多重比較';
  return '可疑（鄰近參數或壓測不穩）';
}
