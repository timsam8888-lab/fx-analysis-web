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
const strategyModeInputs = [...document.querySelectorAll('[name="strategy-mode"]')];
const rsiModeInputs = [...document.querySelectorAll('[name="rsi-mode"]')];
const dowSideInputs = [...document.querySelectorAll('[name="dow-side"]')];
const bbToggle = $('bb');
const oscToggle = $('osc');
const signalsToggle = $('signals');
const strategyBar = $('strategy-bar');
const chartEl = $('chart');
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
const replaySpeedInput = $('replay-speed');
const replaySlider = $('replay-slider');
const replayExitBtn = $('replay-exit');
const simBuyBtn = $('sim-buy');
const simSellBtn = $('sim-sell');
const simCloseBtn = $('sim-close');
const simResetBtn = $('sim-reset');
const btDetailsToggle = $('bt-details-toggle');
const backtestDrawer = $('backtest-drawer');

const quoteDigits = { 'EUR/USD': 5, 'USD/JPY': 3, 'GBP/USD': 5 };
const pipSizes = { 'EUR/USD': 0.0001, 'USD/JPY': 0.01, 'GBP/USD': 0.0001 };
const backtestSpreads = { 'EUR/USD': 0.00008, 'USD/JPY': 0.010, 'GBP/USD': 0.00010 };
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
const chart = library.createChart(chartEl, {
  autoSize: true,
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
  { window: 50, toggle: $('sma50'), color: '#a8681c' },
].map((mean) => ({
  ...mean,
  series: chart.addSeries(library.LineSeries, {
    color: mean.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  }),
}));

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
const replay = {
  active: false,
  playing: false,
  pickStart: false,
  index: 0,
  timer: null,
  position: null,
  trades: [],
  markers: [],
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

function getStrategyMode() {
  return strategyModeInputs.find((input) => input.checked)?.value || 'meanrev';
}

function getRsiThreshold() {
  return Number(rsiModeInputs.find((input) => input.checked)?.value || 30);
}

function getDowBothSides() {
  return dowSideInputs.find((input) => input.checked)?.value === 'both';
}

function usesKrakenPrimary(sel = selection) {
  return sel?.source === 'live' && Boolean(krakenPairs[sel.pair]);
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
  const key = time != null ? formatBarTime(time) : '';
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

function computeTechnicalAnalysis(data, pair) {
  const n = data.length;
  const mode = getStrategyMode();
  const rsiLo = getRsiThreshold();
  const bothSides = getDowBothSides();
  const sma20 = new Float64Array(n).fill(NaN);
  const sma50 = new Float64Array(n).fill(NaN);
  const upper = new Float64Array(n).fill(NaN);
  const lower = new Float64Array(n).fill(NaN);
  const rsi = new Float64Array(n).fill(NaN);
  const atr = new Float64Array(n).fill(NaN);
  const adx = new Float64Array(n).fill(NaN);

  const upperPoints = [];
  const lowerPoints = [];
  const rsiPoints = [];
  const adxPoints = [];
  const rsiByTime = new Map();
  const adxByTime = new Map();

  for (let i = 19; i < n; i++) {
    let sum = 0;
    for (let j = i - 19; j <= i; j++) sum += data[j].close;
    const mean = sum / 20;
    let variance = 0;
    for (let j = i - 19; j <= i; j++) variance += (data[j].close - mean) ** 2;
    const sd = Math.sqrt(variance / 20);
    sma20[i] = mean;
    upper[i] = mean + 2 * sd;
    lower[i] = mean - 2 * sd;
    upperPoints.push({ time: data[i].time, value: upper[i] });
    lowerPoints.push({ time: data[i].time, value: lower[i] });
  }
  let sum50 = 0;
  for (let i = 0; i < n; i++) {
    sum50 += data[i].close;
    if (i >= 50) sum50 -= data[i - 50].close;
    if (i >= 49) sma50[i] = sum50 / 50;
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
        atr[i] = smoothTR / 14;
        const pdi = smoothTR ? (100 * smoothP) / smoothTR : 0;
        const mdi = smoothTR ? (100 * smoothM) / smoothTR : 0;
        dx[i] = pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
      }
    } else {
      smoothTR = smoothTR - smoothTR / 14 + tr[i];
      smoothP = smoothP - smoothP / 14 + pdm[i];
      smoothM = smoothM - smoothM / 14 + mdm[i];
      atr[i] = smoothTR / 14;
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

  const spread = backtestSpreads[pair] ?? 0.0001;
  const pipSize = pipSizes[pair] ?? 0.0001;
  const markers = [];
  const tradeList = [];
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let cumPips = 0;
  let peakPips = 0;
  let maxDdPips = 0;
  let winPipsSum = 0;
  let lossPipsSum = 0;
  let pos = null;
  let dowRegime = null;

  function settlePosition(exitPrice, exitTime, reason) {
    const rawPnl = pos.dir === 1 ? exitPrice - pos.entry : pos.entry - exitPrice;
    const netPnl = rawPnl - spread;
    const pips = netPnl / pipSize;
    if (netPnl > 0) {
      wins++;
      grossWin += netPnl;
      winPipsSum += pips;
    } else {
      losses++;
      grossLoss += Math.abs(netPnl);
      lossPipsSum += Math.abs(pips);
    }
    cumPips += pips;
    if (cumPips > peakPips) peakPips = cumPips;
    const dd = peakPips - cumPips;
    if (dd > maxDdPips) maxDdPips = dd;
    tradeList.push({
      id: tradeList.length + 1,
      dir: pos.dir,
      entryTime: pos.entryTime,
      entry: pos.entry,
      exitTime,
      exit: exitPrice,
      reason,
      pips,
      cumPips,
    });
    pos = null;
  }

  if (mode === 'meanrev') {
    const rsiHi = 100 - rsiLo;
    for (let i = 30; i < n; i++) {
      const bar = data[i];
      if (pos) {
        if (pos.dir === 1) {
          if (bar.low <= pos.sl) { settlePosition(pos.sl, bar.time, '止損'); continue; }
          if (bar.high >= pos.tp) { settlePosition(pos.tp, bar.time, '止盈'); continue; }
        } else {
          if (bar.high >= pos.sl) { settlePosition(pos.sl, bar.time, '止損'); continue; }
          if (bar.low <= pos.tp) { settlePosition(pos.tp, bar.time, '止盈'); continue; }
        }
        continue;
      }

      if (!Number.isFinite(adx[i]) || adx[i] >= 25 || !Number.isFinite(atr[i]) || atr[i] <= 0) continue;
      const prev = data[i - 1];
      if ((prev.low < lower[i - 1] || prev.close < lower[i - 1]) && rsi[i - 1] < rsiLo && bar.close > lower[i] && bar.close < sma20[i]) {
        pos = { dir: 1, entry: bar.close, entryTime: bar.time, tp: sma20[i], sl: Math.min(prev.low, bar.low) - 1.5 * atr[i] };
        markers.push({ time: bar.time, position: 'belowBar', color: '#087a67', shape: 'arrowUp', text: '多' });
      } else if ((prev.high > upper[i - 1] || prev.close > upper[i - 1]) && rsi[i - 1] > rsiHi && bar.close < upper[i] && bar.close > sma20[i]) {
        pos = { dir: -1, entry: bar.close, entryTime: bar.time, tp: sma20[i], sl: Math.max(prev.high, bar.high) + 1.5 * atr[i] };
        markers.push({ time: bar.time, position: 'aboveBar', color: '#b53247', shape: 'arrowDown', text: '空' });
      }
    }
  } else {
    // Causal Dow Theory: 頭頭高 (HH) + 底底高 (HL) + SMA20 > SMA50 -> 回後買上漲 (and optional symmetric short)
    const swingLen = 4;
    const rr = 1.5;
    const highs = [];
    const lows = [];
    let pulledBackLong = false;
    let pullbackLow = Infinity;
    let lastUsedHighIdx = -1;
    let pulledBackShort = false;
    let pullbackHigh = -Infinity;
    let lastUsedLowIdx = -1;

    for (let i = swingLen * 2 + 1; i < n; i++) {
      const bar = data[i];
      if (pos) {
        if (pos.dir === 1) {
          if (bar.low <= pos.sl) settlePosition(pos.sl, bar.time, '止損');
          else if (bar.high >= pos.tp) settlePosition(pos.tp, bar.time, '止盈');
        } else {
          if (bar.high >= pos.sl) settlePosition(pos.sl, bar.time, '止損');
          else if (bar.low <= pos.tp) settlePosition(pos.tp, bar.time, '止盈');
        }
      }

      const p = i - swingLen;
      let isPH = true;
      let isPL = true;
      for (let k = p - swingLen; k <= p + swingLen; k++) {
        if (k === p) continue;
        if (data[k].high >= data[p].high) isPH = false;
        if (data[k].low <= data[p].low) isPL = false;
      }
      if (isPH) {
        const prevH = highs.at(-1);
        const label = prevH ? (data[p].high > prevH.price ? 'HH' : 'LH') : '';
        highs.push({ idx: p, time: data[p].time, price: data[p].high, label });
        if (label === 'HH' || (bothSides && label === 'LH')) {
          markers.push({
            time: data[p].time,
            position: 'aboveBar',
            color: label === 'HH' ? '#2665d5' : '#94a3b8',
            shape: 'circle',
            text: label,
          });
        }
        pulledBackLong = false;
        pullbackLow = Infinity;
      }
      if (isPL) {
        const prevL = lows.at(-1);
        const label = prevL ? (data[p].low > prevL.price ? 'HL' : 'LL') : '';
        lows.push({ idx: p, time: data[p].time, price: data[p].low, label });
        if (label === 'HL' || (bothSides && label === 'LL')) {
          markers.push({
            time: data[p].time,
            position: 'belowBar',
            color: label === 'HL' ? '#0a8c76' : '#94a3b8',
            shape: 'circle',
            text: label,
          });
        }
        pulledBackShort = false;
        pullbackHigh = -Infinity;
      }

      if (i < 50 || !Number.isFinite(sma50[i]) || !Number.isFinite(atr[i]) || atr[i] <= 0) continue;
      if (highs.length < 2 || lows.length < 2) continue;

      const h2 = highs.at(-1);
      const h1 = highs.at(-2);
      const l2 = lows.at(-1);
      const l1 = lows.at(-2);
      const prev = data[i - 1];

      const isBullDow = h2.price > h1.price && l2.price > l1.price && sma20[i] > sma50[i] && bar.low > l2.price;
      const isBearDow = h2.price < h1.price && l2.price < l1.price && sma20[i] < sma50[i] && bar.high < h2.price;
      if (i === n - 1) {
        dowRegime = isBullDow ? 'bull' : (isBearDow ? 'bear' : 'range');
      }

      if (pulledBackLong) pullbackLow = Math.min(pullbackLow, bar.low);
      if (pulledBackShort) pullbackHigh = Math.max(pullbackHigh, bar.high);

      if (pos) continue;

      if (isBullDow && h2.idx !== lastUsedHighIdx) {
        if (bar.low <= sma20[i] || prev.low <= sma20[i - 1]) pulledBackLong = true;
        if (pulledBackLong) pullbackLow = Math.min(pullbackLow, prev.low, bar.low);
        if (pulledBackLong && bar.close > bar.open && bar.close > prev.high && bar.close > sma20[i] && pullbackLow > l2.price) {
          const sl = l2.price - 0.25 * atr[i];
          const risk = bar.close - sl;
          if (risk > spread * 3) {
            pos = { dir: 1, entry: bar.close, entryTime: bar.time, sl, tp: bar.close + risk * rr };
            lastUsedHighIdx = h2.idx;
            pulledBackLong = false;
            markers.push({ time: bar.time, position: 'belowBar', color: '#087a67', shape: 'arrowUp', text: '回買' });
          }
        }
      }

      if (bothSides && !pos && isBearDow && l2.idx !== lastUsedLowIdx) {
        if (bar.high >= sma20[i] || prev.high >= sma20[i - 1]) pulledBackShort = true;
        if (pulledBackShort) pullbackHigh = Math.max(pullbackHigh, prev.high, bar.high);
        if (pulledBackShort && bar.close < bar.open && bar.close < prev.low && bar.close < sma20[i] && pullbackHigh < h2.price) {
          const sl = h2.price + 0.25 * atr[i];
          const risk = sl - bar.close;
          if (risk > spread * 3) {
            pos = { dir: -1, entry: bar.close, entryTime: bar.time, sl, tp: bar.close - risk * rr };
            lastUsedLowIdx = l2.idx;
            pulledBackShort = false;
            markers.push({ time: bar.time, position: 'aboveBar', color: '#b53247', shape: 'arrowDown', text: '彈空' });
          }
        }
      }
    }
    markers.sort((a, b) => compareTime(a.time, b.time));
  }

  const trades = wins + losses;
  const winRate = trades ? (wins / trades) * 100 : null;
  const pf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : null);
  const avgWinPips = wins ? winPipsSum / wins : null;
  const avgLossPips = losses ? lossPipsSum / losses : null;
  const latestAdx = n > 0 ? adx[n - 1] : NaN;
  const latestRsi = n > 0 ? rsi[n - 1] : NaN;

  return {
    mode,
    option: mode === 'meanrev' ? String(rsiLo) : (bothSides ? 'both' : 'long'),
    upperPoints,
    lowerPoints,
    rsiPoints,
    adxPoints,
    rsiByTime,
    adxByTime,
    markers,
    tradeList,
    stats: {
      trades, wins, losses, winRate, pf, openPos: pos, latestAdx, latestRsi, dowRegime,
      netPips: cumPips, maxDdPips, avgWinPips, avgLossPips,
    },
  };
}

function formatPips(value, signed = true) {
  if (!Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)} pips`;
}

function focusTradeOnChart(entryTime, exitTime) {
  const startIdx = bars.findIndex((bar) => sameTime(bar.time, entryTime));
  const endIdx = bars.findIndex((bar) => sameTime(bar.time, exitTime));
  if (startIdx < 0) return;
  const rightIdx = endIdx >= startIdx ? endIdx : startIdx;
  const pad = Math.max(12, Math.round((rightIdx - startIdx) * 0.4));
  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, startIdx - pad),
    to: Math.min(bars.length + 3, rightIdx + pad),
  });
}

function renderEquitySvg(tradeList) {
  const wrap = $('equity-curve-wrap');
  if (!tradeList.length) {
    wrap.innerHTML = '<div class="equity-empty">此區間尚無已結算交易，無法繪製資金曲線</div>';
    return;
  }
  const values = [0, ...tradeList.map((t) => t.cumPips)];
  const minV = Math.min(0, ...values);
  const maxV = Math.max(0, ...values);
  const span = Math.max(maxV - minV, 1);
  const W = 720;
  const H = 150;
  const padL = 54;
  const padR = 16;
  const padT = 16;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xAt = (i) => padL + (values.length > 1 ? (i / (values.length - 1)) * plotW : plotW / 2);
  const yAt = (v) => padT + ((maxV - v) / span) * plotH;
  const yZero = yAt(0);
  const pts = values.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
  const areaPts = `${xAt(0).toFixed(1)},${yZero.toFixed(1)} ${pts} ${xAt(values.length - 1).toFixed(1)},${yZero.toFixed(1)}`;
  const finalPips = values.at(-1);
  const stroke = finalPips >= 0 ? '#087a67' : '#b53247';
  const fill = finalPips >= 0 ? '#087a671f' : '#b532471f';
  const dots = values.map((v, i) => (
    `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(v).toFixed(1)}" r="${i === values.length - 1 ? 3.5 : 2.3}" fill="${v >= 0 ? '#087a67' : '#b53247'}"><title>${i === 0 ? '起點 0.0 pips' : `第 ${i} 筆：${formatPips(v)}`}</title></circle>`
  )).join('');

  wrap.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="歷史回測累計點數資金曲線">
      <line x1="${padL}" y1="${yZero.toFixed(1)}" x2="${W - padR}" y2="${yZero.toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="4 3" stroke-width="1"/>
      <polygon points="${areaPts}" fill="${fill}"/>
      <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
      <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" font-size="10.5" fill="#64748b">${maxV.toFixed(0)}</text>
      <text x="${padL - 6}" y="${yZero.toFixed(1)}" dy="3" text-anchor="end" font-size="10.5" fill="#475569">0</text>
      <text x="${padL - 6}" y="${H - padB + 4}" text-anchor="end" font-size="10.5" fill="#64748b">${minV.toFixed(0)}</text>
      <text x="${padL}" y="${H - 5}" font-size="10.5" fill="#64748b">起點</text>
      <text x="${W - padR}" y="${H - 5}" text-anchor="end" font-size="10.5" fill="${stroke}" font-weight="700">累計 ${formatPips(finalPips)}（${tradeList.length} 筆）</text>
    </svg>`;
}

function renderBacktestDrawer() {
  if (backtestDrawer.hidden) return;
  const strategyLabel = getStrategyMode() === 'meanrev' ? '均值回歸 (BB+RSI+ADX)' : '道氏回後買上漲 (頭頭高・底底高)';
  const intervalLabel = intervalMeta[selection?.interval]?.label ?? '';
  $('bt-drawer-title').textContent = `${selection?.pair ?? ''} ${intervalLabel} · ${strategyLabel}${replay.active ? '（覆盤至目前進度）' : ''}`;

  const tbody = $('trade-tbody');
  tbody.textContent = '';

  if (!analysis || !bars.length) {
    $('bt-kpi-net').textContent = '—';
    $('bt-kpi-dd').textContent = '—';
    $('bt-kpi-avgwin').textContent = '—';
    $('bt-kpi-avgloss').textContent = '—';
    renderEquitySvg([]);
    return;
  }

  const { netPips, maxDdPips, avgWinPips, avgLossPips, trades } = analysis.stats;
  const netEl = $('bt-kpi-net');
  netEl.textContent = trades ? formatPips(netPips) : '—';
  netEl.dataset.tone = trades ? (netPips >= 0 ? 'good' : 'bad') : '';
  $('bt-kpi-dd').textContent = trades ? `-${maxDdPips.toFixed(1)} pips` : '—';
  $('bt-kpi-dd').dataset.tone = trades && maxDdPips > 0 ? 'bad' : '';
  $('bt-kpi-avgwin').textContent = avgWinPips != null ? formatPips(avgWinPips) : '—';
  $('bt-kpi-avgwin').dataset.tone = avgWinPips != null ? 'good' : '';
  $('bt-kpi-avgloss').textContent = avgLossPips != null ? `-${avgLossPips.toFixed(1)} pips` : '—';
  $('bt-kpi-avgloss').dataset.tone = avgLossPips != null ? 'bad' : '';

  renderEquitySvg(analysis.tradeList);

  if (!analysis.tradeList.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.style.textAlign = 'center';
    td.style.color = '#64748b';
    td.style.padding = '16px';
    td.textContent = '目前區間內尚無已結算的策略交易紀錄';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const frag = document.createDocumentFragment();
  for (let idx = analysis.tradeList.length - 1; idx >= 0; idx--) {
    const t = analysis.tradeList[idx];
    const tr = document.createElement('tr');
    tr.title = '點擊定位圖表至此筆交易';
    tr.addEventListener('click', () => focusTradeOnChart(t.entryTime, t.exitTime));

    const cells = [
      { text: String(t.id) },
      { htmlDir: t.dir },
      { text: formatBarTime(t.entryTime) },
      { text: valueText(t.entry) },
      { text: formatBarTime(t.exitTime) },
      { text: valueText(t.exit) },
      { text: t.reason },
      { text: formatPips(t.pips), tone: t.pips >= 0 ? 'good' : 'bad' },
      { text: formatPips(t.cumPips), tone: t.cumPips >= 0 ? 'good' : 'bad' },
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      if (c.htmlDir) {
        const span = document.createElement('span');
        span.className = `trade-dir ${c.htmlDir === 1 ? 'long' : 'short'}`;
        span.textContent = c.htmlDir === 1 ? '做多' : '做空';
        td.appendChild(span);
      } else {
        td.textContent = c.text;
        if (c.tone) td.dataset.tone = c.tone;
      }
      tr.appendChild(td);
    }
    frag.appendChild(tr);
  }
  tbody.appendChild(frag);
}

function updateStrategyPanel() {
  const mode = getStrategyMode();
  strategyBar.hidden = !signalsToggle.checked;
  $('meanrev-options').hidden = mode !== 'meanrev';
  $('dow-options').hidden = mode !== 'dow';
  if (!signalsToggle.checked) {
    backtestDrawer.hidden = true;
    btDetailsToggle.textContent = '展開明細與資金曲線';
  }

  if (!analysis || !bars.length) {
    $('regime-badge').textContent = '載入中…';
    $('regime-badge').dataset.tone = 'neutral';
    $('bt-trades').textContent = '—';
    $('bt-winrate').textContent = '—';
    $('bt-winrate').removeAttribute('data-tone');
    $('bt-pf').textContent = '—';
    $('bt-pf').removeAttribute('data-tone');
    $('bt-netpips').textContent = '—';
    $('bt-netpips').removeAttribute('data-tone');
    renderBacktestDrawer();
    return;
  }

  const { trades, wins, losses, winRate, pf, openPos, latestAdx, dowRegime, netPips } = analysis.stats;
  const badge = $('regime-badge');
  if (mode === 'meanrev') {
    if (Number.isFinite(latestAdx)) {
      if (latestAdx < 25) {
        badge.textContent = `ADX ${latestAdx.toFixed(1)} · 盤整區（適用均值回歸）`;
        badge.dataset.tone = 'good';
      } else {
        badge.textContent = `ADX ${latestAdx.toFixed(1)} · 趨勢盤（宜觀望）`;
        badge.dataset.tone = 'warn';
      }
    } else {
      badge.textContent = '資料不足';
      badge.dataset.tone = 'neutral';
    }
  } else if (dowRegime === 'bull') {
    badge.textContent = '頭頭高・底底高（多頭架構）';
    badge.dataset.tone = 'good';
  } else if (dowRegime === 'bear') {
    badge.textContent = '頭頭低・底底低（空頭架構）';
    badge.dataset.tone = 'bad';
  } else if (dowRegime === 'range') {
    badge.textContent = '震盪／道氏架構轉換中';
    badge.dataset.tone = 'neutral';
  } else {
    badge.textContent = '資料不足';
    badge.dataset.tone = 'neutral';
  }

  $('bt-trades').textContent = `${trades} 筆已結算${openPos ? '（+1 進行中）' : ''}`;
  const wrEl = $('bt-winrate');
  const goodWrCutoff = mode === 'dow' ? 45 : 55;
  const badWrCutoff = mode === 'dow' ? 38 : 45;
  if (winRate != null) {
    wrEl.textContent = `${winRate.toFixed(1)}%（${wins}勝/${losses}負）`;
    wrEl.dataset.tone = winRate >= goodWrCutoff ? 'good' : (winRate < badWrCutoff ? 'bad' : '');
  } else {
    wrEl.textContent = '無已結算訊號';
    wrEl.removeAttribute('data-tone');
  }

  const pfEl = $('bt-pf');
  if (pf === Infinity) {
    pfEl.textContent = '∞';
    pfEl.dataset.tone = 'good';
  } else if (pf != null) {
    pfEl.textContent = pf.toFixed(2);
    pfEl.dataset.tone = pf >= 1.2 ? 'good' : (pf < 1.0 ? 'bad' : '');
  } else {
    pfEl.textContent = '—';
    pfEl.removeAttribute('data-tone');
  }

  const netEl = $('bt-netpips');
  if (trades > 0) {
    netEl.textContent = formatPips(netPips);
    netEl.dataset.tone = netPips >= 0 ? 'good' : 'bad';
  } else {
    netEl.textContent = '—';
    netEl.removeAttribute('data-tone');
  }

  const noteEl = $('bt-note');
  if (openPos) {
    const dirText = openPos.dir === 1 ? '做多' : '做空';
    noteEl.textContent = `進行中：${dirText} @ ${valueText(openPos.entry)} · 目標 ${valueText(openPos.tp)} · 止損 ${valueText(openPos.sl)}`;
  } else if (mode === 'meanrev') {
    noteEl.textContent = '進場：刺穿布林＋RSI 極端後收盤站回 · 止盈：SMA 20 · 止損：1.5×ATR（已計入點差）';
  } else if (getDowBothSides()) {
    noteEl.textContent = '純道氏結構（不看 RSI/ADX）· 多：HH+HL 回測 SMA20 守前低收漲過前高｜空：LH+LL 反彈守前高收跌破前低 · 止損前低/高±0.25ATR · 止盈 1.5R';
  } else {
    noteEl.textContent = '純道氏多頭（不看 RSI/ADX）· HH+HL＋SMA20>50，回測 SMA20 守前低且陽線收過前高 · 止損前低 HL−0.25ATR · 止盈 1.5R';
  }

  renderBacktestDrawer();
}

function applyAnalysisToChart(incremental = false) {
  if (!bars.length) {
    bbSeries.upper.setData([]);
    bbSeries.lower.setData([]);
    rsiSeries?.setData([]);
    adxSeries?.setData([]);
    candleMarkers.setMarkers([]);
    lastMarkerSignature = '';
    updateStrategyPanel();
    return;
  }

  const precision = quoteDigits[selection.pair];
  const priceFormat = { type: 'price', precision, minMove: 10 ** -precision };
  bbSeries.upper.applyOptions({ priceFormat, visible: bbToggle.checked });
  bbSeries.lower.applyOptions({ priceFormat, visible: bbToggle.checked });

  if (incremental) {
    const uLast = analysis.upperPoints.at(-1);
    const lLast = analysis.lowerPoints.at(-1);
    const rLast = analysis.rsiPoints.at(-1);
    const aLast = analysis.adxPoints.at(-1);
    if (uLast) bbSeries.upper.update(uLast);
    if (lLast) bbSeries.lower.update(lLast);
    if (rLast && rsiSeries) rsiSeries.update(rLast);
    if (aLast && adxSeries) adxSeries.update(aLast);
  } else {
    bbSeries.upper.setData(analysis.upperPoints);
    bbSeries.lower.setData(analysis.lowerPoints);
    rsiSeries?.setData(analysis.rsiPoints);
    adxSeries?.setData(analysis.adxPoints);
  }

  const stratMarkers = signalsToggle.checked ? analysis.markers : [];
  const manualMarkers = replay.active ? replay.markers.filter((m) => compareTime(m.time, bars.at(-1).time) <= 0) : [];
  const activeMarkers = manualMarkers.length
    ? [...stratMarkers, ...manualMarkers].sort((a, b) => compareTime(a.time, b.time))
    : stratMarkers;
  const sig = `${analysis.mode}:${analysis.option}:${replay.active ? 'R' : 'L'}:${manualMarkers.length}:${activeMarkers.length}:${activeMarkers.at(-1)?.time ?? ''}:${activeMarkers.at(-1)?.text ?? ''}`;
  if (sig !== lastMarkerSignature) {
    candleMarkers.setMarkers(activeMarkers);
    lastMarkerSignature = sig;
  }
  updateStrategyPanel();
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

function drawVisibleBars(visibleData, keepView = false) {
  const firstDraw = bars.length === 0;
  bars = visibleData;
  const precision = quoteDigits[selection.pair];
  const priceFormat = { type: 'price', precision, minMove: 10 ** -precision };
  candles.applyOptions({ priceFormat });
  candles.setData(bars);
  for (const mean of means) {
    mean.series.applyOptions({ priceFormat, visible: mean.toggle.checked });
    mean.series.setData(movingAverage(bars, mean.window));
  }
  analysis = computeTechnicalAnalysis(bars, selection.pair);
  applyAnalysisToChart(false);
  if (firstDraw && !keepView) resetView();
  updateSummaryHeader();
  $('reset').disabled = !bars.length;
}

function renderBars(data) {
  fullBars = data;
  replayToggle.disabled = fullBars.length < 35;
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
  replayToggle.disabled = fullBars.length < 35;
  if (replay.active) {
    updateReplayUi();
    return;
  }
  bars = fullBars;
  analysis = computeTechnicalAnalysis(bars, selection.pair);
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
  replayPrevBtn.disabled = replay.index <= minIdx;
  replayNextBtn.disabled = replay.index >= maxIdx;
  replayPlayBtn.disabled = replay.index >= maxIdx && !replay.playing;
  replayPlayBtn.textContent = replay.playing ? '⏸ 暫停' : '▶ 播放';
  replayPickBtn.dataset.active = String(replay.pickStart);
  replayPickBtn.textContent = replay.pickStart ? '請點擊圖上任一 K 線…' : '點圖選起點';

  const pipSize = pipSizes[selection.pair] ?? 0.0001;
  const spread = backtestSpreads[selection.pair] ?? 0.0001;
  const posEl = $('replay-pos');
  if (replay.position && currentBar) {
    const raw = replay.position.dir === 1
      ? currentBar.close - replay.position.entry
      : replay.position.entry - currentBar.close;
    const floatPips = (raw - spread) / pipSize;
    const sideText = replay.position.dir === 1 ? '多單' : '空單';
    posEl.innerHTML = `持倉 ${sideText} @ ${valueText(replay.position.entry)} · 浮動 <b data-tone="${floatPips >= 0 ? 'good' : 'bad'}">${formatPips(floatPips)}</b>`;
    simCloseBtn.disabled = false;
  } else {
    posEl.textContent = '空手';
    simCloseBtn.disabled = true;
  }
  simBuyBtn.disabled = !currentBar || replay.position?.dir === 1;
  simSellBtn.disabled = !currentBar || replay.position?.dir === -1;

  const totalPips = replay.trades.reduce((acc, t) => acc + t.pips, 0);
  const wins = replay.trades.filter((t) => t.pips > 0).length;
  const wrText = replay.trades.length ? ` · 勝率 ${((wins / replay.trades.length) * 100).toFixed(0)}%` : '';
  const tone = replay.trades.length ? (totalPips >= 0 ? 'good' : 'bad') : '';
  $('replay-pnl').innerHTML = `覆盤累計 <b${tone ? ` data-tone="${tone}"` : ''}>${formatPips(totalPips)}</b>（${replay.trades.length} 筆${wrText}）`;
}

function setReplayIndex(nextIndex) {
  if (!replay.active || !fullBars.length) return;
  const clamped = Math.min(Math.max(Math.round(nextIndex), replayMinIndex()), fullBars.length);
  const steppingForwardByOne = clamped === replay.index + 1 && bars.length === replay.index;
  replay.index = clamped;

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
    analysis = computeTechnicalAnalysis(bars, selection.pair);
    applyAnalysisToChart(false);
    updateSummaryHeader();
  } else {
    hoveredTime = undefined;
    drawVisibleBars(fullBars.slice(0, clamped), true);
  }

  if (replay.index >= fullBars.length) stopReplayPlay();
  updateReplayUi();
}

function stepReplay(delta) {
  if (!replay.active) return;
  setReplayIndex(replay.index + delta);
}

function toggleReplayPlay() {
  if (!replay.active) return;
  if (replay.playing) {
    stopReplayPlay();
    updateReplayUi();
    return;
  }
  if (replay.index >= fullBars.length) {
    setReplayIndex(replayMinIndex());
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
  replay.position = null;
  replay.trades = [];
  replay.markers = [];
  if (replay.active && bars.length) {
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
  replay.position = null;
  replay.trades = [];
  replay.markers = [];
  const defaultIdx = Math.max(replayMinIndex(), Math.floor(fullBars.length * 0.65));
  replay.index = defaultIdx;
  hoveredTime = undefined;
  drawVisibleBars(fullBars.slice(0, replay.index), true);
  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, replay.index - Math.min(90, replay.index)),
    to: replay.index + 8,
  });
  updateReplayUi();
}

function exitReplay(redrawFull = true) {
  stopReplayPlay();
  replay.active = false;
  replay.pickStart = false;
  replay.position = null;
  replay.trades = [];
  replay.markers = [];
  replayBar.hidden = true;
  replayToggle.dataset.active = 'false';
  replayToggle.textContent = '歷史覆盤';
  if (redrawFull && fullBars.length) {
    hoveredTime = undefined;
    drawVisibleBars(fullBars, false);
    resetView();
  }
}

function simClose() {
  if (!replay.active || !replay.position || !bars.length) return;
  const bar = bars.at(-1);
  const pipSize = pipSizes[selection.pair] ?? 0.0001;
  const spread = backtestSpreads[selection.pair] ?? 0.0001;
  const raw = replay.position.dir === 1
    ? bar.close - replay.position.entry
    : replay.position.entry - bar.close;
  const pips = (raw - spread) / pipSize;
  replay.trades.push({
    dir: replay.position.dir,
    entryTime: replay.position.entryTime,
    entry: replay.position.entry,
    exitTime: bar.time,
    exit: bar.close,
    pips,
  });
  replay.markers.push({
    time: bar.time,
    position: replay.position.dir === 1 ? 'aboveBar' : 'belowBar',
    color: pips >= 0 ? '#087a67' : '#b53247',
    shape: 'square',
    text: `平${pips >= 0 ? '+' : ''}${pips.toFixed(0)}`,
  });
  replay.position = null;
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
  updateReplayUi();
}

function simOpen(dir) {
  if (!replay.active || !bars.length) return;
  if (replay.position) {
    if (replay.position.dir === dir) return;
    simClose();
  }
  const bar = bars.at(-1);
  replay.position = { dir, entry: bar.close, entryTime: bar.time };
  replay.markers.push({
    time: bar.time,
    position: dir === 1 ? 'belowBar' : 'aboveBar',
    color: dir === 1 ? '#245bc0' : '#d97706',
    shape: dir === 1 ? 'arrowUp' : 'arrowDown',
    text: dir === 1 ? '模擬多' : '模擬空',
  });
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
      if (!isFxBarClosed(cursor, interval)) times.push(cursor);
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
  exitReplay(false);
  selection = {
    pair: pairInput.value,
    interval: intervalInputs.find((input) => input.checked).value,
    source: sourceInput.value,
  };
  const meta = intervalMeta[selection.interval];
  hoveredTime = undefined;
  fullBars = [];
  bars = [];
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
  replayToggle.disabled = true;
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
bbToggle.addEventListener('change', () => {
  bbSeries.upper.applyOptions({ visible: bbToggle.checked });
  bbSeries.lower.applyOptions({ visible: bbToggle.checked });
});
oscToggle.addEventListener('change', syncOscillatorPane);
signalsToggle.addEventListener('change', () => applyAnalysisToChart(false));
function recomputeStrategy() {
  if (!bars.length) {
    updateStrategyPanel();
    return;
  }
  analysis = computeTechnicalAnalysis(bars, selection.pair);
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
}
for (const input of [...strategyModeInputs, ...rsiModeInputs, ...dowSideInputs]) {
  input.addEventListener('change', recomputeStrategy);
}

btDetailsToggle.addEventListener('click', () => {
  backtestDrawer.hidden = !backtestDrawer.hidden;
  btDetailsToggle.textContent = backtestDrawer.hidden ? '展開明細與資金曲線' : '收合明細與資金曲線';
  if (!backtestDrawer.hidden) renderBacktestDrawer();
});

replayToggle.addEventListener('click', () => {
  if (replay.active) exitReplay(true);
  else startReplay();
});
replayExitBtn.addEventListener('click', () => exitReplay(true));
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
    drawVisibleBars(fullBars, true);
  } else {
    drawVisibleBars(fullBars.slice(0, replay.index), true);
  }
  updateReplayUi();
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
  setReplayIndex(idx + 1);
  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, replay.index - Math.min(90, replay.index)),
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
$('reset').addEventListener('click', resetView);
$('retry').addEventListener('click', () => void refresh(true));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && selection.source !== 'demo') void refresh(true);
});
syncOscillatorPane();
changeSelection();
