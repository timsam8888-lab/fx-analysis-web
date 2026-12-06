'use strict';

const refreshBySource = { oanda: 1_000, twelvedata: 10_000, biquote: 10_000 };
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
const scanIntervalInputs = [...document.querySelectorAll('[name="scan-interval"]')];
const scanPatternInput = $('range-scan-pattern');
const scanRunBtn = $('range-scan-run');
const scanAutoBtn = $('range-scan-auto');
const scanSoundInput = $('range-scan-sound');
const scanStatusEl = $('range-scan-status');
const scanResultsEl = $('range-scan-results');

const basicPatternKinds = [
  'box',
  'ascending-triangle',
  'descending-triangle',
  'false-breakdown',
  'false-breakout',
  'pullback-buy',
];
const scanPatternLabels = {
  box: '橫盤箱型',
  'ascending-triangle': '上升三角形',
  'descending-triangle': '下降三角形',
  'false-breakdown': '破底翻',
  'false-breakout': '破頂翻',
  'pullback-buy': '回後買上漲',
};
const patternScanners = {
  box: (data, step, asOf, isClosed) => scanFreshConsolidation(data, step, asOf, isClosed),
  'ascending-triangle': (data, step, asOf) => scanFreshAscendingTriangle(data, step, asOf),
  'descending-triangle': (data, step, asOf) => scanFreshDescendingTriangle(data, step, asOf),
  'false-breakdown': (data, step, asOf, isClosed) => scanFreshFalseBreakdown(data, step, asOf, isClosed),
  'false-breakout': (data, step, asOf, isClosed) => scanFreshFalseBreakout(data, step, asOf, isClosed),
  'pullback-buy': (data, step, asOf, isClosed) => scanFreshPullbackBuy(data, step, asOf, isClosed),
};
const planDirInputs = [...document.querySelectorAll('[name="plan-dir"]')];
const planPresetInputs = [...document.querySelectorAll('[name="plan-preset"]')];
const planLinesToggle = $('plan-lines');
const planEntryInput = $('plan-entry-input');
const planLockBtn = $('plan-lock');
const planLiveBtn = $('plan-live');
const ema200Toggle = $('ema200');
const stLinesToggle = $('st-lines-toggle');
const bbToggle = $('bb');
const oscToggle = $('osc');
const chartEl = $('chart');
const zoomInBtn = $('chart-zoom-in');
const zoomOutBtn = $('chart-zoom-out');
const apiKeyToggle = $('api-key-toggle');
const apiKeyPanel = $('api-key-panel');
const apiKeyLabel = $('api-key-label');
const apiKeyInput = $('api-key-input');
const apiKeyClear = $('api-key-clear');
const apiKeyHint = $('api-key-hint');
const oandaEnvInput = $('oanda-env');
const replayToggle = $('replay-toggle');
const replayBar = $('replay-bar');
const replayPickBtn = $('replay-pick');
const replayPrevBtn = $('replay-prev');
const replayPlayBtn = $('replay-play');
const replayNextBtn = $('replay-next');
const replayMoreBtn = $('replay-more');
const replaySpeedInput = $('replay-speed');
const replaySlider = $('replay-slider');
const replayExitBtn = $('replay-exit');
const simLotsInput = $('sim-lots');
const simLotsAutoBtn = $('sim-lots-auto');
const simAutoSltpToggle = $('sim-auto-sltp');
const simBuyBtn = $('sim-buy');
const simSellBtn = $('sim-sell');
const simCloseBtn = $('sim-close');
const simResetBtn = $('sim-reset');
const replayDetectToggle = $('replay-detect');
const replayPauseHitToggle = $('replay-pause-hit');
const replayPatternBadgesEl = $('replay-pattern-badges');

const quoteDigits = {
  'AUD/CAD': 5,
  'AUD/CHF': 5,
  'AUD/NZD': 5,
  'CAD/CHF': 5,
  'CAD/JPY': 3,
  'CHF/JPY': 3,
  'EUR/CAD': 5,
  'EUR/JPY': 3,
  'EUR/NZD': 5,
  'GBP/CAD': 5,
  'GBP/CHF': 5,
  'GBP/JPY': 3,
  'GBP/NZD': 5,
  'NZD/CAD': 5,
  'NZD/CHF': 5,
  'NZD/JPY': 3,
  'USD/CNH': 5,
  'USD/NOK': 5,
  'USD/PLN': 5,
  'USD/ZAR': 5,
  'EUR/USD': 5, 'USD/JPY': 3,
  'GBP/USD': 5, 'USD/CAD': 5, 'AUD/USD': 5,
  'USD/CHF': 5, 'USD/HKD': 5, 'USD/SGD': 5,
  'EUR/GBP': 5, 'AUD/JPY': 3, 'GBP/AUD': 5,
  'USD/MXN': 5, 'NZD/USD': 5, 'USD/SEK': 5,
  'XAU/USD': 2, 'XAG/USD': 3,
};
const metalPairs = new Set(['XAU/USD', 'XAG/USD']);
const pipSizes = {
  'CAD/JPY': 0.01,
  'CHF/JPY': 0.01,
  'EUR/JPY': 0.01,
  'GBP/JPY': 0.01,
  'NZD/JPY': 0.01,
  'USD/JPY': 0.01, 'AUD/JPY': 0.01,
  'XAU/USD': 0.01, 'XAG/USD': 0.001,
};
for (const [pair, config] of Object.entries(specialInstruments)) {
  quoteDigits[pair] = config.digits;
  pipSizes[pair] = config.pip;
}
const krakenPairs = {
  'EUR/USD': 'EURUSD', 'GBP/USD': 'GBPUSD', 'USD/CAD': 'USDCAD',
  'AUD/USD': 'AUDUSD', 'USD/CHF': 'USDCHF',
};
const oandaInstruments = {
  'AUD/CAD': 'AUD_CAD',
  'AUD/CHF': 'AUD_CHF',
  'AUD/NZD': 'AUD_NZD',
  'CAD/CHF': 'CAD_CHF',
  'CAD/JPY': 'CAD_JPY',
  'CHF/JPY': 'CHF_JPY',
  'EUR/CAD': 'EUR_CAD',
  'EUR/JPY': 'EUR_JPY',
  'EUR/NZD': 'EUR_NZD',
  'GBP/CAD': 'GBP_CAD',
  'GBP/CHF': 'GBP_CHF',
  'GBP/JPY': 'GBP_JPY',
  'GBP/NZD': 'GBP_NZD',
  'NZD/CAD': 'NZD_CAD',
  'NZD/CHF': 'NZD_CHF',
  'NZD/JPY': 'NZD_JPY',
  'USD/CNH': 'USD_CNH',
  'USD/NOK': 'USD_NOK',
  'USD/PLN': 'USD_PLN',
  'USD/ZAR': 'USD_ZAR',
  'EUR/USD': 'EUR_USD', 'USD/JPY': 'USD_JPY', 'GBP/USD': 'GBP_USD',
  'USD/CAD': 'USD_CAD', 'AUD/USD': 'AUD_USD', 'USD/CHF': 'USD_CHF',
  'USD/HKD': 'USD_HKD', 'USD/SGD': 'USD_SGD', 'EUR/GBP': 'EUR_GBP', 'AUD/JPY': 'AUD_JPY', 'GBP/AUD': 'GBP_AUD',
  'USD/MXN': 'USD_MXN', 'NZD/USD': 'NZD_USD', 'USD/SEK': 'USD_SEK',
  'XAU/USD': 'XAU_USD', 'XAG/USD': 'XAG_USD',
};
const demoPrices = {
  'AUD/CAD': 0.90411,
  'AUD/CHF': 0.5641,
  'AUD/NZD': 1.11864,
  'CAD/CHF': 0.62393,
  'CAD/JPY': 110.60606,
  'CHF/JPY': 177.27273,
  'EUR/CAD': 1.47945,
  'EUR/JPY': 163.63636,
  'EUR/NZD': 1.83051,
  'GBP/CAD': 1.78082,
  'GBP/CHF': 1.11111,
  'GBP/JPY': 196.9697,
  'GBP/NZD': 2.20339,
  'NZD/CAD': 0.80822,
  'NZD/CHF': 0.50427,
  'NZD/JPY': 89.39394,
  'USD/CNH': 7.14286,
  'USD/NOK': 10.6383,
  'USD/PLN': 4.0,
  'USD/ZAR': 18.18182,
  'EUR/USD': 1.08, 'USD/JPY': 145,
  'GBP/USD': 1.27, 'USD/CAD': 1.36, 'AUD/USD': 0.66,
  'USD/CHF': 0.88, 'USD/HKD': 7.8, 'USD/SGD': 1.32,
  'EUR/GBP': 0.86, 'AUD/JPY': 107, 'GBP/AUD': 1.96,
  'USD/MXN': 18.5, 'NZD/USD': 0.59, 'USD/SEK': 10.3,
  'XAU/USD': 4000, 'XAG/USD': 47,
};
const twelveDataTrialPairs = new Set(['EUR/USD', 'USD/JPY']);
const oandaHosts = {
  practice: 'https://api-fxpractice.oanda.com',
  live: 'https://api-fxtrade.oanda.com',
};
const intervalMeta = {
  '1m': { label: '1分線', intraday: true, stepSec: 60, initialBars: 120, td: '1min', tdSize: '500', kraken: '1', oanda: 'M1', oandaCount: '1000', maxWick: 0.008 },
  '3m': { label: '3分線', intraday: true, stepSec: 180, initialBars: 120, visibleBars: 60, td: '1min', tdSize: '1545', kraken: '1', oanda: 'M1', oandaCount: '1545', maxWick: 0.009, aggregateFrom: '1m' },
  '5m': { label: '5分線', intraday: true, stepSec: 300, initialBars: 120, td: '5min', tdSize: '1500', kraken: '5', oanda: 'M5', oandaCount: '1500', maxWick: 0.01 },
  '15m': { label: '15分線', intraday: true, stepSec: 900, initialBars: 120, td: '15min', tdSize: '500', kraken: '15', oanda: 'M15', oandaCount: '1000', maxWick: 0.011 },
  '30m': { label: '30分線', intraday: true, stepSec: 1800, initialBars: 120, td: '30min', tdSize: '500', kraken: '30', oanda: 'M30', oandaCount: '1000', maxWick: 0.012 },
  '1h': { label: '1小時線', intraday: true, stepSec: 3600, initialBars: 140, td: '1h', tdSize: '500', kraken: '60', oanda: 'H1', oandaCount: '1000', maxWick: 0.015 },
  '4h': { label: '4小時線', intraday: true, stepSec: 14400, initialBars: 140, td: '4h', tdSize: '500', kraken: '240', oanda: 'H4', oandaCount: '800', maxWick: 0.02 },
  '1d': { label: '日線', intraday: false, td: '1day', tdSize: '500', kraken: '1440', oanda: 'D', oandaCount: '500', maxWick: 0.03 },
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

function isFxBarClosed(time, interval, pair) {
  if (cryptoInstruments[pair]) return false;
  if (interval === '1d') {
    const day = new Date(`${time}T00:00:00Z`).getUTCDay();
    return day === 0 || day === 6;
  }
  const stepSec = intervalMeta[interval]?.stepSec ?? 60;
  const endSec = time + Math.max(stepSec - 60, 0);
  return isNyWeekendClosed(time) && isNyWeekendClosed(endSec);
}

const library = window.LightweightCharts;
const chart = library.createChart(chartEl, {
  autoSize: true,
  ...(zoomInBtn ? { handleScale: false } : {}),
  layout: {
    background: { color: '#fff' },
    textColor: '#596a80',
    fontSize: 13,
    attributionLogo: true,
    panes: {
      enableResize: true,
      separatorColor: '#dde5ee',
      separatorHoverColor: '#3c73d526',
    },
  },
  grid: { vertLines: { color: '#eef2f7' }, horzLines: { color: '#eef2f7' } },
  rightPriceScale: { borderColor: '#e0e7ef', scaleMargins: { top: 0.08, bottom: 0.1 } },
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
const candleMarkers = library.createSeriesMarkers(candles, []);

const means = [
  { window: 20, toggle: $('sma20'), color: '#2665d5' },
].map((mean) => ({
  ...mean,
  series: chart.addSeries(library.LineSeries, {
    color: mean.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  }),
}));

const ema200Series = chart.addSeries(library.LineSeries, {
  color: '#b45309',
  lineWidth: 2,
  priceLineVisible: false,
  lastValueVisible: false,
  crosshairMarkerVisible: false,
});

const stSlowSeries = chart.addSeries(library.LineSeries, {
  color: '#0d9488',
  lineWidth: 2,
  priceLineVisible: false,
  lastValueVisible: false,
  crosshairMarkerVisible: false,
});

const stMidSeries = chart.addSeries(library.LineSeries, {
  color: '#0ea5e9aa',
  lineWidth: 1.5,
  lineStyle: library.LineStyle.Dashed,
  priceLineVisible: false,
  lastValueVisible: false,
  crosshairMarkerVisible: false,
});

const bbSeries = {
  upper: chart.addSeries(library.LineSeries, {
    color: '#6366f1aa', lineWidth: 1.5, lineStyle: library.LineStyle.Dashed,
    priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  }),
  lower: chart.addSeries(library.LineSeries, {
    color: '#6366f1aa', lineWidth: 1.5, lineStyle: library.LineStyle.Dashed,
    priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  }),
};

let rsiSeries;
let adxSeries;
let selection;
let activeRequest;
let refreshTimer;
let currentRefreshMs = 10_000;
let hoveredTime;
let fullBars = [];
let bars = [];

let analysis = null;
let lastMarkerSignature = '';
let selectedRange;
let lastRangeLineSig = '';
const rangePriceLines = [];
const slopedChannelSeries = [];
const replayPosLines = [];
const replay = {
  active: false,
  playing: false,
  pickStart: false,
  index: 0,
  timer: null,
  initialEquity: 100,
  leverage: 500,
  balance: 100,
  position: null,
  trades: [],
  markers: [],
  patterns: [],
  selectedPatternIdx: 0,
  seenPatternKeys: new Set(),
  patternMarker: null,
  notice: '',
  loadingOlder: false,
  noMoreOlder: false,
};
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

function usesKrakenPrimary() {
  return false;
}

function syncOscillatorPane() {
  const show = oscToggle.checked;
  chartEl.classList.toggle('has-oscillator', show);
  $('osc-legend').hidden = !show;
  if (show && !rsiSeries) {
    rsiSeries = chart.addSeries(library.LineSeries, {
      title: 'RSI',
      color: '#7c3aed',
      lineWidth: 1.8,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: false,
      priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
    }, 1);
    rsiSeries.createPriceLine({ price: 70, color: '#c5475977', lineWidth: 1, lineStyle: library.LineStyle.Dashed, axisLabelVisible: false, title: '70' });
    rsiSeries.createPriceLine({ price: 30, color: '#0a8c7677', lineWidth: 1, lineStyle: library.LineStyle.Dashed, axisLabelVisible: false, title: '30' });
    rsiSeries.createPriceLine({ price: 25, color: '#d9770688', lineWidth: 1, lineStyle: library.LineStyle.Dotted, axisLabelVisible: false, title: 'ADX 25' });
    adxSeries = chart.addSeries(library.LineSeries, {
      title: 'ADX',
      color: '#d97706',
      lineWidth: 1.5,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: false,
      priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
    }, 1);
    const panes = chart.panes();
    if (panes.length >= 2) {
      panes[0].setStretchFactor(0.72);
      panes[1].setStretchFactor(0.28);
    }
    if (analysis) {
      rsiSeries.setData(analysis.rsiPoints);
      adxSeries.setData(analysis.adxPoints);
    }
  } else if (!show && rsiSeries) {
    chart.removeSeries(rsiSeries);
    if (adxSeries) chart.removeSeries(adxSeries);
    if (chart.panes().length > 1) chart.removePane(1);
    chart.panes()[0]?.setStretchFactor(1);
    rsiSeries = undefined;
    adxSeries = undefined;
  }
}

function syncApiKeyUi(needsAttention = false) {
  const source = selection?.source;
  const isOanda = source === 'oanda';
  const showButton = source !== 'demo' && source !== 'biquote';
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
    apiKeyLabel.textContent = 'Twelve Data API Key（僅儲存在本機瀏覽器）';
    apiKeyInput.placeholder = '貼上個人的 Twelve Data API Key';
    oandaEnvInput.hidden = true;
    apiKeyHint.replaceChildren(
      '自動行情依商品使用 Kraken、Twelve Data 或 biquote。需要使用 Twelve Data 個人額度時，可在此填入 API Key。',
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

function formatVolume(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1_000) return Math.round(value).toLocaleString('en-US');
  if (Number.isInteger(value)) return String(value);
  return value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

function displayCandle(candle, time) {
  $('candle-date').textContent = time != null ? formatBarTime(time) : '—';
  for (const field of ['open', 'high', 'low', 'close']) {
    $(field).textContent = valueText(candle?.[field]);
  }
  const key = time != null ? formatBarTime(time) : '';
  const volInfo = key ? analysis?.volByTime.get(key) : undefined;
  const volVal = Number.isFinite(candle?.volume) && candle.volume > 0 ? candle.volume : volInfo?.volume;
  const volRatio = volInfo?.ratio;
  $('vol-val').textContent = Number.isFinite(volVal) && volVal > 0
    ? Number.isFinite(volRatio) ? `${formatVolume(volVal)} (${volRatio.toFixed(1)}×)` : formatVolume(volVal)
    : '—';
  const rsiVal = key ? analysis?.rsiByTime.get(key) : undefined;
  const adxVal = key ? analysis?.adxByTime.get(key) : undefined;
  $('rsi-val').textContent = Number.isFinite(rsiVal) ? rsiVal.toFixed(1) : '—';
  $('adx-val').textContent = Number.isFinite(adxVal) ? adxVal.toFixed(1) : '—';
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

function computeTechnicalAnalysis(data) {
  const n = data.length;
  const upper = new Float64Array(n).fill(NaN);
  const lower = new Float64Array(n).fill(NaN);
  const rsi = new Float64Array(n).fill(NaN);
  const adx = new Float64Array(n).fill(NaN);

  const upperPoints = [];
  const lowerPoints = [];
  const rsiPoints = [];
  const adxPoints = [];
  const rsiByTime = new Map();
  const adxByTime = new Map();
  const volByTime = new Map();

  let volWindowSum = 0;
  for (let i = 0; i < n; i++) {
    const vol = Number(data[i].volume) > 0 ? Number(data[i].volume) : 0;
    const avgPrevVol = i >= 20 ? volWindowSum / 20 : NaN;
    const ratio = avgPrevVol > 0 && vol > 0 ? vol / avgPrevVol : NaN;
    if (vol > 0) volByTime.set(formatBarTime(data[i].time), { volume: vol, ratio });
    volWindowSum += vol;
    if (i >= 20) {
      const dropped = Number(data[i - 20].volume) > 0 ? Number(data[i - 20].volume) : 0;
      volWindowSum -= dropped;
    }
  }

  for (let i = 19; i < n; i++) {
    let sum = 0;
    for (let j = i - 19; j <= i; j++) sum += data[j].close;
    const mean = sum / 20;
    let variance = 0;
    for (let j = i - 19; j <= i; j++) variance += (data[j].close - mean) ** 2;
    const sd = Math.sqrt(variance / 20);
    upper[i] = mean + 2 * sd;
    lower[i] = mean - 2 * sd;
    upperPoints.push({ time: data[i].time, value: upper[i] });
    lowerPoints.push({ time: data[i].time, value: lower[i] });
  }

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < n; i++) {
    const change = data[i].close - data[i - 1].close;
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    if (i <= 14) {
      avgGain += gain;
      avgLoss += loss;
      if (i === 14) {
        avgGain /= 14;
        avgLoss /= 14;
        rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
      }
    } else {
      avgGain = (avgGain * 13 + gain) / 14;
      avgLoss = (avgLoss * 13 + loss) / 14;
      rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    if (Number.isFinite(rsi[i])) {
      rsiPoints.push({ time: data[i].time, value: rsi[i] });
      rsiByTime.set(formatBarTime(data[i].time), rsi[i]);
    }
  }

  const tr = new Float64Array(n);
  const pdm = new Float64Array(n);
  const mdm = new Float64Array(n);
  const dx = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      data[i].high - data[i].low,
      Math.abs(data[i].high - data[i - 1].close),
      Math.abs(data[i].low - data[i - 1].close),
    );
    const upMove = data[i].high - data[i - 1].high;
    const downMove = data[i - 1].low - data[i].low;
    pdm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    mdm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let smoothTR = 0;
  let smoothP = 0;
  let smoothM = 0;
  for (let i = 1; i < n; i++) {
    if (i <= 14) {
      smoothTR += tr[i];
      smoothP += pdm[i];
      smoothM += mdm[i];
      if (i === 14) {
        const pdi = smoothTR ? (100 * smoothP) / smoothTR : 0;
        const mdi = smoothTR ? (100 * smoothM) / smoothTR : 0;
        dx[i] = pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
      }
    } else {
      smoothTR = smoothTR - smoothTR / 14 + tr[i];
      smoothP = smoothP - smoothP / 14 + pdm[i];
      smoothM = smoothM - smoothM / 14 + mdm[i];
      const pdi = smoothTR ? (100 * smoothP) / smoothTR : 0;
      const mdi = smoothTR ? (100 * smoothM) / smoothTR : 0;
      dx[i] = pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
    }
  }

  let adxVal = 0;
  for (let i = 14; i < n; i++) {
    if (i < 28) {
      adxVal += dx[i];
      if (i === 27) {
        adxVal /= 14;
        adx[i] = adxVal;
      }
    } else {
      adxVal = (adxVal * 13 + dx[i]) / 14;
      adx[i] = adxVal;
    }
    if (Number.isFinite(adx[i])) {
      adxPoints.push({ time: data[i].time, value: adx[i] });
      adxByTime.set(formatBarTime(data[i].time), adx[i]);
    }
  }

  const ema200 = computeEma(data, 200);
  function trendPoints(period, multiplier, up, down) {
    const { line, dir } = computeSuperTrendBand(data, period, multiplier);
    return data.flatMap(({ time }, i) => Number.isFinite(line[i])
      ? [{ time, value: line[i], color: dir[i] === 1 ? up : down }]
      : []);
  }
  return {
    upperPoints,
    lowerPoints,
    rsiPoints,
    adxPoints,
    rsiByTime,
    adxByTime,
    volByTime,
    ema200Points: data.map(({ time }, i) => ({ time, value: ema200[i] })),
    stSlowPoints: trendPoints(12, 3, '#0d9488', '#c54759'),
    stMidPoints: trendPoints(11, 2, '#0ea5e9aa', '#e11d48aa'),
  };
}

function getEffectivePlanSlTpPips() {
  const slPips = Number(planPresetInputs.find((input) => input.checked)?.value || 10);
  return { slPips, tpPips: slPips * 3 };
}

function applyAnalysisToChart(incremental = false) {
  if (!bars.length) {
    ema200Series.setData([]);
    stSlowSeries.setData([]);
    stMidSeries.setData([]);
    bbSeries.upper.setData([]);
    bbSeries.lower.setData([]);
    rsiSeries?.setData([]);
    adxSeries?.setData([]);
    candleMarkers.setMarkers([]);
    lastMarkerSignature = '';
    return;
  }

  const precision = quoteDigits[selection.pair];
  const priceFormat = { type: 'price', precision, minMove: 10 ** -precision };
  const stVisible = Boolean(stLinesToggle?.checked);
  ema200Series.applyOptions({ priceFormat, visible: Boolean(ema200Toggle?.checked) });
  stSlowSeries.applyOptions({ priceFormat, visible: stVisible });
  stMidSeries.applyOptions({ priceFormat, visible: stVisible });
  bbSeries.upper.applyOptions({ priceFormat, visible: bbToggle.checked });
  bbSeries.lower.applyOptions({ priceFormat, visible: bbToggle.checked });

  if (incremental) {
    const eLast = analysis.ema200Points.at(-1);
    const stSLast = analysis.stSlowPoints.at(-1);
    const stMLast = analysis.stMidPoints.at(-1);
    const uLast = analysis.upperPoints.at(-1);
    const lLast = analysis.lowerPoints.at(-1);
    const rLast = analysis.rsiPoints.at(-1);
    const aLast = analysis.adxPoints.at(-1);
    if (eLast) ema200Series.update(eLast);
    if (stSLast) stSlowSeries.update(stSLast);
    if (stMLast) stMidSeries.update(stMLast);
    if (uLast) bbSeries.upper.update(uLast);
    if (lLast) bbSeries.lower.update(lLast);
    if (rLast && rsiSeries) rsiSeries.update(rLast);
    if (aLast && adxSeries) adxSeries.update(aLast);
  } else {
    ema200Series.setData(analysis.ema200Points ?? []);
    stSlowSeries.setData(analysis.stSlowPoints ?? []);
    stMidSeries.setData(analysis.stMidPoints ?? []);
    bbSeries.upper.setData(analysis.upperPoints);
    bbSeries.lower.setData(analysis.lowerPoints);
    rsiSeries?.setData(analysis.rsiPoints);
    adxSeries?.setData(analysis.adxPoints);
  }

  const combinedMarkers = (replay.active
    ? [
        ...replay.markers.filter((m) => m && m.time != null && compareTime(m.time, bars.at(-1).time) <= 0),
        ...(!replay.pickStart && replay.patternMarker && replay.patternMarker.time != null && compareTime(replay.patternMarker.time, bars.at(-1).time) <= 0 ? [replay.patternMarker] : []),
      ].sort((a, b) => compareTime(a.time, b.time))
    : [])
    .filter((m) => m && m.time != null);
  const sig = `${replay.active ? 'R' : 'L'}:${combinedMarkers.length}:${combinedMarkers.at(-1)?.time ?? ''}:${combinedMarkers.at(-1)?.text ?? ''}:${replay.patternMarker?.time ?? ''}:${replay.patternMarker?.text ?? ''}`;
  if (sig !== lastMarkerSignature) {
    candleMarkers.setMarkers(combinedMarkers);
    lastMarkerSignature = sig;
  }

}

const defaultVisibleBars = 50;

function getDefaultVisibleBars() {
  const defaultCount = intervalMeta[selection?.interval]?.visibleBars ?? defaultVisibleBars;
  if (!zoomInBtn) return defaultCount;
  const plotWidth = chart.timeScale().width();
  return Math.min(defaultCount, Math.max(24, Math.floor(plotWidth / 8)));
}

function resetView() {
  const visibleCount = getDefaultVisibleBars();
  if (bars.length > visibleCount) {
    chart.timeScale().setVisibleLogicalRange({
      from: bars.length - visibleCount,
      to: bars.length + 3,
    });
  } else {
    chart.timeScale().fitContent();
  }
}

if (zoomInBtn && zoomOutBtn) {
  const scale = chart.timeScale();
  const minSpan = 10;
  const maxSpan = 180;

  function updateZoomButtons(range) {
    const span = range ? range.to - range.from : 0;
    zoomInBtn.disabled = !span || span <= minSpan + 0.1;
    zoomOutBtn.disabled = !span || span >= maxSpan - 0.1;
  }

  function zoomChart(factor) {
    const range = scale.getVisibleLogicalRange();
    if (!range) return;
    const span = Math.max(minSpan, Math.min(maxSpan, (range.to - range.from) * factor));
    scale.setVisibleLogicalRange({ from: range.to - span, to: range.to });
  }

  scale.subscribeVisibleLogicalRangeChange(updateZoomButtons);
  zoomInBtn.addEventListener('click', () => zoomChart(0.75));
  zoomOutBtn.addEventListener('click', () => zoomChart(1 / 0.75));
}

const orderPlanLines = [];
let lastOrderPlanLineSig = '';

function pipValuePerLotUsd(pair, price) {
  const pip = pipSizes[pair] ?? 0.0001;
  if (specialInstruments[pair]) return specialInstruments[pair].units * pip;
  if (pair === 'XAU/USD') return 100 * pip;
  if (pair === 'XAG/USD') return 5_000 * pip;
  if (pair.endsWith('/USD')) return 100_000 * pip;
  if (pair.startsWith('USD/')) return (100_000 * pip) / price;
  const baseUsd = indicativeCrossBaseUsd[pair];
  return 100_000 * pip * (baseUsd ? baseUsd / price : 1.27);
}

function marginPerLotUsd(pair, price, leverage) {
  if (specialInstruments[pair]) return (specialInstruments[pair].units * price) / leverage;
  if (pair === 'XAU/USD') return (100 * price) / leverage;
  if (pair === 'XAG/USD') return (5_000 * price) / leverage;
  if (pair.endsWith('/USD')) return (100_000 * price) / leverage;
  if (pair.startsWith('USD/')) return 100_000 / leverage;
  return (100_000 * (indicativeCrossBaseUsd[pair] ?? 1.08)) / leverage;
}

function clearOrderPlanLines() {
  for (const line of orderPlanLines.splice(0)) candles.removePriceLine(line);
  lastOrderPlanLineSig = '';
}

function formatPlanPct(pct) {
  return Math.abs(pct - Math.round(pct)) < 0.05 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`;
}

function syncOrderPlanLines(plan) {
  if (!plan || !planLinesToggle?.checked || !bars.length) {
    clearOrderPlanLines();
    return;
  }
  const sig = `${selection.pair}:${plan.dir}:${plan.isCustom ? plan.entryPrice.toFixed(6) : 'live'}:${plan.slPrice.toFixed(6)}:${plan.tpPrice.toFixed(6)}:${plan.riskPctText}:${plan.rewardPctText}`;
  if (sig === lastOrderPlanLineSig && orderPlanLines.length) return;
  clearOrderPlanLines();
  if (plan.isCustom) {
    orderPlanLines.push(
      candles.createPriceLine({
        price: plan.entryPrice,
        title: `進場 ${valueText(plan.entryPrice)}`,
        color: '#245bc0',
        lineWidth: 1,
        lineStyle: library.LineStyle.Dashed,
      }),
    );
  }
  orderPlanLines.push(
    candles.createPriceLine({
      price: plan.slPrice,
      title: `SL −${plan.riskPctText}`,
      color: '#b53247',
      lineWidth: 2,
      lineStyle: library.LineStyle.Solid,
    }),
    candles.createPriceLine({
      price: plan.tpPrice,
      title: `TP +${plan.rewardPctText}`,
      color: '#087a67',
      lineWidth: 2,
      lineStyle: library.LineStyle.Solid,
    }),
  );
  lastOrderPlanLineSig = sig;
}

function updateOrderPlan() {
  const current = bars.at(-1);
  const livePrice = current && Number.isFinite(current.close) && current.close > 0 ? current.close : null;
  const rawInput = planEntryInput.value.trim();
  const hasInput = rawInput !== '';
  const customPrice = hasInput ? Number(rawInput) : null;
  const validCustom = hasInput && Number.isFinite(customPrice) && customPrice > 0;
  planEntryInput.placeholder = livePrice ? valueText(livePrice) : '跟隨現價';
  planEntryInput.dataset.custom = String(validCustom);
  planLockBtn.disabled = !livePrice;
  planLiveBtn.hidden = !hasInput;
  $('plan-entry').textContent = livePrice ? valueText(livePrice) : '—';

  const { slPips, tpPips } = getEffectivePlanSlTpPips();
  const price = hasInput ? (validCustom ? customPrice : null) : livePrice;
  if (!price || !selection) {
    for (const id of ['plan-lots', 'plan-sl', 'plan-tp', 'plan-margin']) {
      $(id).textContent = '—';
    }
    $('plan-margin').removeAttribute('data-tone');
    clearOrderPlanLines();
    return;
  }

  const pair = selection.pair;
  const dir = planDirInputs.find((input) => input.checked)?.value === 'sell' ? 'sell' : 'buy';
  const equityUsd = 100;
  const leverage = 500;
  const targetRiskUsd = equityUsd * 0.05;
  const pip = pipSizes[pair] ?? 0.0001;
  const pipVal = pipValuePerLotUsd(pair, price);
  const lots = Math.max(0.01, Math.round((targetRiskUsd / (slPips * pipVal)) * 100) / 100);
  const slDelta = slPips * pip;
  const tpDelta = tpPips * pip;
  const slPrice = dir === 'buy' ? price - slDelta : price + slDelta;
  const tpPrice = dir === 'buy' ? price + tpDelta : price - tpDelta;
  const riskUsd = lots * slPips * pipVal;
  const rewardUsd = lots * tpPips * pipVal;
  const riskPctText = formatPlanPct((riskUsd / equityUsd) * 100);
  const rewardPctText = formatPlanPct((rewardUsd / equityUsd) * 100);
  const marginUsd = lots * marginPerLotUsd(pair, price, leverage);

  $('plan-lots').textContent = `${lots.toFixed(2)} 手`;
  $('plan-sl').textContent = `${valueText(slPrice)}（−${riskPctText} · −$${riskUsd.toFixed(2)}）`;
  $('plan-tp').textContent = `${valueText(tpPrice)}（+${rewardPctText} · +$${rewardUsd.toFixed(2)}）`;
  const marginEl = $('plan-margin');
  if (marginUsd > equityUsd) {
    marginEl.textContent = `~$${marginUsd.toFixed(2)}（超過 100u 押金）`;
    marginEl.dataset.tone = 'warn';
  } else {
    marginEl.textContent = `~$${marginUsd.toFixed(2)}`;
    marginEl.removeAttribute('data-tone');
  }

  syncOrderPlanLines({ dir, entryPrice: price, isCustom: validCustom, slPrice, tpPrice, riskPctText, rewardPctText });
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
  $('date-range').textContent = `${formatBarTime(bars[0].time)} 至 ${formatBarTime(current.time)}（共 ${bars.length} 根）`;
  updateOrderPlan();
}

function drawVisibleBars(visibleData, keepView = false) {
  const firstDraw = bars.length === 0;
  bars = visibleData;
  const precision = quoteDigits[selection.pair];
  const priceFormat = { type: 'price', precision, minMove: 10 ** -precision };
  candles.applyOptions({ priceFormat });
  candles.setData(bars);
  syncRangeLines();
  for (const mean of means) {
    mean.series.applyOptions({ priceFormat, visible: mean.toggle.checked });
    mean.series.setData(movingAverage(bars, mean.window));
  }
  analysis = computeTechnicalAnalysis(bars);
  applyAnalysisToChart(false);
  if (firstDraw && !keepView) resetView();
  updateSummaryHeader();
  $('reset').disabled = !bars.length;
}

function clearRangeLines() {
  for (const line of rangePriceLines.splice(0)) candles.removePriceLine(line);
  for (const series of slopedChannelSeries.splice(0)) chart.removeSeries(series);
  lastRangeLineSig = '';
}

function syncRangeLines() {
  const activeRange = replay.active
    ? (!replay.pickStart && replayDetectToggle.checked ? (replay.patterns[replay.selectedPatternIdx] ?? null) : null)
    : selectedRange;
  if (!activeRange || !bars.length) {
    clearRangeLines();
    return;
  }

  const { channel, guideLines } = activeRange;
  const sig = [
    activeRange.kind ?? '',
    Number(activeRange.upper).toFixed(6),
    Number(activeRange.lower).toFixed(6),
    channel ? `${channel.startTime}:${channel.endTime}:${Number(channel.upper).toFixed(6)}:${Number(channel.lower).toFixed(6)}` : 'box',
    Array.isArray(guideLines) ? guideLines.map((g) => `${g.title}:${Number(g.price).toFixed(6)}`).join(',') : '',
  ].join('|');
  if (sig === lastRangeLineSig && (rangePriceLines.length || slopedChannelSeries.length)) return;
  clearRangeLines();

  if (channel) {
    for (const [edge, color] of [['upper', '#0f766e'], ['lower', '#a8681c']]) {
      const series = chart.addSeries(library.LineSeries, {
        color, lineWidth: 2, lineStyle: library.LineStyle.Dashed,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      });
      series.setData([
        { time: channel.startTime, value: channel[edge] },
        { time: channel.endTime, value: activeRange[edge] },
      ]);
      slopedChannelSeries.push(series);
    }
    if (Array.isArray(guideLines)) {
      for (const { price, title, color } of guideLines) {
        rangePriceLines.push(candles.createPriceLine({
          price, title, color, lineWidth: 1, lineStyle: library.LineStyle.Dotted,
        }));
      }
    }
    lastRangeLineSig = sig;
    return;
  }

  for (const [price, title] of [[activeRange.upper, '盤整上緣'], [activeRange.lower, '盤整下緣']]) {
    rangePriceLines.push(candles.createPriceLine({
      price, title, color: '#0f766e', lineWidth: 2, lineStyle: library.LineStyle.Dashed,
    }));
  }
  lastRangeLineSig = sig;
}

function renderBars(data) {
  fullBars = data;
  replayToggle.disabled = false;
  if (replay.active) {
    replay.index = Math.min(Math.max(replay.index, Math.min(30, fullBars.length)), fullBars.length);
    drawVisibleBars(fullBars.slice(0, replay.index), true);
    updateReplayUi();
  } else {
    drawVisibleBars(fullBars, false);
  }
}

function applyIncrementalBars(incomingBars) {
  if (!fullBars.length) {
    renderBars(incomingBars);
    return;
  }
  let changed = false;
  let appended = false;
  for (const bar of incomingBars) {
    const last = fullBars.at(-1);
    const cmp = compareTime(bar.time, last.time);
    if (cmp < 0) continue;
    if (cmp === 0) {
      fullBars[fullBars.length - 1] = bar;
    } else {
      fullBars.push(bar);
      appended = true;
    }
    if (!replay.active) {
      candles.update(bar);
      for (const mean of means) {
        if (fullBars.length >= mean.window) {
          let sum = 0;
          for (let i = fullBars.length - mean.window; i < fullBars.length; i++) sum += fullBars[i].close;
          mean.series.update({ time: bar.time, value: sum / mean.window });
        }
      }
    }
    changed = true;
  }
  if (!changed) return;
  replayToggle.disabled = false;
  if (replay.active) {
    updateReplayUi();
    return;
  }
  bars = fullBars;
  analysis = computeTechnicalAnalysis(bars);
  applyAnalysisToChart(!appended);
  updateSummaryHeader();
}

function replayMinIndex() {
  return Math.min(30, Math.max(1, fullBars.length - 1));
}

function stopReplayPlay() {
  if (replay.timer) {
    clearInterval(replay.timer);
    replay.timer = null;
  }
  replay.playing = false;
  replayPlayBtn.textContent = '▶ 播放';
}

function clearReplayPosLines() {
  for (const line of replayPosLines.splice(0)) candles.removePriceLine(line);
}

function syncReplayPosLines() {
  clearReplayPosLines();
  if (!replay.active || !replay.position || !bars.length) return;
  const pos = replay.position;
  replayPosLines.push(
    candles.createPriceLine({
      price: pos.entry,
      title: `模擬${pos.dir === 1 ? '多' : '空'} ${pos.lots.toFixed(2)}手`,
      color: '#245bc0',
      lineWidth: 1,
      lineStyle: library.LineStyle.Dashed,
    }),
  );
  if (Number.isFinite(pos.slPrice)) {
    replayPosLines.push(
      candles.createPriceLine({
        price: pos.slPrice,
        title: `持倉SL`,
        color: '#b53247',
        lineWidth: 2,
        lineStyle: library.LineStyle.Dotted,
      }),
    );
  }
  if (Number.isFinite(pos.tpPrice)) {
    replayPosLines.push(
      candles.createPriceLine({
        price: pos.tpPrice,
        title: `持倉TP`,
        color: '#087a67',
        lineWidth: 2,
        lineStyle: library.LineStyle.Dotted,
      }),
    );
  }
}

function calcSuggestedReplayLots() {
  const bar = bars.at(-1);
  if (!bar || !selection || replay.balance <= 0) return 0.01;
  const { slPips } = getEffectivePlanSlTpPips();
  const pipVal = pipValuePerLotUsd(selection.pair, bar.close);
  const targetRisk = replay.balance * 0.05;
  const maxByMargin = Math.floor((replay.balance / marginPerLotUsd(selection.pair, bar.close, replay.leverage)) * 100) / 100;
  const ideal = Math.max(0.01, Math.round((targetRisk / (slPips * pipVal)) * 100) / 100);
  return maxByMargin >= 0.01 ? Math.min(ideal, maxByMargin) : 0.01;
}

function applySuggestedReplayLots() {
  simLotsInput.value = calcSuggestedReplayLots().toFixed(2);
}

function formatPips(value) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)} pips`;
}

function formatUsdSigned(value) {
  if (!Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : (value < 0 ? '−' : '');
  return `${sign}$${Math.abs(value).toFixed(2)}`;
}

function updateReplayUi() {
  replayBar.hidden = !replay.active;
  replayToggle.dataset.active = String(replay.active);
  replayToggle.textContent = replay.active ? '覆盤中' : '歷史覆盤';
  if (!replay.active || !fullBars.length) return;

  const minIdx = replayMinIndex();
  const maxIdx = fullBars.length;
  replaySlider.min = String(minIdx);
  replaySlider.max = String(maxIdx);
  replaySlider.value = String(replay.index);
  const currentBar = bars.at(-1);
  $('replay-progress').textContent = currentBar
    ? `${formatBarTime(currentBar.time)} · 第 ${replay.index} / ${maxIdx} 根`
    : '—';
  replayPrevBtn.disabled = replay.index <= minIdx && (replay.noMoreOlder || replay.loadingOlder);
  replayNextBtn.disabled = replay.index >= maxIdx;
  replayPlayBtn.disabled = replay.index >= maxIdx && !replay.playing;
  replayPlayBtn.textContent = replay.playing ? '⏸ 暫停' : '▶ 播放';
  replayPickBtn.dataset.active = String(replay.pickStart);
  replayPickBtn.textContent = replay.pickStart ? '請點擊圖上任一 K 線…' : '點圖選起點';
  replayMoreBtn.disabled = replay.loadingOlder || replay.noMoreOlder;
  replayMoreBtn.textContent = replay.loadingOlder ? '抓取中…' : (replay.noMoreOlder ? '已達最早資料' : '＋抓更早 K 棒');

  const pipSize = pipSizes[selection.pair] ?? 0.0001;
  const spread = proTradeCost(pipSize, selection.pair);
  const posEl = $('replay-pos');
  let floatUsd = 0;
  let usedMargin = 0;
  if (replay.position && currentBar) {
    const pos = replay.position;
    const raw = pos.dir === 1 ? currentBar.close - pos.entry : pos.entry - currentBar.close;
    const floatPips = (raw - spread) / pipSize;
    floatUsd = floatPips * pipValuePerLotUsd(selection.pair, currentBar.close) * pos.lots;
    usedMargin = pos.marginUsd;
    const sideText = pos.dir === 1 ? '多單' : '空單';
    const sltpText = Number.isFinite(pos.slPrice) && Number.isFinite(pos.tpPrice)
      ? ` · SL ${valueText(pos.slPrice)} / TP ${valueText(pos.tpPrice)}`
      : '';
    posEl.innerHTML = `持倉 ${pos.lots.toFixed(2)}手 ${sideText} @ ${valueText(pos.entry)}${sltpText} · 浮動 <b data-tone="${floatUsd >= 0 ? 'good' : 'bad'}">${formatUsdSigned(floatUsd)}</b>（${formatPips(floatPips)}）`;
    simCloseBtn.disabled = false;
  } else {
    posEl.textContent = '空手';
    simCloseBtn.disabled = true;
  }

  const equity = Math.max(0, replay.balance + floatUsd);
  const freeMargin = Math.max(0, equity - usedMargin);
  const retPct = ((equity - replay.initialEquity) / replay.initialEquity) * 100;
  const eqTone = equity > replay.initialEquity + 0.005 ? 'good' : (equity < replay.initialEquity - 0.005 ? 'bad' : '');

  const eqEl = $('replay-equity');
  eqEl.textContent = `${equity.toFixed(2)}u`;
  if (eqTone) eqEl.dataset.tone = eqTone;
  else eqEl.removeAttribute('data-tone');

  const retEl = $('replay-ret');
  retEl.textContent = `(${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}%)`;
  if (eqTone) retEl.dataset.tone = eqTone;
  else retEl.removeAttribute('data-tone');

  $('replay-balance').textContent = `${replay.balance.toFixed(2)}u`;
  $('replay-margin').textContent = `${usedMargin.toFixed(2)}u`;
  $('replay-free').textContent = `${freeMargin.toFixed(2)}u`;

  simBuyBtn.disabled = !currentBar || replay.position?.dir === 1 || replay.balance <= 0;
  simSellBtn.disabled = !currentBar || replay.position?.dir === -1 || replay.balance <= 0;

  const totalUsd = replay.trades.reduce((acc, t) => acc + t.pnlUsd, 0);
  const wins = replay.trades.filter((t) => t.pnlUsd > 0).length;
  const wrText = replay.trades.length ? ` · 勝率 ${((wins / replay.trades.length) * 100).toFixed(0)}%` : '';
  const tone = replay.trades.length ? (totalUsd >= 0 ? 'good' : 'bad') : '';
  $('replay-pnl').innerHTML = `累計 <b${tone ? ` data-tone="${tone}"` : ''}>${formatUsdSigned(totalUsd)}</b>（${replay.trades.length} 筆${wrText}）`;

  const noticeEl = $('replay-notice');
  noticeEl.hidden = !replay.notice;
  noticeEl.textContent = replay.notice;
}

function settleReplayPosition(exitPrice, exitTime, reason) {
  if (!replay.position) return;
  const pos = replay.position;
  const pipSize = pipSizes[selection.pair] ?? 0.0001;
  const spread = proTradeCost(pipSize, selection.pair);
  const raw = pos.dir === 1 ? exitPrice - pos.entry : pos.entry - exitPrice;
  const pips = (raw - spread) / pipSize;
  const pnlUsd = pips * pipValuePerLotUsd(selection.pair, exitPrice) * pos.lots;
  replay.balance = Math.max(0, replay.balance + pnlUsd);
  replay.trades.push({
    dir: pos.dir,
    entryTime: pos.entryTime,
    entry: pos.entry,
    exitTime,
    exit: exitPrice,
    lots: pos.lots,
    pips,
    pnlUsd,
    reason,
  });
  const labelPrefix = reason === '手動平倉' ? '平' : reason;
  replay.markers.push({
    time: exitTime,
    position: pos.dir === 1 ? 'aboveBar' : 'belowBar',
    color: pnlUsd >= 0 ? '#087a67' : '#b53247',
    shape: 'square',
    text: `${labelPrefix}${pnlUsd >= 0 ? '+' : '-'}$${Math.abs(pnlUsd).toFixed(1)}`,
  });
  replay.position = null;
  clearReplayPosLines();
  if (reason === '爆倉') {
    replay.notice = '已達 1:500 保證金強平（20%），帳戶爆倉！可按「重置 100u」重新開始';
    stopReplayPlay();
  } else if (reason === '止盈' || reason === '止損') {
    replay.notice = `觸發${reason} @ ${valueText(exitPrice)}（${formatUsdSigned(pnlUsd)}）`;
  }
}

function evaluateReplayBarPosition(bar) {
  if (!replay.position || !bar) return false;
  const pos = replay.position;
  const pipSize = pipSizes[selection.pair] ?? 0.0001;
  const spread = proTradeCost(pipSize, selection.pair);
  const pipVal = pipValuePerLotUsd(selection.pair, bar.close);

  // 1:500 Stop-out check at 20% margin level
  const worstPrice = pos.dir === 1 ? bar.low : bar.high;
  const worstRaw = pos.dir === 1 ? worstPrice - pos.entry : pos.entry - worstPrice;
  const worstUsd = ((worstRaw - spread) / pipSize) * pipVal * pos.lots;
  const stopOutLevel = pos.marginUsd * 0.2;
  if (replay.balance + worstUsd <= stopOutLevel) {
    const maxLossUsd = Math.max(0, replay.balance - stopOutLevel);
    const maxLossPriceMove = (maxLossUsd / (pipVal * pos.lots)) * pipSize + spread;
    const liqPrice = pos.dir === 1
      ? Math.max(bar.low, pos.entry - maxLossPriceMove)
      : Math.min(bar.high, pos.entry + maxLossPriceMove);
    settleReplayPosition(liqPrice, bar.time, '爆倉');
    return true;
  }

  if (Number.isFinite(pos.slPrice) && Number.isFinite(pos.tpPrice)) {
    if (pos.dir === 1) {
      if (bar.low <= pos.slPrice) { settleReplayPosition(pos.slPrice, bar.time, '止損'); return true; }
      if (bar.high >= pos.tpPrice) { settleReplayPosition(pos.tpPrice, bar.time, '止盈'); return true; }
    } else {
      if (bar.high >= pos.slPrice) { settleReplayPosition(pos.slPrice, bar.time, '止損'); return true; }
      if (bar.low <= pos.tpPrice) { settleReplayPosition(pos.tpPrice, bar.time, '止盈'); return true; }
    }
  }
  return false;
}

function generateEarlierDemoBars(pair, interval, oldestBar, count = 200) {
  const meta = intervalMeta[interval];
  let close = oldestBar.open;
  let seed = Math.abs(Math.round(close * 10_000) + (typeof oldestBar.time === 'number' ? oldestBar.time : Date.parse(oldestBar.time) / 1_000)) % 2_147_483_646 || 1;
  const next = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const older = [];
  if (meta.intraday) {
    const step = meta.stepSec;
    const scale = Math.sqrt(step / 86_400);
    let cursor = oldestBar.time - step;
    while (older.length < count) {
      if (!isFxBarClosed(cursor, interval, pair)) {
        const barClose = close;
        const barOpen = barClose / (1 + (next() - 0.5) * 0.018 * scale);
        const high = Math.max(barOpen, barClose) * (1 + next() * 0.003 * scale);
        const low = Math.min(barOpen, barClose) * (1 - next() * 0.003 * scale);
        const volume = Math.round(220 + next() * 240 + (next() > 0.84 ? 420 + next() * 360 : 0));
        older.push({ time: cursor, open: barOpen, high, low, close: barClose, volume });
        close = barOpen;
      }
      cursor -= step;
    }
  } else {
    const cursor = new Date(`${oldestBar.time}T00:00:00Z`);
    while (older.length < count) {
      cursor.setUTCDate(cursor.getUTCDate() - 1);
      if (cryptoInstruments[pair] || (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6)) {
        const time = cursor.toISOString().slice(0, 10);
        const barClose = close;
        const barOpen = barClose / (1 + (next() - 0.5) * 0.018);
        const high = Math.max(barOpen, barClose) * (1 + next() * 0.003);
        const low = Math.min(barOpen, barClose) * (1 - next() * 0.003);
        const volume = Math.round(220 + next() * 240 + (next() > 0.84 ? 420 + next() * 360 : 0));
        older.push({ time, open: barOpen, high, low, close: barClose, volume });
        close = barOpen;
      }
    }
  }
  return older.reverse();
}

function krakenSlotKey(sec, interval) {
  const meta = intervalMeta[interval];
  return meta.intraday ? sec : new Date(sec * 1_000).toISOString().slice(0, 10);
}

function findPrevOpenEndSec(endSec, stepSec, interval) {
  let cursor = Math.floor(endSec / stepSec) * stepSec;
  const maxSteps = Math.ceil((80 * 3_600) / stepSec);
  for (let i = 0; i < maxSteps; i++) {
    const slotSec = cursor - stepSec;
    if (!isFxBarClosed(krakenSlotKey(slotSec, interval), interval)) return cursor;
    cursor = slotSec;
  }
  return cursor;
}

function stepBackOpenSec(endSec, openBarCount, stepSec, interval) {
  let cursor = Math.floor(endSec / stepSec) * stepSec;
  let openFound = 0;
  const maxSteps = openBarCount + Math.ceil((160 * 3_600) / stepSec);
  for (let i = 0; i < maxSteps && openFound < openBarCount; i++) {
    cursor -= stepSec;
    if (!isFxBarClosed(krakenSlotKey(cursor, interval), interval)) openFound++;
  }
  return cursor;
}

async function fetchKrakenTradeChunk(krakenPair, interval, startSec, endSec, callBudget, signal) {
  const meta = intervalMeta[interval];
  const stepSec = meta.intraday ? meta.stepSec : 86_400;
  let cursorNs = BigInt(Math.max(0, Math.floor(startSec))) * 1_000_000_000n;
  const buckets = new Map();
  let calls = 0;
  let completed = false;
  let rateLimited = false;

  while (calls < callBudget) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    calls++;
    const url = new URL('https://api.kraken.com/0/public/Trades');
    url.search = new URLSearchParams({
      pair: krakenPair,
      since: cursorNs.toString(),
      count: '1000',
    });
    const response = await fetch(url, { signal });
    if (!response.ok) {
      if (response.status === 429) rateLimited = true;
      break;
    }
    const payload = await response.json().catch(() => null);
    if (Array.isArray(payload?.error) && payload.error.length) {
      if (payload.error.some((e) => /Too many requests|Rate limit/i.test(String(e)))) {
        rateLimited = true;
      }
      break;
    }
    const resultKey = Object.keys(payload?.result || {}).find((key) => key !== 'last');
    const rows = resultKey ? payload.result[resultKey] : null;
    if (!Array.isArray(rows) || !rows.length) {
      completed = true;
      break;
    }

    let reachedEnd = false;
    for (const row of rows) {
      const price = Number(row[0]);
      const vol = Number(row[1]);
      const ts = Number(row[2]);
      if (!Number.isFinite(price) || !Number.isFinite(ts) || price <= 0) continue;
      if (ts >= endSec) {
        reachedEnd = true;
        break;
      }
      if (ts < startSec) continue;
      const time = meta.intraday
        ? Math.floor(ts / stepSec) * stepSec
        : new Date(ts * 1_000).toISOString().slice(0, 10);
      if (isFxBarClosed(time, interval)) continue;
      const existing = buckets.get(time);
      const safeVol = Number.isFinite(vol) && vol > 0 ? vol : 0;
      if (existing) {
        existing.high = Math.max(existing.high, price);
        existing.low = Math.min(existing.low, price);
        existing.close = price;
        existing.volume += safeVol;
      } else {
        buckets.set(time, { time, open: price, high: price, low: price, close: price, volume: safeVol });
      }
    }

    if (reachedEnd || rows.length < 1000) {
      completed = true;
      break;
    }
    const lastStr = payload?.result?.last;
    if (!lastStr) break;
    const nextNs = BigInt(lastStr);
    if (nextNs <= cursorNs) {
      completed = true;
      break;
    }
    cursorNs = nextNs;
  }

  return { buckets, calls, completed, rateLimited };
}

async function fetchKrakenOlderBars(pair, interval, oldestBar, { maxCalls = 8, targetBars = 240, signal } = {}) {
  const krakenPair = krakenPairs[pair];
  if (!krakenPair || !oldestBar) return [];
  const meta = intervalMeta[interval];
  const stepSec = meta.intraday ? meta.stepSec : 86_400;
  const oldestSec = typeof oldestBar.time === 'number'
    ? oldestBar.time
    : Math.floor(Date.parse(`${oldestBar.time}T00:00:00Z`) / 1_000);

  const initialChunkMap = { '1m': 60, '3m': 40, '5m': 36, '15m': 24, '30m': 24, '1h': 24, '4h': 18, '1d': 14 };
  let chunkBars = initialChunkMap[interval] ?? 36;
  const maxChunkBars = Math.max(chunkBars * 4, 96);

  const collected = new Map();
  let chunkEnd = findPrevOpenEndSec(oldestSec, stepSec, interval);
  let callsUsed = 0;
  let emptyChunks = 0;

  while (callsUsed < maxCalls && collected.size < targetBars && emptyChunks < 2) {
    const remainingCalls = maxCalls - callsUsed;
    let chunkStart = stepBackOpenSec(chunkEnd, chunkBars, stepSec, interval);
    let res = await fetchKrakenTradeChunk(krakenPair, interval, chunkStart, chunkEnd, remainingCalls, signal);
    callsUsed += res.calls;

    // If the very first chunk was too dense to finish within remainingCalls, retry once with a smaller contiguous slice.
    if (!res.completed && !res.rateLimited && collected.size === 0 && chunkBars > 8) {
      const retryBars = Math.max(6, Math.floor(chunkBars / 3));
      chunkStart = stepBackOpenSec(chunkEnd, retryBars, stepSec, interval);
      res = await fetchKrakenTradeChunk(krakenPair, interval, chunkStart, chunkEnd, 4, signal);
      callsUsed += res.calls;
      chunkBars = retryBars;
    }

    if (!res.completed) break;

    if (res.buckets.size === 0) {
      emptyChunks++;
    } else {
      emptyChunks = 0;
      for (const [time, bar] of res.buckets) {
        if (compareTime(time, oldestBar.time) < 0 && !collected.has(time)) {
          collected.set(time, sanitizeKrakenBar(bar, interval));
        }
      }
    }

    chunkEnd = findPrevOpenEndSec(chunkStart, stepSec, interval);
    if (res.rateLimited) break;
    if (res.calls <= 1) chunkBars = Math.min(maxChunkBars, Math.round(chunkBars * 1.8));
    else if (res.calls >= 4) chunkBars = Math.max(12, Math.floor(chunkBars * 0.6));
  }

  return [...collected.values()].sort((a, b) => compareTime(a.time, b.time));
}

const gainsPairIndices = {
  'EUR/USD': 21,
  'USD/JPY': 22,
  'GBP/USD': 23,
  'USD/CHF': 24,
  'AUD/USD': 25,
  'USD/CAD': 26,
  'NZD/USD': 27,
  'EUR/GBP': 30,
  'XAU/USD': 90,
  'XAG/USD': 91,
  'USD/SGD': 93,
  'USD/MXN': 98,
};
const gainsResByInterval = {
  '1m': '1', '3m': '3', '5m': '5', '15m': '15',
  '30m': '30', '1h': '60', '4h': '240', '1d': '1440',
};
const okxSpotIndexIds = {
  'USD/HKD': 'USD-HKD',
  'XAU/USD': 'XAU-USD',
  'XAG/USD': 'XAG-USD',
  'AUD/USD': 'AUD-USD',
  'EUR/USD': 'EUR-USD',
  'USD/JPY': 'USD-JPY',
};
const okxBarByInterval = {
  '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m',
  '30m': '30m', '1h': '1H', '4h': '4H', '1d': '1Dutc',
};
const gateMetalIndexIds = { 'XAU/USD': 'index_XAU_USDT', 'XAG/USD': 'index_XAG_USDT' };

async function fetchGainsRawTable(pairIdx, fromSec, toSec, resStr, signal) {
  const url = `https://backend-pricing.eu.gains.trade/charts/${pairIdx}/${Math.max(0, Math.floor(fromSec))}/${Math.max(1, Math.floor(toSec))}/${resStr}`;
  const response = await fetch(url, { signal });
  if (!response.ok) return [];
  const payload = await response.json().catch(() => null);
  return Array.isArray(payload?.table) ? payload.table : [];
}

async function fetchGainsOlderBars(pair, interval, oldestBar, { targetBars = 900, signal } = {}) {
  const resStr = gainsResByInterval[interval];
  const isUsdSekCross = pair === 'USD/SEK';
  const directIdx = gainsPairIndices[pair];
  if (!resStr || (!isUsdSekCross && directIdx == null) || !oldestBar) return [];

  const meta = intervalMeta[interval];
  const stepSec = meta.intraday ? meta.stepSec : 86_400;
  const oldestSec = typeof oldestBar.time === 'number'
    ? oldestBar.time
    : Math.floor(Date.parse(`${oldestBar.time}T00:00:00Z`) / 1_000);

  const endSec = meta.intraday ? findPrevOpenEndSec(oldestSec, stepSec, interval) - 1 : (oldestSec - 86_400);
  // Add 45% calendar buffer so weekends inside multi-week windows still yield >= targetBars open candles
  const spanBars = Math.max(240, Math.ceil(targetBars * 1.45));
  const startSec = Math.max(0, endSec - spanBars * stepSec);

  let rawRows = [];
  if (isUsdSekCross) {
    // Exact triangular FX identity: USD/SEK = (EUR/SEK [94]) / (EUR/USD [21])
    const [sekTable, usdTable] = await Promise.all([
      fetchGainsRawTable(94, startSec, endSec, resStr, signal),
      fetchGainsRawTable(21, startSec, endSec, resStr, signal),
    ]);
    if (!sekTable.length || !usdTable.length) return [];
    const usdByTime = new Map();
    for (const u of usdTable) {
      if (Number.isFinite(u?.time) && u.open > 0 && u.close > 0) usdByTime.set(u.time, u);
    }
    for (const s of sekTable) {
      const u = usdByTime.get(s?.time);
      if (!u || !(s.open > 0 && s.close > 0 && s.high >= s.low)) continue;
      const open = s.open / u.open;
      const close = s.close / u.close;
      const midU = (u.open + u.close) / 2;
      const high = Math.max(open, close, s.high / midU);
      const low = Math.min(open, close, s.low / midU);
      rawRows.push({ time: s.time, open, high, low, close });
    }
  } else {
    rawRows = await fetchGainsRawTable(directIdx, startSec, endSec, resStr, signal);
  }

  if (!rawRows.length) return [];
  const byTime = new Map();
  for (const row of rawRows) {
    const tsMs = Number(row?.time);
    const open = Number(row?.open);
    const high = Number(row?.high);
    const low = Number(row?.low);
    const close = Number(row?.close);
    if (!Number.isFinite(tsMs) || ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0) || high < low) continue;
    const tsSec = Math.floor(tsMs / 1_000);
    const time = meta.intraday
      ? Math.floor(tsSec / stepSec) * stepSec
      : new Date(tsMs).toISOString().slice(0, 10);
    if (isFxBarClosed(time, interval)) continue;
    if (compareTime(time, oldestBar.time) < 0) {
      byTime.set(time, { time, open, high, low, close, volume: 0 });
    }
  }
  return [...byTime.values()].sort((a, b) => compareTime(a.time, b.time));
}

async function fetchOkxSpotOlderBars(pair, interval, oldestBar, { maxCalls = 5, targetBars = 750, signal } = {}) {
  const instId = okxSpotIndexIds[pair];
  const okxBar = okxBarByInterval[interval];
  if (!instId || !okxBar || !oldestBar) return [];
  const meta = intervalMeta[interval];
  const stepSec = meta.intraday ? meta.stepSec : 86_400;
  const oldestSec = typeof oldestBar.time === 'number'
    ? oldestBar.time
    : Math.floor(Date.parse(`${oldestBar.time}T00:00:00Z`) / 1_000);

  let cursorSec = meta.intraday ? findPrevOpenEndSec(oldestSec, stepSec, interval) : oldestSec;
  const collected = new Map();
  let calls = 0;

  while (calls < maxCalls && collected.size < targetBars) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    calls++;
    const url = new URL('https://www.okx.com/api/v5/market/history-index-candles');
    url.search = new URLSearchParams({
      instId,
      bar: okxBar,
      after: String(cursorSec * 1_000),
      limit: '300',
    });
    const response = await fetch(url, { signal });
    if (!response.ok) break;
    const payload = await response.json().catch(() => null);
    const rows = payload?.data;
    if (payload?.code !== '0' || !Array.isArray(rows) || !rows.length) break;

    let minTsSec = Infinity;
    for (const row of rows) {
      const tsMs = Number(row[0]);
      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      if (!Number.isFinite(tsMs) || ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0) || high < low) continue;
      const tsSec = Math.floor(tsMs / 1_000);
      if (tsSec < minTsSec) minTsSec = tsSec;
      const time = meta.intraday ? tsSec : new Date(tsMs).toISOString().slice(0, 10);
      if (isFxBarClosed(time, interval)) continue;
      if (compareTime(time, oldestBar.time) < 0 && !collected.has(time)) {
        collected.set(time, { time, open, high, low, close, volume: 0 });
      }
    }

    if (!Number.isFinite(minTsSec) || rows.length < 50) break;
    const nextCursor = meta.intraday ? findPrevOpenEndSec(minTsSec, stepSec, interval) : (minTsSec - 86_400);
    if (nextCursor >= cursorSec) break;
    cursorSec = nextCursor;
  }

  return [...collected.values()].sort((a, b) => compareTime(a.time, b.time));
}

async function fetchGateMetalOlderBars(pair, interval, oldestBar, { targetBars = 600, signal } = {}) {
  const contract = gateMetalIndexIds[pair];
  if (!contract || !oldestBar) return [];
  const meta = intervalMeta[interval];
  const providerInterval = meta.aggregateFrom ?? interval;
  const providerStep = intervalMeta[providerInterval]?.stepSec ?? 86_400;
  const oldestSec = typeof oldestBar.time === 'number'
    ? oldestBar.time
    : Math.floor(Date.parse(`${oldestBar.time}T00:00:00Z`) / 1_000);

  const endSec = meta.intraday ? findPrevOpenEndSec(oldestSec, providerStep, providerInterval) - 1 : (oldestSec - 86_400);
  const rawNeeded = meta.aggregateFrom ? Math.min(990, targetBars * 3) : Math.min(990, targetBars);
  const startSec = Math.max(0, endSec - rawNeeded * providerStep);

  const url = new URL('https://api.gateio.ws/api/v4/futures/usdt/candlesticks');
  url.search = new URLSearchParams({
    contract,
    interval: providerInterval,
    from: String(startSec),
    to: String(endSec),
  });
  const response = await fetch(url, { signal });
  if (!response.ok) return [];
  const rows = await response.json().catch(() => null);
  if (!Array.isArray(rows) || !rows.length) return [];

  const byTime = new Map();
  const intraday = Boolean(intervalMeta[providerInterval]?.intraday);
  for (const row of rows) {
    const tsSec = Number(row?.t);
    const open = Number(row?.o);
    const high = Number(row?.h);
    const low = Number(row?.l);
    const close = Number(row?.c);
    if (!Number.isFinite(tsSec) || ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0) || high < low) continue;
    const time = intraday ? tsSec : new Date(tsSec * 1_000).toISOString().slice(0, 10);
    if (isFxBarClosed(time, providerInterval)) continue;
    byTime.set(time, { time, open, high, low, close, volume: 0 });
  }
  const rawSorted = [...byTime.values()].sort((a, b) => compareTime(a.time, b.time));
  const candles = meta.aggregateFrom ? aggregateIntradayBars(rawSorted, meta.stepSec) : rawSorted;
  return candles.filter((b) => compareTime(b.time, oldestBar.time) < 0);
}

async function fetchBitstamp(pair, interval, options) {
  const { fetchCryptoCandles } = await import('./crypto-candles.mjs?v=20261204btc');
  return { candles: await fetchCryptoCandles(pair, interval, options), providerLabel: 'Bitstamp 現貨' };
}

async function fetchUniversalOlderBars(pair, interval, oldestBar, { maxCalls = 5, targetBars = 750, signal } = {}) {
  if (!oldestBar) return [];
  if (cryptoInstruments[pair]) {
    return (await fetchBitstamp(pair, interval, { limit: targetBars, before: oldestBar.time, signal })).candles;
  }
  const isMetal = metalPairs.has(pair);
  const providers = isMetal
    ? [
        () => fetchOkxSpotOlderBars(pair, interval, oldestBar, { maxCalls, targetBars, signal }),
        () => fetchGainsOlderBars(pair, interval, oldestBar, { targetBars, signal }),
        () => fetchGateMetalOlderBars(pair, interval, oldestBar, { targetBars, signal }),
      ]
    : [
        () => fetchGainsOlderBars(pair, interval, oldestBar, { targetBars, signal }),
        () => fetchOkxSpotOlderBars(pair, interval, oldestBar, { maxCalls, targetBars, signal }),
        () => (krakenPairs[pair] ? fetchKrakenOlderBars(pair, interval, oldestBar, { maxCalls: 8, targetBars: Math.min(targetBars, 260), signal }) : []),
      ];
  for (const runProvider of providers) {
    try {
      const barsFound = await runProvider();
      if (Array.isArray(barsFound) && barsFound.length) return barsFound;
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError') throw error;
    }
  }
  return [];
}

async function fetchOlderBarsBefore(pair, interval, source, oldestBar) {
  if (source === 'demo') {
    return generateEarlierDemoBars(pair, interval, oldestBar, 200);
  }
  const meta = intervalMeta[interval];
  const oldestSec = typeof oldestBar.time === 'number'
    ? oldestBar.time
    : Math.floor(Date.parse(`${oldestBar.time}T00:00:00Z`) / 1_000);

  if (source === 'oanda') {
    const res = await fetchOanda(pair, interval, getOandaToken(), getOandaEnv(), undefined, undefined, oldestSec - 1);
    return res.candles;
  }

  const tdKey = getTwelveDataKey();
  const canUseTd = source === 'twelvedata' || Boolean(tdKey) || twelveDataTrialPairs.has(pair);
  if (canUseTd) {
    try {
      const endDate = meta.intraday
        ? new Date((oldestSec - 1) * 1_000).toISOString().replace('T', ' ').slice(0, 19)
        : new Date((oldestSec - 86_400) * 1_000).toISOString().slice(0, 10);
      const res = await fetchTwelveData(pair, interval, tdKey || 'demo', undefined, endDate);
      const strictlyOlder = res.candles.filter((b) => compareTime(b.time, oldestBar.time) < 0);
      if (strictlyOlder.length) return strictlyOlder;
    } catch { /* fall back to universal archive providers */ }
  }

  const archiveOlder = await fetchUniversalOlderBars(pair, interval, oldestBar, { maxCalls: 5, targetBars: 750 });
  if (archiveOlder.length) return archiveOlder;

  try {
    const toIso = new Date((oldestSec - 1) * 1_000).toISOString();
    const res = await fetchBiquote(pair, interval, undefined, { toIso });
    return res.candles.filter((b) => compareTime(b.time, oldestBar.time) < 0);
  } catch {
    return [];
  }
}

async function loadOlderHistory({ silent = false } = {}) {
  if (replay.loadingOlder || replay.noMoreOlder || !fullBars.length || !selection) return 0;
  const targetSelection = { ...selection };
  const oldestBar = fullBars[0];
  replay.loadingOlder = true;
  if (!silent) replay.notice = '正在抓取更早的歷史 K 棒…';
  updateReplayUi();

  try {
    const fetched = await fetchOlderBarsBefore(targetSelection.pair, targetSelection.interval, targetSelection.source, oldestBar);
    if (selection.pair !== targetSelection.pair || selection.interval !== targetSelection.interval) return 0;
    const strictlyOlder = fetched.filter((b) => compareTime(b.time, fullBars[0].time) < 0);
    if (!strictlyOlder.length) {
      replay.noMoreOlder = true;
      replay.notice = '此資料源已無更早的歷史 K 棒（可切換 Twelve Data 或 OANDA 取得更長歷史）';
      return 0;
    }
    const prevRange = chart.timeScale().getVisibleLogicalRange();
    const added = strictlyOlder.length;
    fullBars = [...strictlyOlder, ...fullBars];
    if (replay.active) {
      replay.index += added;
      drawVisibleBars(fullBars.slice(0, replay.index), true);
      syncReplayPosLines();
    } else {
      lastMarkerSignature = '';
      drawVisibleBars(fullBars, true);
    }
    if (prevRange) {
      chart.timeScale().setVisibleLogicalRange({
        from: prevRange.from + added,
        to: prevRange.to + added,
      });
    }
    replay.notice = `已往前補載 ${added} 根更早 K 棒（總計 ${fullBars.length} 根）`;
    return added;
  } catch {
    if (!silent) replay.notice = '暫時無法抓取更早 K 棒，請稍後再試';
    return 0;
  } finally {
    replay.loadingOlder = false;
    updateReplayUi();
  }
}

const replayPatternMarkerMeta = {
  box: { text: '箱型', position: 'aboveBar', shape: 'circle', color: '#0f766e', bear: false },
  'ascending-triangle': { text: '升三角', position: 'belowBar', shape: 'arrowUp', color: '#087a67', bear: false },
  'descending-triangle': { text: '降三角', position: 'aboveBar', shape: 'arrowDown', color: '#b53247', bear: true },
  'false-breakdown': { text: '破底翻', position: 'belowBar', shape: 'arrowUp', color: '#087a67', bear: false },
  'false-breakout': { text: '破頂翻', position: 'aboveBar', shape: 'arrowDown', color: '#b53247', bear: true },
  'pullback-buy': { text: '回買', position: 'belowBar', shape: 'arrowUp', color: '#087a67', bear: false },
};

function buildReplayPatternMarker(pattern) {
  if (!pattern || pattern.formationTime == null) return null;
  const meta = replayPatternMarkerMeta[pattern.kind] ?? { text: '型態', position: 'aboveBar', shape: 'circle', color: '#0f766e' };
  return {
    time: pattern.formationTime,
    position: meta.position,
    color: meta.color,
    shape: meta.shape,
    text: meta.text,
  };
}

function renderReplayPatternBadges() {
  if (!replayPatternBadgesEl) return;
  replayPatternBadgesEl.textContent = '';
  if (!replay.active || !replayDetectToggle.checked) {
    const span = document.createElement('span');
    span.className = 'replay-pattern-empty';
    span.textContent = '已關閉即時型態偵測';
    replayPatternBadgesEl.appendChild(span);
    return;
  }
  if (!replay.patterns.length) {
    const span = document.createElement('span');
    span.className = 'replay-pattern-empty';
    span.textContent = '目前 K 線尚無剛成形型態';
    replayPatternBadgesEl.appendChild(span);
    return;
  }
  replay.patterns.forEach((pat, idx) => {
    const btn = document.createElement('button');
    const isBear = Boolean(replayPatternMarkerMeta[pat.kind]?.bear);
    btn.type = 'button';
    btn.className = `replay-pattern-pill${isBear ? ' is-bear' : ''}`;
    btn.dataset.selected = String(idx === replay.selectedPatternIdx);
    const label = scanPatternLabels[pat.kind] ?? pat.kind;
    const stage = pat.stage ? ` ${pat.stage}` : '';
    btn.textContent = `${label}${stage} · ${valueText(pat.lower)}–${valueText(pat.upper)}`;
    btn.title = '點擊切換圖上顯示的型態參考線';
    btn.addEventListener('click', () => {
      replay.selectedPatternIdx = idx;
      replay.patternMarker = buildReplayPatternMarker(pat);
      syncRangeLines();
      lastMarkerSignature = '';
      applyAnalysisToChart(false);
      renderReplayPatternBadges();
    });
    replayPatternBadgesEl.appendChild(btn);
  });
}

function detectReplayPatterns({ fromStepForward = false } = {}) {
  if (!replay.active || replay.pickStart || !replayDetectToggle.checked || bars.length < 15 || !selection) {
    replay.patterns = [];
    replay.selectedPatternIdx = 0;
    replay.patternMarker = null;
    syncRangeLines();
    renderReplayPatternBadges();
    return;
  }

  const meta = intervalMeta[selection.interval];
  const slice = bars.slice(-260);
  const step = meta.intraday ? meta.stepSec : 86_400;
  const toDayStr = (sec) => new Date(sec * 1_000).toISOString().slice(0, 10);
  const toScanTime = (arr) => (meta.intraday
    ? arr
    : arr.map((b) => ({ ...b, time: Math.floor(Date.parse(`${b.time}T00:00:00Z`) / 1_000) })));
  const scanData = toScanTime(slice);
  const latestSec = scanData.at(-1)?.time;
  if (!Number.isFinite(latestSec)) return;
  const asOf = latestSec + step;
  const isClosed = cryptoInstruments[selection.pair] ? () => false : meta.intraday
    ? (slot) => isFxBarClosed(slot, selection.interval, selection.pair)
    : (slot) => { const d = new Date(slot * 1_000).getUTCDay(); return d === 0 || d === 6; };

  const prevSelectedKind = replay.patterns[replay.selectedPatternIdx]?.kind;
  const found = [];
  const newlyFormed = [];
  for (const kind of basicPatternKinds) {
    try {
      const res = patternScanners[kind](scanData, step, asOf, isClosed);
      if (!res?.match) continue;
      const m = res.match;
      const channel = m.channel
        ? (meta.intraday ? m.channel : { ...m.channel, startTime: toDayStr(m.channel.startTime), endTime: toDayStr(m.channel.endTime) })
        : undefined;
      const formedBarSec = m.formedAt - step;
      const formationTime = meta.intraday ? formedBarSec : toDayStr(formedBarSec);
      const entry = { ...m, kind, channel, formationTime };
      found.push(entry);
      const key = `${kind}:${m.stage ?? ''}:${m.formedAt}`;
      if (!replay.seenPatternKeys.has(key)) {
        replay.seenPatternKeys.add(key);
        newlyFormed.push(entry);
      }
    } catch { /* ignore scanner edge error */ }
  }

  replay.patterns = found;
  if (found.length) {
    if (newlyFormed.length) {
      replay.selectedPatternIdx = found.indexOf(newlyFormed[0]);
    } else {
      const keepIdx = prevSelectedKind ? found.findIndex((p) => p.kind === prevSelectedKind) : -1;
      replay.selectedPatternIdx = keepIdx >= 0 ? keepIdx : 0;
    }
    replay.patternMarker = buildReplayPatternMarker(found[replay.selectedPatternIdx]);
  } else {
    replay.selectedPatternIdx = 0;
    replay.patternMarker = null;
  }

  if (fromStepForward && newlyFormed.length) {
    const names = newlyFormed.map((p) => `${scanPatternLabels[p.kind] ?? p.kind}${p.stage ? ` ${p.stage}` : ''}`).join('、');
    if (scanSoundInput.checked) playScanAlert();
    if (replayPauseHitToggle.checked && replay.playing) {
      stopReplayPlay();
      replay.notice = `型態成形：${names}（已自動暫停）`;
    } else if (!replay.notice) {
      replay.notice = `型態成形：${names}`;
    }
  }

  syncRangeLines();
  renderReplayPatternBadges();
}

function setReplayIndex(nextIndex, { slideWindow = true, notifyPatterns = true } = {}) {
  if (!replay.active || !fullBars.length) return;
  const prevIndex = replay.index;
  const prevRange = chart.timeScale().getVisibleLogicalRange();
  const minIdx = replayMinIndex();
  const clamped = Math.min(Math.max(Math.round(nextIndex), minIdx), fullBars.length);
  const delta = clamped - prevIndex;
  const steppingForwardByOne = delta === 1 && bars.length === prevIndex;
  replay.index = clamped;
  if (delta < 0) replay.seenPatternKeys.clear();
  if (delta !== 0 && replay.notice.startsWith('型態成形：')) replay.notice = '';

  if (steppingForwardByOne) {
    const nextBar = fullBars[clamped - 1];
    bars = fullBars.slice(0, clamped);
    candles.update(nextBar);
    for (const mean of means) {
      if (bars.length >= mean.window) {
        let sum = 0;
        for (let i = bars.length - mean.window; i < bars.length; i++) sum += bars[i].close;
        mean.series.update({ time: nextBar.time, value: sum / mean.window });
      }
    }
    if (evaluateReplayBarPosition(nextBar)) {
      lastMarkerSignature = '';
    }
    detectReplayPatterns({ fromStepForward: notifyPatterns });
    analysis = computeTechnicalAnalysis(bars);
    applyAnalysisToChart(false);
    updateSummaryHeader();
  } else {
    hoveredTime = undefined;
    drawVisibleBars(fullBars.slice(0, clamped), true);
    detectReplayPatterns({ fromStepForward: notifyPatterns && delta > 0 });
    applyAnalysisToChart(false);
  }

  if (slideWindow && delta !== 0) {
    const span = prevRange ? Math.max(15, prevRange.to - prevRange.from) : getDefaultVisibleBars() + 8;
    const rightPad = prevRange && prevRange.to > prevIndex ? Math.min(18, Math.max(2, prevRange.to - prevIndex)) : 8;
    const newTo = clamped + rightPad;
    const newFrom = Math.max(0, newTo - span);
    chart.timeScale().setVisibleLogicalRange({ from: newFrom, to: newTo });
    if (delta < 0 && newFrom <= 15 && !replay.loadingOlder && !replay.noMoreOlder) {
      void loadOlderHistory({ silent: true });
    }
  }

  if (replay.index >= fullBars.length) stopReplayPlay();
  updateReplayUi();
}

function stepReplay(delta) {
  if (!replay.active) return;
  if (delta < 0 && replay.index <= replayMinIndex() && !replay.noMoreOlder) {
    void loadOlderHistory().then((added) => {
      if (added > 0 && replay.active) setReplayIndex(replay.index + delta, { slideWindow: true });
    });
    return;
  }
  setReplayIndex(replay.index + delta, { slideWindow: true });
}

function toggleReplayPlay() {
  if (!replay.active) return;
  if (replay.playing) {
    stopReplayPlay();
    updateReplayUi();
    return;
  }
  if (replayDetectToggle.checked && scanSoundInput.checked) unlockScanAudio();
  if (replay.index >= fullBars.length) {
    setReplayIndex(replayMinIndex(), { slideWindow: true });
  }
  replay.playing = true;
  replay.timer = setInterval(() => {
    if (replay.index >= fullBars.length) {
      stopReplayPlay();
      updateReplayUi();
      return;
    }
    stepReplay(1);
  }, Number(replaySpeedInput.value) || 600);
  updateReplayUi();
}

function resetReplayAccount() {
  replay.balance = replay.initialEquity;
  replay.position = null;
  replay.trades = [];
  replay.markers = [];
  replay.notice = '';
  clearReplayPosLines();
  if (replay.active && bars.length) {
    applySuggestedReplayLots();
    lastMarkerSignature = '';
    applyAnalysisToChart(false);
  }
  updateReplayUi();
}

function startReplay() {
  if (fullBars.length < 35) return;
  replay.active = true;
  replay.pickStart = false;
  stopReplayPlay();
  replay.balance = replay.initialEquity;
  replay.position = null;
  replay.trades = [];
  replay.markers = [];
  replay.patterns = [];
  replay.selectedPatternIdx = 0;
  replay.seenPatternKeys.clear();
  replay.patternMarker = null;
  replay.notice = '';
  clearReplayPosLines();
  clearRangeLines();
  const defaultIdx = Math.max(replayMinIndex(), Math.floor(fullBars.length * 0.65));
  replay.index = defaultIdx;
  hoveredTime = undefined;
  drawVisibleBars(fullBars.slice(0, replay.index), true);
  detectReplayPatterns({ fromStepForward: false });
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
  applySuggestedReplayLots();
  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, replay.index - Math.min(getDefaultVisibleBars(), replay.index)),
    to: replay.index + 8,
  });
  updateReplayUi();
}

function exitReplay(redrawFull = true) {
  stopReplayPlay();
  replay.active = false;
  replay.pickStart = false;
  replay.balance = replay.initialEquity;
  replay.position = null;
  replay.trades = [];
  replay.markers = [];
  replay.patterns = [];
  replay.selectedPatternIdx = 0;
  replay.seenPatternKeys.clear();
  replay.patternMarker = null;
  replay.notice = '';
  replay.loadingOlder = false;
  clearReplayPosLines();
  clearRangeLines();
  replayBar.hidden = true;
  replayToggle.dataset.active = 'false';
  replayToggle.textContent = '歷史覆盤';
  if (redrawFull && fullBars.length) {
    hoveredTime = undefined;
    lastMarkerSignature = '';
    drawVisibleBars(fullBars, false);
    resetView();
  }
}

function simClose() {
  if (!replay.active || !replay.position || !bars.length) return;
  const bar = bars.at(-1);
  replay.notice = '';
  settleReplayPosition(bar.close, bar.time, '手動平倉');
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
  updateReplayUi();
}

function simOpen(dir) {
  if (!replay.active || !bars.length) return;
  if (replay.balance <= 0) {
    replay.notice = '帳戶已爆倉，請先按「重置 100u」';
    updateReplayUi();
    return;
  }
  if (replay.position) {
    if (replay.position.dir === dir) return;
    simClose();
  }
  const bar = bars.at(-1);
  const lots = Math.max(0.01, Math.round((Number(simLotsInput.value) || 0.01) * 100) / 100);
  simLotsInput.value = lots.toFixed(2);
  const marginUsd = lots * marginPerLotUsd(selection.pair, bar.close, replay.leverage);
  if (marginUsd > replay.balance) {
    replay.notice = `押金不足：${lots.toFixed(2)} 手需 $${marginUsd.toFixed(2)}（目前餘額 $${replay.balance.toFixed(2)}，1:500）`;
    updateReplayUi();
    return;
  }

  let slPrice = null;
  let tpPrice = null;
  if (simAutoSltpToggle.checked) {
    const { slPips, tpPips } = getEffectivePlanSlTpPips();
    const pip = pipSizes[selection.pair] ?? 0.0001;
    slPrice = dir === 1 ? bar.close - slPips * pip : bar.close + slPips * pip;
    tpPrice = dir === 1 ? bar.close + tpPips * pip : bar.close - tpPips * pip;
  }

  replay.notice = '';
  replay.position = {
    dir,
    entry: bar.close,
    entryTime: bar.time,
    lots,
    marginUsd,
    slPrice,
    tpPrice,
  };
  replay.markers.push({
    time: bar.time,
    position: dir === 1 ? 'belowBar' : 'aboveBar',
    color: dir === 1 ? '#245bc0' : '#d97706',
    shape: dir === 1 ? 'arrowUp' : 'arrowDown',
    text: `${dir === 1 ? '多' : '空'}${lots.toFixed(2)}`,
  });
  syncReplayPosLines();
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
  updateReplayUi();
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
  let close = specialInstruments[pair]?.demo ?? demoPrices[pair];
  let seed = Math.round(close * 1_000) + (meta.stepSec ?? 86400);
  const next = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };

  if (meta.intraday) {
    const step = meta.stepSec;
    const scale = Math.sqrt(step / 86_400);
    let cursor = Math.floor(Date.now() / 1_000 / step) * step;
    const times = [];
    const demoCount = interval === '3m' ? 515 : 500;
    while (times.length < demoCount) {
      if (!isFxBarClosed(cursor, interval, pair)) times.push(cursor);
      cursor -= step;
    }
    return times.reverse().map((time) => {
      const open = close;
      close = open * (1 + (next() - 0.5) * 0.018 * scale);
      const high = Math.max(open, close) * (1 + next() * 0.003 * scale);
      const low = Math.min(open, close) * (1 - next() * 0.003 * scale);
      const volume = Math.round(220 + next() * 240 + (next() > 0.84 ? 420 + next() * 360 : 0));
      return { time, open, high, low, close, volume };
    });
  }

  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const currentDay = end.getUTCDay();
  if (!cryptoInstruments[pair] && (currentDay === 0 || currentDay === 6)) end.setUTCDate(end.getUTCDate() - (currentDay === 0 ? 2 : 1));
  const dates = [];
  const cursor = new Date(end);
  while (dates.length < 500) {
    if (cryptoInstruments[pair] || (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6)) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return dates.reverse().map((time) => {
    const open = close;
    close = open * (1 + (next() - 0.5) * 0.018);
    const high = Math.max(open, close) * (1 + next() * 0.003);
    const low = Math.min(open, close) * (1 - next() * 0.003);
    const volume = Math.round(220 + next() * 240 + (next() > 0.84 ? 420 + next() * 360 : 0));
    return { time, open, high, low, close, volume };
  });
}

function aggregateIntradayBars(candles, stepSec, { dropLeadingPartial = false, dropOpenBucket = false } = {}) {
  const buckets = new Map();
  for (const bar of candles) {
    if (typeof bar.time !== 'number') continue;
    const time = Math.floor(bar.time / stepSec) * stepSec;
    const existing = buckets.get(time);
    if (existing) {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume = (existing.volume ?? 0) + (bar.volume ?? 0);
    } else {
      buckets.set(time, { ...bar, time });
    }
  }
  let aggregated = [...buckets.values()].sort((a, b) => a.time - b.time);
  if (dropLeadingPartial && aggregated.length > 1) {
    const firstRaw = candles[0]?.time;
    if (typeof firstRaw === 'number' && firstRaw % stepSec !== 0) {
      aggregated = aggregated.slice(1);
    }
  }
  if (dropOpenBucket && aggregated.length) {
    const nowSec = Math.floor(Date.now() / 1_000);
    if (aggregated.at(-1).time + stepSec > nowSec) {
      aggregated = aggregated.slice(0, -1);
    }
  }
  return aggregated;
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
    const rawVol = Number(row[6]);
    const rawCount = Number(row[7]);
    const volume = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : (Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 0);
    if (![ts, open, high, low, close].every(Number.isFinite)) continue;
    const time = meta.intraday ? ts : new Date(ts * 1_000).toISOString().slice(0, 10);
    if (isFxBarClosed(time, interval)) continue;
    map.set(time, sanitizeKrakenBar({ time, open, high, low, close, volume }, interval));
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
  const candles = meta.aggregateFrom ? aggregateIntradayBars(sorted, meta.stepSec) : sorted;
  return { candles, providerLabel: 'Kraken 現貨' };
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
      const last = fullBars.at(-1) ?? bars.at(-1);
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
            volume: 0,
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
    if (!meta.aggregateFrom) {
      socket.send(JSON.stringify({
        method: 'subscribe',
        params: { channel: 'ohlc', symbol: [pair], interval: Number(meta.kraken), snapshot: false },
      }));
    }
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

    if (payload.channel === 'ohlc' && !meta.aggregateFrom) {
      const row = payload.data[payload.data.length - 1];
      const beginMs = Date.parse(row?.interval_begin);
      const open = Number(row?.open);
      const high = Number(row?.high);
      const low = Number(row?.low);
      const close = Number(row?.close);
      const rawVol = Number(row?.volume);
      const rawTrades = Number(row?.trades);
      const volume = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : (Number.isFinite(rawTrades) && rawTrades > 0 ? rawTrades : 0);
      if (!Number.isFinite(beginMs) || ![open, high, low, close].every(Number.isFinite)) return;
      const beginSec = Math.floor(beginMs / 1_000);
      const time = meta.intraday ? beginSec : new Date(beginSec * 1_000).toISOString().slice(0, 10);
      if (isFxBarClosed(time, interval)) return;
      krakenPendingBar = sanitizeKrakenBar({ time, open, high, low, close, volume }, interval);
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

function normalizeTwelveData(payload, interval, pair) {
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
      const rawVol = Number(row?.volume);
      const volume = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : 0;
      if (!Number.isFinite(ms) || ![open, high, low, close].every(Number.isFinite)) continue;
      const time = Math.floor(ms / 1_000);
      if (isFxBarClosed(time, interval, pair)) continue;
      map.set(time, { time, open, high, low, close, volume });
    }
    if (!map.size) {
      if (!cryptoInstruments[pair] && isNyWeekendClosed(Math.floor(Date.now() / 1_000))) {
        const error = new Error('目前為外匯週末休市時段');
        error.weekendClosed = true;
        throw error;
      }
      throw new Error('Twelve Data 無法解析盤中資料');
    }
    const sorted = [...map.values()].sort((a, b) => a.time - b.time);
    return meta.aggregateFrom ? aggregateIntradayBars(sorted, meta.stepSec) : sorted;
  }
  const map = new Map();
  for (const row of payload.values) {
    const time = typeof row?.datetime === 'string' ? row.datetime.slice(0, 10) : '';
    const open = Number(row?.open);
    const high = Number(row?.high);
    const low = Number(row?.low);
    const close = Number(row?.close);
    const rawVol = Number(row?.volume);
    const volume = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : 0;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(time) || ![open, high, low, close].every(Number.isFinite)) continue;
    if (isFxBarClosed(time, interval, pair)) continue;
    map.set(time, { time, open, high, low, close, volume });
  }
  if (!map.size) throw new Error('Twelve Data 無法解析日線資料');
  return [...map.values()].sort((a, b) => a.time.localeCompare(b.time));
}

async function fetchTwelveData(pair, interval, apiKey, signal, endDate) {
  const meta = intervalMeta[interval];
  const url = new URL('https://api.twelvedata.com/time_series');
  const params = {
    symbol: pair,
    interval: meta.td,
    outputsize: endDate && meta.intraday ? '1200' : meta.tdSize,
    timezone: 'UTC',
    apikey: apiKey,
  };
  if (endDate) params.end_date = endDate;
  url.search = new URLSearchParams(params);
  const response = await fetch(url, { signal });
  const payload = await response.json().catch(() => null);
  const code = payload?.code ?? response.status;
  if (code === 401 || code === 429 || !response.ok || payload?.status === 'error') {
    const error = new Error(payload?.message || `HTTP ${response.status}`);
    error.code = code;
    throw error;
  }
  return { candles: normalizeTwelveData(payload, interval, pair), providerLabel: 'Twelve Data' };
}

async function fetchOanda(pair, interval, token, env, signal, countOverride, toUnix) {
  const instrument = specialInstruments[pair]?.oanda ?? oandaInstruments[pair];
  if (!instrument) {
    const error = new Error(`${pair} 無對應的 OANDA 商品代碼`);
    error.unavailableOandaInstrument = true;
    throw error;
  }
  if (!token) {
    const error = new Error('請先填入免費 OANDA v20 Access Token');
    error.needsOandaToken = true;
    throw error;
  }
  const meta = intervalMeta[interval];
  const effectiveCount = countOverride ? (meta.aggregateFrom ? '12' : countOverride) : meta.oandaCount;
  const url = new URL(`/v3/instruments/${instrument}/candles`, oandaHosts[env]);
  const params = {
    granularity: meta.oanda,
    count: effectiveCount,
    price: 'M',
  };
  if (Number.isFinite(toUnix)) params.to = String(toUnix);
  url.search = new URLSearchParams(params);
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
    const rawVol = Number(row?.volume);
    const volume = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : 0;
    if (![ts, open, high, low, close].every(Number.isFinite)) continue;
    const time = meta.intraday ? ts : new Date((ts + 3 * 3600) * 1_000).toISOString().slice(0, 10);
    map.set(time, { time, open, high, low, close, volume });
  }
  if (!map.size) throw new Error('OANDA 無回傳 K 線資料');
  const sorted = meta.intraday
    ? [...map.values()].sort((a, b) => a.time - b.time)
    : [...map.values()].sort((a, b) => a.time.localeCompare(b.time));
  const candles = meta.aggregateFrom
    ? aggregateIntradayBars(sorted, meta.stepSec, { dropLeadingPartial: Boolean(countOverride) })
    : sorted;
  return {
    candles,
    providerLabel: env === 'live' ? 'OANDA Live' : 'OANDA Practice',
    incremental: Boolean(countOverride),
  };
}

async function fetchBiquote(pair, interval, signal, { closedOnly = false, scanWindow = false, limitOverride, toIso } = {}) {
  const symbol = energyInstruments[pair]?.biquote ?? pair.replace('/', '');
  const meta = intervalMeta[interval];
  const providerInterval = meta.aggregateFrom ?? interval;
  const url = new URL(`https://biquote.io/api/${symbol}/ohlc`);
  const limit = limitOverride
    ? (meta.aggregateFrom ? '12' : limitOverride)
    : ((closedOnly || scanWindow) ? (meta.aggregateFrom ? '360' : '300') : '500');
  const params = { interval: providerInterval, limit };
  if (toIso) params.to = toIso;
  url.search = new URLSearchParams(params);
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const error = new Error(`biquote HTTP ${response.status}`);
    error.code = response.status;
    if (response.status === 429) {
      const retrySeconds = Number(response.headers.get('Retry-After'));
      error.retryAfterMs = Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds * 1_000 : 60_000;
    }
    throw error;
  }

  const payload = await response.json();
  if (payload.symbol !== symbol || payload.interval !== providerInterval || !Array.isArray(payload.bars)) {
    throw new Error('biquote 回傳的商品或週期不符');
  }

  const byTime = new Map();
  const intraday = intervalMeta[providerInterval].intraday;
  for (const row of payload.bars) {
    if (closedOnly && row.isOpen === true) continue;
    const timestamp = Date.parse(row.openTime);
    const { open, high, low, close } = row;
    const rawVol = Number(row.volume);
    const rawTickVol = Number(row.tickVolume);
    const volume = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : (Number.isFinite(rawTickVol) && rawTickVol > 0 ? rawTickVol : 0);
    if (!Number.isFinite(timestamp) || ![open, high, low, close].every((value) => Number.isFinite(value) && value > 0) || high < low) continue;
    const time = intraday ? Math.floor(timestamp / 1_000) : new Date(timestamp).toISOString().slice(0, 10);
    if (isFxBarClosed(time, providerInterval, pair) || byTime.has(time)) continue;
    byTime.set(time, { time, open, high, low, close, volume });
  }
  if (!byTime.size) throw new Error('biquote 無可用的 K 線資料');

  const rawCandles = [...byTime.values()].sort((a, b) => compareTime(a.time, b.time));
  const candles = meta.aggregateFrom
    ? aggregateIntradayBars(rawCandles, meta.stepSec, {
        dropLeadingPartial: Boolean(limitOverride),
        dropOpenBucket: closedOnly,
      })
    : rawCandles;
  if (!candles.length) throw new Error('biquote 無可用的 K 線資料');
  return {
    candles,
    providerLabel: 'biquote',
    refreshMs: refreshBySource.biquote,
    incremental: Boolean(limitOverride),
  };
}

function scheduleRefresh(ms) {
  clearInterval(refreshTimer);
  if (selection?.source === 'demo') return;
  if (ms == null && usesKrakenPrimary(selection)) {
    currentRefreshMs = krakenUiTickMs;
    $('refresh-note').textContent = '每 1 秒自動更新（即時串流）';
    return;
  }
  const intervalMs = ms ?? refreshBySource[selection?.source] ?? 10_000;
  currentRefreshMs = intervalMs;
  $('refresh-note').textContent = `每 ${Math.round(intervalMs / 1_000)} 秒自動查詢行情`;
  refreshTimer = setInterval(() => {
    if (!document.hidden) void refresh(false);
  }, intervalMs);
}

async function loadCandles(pair, interval, source, signal, fullReload) {
  const biquoteLimit = !fullReload && bars.length > 0 ? '5' : undefined;
  const targetBackfillByInterval = {
    '1m': 1000, '3m': 515, '5m': 1500, '15m': 1000, '30m': 800, '1h': 800, '4h': 600, '1d': 500,
  };
  const targetBackfill = targetBackfillByInterval[interval] ?? 0;
  if (cryptoInstruments[pair] && source === 'live') {
    const incremental = !fullReload && bars.length > 0;
    const result = await fetchBitstamp(pair, interval, { limit: incremental ? 5 : targetBackfill || 500, signal, closedOnly: false });
    if (!result.candles.length) throw new Error('Bitstamp 無可用的 K 線資料');
    return { ...result, incremental };
  }

  if (source === 'biquote') {
    let result = await fetchBiquote(pair, interval, signal, { limitOverride: biquoteLimit });
    if (fullReload && targetBackfill > 0 && result.candles.length > 0 && result.candles.length < targetBackfill) {
      const older = await fetchUniversalOlderBars(pair, interval, result.candles[0], {
        maxCalls: 5,
        targetBars: targetBackfill - result.candles.length,
        signal,
      });
      if (older.length) {
        result = { ...result, candles: [...older, ...result.candles].slice(-targetBackfill) };
      }
    }
    return result;
  }
  if (source === 'oanda') {
    const countOverride = !fullReload && bars.length > 0 ? '2' : undefined;
    return fetchOanda(pair, interval, getOandaToken(), getOandaEnv(), signal, countOverride);
  }

  const tdKey = getTwelveDataKey();
  if (source === 'live') {
    const preferred = [];
    if (tdKey) preferred.push(() => fetchTwelveData(pair, interval, tdKey, signal));
    preferred.push(() => fetchBiquote(pair, interval, signal, { limitOverride: biquoteLimit }));
    if (krakenPairs[pair]) preferred.push(() => fetchKraken(pair, interval, signal));
    let result = null;
    let lastError = null;
    for (const fetchPreferred of preferred) {
      try {
        result = await fetchPreferred();
        break;
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError') throw error;
        lastError = error;
      }
    }
    if (!result) throw lastError ?? new Error('無法取得即時外匯行情');
    if (fullReload && targetBackfill > 0 && result.candles.length > 0 && result.candles.length < targetBackfill) {
      let backfilled = false;
      if (tdKey || twelveDataTrialPairs.has(pair)) {
        try {
          const tdRes = await fetchTwelveData(pair, interval, tdKey || 'demo', signal);
          const firstTime = result.candles[0]?.time;
          const older = tdRes.candles.filter((b) => compareTime(b.time, firstTime) < 0);
          if (older.length) {
            result = { ...result, candles: [...older, ...result.candles].slice(-targetBackfill) };
            backfilled = true;
          }
        } catch { /* fall back to universal archive */ }
      }
      if (!backfilled && result.candles.length < targetBackfill) {
        const older = await fetchUniversalOlderBars(pair, interval, result.candles[0], {
          maxCalls: 5,
          targetBars: targetBackfill - result.candles.length,
          signal,
        });
        if (older.length) {
          result = { ...result, candles: [...older, ...result.candles].slice(-targetBackfill) };
        }
      }
    }
    return result;
  }

  if (!tdKey && !krakenPairs[pair] && !twelveDataTrialPairs.has(pair)) {
    const error = new Error(`${pair} 需要 Twelve Data API Key`);
    error.needsTwelveDataKey = true;
    throw error;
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
    const useStream = usesKrakenPrimary(selection) && result.providerLabel === 'Kraken 現貨';
    if (useStream) {
      if (currentRefreshMs !== krakenUiTickMs) scheduleRefresh();
      if (!krakenSocket) startKrakenStream(pair, interval);
    } else {
      if (usesKrakenPrimary(selection)) stopKrakenStream();
      const refreshMs = result.refreshMs ?? defaultMs;
      if (currentRefreshMs !== refreshMs) scheduleRefresh(refreshMs);
    }
    const nowText = clock.format(new Date());
    if (result.note) {
      status('stale', `${result.note} · ${nowText}`);
    } else if (!useStream) {
      const details = result.details ? ` · ${result.details}` : '';
      status('ready', `${result.providerLabel} · 最後抓取 ${nowText}${details}`);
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
      message('請在上方貼上免費的 OANDA v20 Access Token（模擬帳號即可），或切回「自動行情」。', false);
    } else if (error?.badOandaToken) {
      apiKeyPanel.hidden = false;
      syncApiKeyUi(true);
      status('stale', 'OANDA Token 無效或帳號環境不符');
      if (!bars.length) message('OANDA Token 驗證失敗，請確認 Token 與「模擬／正式帳號」設定是否正確。', true);
    } else if (error?.unavailableOandaInstrument) {
      clearInterval(refreshTimer);
      status('idle', `${pair} 不支援 OANDA 來源`);
      message(`請改用 Twelve Data 查看 ${pair} 行情，或切換到示範資料。`, false);
    } else if (error?.needsTwelveDataKey) {
      clearInterval(refreshTimer);
      apiKeyPanel.hidden = false;
      apiKeyInput.value = '';
      syncApiKeyUi(true);
      status('idle', `等待設定 ${pair} 的行情來源`);
      message(`請貼上 Twelve Data API Key 以取得 ${pair} 行情，或切換到示範資料。`, false);
    } else if (error?.badCustomKey) {
      apiKeyPanel.hidden = false;
      syncApiKeyUi(true);
      status('stale', 'Twelve Data API Key 無效，請檢查或清除');
      if (!bars.length) message('Twelve Data API Key 無效，請於上方修改或清除後重試。', true);
    } else if (error?.code === 429) {
      const retryMs = error.retryAfterMs ?? backoffRefreshMs;
      if (currentRefreshMs !== retryMs) scheduleRefresh(retryMs);
      status('stale', `查詢頻率暫達上限，自動降為每 ${Math.round(retryMs / 1_000)} 秒更新`);
      if (!bars.length) message('行情查詢暫達頻率上限，請稍候重試或切換資料來源。', true);
    } else {
      if (usesKrakenPrimary(selection) && !krakenSocket && currentRefreshMs === krakenUiTickMs) {
        scheduleRefresh(refreshBySource.biquote);
      }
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
  exitReplay(false);
  replay.noMoreOlder = false;
  selectedRange = undefined;
  syncRangeLines();
  const prevPair = selection?.pair;
  selection = {
    pair: pairInput.value,
    interval: intervalInputs.find((input) => input.checked).value,
    source: sourceInput.value,
  };
  window.MacroRadar?.setPair?.(selection.pair);
  if (prevPair && prevPair !== selection.pair) planEntryInput.value = '';
  const meta = intervalMeta[selection.interval];
  hoveredTime = undefined;
  fullBars = [];
  bars = [];
  updateOrderPlan();
  analysis = null;
  lastMarkerSignature = '';
  chart.applyOptions({ timeScale: { timeVisible: meta.intraday, secondsVisible: false } });
  candles.setData([]);
  for (const mean of means) mean.series.setData([]);
  applyAnalysisToChart(false);
  $('instrument').textContent = selection.pair;
  $('interval-label').textContent = meta.label;
  $('price').textContent = '—';
  $('change').textContent = '';
  $('date-range').textContent = '';
  $('reset').disabled = true;
  replayToggle.disabled = false;
  const headerReplayLink = $('header-replay-link');
  if (headerReplayLink) {
    const q = new URLSearchParams({
      pair: selection.pair,
      interval: selection.interval,
    });
    if (['demo', 'oanda'].includes(selection.source)) q.set('source', selection.source);
    headerReplayLink.href = `./replay.html?${q.toString()}`;
  }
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
    const labelMap = { live: '自動行情', oanda: 'OANDA', twelvedata: 'Twelve Data', biquote: 'biquote' };
    $('source-label').textContent = labelMap[selection.source] ?? '即時外匯';
    scheduleRefresh();
    message('正在載入行情…');
    status('idle', '');
    void refresh(true);
  }
}

function openRangeMatch(result) {
  pairInput.value = result.pair;
  if (sourceInput.value === 'demo') sourceInput.value = 'live';
  intervalInputs.find((input) => input.value === result.interval).checked = true;
  changeSelection();
  selectedRange = result;
  syncRangeLines();
  $('chart-stage').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

let sharedScanAudioCtx = null;
const scanCandleCache = new Map();
const SCAN_CACHE_TTL_MS = 8_000;

function rangeMatchKey(result) {
  return `${result.pair}|${result.interval}|${result.kind}|${result.formedAt}`;
}

function unlockScanAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedScanAudioCtx) sharedScanAudioCtx = new AudioCtx();
    if (sharedScanAudioCtx.state === 'suspended') void sharedScanAudioCtx.resume();
  } catch {}
}

// Unlock Web Audio on first user interaction anywhere on the page
document.addEventListener('pointerdown', unlockScanAudio, { once: true, passive: true });
document.addEventListener('keydown', unlockScanAudio, { once: true, passive: true });

const baseDocumentTitle = document.title || 'FX-analysis';
let titleFlashTimer = null;
let titleFlashToggle = false;
let scanAlertToastStack = null;

function stopTitleAlertFlash() {
  if (titleFlashTimer) {
    clearInterval(titleFlashTimer);
    titleFlashTimer = null;
  }
  document.title = baseDocumentTitle;
}

function startTitleAlertFlash(lineA, lineB) {
  stopTitleAlertFlash();
  titleFlashToggle = false;
  document.title = lineA;
  titleFlashTimer = setInterval(() => {
    if (!document.hidden) {
      stopTitleAlertFlash();
      return;
    }
    titleFlashToggle = !titleFlashToggle;
    document.title = titleFlashToggle ? lineB : lineA;
  }, 850);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) stopTitleAlertFlash();
});
window.addEventListener('focus', stopTitleAlertFlash);

function syncNotificationBadges() {
  const badges = document.querySelectorAll('[data-notif-badge]');
  if (!badges.length) return;
  const supported = typeof window.Notification === 'function';
  const perm = supported ? Notification.permission : 'unsupported';
  for (const el of badges) {
    el.className = 'scan-notif-badge';
    if (!supported) {
      el.textContent = '不支援';
      el.classList.add('is-denied');
    } else if (perm === 'granted') {
      el.textContent = '已授權';
      el.classList.add('is-granted');
    } else if (perm === 'denied') {
      el.textContent = '已被封鎖';
      el.classList.add('is-denied');
    } else {
      el.textContent = '待授權';
      el.classList.add('is-prompt');
    }
  }
}

async function ensureNotificationPermission() {
  if (typeof window.Notification !== 'function') {
    syncNotificationBadges();
    return 'unsupported';
  }
  if (Notification.permission === 'default') {
    try {
      await Notification.requestPermission();
    } catch {}
  }
  syncNotificationBadges();
  return Notification.permission;
}

function showScanAlertToast({ profile = 'fx', title, body, firstMatch = null }) {
  if (!scanAlertToastStack) {
    scanAlertToastStack = document.createElement('div');
    scanAlertToastStack.className = 'scan-alert-toast-stack';
    scanAlertToastStack.setAttribute('role', 'region');
    scanAlertToastStack.setAttribute('aria-label', '新掛單即時提醒');
    document.body.append(scanAlertToastStack);
  }
  const toast = document.createElement('div');
  toast.className = `scan-alert-toast${profile === 'metal' ? ' is-metal' : ''}`;

  const head = document.createElement('div');
  head.className = 'scan-alert-toast-head';
  const titleSpan = document.createElement('span');
  titleSpan.textContent = title;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'scan-alert-toast-close';
  closeBtn.setAttribute('aria-label', '關閉提醒');
  closeBtn.textContent = '✕';
  head.append(titleSpan, closeBtn);

  const bodyEl = document.createElement('div');
  bodyEl.className = 'scan-alert-toast-body';
  bodyEl.textContent = body;

  const actions = document.createElement('div');
  actions.className = 'scan-alert-toast-actions';
  if (firstMatch) {
    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'scan-alert-toast-btn';
    jumpBtn.textContent = `立即查看 ${firstMatch.pair} 圖表`;
    jumpBtn.addEventListener('click', () => {
      openRangeMatch(firstMatch);
      toast.remove();
    });
    actions.append(jumpBtn);
  }

  toast.append(head, bodyEl);
  if (actions.childNodes.length) toast.append(actions);

  let timer = setTimeout(() => toast.remove(), 15_000);
  toast.addEventListener('mouseenter', () => clearTimeout(timer));
  toast.addEventListener('mouseleave', () => {
    timer = setTimeout(() => toast.remove(), 6_000);
  });
  closeBtn.addEventListener('click', () => {
    clearTimeout(timer);
    toast.remove();
  });

  scanAlertToastStack.prepend(toast);
  while (scanAlertToastStack.children.length > 3) {
    scanAlertToastStack.lastElementChild?.remove();
  }
}

function playScanAlert(soundCheckbox, { profile = 'fx', force = false } = {}) {
  if (!force && !(soundCheckbox ?? scanSoundInput).checked) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedScanAudioCtx) sharedScanAudioCtx = new AudioCtx();
    const ctx = sharedScanAudioCtx;
    if (ctx.state === 'suspended') void ctx.resume();

    const master = ctx.createDynamicsCompressor();
    master.threshold.setValueAtTime(-10, ctx.currentTime);
    master.knee.setValueAtTime(12, ctx.currentTime);
    master.ratio.setValueAtTime(6, ctx.currentTime);
    master.attack.setValueAtTime(0.003, ctx.currentTime);
    master.release.setValueAtTime(0.15, ctx.currentTime);
    master.connect(ctx.destination);

    // Distinct, unmistakable multi-round trading terminal chimes
    // [offsetSec, freqHz, durSec, peakGain, harmonicMult]
    const sequences = {
      fx: [
        [0.00, 1046.50, 0.13, 0.40, 2.0],
        [0.11, 1318.51, 0.13, 0.42, 2.0],
        [0.22, 1567.98, 0.22, 0.44, 2.0],
        [0.50, 1046.50, 0.13, 0.42, 2.0],
        [0.61, 1318.51, 0.13, 0.44, 2.0],
        [0.72, 1567.98, 0.16, 0.45, 2.0],
        [0.86, 2093.00, 0.42, 0.46, 1.5],
      ],
      metal: [
        [0.00, 880.00, 0.16, 0.42, 2.0],
        [0.15, 1318.51, 0.16, 0.44, 1.5],
        [0.30, 1760.00, 0.28, 0.46, 2.0],
        [0.64, 880.00, 0.16, 0.44, 2.0],
        [0.79, 1318.51, 0.16, 0.46, 1.5],
        [0.94, 1760.00, 0.46, 0.48, 2.0],
      ],
      basic: [
        [0.00, 987.77, 0.14, 0.34, 2.0],
        [0.15, 1318.51, 0.24, 0.36, 2.0],
      ],
    };

    const notes = sequences[profile] || sequences.fx;
    const now = ctx.currentTime + 0.01;
    for (const [offset, freq, dur, peak, overtoneMult] of notes) {
      const startAt = now + offset;
      // Fundamental (triangle wave cuts through laptop speakers much better than pure sine)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, startAt);
      gain1.gain.setValueAtTime(0.0001, startAt);
      gain1.gain.linearRampToValueAtTime(peak, startAt + 0.012);
      gain1.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
      osc1.connect(gain1);
      gain1.connect(master);
      osc1.start(startAt);
      osc1.stop(startAt + dur + 0.03);

      // Bright harmonic overtone for crispness
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(freq * overtoneMult, startAt);
      gain2.gain.setValueAtTime(0.0001, startAt);
      gain2.gain.linearRampToValueAtTime(peak * 0.35, startAt + 0.01);
      gain2.gain.exponentialRampToValueAtTime(0.0001, startAt + dur * 0.85);
      osc2.connect(gain2);
      gain2.connect(master);
      osc2.start(startAt);
      osc2.stop(startAt + dur + 0.03);
    }
  } catch {}
}

function triggerScanPopupNotification({
  profile = 'fx',
  newMatches = [],
  popupCheckbox = null,
  isTest = false,
  skipToast = false,
  formation = false,
} = {}) {
  const badgeText = profile === 'metal' ? '金銀貴金屬' : (profile === 'fx' ? 'FX 外匯' : '基礎型態');
  const first = newMatches[0] || null;
  let title = '';
  let body = '';

  if (isTest) {
    title = `🔔 [${badgeText}] 提示音＆背景通知測試`;
    body = formation
      ? '掃描到剛成形、尚未觸價的策略時會提醒。'
      : '當有「未觸價新掛單」且網頁在背景時，系統會彈出此通知；點擊通知即可立刻跳回本頁並開啟該商品圖表。';
  } else if (first && formation) {
    const extraCount = newMatches.length > 1 ? `（共 ${newMatches.length} 筆）` : '';
    title = `🔔 策略剛成形 · ${first.pair} · ${intervalMeta[first.interval].label}${extraCount}`;
    body = `${scanPatternLabels[first.kind] || first.kind} · ${first.rr}R`;
  } else if (first) {
    const digits = quoteDigits[first.pair];
    const kindLabel = scanPatternLabels[first.kind] || first.kind;
    const extraCount = newMatches.length > 1 ? `（共 ${newMatches.length} 筆新型態）` : '';
    title = `🔔 [${badgeText}] 新掛單：${first.pair} ${extraCount}`.trim();
    const parts = [kindLabel];
    if (Number.isFinite(first.entry)) parts.push(`掛單 ${first.entry.toFixed(digits)}`);
    if (Number.isFinite(first.sl)) parts.push(`SL ${first.sl.toFixed(digits)}`);
    if (Number.isFinite(first.target)) parts.push(`TP ${first.target.toFixed(digits)}`);
    body = `${parts.join(' · ')}（點擊立即切回圖表）`;
  } else {
    return;
  }

  // 1. High-visibility in-page floating toast
  if (!skipToast) {
    showScanAlertToast({ profile, title, body, firstMatch: first });
  }

  // 2. If page is in background, flash tab title & try to focus window
  if (document.hidden && !isTest) {
    startTitleAlertFlash(
      formation ? title : `🔔【新掛單】${first.pair} (${badgeText})`,
      formation ? `⚡ ${newMatches.length} 筆策略剛成形` : `⚡ ${newMatches.length} 筆未觸價新掛單！`,
    );
    if (!popupCheckbox || popupCheckbox.checked) {
      try { window.focus(); } catch {}
    }
  }

  // 3. OS Desktop Notification (stays on screen with requireInteraction; click jumps straight back to tab)
  const popupEnabled = isTest || !popupCheckbox || popupCheckbox.checked;
  if (!popupEnabled || typeof window.Notification !== 'function') return;
  if (Notification.permission !== 'granted') return;

  try {
    const notif = new Notification(title, {
      body,
      tag: `fx-scan-${profile}-${Date.now()}`,
      requireInteraction: !isTest,
      renotify: true,
      silent: false,
    });
    notif.onclick = () => {
      try { window.focus(); } catch {}
      stopTitleAlertFlash();
      if (first) openRangeMatch(first);
      notif.close();
    };
  } catch {}
}

syncNotificationBadges();

async function fetchScanCandlesCached(pair, interval, callerSignal) {
  if (callerSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const key = `${pair}|${interval}`;
  const now = Date.now();
  const cached = scanCandleCache.get(key);
  if (cached && cached.candles && now - cached.ts < SCAN_CACHE_TTL_MS) {
    return cached.candles;
  }

  let inflight = cached?.inflight;
  if (!inflight) {
    const netCtrl = new AbortController();
    const timeout = setTimeout(() => netCtrl.abort(), 8_000);
    inflight = (cryptoInstruments[pair]
      ? fetchBitstamp(pair, interval, { limit: 300, signal: netCtrl.signal, closedOnly: false })
      : fetchBiquote(pair, interval, netCtrl.signal, { closedOnly: false, scanWindow: true }))
      .then(({ candles }) => {
        scanCandleCache.set(key, { ts: Date.now(), candles, inflight: null });
        return candles;
      })
      .catch((error) => {
        scanCandleCache.delete(key);
        throw error;
      })
      .finally(() => clearTimeout(timeout));
    scanCandleCache.set(key, { ts: now, candles: null, inflight });
  }

  if (!callerSignal) return inflight;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    if (callerSignal.aborted) {
      onAbort();
      return;
    }
    callerSignal.addEventListener('abort', onAbort, { once: true });
    inflight.then(
      (res) => {
        callerSignal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        callerSignal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function autoScanIntervalMs(stepSec) {
  if (stepSec === 180) return 10_000;
  if (stepSec === 300) return 30_000;
  return Math.max(10_000, Math.round((stepSec * 1_000) / 6));
}

function formatScanCountdown(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1_000));
  const hours = Math.floor(totalSec / 3_600);
  const mins = Math.floor((totalSec % 3_600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours} 小時 ${mins} 分 ${secs} 秒`;
  if (mins > 0) return `${mins} 分 ${secs} 秒`;
  return `${secs} 秒`;
}

function buildRangeMatchRow(result, { isNew, formatter }) {
  const digits = quoteDigits[result.pair];
  const row = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `button range-match is-pending-valid${isNew ? ' is-new' : ''}`;
  const instrument = document.createElement('strong');
  instrument.textContent = `${result.pair} · ${intervalMeta[result.interval].label} · ${scanPatternLabels[result.kind]}`;
  const bounds = document.createElement('span');
  if (result.kind === 'false-breakdown' || result.kind === 'false-breakout') {
    const extremeTag = result.kind === 'false-breakdown' ? '破底' : '破頂';
    bounds.textContent = `壓力 ${result.upper.toFixed(digits)} · 支撐 ${result.lower.toFixed(digits)} · ${extremeTag} ${result.extreme.toFixed(digits)} · 滿足點 ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'ascending-triangle' || result.kind === 'descending-triangle') {
    bounds.textContent = `壓力 ${result.upper.toFixed(digits)} · 支撐 ${result.lower.toFixed(digits)} · 滿足點 ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'pullback-buy') {
    bounds.textContent = `前高 ${result.upper.toFixed(digits)} · 前低防守 ${result.lower.toFixed(digits)} · 量比 ${result.volRatio.toFixed(1)}×`;
  } else {
    bounds.textContent = `上緣 ${result.upper.toFixed(digits)} · 下緣 ${result.lower.toFixed(digits)}`;
  }

  const tail = document.createElement('span');
  tail.className = 'range-archive-note';
  tail.textContent = `成形 ${formatter.format(result.formedAt * 1_000)}`;
  button.append(instrument, bounds, tail);
  button.addEventListener('click', () => openRangeMatch(result));
  row.append(button);
  return row;
}

function renderRangeMatches(matches, list, newKeys) {
  const formatter = new Intl.DateTimeFormat('zh-TW', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  matches.sort((a, b) => b.formedAt - a.formedAt || a.pair.localeCompare(b.pair));
  list.replaceChildren(...matches.map(result => buildRangeMatchRow(result, {
    isNew: newKeys.has(rangeMatchKey(result)),
    formatter,
  })));
  list.hidden = !matches.length;
}

function createPatternScanner({
  intervalInputsEl,
  patternSelectEl,
  runBtnEl,
  autoBtnEl,
  soundInputEl,
  soundTestBtnEl = null,
  popupInputEl = null,
  alertProfile = 'fx',
  statusEl,
  resultsEl,
  filterPair = () => true,
  resolveKinds,
  nounLabel,
  idleStatusText,
}) {
  const state = {
    active: false,
    timer: null,
    countdownTimer: null,
    abortController: null,
    nextAt: 0,
    backoff: false,
    lastSummary: '',
    seenKeys: new Set(),
    hasBaseline: false,
    epoch: 0,
  };

  function getSelectedInterval() {
    return intervalInputsEl.find((input) => input.checked)?.value ?? '5m';
  }

  function clearTimers() {
    clearTimeout(state.timer);
    clearInterval(state.countdownTimer);
    state.timer = null;
    state.countdownTimer = null;
  }

  function updateCountdown() {
    if (!state.active || !state.nextAt) return;
    const remaining = state.nextAt - Date.now();
    const waitText = state.backoff
      ? `${formatScanCountdown(remaining)}後自動重試`
      : `下次 ${intervalMeta[getSelectedInterval()].label}掃描 ${formatScanCountdown(remaining)}後`;
    statusEl.textContent = state.lastSummary ? `${state.lastSummary} · ${waitText}` : waitText;
  }

  function syncAutoBtn() {
    autoBtnEl.setAttribute('aria-pressed', String(state.active));
    autoBtnEl.classList.toggle('button-auto-active', state.active);
    autoBtnEl.textContent = state.active ? '停止自動掃描' : '自動持續掃描';
  }

  function setControlsDisabled(disabled) {
    runBtnEl.disabled = disabled;
    patternSelectEl.disabled = disabled;
    for (const input of intervalInputsEl) input.disabled = disabled;
  }

  function stopAuto(keepSummary = true) {
    state.active = false;
    state.epoch++;
    state.backoff = false;
    state.nextAt = 0;
    clearTimers();
    state.abortController?.abort();
    state.abortController = null;
    setControlsDisabled(false);
    syncAutoBtn();
    if (keepSummary && state.lastSummary) {
      statusEl.textContent = `${state.lastSummary} · 已停止自動掃描`;
    }
  }

  function scheduleNext(delayOverrideMs = 0) {
    clearTimers();
    if (!state.active) return;
    const interval = getSelectedInterval();
    const stepSec = intervalMeta[interval].stepSec;
    const nowMs = Date.now();
    state.backoff = delayOverrideMs > 0;
    const waitMs = delayOverrideMs > 0 ? delayOverrideMs : autoScanIntervalMs(stepSec);
    state.nextAt = nowMs + waitMs;
    const epoch = state.epoch;
    updateCountdown();
    state.countdownTimer = setInterval(updateCountdown, 1_000);
    state.timer = setTimeout(() => {
      if (!state.active || state.epoch !== epoch) return;
      clearTimers();
      void runScan({ fromAuto: true });
    }, waitMs);
  }

  async function runScan({ fromAuto = false, force = false } = {}) {
    if (runBtnEl.disabled && !force) return;

    const interval = getSelectedInterval();
    const pattern = patternSelectEl.value;
    if (!fromAuto) {
      resultsEl.replaceChildren();
      resultsEl.hidden = true;
      clearTimers();
    }

    state.abortController?.abort();
    const epoch = ++state.epoch;
    const runAbort = new AbortController();
    state.abortController = runAbort;

    const jobs = [...pairInput.options]
      .map(({ value: pair }) => pair)
      .filter(filterPair)
      .map((pair) => ({ pair, interval }));
    const asOf = Math.floor(Date.now() / 1_000);
    const kinds = resolveKinds(pattern);
    const matches = [];
    let cursor = 0;
    let checked = 0;
    let failed = 0;
    let unavailable = 0;
    let rateLimited = false;
    let retryAfterMs = 60_000;
    setControlsDisabled(true);
    statusEl.textContent = `${fromAuto ? '自動掃描中' : '掃描中'}（${intervalMeta[interval].label}）· 0 / ${jobs.length}`;

    async function scanNext() {
      while (!rateLimited && !runAbort.signal.aborted && cursor < jobs.length) {
        const { pair, interval: targetInterval } = jobs[cursor++];
        try {
          const data = await fetchScanCandlesCached(pair, targetInterval, runAbort.signal);
          const step = intervalMeta[targetInterval].stepSec;
          const isClosed = (time) => isFxBarClosed(time, targetInterval, pair);
          let ready = false;
          const pairFound = [];
          for (const kind of kinds) {
            const result = patternScanners[kind](data, step, asOf, isClosed);
            ready ||= result.ready;
            if (result.match) pairFound.push({ ...result.match, pair, interval: targetInterval, kind });
          }
          matches.push(...pairFound);
          if (ready) checked++;
          else unavailable++;
        } catch (error) {
          if (runAbort.signal.aborted) return;
          failed++;
          if (error.code === 429) {
            rateLimited = true;
            if (Number.isFinite(error.retryAfterMs) && error.retryAfterMs > retryAfterMs) {
              retryAfterMs = error.retryAfterMs;
            }
          }
        }
        if (runAbort.signal.aborted) return;
        const completed = checked + unavailable + failed;
        if (completed % 4 === 0 || completed === jobs.length) {
          statusEl.textContent = `${fromAuto ? '自動掃描中' : '掃描中'}（${intervalMeta[interval].label}）· ${completed} / ${jobs.length}`;
        }
      }
    }

    const concurrency = fromAuto ? Math.min(4, jobs.length) : Math.min(6, jobs.length);
    try {
      await Promise.all(Array.from({ length: concurrency }, scanNext));
      if (runAbort.signal.aborted || epoch !== state.epoch) return;

      const newKeys = new Set();
      if (state.active) {
        for (const result of matches) {
          const key = rangeMatchKey(result);
          if (state.hasBaseline && !state.seenKeys.has(key)) newKeys.add(key);
          state.seenKeys.add(key);
        }
        if (state.seenKeys.size > 400) {
          state.seenKeys = new Set(matches.map(rangeMatchKey));
        }
        state.hasBaseline = true;
      }

      if (!(fromAuto && rateLimited && checked === 0)) {
        renderRangeMatches(matches, resultsEl, newKeys);
      }
      if (newKeys.size > 0) {
        const newFormations = matches.filter((m) => newKeys.has(rangeMatchKey(m)));
        playScanAlert(soundInputEl, { profile: alertProfile });
        triggerScanPopupNotification({
          profile: alertProfile,
          newMatches: newFormations,
          popupCheckbox: popupInputEl,
        });
      }

      const summary = [
        `${intervalMeta[interval].label} 已判讀 ${checked} / ${jobs.length} 組`,
        matches.length ? `找到 ${matches.length} 筆剛成形的${nounLabel}` : `沒找到剛成形的${nounLabel}`,
        ...(newKeys.size ? [`新增 ${newKeys.size} 筆`] : []),
      ];
      if (unavailable) summary.push(`${unavailable} 組資料較舊或不足`);
      if (failed) summary.push(`${failed} 組載入失敗`);
      if (rateLimited) summary.push('來源暫時限流');
      state.lastSummary = summary.join(' · ');
      statusEl.textContent = state.lastSummary;
    } finally {
      if (state.abortController === runAbort) state.abortController = null;
      if (epoch === state.epoch) {
        setControlsDisabled(false);
        if (state.active) {
          scheduleNext(rateLimited ? Math.max(retryAfterMs, 60_000) : 0);
        }
      }
    }
  }

  function handleConfigChange() {
    state.seenKeys.clear();
    state.hasBaseline = false;
    state.lastSummary = '';
    resultsEl.replaceChildren();
    resultsEl.hidden = true;
    if (state.active) {
      clearTimers();
      void runScan({ fromAuto: true, force: true });
    } else {
      statusEl.textContent = idleStatusText;
    }
  }

  runBtnEl?.addEventListener('click', () => void runScan({ fromAuto: false }));
  autoBtnEl?.addEventListener('click', () => {
    if (state.active) {
      stopAuto(true);
      return;
    }
    unlockScanAudio();
    if (!popupInputEl || popupInputEl.checked) void ensureNotificationPermission();
    state.active = true;
    state.seenKeys.clear();
    state.hasBaseline = false;
    state.lastSummary = '';
    syncAutoBtn();
    void runScan({ fromAuto: true, force: true });
  });
  soundTestBtnEl?.addEventListener('click', () => {
    unlockScanAudio();
    playScanAlert(soundInputEl, { profile: alertProfile, force: true });
    const wantPopup = !popupInputEl || popupInputEl.checked;
    triggerScanPopupNotification({
      profile: alertProfile,
      popupCheckbox: popupInputEl,
      isTest: true,
    });
    if (wantPopup && typeof window.Notification === 'function' && Notification.permission === 'default') {
      void ensureNotificationPermission().then((perm) => {
        if (perm === 'granted') {
          triggerScanPopupNotification({
            profile: alertProfile,
            popupCheckbox: popupInputEl,
            isTest: true,
            skipToast: true,
          });
        }
      });
    }
  });
  popupInputEl?.addEventListener('change', () => {
    if (popupInputEl.checked) void ensureNotificationPermission();
  });
  patternSelectEl?.addEventListener('change', handleConfigChange);
  for (const input of intervalInputsEl) {
    input.addEventListener('change', handleConfigChange);
  }

  return { runScan, stopAuto };
}

createPatternScanner({
  intervalInputsEl: scanIntervalInputs,
  patternSelectEl: scanPatternInput,
  runBtnEl: scanRunBtn,
  autoBtnEl: scanAutoBtn,
  soundInputEl: scanSoundInput,
  alertProfile: 'basic',
  statusEl: scanStatusEl,
  resultsEl: scanResultsEl,
  filterPair: () => true,
  resolveKinds: (pattern) => (pattern === 'all-basic' || pattern === 'all' ? basicPatternKinds : [pattern]),
  nounLabel: '基礎型態',
  idleStatusText: '使用已收盤 K 線掃描 39 組商品剛成形的基礎技術型態：橫盤箱型、上升／下降三角形、破底翻／破頂翻、回後買上漲（點選自動畫出支撐壓力與滿足點）。',
});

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
ema200Toggle?.addEventListener('change', () => {
  ema200Series.applyOptions({ visible: ema200Toggle.checked });
});
stLinesToggle?.addEventListener('change', () => {
  const visible = Boolean(stLinesToggle.checked);
  stSlowSeries.applyOptions({ visible });
  stMidSeries.applyOptions({ visible });
});
bbToggle.addEventListener('change', () => {
  bbSeries.upper.applyOptions({ visible: bbToggle.checked });
  bbSeries.lower.applyOptions({ visible: bbToggle.checked });
});
oscToggle.addEventListener('change', syncOscillatorPane);
for (const input of [...planDirInputs, ...planPresetInputs, planLinesToggle]) {
  input.addEventListener('change', () => {
    updateOrderPlan();
    if (replay.active && planPresetInputs.includes(input)) applySuggestedReplayLots();
  });
}
planEntryInput.addEventListener('input', updateOrderPlan);
planLockBtn.addEventListener('click', () => {
  const current = bars.at(-1);
  if (!current || !Number.isFinite(current.close) || current.close <= 0) return;
  planEntryInput.value = valueText(current.close);
  updateOrderPlan();
});
planLiveBtn.addEventListener('click', () => {
  planEntryInput.value = '';
  updateOrderPlan();
  if (replay.active) applySuggestedReplayLots();
});

replayToggle.addEventListener('click', () => {
  const pair = selection?.pair || pairInput?.value || 'USD/JPY';
  const interval = selection?.interval || intervalInputs.find((i) => i.checked)?.value || '5m';
  const source = selection?.source || sourceInput?.value;
  const q = new URLSearchParams({ pair, interval });
  if (['demo', 'oanda'].includes(source)) q.set('source', source);
  window.location.href = `./replay.html?${q.toString()}`;
});
replayExitBtn.addEventListener('click', () => exitReplay(true));
replayMoreBtn.addEventListener('click', () => void loadOlderHistory());
simLotsAutoBtn.addEventListener('click', applySuggestedReplayLots);
replayPrevBtn.addEventListener('click', () => {
  stopReplayPlay();
  stepReplay(-1);
});
replayNextBtn.addEventListener('click', () => {
  stopReplayPlay();
  stepReplay(1);
});
replayPlayBtn.addEventListener('click', toggleReplayPlay);
replaySpeedInput.addEventListener('change', () => {
  if (replay.playing) {
    stopReplayPlay();
    toggleReplayPlay();
  }
});
replaySlider.addEventListener('input', () => {
  stopReplayPlay();
  replay.pickStart = false;
  setReplayIndex(Number(replaySlider.value));
});
replayPickBtn.addEventListener('click', () => {
  if (!replay.active) return;
  stopReplayPlay();
  replay.pickStart = !replay.pickStart;
  if (replay.pickStart) {
    clearRangeLines();
    drawVisibleBars(fullBars, true);
  } else {
    drawVisibleBars(fullBars.slice(0, replay.index), true);
    detectReplayPatterns({ fromStepForward: false });
    applyAnalysisToChart(false);
  }
  updateReplayUi();
});
replayDetectToggle.addEventListener('change', () => {
  if (!replay.active) return;
  replay.seenPatternKeys.clear();
  detectReplayPatterns({ fromStepForward: false });
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
});
simBuyBtn.addEventListener('click', () => simOpen(1));
simSellBtn.addEventListener('click', () => simOpen(-1));
simCloseBtn.addEventListener('click', simClose);
simResetBtn.addEventListener('click', resetReplayAccount);

chart.subscribeClick(({ time }) => {
  if (!replay.active || !replay.pickStart || time == null) return;
  const idx = fullBars.findIndex((bar) => sameTime(bar.time, time));
  if (idx < 0) return;
  replay.pickStart = false;
  replay.seenPatternKeys.clear();
  setReplayIndex(idx + 1, { notifyPatterns: false });
  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, replay.index - Math.min(getDefaultVisibleBars(), replay.index)),
    to: replay.index + 8,
  });
});

document.addEventListener('keydown', (event) => {
  if (!replay.active) return;
  const tag = event.target?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (event.code === 'Space') {
    event.preventDefault();
    toggleReplayPlay();
  } else if (event.code === 'ArrowRight') {
    event.preventDefault();
    stopReplayPlay();
    stepReplay(1);
  } else if (event.code === 'ArrowLeft') {
    event.preventDefault();
    stopReplayPlay();
    stepReplay(-1);
  }
});

chart.subscribeCrosshairMove(({ time, seriesData, paneIndex }) => {
  const hovered = seriesData.get(candles);
  if (hovered && time != null) {
    hoveredTime = time;
    displayCandle(hovered, time);
    if (paneIndex === 0 && Number.isFinite(hovered.close)) {
      chart.setCrosshairPosition(hovered.close, time, candles);
    }
  } else {
    hoveredTime = undefined;
    displayCandle(bars.at(-1), bars.at(-1)?.time);
  }
});
let lastEdgeLoadAt = 0;
chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
  if (!range || !fullBars.length || replay.loadingOlder || replay.noMoreOlder || selection?.source === 'demo') return;
  if (range.from <= 10) {
    const now = Date.now();
    if (now - lastEdgeLoadAt > 800) {
      lastEdgeLoadAt = now;
      void loadOlderHistory({ silent: true });
    }
  }
});

$('reset').addEventListener('click', resetView);
$('retry').addEventListener('click', () => void refresh(true));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && selection.source !== 'demo') void refresh(true);
});

const guideDialog = $('guide-dialog');
const guideOpenBtn = $('guide-open');
const guideInlineOpenBtn = $('guide-inline-open');
const guideCloseBtn = $('guide-close');
const guideTabBtns = [...document.querySelectorAll('[data-guide-tab]')];
const guidePanels = [...document.querySelectorAll('[data-guide-panel]')];

function openGuideModal() {
  if (!guideDialog) return;
  if (typeof guideDialog.showModal === 'function') {
    if (!guideDialog.open) guideDialog.showModal();
  } else {
    guideDialog.setAttribute('open', '');
  }
}

function closeGuideModal() {
  if (!guideDialog) return;
  if (typeof guideDialog.close === 'function' && guideDialog.open) guideDialog.close();
  else guideDialog.removeAttribute('open');
}

guideOpenBtn?.addEventListener('click', openGuideModal);
guideInlineOpenBtn?.addEventListener('click', openGuideModal);
guideCloseBtn?.addEventListener('click', closeGuideModal);
guideDialog?.addEventListener('click', (event) => {
  if (event.target === guideDialog) closeGuideModal();
});
for (const tabBtn of guideTabBtns) {
  tabBtn.addEventListener('click', () => {
    const target = tabBtn.dataset.guideTab;
    for (const btn of guideTabBtns) {
      btn.setAttribute('aria-selected', String(btn === tabBtn));
    }
    for (const panel of guidePanels) {
      panel.hidden = panel.dataset.guidePanel !== target;
    }
  });
}

function initPanelVisibilityControls() {
  if (zoomInBtn) return;
  const STORAGE_KEY = 'fx_panel_visibility_v1';
  const toggleBtn = $('layout-toggle-btn');
  const panel = $('layout-panel');
  const countPill = $('layout-count-pill');
  const showAllBtn = $('layout-show-all');
  const cleanModeBtn = $('layout-clean-mode');
  const workspaceEl = document.querySelector('.workspace');
  const checkboxes = [...document.querySelectorAll('[data-panel-toggle]')];
  if (!toggleBtn || !panel || !checkboxes.length) return;

  const targetSelectors = {
    pageHeading: ['.page-heading'],
    macro: ['#macro-radar'],
    basicScan: ['.basic-scan'],
    toolbar: ['.toolbar'],
    headerActions: ['.header-actions'],
    ohlc: ['.ohlc'],
    orderPlan: ['#order-plan-bar'],
    oscLegend: ['#osc-legend'],
    chartFooter: ['.chart-footer'],
  };

  const keys = Object.keys(targetSelectors);
  const visibility = Object.fromEntries(keys.map((k) => [k, true]));

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        for (const k of keys) {
          if (typeof saved[k] === 'boolean') visibility[k] = saved[k];
        }
      }
    }
  } catch { /* ignore storage errors */ }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(visibility)); } catch { /* ignore */ }
  }

  function applyVisibility() {
    let enabledCount = 0;
    for (const key of keys) {
      const shown = visibility[key] !== false;
      if (shown) enabledCount += 1;
      for (const sel of targetSelectors[key]) {
        const el = document.querySelector(sel);
        if (el) el.classList.toggle('panel-user-hidden', !shown);
      }
    }
    for (const cb of checkboxes) {
      const key = cb.dataset.panelToggle;
      if (key in visibility) cb.checked = visibility[key] !== false;
    }
    if (countPill) countPill.textContent = `${enabledCount}/${keys.length}`;
    if (workspaceEl) {
      const isClean = enabledCount === 0;
      workspaceEl.classList.toggle('is-clean-view', isClean);
    }
  }

  function setMenuOpen(open) {
    panel.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', String(open));
  }

  toggleBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    setMenuOpen(panel.hidden);
  });

  panel.addEventListener('click', (event) => event.stopPropagation());

  document.addEventListener('click', () => {
    if (!panel.hidden) setMenuOpen(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) setMenuOpen(false);
  });

  for (const cb of checkboxes) {
    cb.addEventListener('change', () => {
      const key = cb.dataset.panelToggle;
      if (!(key in visibility)) return;
      visibility[key] = cb.checked;
      save();
      applyVisibility();
    });
  }

  showAllBtn?.addEventListener('click', () => {
    for (const k of keys) visibility[k] = true;
    save();
    applyVisibility();
  });

  cleanModeBtn?.addEventListener('click', () => {
    for (const k of keys) visibility[k] = false;
    save();
    applyVisibility();
  });

  applyVisibility();
}


initPanelVisibilityControls();
syncOscillatorPane();
changeSelection();
