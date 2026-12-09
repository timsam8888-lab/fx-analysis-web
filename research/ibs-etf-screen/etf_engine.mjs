/** Daily-bar IBS mean-reversion engine for the ETF screen (research/ibs-etf-screen).
 *  Pre-registered rule: see PREREG.md. Bars are {day,(O),H,L,C}; signal close == entry close
 *  (disclosed idealization, since only daily OHLC is used, no 1-minute data for 113 tickers).
 */

export function ibsOf(bar) { return (bar.C - bar.L) / (bar.H - bar.L); }

export function sigma20(rets, i) { // stdev of rets[i-20..i-1], sample stdev (divisor 19)
  const w = rets.slice(i - 20, i);
  const mu = w.reduce((a, b) => a + b, 0) / 20;
  return Math.sqrt(w.reduce((a, b) => a + (b - mu) ** 2, 0) / 19);
}

const daysBetween = (a, b) => (Date.parse(b.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')) - Date.parse(a.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'))) / 864e5;

/** Trades for one ETF. Long when IBS<lo (default 0.2), else flat. Enter/exit at daily closes.
 *  cost_bps: round-trip cost in basis points of notional.
 */
export function trades(bars, sym, cost_bps, lo = 0.2) {
  const out = [];
  const ret = bars.map((b, i) => (i ? b.C / bars[i - 1].C - 1 : NaN));
  for (let i = 21; i < bars.length - 1; i++) {
    const d = bars[i], nx = bars[i + 1];
    const gap = daysBetween(normDay(d.day), normDay(nx.day));
    if (gap > 4) continue;
    const sig = sigma20(ret, i);
    if (!(sig > 0)) continue;
    const ibs = ibsOf(d);
    const side = ibs < lo ? 1 : 0; // long-only, per pre-registration
    const raw = nx.C / d.C - 1;
    const costU = (cost_bps / 10000) / sig;
    const y = +String(d.day).slice(0, 4);
    out.push({sym, day: d.day, year: y, ibs, side, sig, raw, costU,
      u: side === 0 ? 0 : side * raw / sig - costU, exitDay: nx.day});
  }
  return out;
}

function normDay(d) { // accepts 'YYYYMMDD' or 'YYYY-MM-DD'; returns 'YYYYMMDD'
  const s = String(d);
  return s.includes('-') ? s.replace(/-/g, '') : s;
}

const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);

/** Random-day null: same number of trades per (sym, year, side), drawn from that sym-year's eligible days. */
export function nullMeans(set, allDays, n, rand) {
  const groups = new Map();
  for (const t of set) { const k = t.sym + '|' + t.year + '|' + t.side; groups.set(k, (groups.get(k) || 0) + 1); }
  const pools = new Map();
  for (const d of allDays) { const k = d.sym + '|' + d.year; if (!pools.has(k)) pools.set(k, []); pools.get(k).push(d); }
  const res = new Float64Array(n);
  for (let r = 0; r < n; r++) {
    let s = 0, c = 0;
    for (const [k, cnt] of groups) {
      const [sym, year, sideStr] = k.split('|');
      const side = +sideStr;
      const p = pools.get(sym + '|' + year);
      if (!p || !p.length) continue;
      // Null hypothesis: "traded with this side on a random eligible day instead" —
      // apply the trade-group's side to the picked day's own raw/sig/costU (not the
      // picked day's own side), matching research/ibs/ibs_engine.mjs's construction.
      for (let j = 0; j < cnt; j++) { const pick = p[Math.floor(rand() * p.length)]; s += side * pick.raw / pick.sig - pick.costU; c++; }
    }
    res[r] = s / (c || 1);
  }
  return res;
}

/** Portfolio daily returns, booked on exit day. weight = min(0.01/sig, 5). cm=cost multiplier (2 = stress test). */
export function portfolio(set, allDayKeys, cm = 1) {
  const m = new Map();
  for (const t of set) {
    const w = Math.min(0.01 / t.sig, 5);
    const r = w * (t.side * t.raw - cm * t.costU * t.sig);
    m.set(t.exitDay, (m.get(t.exitDay) || 0) + r);
  }
  return allDayKeys.map(k => m.get(k) || 0);
}

export { mean };
