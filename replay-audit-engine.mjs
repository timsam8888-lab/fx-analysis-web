import { DAY, STEP, PRODUCTS, STRATEGIES, normalizeRows, buildSignals } from './replay-combo-engine.mjs?v=4';
import { walkForwardSignals } from './replay-advanced.mjs?v=3';

export { DAY, STEP, PRODUCTS, STRATEGIES, normalizeRows, buildSignals };

export const TZ_OFFSET_SEC = 8 * 3600; // Asia/Taipei (UTC+8)
export const TZ_LABEL = 'UTC+8 (台灣時間)';

const defaultDateKeyFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function defaultFmtDateKey(sec) {
  return defaultDateKeyFmt.format(sec * 1000);
}

const _nyPartsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const _usDstServerOffsetCache = new Map();

/**
 * Returns the NY-Close MT5 broker server UTC offset in hours at `utcSec`:
 *   - US winter (EST = UTC-5) -> server = UTC+2 (00:00 server = 22:00 UTC = 17:00 NY)
 *   - US summer (EDT = UTC-4) -> server = UTC+3 (00:00 server = 21:00 UTC = 17:00 NY)
 */
export function getUsDstServerOffsetHours(utcSec) {
  const hourBucket = Math.floor(utcSec / 3600);
  const cached = _usDstServerOffsetCache.get(hourBucket);
  if (cached !== undefined) return cached;
  const flooredMin = Math.floor(utcSec / 60) * 60;
  const parts = _nyPartsFmt.formatToParts(new Date(flooredMin * 1000));
  let y = 0, m = 0, d = 0, H = 0, M = 0;
  for (const p of parts) {
    if (p.type === 'year') y = Number(p.value);
    else if (p.type === 'month') m = Number(p.value);
    else if (p.type === 'day') d = Number(p.value);
    else if (p.type === 'hour') H = Number(p.value) % 24;
    else if (p.type === 'minute') M = Number(p.value);
  }
  const nyLocalAsUtc = Date.UTC(y, m - 1, d, H, M) / 1000;
  const nyOffsetHours = Math.round((nyLocalAsUtc - flooredMin) / 3600);
  const serverOffset = nyOffsetHours + 7; // EST(-5)+7=+2, EDT(-4)+7=+3
  _usDstServerOffsetCache.set(hourBucket, serverOffset);
  return serverOffset;
}

/**
 * Shared MT5 M5 CSV parser (tab / semicolon / comma delimited) with broker UTC offset correction.
 * `offsetHours` can be a fixed number (default 2) or `'us_dst'` (NY-Close: UTC+2 winter / UTC+3 summer).
 */
export function parseMt5Csv(text, offsetHours = 2) {
  const rows = [];
  const lines = String(text || '').trim().split(/\r?\n/);
  const header = lines[0] || '';
  const sep = header.includes('\t') ? '\t' : header.includes(';') ? ';' : ',';
  if (!/<DATE>|^date/i.test(header)) {
    throw new Error('需要含 DATE、TIME、OHLC 欄位的 MT5 M5 CSV');
  }
  const useUsDst = offsetHours === 'us_dst';
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const [date, time, o, h, l, c, tick, vol] = line.split(sep);
    if (!date || !time) continue;
    const naiveSec = Date.parse(`${date.replace(/\./g, '-')}T${time}Z`) / 1000;
    if (!Number.isFinite(naiveSec)) continue;
    const off = useUsDst ? getUsDstServerOffsetHours(naiveSec - 2 * 3600) : offsetHours;
    const stamp = naiveSec - off * 3600;
    const row = [stamp, Number(o), Number(h), Number(l), Number(c), Number(vol) || Number(tick) || 0];
    if (Number.isInteger(row[0]) && row[0] % STEP === 0 &&
        [row[1], row[2], row[3], row[4]].every(n => Number.isFinite(n) && n > 0)) {
      rows.push(row);
    }
  }
  const clean = normalizeRows(rows);
  if (!clean.length) throw new Error('CSV 沒有有效的五分鐘 K 棒');
  return clean;
}

function eventAffectsPair(ev, pair) {
  const p = String(pair || '').toUpperCase();
  if (p === 'XAU/USD' || p === 'XAG/USD') {
    return ev.currency === 'USD' || ev.category === 'rate';
  }
  const [base, quote] = p.split('/');
  return Boolean(ev.currency && (ev.currency === base || ev.currency === quote));
}

export function getNewsPause(macroEvents, pair, sec) {
  if (!macroEvents || !macroEvents.length) return null;
  const halfHour = 30 * 60;
  for (const ev of macroEvents) {
    if (ev.impact !== 'high' || !Number.isFinite(ev.timestamp)) continue;
    if (!eventAffectsPair(ev, pair)) continue;
    if (sec >= ev.timestamp - halfHour && sec < ev.timestamp + halfHour) {
      return `${ev.currency} ${ev.titleZh || ev.title || '重大數據'}`;
    }
  }
  return null;
}

export function getPrecomputedSignals(combo, bars, commissionPerLot, slipRate, signalCache = null) {
  const key = `${combo.symbol}:${combo.strategies.join(',')}:${bars.length}:${bars.at(-1)?.[0]}:${commissionPerLot}:${slipRate}`;
  if (signalCache?.has(key)) return signalCache.get(key);

  const product = PRODUCTS[combo.symbol];
  const allOrder = Object.keys(STRATEGIES);
  const stratOrder = new Map(allOrder.map((id, idx) => [id, idx]));

  const normalIds = combo.strategies.filter(id => id !== 'walkMl' && id !== 'bookImbalance');
  const raw = buildSignals(bars, normalIds);
  if (combo.strategies.includes('walkMl') && bars.length > 60) {
    const fee = product.units ? commissionPerLot / product.units : 0;
    const feeRate = fee / bars[0][4] + slipRate;
    const wfSignals = walkForwardSignals(bars, feeRate);
    for (let k = 0; k < wfSignals.length; k++) raw.push(wfSignals[k]);
  }

  const byBar = new Map();
  for (const s of raw) {
    if (!byBar.has(s.i)) byBar.set(s.i, []);
    byBar.get(s.i).push(s);
  }

  const byEntryTime = new Map();
  for (const [i, candidates] of byBar) {
    const entryIdx = i + 1;
    if (entryIdx >= bars.length) continue;
    if (bars[entryIdx][0] !== bars[i][0] + STEP) continue;

    candidates.sort((a, b) => (stratOrder.get(a.id) ?? 999) - (stratOrder.get(b.id) ?? 999));
    let chosen = null;
    let agreedSide = null;
    let conflict = false;
    for (const c of candidates) {
      if (agreedSide != null && c.side !== agreedSide) {
        conflict = true;
        break;
      }
      agreedSide = c.side;
      if (!chosen) chosen = c;
    }
    if (conflict || !chosen) continue;

    const entryTime = bars[entryIdx][0];
    byEntryTime.set(entryTime, {
      ...chosen,
      entryIdx,
      entryTime,
      stratName: STRATEGIES[chosen.id]?.name || chosen.id,
    });
  }

  signalCache?.set(key, byEntryTime);
  return byEntryTime;
}

const _barIndexCache = new WeakMap();
function getBarIndexMap(bars) {
  const lastT = bars.at(-1)?.[0];
  const cached = _barIndexCache.get(bars);
  if (cached && cached.len === bars.length && cached.lastT === lastT) {
    return cached.map;
  }
  const map = new Map();
  for (let i = 0; i < bars.length; i++) map.set(bars[i][0], i);
  _barIndexCache.set(bars, { len: bars.length, lastT, map });
  return map;
}

function lowerBoundBar(bars, targetTime) {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid][0] < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function buildSortedTimeline(barsList, windowStart, end) {
  const slices = barsList.map(bars => {
    const lo = lowerBoundBar(bars, windowStart);
    const hi = lowerBoundBar(bars, end);
    return { bars, i: lo, hi };
  }).filter(s => s.i < s.hi);

  if (!slices.length) return [];
  if (slices.length === 1) {
    const { bars, i, hi } = slices[0];
    const out = new Array(hi - i);
    for (let k = i; k < hi; k++) out[k - i] = bars[k][0];
    return out;
  }
  if (slices.length === 2) {
    const a = slices[0], b = slices[1];
    const out = [];
    let ia = a.i, ib = b.i;
    while (ia < a.hi && ib < b.hi) {
      const ta = a.bars[ia][0];
      const tb = b.bars[ib][0];
      if (ta < tb) { out.push(ta); ia++; }
      else if (tb < ta) { out.push(tb); ib++; }
      else { out.push(ta); ia++; ib++; }
    }
    while (ia < a.hi) out.push(a.bars[ia++][0]);
    while (ib < b.hi) out.push(b.bars[ib++][0]);
    return out;
  }
  const set = new Set();
  for (const s of slices) {
    for (let k = s.i; k < s.hi; k++) set.add(s.bars[k][0]);
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * Single-pass batch prewarmer for single-strategy signal caches on a symbol.
 * Executes buildSignals once for all normal strategies of a symbol and stores identical
 * per-strategy byEntryTime maps in signalCache.
 */
export function prewarmSingleStrategySignals(comboMetaList, bars, commissionPerLot, slipRate, signalCache) {
  if (!bars.length || !signalCache) return;
  const normalIds = [];
  for (const c of comboMetaList) {
    const id = c.strategies[0];
    const key = `${c.symbol}:${id}:${bars.length}:${bars.at(-1)?.[0]}:${commissionPerLot}:${slipRate}`;
    if (id !== 'walkMl' && id !== 'bookImbalance' && !signalCache.has(key)) {
      normalIds.push(id);
    }
  }
  if (!normalIds.length) return;

  const raw = buildSignals(bars, normalIds);
  const perIdMap = new Map(normalIds.map(id => [id, new Map()]));
  for (const s of raw) {
    const entryIdx = s.i + 1;
    if (entryIdx >= bars.length) continue;
    if (bars[entryIdx][0] !== bars[s.i][0] + STEP) continue;
    const m = perIdMap.get(s.id);
    if (!m) continue;
    const entryTime = bars[entryIdx][0];
    if (!m.has(entryTime)) {
      m.set(entryTime, {
        ...s,
        entryIdx,
        entryTime,
        stratName: STRATEGIES[s.id]?.name || s.id,
      });
    }
  }
  const sym = comboMetaList[0].symbol;
  for (const id of normalIds) {
    const key = `${sym}:${id}:${bars.length}:${bars.at(-1)?.[0]}:${commissionPerLot}:${slipRate}`;
    signalCache.set(key, perIdMap.get(id));
  }
}

/**
 * Standalone 1R trade stream for a single product combo.
 * Exit timestamp alignment:
 *   - Bar-open exits (gap SL/TP or timeout at bar open t): exitTime = t, exitPhase = 'open'
 *   - Intra-bar exits (SL/TP during [t, t + STEP)):        exitTime = t + STEP, exitPhase = 'intrabar'
 */
export function getSoloTradeStream(
  combo,
  bars,
  commissionPerLot,
  slipRate,
  maxHoldMin,
  signalCache = null,
  soloTradeCache = null
) {
  const key = `${combo.symbol}:${combo.strategies.join(',')}:${combo.rr}:${bars.length}:${bars.at(-1)?.[0]}:${commissionPerLot}:${slipRate}:${maxHoldMin}`;
  if (soloTradeCache?.has(key)) return soloTradeCache.get(key);

  const product = PRODUCTS[combo.symbol];
  const fee = product.units ? commissionPerLot / product.units : 0;
  const sigMap = getPrecomputedSignals(combo, bars, commissionPerLot, slipRate, signalCache);
  const entries = [...sigMap.values()].sort((a, b) => a.entryTime - b.entryTime);

  const stream = [];
  let freeUntil = -Infinity;
  for (const sig of entries) {
    if (sig.entryTime < freeUntil) continue;
    const entryBar = bars[sig.entryIdx];
    const price = entryBar[1];
    const stop = sig.stop;
    const risk = (price - stop) * sig.side;
    if (!(risk > price * 1e-10)) continue;
    const target = price + sig.side * risk * combo.rr;
    const maxHoldTime = maxHoldMin > 0 ? sig.entryTime + maxHoldMin * 60 : Infinity;

    for (let k = sig.entryIdx; k < bars.length; k++) {
      const [t, o, h, l] = bars[k];
      let ex = null;
      let exitPhase = null;
      if (k > sig.entryIdx && (sig.side > 0 ? o <= stop : o >= stop)) {
        ex = o;
        exitPhase = 'open';
      } else if (k > sig.entryIdx && (sig.side > 0 ? o >= target : o <= target)) {
        ex = target;
        exitPhase = 'open';
      } else if (t >= maxHoldTime) {
        ex = o;
        exitPhase = 'open';
      } else if (sig.side > 0 ? l <= stop : h >= stop) {
        ex = stop;
        exitPhase = 'intrabar';
      } else if (sig.side > 0 ? h >= target : l <= target) {
        ex = target;
        exitPhase = 'intrabar';
      }

      if (ex != null) {
        const cost = fee + ((price + ex) / 2) * slipRate;
        const r = ((ex - price) * sig.side - cost) / risk;
        const exitTime = exitPhase === 'open' ? t : t + STEP;
        stream.push({ entryTime: sig.entryTime, exitTime, exitPhase, r });
        freeUntil = exitTime;
        break;
      }
    }
  }

  soloTradeCache?.set(key, stream);
  return stream;
}

/**
 * Strictly causal filter for events known BEFORE bar `asOfSec` opens:
 *   - Any trade exited strictly before `asOfSec` (exitTime < asOfSec) is known.
 *   - A trade exited at bar close of `[asOfSec - STEP, asOfSec)` has exitTime === asOfSec & exitPhase === 'intrabar', so it is known.
 *   - A trade exited at bar open of `asOfSec` has exitTime === asOfSec & exitPhase === 'open', so it is NOT yet known before bar open!
 */
export function isTradeKnownBeforeOpen(tr, asOfSec) {
  return tr.exitTime < asOfSec || (tr.exitTime === asOfSec && tr.exitPhase !== 'open');
}

/**
 * Strictly Causal (Zero Look-Ahead) Bayesian EWMA Lower-Confidence-Bound (LCB) Scorer.
 */
export function scoreWalkForwardPool(
  poolCombos,
  asOfSec,
  p,
  rawBarsBySymbol,
  signalCache = null,
  soloTradeCache = null
) {
  const commissionPerLot = p.feePer01 * 10;
  const slipRate = p.slipBps / 10000;
  const lookbackSec = p.wfLookback * DAY;
  const halfDecayDays = Math.max(3, p.wfLookback * 0.45);

  const scored = [];
  for (const combo of poolCombos) {
    const bars = rawBarsBySymbol.get(combo.symbol) || [];
    const stream = getSoloTradeStream(
      combo, bars, commissionPerLot, slipRate, p.maxHoldMin, signalCache, soloTradeCache
    );
    const hist = stream.filter(tr => isTradeKnownBeforeOpen(tr, asOfSec) && tr.exitTime >= asOfSec - lookbackSec);
    const n = hist.length;
    if (n < 4) {
      scored.push({ combo, n, meanR: 0, lcb: -999, eligible: false });
      continue;
    }
    let wSum = 0;
    let wrSum = 0;
    let wr2Sum = 0;
    for (const tr of hist) {
      const ageDays = (asOfSec - tr.exitTime) / DAY;
      const w = Math.exp(-ageDays / halfDecayDays);
      wSum += w;
      wrSum += w * tr.r;
      wr2Sum += w * tr.r * tr.r;
    }
    const mu = wrSum / wSum;
    const variance = Math.max(0.25, wr2Sum / wSum - mu * mu);
    const shrunkMean = (n / (n + 3)) * mu;
    const se = Math.sqrt(variance / (n + 3));
    const lcb = shrunkMean - 0.45 * se;
    scored.push({
      combo,
      n,
      meanR: shrunkMean,
      lcb,
      eligible: lcb > 0,
    });
  }

  scored.sort((a, b) => b.lcb - a.lcb || b.meanR - a.meanR);
  const selected = scored.filter(x => x.eligible).slice(0, p.wfTopK);
  return { scored, selected };
}

/**
 * Rolling N-calendar-day return calculator using exact endpoint pairs
 * from the shared UTC+8 daily end-of-day mark-to-market equity series.
 * dailyPoints: Array<[dayEndTs, equity]> where dayEndTs = (twDay + 1) * DAY - TZ_OFFSET_SEC.
 */
export function computeRollingWindows(dailyPoints, daysList = [7, 30, 90]) {
  const byTime = new Map(dailyPoints);
  return daysList.map(days => {
    let total = 0;
    let negative = 0;
    let worst = null;
    for (const [time, value] of dailyPoints) {
      const start = byTime.get(time - days * DAY);
      if (start == null || start <= 0) continue;
      const changePct = (value / start - 1) * 100;
      total++;
      if (changePct < -1e-8) negative++;
      worst = worst == null ? changePct : Math.min(worst, changePct);
    }
    return { days, total, negative, positive: total - negative, worst };
  });
}

/**
 * Finds the exact worst N-calendar-day window [startTs, endTs] from dailyEquityPoints.
 */
export function findWorstRollingWindow(dailyPoints, days) {
  const byTime = new Map(dailyPoints);
  let best = null;
  for (const [time, value] of dailyPoints) {
    const startTs = time - days * DAY;
    const startVal = byTime.get(startTs);
    if (startVal == null || startVal <= 0) continue;
    const changePct = (value / startVal - 1) * 100;
    if (!best || changePct < best.changePct) {
      best = { days, startTs, endTs: time, startEquity: startVal, endEquity: value, changePct };
    }
  }
  return best;
}

/**
 * Core Multi-Product Chronological Portfolio Simulator (shared by Web UI & Node audit tests).
 *
 * Valuation & Drawdown Policy:
 *   - Primary equity & max drawdown (`maxDdUsd`, `maxDdPct`): M5 bar-close Mark-to-Market
 *     (realized balance + remaining open positions net unrealized PnL after estimated fee & slippage).
 *   - Stress drawdown (`stressMaxDdUsd`, `stressMaxDdPct`): Intrabar worst-price stress estimate
 *     (each open position valued at worst intrabar price bounded by its hard SL).
 *   - Realized drawdown (`realizedMaxDdUsd`, `realizedMaxDdPct`): Closed-balance-only reference.
 *   - Daily equity curve & 7/30/90d rolling returns share the exact same UTC+8 end-of-day MTM series.
 */
/**
 * Counts broker overnight rollovers and chargeable swap-days strictly crossed
 * during (entryTime, exitTime].
 * Default broker server time is UTC+2 -> rollover occurs at 22:00 UTC (00:00 UTC+2).
 * For 5-day CFD markets (non-BTC), Wednesday 22:00 UTC carries 3x swap and Sat/Sun are 0x.
 */
/**
 * Returns individual broker overnight rollover events strictly crossed during (entryTime, exitTime].
 * Each event has { rolloverTs, utcDay, mult } where mult is 3 on tripleSwapUtcDay and 1 otherwise.
 */
export function getSwapRolloverEvents(entryTime, exitTime, opts = {}) {
  if (!(exitTime > entryTime)) return [];
  const rolloverMode = opts.rolloverMode === 'us_dst' ? 'us_dst' : 'fixed';
  const rolloverUtcHour = Number.isFinite(opts.rolloverUtcHour) ? opts.rolloverUtcHour : 22;
  const is24x7 = Boolean(opts.is24x7);
  const tripleSwapUtcDay = opts.tripleSwapUtcDay === undefined ? (is24x7 ? null : 3) : opts.tripleSwapUtcDay;
  const events = [];
  if (rolloverMode === 'us_dst') {
    let dayStart = Math.floor(entryTime / DAY) * DAY - DAY;
    while (true) {
      const rHour = 24 - getUsDstServerOffsetHours(dayStart + 12 * 3600); // winter 22, summer 21
      const r = dayStart + rHour * 3600;
      if (r > exitTime) break;
      if (r > entryTime) {
        const utcDay = new Date(r * 1000).getUTCDay();
        if (is24x7 || (utcDay !== 6 && utcDay !== 0)) {
          const mult = (tripleSwapUtcDay != null && utcDay === tripleSwapUtcDay) ? 3 : 1;
          events.push({ rolloverTs: r, utcDay, mult });
        }
      }
      dayStart += DAY;
    }
    return events;
  }
  const offset = rolloverUtcHour * 3600;
  let r = Math.floor((entryTime - offset) / DAY) * DAY + offset + DAY;
  while (r <= exitTime) {
    const utcDay = new Date(r * 1000).getUTCDay();
    if (is24x7 || (utcDay !== 6 && utcDay !== 0)) {
      const mult = (tripleSwapUtcDay != null && utcDay === tripleSwapUtcDay) ? 3 : 1;
      events.push({ rolloverTs: r, utcDay, mult });
    }
    r += DAY;
  }
  return events;
}

export function countSwapRollovers(entryTime, exitTime, opts = {}) {
  const events = getSwapRolloverEvents(entryTime, exitTime, opts);
  let swapDays = 0;
  for (let i = 0; i < events.length; i++) swapDays += events[i].mult;
  return { overnights: events.length, swapDays };
}

/**
 * Returns true if timestamp `t` lies inside the pre-rollover flatten/blackout window
 * [rollover - flattenBeforeMin, rollover) for the broker's daily rollover hour.
 * When `rolloverMode === 'us_dst'`, rollover follows NY-Close (22:00 UTC winter / 21:00 UTC summer).
 */
export function isInPreRolloverWindow(t, rolloverUtcHour = 22, flattenBeforeMin = 0, rolloverMode = 'fixed') {
  if (!(flattenBeforeMin > 0)) return false;
  const effHour = rolloverMode === 'us_dst' ? (24 - getUsDstServerOffsetHours(t)) : rolloverUtcHour;
  const offset = effHour * 3600;
  const nextRollover = Math.floor((t - offset) / DAY) * DAY + offset + DAY;
  return (nextRollover - t) <= flattenBeforeMin * 60;
}

function calcGrossUsd(entry, px, side, units, lots, quote) {
  const raw = (px - entry) * side * units * lots;
  return quote === 'JPY' ? (px > 0 ? raw / px : 0) : raw;
}

function calcSlipUsd(entry, px, slipRate, units, lots, quote) {
  if (quote === 'JPY') {
    // Entry leg (entry * slipRate/2 * units * lots) / entry + exit leg (px * slipRate/2 * units * lots) / px
    return slipRate * units * lots;
  }
  return ((entry + px) / 2) * slipRate * units * lots;
}

export function simulatePortfolio(enabledCombos, p, ctx) {
  const {
    rawBarsBySymbol,
    allCombos = enabledCombos,
    macroEvents = [],
    end,
    windowStart = end - p.days * DAY,
    signalCache = new Map(),
    soloTradeCache = new Map(),
    fmtDateKey = defaultFmtDateKey,
    snapshotTimes = null,
    customDailyPicksByUtcDay = null,
  } = ctx;

  const commissionPerLot = p.feePer01 * 10;
  const slipRate = p.slipBps / 10000;
  const minLot = p.accountType === 'cent' ? 0.0001 : 0.01;
  const volStep = p.accountType === 'cent' ? 0.0001 : 0.01;
  const volDecimals = p.accountType === 'cent' ? 4 : 2;

  const barIndexMap = new Map();
  const comboSignals = [];
  const barsList = [];

  for (const combo of enabledCombos) {
    const bars = rawBarsBySymbol.get(combo.symbol) || [];
    if (!barIndexMap.has(combo.symbol)) {
      barsList.push(bars);
      barIndexMap.set(combo.symbol, getBarIndexMap(bars));
    }
    comboSignals.push(combo.customSignals ?? getPrecomputedSignals(combo, bars, commissionPerLot, slipRate, signalCache));
  }

  const timeline = buildSortedTimeline(barsList, windowStart, end);

  let balance = p.capital;
  // Primary M5-close Mark-to-Market drawdown tracking
  let peakEquity = p.capital;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  // Intrabar worst-price stress drawdown tracking
  let stressPeakEquity = p.capital;
  let stressMaxDdUsd = 0;
  let stressMaxDdPct = 0;
  // Realized-balance-only drawdown reference
  let realizedPeak = p.capital;
  let realizedMaxDdUsd = 0;
  let realizedMaxDdPct = 0;

  let dayKey = -1;
  let dayStartEquity = p.capital;
  let dailyHalted = false;
  let activeTodaySyms = new Set(enabledCombos.map(c => c.symbol));
  const dailyPicksByDate = new Map();
  const dailyPicksByUtcDay = new Map();

  const openPositions = [];
  const closedTrades = [];
  const skippedSignals = [];
  let rawSignalsTotal = 0;
  let gapSlCount = 0;
  let gapExcessLossUsd = 0;
  let peakTotalOpenRiskPct = 0;
  let entryRiskPctSum = 0;
  let entryRiskPctCount = 0;
  let sameBarTieCount = 0;
  let totalSwapUsd = 0;
  let totalOvernightTrades = 0;
  let totalSwapDays = 0;
  const swapRatesBySymbol = p.swapRatesBySymbol || null;
  const rolloverMode = p.brokerRolloverMode === 'us_dst' ? 'us_dst' : 'fixed';
  const rolloverUtcHour = Number.isFinite(p.brokerRolloverUtcHour) ? p.brokerRolloverUtcHour : 22;
  const flattenBeforeRolloverMin = Number.isFinite(p.flattenBeforeRolloverMin) && p.flattenBeforeRolloverMin > 0
    ? p.flattenBeforeRolloverMin
    : 0;
  const noNewEntryBeforeRolloverMin = Number.isFinite(p.noNewEntryBeforeRolloverMin) && p.noNewEntryBeforeRolloverMin > 0
    ? Math.max(flattenBeforeRolloverMin, p.noNewEntryBeforeRolloverMin)
    : flattenBeforeRolloverMin;

  // Chart MTM equity points (captures realized closes, daily closes, and intratrade MTM dips)
  const equityPoints = [{ time: windowStart, value: Number(p.capital.toFixed(2)) }];
  // Shared UTC+8 end-of-day MTM close equity series for daily curve & 7/30/90d rolling returns
  const dailyCloseMap = new Map(); // twDayIdx -> closeEquity

  const perProduct = new Map();
  for (const combo of allCombos) {
    perProduct.set(combo.symbol, {
      combo,
      rawSignals: 0,
      trades: 0,
      wins: 0,
      netUsd: 0,
      swapUsd: 0,
      overnightTrades: 0,
      swapDays: 0,
      netR: 0,
      skips: 0,
      totalHoldMin: 0,
    });
  }

  function calcPositionSwap(pos, asOfSec, refPrice = pos.lastPrice) {
    const spec = swapRatesBySymbol ? swapRatesBySymbol[pos.symbol] : null;
    const is24x7 = spec?.is24x7 ?? (PRODUCTS[pos.symbol]?.group === 'btc');
    const tripleSwapUtcDay = spec?.tripleSwapUtcDay === undefined ? (is24x7 ? null : 3) : spec.tripleSwapUtcDay;
    const events = getSwapRolloverEvents(pos.entryTime, asOfSec, {
      rolloverMode,
      rolloverUtcHour,
      is24x7,
      tripleSwapUtcDay,
    });
    const overnights = events.length;
    let swapDays = 0;
    for (let i = 0; i < overnights; i++) swapDays += events[i].mult;
    if (!spec || swapDays === 0) return { overnights, swapDays, swapUsd: 0 };

    if (spec.mode === 'pct_current') {
      const annualPct = pos.side > 0 ? (spec.longAnnualPct || 0) : (spec.shortAnnualPct || 0);
      const daysPerYear = spec.daysPerYear || 360;
      const bars = rawBarsBySymbol.get(pos.symbol) || [];
      let swapUsd = 0;
      for (let i = 0; i < overnights; i++) {
        const ev = events[i];
        const idx = lowerBoundBar(bars, ev.rolloverTs) - 1;
        const pxAtRoll = (idx >= 0 && bars[idx][4] > 0)
          ? bars[idx][4]
          : (Number.isFinite(refPrice) && refPrice > 0 ? refPrice : pos.entry);
        swapUsd += pxAtRoll * pos.units * (annualPct / 100) / daysPerYear * pos.lots * ev.mult;
      }
      return { overnights, swapDays, swapUsd };
    }

    if (spec.mode === 'points_jpy') {
      const jpyPerLotDay = pos.side > 0 ? (spec.longJpyPerLotDay || 0) : (spec.shortJpyPerLotDay || 0);
      const bars = rawBarsBySymbol.get(pos.symbol) || [];
      let swapUsd = 0;
      for (let i = 0; i < overnights; i++) {
        const ev = events[i];
        const idx = lowerBoundBar(bars, ev.rolloverTs) - 1;
        const pxAtRoll = (idx >= 0 && bars[idx][4] > 0)
          ? bars[idx][4]
          : (Number.isFinite(refPrice) && refPrice > 0 ? refPrice : pos.entry);
        if (pxAtRoll > 0) {
          swapUsd += (jpyPerLotDay / pxAtRoll) * pos.lots * ev.mult;
        }
      }
      return { overnights, swapDays, swapUsd };
    }

    const ratePerLotDay = pos.side > 0 ? (spec.longUsdPerLotDay || 0) : (spec.shortUsdPerLotDay || 0);
    return { overnights, swapDays, swapUsd: ratePerLotDay * pos.lots * swapDays };
  }

  // Raw unrealized PnL at bar open (preserved for existing sizing & daily-halt rules)
  function calcRawUnrealizedAtOpen(t) {
    let upnl = 0;
    for (const pos of openPositions) {
      const bars = rawBarsBySymbol.get(pos.symbol);
      const idx = barIndexMap.get(pos.symbol)?.get(t);
      const px = idx != null ? bars[idx][1] : pos.lastPrice;
      upnl += calcGrossUsd(pos.entry, px, pos.side, pos.units, pos.lots, pos.quote);
    }
    return upnl;
  }

  // Net Mark-to-Market unrealized PnL for one position (deducts estimated fee, slippage & accrued swap)
  function posNetUnrealized(pos, px, asOfSec = null) {
    const gross = calcGrossUsd(pos.entry, px, pos.side, pos.units, pos.lots, pos.quote);
    const comm = commissionPerLot * pos.lots;
    const slip = calcSlipUsd(pos.entry, px, slipRate, pos.units, pos.lots, pos.quote);
    const swap = (swapRatesBySymbol && asOfSec != null) ? calcPositionSwap(pos, asOfSec, px).swapUsd : 0;
    return gross - comm - slip + swap;
  }

  function closePosition(pos, exitPrice, exitTime, exitIdx, reason, exitPhase) {
    const grossUsd = calcGrossUsd(pos.entry, exitPrice, pos.side, pos.units, pos.lots, pos.quote);
    const commUsd = commissionPerLot * pos.lots;
    const slipUsd = calcSlipUsd(pos.entry, exitPrice, slipRate, pos.units, pos.lots, pos.quote);
    const { overnights, swapDays, swapUsd } = calcPositionSwap(pos, exitTime, exitPrice);
    const netUsd = grossUsd - commUsd - slipUsd + swapUsd;
    const rMultiple = pos.plannedRiskUsd > 0 ? netUsd / pos.plannedRiskUsd : 0;

    balance += netUsd;
    totalSwapUsd += swapUsd;
    if (overnights > 0) totalOvernightTrades++;
    totalSwapDays += swapDays;
    if (reason === '停損 SL (跳空)') {
      gapSlCount++;
      gapExcessLossUsd += Math.max(0, -netUsd - (pos.estSlRiskUsd || 0));
    }
    realizedPeak = Math.max(realizedPeak, balance);
    const rDdUsd = realizedPeak - balance;
    const rDdPct = realizedPeak > 0 ? (rDdUsd / realizedPeak) * 100 : 0;
    if (rDdUsd > realizedMaxDdUsd) realizedMaxDdUsd = rDdUsd;
    if (rDdPct > realizedMaxDdPct) realizedMaxDdPct = rDdPct;

    const holdMin = Math.max(5, Math.round((exitTime - pos.entryTime) / 60));
    const trade = {
      id: closedTrades.length + 1,
      symbol: pos.symbol,
      pair: pos.pair,
      digits: pos.digits,
      side: pos.side,
      stratKey: pos.stratKey,
      stratName: pos.stratName,
      rr: pos.rr,
      lots: pos.lots,
      volDecimals,
      entry: pos.entry,
      sl: pos.sl,
      tp: pos.tp,
      exit: exitPrice,
      entryTime: pos.entryTime,
      exitTime,
      exitPhase,
      entryIdx: pos.entryIdx,
      exitIdx,
      holdMin,
      overnights,
      swapDays,
      grossUsd,
      commUsd,
      slipUsd,
      swapUsd,
      reason,
      plannedRiskUsd: pos.plannedRiskUsd,
      netUsd,
      rMultiple,
      balanceAfter: balance,
    };
    closedTrades.push(trade);

    const stat = perProduct.get(pos.symbol);
    if (stat) {
      stat.trades++;
      if (netUsd > 0) stat.wins++;
      stat.netUsd += netUsd;
      stat.swapUsd += swapUsd;
      if (overnights > 0) stat.overnightTrades++;
      stat.swapDays += swapDays;
      stat.netR += rMultiple;
      stat.totalHoldMin += holdMin;
    }
  }

  function checkBarOpenExit(pos, bar, barIdx) {
    const [t, open] = bar;
    let exitPrice = null;
    let reason = '';

    if (pos.side > 0 ? open <= pos.sl : open >= pos.sl) {
      exitPrice = open;
      reason = '停損 SL (跳空)';
    } else if (pos.tp != null && (pos.side > 0 ? open >= pos.tp : open <= pos.tp)) {
      exitPrice = pos.tp;
      reason = '止盈 TP';
    }
    if (exitPrice == null && pos.customExitSignals) {
      const ex = pos.customExitSignals.get(t);
      if (ex && ((pos.side > 0 && ex.closeLong) || (pos.side < 0 && ex.closeShort))) {
        exitPrice = open;
        reason = ex.reason || '動態通道出場';
      }
    }
    if (exitPrice == null && pos.maxHoldTime > 0 && t >= pos.maxHoldTime) {
      exitPrice = open;
      reason = `${Math.round((pos.maxHoldMin ?? p.maxHoldMin) / 60)}h 時間平倉`;
    } else if (exitPrice == null && flattenBeforeRolloverMin > 0 && isInPreRolloverWindow(t, rolloverUtcHour, flattenBeforeRolloverMin, rolloverMode)) {
      exitPrice = open;
      reason = '日切前平倉';
    }

    if (exitPrice != null) {
      closePosition(pos, exitPrice, t, barIdx, reason, 'open');
      return true;
    }
    return false;
  }

  function checkIntraBarExit(pos, bar, barIdx) {
    const [t, , high, low] = bar;
    let exitPrice = null;
    let reason = '';

    if (pos.side > 0 ? low <= pos.sl : high >= pos.sl) {
      exitPrice = pos.sl;
      reason = '停損 SL';
    } else if (pos.tp != null && (pos.side > 0 ? high >= pos.tp : low <= pos.tp)) {
      exitPrice = pos.tp;
      reason = '止盈 TP';
    }

    if (exitPrice != null) {
      closePosition(pos, exitPrice, t + STEP, barIdx, reason, 'intrabar');
      return true;
    }
    return false;
  }

  // Track intratrade trough so floating dips before profitable closes remain visible in equityPoints
  let curOpenTrough = null; // { time, value }
  let prevTwDay = null;
  let prevCloseEquity = p.capital;

  // Optional sorted snapshot timestamps for exact prefix-invariance verification
  const pendingSnaps = Array.isArray(snapshotTimes) ? [...snapshotTimes].sort((a, b) => a - b) : [];
  let nextSnapIdx = 0;
  const snapshots = new Map();
  const captureSnapshot = snapTime => {
    let snapUpnl = 0;
    const snapOpen = openPositions.map(pos => {
      const u = posNetUnrealized(pos, pos.lastPrice, snapTime);
      snapUpnl += u;
      return {
        symbol: pos.symbol,
        pair: pos.pair,
        side: pos.side,
        lots: pos.lots,
        entry: pos.entry,
        sl: pos.sl,
        tp: pos.tp,
        entryTime: pos.entryTime,
        lastPrice: pos.lastPrice,
        unrealizedUsd: u,
      };
    });
    snapshots.set(snapTime, {
      time: snapTime,
      balance,
      openUnrealizedUsd: snapUpnl,
      finalEquity: balance + snapUpnl,
      openCount: snapOpen.length,
      openPositions: snapOpen,
    });
  };

  for (const t of timeline) {
    // Capture any snapshots strictly before bar `t` opens (all bars with closeTime <= snapTime are already done)
    while (nextSnapIdx < pendingSnaps.length && t >= pendingSnaps[nextSnapIdx]) {
      captureSnapshot(pendingSnaps[nextSnapIdx]);
      nextSnapIdx++;
    }

    const currentDay = Math.floor(t / DAY);
    const curEqStart = balance + calcRawUnrealizedAtOpen(t);
    if (currentDay !== dayKey) {
      dayKey = currentDay;
      dayStartEquity = Math.max(balance, curEqStart);
      dailyHalted = false;
      if (customDailyPicksByUtcDay) {
        const customSyms = customDailyPicksByUtcDay.get(currentDay) || [];
        activeTodaySyms = new Set(customSyms);
        dailyPicksByDate.set(
          fmtDateKey(t),
          customSyms.length ? customSyms.map(s => s.replace('USD', '')).join(' · ') : '⏸ 空手觀望'
        );
        dailyPicksByUtcDay.set(currentDay, [...customSyms]);
      } else if (p.wfEnable) {
        const dayOpenUtc = currentDay * DAY;
        const { selected } = scoreWalkForwardPool(
          enabledCombos, dayOpenUtc, p, rawBarsBySymbol, signalCache, soloTradeCache
        );
        activeTodaySyms = new Set(selected.map(x => x.combo.symbol));
        const pickLabel = selected.length
          ? selected.map(x => `${x.combo.pair.replace('/USD', '')}(+${x.lcb.toFixed(2)}R)`).join(' · ')
          : '⏸ 空手觀望（無 LCB>0 標的）';
        dailyPicksByDate.set(fmtDateKey(t), pickLabel);
        dailyPicksByUtcDay.set(currentDay, selected.map(x => x.combo.symbol));
      } else {
        activeTodaySyms = new Set(enabledCombos.map(c => c.symbol));
        dailyPicksByDate.set(fmtDateKey(t), enabledCombos.map(c => c.pair.replace('/USD', '')).join(' + '));
        dailyPicksByUtcDay.set(currentDay, enabledCombos.map(c => c.symbol));
      }
    }

    let closedAnyThisBar = false;

    // 2. Check bar-OPEN exits (gap SL/TP or max-hold timeout at open t)
    for (let i = openPositions.length - 1; i >= 0; i--) {
      const pos = openPositions[i];
      const idx = barIndexMap.get(pos.symbol)?.get(t);
      if (idx == null) continue;
      const bar = rawBarsBySymbol.get(pos.symbol)[idx];
      if (checkBarOpenExit(pos, bar, idx)) {
        openPositions.splice(i, 1);
        closedAnyThisBar = true;
      }
    }

    // Check daily drawdown at bar open t before opening new positions
    const curEquity = balance + calcRawUnrealizedAtOpen(t);
    if (p.dailyLossPct > 0 && dayStartEquity > 0) {
      const ddToday = ((dayStartEquity - curEquity) / dayStartEquity) * 100;
      if (ddToday >= p.dailyLossPct) dailyHalted = true;
    }

    // 3. Evaluate new signals firing at bar open t (in fixed enabledCombos order)
    let barSignalsAvailable = 0;
    for (let ci = 0; ci < enabledCombos.length; ci++) {
      if (comboSignals[ci]?.has(t)) barSignalsAvailable++;
    }
    if (barSignalsAvailable >= 2) sameBarTieCount++;

    for (let ci = 0; ci < enabledCombos.length; ci++) {
      const combo = enabledCombos[ci];
      const sig = comboSignals[ci]?.get(t);
      if (!sig) continue;

      rawSignalsTotal++;
      const symStat = perProduct.get(combo.symbol);
      if (symStat) symStat.rawSignals++;

      const bars = rawBarsBySymbol.get(combo.symbol);
      const entryBar = bars[sig.entryIdx];
      const entryPrice = entryBar[1];
      const sl = sig.stop;
      const riskDist = (entryPrice - sl) * sig.side;

      const recordSkip = (category, detail) => {
        skippedSignals.push({
          time: t,
          symbol: combo.symbol,
          pair: combo.pair,
          side: sig.side,
          stratName: sig.stratName,
          rr: combo.rr,
          entry: entryPrice,
          sl,
          digits: combo.digits,
          category,
          detail,
        });
        if (symStat) symStat.skips++;
      };

      if (!(riskDist > entryPrice * 1e-10)) {
        recordSkip('無效停損距離', `riskDist=${riskDist}`);
        continue;
      }

      if (p.wfEnable && !activeTodaySyms.has(combo.symbol)) {
        recordSkip('科學選品未入選', `當日過去 ${p.wfLookback} 天信賴下界 LCB 未擠進前 ${p.wfTopK} 名或 ≤ 0`);
        continue;
      }

      if (dailyHalted) {
        recordSkip('單日虧損熔斷', `當日已達 -${p.dailyLossPct}% 停手線`);
        continue;
      }

      if (noNewEntryBeforeRolloverMin > 0 && isInPreRolloverWindow(t, rolloverUtcHour, noNewEntryBeforeRolloverMin, rolloverMode)) {
        const effHour = rolloverMode === 'us_dst' ? (24 - getUsDstServerOffsetHours(t)) : rolloverUtcHour;
        recordSkip('日切前禁開倉', `距離日切 ${String(effHour).padStart(2, '0')}:00 UTC 不足 ${noNewEntryBeforeRolloverMin} 分`);
        continue;
      }

      if (p.skipNews) {
        const news = getNewsPause(macroEvents, combo.pair, t);
        if (news) {
          recordSkip('重大新聞避險', news);
          continue;
        }
      }

      const symOpen = openPositions.filter(x => x.symbol === combo.symbol).length;
      if (symOpen >= p.maxPerSym) {
        recordSkip('同商品持倉中', `${combo.pair} 已有持倉`);
        continue;
      }

      if (openPositions.length >= p.maxOpenPos) {
        recordSkip('達最大同時持倉', `目前已有 ${openPositions.length}/${p.maxOpenPos} 筆持倉`);
        continue;
      }

      const prod = PRODUCTS[combo.symbol];
      const units = prod.units;
      const quote = prod.quote || 'USD';
      const lossPerLot = quote === 'JPY'
        ? Math.max(riskDist / sl, riskDist / entryPrice) * units
        : riskDist * units;
      const slRiskPerLot = lossPerLot + commissionPerLot + calcSlipUsd(entryPrice, sl, slipRate, units, 1, quote);

      let lots;
      let plannedRiskUsd;
      let estSlRiskUsd;

      if (p.maxTotalOpenRiskPct > 0) {
        let openNetUpnl = 0;
        for (const pos of openPositions) {
          const b = rawBarsBySymbol.get(pos.symbol);
          const idx = barIndexMap.get(pos.symbol)?.get(t);
          const px = idx != null ? b[idx][1] : pos.lastPrice;
          openNetUpnl += posNetUnrealized(pos, px, t);
        }
        const eqNow = Math.max(0, balance + openNetUpnl);
        const existingRiskUsd = openPositions.reduce((s, pos) => s + pos.estSlRiskUsd, 0);
        const maxAccountRiskUsd = eqNow * (p.maxTotalOpenRiskPct / 100);
        const remainingBudgetUsd = maxAccountRiskUsd - existingRiskUsd;
        const perTradeTargetUsd = p.sizingMode === 'usd' ? p.fixedRiskUsd : eqNow * (p.riskPct / 100);

        if (!(perTradeTargetUsd > 0 && slRiskPerLot > 0)) {
          recordSkip('無效倉位參數', `riskMoney=${perTradeTargetUsd.toFixed(2)}`);
          continue;
        }
        if (remainingBudgetUsd <= 0) {
          recordSkip(
            '總風險額度不足',
            `剩餘額度 $${remainingBudgetUsd.toFixed(2)} ≤ 0（已佔用 $${existingRiskUsd.toFixed(2)} / 上限 $${maxAccountRiskUsd.toFixed(2)}）`
          );
          continue;
        }

        const effectiveRiskUsd = Math.min(perTradeTargetUsd, remainingBudgetUsd);
        const minLotRisk = minLot * slRiskPerLot;
        let rawLots = effectiveRiskUsd / slRiskPerLot;
        if (rawLots < minLot) {
          const exceedsSingleTol = minLotRisk > perTradeTargetUsd * p.minLotTol + 1e-9;
          const exceedsRemaining = minLotRisk > remainingBudgetUsd + 1e-9;
          if (exceedsSingleTol) {
            if (p.skipMinLot) {
              recordSkip(
                '最小手數風險超標',
                `${minLot} 手含費風險 $${minLotRisk.toFixed(2)} > 單筆上限 $${(perTradeTargetUsd * p.minLotTol).toFixed(2)}`
              );
              continue;
            }
          }
          if (exceedsRemaining) {
            recordSkip(
              '總風險額度不足',
              `${minLot} 手含費風險 $${minLotRisk.toFixed(2)} > 剩餘總額度 $${remainingBudgetUsd.toFixed(2)}`
            );
            continue;
          }
          rawLots = minLot;
        }

        const stepped = Math.floor(rawLots / volStep + 1e-9) * volStep;
        lots = Number(Math.max(minLot, Math.min(p.maxLot, stepped)).toFixed(volDecimals));
        while (lots >= minLot && lots * slRiskPerLot > remainingBudgetUsd + 1e-6) {
          lots = Number((lots - volStep).toFixed(volDecimals));
        }
        if (lots < minLot) {
          recordSkip(
            '總風險額度不足',
            `縮倉後低於最小手數 ${minLot}（剩餘總額度 $${remainingBudgetUsd.toFixed(2)}）`
          );
          continue;
        }
        plannedRiskUsd = lots * lossPerLot;
        estSlRiskUsd = lots * slRiskPerLot;
        if (eqNow > 0) {
          entryRiskPctSum += (estSlRiskUsd / eqNow) * 100;
          entryRiskPctCount++;
          peakTotalOpenRiskPct = Math.max(peakTotalOpenRiskPct, ((existingRiskUsd + estSlRiskUsd) / eqNow) * 100);
        }
      } else {
        const liveEquity = Math.max(0, balance + calcRawUnrealizedAtOpen(t));
        const riskMoney = p.sizingMode === 'usd' ? p.fixedRiskUsd : liveEquity * (p.riskPct / 100);
        if (!(riskMoney > 0 && lossPerLot > 0)) {
          recordSkip('無效倉位參數', `riskMoney=${riskMoney.toFixed(2)}`);
          continue;
        }

        let rawLots = riskMoney / lossPerLot;
        if (rawLots < minLot) {
          const minLotRisk = minLot * lossPerLot;
          const limitUsd = riskMoney * p.minLotTol;
          if (p.skipMinLot && minLotRisk > limitUsd) {
            recordSkip(
              '最小手數風險超標',
              `${minLot} 手風險 $${minLotRisk.toFixed(2)} > 上限 $${limitUsd.toFixed(2)}`
            );
            continue;
          }
          rawLots = minLot;
        }
        const stepped = Math.floor(rawLots / volStep) * volStep;
        lots = Number(Math.max(minLot, Math.min(p.maxLot, stepped)).toFixed(volDecimals));
        plannedRiskUsd = lots * lossPerLot;
        estSlRiskUsd = lots * slRiskPerLot;
        if (liveEquity > 0) {
          const existingRiskUsd = openPositions.reduce((s, pos) => s + (pos.estSlRiskUsd || 0), 0);
          entryRiskPctSum += (estSlRiskUsd / liveEquity) * 100;
          entryRiskPctCount++;
          peakTotalOpenRiskPct = Math.max(peakTotalOpenRiskPct, ((existingRiskUsd + estSlRiskUsd) / liveEquity) * 100);
        }
      }

      const tp = combo.rr > 0 ? entryPrice + sig.side * riskDist * combo.rr : null;
      const comboMaxHoldMin = combo.maxHoldMin ?? p.maxHoldMin;

      openPositions.push({
        symbol: combo.symbol,
        pair: combo.pair,
        digits: combo.digits,
        units,
        quote,
        side: sig.side,
        stratKey: sig.id,
        stratName: sig.stratName,
        rr: combo.rr,
        lots,
        entry: entryPrice,
        sl,
        tp,
        entryTime: t,
        entryIdx: sig.entryIdx,
        maxHoldMin: comboMaxHoldMin,
        maxHoldTime: comboMaxHoldMin > 0 ? t + comboMaxHoldMin * 60 : 0,
        plannedRiskUsd,
        estSlRiskUsd,
        customExitSignals: combo.customExitSignals || null,
        lastPrice: entryPrice, // Strictly starts at actual entry price (no look-ahead to bar close)
      });
    }

    // 4. Intrabar worst-price stress drawdown (evaluated across active open positions during [t, t + STEP))
    if (openPositions.length > 0) {
      let worstUpnl = 0;
      for (const pos of openPositions) {
        const idx = barIndexMap.get(pos.symbol)?.get(t);
        let worstPx = pos.lastPrice;
        if (idx != null) {
          const [, , h, l] = rawBarsBySymbol.get(pos.symbol)[idx];
          worstPx = pos.side > 0 ? Math.max(pos.sl, l) : Math.min(pos.sl, h);
        }
        worstUpnl += posNetUnrealized(pos, worstPx, t + STEP);
      }
      const stressEq = balance + worstUpnl;
      const sDdUsd = Math.max(0, stressPeakEquity - stressEq);
      const sDdPct = stressPeakEquity > 0 ? (sDdUsd / stressPeakEquity) * 100 : 0;
      if (sDdUsd > stressMaxDdUsd) stressMaxDdUsd = sDdUsd;
      if (sDdPct > stressMaxDdPct) stressMaxDdPct = sDdPct;
    }

    // 5. Check intra-bar SL / TP exits during [t, t + STEP)
    for (let i = openPositions.length - 1; i >= 0; i--) {
      const pos = openPositions[i];
      const idx = barIndexMap.get(pos.symbol)?.get(t);
      if (idx == null) continue;
      const bar = rawBarsBySymbol.get(pos.symbol)[idx];
      if (checkIntraBarExit(pos, bar, idx)) {
        openPositions.splice(i, 1);
        closedAnyThisBar = true;
      }
    }

    // 6. M5 bar-close Mark-to-Market equity (after all exits on bar t)
    const closeTime = t + STEP;
    let closeUpnl = 0;
    for (const pos of openPositions) {
      const idx = barIndexMap.get(pos.symbol)?.get(t);
      if (idx != null) {
        pos.lastPrice = rawBarsBySymbol.get(pos.symbol)[idx][4];
      }
      closeUpnl += posNetUnrealized(pos, pos.lastPrice, closeTime);
    }
    const closeEquity = balance + closeUpnl;

    if (closeEquity > peakEquity) peakEquity = closeEquity;
    if (closeEquity > stressPeakEquity) stressPeakEquity = closeEquity;
    const ddUsd = Math.max(0, peakEquity - closeEquity);
    const ddPct = peakEquity > 0 ? (ddUsd / peakEquity) * 100 : 0;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    // Also evaluate stress DD at closeEquity (covers case where openPositions just closed into realized loss)
    const sCloseDdUsd = Math.max(0, stressPeakEquity - closeEquity);
    const sCloseDdPct = stressPeakEquity > 0 ? (sCloseDdUsd / stressPeakEquity) * 100 : 0;
    if (sCloseDdUsd > stressMaxDdUsd) stressMaxDdUsd = sCloseDdUsd;
    if (sCloseDdPct > stressMaxDdPct) stressMaxDdPct = sCloseDdPct;

    // Preserve intratrade MTM trough in equityPoints
    if (openPositions.length > 0) {
      if (!curOpenTrough || closeEquity < curOpenTrough.value) {
        curOpenTrough = { time: closeTime, value: closeEquity };
      }
    }

    // UTC+8 end-of-day close equity tracking (shared by daily curve & 7/30/90d rolling returns)
    const twDay = Math.floor((closeTime - 1 + TZ_OFFSET_SEC) / DAY);
    if (prevTwDay != null && twDay > prevTwDay) {
      const prevDayEndTs = (prevTwDay + 1) * DAY - TZ_OFFSET_SEC;
      if (prevDayEndTs >= windowStart && prevDayEndTs <= end) {
        equityPoints.push({ time: prevDayEndTs, value: Number(prevCloseEquity.toFixed(2)) });
      }
      for (let d = prevTwDay + 1; d < twDay; d++) {
        dailyCloseMap.set(d, prevCloseEquity);
      }
    }
    dailyCloseMap.set(twDay, closeEquity);
    prevTwDay = twDay;
    prevCloseEquity = closeEquity;

    if (closedAnyThisBar) {
      if (curOpenTrough && curOpenTrough.time < closeTime) {
        equityPoints.push({ time: curOpenTrough.time, value: Number(curOpenTrough.value.toFixed(2)) });
      }
      equityPoints.push({ time: closeTime, value: Number(closeEquity.toFixed(2)) });
      curOpenTrough = openPositions.length > 0 ? { time: closeTime, value: closeEquity } : null;
    }
  }

  // Flush any remaining requested snapshots at or after timeline end
  while (nextSnapIdx < pendingSnaps.length) {
    captureSnapshot(pendingSnaps[nextSnapIdx]);
    nextSnapIdx++;
  }

  // Final MTM valuation for any remaining open positions
  let openUnrealizedUsd = 0;
  let openSwapUsd = 0;
  for (const pos of openPositions) {
    openUnrealizedUsd += posNetUnrealized(pos, pos.lastPrice, end);
    if (swapRatesBySymbol) openSwapUsd += calcPositionSwap(pos, end).swapUsd;
  }
  const finalEquity = balance + openUnrealizedUsd;

  if (curOpenTrough && curOpenTrough.time < end) {
    equityPoints.push({ time: curOpenTrough.time, value: Number(curOpenTrough.value.toFixed(2)) });
  }
  equityPoints.push({ time: end, value: Number(finalEquity.toFixed(2)) });

  // Build ordered UTC+8 daily end-of-day MTM series [dayEndTs, equity]
  // Strictly includes ONLY complete UTC+8 day-end boundaries inside [windowStart, end]!
  const dailyEquityPoints = [];
  const firstDay = Math.ceil((windowStart + TZ_OFFSET_SEC) / DAY) - 1;
  const lastDay = Math.floor((end + TZ_OFFSET_SEC) / DAY) - 1;
  if (firstDay <= lastDay) {
    let carry = p.capital;
    for (let d = firstDay; d <= lastDay; d++) {
      if (dailyCloseMap.has(d)) carry = dailyCloseMap.get(d);
      const dayEndTs = (d + 1) * DAY - TZ_OFFSET_SEC;
      if (dayEndTs >= windowStart && dayEndTs <= end) {
        dailyEquityPoints.push([dayEndTs, carry]);
      }
    }
  }
  const rollingWindows = computeRollingWindows(dailyEquityPoints, [7, 30, 90]);

  // Deduplicate & sort chart equityPoints (strictly increasing timestamps for LightweightCharts)
  equityPoints.sort((a, b) => a.time - b.time);
  const dedupEquity = [];
  for (const pt of equityPoints) {
    if (dedupEquity.length && dedupEquity.at(-1).time === pt.time) {
      dedupEquity[dedupEquity.length - 1].value = pt.value;
    } else if (!dedupEquity.length || pt.time > dedupEquity.at(-1).time) {
      dedupEquity.push({ ...pt });
    }
  }

  const wins = closedTrades.filter(x => x.netUsd > 0);
  const losses = closedTrades.filter(x => x.netUsd <= 0);
  const grossWin = wins.reduce((s, x) => s + x.netUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, x) => s + x.netUsd, 0));
  const realizedNetUsd = balance - p.capital;
  const netUsd = finalEquity - p.capital; // Total return based on MTM finalEquity
  const netR = closedTrades.reduce((s, x) => s + x.rMultiple, 0);
  const avgHoldMin = closedTrades.length
    ? Math.round(closedTrades.reduce((s, x) => s + x.holdMin, 0) / closedTrades.length)
    : 0;

  return {
    params: p,
    symbols: enabledCombos.map(c => c.symbol),
    pairs: enabledCombos.map(c => c.pair),
    windowStart,
    end,
    tzLabel: TZ_LABEL,
    finalBalance: balance,
    openUnrealizedUsd,
    finalEquity,
    openCount: openPositions.length,
    openPositions: openPositions.map(pos => ({
      symbol: pos.symbol,
      pair: pos.pair,
      side: pos.side,
      lots: pos.lots,
      entry: pos.entry,
      sl: pos.sl,
      tp: pos.tp,
      entryTime: pos.entryTime,
      lastPrice: pos.lastPrice,
      unrealizedUsd: posNetUnrealized(pos, pos.lastPrice, end),
      accruedSwapUsd: swapRatesBySymbol ? calcPositionSwap(pos, end).swapUsd : 0,
    })),
    realizedNetUsd,
    netUsd,
    returnPct: (netUsd / p.capital) * 100,
    netR,
    trades: closedTrades,
    winsCount: wins.length,
    lossesCount: losses.length,
    winRate: closedTrades.length ? (wins.length / closedTrades.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0),
    // Primary drawdown: M5 close MTM
    maxDdUsd,
    maxDdPct,
    // Secondary stress drawdown: intrabar worst-price bounded by SL
    stressMaxDdUsd,
    stressMaxDdPct,
    // Reference drawdown: realized balance only
    realizedMaxDdUsd,
    realizedMaxDdPct,
    avgHoldMin,
    rawSignalsTotal,
    signalReconciled: rawSignalsTotal === closedTrades.length + openPositions.length + skippedSignals.length,
    gapSlCount,
    gapExcessLossUsd,
    peakTotalOpenRiskPct,
    avgEntryRiskPct: entryRiskPctCount ? entryRiskPctSum / entryRiskPctCount : 0,
    sameBarTieCount,
    totalSwapUsd,
    openSwapUsd,
    totalOvernightTrades,
    totalSwapDays,
    skips: skippedSignals,
    perProduct,
    dailyPicksByDate,
    dailyPicksByUtcDay,
    dailyEquityPoints,
    rollingWindows,
    equityPoints: dedupEquity,
    snapshots,
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Matched-Cardinality Random Selection Benchmark:
 * For each UTC day d, samples the EXACT same number of products k_d that Walk-Forward
 * selected on day d (and stays in cash when k_d === 0), using reproducible seeds.
 */
export function runMatchedRandomControl(enabledCombos, p, ctx, resOn, seedCount = 20) {
  const allSyms = enabledCombos.map(c => c.symbol);
  const runs = [];

  for (let s = 1; s <= seedCount; s++) {
    const rng = mulberry32(20261206 + s * 7919);
    const customMap = new Map();
    for (const [utcDay, pickedSyms] of resOn.dailyPicksByUtcDay) {
      const k = pickedSyms.length;
      if (k <= 0) {
        customMap.set(utcDay, []);
        continue;
      }
      if (k >= allSyms.length) {
        customMap.set(utcDay, [...allSyms]);
        continue;
      }
      // Fisher-Yates partial shuffle for uniform sampling without replacement
      const pool = [...allSyms];
      for (let i = 0; i < k; i++) {
        const j = i + Math.floor(rng() * (pool.length - i));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      customMap.set(utcDay, pool.slice(0, k));
    }

    const r = simulatePortfolio(enabledCombos, { ...p, wfEnable: true }, {
      ...ctx,
      customDailyPicksByUtcDay: customMap,
    });
    runs.push({
      seed: s,
      finalEquity: r.finalEquity,
      returnPct: r.returnPct,
      maxDdPct: r.maxDdPct,
      stressMaxDdPct: r.stressMaxDdPct,
      tradesCount: r.trades.length,
      profitFactor: r.profitFactor,
      netR: r.netR,
      worst7d: r.rollingWindows[0]?.worst ?? null,
    });
  }

  const sortNum = arr => [...arr].sort((a, b) => a - b);
  const rets = sortNum(runs.map(r => r.returnPct));
  const eqs = sortNum(runs.map(r => r.finalEquity));
  const dds = sortNum(runs.map(r => r.maxDdPct));
  const sdds = sortNum(runs.map(r => r.stressMaxDdPct));
  const trs = sortNum(runs.map(r => r.tradesCount));
  const pfs = sortNum(runs.map(r => (Number.isFinite(r.profitFactor) ? r.profitFactor : 99)));
  const nrs = sortNum(runs.map(r => r.netR));

  const beatRetCount = runs.filter(r => resOn.returnPct > r.returnPct).length;
  const beatDdCount = runs.filter(r => resOn.maxDdPct < r.maxDdPct).length;

  return {
    seedCount,
    runs,
    beatRetCount,
    beatDdCount,
    medianEquity: quantile(eqs, 0.5),
    medianRet: quantile(rets, 0.5),
    minRet: rets[0],
    maxRet: rets.at(-1),
    medianDd: quantile(dds, 0.5),
    minDd: dds[0],
    maxDd: dds.at(-1),
    medianStressDd: quantile(sdds, 0.5),
    medianTrades: Math.round(quantile(trs, 0.5)),
    minTrades: trs[0],
    maxTrades: trs.at(-1),
    medianPf: quantile(pfs, 0.5),
    medianNetR: quantile(nrs, 0.5),
  };
}

/**
 * Single-Strategy Cost & Two-Half Stability Diagnostic:
 * Independently evaluates every eligible (product x single strategy) over [windowStart, end),
 * decomposing each trade into Gross R (before cost), Cost R (fee + slip), and Net R (after cost),
 * plus First-Half vs Second-Half net average R to separate "negative raw signal" from "eaten by costs".
 */
export function diagnoseSingleStrategies(combos, rawBarsBySymbol, p, ctx) {
  const { end, windowStart = end - p.days * DAY, rrList = null } = ctx;
  const mid = windowStart + Math.floor((end - windowStart) / 2);
  const commissionPerLot = p.feePer01 * 10;
  const slipRate = p.slipBps / 10000;
  const maxHoldSec = p.maxHoldMin > 0 ? p.maxHoldMin * 60 : Infinity;

  const rows = [];
  const signalCache = new Map();

  for (const combo of combos) {
    const bars = rawBarsBySymbol.get(combo.symbol) || [];
    if (!bars.length) continue;
    const prod = PRODUCTS[combo.symbol];
    const group = prod?.group;
    const fee = prod?.units ? commissionPerLot / prod.units : 0;

    const eligibleIds = Object.entries(STRATEGIES)
      .filter(([id, s]) => id !== 'bookImbalance' && s.groups.includes(group))
      .map(([id]) => id);

    const rrs = Array.isArray(rrList) && rrList.length ? rrList : [combo.rr];

    for (const stratId of eligibleIds) {
      const singleCombo = { ...combo, strategies: [stratId] };
      const sigMap = getPrecomputedSignals(singleCombo, bars, commissionPerLot, slipRate, signalCache);
      const entries = [...sigMap.values()].sort((a, b) => a.entryTime - b.entryTime);

      for (const rr of rrs) {
        let freeUntil = -Infinity;
        let n = 0, wins = 0;
        let grossSum = 0, costSum = 0, netSum = 0;
        let h1N = 0, h1Net = 0;
        let h2N = 0, h2Net = 0;

        for (const sig of entries) {
          if (sig.entryTime < freeUntil) continue;
          const entryBar = bars[sig.entryIdx];
          const price = entryBar[1];
          const stop = sig.stop;
          const risk = (price - stop) * sig.side;
          if (!(risk > price * 1e-10)) continue;
          const target = price + sig.side * risk * rr;
          const maxHoldTime = sig.entryTime + maxHoldSec;

          for (let k = sig.entryIdx; k < bars.length; k++) {
            const [t, o, h, l] = bars[k];
            let ex = null;
            let exitPhase = null;
            if (k > sig.entryIdx && (sig.side > 0 ? o <= stop : o >= stop)) { ex = o; exitPhase = 'open'; }
            else if (k > sig.entryIdx && (sig.side > 0 ? o >= target : o <= target)) { ex = target; exitPhase = 'open'; }
            else if (t >= maxHoldTime) { ex = o; exitPhase = 'open'; }
            else if (sig.side > 0 ? l <= stop : h >= stop) { ex = stop; exitPhase = 'intrabar'; }
            else if (sig.side > 0 ? h >= target : l <= target) { ex = target; exitPhase = 'intrabar'; }

            if (ex != null) {
              const exitTime = exitPhase === 'open' ? t : t + STEP;
              freeUntil = exitTime;
              if (sig.entryTime >= windowStart && sig.entryTime < end && isTradeKnownBeforeOpen({ exitTime, exitPhase }, end)) {
                const grossR = ((ex - price) * sig.side) / risk;
                const costR = (fee + ((price + ex) / 2) * slipRate) / risk;
                const netR = grossR - costR;
                n++;
                if (netR > 0) wins++;
                grossSum += grossR;
                costSum += costR;
                netSum += netR;
                if (sig.entryTime < mid) { h1N++; h1Net += netR; }
                else { h2N++; h2Net += netR; }
              }
              break;
            }
          }
        }

        const grossMeanR = n ? grossSum / n : 0;
        const costMeanR = n ? costSum / n : 0;
        const netMeanR = n ? netSum / n : 0;
        const h1MeanR = h1N ? h1Net / h1N : 0;
        const h2MeanR = h2N ? h2Net / h2N : 0;

        let diagnosis = '無訊號';
        if (n > 0) {
          if (netMeanR > 0 && h1N > 0 && h2N > 0 && h1MeanR > 0 && h2MeanR > 0) diagnosis = '✅ 前後半段平均淨 R 皆正';
          else if (netMeanR > 0) diagnosis = '⚠️ 僅單段平均淨 R 為正';
          else if (grossMeanR > 0) diagnosis = '💸 被成本吃掉';
          else diagnosis = '❌ 訊號本身虧損';
        }

        rows.push({
          symbol: combo.symbol,
          pair: combo.pair,
          stratId,
          stratName: STRATEGIES[stratId]?.name || stratId,
          rr,
          n,
          wins,
          winRate: n ? (wins / n) * 100 : 0,
          grossMeanR,
          costMeanR,
          netMeanR,
          totalNetR: netSum,
          h1N,
          h1MeanR,
          h2N,
          h2MeanR,
          diagnosis,
        });
      }
    }
  }

  rows.sort((a, b) => b.netMeanR - a.netMeanR || b.grossMeanR - a.grossMeanR);
  return { windowStart, mid, end, rows };
}
