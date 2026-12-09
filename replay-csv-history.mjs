import { DAY, STEP, normalizeRows, getUsDstServerOffsetHours } from './replay-audit-engine.mjs?v=20261206eng6';

export const CSV_PERIODS = Object.freeze({ M5: STEP, M15: 900, H1: 3600, H4: 14400 });
const periods = Object.entries(CSV_PERIODS);

function parseTimestamp(value) {
  if (/^\d{10,13}$/.test(value)) {
    const n = Number(value);
    return { ts: Math.floor(n > 1e12 ? n / 1000 : n), absolute: true };
  }
  const dateTime = value.trim().replace(/^(\d{4})[./](\d{2})[./](\d{2})/, '$1-$2-$3').replace(' ', 'T');
  const absolute = /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(dateTime);
  return { ts: Date.parse(absolute ? dateTime : dateTime + 'Z') / 1000, absolute };
}

function inferOffset(rows, archive) {
  const reference = new Map(archive.map(row => [row[0], row[4]]));
  let bestScore = Infinity;
  let bestOffset = 0;
  const stride = Math.max(1, Math.floor(rows.length / 400));
  for (const offset of [0, 2, 3, 1, -2, -3, -4, -5, 8]) {
    let matched = 0;
    let error = 0;
    for (let i = 0; i < rows.length; i += stride) {
      const { ts, absolute, close } = rows[i];
      if (absolute) continue;
      const known = reference.get(ts - offset * 3600);
      if (known) {
        matched++;
        error += Math.abs(close - known) / known;
      }
    }
    if (matched >= 10 && error / matched < bestScore) {
      bestScore = error / matched;
      bestOffset = offset;
    }
  }
  return bestOffset;
}

export function parseReplayCsv(text, { period = 'auto', offset = 'default', archive = [], strictGrid = false } = {}) {
  const isAuto = period === 'auto';
  const expectedSeconds = isAuto ? null : CSV_PERIODS[period];
  if (!isAuto && !expectedSeconds) throw new Error('請選擇 K 線週期');
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const separator = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const split = line => line.split(separator).map(value => value.trim().replace(/^"|"$/g, ''));
  const headers = split(lines[0]).map(value => value.replace(/[<>]/g, '').toLowerCase());
  const column = (...names) => headers.findIndex(name => names.includes(name));
  const date = column('date', '日期');
  const time = column('time', '時間');
  const stamp = column('datetime', 'date time', 'date/time', 'date_time', 'timestamp', '日期時間');
  const open = column('open', '開', '開盤', '開盤價');
  const high = column('high', '高', '最高', '最高價');
  const low = column('low', '低', '最低', '最低價');
  const close = column('close', '收', '收盤', '收盤價');
  const vol = column('vol', 'volume', '成交量');
  const ticks = column('tickvol', 'tick_volume', 'tick');
  const hasHeader = [open, high, low, close].every(index => index >= 0);
  const parsed = [];
  for (const line of lines.slice(hasHeader ? 1 : 0)) {
    const values = split(line);
    const value = date >= 0 && time >= 0
      ? `${values[date]} ${values[time] || '00:00:00'}`
      : values[stamp >= 0 ? stamp : date >= 0 ? date : time >= 0 ? time : 0] || '';
    const { ts, absolute } = parseTimestamp(value);
    if (strictGrid && Number.isInteger(ts) && ts % STEP !== 0) throw new Error('含有未對齊 M5 的時間，請匯出 M5 K 線。');
    const o = Number(values[hasHeader ? open : 1]);
    const h = Number(values[hasHeader ? high : 2]);
    const l = Number(values[hasHeader ? low : 3]);
    const c = Number(values[hasHeader ? close : 4]);
    if (Number.isInteger(ts) && ts % STEP === 0 && o > 0 && c > 0 && l > 0 &&
        h >= Math.max(o, c) && l <= Math.min(o, c) && Number.isFinite(h)) {
      parsed.push({ ts, absolute, open: o, high: h, low: l, close: c, volume: Number(values[vol]) || Number(values[ticks]) || (!hasHeader && Number(values[5])) || 0 });
    }
  }
  if (!parsed.length) throw new Error('找不到有效的 K 線。請檢查日期、時間與 OHLC 欄位。');

  // Detect predominant candle interval before offset conversion (invariant to constant shift)
  const sortedTs = [...new Set(parsed.map(r => r.ts))].sort((a, b) => a - b);
  const counts = new Map();
  for (let i = 1; i < sortedTs.length; i++) {
    const delta = sortedTs[i] - sortedTs[i - 1];
    if (delta > 0 && delta <= CSV_PERIODS.H4) counts.set(delta, (counts.get(delta) || 0) + 1);
  }
  const [cadence, votes] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] || [];
  const detectedPeriod = periods.find(([, n]) => n === cadence)?.[0] || null;

  let resolvedPeriod = period;
  if (isAuto) {
    if (!detectedPeriod || votes < 2) {
      throw new Error(`無法自動辨識週期（主要間距 ${cadence ? `${cadence / 60} 分` : '不明'}），僅支援 M5 / M15 / H1 / H4。`);
    }
    resolvedPeriod = detectedPeriod;
  } else if (votes >= 2 && cadence !== expectedSeconds) {
    const detected = detectedPeriod || `${cadence / 60} 分 K`;
    throw new Error(`所選為 ${period}，CSV 主要間距為 ${detected}。請改選正確週期或切換為「自動偵測」。`);
  }

  const effectiveOffset = offset === 'default'
    ? (resolvedPeriod === 'M5' && archive.length ? 'auto' : 2)
    : offset;
  const offsetHours = effectiveOffset === 'auto' ? inferOffset(parsed, archive) : effectiveOffset;
  const rows = normalizeRows(parsed.map(({ ts, absolute, open, high, low, close, volume }) => {
    const hours = offsetHours === 'us_dst' ? getUsDstServerOffsetHours(ts - 2 * 3600) : offsetHours;
    return [ts - (absolute ? 0 : hours * 3600), open, high, low, close, volume];
  }));
  if (!rows.length) throw new Error('找不到有效的 K 線。請檢查日期、時間與 OHLC 欄位。');

  return { rows, offsetHours, period: resolvedPeriod };
}

function aggregate(rows, source, target, phase) {
  const buckets = new Map();
  for (const [t, o, h, l, c, v = 0] of rows) {
    if (!Number.isFinite(t) || !(o > 0) || h < l) continue;
    const key = Math.floor((t - phase) / target) * target + phase;
    if (t + source > key + target) continue;
    const bar = buckets.get(key);
    if (!bar) buckets.set(key, { t: key, openAt: t, o, h, l, c, v, coverage: source });
    else {
      bar.h = Math.max(bar.h, h);
      bar.l = Math.min(bar.l, l);
      bar.c = c;
      bar.v += v;
      bar.coverage += source;
    }
  }
  return buckets;
}

export function replayStrategyBars(m5Rows = [], target, imports) {
  const sources = [...(imports || [])].filter(([seconds, rows]) => seconds > STEP && seconds <= target && rows.length);
  if (!sources.length) {
    if (m5Rows.length < 200) return [];
    return [...aggregate(m5Rows, STEP, target, 0).values()].sort((a, b) => a.t - b.t);
  }

  // Native candles keep their broker session boundaries after UTC conversion.
  const native = imports.get(target) || [];
  const phase = (native.at(-1)?.[0] || 0) % target;
  const merged = new Map(native.map(([t, o, h, l, c, v]) => [t, { t, openAt: t, o, h, l, c, v, coverage: target }]));
  const nativeStarts = [...merged.keys()];
  const candidates = [[STEP, m5Rows], ...sources].sort((a, b) => b[0] - a[0]);
  for (const [seconds, rows] of candidates) {
    if (seconds === target) continue;
    let i = 0;
    for (const [time, bar] of aggregate(rows, seconds, target, phase)) {
      while (i < nativeStarts.length && nativeStarts[i] + target <= time) i++;
      const nativeStart = nativeStarts[i];
      if (nativeStart !== time && nativeStart < time + target) continue;
      // A complete finer aggregate wins, but a partial aggregate never replaces a full candle.
      if (bar.coverage >= (merged.get(time)?.coverage || 0)) merged.set(time, bar);
    }
  }

  const bars = [];
  for (const bar of [...merged.values()].sort((a, b) => a.t - b.t)) {
    if (bars.length && bars.at(-1).t + target > bar.t) continue;
    bars.push(bar);
  }
  return bars;
}

export function latestCompletedPrices(m5Rows, imports, time) {
  let latest;
  let knownAt = -Infinity;
  for (const [seconds, rows] of [[STEP, m5Rows || []], ...imports]) {
    let left = 0;
    let right = rows.length;
    while (left < right) {
      const mid = (left + right) >> 1;
      if (rows[mid][0] + seconds <= time) left = mid + 1;
      else right = mid;
    }
    const row = rows[left - 1];
    if (row && row[0] + seconds > knownAt) {
      knownAt = row[0] + seconds;
      latest = { close: row[4], high: row[2], low: row[3], knownAt };
    }
  }
  return latest;
}

export function replayHistoryLabel(m5Rows, imports) {
  return periods.flatMap(([label, seconds]) => {
    const rows = seconds === STEP ? m5Rows : imports?.get(seconds);
    if (!rows?.length) return [];
    const days = Math.max(1, Math.ceil((rows.at(-1)[0] + seconds - rows[0][0]) / DAY));
    return [`${label} ${days}天`];
  }).join(' · ');
}
