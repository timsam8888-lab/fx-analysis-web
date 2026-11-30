'use strict';

const refreshBySource = { oanda: 1_000, twelvedata: 10_000 };
const krakenUiTickMs = 1_000;
const backoffRefreshMs = 30_000;
const storageKeys = {
  td: 'fx_twelvedata_key',
  oandaToken: 'fx_oanda_token',
  oandaEnv: 'fx_oanda_env',
};
const $ = (id) => document.getElementById(id);
const pairInput = $('pair');
const sourceInput = $('source');
const intervalInputs = [...document.querySelectorAll('[name="interval"]')];
const apiKeyToggle = $('api-key-toggle');
const apiKeyPanel = $('api-key-panel');
const apiKeyLabel = $('api-key-label');
const apiKeyInput = $('api-key-input');
const apiKeyClear = $('api-key-clear');
const apiKeyHint = $('api-key-hint');
const oandaEnvInput = $('oanda-env');

const quoteDigits = { 'EUR/USD': 5, 'USD/JPY': 3, 'GBP/USD': 5 };
const krakenPairs = { 'EUR/USD': 'EURUSD', 'GBP/USD': 'GBPUSD' };
const oandaInstruments = { 'EUR/USD': 'EUR_USD', 'USD/JPY': 'USD_JPY', 'GBP/USD': 'GBP_USD' };
const oandaHosts = {
  practice: 'https://api-fxpractice.oanda.com',
  live: 'https://api-fxtrade.oanda.com',
};
const intervalMeta = {
  '1m': { label: '1分線', intraday: true, stepSec: 60, initialBars: 120, td: '1min', tdSize: '500', kraken: '1', oanda: 'M1', oandaCount: '1000', maxWick: 0.008 },
  '5m': { label: '5分線', intraday: true, stepSec: 300, initialBars: 120, td: '5min', tdSize: '500', kraken: '5', oanda: 'M5', oandaCount: '1000', maxWick: 0.01 },
  '30m': { label: '30分線', intraday: true, stepSec: 1800, initialBars: 120, td: '30min', tdSize: '500', kraken: '30', oanda: 'M30', oandaCount: '1000', maxWick: 0.012 },
  '1h': { label: '1小時線', intraday: true, stepSec: 3600, initialBars: 140, td: '1h', tdSize: '500', kraken: '60', oanda: 'H1', oandaCount: '1000', maxWick: 0.015 },
  '4h': { label: '4小時線', intraday: true, stepSec: 14400, initialBars: 140, td: '4h', tdSize: '500', kraken: '240', oanda: 'H4', oandaCount: '800', maxWick: 0.02 },
  '1d': { label: '日線', intraday: false, td: '1day', tdSize: '365', kraken: '1440', oanda: 'D', oandaCount: '500', maxWick: 0.03 },
  '1wk': { label: '週線', intraday: false, td: '1week', tdSize: '260', kraken: '10080', oanda: 'W', oandaCount: '300', maxWick: 0.05 },
};
const clock = new Intl.DateTimeFormat('zh-TW', { timeStyle: 'medium', hourCycle: 'h23' });
const pad2 = (value) => String(value).padStart(2, '0');

function formatBarTime(time) {
  if (typeof time === 'number') {
    const date = new Date(time * 1_000);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }
  if (typeof time === 'string') return time;
  if (time && typeof time === 'object' && 'year' in time) {
    return `${time.year}-${pad2(time.month)}-${pad2(time.day)}`;
  }
  return '—';
}

function sameTime(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return a.year === b.year && a.month === b.month && a.day === b.day;
  }
  return formatBarTime(a) === formatBarTime(b);
}

function compareTime(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return formatBarTime(a).localeCompare(formatBarTime(b));
}

const nyClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
});

function isNyWeekendClosed(seconds) {
  let weekday = '';
  let hour = 0;
  for (const part of nyClock.formatToParts(seconds * 1_000)) {
    if (part.type === 'weekday') weekday = part.value;
    else if (part.type === 'hour') hour = Number(part.value);
  }
  if (weekday === 'Sat') return true;
  if (weekday === 'Fri') return hour >= 17;
  if (weekday === 'Sun') return hour < 17;
  return false;
}

function isFxBarClosed(time, interval) {
  if (interval === '1wk') return false;
  if (interval === '1d') {
    const day = new Date(`${time}T00:00:00Z`).getUTCDay();
    return day === 0 || day === 6;
  }
  const stepSec = intervalMeta[interval]?.stepSec ?? 60;
  const endSec = time + Math.max(stepSec - 60, 0);
  return isNyWeekendClosed(time) && isNyWeekendClosed(endSec);
}

const library = window.LightweightCharts;
const chart = library.createChart($('chart'), {
  autoSize: true,
  layout: { background: { color: '#fff' }, textColor: '#596a80', fontSize: 13, attributionLogo: true },
  grid: { vertLines: { color: '#eef2f7' }, horzLines: { color: '#eef2f7' } },
  rightPriceScale: { borderColor: '#e0e7ef', scaleMargins: { top: 0.08, bottom: 0.12 } },
  timeScale: {
    borderColor: '#e0e7ef',
    rightOffset: 3,
    timeVisible: false,
    secondsVisible: false,
    tickMarkFormatter: (time, tickMarkType) => {
      if (typeof time !== 'number') return null;
      const date = new Date(time * 1_000);
      if (tickMarkType === 0) return String(date.getFullYear());
      const monthDay = `${date.getMonth() + 1}/${date.getDate()}`;
      const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
      if (tickMarkType <= 2) return hhmm === '00:00' ? monthDay : `${monthDay} ${hhmm}`;
      return hhmm === '00:00' ? monthDay : hhmm;
    },
  },
  localization: {
    locale: 'zh-TW',
    timeFormatter: (time) => formatBarTime(time),
  },
});
const candles = chart.addSeries(library.CandlestickSeries, {
  upColor: '#0a8c76', downColor: '#c54759', wickUpColor: '#0a8c76', wickDownColor: '#c54759',
  borderVisible: false,
});
const means = [
  { window: 20, toggle: $('sma20'), color: '#2665d5' },
  { window: 50, toggle: $('sma50'), color: '#a8681c' },
].map((mean) => ({
  ...mean,
  series: chart.addSeries(library.LineSeries, {
    color: mean.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  }),
}));

let selection;
let activeRequest;
let refreshTimer;
let currentRefreshMs = 10_000;
let hoveredTime;
let bars = [];
let krakenSocket;
let krakenTickTimer;
let krakenReconnectTimer;
let krakenPendingBar;
let krakenPendingQuote;
let krakenLastSyncAt = 0;

function readStorage(key, fallback = '') {
  try { return localStorage.getItem(key)?.trim() || fallback; } catch { return fallback; }
}

function writeStorage(key, value) {
  const trimmed = value.trim();
  try {
    if (trimmed) localStorage.setItem(key, trimmed);
    else localStorage.removeItem(key);
  } catch { /* ignore storage restrictions */ }
}

function getTwelveDataKey() {
  return readStorage(storageKeys.td);
}

function getOandaToken() {
  return readStorage(storageKeys.oandaToken);
}

function getOandaEnv() {
  return readStorage(storageKeys.oandaEnv, 'practice') === 'live' ? 'live' : 'practice';
}

function usesKrakenPrimary(sel = selection) {
  return sel?.source === 'live' && Boolean(krakenPairs[sel.pair]);
}

function syncApiKeyUi(needsAttention = false) {
  const source = selection?.source;
  const isOanda = source === 'oanda';
  const showButton = source !== 'demo';
  apiKeyToggle.hidden = !showButton;
  if (!showButton) {
    apiKeyPanel.hidden = true;
    return;
  }

  if (isOanda) {
    const hasToken = Boolean(getOandaToken());
    apiKeyToggle.textContent = hasToken ? 'OANDA Token ✓' : 'OANDA Token';
    apiKeyToggle.dataset.attention = String(Boolean(needsAttention || !hasToken));
    apiKeyLabel.textContent = 'OANDA v20 Access Token（僅儲存在本機瀏覽器）';
    apiKeyInput.placeholder = '貼上 OANDA Personal Access Token';
    oandaEnvInput.hidden = false;
    oandaEnvInput.value = getOandaEnv();
    apiKeyHint.replaceChildren(
      '支援 5秒～週線、回溯至 2005 年與 < 1 秒即時報價（每 1 秒自動更新）。免費申請 OANDA 模擬帳號後至 Manage API Access 取得 Token：',
      Object.assign(document.createElement('a'), {
        href: 'https://developer.oanda.com/rest-live-v20/introduction/',
        target: '_blank',
        rel: 'noopener noreferrer',
        textContent: 'OANDA v20 申請說明 ↗',
      }),
    );
  } else {
    const hasKey = Boolean(getTwelveDataKey());
    apiKeyToggle.textContent = hasKey ? 'API Key ✓' : 'API Key';
    apiKeyToggle.dataset.attention = String(Boolean(needsAttention && !hasKey));
    apiKeyLabel.textContent = 'Twelve Data API Key（選填，僅儲存在本機瀏覽器）';
    apiKeyInput.placeholder = '貼上免費 Twelve Data API Key 以使用個人專屬額度';
    oandaEnvInput.hidden = true;
    apiKeyHint.replaceChildren(
      '免填即可使用（EUR/USD、GBP/USD 走 Kraken 每 1 秒 WebSocket 即時串流；USD/JPY 走 Twelve Data 每 10 秒查詢）。',
      Object.assign(document.createElement('a'), {
        href: 'https://twelvedata.com/pricing',
        target: '_blank',
        rel: 'noopener noreferrer',
        textContent: '免費申請 Twelve Data API Key ↗',
      }),
    );
  }
}

function valueText(value) {
  return Number.isFinite(value) ? value.toFixed(quoteDigits[selection.pair]) : '—';
}

function displayCandle(candle, time) {
  $('candle-date').textContent = time != null ? formatBarTime(time) : '—';
  for (const field of ['open', 'high', 'low', 'close']) {
    $(field).textContent = valueText(candle?.[field]);
  }
}

function movingAverage(data, size) {
  let sum = 0;
  const result = [];
  data.forEach((bar, index) => {
    sum += bar.close;
    if (index >= size) sum -= data[index - size].close;
    if (index >= size - 1) result.push({ time: bar.time, value: sum / size });
  });
  return result;
}

function resetView() {
  const meta = intervalMeta[selection?.interval];
  if (meta?.intraday && bars.length > meta.initialBars) {
    chart.timeScale().setVisibleLogicalRange({
      from: bars.length - meta.initialBars,
      to: bars.length + 3,
    });
  } else {
    chart.timeScale().fitContent();
  }
}

function updateSummaryHeader() {
  const current = bars.at(-1);
  if (!current) return;
  const previous = bars.at(-2);
  $('price').textContent = valueText(current.close);
  const change = $('change');
  if (previous) {
    const difference = (current.close / previous.close - 1) * 100;
    change.textContent = `${difference >= 0 ? '+' : ''}${difference.toFixed(2)}%`;
    change.dataset.trend = difference >= 0 ? 'up' : 'down';
    change.title = '相較前一根 K 線的收盤價';
  }
  const displayed = hoveredTime != null ? bars.find((bar) => sameTime(bar.time, hoveredTime)) ?? current : current;
  displayCandle(displayed, displayed.time);
  $('date-range').textContent = `${formatBarTime(bars[0].time)} 至 ${formatBarTime(current.time)}`;
}

function renderBars(data) {
  const firstDraw = bars.length === 0;
  bars = data;
  const precision = quoteDigits[selection.pair];
  const priceFormat = { type: 'price', precision, minMove: 10 ** -precision };
  candles.applyOptions({ priceFormat });
  candles.setData(bars);
  for (const mean of means) {
    mean.series.applyOptions({ priceFormat, visible: mean.toggle.checked });
    mean.series.setData(movingAverage(bars, mean.window));
  }
  if (firstDraw) resetView();
  updateSummaryHeader();
  $('reset').disabled = false;
}

function applyIncrementalBars(incomingBars) {
  if (!bars.length) {
    renderBars(incomingBars);
    return;
  }
  let changed = false;
  for (const bar of incomingBars) {
    const last = bars.at(-1);
    const cmp = compareTime(bar.time, last.time);
    if (cmp < 0) continue;
    if (cmp === 0) {
      bars[bars.length - 1] = bar;
    } else {
      bars.push(bar);
    }
    candles.update(bar);
    for (const mean of means) {
      if (bars.length >= mean.window) {
        let sum = 0;
        for (let i = bars.length - mean.window; i < bars.length; i++) sum += bars[i].close;
        mean.series.update({ time: bar.time, value: sum / mean.window });
      }
    }
    changed = true;
  }
  if (changed) updateSummaryHeader();
}

function message(text, canRetry = false) {
  $('chart-message').hidden = !text;
  $('message-text').textContent = text;
  $('retry').hidden = !canRetry;
}

function status(state, text) {
  $('status-dot').dataset.state = state;
  $('freshness').dataset.stale = state === 'stale';
  if ($('freshness').textContent !== text) $('freshness').textContent = text;
}

function demoBars(pair, interval) {
  const meta = intervalMeta[interval];
  let close = { 'EUR/USD': 1.08, 'USD/JPY': 145, 'GBP/USD': 1.27 }[pair];
  let seed = Math.round(close * 1_000) + (meta.stepSec ?? (interval === '1wk' ? 604800 : 86400));
  const next = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };

  if (meta.intraday) {
    const step = meta.stepSec;
    const scale = Math.sqrt(step / 86_400);
    let cursor = Math.floor(Date.now() / 1_000 / step) * step;
    const times = [];
    while (times.length < 260) {
      const day = new Date(cursor * 1_000).getUTCDay();
      if (day !== 0 && day !== 6) times.push(cursor);
      cursor -= step;
    }
    return times.reverse().map((time) => {
      const open = close;
      close = open * (1 + (next() - 0.5) * 0.018 * scale);
      const high = Math.max(open, close) * (1 + next() * 0.003 * scale);
      const low = Math.min(open, close) * (1 - next() * 0.003 * scale);
      return { time, open, high, low, close };
    });
  }

  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const currentDay = end.getUTCDay();
  if (interval === '1wk') end.setUTCDate(end.getUTCDate() - (currentDay + 6) % 7);
  else if (currentDay === 0 || currentDay === 6) end.setUTCDate(end.getUTCDate() - (currentDay === 0 ? 2 : 1));
  const dates = [];
  const cursor = new Date(end);
  while (dates.length < 260) {
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() - (interval === '1wk' ? 7 : 1));
  }
  return dates.reverse().map((time) => {
    const open = close;
    close = open * (1 + (next() - 0.5) * 0.018);
    const high = Math.max(open, close) * (1 + next() * 0.003);
    const low = Math.min(open, close) * (1 - next() * 0.003);
    return { time, open, high, low, close };
  });
}

function sanitizeKrakenBar(bar, interval) {
  const maxWick = intervalMeta[interval].maxWick ?? 0.02;
  const top = Math.max(bar.open, bar.close);
  const bottom = Math.min(bar.open, bar.close);
  const body = Math.max(top - bottom, top * 0.0005);
  let { high, low } = bar;
  // Filter single-trade fat-finger exchange prints so extreme outlier wicks do not crush the Y-axis.
  if (high > top * (1 + maxWick) && (high - top) > body * 6) {
    high = Math.min(high, top + Math.max(body, top * 0.002));
  }
  if (low < bottom * (1 - maxWick) && (bottom - low) > body * 6) {
    low = Math.max(low, bottom - Math.max(body, bottom * 0.002));
  }
  return { ...bar, high, low };
}

async function fetchKraken(pair, interval, signal) {
  const krakenPair = krakenPairs[pair];
  if (!krakenPair) throw new Error(`${pair} 不支援 Kraken 現貨`);
  const meta = intervalMeta[interval];
  const url = new URL('https://api.kraken.com/0/public/OHLC');
  url.search = new URLSearchParams({ pair: krakenPair, interval: meta.kraken });
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Kraken HTTP ${response.status}`);
  const payload = await response.json();
  if (Array.isArray(payload?.error) && payload.error.length) {
    throw new Error(payload.error.join(', '));
  }
  const resultKey = Object.keys(payload?.result || {}).find((key) => key !== 'last');
  const rows = resultKey ? payload.result[resultKey] : null;
  if (!Array.isArray(rows) || !rows.length) throw new Error('Kraken 無回傳 K 線資料');

  const map = new Map();
  for (const row of rows) {
    const ts = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    if (![ts, open, high, low, close].every(Number.isFinite)) continue;
    const time = meta.intraday ? ts : new Date(ts * 1_000).toISOString().slice(0, 10);
    if (isFxBarClosed(time, interval)) continue;
    map.set(time, sanitizeKrakenBar({ time, open, high, low, close }, interval));
  }
  if (!map.size) {
    if (isNyWeekendClosed(Math.floor(Date.now() / 1_000))) {
      const error = new Error('目前為外匯週末休市時段');
      error.weekendClosed = true;
      throw error;
    }
    throw new Error('Kraken 無法解析資料');
  }
  const sorted = meta.intraday
    ? [...map.values()].sort((a, b) => a.time - b.time)
    : [...map.values()].sort((a, b) => a.time.localeCompare(b.time));
  return { candles: sorted, providerLabel: 'Kraken 現貨' };
}

function stopKrakenStream() {
  clearInterval(krakenTickTimer);
  clearTimeout(krakenReconnectTimer);
  krakenTickTimer = undefined;
  krakenReconnectTimer = undefined;
  krakenPendingBar = undefined;
  krakenPendingQuote = undefined;
  if (krakenSocket) {
    const socket = krakenSocket;
    krakenSocket = undefined;
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    try { socket.close(); } catch { /* ignore */ }
  }
}

function bucketTimeForKraken(seconds, interval) {
  const meta = intervalMeta[interval];
  if (meta.intraday) return Math.floor(seconds / meta.stepSec) * meta.stepSec;
  if (interval === '1d') return new Date(seconds * 1_000).toISOString().slice(0, 10);
  const last = bars.at(-1);
  if (!last) return new Date(seconds * 1_000).toISOString().slice(0, 10);
  const lastStartSec = Math.floor(Date.parse(`${last.time}T00:00:00Z`) / 1_000);
  if (Number.isFinite(lastStartSec) && seconds < lastStartSec + 7 * 86_400) return last.time;
  return new Date(seconds * 1_000).toISOString().slice(0, 10);
}

function flushKrakenTick() {
  if (document.hidden || !bars.length) return;
  const interval = selection.interval;
  if (isNyWeekendClosed(Math.floor(Date.now() / 1_000))) {
    krakenPendingBar = undefined;
    krakenPendingQuote = undefined;
    status('idle', '外匯週末休市（美東週五 17:00 至週日 17:00）');
    return;
  }
  let updated = false;

  if (krakenPendingBar) {
    const bar = krakenPendingBar;
    krakenPendingBar = undefined;
    if (!isFxBarClosed(bar.time, interval)) {
      applyIncrementalBars([bar]);
      updated = true;
    }
  }

  if (krakenPendingQuote) {
    const { price, seconds } = krakenPendingQuote;
    krakenPendingQuote = undefined;
    if (!isNyWeekendClosed(seconds)) {
      const last = bars.at(-1);
      const bucket = bucketTimeForKraken(seconds, interval);
      if (!isFxBarClosed(bucket, interval)) {
        const cmp = compareTime(bucket, last.time);
        if (cmp === 0) {
          applyIncrementalBars([sanitizeKrakenBar({
            ...last,
            high: Math.max(last.high, price),
            low: Math.min(last.low, price),
            close: price,
          }, interval)]);
          updated = true;
        } else if (cmp > 0) {
          const open = last.close;
          applyIncrementalBars([{
            time: bucket,
            open,
            high: Math.max(open, price),
            low: Math.min(open, price),
            close: price,
          }]);
          updated = true;
        }
      }
    }
  }

  if (updated) {
    krakenLastSyncAt = Date.now();
    status('ready', `Kraken 現貨串流 · 更新 ${clock.format(new Date())}`);
  } else if (krakenSocket?.readyState === WebSocket.OPEN && krakenLastSyncAt) {
    status('ready', `Kraken 現貨串流 · 即時連線中 ${clock.format(new Date())}`);
  }
}

function startKrakenStream(pair, interval) {
  stopKrakenStream();
  if (typeof WebSocket !== 'function' || !krakenPairs[pair]) return;
  const target = { pair, interval };
  const meta = intervalMeta[interval];
  const socket = new WebSocket('wss://ws.kraken.com/v2');
  krakenSocket = socket;

  socket.onopen = () => {
    if (krakenSocket !== socket) return;
    socket.send(JSON.stringify({
      method: 'subscribe',
      params: { channel: 'ohlc', symbol: [pair], interval: Number(meta.kraken), snapshot: false },
    }));
    socket.send(JSON.stringify({
      method: 'subscribe',
      params: { channel: 'ticker', symbol: [pair], event_trigger: 'bbo', snapshot: true },
    }));
    krakenLastSyncAt = Date.now();
    if (isNyWeekendClosed(Math.floor(Date.now() / 1_000))) {
      status('idle', '外匯週末休市（美東週五 17:00 至週日 17:00）');
    } else {
      status('ready', `Kraken 現貨串流 · 即時連線中 ${clock.format(new Date())}`);
    }
  };

  socket.onmessage = (event) => {
    if (krakenSocket !== socket) return;
    let payload;
    try { payload = JSON.parse(event.data); } catch { return; }
    if (!Array.isArray(payload?.data) || !payload.data.length) return;

    if (payload.channel === 'ohlc') {
      const row = payload.data[payload.data.length - 1];
      const beginMs = Date.parse(row?.interval_begin);
      const open = Number(row?.open);
      const high = Number(row?.high);
      const low = Number(row?.low);
      const close = Number(row?.close);
      if (!Number.isFinite(beginMs) || ![open, high, low, close].every(Number.isFinite)) return;
      const beginSec = Math.floor(beginMs / 1_000);
      const time = meta.intraday ? beginSec : new Date(beginSec * 1_000).toISOString().slice(0, 10);
      if (isFxBarClosed(time, interval)) return;
      krakenPendingBar = sanitizeKrakenBar({ time, open, high, low, close }, interval);
    } else if (payload.channel === 'ticker') {
      const tick = payload.data[payload.data.length - 1];
      const bid = Number(tick?.bid);
      const ask = Number(tick?.ask);
      const lastPrice = Number(tick?.last);
      const price = Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2 : lastPrice;
      const tsMs = Date.parse(tick?.timestamp);
      const seconds = Number.isFinite(tsMs) ? Math.floor(tsMs / 1_000) : Math.floor(Date.now() / 1_000);
      if (Number.isFinite(price) && !isNyWeekendClosed(seconds)) {
        krakenPendingQuote = { price, seconds };
      }
    }
  };

  socket.onclose = () => {
    if (krakenSocket !== socket) return;
    krakenSocket = undefined;
    if (usesKrakenPrimary(selection) && selection.pair === target.pair && selection.interval === target.interval) {
      status('stale', 'Kraken 串流重連中…');
      krakenReconnectTimer = setTimeout(() => {
        if (usesKrakenPrimary(selection) && selection.pair === target.pair && selection.interval === target.interval) {
          startKrakenStream(pair, interval);
        }
      }, 3_000);
    }
  };

  socket.onerror = () => {
    try { socket.close(); } catch { /* ignore */ }
  };

  krakenTickTimer = setInterval(flushKrakenTick, krakenUiTickMs);
}

function normalizeTwelveData(payload, interval) {
  if (!Array.isArray(payload?.values) || !payload.values.length) {
    throw new Error(payload?.message || 'Twelve Data 無回傳 K 線資料');
  }
  const meta = intervalMeta[interval];
  if (meta.intraday) {
    const map = new Map();
    for (const row of payload.values) {
      if (typeof row?.datetime !== 'string') continue;
      const ms = Date.parse(`${row.datetime.replace(' ', 'T')}Z`);
      const open = Number(row?.open);
      const high = Number(row?.high);
      const low = Number(row?.low);
      const close = Number(row?.close);
      if (!Number.isFinite(ms) || ![open, high, low, close].every(Number.isFinite)) continue;
      const time = Math.floor(ms / 1_000);
      if (isFxBarClosed(time, interval)) continue;
      map.set(time, { time, open, high, low, close });
    }
    if (!map.size) {
      if (isNyWeekendClosed(Math.floor(Date.now() / 1_000))) {
        const error = new Error('目前為外匯週末休市時段');
        error.weekendClosed = true;
        throw error;
      }
      throw new Error('Twelve Data 無法解析盤中資料');
    }
    return [...map.values()].sort((a, b) => a.time - b.time);
  }
  const map = new Map();
  for (const row of payload.values) {
    const time = typeof row?.datetime === 'string' ? row.datetime.slice(0, 10) : '';
    const open = Number(row?.open);
    const high = Number(row?.high);
    const low = Number(row?.low);
    const close = Number(row?.close);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(time) || ![open, high, low, close].every(Number.isFinite)) continue;
    if (isFxBarClosed(time, interval)) continue;
    map.set(time, { time, open, high, low, close });
  }
  if (!map.size) throw new Error('Twelve Data 無法解析日線資料');
  return [...map.values()].sort((a, b) => a.time.localeCompare(b.time));
}

async function fetchTwelveData(pair, interval, apiKey, signal) {
  const meta = intervalMeta[interval];
  const url = new URL('https://api.twelvedata.com/time_series');
  url.search = new URLSearchParams({
    symbol: pair,
    interval: meta.td,
    outputsize: meta.tdSize,
    timezone: 'UTC',
    apikey: apiKey,
  });
  const response = await fetch(url, { signal });
  const payload = await response.json().catch(() => null);
  const code = payload?.code ?? response.status;
  if (code === 401 || code === 429 || !response.ok || payload?.status === 'error') {
    const error = new Error(payload?.message || `HTTP ${response.status}`);
    error.code = code;
    throw error;
  }
  return { candles: normalizeTwelveData(payload, interval), providerLabel: 'Twelve Data' };
}

async function fetchOanda(pair, interval, token, env, signal, countOverride) {
  if (!token) {
    const error = new Error('請先填入免費 OANDA v20 Access Token');
    error.needsOandaToken = true;
    throw error;
  }
  const instrument = oandaInstruments[pair];
  const meta = intervalMeta[interval];
  const url = new URL(`/v3/instruments/${instrument}/candles`, oandaHosts[env]);
  url.search = new URLSearchParams({
    granularity: meta.oanda,
    count: countOverride ?? meta.oandaCount,
    price: 'M',
  });
  const response = await fetch(url, {
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
      'Accept-Datetime-Format': 'UNIX',
    },
  });
  const payload = await response.json().catch(() => null);
  if (response.status === 401 || response.status === 403) {
    const error = new Error(payload?.errorMessage || 'OANDA Token 無效或環境不符（請確認模擬／正式帳號）');
    error.badOandaToken = true;
    throw error;
  }
  if (!response.ok || !Array.isArray(payload?.candles)) {
    const error = new Error(payload?.errorMessage || `OANDA HTTP ${response.status}`);
    error.code = response.status;
    throw error;
  }

  const map = new Map();
  for (const row of payload.candles) {
    const ts = Math.floor(Number(row?.time));
    const mid = row?.mid;
    const open = Number(mid?.o);
    const high = Number(mid?.h);
    const low = Number(mid?.l);
    const close = Number(mid?.c);
    if (![ts, open, high, low, close].every(Number.isFinite)) continue;
    // OANDA D/W candles open at NY 17:00 (21:00 or 22:00 UTC); shift +3h to align to the trading calendar date.
    const time = meta.intraday ? ts : new Date((ts + 3 * 3600) * 1_000).toISOString().slice(0, 10);
    map.set(time, { time, open, high, low, close });
  }
  if (!map.size) throw new Error('OANDA 無回傳 K 線資料');
  const sorted = meta.intraday
    ? [...map.values()].sort((a, b) => a.time - b.time)
    : [...map.values()].sort((a, b) => a.time.localeCompare(b.time));
  return {
    candles: sorted,
    providerLabel: env === 'live' ? 'OANDA Live' : 'OANDA Practice',
    incremental: Boolean(countOverride),
  };
}

function scheduleRefresh(ms) {
  clearInterval(refreshTimer);
  if (selection?.source === 'demo') return;
  if (usesKrakenPrimary(selection)) {
    currentRefreshMs = krakenUiTickMs;
    $('refresh-note').textContent = '每 1 秒自動更新（即時串流）';
    return;
  }
  const intervalMs = ms ?? refreshBySource[selection?.source] ?? 10_000;
  currentRefreshMs = intervalMs;
  const suffix = selection?.source === 'live' || selection?.source === 'twelvedata' ? '（Twelve Data 額度上限）' : '';
  $('refresh-note').textContent = `每 ${Math.round(intervalMs / 1_000)} 秒自動查詢行情${suffix}`;
  refreshTimer = setInterval(() => {
    if (!document.hidden) void refresh(false);
  }, intervalMs);
}

async function loadCandles(pair, interval, source, signal, fullReload) {
  if (source === 'oanda') {
    const countOverride = !fullReload && bars.length > 0 ? '2' : undefined;
    return fetchOanda(pair, interval, getOandaToken(), getOandaEnv(), signal, countOverride);
  }

  const tdKey = getTwelveDataKey();
  if (source === 'live') {
    if (krakenPairs[pair]) {
      try {
        return await fetchKraken(pair, interval, signal);
      } catch (error) {
        if (error.name === 'AbortError' || error.weekendClosed) throw error;
        if (pair === 'EUR/USD' || tdKey) {
          const fallback = await fetchTwelveData(pair, interval, tdKey || 'demo', signal);
          return { ...fallback, note: 'Kraken 暫時異常，自動切換 Twelve Data 備援' };
        }
        throw error;
      }
    }
    return fetchTwelveData(pair, interval, tdKey || 'demo', signal);
  }

  try {
    return await fetchTwelveData(pair, interval, tdKey || 'demo', signal);
  } catch (error) {
    if (error.name === 'AbortError' || error.weekendClosed) throw error;
    if (error.code === 401 && tdKey) {
      error.badCustomKey = true;
      throw error;
    }
    if (krakenPairs[pair]) {
      const fallback = await fetchKraken(pair, interval, signal);
      return {
        ...fallback,
        note: error.code === 401
          ? `${pair} 未設定 Twelve Data Key，改用 Kraken 即時現貨`
          : error.code === 429
            ? 'Twelve Data 暫時限流，自動改用 Kraken 即時現貨'
            : 'Twelve Data 暫時異常，自動改用 Kraken 即時現貨',
        needsApiKey: error.code === 401 && !tdKey,
      };
    }
    throw error;
  }
}

async function refresh(fullReload = true) {
  if (activeRequest || selection.source === 'demo') return;
  const request = new AbortController();
  activeRequest = request;
  const { pair, interval, source } = selection;
  const defaultMs = refreshBySource[source] ?? 10_000;
  try {
    const result = await loadCandles(pair, interval, source, request.signal, fullReload);
    if (activeRequest !== request || request.signal.aborted) return;
    if (result.incremental && bars.length) applyIncrementalBars(result.candles);
    else renderBars(result.candles);
    message('');
    $('source-label').textContent = result.providerLabel;
    syncApiKeyUi(Boolean(result.needsApiKey));
    if (usesKrakenPrimary(selection) && result.providerLabel === 'Kraken 現貨') {
      if (!krakenSocket) startKrakenStream(pair, interval);
    } else if (currentRefreshMs !== defaultMs) {
      scheduleRefresh(defaultMs);
    }
    const nowText = clock.format(new Date());
    if (result.note) {
      status('stale', `${result.note} · ${nowText}`);
    } else if (!usesKrakenPrimary(selection)) {
      status('ready', `${result.providerLabel} · 最後抓取 ${nowText}`);
    }
  } catch (error) {
    if (activeRequest !== request || request.signal.aborted) return;
    if (error?.weekendClosed) {
      status('idle', '外匯週末休市（美東週五 17:00 至週日 17:00）');
      if (!bars.length) message('目前為外匯週末休市時段，請切換至 5分線以上查看週五收盤前走勢。', false);
    } else if (error?.needsOandaToken) {
      clearInterval(refreshTimer);
      apiKeyPanel.hidden = false;
      apiKeyInput.value = getOandaToken();
      syncApiKeyUi(true);
      status('idle', '等待設定 OANDA Access Token');
      message('請在上方貼上免費的 OANDA v20 Access Token（模擬帳號即可），或切回「即時外匯（免金鑰）」。', false);
    } else if (error?.badOandaToken) {
      apiKeyPanel.hidden = false;
      syncApiKeyUi(true);
      status('stale', 'OANDA Token 無效或帳號環境不符');
      if (!bars.length) message('OANDA Token 驗證失敗，請確認 Token 與「模擬／正式帳號」設定是否正確。', true);
    } else if (error?.badCustomKey) {
      apiKeyPanel.hidden = false;
      syncApiKeyUi(true);
      status('stale', 'Twelve Data API Key 無效，請檢查或清除');
      if (!bars.length) message('Twelve Data API Key 無效，請於上方修改或清除後重試。', true);
    } else if (error?.code === 429) {
      if (currentRefreshMs !== backoffRefreshMs) scheduleRefresh(backoffRefreshMs);
      status('stale', '查詢頻率暫達上限，自動降為每 30 秒更新');
      if (!bars.length) message('行情查詢暫達頻率上限，請稍候重試或填入免費個人 API Key。', true);
    } else {
      status('stale', '即時行情暫時無法更新');
      if (!bars.length) message('目前無法取得行情，請重試或切換其他資料來源。', true);
    }
  } finally {
    if (activeRequest === request) activeRequest = undefined;
  }
}

function changeSelection() {
  activeRequest?.abort();
  activeRequest = undefined;
  stopKrakenStream();
  selection = {
    pair: pairInput.value,
    interval: intervalInputs.find((input) => input.checked).value,
    source: sourceInput.value,
  };
  const meta = intervalMeta[selection.interval];
  hoveredTime = undefined;
  bars = [];
  chart.applyOptions({ timeScale: { timeVisible: meta.intraday, secondsVisible: false } });
  candles.setData([]);
  for (const mean of means) mean.series.setData([]);
  $('instrument').textContent = selection.pair;
  $('interval-label').textContent = meta.label;
  $('price').textContent = '—';
  $('change').textContent = '';
  $('date-range').textContent = '';
  $('reset').disabled = true;
  displayCandle();
  syncApiKeyUi(false);
  if (selection.source === 'demo') {
    clearInterval(refreshTimer);
    $('source-label').textContent = '示範資料';
    $('refresh-note').textContent = '模擬行情';
    renderBars(demoBars(selection.pair, selection.interval));
    message('');
    status('idle', '目前顯示模擬行情');
  } else {
    const labelMap = { live: '即時外匯', oanda: 'OANDA', twelvedata: 'Twelve Data' };
    $('source-label').textContent = labelMap[selection.source] ?? '即時外匯';
    scheduleRefresh();
    message('正在載入行情…');
    status('idle', '');
    void refresh(true);
  }
}

apiKeyToggle.addEventListener('click', () => {
  apiKeyPanel.hidden = !apiKeyPanel.hidden;
  if (!apiKeyPanel.hidden) {
    if (selection.source === 'oanda') {
      oandaEnvInput.value = getOandaEnv();
      apiKeyInput.value = getOandaToken();
    } else {
      apiKeyInput.value = getTwelveDataKey();
    }
    apiKeyInput.focus();
  }
});

apiKeyPanel.addEventListener('submit', (event) => {
  event.preventDefault();
  if (selection.source === 'oanda') {
    writeStorage(storageKeys.oandaEnv, oandaEnvInput.value);
    writeStorage(storageKeys.oandaToken, apiKeyInput.value);
  } else {
    writeStorage(storageKeys.td, apiKeyInput.value);
  }
  apiKeyPanel.hidden = true;
  if (selection.source !== 'demo') changeSelection();
});

apiKeyClear.addEventListener('click', () => {
  apiKeyInput.value = '';
  if (selection.source === 'oanda') {
    writeStorage(storageKeys.oandaToken, '');
  } else {
    writeStorage(storageKeys.td, '');
  }
  apiKeyPanel.hidden = true;
  if (selection.source !== 'demo') changeSelection();
});

for (const input of [pairInput, sourceInput, ...intervalInputs]) input.addEventListener('change', changeSelection);
for (const mean of means) mean.toggle.addEventListener('change', () => mean.series.applyOptions({ visible: mean.toggle.checked }));
chart.subscribeCrosshairMove(({ time, seriesData }) => {
  const hovered = seriesData.get(candles);
  if (hovered && time != null) {
    hoveredTime = time;
    displayCandle(hovered, time);
    if (Number.isFinite(hovered.close)) chart.setCrosshairPosition(hovered.close, time, candles);
  } else {
    hoveredTime = undefined;
    displayCandle(bars.at(-1), bars.at(-1)?.time);
  }
});
$('reset').addEventListener('click', resetView);
$('retry').addEventListener('click', () => void refresh(true));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && selection.source !== 'demo') void refresh(true);
});
changeSelection();
