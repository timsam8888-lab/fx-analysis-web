'use strict';

const baseRefreshMs = 10_000;
const backoffRefreshMs = 30_000;
const storageKey = 'fx_twelvedata_key';
const $ = (id) => document.getElementById(id);
const pairInput = $('pair');
const sourceInput = $('source');
const intervalInputs = [...document.querySelectorAll('[name="interval"]')];
const apiKeyToggle = $('api-key-toggle');
const apiKeyPanel = $('api-key-panel');
const apiKeyInput = $('api-key-input');
const apiKeyClear = $('api-key-clear');
const quoteDigits = { 'EUR/USD': 5, 'USD/JPY': 3, 'GBP/USD': 5 };
const krakenPairs = { 'EUR/USD': 'EURUSD', 'GBP/USD': 'GBPUSD' };
const intervalMeta = {
  '1m': { label: '1分線', intraday: true, stepSec: 60, initialBars: 120, td: '1min', tdSize: '500', kraken: '1' },
  '5m': { label: '5分線', intraday: true, stepSec: 300, initialBars: 120, td: '5min', tdSize: '500', kraken: '5' },
  '30m': { label: '30分線', intraday: true, stepSec: 1800, initialBars: 120, td: '30min', tdSize: '500', kraken: '30' },
  '1h': { label: '1小時線', intraday: true, stepSec: 3600, initialBars: 140, td: '1h', tdSize: '500', kraken: '60' },
  '4h': { label: '4小時線', intraday: true, stepSec: 14400, initialBars: 140, td: '4h', tdSize: '500', kraken: '240' },
  '1d': { label: '日線', intraday: false, td: '1day', tdSize: '365', kraken: '1440' },
  '1wk': { label: '週線', intraday: false, td: '1week', tdSize: '260', kraken: '10080' },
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
let currentRefreshMs = baseRefreshMs;
let hoveredTime;
let bars = [];

function getApiKey() {
  try { return localStorage.getItem(storageKey)?.trim() || ''; } catch { return ''; }
}

function setApiKey(value) {
  const trimmed = value.trim();
  try {
    if (trimmed) localStorage.setItem(storageKey, trimmed);
    else localStorage.removeItem(storageKey);
  } catch { /* ignore storage restrictions */ }
  syncApiKeyUi();
}

function syncApiKeyUi(needsAttention = false) {
  const showKey = selection?.source !== 'demo';
  const hasKey = Boolean(getApiKey());
  apiKeyToggle.hidden = !showKey;
  apiKeyToggle.textContent = hasKey ? 'API Key ✓' : 'API Key';
  apiKeyToggle.dataset.attention = String(Boolean(showKey && needsAttention && !hasKey));
  if (!showKey) apiKeyPanel.hidden = true;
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
  const current = bars.at(-1);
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
  $('reset').disabled = false;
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
      map.set(time, { time, open, high, low, close });
    }
    if (!map.size) throw new Error('Twelve Data 無法解析盤中資料');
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

async function fetchKraken(pair, interval, signal) {
  const krakenPair = krakenPairs[pair];
  if (!krakenPair) throw new Error(`${pair} 不支援 Kraken 備援`);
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
    if (meta.intraday) {
      map.set(ts, { time: ts, open, high, low, close });
    } else {
      const time = new Date(ts * 1_000).toISOString().slice(0, 10);
      map.set(time, { time, open, high, low, close });
    }
  }
  if (!map.size) throw new Error('Kraken 無法解析資料');
  const sorted = meta.intraday
    ? [...map.values()].sort((a, b) => a.time - b.time)
    : [...map.values()].sort((a, b) => a.time.localeCompare(b.time));
  return { candles: sorted, providerLabel: 'Kraken 現貨' };
}

function scheduleRefresh(ms = baseRefreshMs) {
  clearInterval(refreshTimer);
  currentRefreshMs = ms;
  if (selection?.source === 'demo') return;
  $('refresh-note').textContent = `每 ${Math.round(ms / 1_000)} 秒自動查詢行情`;
  refreshTimer = setInterval(() => {
    if (!document.hidden) void refresh();
  }, ms);
}

async function loadCandles(pair, interval, source, signal) {
  const userKey = getApiKey();
  const apiKey = userKey || 'demo';

  if (source === 'live' && pair === 'GBP/USD' && !userKey) {
    return fetchKraken(pair, interval, signal);
  }

  try {
    return await fetchTwelveData(pair, interval, apiKey, signal);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    if (error.code === 401 && userKey) {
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
        needsApiKey: source === 'twelvedata' && error.code === 401 && !userKey,
      };
    }
    throw error;
  }
}

async function refresh() {
  if (activeRequest || selection.source === 'demo') return;
  const request = new AbortController();
  activeRequest = request;
  const { pair, interval, source } = selection;
  try {
    const result = await loadCandles(pair, interval, source, request.signal);
    if (activeRequest !== request || request.signal.aborted) return;
    renderBars(result.candles);
    message('');
    $('source-label').textContent = result.providerLabel;
    syncApiKeyUi(Boolean(result.needsApiKey));
    if (currentRefreshMs !== baseRefreshMs) scheduleRefresh(baseRefreshMs);
    const nowText = clock.format(new Date());
    if (result.note) {
      status('stale', `${result.note} · ${nowText}`);
    } else {
      status('ready', `${result.providerLabel} · 最後抓取 ${nowText}`);
    }
  } catch (error) {
    if (activeRequest !== request || request.signal.aborted) return;
    if (error?.badCustomKey) {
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
      if (!bars.length) message('目前無法取得行情，請重試或切換示範資料。', true);
    }
  } finally {
    if (activeRequest === request) activeRequest = undefined;
  }
}

function changeSelection() {
  activeRequest?.abort();
  activeRequest = undefined;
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
    $('source-label').textContent = selection.source === 'twelvedata' ? 'Twelve Data' : '即時外匯';
    scheduleRefresh(baseRefreshMs);
    message('正在載入行情…');
    status('idle', '');
    void refresh();
  }
}

apiKeyInput.value = getApiKey();
apiKeyToggle.addEventListener('click', () => {
  apiKeyPanel.hidden = !apiKeyPanel.hidden;
  if (!apiKeyPanel.hidden) {
    apiKeyInput.value = getApiKey();
    apiKeyInput.focus();
  }
});
apiKeyPanel.addEventListener('submit', (event) => {
  event.preventDefault();
  setApiKey(apiKeyInput.value);
  apiKeyPanel.hidden = true;
  if (selection.source !== 'demo') changeSelection();
});
apiKeyClear.addEventListener('click', () => {
  apiKeyInput.value = '';
  setApiKey('');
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
$('retry').addEventListener('click', refresh);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void refresh();
});
changeSelection();
