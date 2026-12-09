// Index IBS studio core (2026-12-09 rewrite; previous version kept as ibs-studio-core-prev.mjs).
// Changes vs. live: tolerant session validity, no 20-day reset after a bad day,
// optional portfolio gross-exposure cap, today's-signal and EA-log reconciliation.
import {toET, trades} from './research/ibs/ibs_engine.mjs';
import {sharpe} from './research/pattern-mtf/runner.mjs';

export const LOCKED_THRESHOLD = 0.2;
export const MIN_SESSION_BARS = 70; // of 78 M5 bars 09:30-15:55; the 15:50 and 15:55 bars are always required

export function mergeRows(previous, incoming) {
  const bars = new Map(previous.map(row => [row[0], row]));
  for (const row of incoming) bars.set(row[0], row);
  return [...bars.values()].sort((a, b) => a[0] - b[0]);
}

const dayKey = n => new Date(n * 86400000).toISOString().slice(0, 10).replaceAll('-', '');
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

/** Group M5 rows ([utcSeconds, o, h, l, c]) into New York cash sessions 09:30-16:00.
 *  Each session: {day, bars:[{local,h,l,c}]} in time order. */
function groupSessions(rows) {
  const out = [];
  let cur = null;
  for (const [seconds, , high, low, close] of rows) {
    const et = toET(seconds / 60 - 300), local = ((et % 1440) + 1440) % 1440;
    if (local < 570 || local >= 960) continue;
    const key = Math.floor(et / 1440);
    if (!cur || cur.key !== key) { cur = {key, day: dayKey(key), bars: []}; out.push(cur); }
    cur.bars.push({local, h: high, l: low, c: close});
  }
  return out;
}

/** IBS inputs from one session: bars starting 09:30..15:50 give H/L, the 15:50 bar's close
 *  (15:55) is the signal close, the 15:55 bar's close (16:00) is the trade price. */
function summarize(s) {
  let H = -Infinity, L = Infinity, Csig = NaN, P = NaN, last = null, n = 0, has1550 = false, has1555 = false;
  for (const b of s.bars) {
    if (b.local < 955) { n++; if (b.h > H) H = b.h; if (b.l < L) L = b.l; Csig = b.c; last = b; if (b.local === 950) has1550 = true; }
    else if (b.local === 955) { has1555 = true; P = b.c; n++; }
  }
  return {H, L, Csig, P, n, has1550, has1555, last};
}

/** Daily bars for the backtest. A day is valid when it has the 15:50 and 15:55 bars and at least
 *  MIN_SESSION_BARS bars; otherwise {day, invalid:true, reason}. */
export function sessions(rows) {
  return groupSessions(rows).map(s => {
    const m = summarize(s);
    if (!m.has1550 || !m.has1555) return {day: s.day, invalid: true, reason: 'no_close'};
    if (m.n < MIN_SESSION_BARS) return {day: s.day, invalid: true, reason: 'missing_bars', bars: m.n};
    if (!(m.H > m.L)) return {day: s.day, invalid: true, reason: 'flat'};
    return {day: s.day, H: m.H, L: m.L, Csig: m.Csig, P: m.P, bars: m.n};
  });
}

/** Today's (= the latest session in the data) IBS, complete or still in progress. */
export function latestSignal(rows, opts = {}) {
  const threshold = opts.threshold ?? LOCKED_THRESHOLD;
  const all = groupSessions(rows);
  if (!all.length) return null;
  const s = all.at(-1), m = summarize(s);
  if (!m.last || !(m.H > m.L)) return {day: s.day, status: 'no_data'};
  const complete = m.has1550;
  const ibs = (m.Csig - m.L) / (m.H - m.L);
  const triggerPrice = m.L + threshold * (m.H - m.L);
  const daily = sessions(rows).filter(d => !d.invalid && d.day < s.day);
  let sig = NaN;
  if (daily.length >= 21) {
    const p = daily.slice(-21).map(d => d.P), r = p.slice(1).map((v, i) => v / p[i] - 1);
    const mu = r.reduce((a, b) => a + b, 0) / 20;
    sig = Math.sqrt(r.reduce((a, b) => a + (b - mu) ** 2, 0) / 19);
  }
  const prev = daily.at(-1);
  const prevSignal = prev ? (prev.Csig - prev.L) / (prev.H - prev.L) < threshold : false;
  return {
    day: s.day, asOf: hhmm(m.last.local + 5), complete, H: m.H, L: m.L, C: m.Csig, ibs, triggerPrice,
    status: complete ? (ibs < threshold ? 'signal' : 'none') : 'provisional', sig, bars: m.n,
    prevDay: prev?.day ?? null, prevSignal,
  };
}

/** Lots like the EA: weight = min(5, riskPct/sig), rounded down to 0.01. */
export function lotsFor(equity, price, contractSize, sig, riskPct, scale = 1) {
  if (!(sig > 0) || !(price > 0)) return 0;
  const weight = Math.min(5, riskPct / 100 / sig) * scale;
  return Math.floor(equity * weight / (price * contractSize) * 100) / 100;
}

const spreads = {NASUSD: 1.5, SPXUSD: 0.5}; // Pro audit spread snapshot, index points
const researchSpread = {NASUSD: 1, SPXUSD: 0.35};
function dateOf(day) { return Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6)); }

export function charges(t, lots, mode, specs) {
  const spec = specs[t.sym], units = lots * spec.contractSize;
  if (mode === 'research') return {fees: units * researchSpread[t.sym], finance: units * t.P * t.finU * t.sig};
  let nights = 0;
  for (let d = dateOf(t.day); d < dateOf(t.exitDay); d += 86400000) {
    const weekday = new Date(d).getUTCDay();
    if (weekday > 0 && weekday < 6) nights += weekday === spec.tripleSwapUtcDay ? 3 : 1;
  }
  const friction = spreads[t.sym] * (mode === 'pro_2x' ? 2 : 1);
  return {fees: units * friction + lots * spec.commissionUsdPerLot, finance: -lots * spec.longUsdPerLotDay * nights};
}

/** Candidate long trades per symbol. Bad days are dropped without restarting the volatility window;
 *  a trade whose next session was a bad day is skipped (it could not exit at a normal close). */
export function candidateTrades(days, sym, threshold) {
  const good = days.filter(d => !d.invalid), bad = days.filter(d => d.invalid).map(d => d.day);
  const out = [];
  for (const t of trades(good, sym, 'index', 0, threshold, Infinity)) {
    if (t.side !== 1) continue;
    if (bad.some(b => b > t.day && b < t.exitDay)) continue;
    out.push(t);
  }
  const prices = new Map(good.map(d => [d.day, d.P]));
  return out.map(t => ({...t, P: prices.get(t.day)}));
}

export function simulate(series, params, specs) {
  const grossCap = params.grossCap ?? Infinity;
  const entries = new Map(), exits = new Map(), dates = new Set();
  const fills = [], curve = [], skips = {}, capped = [];
  for (const [sym, days] of Object.entries(series)) {
    skips[sym] = 0;
    for (const d of days) if (!d.invalid) dates.add(d.day);
    for (const t of candidateTrades(days, sym, params.threshold)) {
      if (!entries.has(t.day)) entries.set(t.day, []);
      entries.get(t.day).push(t);
    }
  }
  let equity = params.capital;
  for (const day of [...dates].sort()) {
    for (const t of exits.get(day) || []) { equity += t.net; fills.push(t); }
    curve.push({day, equity});
    const todays = entries.get(day) || [];
    const weights = todays.map(t => Math.min(5, params.riskPct / 100 / t.sig));
    const gross = weights.reduce((a, b) => a + b, 0);
    const scale = gross > grossCap ? grossCap / gross : 1;
    if (scale < 1) capped.push(day);
    todays.forEach(t => {
      const contract = specs[t.sym].contractSize;
      const lots = lotsFor(equity, t.P, contract, t.sig, params.riskPct, scale);
      if (lots < 0.01) { skips[t.sym]++; return; }
      const {fees, finance} = charges(t, lots, params.costMode, specs);
      const notional = lots * contract * t.P;
      const net = notional * t.raw - fees - finance;
      if (!exits.has(t.exitDay)) exits.set(t.exitDay, []);
      exits.get(t.exitDay).push({...t, lots, fees, finance, net, r: net / (notional * t.sig)});
    });
  }
  return {fills, curve, skips, capped};
}

export function metrics(curve, starting) {
  let peak = starting, dd = 0, prev = starting;
  const returns = [];
  for (const {equity} of curve) {
    if (prev > 0) returns.push(equity / prev - 1);
    peak = Math.max(peak, equity);
    dd = Math.max(dd, 1 - equity / peak);
    prev = equity;
  }
  const years = curve.length > 1 ? (dateOf(curve.at(-1).day) - dateOf(curve[0].day)) / 86400000 / 365.25 : 0;
  return {dd: 100 * dd, ret: 100 * (prev / starting - 1), ann: years > 0 && prev > 0 ? 100 * ((prev / starting) ** (1 / years) - 1) : NaN, sharpe: returns.length > 1 ? sharpe(returns) : NaN};
}

/** IBS_EA_log.csv written by IBS_Index_EA.mq5: ny_day,symbol,high,low,close_1554,ibs,action,lots,price */
export function parseEaLog(text) {
  const lines = text.replace(/^﻿/, '').trim().split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const head = lines[0].split(sep).map(s => s.trim().toLowerCase());
  const col = name => head.indexOf(name);
  const need = ['ny_day', 'symbol', 'ibs', 'action'];
  if (need.some(n => col(n) < 0)) throw new Error('不是 IBS_EA_log.csv（缺少 ny_day / symbol / ibs / action 欄）');
  const out = [];
  for (const line of lines.slice(1)) {
    const v = line.split(sep).map(s => s.trim());
    const raw = v[col('symbol')] || '';
    const sym = /NAS|NSX|US100|USTEC/i.test(raw) ? 'NASUSD' : /SPX|US500/i.test(raw) ? 'SPXUSD' : null;
    const day = (v[col('ny_day')] || '').replace(/[^\d]/g, '').slice(0, 8);
    if (!sym || day.length !== 8) continue;
    const num = n => (col(n) >= 0 ? Number(v[col(n)]) : NaN);
    out.push({day, sym, rawSymbol: raw, high: num('high'), low: num('low'), close: num('close_1554'), ibs: num('ibs'),
      action: v[col('action')], lots: num('lots'), price: num('price')});
  }
  return out;
}

const SIGNAL_ACTIONS = new Set(['buy', 'hold', 'signal_no_size', 'buy_failed']);
const NO_SIGNAL_ACTIONS = new Set(['no_signal', 'close', 'close_failed']);

/** Compare each EA decision with the page's own computation for the same NY day. */
export function reconcile(eaRows, series, threshold = LOCKED_THRESHOLD) {
  const maps = Object.fromEntries(Object.entries(series).map(([s, days]) => [s, new Map(days.map(d => [d.day, d]))]));
  return eaRows.map(e => {
    const eaSignal = SIGNAL_ACTIONS.has(e.action) ? true : NO_SIGNAL_ACTIONS.has(e.action) ? false : null;
    const d = maps[e.sym]?.get(e.day);
    if (!d) return {...e, eaSignal, status: 'no_page_data'};
    if (d.invalid) return {...e, eaSignal, status: eaSignal === null ? 'both_invalid' : 'page_invalid'};
    const ibs = (d.Csig - d.L) / (d.H - d.L), pageSignal = ibs < threshold;
    if (eaSignal === null) return {...e, pageIbs: ibs, pageSignal, status: 'ea_invalid'};
    const diff = Math.abs(ibs - e.ibs);
    return {...e, pageIbs: ibs, pageSignal, eaSignal, diff,
      status: pageSignal !== eaSignal ? 'signal_mismatch' : diff > 0.05 ? 'ibs_gap' : 'match'};
  });
}
