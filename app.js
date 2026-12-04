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
const stratScanIntervalInputs = [...document.querySelectorAll('[name="strat-scan-interval"]')];
const stratScanPatternInput = $('strat-scan-pattern');
const stratScanRunBtn = $('strat-scan-run');
const stratScanAutoBtn = $('strat-scan-auto');
const stratScanSoundInput = $('strat-scan-sound');
const stratScanSoundTestBtn = $('strat-scan-sound-test');
const stratScanPopupInput = $('strat-scan-popup');
const stratScanStatusEl = $('strat-scan-status');
const stratScanResultsEl = $('strat-scan-results');

const metalScanIntervalInputs = [...document.querySelectorAll('[name="metal-scan-interval"]')];
const metalScanPatternInput = $('metal-scan-pattern');
const metalScanRunBtn = $('metal-scan-run');
const metalScanAutoBtn = $('metal-scan-auto');
const metalScanSoundInput = $('metal-scan-sound');
const metalScanSoundTestBtn = $('metal-scan-sound-test');
const metalScanPopupInput = $('metal-scan-popup');
const metalScanStatusEl = $('metal-scan-status');
const metalScanResultsEl = $('metal-scan-results');

const scanIntervalInputs = [...document.querySelectorAll('[name="scan-interval"]')];
const scanPatternInput = $('range-scan-pattern');
const scanRunBtn = $('range-scan-run');
const scanAutoBtn = $('range-scan-auto');
const scanSoundInput = $('range-scan-sound');
const scanStatusEl = $('range-scan-status');
const scanResultsEl = $('range-scan-results');

const fxStrategyPatternKinds = [
  'smc-bull', 'smc-bear',
  'st3-bull', 'st3-bear',
  'don-bull', 'don-bear',
];
const metalStrategyPatternKinds = [
  'orb-bull', 'orb-bear',
  'smt-bull', 'smt-bear',
  'zwr-bull', 'zwr-bear',
  'smc-bull', 'smc-bear',
  'don-bull', 'don-bear',
];
const basicPatternKinds = [
  'box',
  'ascending-triangle',
  'descending-triangle',
  'false-breakdown',
  'false-breakout',
  'pullback-buy',
];
const scanPatternLabels = {
  'auto-signal': '★ 智慧篩選精選',
  'smc-bull': '方案一 SMC 獵殺做多',
  'smc-bear': '方案一 SMC 獵殺做空',
  'orb-bull': '方案二 亞盤 ORB 做多',
  'orb-bear': '方案二 亞盤 ORB 做空',
  'st3-bull': '方案三 三重 ST 做多',
  'st3-bear': '方案三 三重 ST 做空',
  'smt-bull': '方案四 金銀 SMT 背離做多',
  'smt-bear': '方案四 金銀 SMT 背離做空',
  'zwr-bull': '方案五 關鍵區影線拒絕做多',
  'zwr-bear': '方案五 關鍵區影線拒絕做空',
  'don-bull': '方案六 唐奇安壓縮回踩做多',
  'don-bear': '方案六 唐奇安壓縮回踩做空',
  'mpb-bull': '⚡方案七 回踩突破市價做多',
  'mpb-bear': '⚡方案七 回踩突破市價做空',
  'mtp-bull': '⚡方案八 EMA21 回踩市價做多',
  'mtp-bear': '⚡方案八 EMA21 回踩市價做空',
  'mec-bull': '⚡方案九 三均線交叉市價做多',
  'mec-bear': '⚡方案九 三均線交叉市價做空',
  'mr2-bull': '⚡方案十 RSI2 回歸市價做多',
  'mr2-bear': '⚡方案十 RSI2 回歸市價做空',
  'mrr-bull': '⚡方案十一 反轉 RSI 市價做多',
  'mrr-bear': '⚡方案十一 反轉 RSI 市價做空',
  'mbb-bull': '⚡方案十二 布林盤整市價做多',
  'mbb-bear': '⚡方案十二 布林盤整市價做空',
  box: '橫盤箱型',
  'ascending-triangle': '上升三角形',
  'descending-triangle': '下降三角形',
  'false-breakdown': '破底翻',
  'false-breakout': '破頂翻',
  'pullback-buy': '回後買上漲',
};
const patternScanners = {
  'auto-signal': (data, step, asOf, isClosed, opts) => scanFreshAdaptiveSignal(data, step, asOf, isClosed, opts),
  'smc-bull': (data, step, asOf, isClosed, opts) => scanFreshSmcBull(data, step, asOf, isClosed, opts),
  'smc-bear': (data, step, asOf, isClosed, opts) => scanFreshSmcBear(data, step, asOf, isClosed, opts),
  'orb-bull': (data, step, asOf, isClosed, opts) => scanFreshAsianOrbBull(data, step, asOf, isClosed, opts),
  'orb-bear': (data, step, asOf, isClosed, opts) => scanFreshAsianOrbBear(data, step, asOf, isClosed, opts),
  'st3-bull': (data, step, asOf, isClosed, opts) => scanFreshTripleStBull(data, step, asOf, isClosed, opts),
  'st3-bear': (data, step, asOf, isClosed, opts) => scanFreshTripleStBear(data, step, asOf, isClosed, opts),
  'smt-bull': (data, step, asOf, isClosed, opts) => scanFreshSmtBull(data, step, asOf, isClosed, opts),
  'smt-bear': (data, step, asOf, isClosed, opts) => scanFreshSmtBear(data, step, asOf, isClosed, opts),
  'zwr-bull': (data, step, asOf, isClosed, opts) => scanFreshZoneRejectBull(data, step, asOf, isClosed, opts),
  'zwr-bear': (data, step, asOf, isClosed, opts) => scanFreshZoneRejectBear(data, step, asOf, isClosed, opts),
  'don-bull': (data, step, asOf, isClosed, opts) => scanFreshDonchianBull(data, step, asOf, isClosed, opts),
  'don-bear': (data, step, asOf, isClosed, opts) => scanFreshDonchianBear(data, step, asOf, isClosed, opts),
  'mpb-bull': (data, step, asOf, isClosed, opts) => scanFreshMarketPullbackBull(data, step, asOf, isClosed, opts),
  'mpb-bear': (data, step, asOf, isClosed, opts) => scanFreshMarketPullbackBear(data, step, asOf, isClosed, opts),
  'mtp-bull': (data, step, asOf, isClosed, opts) => scanFreshMarketTrendPullBull(data, step, asOf, isClosed, opts),
  'mtp-bear': (data, step, asOf, isClosed, opts) => scanFreshMarketTrendPullBear(data, step, asOf, isClosed, opts),
  'mec-bull': (data, step, asOf, isClosed, opts) => scanFreshMarketEmaCrossBull(data, step, asOf, isClosed, opts),
  'mec-bear': (data, step, asOf, isClosed, opts) => scanFreshMarketEmaCrossBear(data, step, asOf, isClosed, opts),
  'mr2-bull': (data, step, asOf, isClosed, opts) => scanFreshMarketRsi2Bull(data, step, asOf, isClosed, opts),
  'mr2-bear': (data, step, asOf, isClosed, opts) => scanFreshMarketRsi2Bear(data, step, asOf, isClosed, opts),
  'mrr-bull': (data, step, asOf, isClosed, opts) => scanFreshMarketReverseRsiBull(data, step, asOf, isClosed, opts),
  'mrr-bear': (data, step, asOf, isClosed, opts) => scanFreshMarketReverseRsiBear(data, step, asOf, isClosed, opts),
  'mbb-bull': (data, step, asOf, isClosed, opts) => scanFreshMarketBbReversionBull(data, step, asOf, isClosed, opts),
  'mbb-bear': (data, step, asOf, isClosed, opts) => scanFreshMarketBbReversionBear(data, step, asOf, isClosed, opts),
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
const planApplySmcBtn = $('plan-apply-smc');
const planSmcTag = $('plan-smc-tag');
const ema200Toggle = $('ema200');
const stLinesToggle = $('st-lines-toggle');
const bbToggle = $('bb');
const oscToggle = $('osc');
const smcToggle = $('smc-toggle');
const smcBar = $('smc-bar');
const autoModeLabelEl = $('auto-mode-label');
const smcShowAllToggle = $('smc-show-all');
const stratGroupLabels = [...document.querySelectorAll('[data-strat-group]')];
const strategyModeInputs = [...document.querySelectorAll('[name="strategy-mode"]')];
const strategyCompareHint = $('strategy-compare-hint');
const autoOnlyControls = $('auto-only-controls');
const smcOnlyControls = $('smc-only-controls');
const orbOnlyControls = $('orb-only-controls');
const st3OnlyControls = $('st3-only-controls');
const smcKzInputs = [...document.querySelectorAll('[name="smc-kz"]')];
const autoWindowInputs = [...document.querySelectorAll('[name="auto-window"]')];
const autoCbInputs = [...document.querySelectorAll('[name="auto-cb"]')];
const smcTrendInputs = [...document.querySelectorAll('[name="smc-trend"]')];
const smcEntryInputs = [...document.querySelectorAll('[name="smc-entry"]')];
const smcExitInputs = [...document.querySelectorAll('[name="smc-exit"]')];
const orbModeInputs = [...document.querySelectorAll('[name="orb-mode"]')];
const orbEntryInputs = [...document.querySelectorAll('[name="orb-entry"]')];
const orbExitInputs = [...document.querySelectorAll('[name="orb-exit"]')];
const st3ModeInputs = [...document.querySelectorAll('[name="st3-mode"]')];
const st3EntryInputs = [...document.querySelectorAll('[name="st3-entry"]')];
const st3ExitInputs = [...document.querySelectorAll('[name="st3-exit"]')];
const smcNoteEl = $('smc-note');
const smcPendingPill = $('smc-pending-pill');
const smcLoadMoreBtn = $('smc-load-more');
const smcDrawerToggle = $('smc-drawer-toggle');
const backtestDrawer = $('backtest-drawer');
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
let fullPeerBars = [];
let bars = [];

function getSmtPeerPair(pair) {
  if (cryptoInstruments[pair]) return cryptoInstruments[pair].peer ?? null;
  if (pair === 'XAU/USD') return 'XAG/USD';
  if (pair === 'XAG/USD') return 'XAU/USD';
  if (pair === 'EUR/USD') return 'GBP/USD';
  if (pair === 'GBP/USD') return 'EUR/USD';
  return null;
}
let analysis = null;
let lastMarkerSignature = '';
let selectedRange;
let customSmcPlan = null;
let activeSideSignal = null;
let sideCardOpen = false;
let lastRangeLineSig = '';
let lastSmcZoneSig = '';
const rangePriceLines = [];
const slopedChannelSeries = [];
const smcLiveZoneSeries = [];
const smcLivePriceLines = [];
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

  const pair = selection?.pair ?? pairInput.value;
  const isMetal = metalPairs.has(pair);
  const isSilver = pair === 'XAG/USD';
  const pipSize = pipSizes[pair] ?? 0.0001;
  const spread = proTradeCost(pipSize, pair);
  const killzoneOnly = (smcKzInputs.find((i) => i.checked)?.value ?? 'kz') === 'kz';
  const targetRr = getSelectedTargetRr();
  const lastTime = data.at(-1)?.time;
  const peerSlice = fullPeerBars.length && lastTime != null
    ? fullPeerBars.filter((b) => compareTime(b.time, lastTime) <= 0)
    : [];
  const hasPeer = peerSlice.length >= 35;

  const smc = backtestSmcStrategy(data, {
    pipSize,
    spread,
    ...getSmcConfig(),
    rr: targetRr,
  });
  const orb = backtestAsianOrbStrategy(data, {
    isMetal,
    pipSize,
    spread,
    ...getOrbConfig(),
    rr: targetRr,
  });
  const st3 = backtestTripleStStrategy(data, {
    pipSize,
    spread,
    ...getSt3Config(),
    rr: targetRr,
  });
  const smt = backtestSmtDivergenceStrategy(data, peerSlice, {
    isMetal,
    pipSize,
    spread,
    killzoneOnly,
    rr: targetRr,
  });
  const zwr = backtestZoneRejectionStrategy(data, {
    isMetal,
    pipSize,
    spread,
    killzoneOnly,
    rr: targetRr,
  });
  const don = backtestDonchianCompressionStrategy(data, {
    isMetal,
    pipSize,
    spread,
    killzoneOnly,
    rr: targetRr,
  });

  const adxAtEnd = adxPoints.at(-1)?.value ?? 20;
  const auto = backtestAdaptiveStrategy(data, {
    isMetal,
    isSilver,
    hasPeer,
    pipSize,
    spread,
    adxAtEnd,
    smcResult: smc,
    orbResult: orb,
    st3Result: st3,
    smtResult: smt,
    zwrResult: zwr,
    donResult: don,
    ...getAutoConfig(),
  });

  return {
    upperPoints,
    lowerPoints,
    rsiPoints,
    adxPoints,
    rsiByTime,
    adxByTime,
    volByTime,
    smc,
    orb,
    st3,
    smt,
    zwr,
    don,
    auto,
  };
}

const validStrategyModes = new Set(['auto', 'smc', 'orb', 'st3', 'smt', 'zwr', 'don']);
const fxDedicatedModes = new Set(['smc', 'st3', 'don']);
const metalDedicatedModes = new Set(['orb', 'smt', 'zwr']);

function getStrategyMode() {
  const val = strategyModeInputs.find((i) => i.checked)?.value;
  return validStrategyModes.has(val) ? val : 'auto';
}

function syncAssetStrategyTabs(pair = selection?.pair ?? pairInput.value) {
  const isMetal = metalPairs.has(pair);
  const showAll = Boolean(smcShowAllToggle?.checked || cryptoInstruments[pair]);
  if (smcBar) smcBar.dataset.asset = isMetal ? 'metal' : 'fx';
  if (autoModeLabelEl) {
    autoModeLabelEl.textContent = isMetal ? '★ 金銀智慧篩選（二／四／五）' : '★ FX 智慧篩選（一／三／六）';
  }
  for (const label of stratGroupLabels) {
    const grp = label.dataset.stratGroup;
    label.hidden = !showAll && ((isMetal && grp === 'fx') || (!isMetal && grp === 'metal'));
  }
  if (!showAll) {
    const cur = getStrategyMode();
    if ((isMetal && fxDedicatedModes.has(cur)) || (!isMetal && metalDedicatedModes.has(cur))) {
      for (const input of strategyModeInputs) input.checked = input.value === (isMetal ? 'orb' : 'smc');
    }
  }
}

function getAutoConfig() {
  return {
    lookbackTrades: Number(autoWindowInputs.find((i) => i.checked)?.value) === 6 ? 6 : 4,
    circuitBreaker: (autoCbInputs.find((i) => i.checked)?.value ?? 'on') === 'on',
  };
}

function getSmcConfig() {
  return {
    killzoneOnly: (smcKzInputs.find((i) => i.checked)?.value ?? 'kz') === 'kz',
    trendGuard: (smcTrendInputs.find((i) => i.checked)?.value ?? 'guard') === 'guard',
    entryMode: smcEntryInputs.find((i) => i.checked)?.value === 'edge' ? 'edge' : 'mid',
    exitMode: smcExitInputs.find((i) => i.checked)?.value === 'runner' ? 'runner' : 'fixed3r',
  };
}

function getOrbConfig() {
  return {
    killzoneOnly: (smcKzInputs.find((i) => i.checked)?.value ?? 'kz') === 'kz',
    modelMode: orbModeInputs.find((i) => i.checked)?.value === 'both' ? 'both' : 'breakout',
    entryMode: orbEntryInputs.find((i) => i.checked)?.value === 'market' ? 'market' : 'retest',
    exitMode: orbExitInputs.find((i) => i.checked)?.value === 'orb_trail' ? 'orb_trail' : 'fixed3r',
  };
}

function getSt3Config() {
  return {
    killzoneOnly: (smcKzInputs.find((i) => i.checked)?.value ?? 'kz') === 'kz',
    pullbackOnly: (st3ModeInputs.find((i) => i.checked)?.value ?? 'pullback') === 'pullback',
    entryMode: st3EntryInputs.find((i) => i.checked)?.value === 'market' ? 'market' : 'retest',
    exitMode: st3ExitInputs.find((i) => i.checked)?.value === 'st_trail' ? 'st_trail' : 'fixed3r',
  };
}

function getActiveStrategyResult() {
  const mode = getStrategyMode();
  return analysis?.[mode] ?? analysis?.auto;
}

function getStrategyPrefix(mode) {
  if (mode === 'auto') return analysis?.auto?.metaInfo?.chosenShort ?? '智慧';
  if (mode === 'orb') return 'ORB';
  if (mode === 'st3') return 'ST';
  if (mode === 'smt') return 'SMT';
  if (mode === 'zwr') return '影線拒絕';
  if (mode === 'don') return '唐奇安';
  return 'SMC';
}

function getStrategyDisplayName(mode) {
  const isMetal = metalPairs.has(selection?.pair ?? '');
  if (mode === 'auto') {
    return isMetal ? '★ 金銀智慧篩選（方案二／四／五＋冷盤熔斷）' : '★ FX 智慧篩選（方案一／三／六＋冷盤熔斷）';
  }
  if (mode === 'orb') return '方案二（亞盤箱型 ORB · 3R）';
  if (mode === 'st3') return '方案三（三重 SuperTrend 共振 · 3R）';
  if (mode === 'smt') return cryptoInstruments[selection?.pair] ? '方案四（BTC／ETH SMT 背離＋CISD · 3.5R）' : '方案四（金銀雙生 SMT 背離＋CISD · 3.5R）';
  if (mode === 'zwr') return '方案五（關鍵區長影線拒絕 001B · 3.5R）';
  if (mode === 'don') return '方案六（唐奇安窄幅壓縮回踩 · 3.5R）';
  return '方案一（SMC 流動性獵殺＋FVG · 3R）';
}

function formatPips(value, signed = true) {
  if (!Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)} pips`;
}

function formatRMultiple(value, signed = true) {
  if (!Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}R`;
}

function clearSmcLiveZoneLines() {
  for (const s of smcLiveZoneSeries.splice(0)) chart.removeSeries(s);
  for (const l of smcLivePriceLines.splice(0)) candles.removePriceLine(l);
  lastSmcZoneSig = '';
}

function syncSmcLiveZoneLines() {
  const mode = getStrategyMode();
  const strat = getActiveStrategyResult();
  if (replay.active || selectedRange || !smcToggle?.checked || !bars.length || !strat) {
    clearSmcLiveZoneLines();
    return;
  }
  const setup = strat.activePending ?? strat.openPosition;
  if (!setup) {
    clearSmcLiveZoneLines();
    return;
  }
  const endTime = bars.at(-1).time;
  const rawStart = setup.fvgStartTime ?? setup.entryTime ?? setup.fillTime ?? endTime;
  const startTime = compareTime(rawStart, endTime) < 0 ? rawStart : endTime;
  const isOpenPos = Boolean(strat.openPosition);
  const hasLockedSmcOrder = Boolean(customSmcPlan);
  const sig = `${selection.pair}:${mode}:${isOpenPos ? 'pos' : 'pend'}:${hasLockedSmcOrder}:${startTime}:${endTime}:${setup.fvgTop.toFixed(6)}:${setup.fvgBottom.toFixed(6)}:${setup.entry.toFixed(6)}:${setup.slPrice.toFixed(6)}:${setup.tpPrice.toFixed(6)}`;
  if (sig === lastSmcZoneSig && (smcLiveZoneSeries.length || smcLivePriceLines.length)) return;
  clearSmcLiveZoneLines();

  const effMode = mode === 'auto' ? (strat.metaInfo?.chosenKey ?? 'smc') : mode;
  const zoneColor = (effMode === 'st3' || effMode === 'don')
    ? (setup.dir === 1 ? '#0284c7' : '#e11d48')
    : (effMode === 'orb' || effMode === 'smt')
      ? (setup.dir === 1 ? '#d97706' : '#9333ea')
      : (setup.dir === 1 ? '#0d9488' : '#d97706');
  const modePrefix = getStrategyPrefix(mode);
  const rrVal = setup.rr ?? 3;
  if (compareTime(startTime, endTime) < 0) {
    for (const val of [setup.fvgTop, setup.fvgBottom]) {
      const s = chart.addSeries(library.LineSeries, {
        color: zoneColor,
        lineWidth: 2,
        lineStyle: library.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      s.setData([
        { time: startTime, value: val },
        { time: endTime, value: val },
      ]);
      smcLiveZoneSeries.push(s);
    }
  }
  smcLivePriceLines.push(
    candles.createPriceLine({
      price: setup.entry,
      title: isOpenPos ? `${modePrefix} 持倉進場` : `${modePrefix} 待回踩掛單`,
      color: '#245bc0',
      lineWidth: 1,
      lineStyle: library.LineStyle.Dotted,
    }),
  );
  if (!hasLockedSmcOrder) {
    if (Number.isFinite(setup.slPrice)) {
      smcLivePriceLines.push(
        candles.createPriceLine({
          price: setup.slPrice,
          title: `${modePrefix} 停損 SL`,
          color: '#b53247',
          lineWidth: 1,
          lineStyle: library.LineStyle.Dashed,
        }),
      );
    }
    if (Number.isFinite(setup.tpPrice)) {
      smcLivePriceLines.push(
        candles.createPriceLine({
          price: setup.tpPrice,
          title: `${modePrefix} 停利 ${rrVal}R`,
          color: '#087a67',
          lineWidth: 1,
          lineStyle: library.LineStyle.Dashed,
        }),
      );
    }
  }
  lastSmcZoneSig = sig;
}

function focusSmcTradeOnChart(trade) {
  if (!bars.length || !trade) return;
  const startIdx = bars.findIndex((bar) => sameTime(bar.time, trade.fvgStartTime ?? trade.entryTime));
  const entryIdx = bars.findIndex((bar) => sameTime(bar.time, trade.entryTime));
  const endIdx = bars.findIndex((bar) => sameTime(bar.time, trade.exitTime));
  const anchorStart = startIdx >= 0 ? startIdx : entryIdx;
  if (anchorStart < 0) return;
  const rightIdx = endIdx >= anchorStart ? endIdx : anchorStart;
  const effKey = trade.engineKey ?? (getStrategyMode() === 'auto' ? 'smc' : getStrategyMode());
  const rrVal = trade.rr ?? 3;

  selectedRange = {
    kind: `${effKey}-${trade.dir === 1 ? 'bull' : 'bear'}`,
    upper: trade.fvgTop,
    lower: trade.fvgBottom,
    channel: {
      startTime: trade.fvgStartTime ?? trade.entryTime,
      endTime: trade.exitTime,
      upper: trade.fvgTop,
      lower: trade.fvgBottom,
    },
    guideLines: [
      { price: trade.entry, title: `進場 #${trade.id}`, color: '#245bc0' },
      { price: trade.slPrice, title: `硬停損 SL`, color: '#b53247' },
      { price: trade.tpPrice, title: `${rrVal}R 停利 TP`, color: '#087a67' },
    ],
  };
  clearSmcLiveZoneLines();
  syncRangeLines();

  const pad = Math.max(12, Math.round((rightIdx - anchorStart) * 0.45));
  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, anchorStart - pad),
    to: Math.min(bars.length + 3, rightIdx + pad),
  });
  if (selection && Number.isFinite(trade.entry) && Number.isFinite(trade.slPrice) && Number.isFinite(trade.tpPrice)) {
    activeSideSignal = {
      pair: selection.pair,
      interval: selection.interval,
      dir: trade.dir === 1 ? 'buy' : 'sell',
      entry: trade.entry,
      sl: trade.slPrice,
      tp: trade.tpPrice,
      rr: rrVal,
      title: `回測 #${trade.id} · ${trade.model}`,
      stageText: trade.sessionZone || '',
      isLimit: false,
      signalStatus: 'historical',
    };
    sideCardOpen = true;
    renderSignalSideCard();
  }
  ($('chart-stage') || $('chart')).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderRCurveSvg(trades) {
  const wrap = $('equity-curve-wrap');
  if (!wrap) return;
  const modeTitle = getStrategyDisplayName(getStrategyMode());
  if (!trades.length) {
    wrap.innerHTML = `<div class="equity-empty">目前顯示的 K 線區間內尚無已結算的 ${modeTitle} 交易紀錄（可按「＋擴充歷史 K 棒」或切換「全時段」查看更多樣本）</div>`;
    return;
  }
  const values = [0, ...trades.map((t) => t.cumR)];
  const minV = Math.min(0, ...values);
  const maxV = Math.max(0, ...values);
  const span = Math.max(maxV - minV, 1);
  const W = 740;
  const H = 155;
  const padL = 52;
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
  const finalR = values.at(-1);
  const stroke = finalR >= 0 ? '#087a67' : '#b53247';
  const fill = finalR >= 0 ? '#087a671f' : '#b532471f';
  const dots = values.map((v, i) => {
    const t = i > 0 ? trades[i - 1] : null;
    const tip = i === 0
      ? '起點 0.00R（100.0u）'
      : `第 ${i} 筆：${formatRMultiple(t.rMultiple)} · 累計 ${formatRMultiple(v)}（${t.simEquity.toFixed(1)}u）`;
    return `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(v).toFixed(1)}" r="${i === values.length - 1 ? 3.6 : 2.5}" fill="${v >= 0 ? '#087a67' : '#b53247'}"><title>${tip}</title></circle>`;
  }).join('');

  wrap.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${modeTitle} 累計風報 R 資金曲線">
      <line x1="${padL}" y1="${yZero.toFixed(1)}" x2="${W - padR}" y2="${yZero.toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="4 3" stroke-width="1"/>
      <polygon points="${areaPts}" fill="${fill}"/>
      <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
      <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" font-size="10.5" fill="#64748b">+${maxV.toFixed(1)}R</text>
      <text x="${padL - 6}" y="${yZero.toFixed(1)}" dy="3" text-anchor="end" font-size="10.5" fill="#475569">0R</text>
      <text x="${padL - 6}" y="${H - padB + 4}" text-anchor="end" font-size="10.5" fill="#64748b">${minV.toFixed(1)}R</text>
      <text x="${padL}" y="${H - 5}" font-size="10.5" fill="#64748b">起點 100u</text>
      <text x="${W - padR}" y="${H - 5}" text-anchor="end" font-size="10.5" fill="${stroke}" font-weight="700">累計 ${formatRMultiple(finalR)} · 5%/R 複利約 ${trades.at(-1).simEquity.toFixed(1)}u（${trades.length} 筆）</text>
    </svg>`;
}

function renderBacktestDrawer() {
  if (!backtestDrawer || backtestDrawer.hidden) return;
  const intervalLabel = intervalMeta[selection?.interval]?.label ?? '';
  const mode = getStrategyMode();
  const stratTitle = getStrategyDisplayName(mode);
  $('bt-drawer-title').textContent = `${selection?.pair ?? ''} ${intervalLabel} · ${stratTitle}${replay.active ? '（覆盤至目前進度）' : ''}`;

  const tbody = $('trade-tbody');
  tbody.textContent = '';
  const strat = getActiveStrategyResult();
  if (!strat || !bars.length) {
    for (const id of ['bt-kpi-netr', 'bt-kpi-dd', 'bt-kpi-avgwin', 'bt-kpi-avgloss']) {
      $(id).textContent = '—';
      $(id).removeAttribute('data-tone');
    }
    renderRCurveSvg([]);
    return;
  }

  const { stats, trades } = strat;
  const netEl = $('bt-kpi-netr');
  netEl.textContent = stats.count ? `${formatRMultiple(stats.netR)}（${formatPips(stats.netPips)}）` : '—';
  if (stats.count) netEl.dataset.tone = stats.netR >= 0 ? 'good' : 'bad';
  else netEl.removeAttribute('data-tone');

  const ddEl = $('bt-kpi-dd');
  ddEl.textContent = stats.count ? `−${stats.maxDdR.toFixed(2)}R` : '—';
  if (stats.count && stats.maxDdR > 0) ddEl.dataset.tone = 'bad';
  else ddEl.removeAttribute('data-tone');

  const awEl = $('bt-kpi-avgwin');
  awEl.textContent = stats.avgWinR != null ? `+${stats.avgWinR.toFixed(2)}R` : '—';
  if (stats.avgWinR != null) awEl.dataset.tone = 'good';
  else awEl.removeAttribute('data-tone');

  const alEl = $('bt-kpi-avgloss');
  alEl.textContent = stats.avgLossR != null ? `−${stats.avgLossR.toFixed(2)}R` : '—';
  if (stats.avgLossR != null) alEl.dataset.tone = 'bad';
  else alEl.removeAttribute('data-tone');

  renderRCurveSvg(trades);

  if (!trades.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 11;
    td.style.textAlign = 'center';
    td.style.color = '#64748b';
    td.style.padding = '16px';
    td.textContent = `目前區間內尚無已結算的 ${stratTitle} 交易紀錄`;
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const frag = document.createDocumentFragment();
  for (let idx = trades.length - 1; idx >= 0; idx--) {
    const t = trades[idx];
    const tr = document.createElement('tr');
    tr.title = '點擊將圖表縮放至此筆交易，並畫出當時的結構區間、硬停損 SL 與目標停利 TP 線';
    tr.addEventListener('click', () => focusSmcTradeOnChart(t));

    const cells = [
      { text: String(t.id) },
      { htmlDir: t.dir },
      { text: `${t.model} · ${t.sessionZone}` },
      { text: formatBarTime(t.entryTime) },
      { text: valueText(t.entry) },
      { text: valueText(t.slPrice), tone: 'bad' },
      { text: Number.isFinite(t.tpPrice) ? valueText(t.tpPrice) : '—', tone: 'good' },
      { text: formatBarTime(t.exitTime) },
      { text: `${valueText(t.exit)} (${t.reason})` },
      { text: formatRMultiple(t.rMultiple), tone: t.rMultiple >= 0 ? 'good' : 'bad' },
      { text: `${formatRMultiple(t.cumR)} (${formatPips(t.cumPips)})`, tone: t.cumR >= 0 ? 'good' : 'bad' },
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

function getPatternKindPrefix(kind) {
  if (kind?.startsWith('st3-')) return 'ST';
  if (kind?.startsWith('orb-')) return 'ORB';
  if (kind?.startsWith('smt-')) return 'SMT';
  if (kind?.startsWith('zwr-')) return '影線拒絕';
  if (kind?.startsWith('don-')) return '唐奇安';
  if (kind === 'auto-signal') return '智慧';
  return 'SMC';
}

function getStrategyExpireBarsByKey(key) {
  if (key === 'smc') return 24;
  if (key === 'orb') return 16;
  if (key === 'st3') return 12;
  if (key === 'zwr') return 6;
  return 10;
}

function getAvailableSmcCandidate() {
  if (replay.active && replayDetectToggle?.checked) {
    const pat = replay.patterns[replay.selectedPatternIdx];
    if (pat?.smcPlan) {
      const prefix = getPatternKindPrefix(pat.kind);
      return {
        ...pat.smcPlan,
        method: pat.routedKey ?? pat.kind,
        label: `覆盤 ${prefix} ${pat.stage ?? ''}`.trim(),
        signalStatus: pat.signalStatus ?? 'pending',
      };
    }
  }
  if (selectedRange?.smcPlan) {
    const prefix = getPatternKindPrefix(selectedRange.kind);
    return {
      ...selectedRange.smcPlan,
      method: selectedRange.routedKey ?? selectedRange.kind,
      label: `掃描 ${prefix} ${selectedRange.stage ?? ''}`.trim(),
      signalStatus: selectedRange.signalStatus ?? 'pending',
      setupFormedAt: selectedRange.setupFormedAt ?? selectedRange.formedAt ?? null,
      expiresAt: selectedRange.expiresAt ?? null,
      touchedAt: selectedRange.touchedAt ?? null,
      invalidReason: selectedRange.invalidReason ?? '',
    };
  }
  const mode = getStrategyMode();
  const strat = getActiveStrategyResult();
  const active = strat?.activePending ?? strat?.openPosition;
  if (active) {
    const prefix = getStrategyPrefix(mode);
    const isFilled = Boolean(!strat.activePending && strat.openPosition);
    const method = active.engineKey ?? (mode === 'auto' ? strat.metaInfo?.chosenKey : mode);
    const orderType = isFilled && (
      (method === 'orb' && getOrbConfig().entryMode === 'market')
      || (method === 'st3' && getSt3Config().entryMode === 'market')
    ) ? 'market' : 'limit';
    const stepSec = selection ? (intervalMeta[selection.interval]?.stepSec ?? 300) : 300;
    const expBars = active.expireBars ?? getStrategyExpireBarsByKey(active.engineKey ?? mode);
    const formedSec = typeof active.formedTime === 'number' ? active.formedTime : null;
    const isClosedFn = selection ? (t) => isFxBarClosed(t, selection.interval, selection.pair) : null;
    const expiresAt = (!isFilled && formedSec != null && typeof computePendingExpiresAt === 'function')
      ? computePendingExpiresAt(formedSec, expBars, stepSec, isClosedFn)
      : null;
    return {
      dir: active.dir === 1 ? 'buy' : 'sell',
      entry: active.entry,
      sl: active.slPrice,
      tp: active.tpPrice,
      riskDist: active.riskDist,
      rr: active.rr ?? 3,
      method,
      orderType,
      label: isFilled ? `${prefix} 已觸價追蹤` : `${prefix} 待回踩掛單`,
      signalStatus: isFilled ? 'tracking' : 'pending',
      setupFormedAt: formedSec != null ? formedSec + stepSec : null,
      expiresAt,
      touchedAt: isFilled && typeof active.entryTime === 'number' ? active.entryTime + stepSec : null,
    };
  }
  return null;
}

function applySmcPlanToOrderBar(candidate, customLabel) {
  if (!candidate || !selection) return;
  const pip = pipSizes[selection.pair] ?? 0.0001;
  const slPips = Math.max(0.5, Math.abs(candidate.entry - candidate.sl) / pip);
  const tpPips = Math.max(1.5, Math.abs(candidate.tp - candidate.entry) / pip);
  for (const input of planDirInputs) {
    input.checked = input.value === candidate.dir;
  }
  planEntryInput.value = valueText(candidate.entry);
  customSmcPlan = {
    slPips,
    tpPips,
    rr: candidate.rr ?? Number((tpPips / slPips).toFixed(1)),
    label: customLabel || candidate.label || '策略結構',
  };
  updateOrderPlan();
  syncSmcLiveZoneLines();
  if (replay.active) applySuggestedReplayLots();
}

function getEffectivePlanSlTpPips() {
  if (customSmcPlan && Number.isFinite(customSmcPlan.slPips) && customSmcPlan.slPips > 0) {
    return { slPips: customSmcPlan.slPips, tpPips: customSmcPlan.tpPips, isSmc: true };
  }
  const slPips = Number(planPresetInputs.find((input) => input.checked)?.value || 10);
  return { slPips, tpPips: slPips * 3, isSmc: false };
}

function updateSmcPanel() {
  if (!smcBar) return;
  syncLoadMoreButtons();
  syncAssetStrategyTabs();
  const show = Boolean(smcToggle?.checked);
  const mode = getStrategyMode();
  const isMetal = metalPairs.has(selection?.pair ?? '');
  smcBar.hidden = !show;
  smcBar.dataset.mode = mode;
  if (autoOnlyControls) autoOnlyControls.hidden = mode !== 'auto';
  if (smcOnlyControls) smcOnlyControls.hidden = mode !== 'smc';
  if (orbOnlyControls) orbOnlyControls.hidden = mode !== 'orb';
  if (st3OnlyControls) st3OnlyControls.hidden = mode !== 'st3';
  if (smcNoteEl) {
    if (mode === 'auto') {
      smcNoteEl.textContent = isMetal
        ? '貴金屬專屬智慧規則：零未來函數同步評比「方案二 亞盤ORB (3R) ⇄ 方案四 金銀雙生SMT背離 (3.5R) ⇄ 方案五 關鍵區影線拒絕 (3.5R)」近期滾動勝率，自動派駐最強引擎並於連敗時啟動冷盤熔斷'
        : '外匯 FX 專屬智慧規則：零未來函數同步評比「方案一 SMC獵殺 (3R) ⇄ 方案三 三重ST (3R) ⇄ 方案六 唐奇安壓縮回踩 (3.5R)」近期滾動勝率，自動派駐最強引擎並於連敗時啟動冷盤熔斷';
    } else if (mode === 'orb') {
      smcNoteEl.textContent = '規則（方案二 · 貴金屬開盤動量）：鎖定每日 00:00–06:00 UTC 亞盤箱型 → 歐美盤搭配 ST(11,2) 實體突破回踩箱緣進場 · 停損 ≥1.0×ATR 防插針、目標停利 3R';
    } else if (mode === 'smt') {
      smcNoteEl.textContent = '規則（方案四 · 金銀雙生 SMT 背離 3.5R）：當黃金刺破前 18 根極值掃損但白銀拒破（或反之）形成機構誘空/誘多陷阱 ＋ CISD 收盤翻轉 → 50% 中軸回踩進場 · 硬停損守極值外、目標停利 3.5R';
    } else if (mode === 'zwr') {
      smcNoteEl.textContent = '規則（方案五 · 關鍵區長影線拒絕 001B · 3.5R）：順 EMA50/200 大趨勢，回測已確認 ≥2 次觸碰之支撐壓力帶並收出 ≥40% 長影線拒絕 → 半倉位回踩進場 · 硬停損守影線尖端外、目標停利 3.5R';
    } else if (mode === 'don') {
      smcNoteEl.textContent = '規則（方案六 · 唐奇安窄幅壓縮回踩 3.5R）：過去 36 根通道寬度壓縮於 <4.2×ATR 蓄力箱 → 順 EMA200 大實體動量突破後於原箱頂/箱底限價回踩進場 · 硬停損守箱中軸、目標停利 3.5R';
    } else if (mode === 'st3') {
      smcNoteEl.textContent = '規則（方案三 · 外匯單邊波段 3R）：收盤順向 EMA200 斜率 ＋ ADX≥20 ＋ 慢中線 ST(12,3)/(11,2) 穩固下快線 ST(10,1) 回檔再共振 → 快線中軸回踩進場 · 硬停損守 ST(11,2) 外、目標停利 3R';
    } else {
      smcNoteEl.textContent = '規則（方案一 · 外匯掃損反轉 3R）：掃前低/前高或區間流動性 → 位移收復＋CHoCH＋三根 K 失衡缺口 (FVG) → 限價回踩進場 · 硬停損設於獵殺極值外、目標停利 3R';
    }
  }
  if (!show && backtestDrawer) {
    backtestDrawer.hidden = true;
    smcDrawerToggle.textContent = '展開明細與 R 曲線';
  }

  const strat = getActiveStrategyResult();
  const badge = $('smc-session-badge');
  if (!strat || !bars.length) {
    badge.textContent = '載入中…';
    badge.dataset.tone = 'neutral';
    smcPendingPill.hidden = true;
    if (strategyCompareHint) strategyCompareHint.hidden = true;
    for (const id of ['smc-trades', 'smc-winrate', 'smc-pf', 'smc-netr', 'smc-netpips', 'smc-equity']) {
      $(id).textContent = '—';
      $(id).removeAttribute('data-tone');
    }
    return;
  }

  if (strategyCompareHint && analysis) {
    strategyCompareHint.hidden = false;
    const fmtStat = (res) => (res?.stats?.count ? formatRMultiple(res.stats.netR) : '0筆');
    if (mode === 'auto') {
      const m = strat.metaInfo;
      const compareSummary = isMetal
        ? `二 ORB ${fmtStat(analysis.orb)} · 四 SMT ${fmtStat(analysis.smt)} · 五 影線 ${fmtStat(analysis.zwr)}`
        : `一 SMC ${fmtStat(analysis.smc)} · 三 ST3 ${fmtStat(analysis.st3)} · 六 唐奇安 ${fmtStat(analysis.don)}`;
      if (m?.circuitBroken) {
        strategyCompareHint.textContent = `🛑 冷盤熔斷停手中 ｜ ${compareSummary} ⇄`;
        strategyCompareHint.dataset.tone = 'bad';
      } else {
        strategyCompareHint.textContent = `目前派駐：${m?.chosenLabel ?? '自動'} ｜ ${compareSummary} ⇄`;
        strategyCompareHint.dataset.tone = 'good';
      }
    } else {
      const autoSt = analysis.auto?.stats;
      const autoText = autoSt?.count ? `${formatRMultiple(autoSt.netR)}（${autoSt.count}筆）` : '0筆';
      strategyCompareHint.textContent = `切回 ★${isMetal ? '金銀' : 'FX'}智慧篩選：${autoText} ⇄`;
      if (autoSt?.count && autoSt.netR > 0) strategyCompareHint.dataset.tone = 'good';
      else strategyCompareHint.removeAttribute('data-tone');
    }
  }

  const { sessionInfo, activePending, openPosition, stats } = strat;
  badge.textContent = sessionInfo.zone;
  badge.dataset.tone = sessionInfo.inKillzone ? 'good' : 'warn';

  const liveSetup = activePending ?? openPosition;
  if (liveSetup) {
    const isBull = liveSetup.dir === 1;
    const prefix = getStrategyPrefix(mode);
    const rrVal = liveSetup.rr ?? 3;
    const isFilled = Boolean(!activePending && openPosition);
    smcPendingPill.hidden = false;
    smcPendingPill.className = `smc-pending-pill${isBull ? '' : ' is-bear'}`;
    if (isFilled) {
      smcPendingPill.textContent = `🟡 ${prefix} 已觸價追蹤中：原進場 ${valueText(liveSetup.entry)} · SL ${valueText(liveSetup.slPrice)} · TP ${rrVal}R ${valueText(liveSetup.tpPrice)}（勿照舊價重掛 · 點此追蹤）`;
    } else {
      const stepSec = selection ? (intervalMeta[selection.interval]?.stepSec ?? 300) : 300;
      const expBars = liveSetup.expireBars ?? getStrategyExpireBarsByKey(liveSetup.engineKey ?? mode);
      const formedSec = typeof liveSetup.formedTime === 'number' ? liveSetup.formedTime : null;
      const expSec = (formedSec != null && typeof computePendingExpiresAt === 'function')
        ? computePendingExpiresAt(formedSec, expBars, stepSec, selection ? (t) => isFxBarClosed(t, selection.interval, selection.pair) : null)
        : null;
      const expTag = expSec
        ? ` · 有效至 ${new Intl.DateTimeFormat('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(expSec * 1_000)}`
        : '';
      smcPendingPill.textContent = `🟢 ${prefix} 待回踩掛單：${isBull ? 'Buy Limit' : 'Sell Limit'} @ ${valueText(liveSetup.entry)} · SL ${valueText(liveSetup.slPrice)} · TP ${rrVal}R ${valueText(liveSetup.tpPrice)}${expTag}（點此帶入）`;
    }
  } else {
    smcPendingPill.hidden = true;
  }

  $('smc-trades').textContent = `${stats.count} 筆`;
  const wrEl = $('smc-winrate');
  wrEl.textContent = stats.count ? `${stats.winRate.toFixed(1)}%` : '—';
  if (stats.count) wrEl.dataset.tone = stats.winRate >= 33 ? 'good' : 'bad';
  else wrEl.removeAttribute('data-tone');

  const pfEl = $('smc-pf');
  pfEl.textContent = stats.pf == null ? '—' : (Number.isFinite(stats.pf) ? stats.pf.toFixed(2) : '∞');
  if (stats.pf != null) pfEl.dataset.tone = stats.pf >= 1.15 ? 'good' : (stats.pf < 1 ? 'bad' : '');
  else pfEl.removeAttribute('data-tone');

  const rEl = $('smc-netr');
  rEl.textContent = stats.count ? formatRMultiple(stats.netR) : '—';
  if (stats.count) rEl.dataset.tone = stats.netR >= 0 ? 'good' : 'bad';
  else rEl.removeAttribute('data-tone');

  const pEl = $('smc-netpips');
  pEl.textContent = stats.count ? formatPips(stats.netPips) : '—';
  if (stats.count) pEl.dataset.tone = stats.netPips >= 0 ? 'good' : 'bad';
  else pEl.removeAttribute('data-tone');

  const eqEl = $('smc-equity');
  eqEl.textContent = stats.count ? `${stats.simEquity100u.toFixed(1)}u` : '100.0u';
  if (stats.count) eqEl.dataset.tone = stats.simEquity100u >= 100 ? 'good' : 'bad';
  else eqEl.removeAttribute('data-tone');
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
    clearSmcLiveZoneLines();
    lastMarkerSignature = '';
    updateSmcPanel();
    renderBacktestDrawer();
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
    const eLast = analysis.smc?.ema200Points.at(-1);
    const stSLast = analysis.st3?.stSlowPoints.at(-1);
    const stMLast = analysis.st3?.stMidPoints.at(-1);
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
    ema200Series.setData(analysis.smc?.ema200Points ?? []);
    stSlowSeries.setData(analysis.st3?.stSlowPoints ?? []);
    stMidSeries.setData(analysis.st3?.stMidPoints ?? []);
    bbSeries.upper.setData(analysis.upperPoints);
    bbSeries.lower.setData(analysis.lowerPoints);
    rsiSeries?.setData(analysis.rsiPoints);
    adxSeries?.setData(analysis.adxPoints);
  }

  const mode = getStrategyMode();
  const activeStrat = getActiveStrategyResult();
  const combinedMarkers = (replay.active
    ? [
        ...replay.markers.filter((m) => m && m.time != null && compareTime(m.time, bars.at(-1).time) <= 0),
        ...(!replay.pickStart && replay.patternMarker && replay.patternMarker.time != null && compareTime(replay.patternMarker.time, bars.at(-1).time) <= 0 ? [replay.patternMarker] : []),
      ].sort((a, b) => compareTime(a.time, b.time))
    : (smcToggle?.checked ? (activeStrat?.markers ?? []) : []))
    .filter((m) => m && m.time != null);
  const sig = `${replay.active ? 'R' : 'L'}:${mode}:${Boolean(smcToggle?.checked)}:${combinedMarkers.length}:${combinedMarkers.at(-1)?.time ?? ''}:${combinedMarkers.at(-1)?.text ?? ''}:${replay.patternMarker?.time ?? ''}:${replay.patternMarker?.text ?? ''}`;
  if (sig !== lastMarkerSignature) {
    candleMarkers.setMarkers(combinedMarkers);
    lastMarkerSignature = sig;
  }

  syncSmcLiveZoneLines();
  updateSmcPanel();
  renderBacktestDrawer();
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
  const smcCandidate = getAvailableSmcCandidate();

  if (planApplySmcBtn) {
    planApplySmcBtn.hidden = !smcCandidate;
    if (smcCandidate) {
      const rrTag = smcCandidate.rr ? `1:${smcCandidate.rr}` : '1:3';
      planApplySmcBtn.textContent = `套用 ${smcCandidate.label} ${rrTag}`;
    }
  }

  planEntryInput.placeholder = livePrice ? valueText(livePrice) : '跟隨現價';
  planEntryInput.dataset.custom = String(validCustom);
  planLockBtn.disabled = !livePrice;
  planLiveBtn.hidden = !hasInput && !customSmcPlan;
  $('plan-entry').textContent = livePrice ? valueText(livePrice) : '—';

  const { slPips, tpPips, isSmc } = getEffectivePlanSlTpPips();
  if (planSmcTag) {
    planSmcTag.hidden = !isSmc;
    if (isSmc) {
      planSmcTag.textContent = `${customSmcPlan.label} (−${slPips.toFixed(1)}/+${tpPips.toFixed(1)}p)`;
    }
  }

  const price = hasInput ? (validCustom ? customPrice : null) : livePrice;
  if (!price || !selection) {
    for (const id of ['plan-lots', 'plan-sl', 'plan-tp', 'plan-margin']) {
      $(id).textContent = '—';
    }
    $('plan-margin').removeAttribute('data-tone');
    clearOrderPlanLines();
    renderSignalSideCard();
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

  syncOrderPlanLines({ dir, entryPrice: price, isCustom: validCustom || isSmc, slPrice, tpPrice, riskPctText, rewardPctText });
  renderSignalSideCard();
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

function syncLoadMoreButtons() {
  if (smcLoadMoreBtn) {
    smcLoadMoreBtn.disabled = !fullBars.length || replay.loadingOlder || replay.noMoreOlder;
    smcLoadMoreBtn.textContent = replay.loadingOlder
      ? '擴充中…'
      : (replay.noMoreOlder ? '已達最早資料' : '＋擴充歷史 K 棒');
  }
}

async function loadOlderHistory({ silent = false } = {}) {
  if (replay.loadingOlder || replay.noMoreOlder || !fullBars.length || !selection) return 0;
  const targetSelection = { ...selection };
  const oldestBar = fullBars[0];
  replay.loadingOlder = true;
  if (!silent) replay.notice = '正在抓取更早的歷史 K 棒…';
  syncLoadMoreButtons();
  updateReplayUi();

  try {
    const peerPair = getSmtPeerPair(targetSelection.pair);
    const peerPromise = peerPair && fullPeerBars.length
      ? fetchOlderBarsBefore(peerPair, targetSelection.interval, targetSelection.source, fullPeerBars[0]).catch(() => [])
      : Promise.resolve([]);
    const [fetched, peerFetched] = await Promise.all([
      fetchOlderBarsBefore(targetSelection.pair, targetSelection.interval, targetSelection.source, oldestBar),
      peerPromise,
    ]);
    if (selection.pair !== targetSelection.pair || selection.interval !== targetSelection.interval) return 0;
    const strictlyOlder = fetched.filter((b) => compareTime(b.time, fullBars[0].time) < 0);
    if (!strictlyOlder.length) {
      replay.noMoreOlder = true;
      replay.notice = '此資料源已無更早的歷史 K 棒（可切換 Twelve Data 或 OANDA 取得更長歷史）';
      return 0;
    }
    if (Array.isArray(peerFetched) && peerFetched.length && fullPeerBars.length) {
      const strictlyOlderPeer = peerFetched.filter((b) => compareTime(b.time, fullPeerBars[0].time) < 0);
      if (strictlyOlderPeer.length) fullPeerBars = [...strictlyOlderPeer, ...fullPeerBars];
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
    syncLoadMoreButtons();
    updateReplayUi();
  }
}

const replayPatternMarkerMeta = {
  'smc-bull': { text: 'SMC多', position: 'belowBar', shape: 'arrowUp', color: '#0d9488', bear: false },
  'smc-bear': { text: 'SMC空', position: 'aboveBar', shape: 'arrowDown', color: '#b53247', bear: true },
  'orb-bull': { text: 'ORB多', position: 'belowBar', shape: 'arrowUp', color: '#d97706', bear: false },
  'orb-bear': { text: 'ORB空', position: 'aboveBar', shape: 'arrowDown', color: '#9333ea', bear: true },
  'st3-bull': { text: 'ST多', position: 'belowBar', shape: 'arrowUp', color: '#0284c7', bear: false },
  'st3-bear': { text: 'ST空', position: 'aboveBar', shape: 'arrowDown', color: '#e11d48', bear: true },
  'smt-bull': { text: 'SMT多', position: 'belowBar', shape: 'arrowUp', color: '#b45309', bear: false },
  'smt-bear': { text: 'SMT空', position: 'aboveBar', shape: 'arrowDown', color: '#9333ea', bear: true },
  'zwr-bull': { text: '影線多', position: 'belowBar', shape: 'arrowUp', color: '#059669', bear: false },
  'zwr-bear': { text: '影線空', position: 'aboveBar', shape: 'arrowDown', color: '#e11d48', bear: true },
  'don-bull': { text: '唐奇安多', position: 'belowBar', shape: 'arrowUp', color: '#4f46e5', bear: false },
  'don-bear': { text: '唐奇安空', position: 'aboveBar', shape: 'arrowDown', color: '#db2777', bear: true },
  'mpb-bull': { text: '市價回踩多', position: 'belowBar', shape: 'arrowUp', color: '#0d9488', bear: false },
  'mpb-bear': { text: '市價回踩空', position: 'aboveBar', shape: 'arrowDown', color: '#dc2626', bear: true },
  'mtp-bull': { text: 'EMA21多', position: 'belowBar', shape: 'arrowUp', color: '#059669', bear: false },
  'mtp-bear': { text: 'EMA21空', position: 'aboveBar', shape: 'arrowDown', color: '#e11d48', bear: true },
  'mec-bull': { text: '三均線多', position: 'belowBar', shape: 'arrowUp', color: '#0284c7', bear: false },
  'mec-bear': { text: '三均線空', position: 'aboveBar', shape: 'arrowDown', color: '#be123c', bear: true },
  'mr2-bull': { text: 'RSI2多', position: 'belowBar', shape: 'arrowUp', color: '#0891b2', bear: false },
  'mr2-bear': { text: 'RSI2空', position: 'aboveBar', shape: 'arrowDown', color: '#c026d3', bear: true },
  'mrr-bull': { text: '反轉RSI多', position: 'belowBar', shape: 'arrowUp', color: '#16a34a', bear: false },
  'mrr-bear': { text: '反轉RSI空', position: 'aboveBar', shape: 'arrowDown', color: '#ea580c', bear: true },
  'mbb-bull': { text: '布林盤整多', position: 'belowBar', shape: 'arrowUp', color: '#2563eb', bear: false },
  'mbb-bear': { text: '布林盤整空', position: 'aboveBar', shape: 'arrowDown', color: '#db2777', bear: true },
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
    btn.textContent = pat.smcPlan
      ? `${label}${stage} · SL ${valueText(pat.sl)} / TP ${valueText(pat.target)}`
      : `${label}${stage} · ${valueText(pat.lower)}–${valueText(pat.upper)}`;
    btn.title = pat.smcPlan
      ? '點擊切換參考線，並自動將此策略結構 SL / TP 與 5% 手數帶入覆盤試算'
      : '點擊切換圖上顯示的型態參考線';
    btn.addEventListener('click', () => {
      replay.selectedPatternIdx = idx;
      replay.patternMarker = buildReplayPatternMarker(pat);
      if (pat.smcPlan) {
        const prefix = getPatternKindPrefix(pat.kind);
        applySmcPlanToOrderBar(pat.smcPlan, `覆盤 ${prefix} ${pat.stage ?? ''}`.trim());
      } else {
        updateOrderPlan();
      }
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

  const isMetal = metalPairs.has(selection.pair);
  const peerRawSlice = fullPeerBars.length
    ? fullPeerBars.filter((b) => compareTime(b.time, slice.at(-1).time) <= 0).slice(-260)
    : [];
  const peerData = peerRawSlice.length ? toScanTime(peerRawSlice) : [];

  const prevSelectedKind = replay.patterns[replay.selectedPatternIdx]?.kind;
  const found = [];
  const newlyFormed = [];
  const scanOpts = {
    pair: selection.pair,
    isMetal,
    peerData,
    pipSize: pipSizes[selection.pair] ?? 0.0001,
    spread: proTradeCost(pipSizes[selection.pair] ?? 0.0001, selection.pair),
  };

  const activeKinds = [
    ...(cryptoInstruments[selection.pair]
      ? strategyGroups.all.flatMap(id => stratKindsById[id])
      : isMetal ? metalStrategyPatternKinds : fxStrategyPatternKinds),
    ...basicPatternKinds,
  ];
  for (const kind of activeKinds) {
    try {
      const res = patternScanners[kind](scanData, step, asOf, isClosed, scanOpts);
      if (!res?.match) continue;
      const m = res.match;
      if (m.signalStatus && m.signalStatus !== 'pending' && !(m.signalStatus === 'fresh-entry' && m.smcPlan?.orderType === 'market')) continue;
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
    if (stratScanSoundInput?.checked || scanSoundInput?.checked) playScanAlert();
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
  if (replayDetectToggle.checked && (stratScanSoundInput?.checked || scanSoundInput?.checked)) unlockScanAudio();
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
  clearSmcLiveZoneLines();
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

function mergePeerIncrementalBars(incoming) {
  if (!Array.isArray(incoming) || !incoming.length) return;
  if (!fullPeerBars.length) {
    fullPeerBars = incoming;
    return;
  }
  for (const bar of incoming) {
    const last = fullPeerBars.at(-1);
    const cmp = compareTime(bar.time, last.time);
    if (cmp < 0) continue;
    if (cmp === 0) fullPeerBars[fullPeerBars.length - 1] = bar;
    else fullPeerBars.push(bar);
  }
}

async function refresh(fullReload = true) {
  if (activeRequest || selection.source === 'demo') return;
  const request = new AbortController();
  activeRequest = request;
  const { pair, interval, source } = selection;
  const defaultMs = refreshBySource[source] ?? 10_000;
  const peerPair = (metalPairs.has(pair) || cryptoInstruments[pair] || smcShowAllToggle?.checked) ? getSmtPeerPair(pair) : null;
  const needFullPeer = Boolean(peerPair && (fullReload || !fullPeerBars.length));
  try {
    const peerSource = source === 'oanda' ? 'live' : source;
    const peerTask = peerPair
      ? loadCandles(peerPair, interval, peerSource, request.signal, needFullPeer).catch(() => null)
      : Promise.resolve(null);
    const [result, peerRes] = await Promise.all([
      loadCandles(pair, interval, source, request.signal, fullReload),
      peerTask,
    ]);
    if (activeRequest !== request || request.signal.aborted) return;
    if (peerRes?.candles?.length) {
      if (needFullPeer) fullPeerBars = peerRes.candles;
      else mergePeerIncrementalBars(peerRes.candles);
    }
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

function changeSelection(opts = {}) {
  activeRequest?.abort();
  activeRequest = undefined;
  stopKrakenStream();
  exitReplay(false);
  replay.noMoreOlder = false;
  selectedRange = undefined;
  clearSmcLiveZoneLines();
  syncRangeLines();
  const prevPair = selection?.pair;
  selection = {
    pair: pairInput.value,
    interval: intervalInputs.find((input) => input.checked).value,
    source: sourceInput.value,
  };
  syncAssetStrategyTabs(selection.pair);
  window.MacroRadar?.setPair?.(selection.pair);
  if (prevPair && prevPair !== selection.pair) {
    planEntryInput.value = '';
    customSmcPlan = null;
    if (!opts.preserveSideCard) {
      activeSideSignal = null;
      sideCardOpen = false;
    }
  }
  const meta = intervalMeta[selection.interval];
  hoveredTime = undefined;
  fullBars = [];
  fullPeerBars = [];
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
    const peerPair = getSmtPeerPair(selection.pair);
    fullPeerBars = peerPair ? demoBars(peerPair, selection.interval) : [];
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
  syncAssetStrategyTabs(result.pair);

  const kindPrefixMap = {
    smc: 'smc',
    orb: 'orb',
    st3: 'st3',
    smt: 'smt',
    zwr: 'zwr',
    don: 'don',
  };
  const matchedPrefix = Object.keys(kindPrefixMap).find((p) => result.kind?.startsWith(`${p}-`));
  const isStrategyMatch = result.kind === 'auto-signal' || Boolean(matchedPrefix);
  if (isStrategyMatch && smcToggle && !smcToggle.checked) {
    smcToggle.checked = true;
  }
  if (result.kind === 'auto-signal') {
    for (const input of strategyModeInputs) input.checked = input.value === 'auto';
    if (result.routedKey === 'st3' && stLinesToggle) stLinesToggle.checked = true;
  } else if (matchedPrefix) {
    const targetMode = kindPrefixMap[matchedPrefix];
    const targetRadio = strategyModeInputs.find((input) => input.value === targetMode);
    if (targetRadio?.closest('label')?.hidden && smcShowAllToggle) {
      smcShowAllToggle.checked = true;
      syncAssetStrategyTabs(result.pair);
    }
    for (const input of strategyModeInputs) input.checked = input.value === targetMode;
    if (targetMode === 'st3' && stLinesToggle) stLinesToggle.checked = true;
  }

  const sideSig = buildSideSignalFromMatch(result);
  activeSideSignal = sideSig;
  sideCardOpen = Boolean(sideSig);

  changeSelection({ preserveSideCard: true });
  selectedRange = result;
  const isActionablePending = !sideSig || sideSig.signalStatus === 'pending' || sideSig.signalStatus === 'fresh-entry';
  if (isActionablePending && result.smcPlan) {
    const prefix = getPatternKindPrefix(result.kind);
    const rrVal = result.smcPlan.rr ?? result.rr ?? 3;
    const label = `${prefix} ${result.stage ?? ''} 1:${rrVal}`.replace(/\s+/g, ' ').trim();
    applySmcPlanToOrderBar(result.smcPlan, label);
  } else if (isActionablePending && sideSig) {
    applySmcPlanToOrderBar(
      { dir: sideSig.dir, entry: sideSig.entry, sl: sideSig.sl, tp: sideSig.tp, rr: sideSig.rr },
      sideSig.title,
    );
  } else {
    customSmcPlan = null;
    planEntryInput.value = '';
    updateOrderPlan();
    syncSmcLiveZoneLines();
  }
  renderSignalSideCard();
  ($('chart-stage') || $('chart')).scrollIntoView({ behavior: 'smooth', block: 'center' });
}

let sharedScanAudioCtx = null;
const scanCandleCache = new Map();
const SCAN_CACHE_TTL_MS = 8_000;

function rangeMatchKey(result) {
  const anchor = result.setupFormedAt ?? result.formedAt;
  const key = `${result.pair}|${result.interval}|${result.kind}|${anchor}`;
  return result.rotationJobKey ? `${key}|${result.rr}` : key;
}

function resolveEffectiveSignalStatus(result, nowSec = Math.floor(Date.now() / 1_000)) {
  if (!result) return 'expired';
  const raw = result.signalStatus ?? (/^(S2|O2|T2|D2|Z2|C2)$/.test(result.stage || '') ? 'tracking' : 'pending');
  if (raw === 'expired' || raw === 'tracking' || raw === 'historical') return raw;
  if (Number.isFinite(result.expiresAt) && nowSec >= result.expiresAt) return 'expired';
  return raw === 'fresh-entry' ? 'fresh-entry' : 'pending';
}

function isActionablePendingMatch(result, nowSec = Math.floor(Date.now() / 1_000)) {
  const st = resolveEffectiveSignalStatus(result, nowSec);
  return st === 'pending' || st === 'fresh-entry';
}

function formatClockShort(tsSec, nowSec = Math.floor(Date.now() / 1_000)) {
  if (!Number.isFinite(tsSec)) return '';
  const sameDay = new Date(tsSec * 1_000).toDateString() === new Date(nowSec * 1_000).toDateString();
  return new Intl.DateTimeFormat('zh-TW', sameDay
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(tsSec * 1_000);
}

function formatRemainingBrief(expiresAt, nowSec, stepSec = 300) {
  if (!Number.isFinite(expiresAt)) return '';
  const diffSec = Math.max(0, expiresAt - nowSec);
  if (diffSec <= 0) return '已到期';
  const totalMin = Math.max(1, Math.ceil(diffSec / 60));
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  const timePart = hrs > 0 ? (mins > 0 ? `${hrs}小時${mins}分` : `${hrs}小時`) : `${totalMin}分`;
  const barsLeft = stepSec > 0 ? Math.max(1, Math.ceil(diffSec / stepSec)) : null;
  return barsLeft ? `剩 ${timePart} · 約${barsLeft}根K` : `剩 ${timePart}`;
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
  const enabled = force
    || (soundCheckbox
      ? soundCheckbox.checked
      : Boolean(stratScanSoundInput?.checked || metalScanSoundInput?.checked || scanSoundInput?.checked));
  if (!enabled) return;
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
    const digits = digitsForPair(first.pair);
    const kindLabel = scanPatternLabels[first.kind] || first.kind;
    const extraCount = newMatches.length > 1 ? `（共 ${newMatches.length} 筆新掛單）` : '';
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

function buildRangeMatchRow(result, { isNew = false, nowSec = Math.floor(Date.now() / 1_000), formatter }) {
  const effStatus = resolveEffectiveSignalStatus(result, nowSec);
  const isPending = effStatus === 'pending';
  const isFreshEntry = effStatus === 'fresh-entry';
  const isActionable = isPending || isFreshEntry;
  const isMarket = result.smcPlan?.orderType === 'market';
  const isTracking = effStatus === 'tracking';
  const stepSec = intervalMeta[result.interval]?.stepSec ?? 300;
  const digits = quoteDigits[result.pair];
  const rrVal = result.rr ?? result.smcPlan?.rr ?? 3;

  const row = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  const stateCls = isPending ? 'is-pending-valid' : (isFreshEntry ? 'is-fresh-entry' : (isTracking ? 'is-tracking' : 'is-expired'));
  button.className = `button range-match ${stateCls}${isActionable && isNew ? ' is-new' : ''}`;

  const pill = document.createElement('span');
  pill.className = `range-status-pill ${isPending ? 'is-pending' : (isFreshEntry ? 'is-fresh-entry' : (isTracking ? 'is-tracking' : 'is-expired'))}`;
  pill.textContent = isMarket
    ? (isFreshEntry ? '⚡ 市價進場' : (isTracking ? '🟡 市價追蹤' : '⚪ 已失效'))
    : isPending ? '🟢 待掛單' : (isFreshEntry ? '🟠 剛觸價·可進場' : (isTracking ? '🟡 已觸價追蹤' : '⚪ 已失效'));

  const instrument = document.createElement('strong');
  const stageSuffix = result.stageLabel ? `（${result.stageLabel}）` : '';
  instrument.textContent = `${result.pair} · ${intervalMeta[result.interval].label} · ${scanPatternLabels[result.kind]}${stageSuffix}`;

  const bounds = document.createElement('span');
  const entryWord = isPending ? '限價掛單' : (isFreshEntry ? '剛觸價·進場位' : '原進場(勿重掛)');
  if (isMarket) {
    bounds.textContent = `市價參考 ${result.entry.toFixed(digits)} · SL ${result.sl.toFixed(digits)} · TP ${rrVal}R ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'auto-signal') {
    bounds.textContent = `區間 ${result.lower.toFixed(digits)}–${result.upper.toFixed(digits)} · ${entryWord} ${result.entry.toFixed(digits)} · SL ${result.sl.toFixed(digits)} · TP ${rrVal}R ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'smc-bull' || result.kind === 'smc-bear') {
    bounds.textContent = `FVG ${result.lower.toFixed(digits)}–${result.upper.toFixed(digits)} · ${isPending ? '50%掛單' : entryWord} ${result.entry.toFixed(digits)} · SL ${result.sl.toFixed(digits)} · TP ${rrVal}R ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'orb-bull' || result.kind === 'orb-bear') {
    bounds.textContent = `亞盤箱 ${result.lower.toFixed(digits)}–${result.upper.toFixed(digits)} · ${isPending ? '箱緣掛單' : entryWord} ${result.entry.toFixed(digits)} · SL ${result.sl.toFixed(digits)} · TP ${rrVal}R ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'st3-bull' || result.kind === 'st3-bear') {
    bounds.textContent = `ST軌道 ${result.lower.toFixed(digits)}–${result.upper.toFixed(digits)} · ${isPending ? '快線掛單' : entryWord} ${result.entry.toFixed(digits)} · SL ${result.sl.toFixed(digits)} · TP ${rrVal}R ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'smt-bull' || result.kind === 'smt-bear') {
    bounds.textContent = `SMT區 ${result.lower.toFixed(digits)}–${result.upper.toFixed(digits)} · ${isPending ? 'CISD掛單' : entryWord} ${result.entry.toFixed(digits)} · SL ${result.sl.toFixed(digits)} · TP ${rrVal}R ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'zwr-bull' || result.kind === 'zwr-bear') {
    bounds.textContent = `關鍵區 ${result.lower.toFixed(digits)}–${result.upper.toFixed(digits)} · ${isPending ? '影線掛單' : entryWord} ${result.entry.toFixed(digits)} · SL ${result.sl.toFixed(digits)} · TP ${rrVal}R ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'don-bull' || result.kind === 'don-bear') {
    bounds.textContent = `壓縮箱 ${result.lower.toFixed(digits)}–${result.upper.toFixed(digits)} · ${isPending ? '箱緣掛單' : entryWord} ${result.entry.toFixed(digits)} · SL ${result.sl.toFixed(digits)} · TP ${rrVal}R ${result.target.toFixed(digits)}`;
  } else if (result.kind === 'false-breakdown' || result.kind === 'false-breakout') {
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
  if (isPending && Number.isFinite(result.expiresAt)) {
    tail.className = 'range-expiry-pill';
    const expClock = formatClockShort(result.expiresAt, nowSec);
    const remBrief = formatRemainingBrief(result.expiresAt, nowSec, stepSec);
    tail.textContent = `⏳ 有效至 ${expClock}（${remBrief}）`;
  } else if (isFreshEntry) {
    tail.className = 'range-expiry-pill';
    const tStr = Number.isFinite(result.touchedAt) ? formatClockShort(result.touchedAt, nowSec) : '';
    let floatText = '';
    if (Number.isFinite(result.lastPrice) && Number.isFinite(result.entry) && Number.isFinite(result.sl)) {
      const riskD = Math.abs(result.entry - result.sl);
      if (riskD > 0) {
        const dirSign = result.smcPlan?.dir === 'sell' ? -1 : 1;
        const rNow = ((result.lastPrice - result.entry) * dirSign) / riskD;
        floatText = ` · 現價 ${rNow >= 0 ? '+' : ''}${rNow.toFixed(2)}R`;
      }
    }
    tail.textContent = `⚡ ${tStr ? `${tStr} ` : ''}${isMarket ? '市價訊號' : '剛觸價'}${floatText} · 仍在進場區`;
  } else if (isPending) {
    tail.className = 'range-archive-note';
    tail.textContent = `成形 ${formatter.format(result.formedAt * 1_000)}`;
  } else if (isTracking) {
    tail.className = 'range-archive-note';
    const tStr = Number.isFinite(result.touchedAt) ? formatClockShort(result.touchedAt, nowSec) : formatter.format(result.formedAt * 1_000);
    let floatText = '';
    if (Number.isFinite(result.lastPrice) && Number.isFinite(result.entry) && Number.isFinite(result.sl)) {
      const riskD = Math.abs(result.entry - result.sl);
      if (riskD > 0) {
        const dirSign = result.smcPlan?.dir === 'sell' ? -1 : 1;
        const rNow = ((result.lastPrice - result.entry) * dirSign) / riskD;
        floatText = ` · 浮動 ${rNow >= 0 ? '+' : ''}${rNow.toFixed(2)}R`;
      }
    }
    tail.textContent = `觸價 ${tStr}${floatText} · 勿重掛`;
  } else {
    tail.className = 'range-archive-note';
    const reason = result.invalidReason || '已逾掛單有效時間';
    tail.textContent = `${reason}`;
  }

  if (isActionable && isNew) {
    const badge = document.createElement('span');
    badge.className = 'range-new-badge';
    badge.textContent = 'NEW';
    button.append(badge, pill, instrument, bounds, tail);
  } else {
    button.append(pill, instrument, bounds, tail);
  }

  button.addEventListener('click', () => openRangeMatch(result));
  row.append(button);
  return row;
}

function renderRangeMatches(matches, list, newKeys = new Set()) {
  const nowSec = Math.floor(Date.now() / 1_000);
  const formatter = new Intl.DateTimeFormat('zh-TW', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

  const pendingMatches = [];
  const archiveMatches = [];
  for (const m of matches) {
    if (isActionablePendingMatch(m, nowSec)) {
      pendingMatches.push(m);
    } else {
      archiveMatches.push(m);
    }
  }

  pendingMatches.sort((a, b) => Number(newKeys.has(rangeMatchKey(b))) - Number(newKeys.has(rangeMatchKey(a)))
    || (b.setupFormedAt ?? b.formedAt) - (a.setupFormedAt ?? a.formedAt)
    || a.pair.localeCompare(b.pair));

  const statusRank = (m) => (resolveEffectiveSignalStatus(m, nowSec) === 'tracking' ? 2 : 1);
  archiveMatches.sort((a, b) => statusRank(b) - statusRank(a)
    || (b.formedAt ?? 0) - (a.formedAt ?? 0)
    || a.pair.localeCompare(b.pair));

  list.replaceChildren();

  for (const result of pendingMatches) {
    const isNew = newKeys.has(rangeMatchKey(result));
    list.append(buildRangeMatchRow(result, { isNew, nowSec, formatter }));
  }

  if (!pendingMatches.length && archiveMatches.length) {
    const emptyNote = document.createElement('li');
    emptyNote.className = 'range-empty-pending';
    emptyNote.textContent = `目前無「尚未觸價、仍有效」的新掛單（下方已收合 ${archiveMatches.length} 筆已觸價／已失效紀錄，僅供追蹤勿重掛）`;
    list.append(emptyNote);
  }

  if (archiveMatches.length) {
    const trackCount = archiveMatches.filter((m) => resolveEffectiveSignalStatus(m, nowSec) === 'tracking').length;
    const expCount = archiveMatches.length - trackCount;
    const wrapLi = document.createElement('li');
    wrapLi.className = 'range-archive-wrap';

    const details = document.createElement('details');
    details.className = 'range-archive-details';
    if (list.dataset.archiveOpen === '1') details.open = true;

    const summary = document.createElement('summary');
    summary.className = 'range-archive-summary';
    const titleSpan = document.createElement('span');
    const parts = [];
    if (trackCount > 0) parts.push(`已觸價追蹤 ${trackCount} 筆`);
    if (expCount > 0) parts.push(`已失效 ${expCount} 筆`);
    titleSpan.textContent = `追蹤中／已失效 ${archiveMatches.length} 筆（${parts.join(' · ')} · 勿照舊價重掛）`;

    const chev = document.createElement('span');
    chev.className = 'range-archive-chevron';
    chev.textContent = details.open ? '▴ 收合' : '▾ 點開查看';

    details.addEventListener('toggle', () => {
      list.dataset.archiveOpen = details.open ? '1' : '0';
      chev.textContent = details.open ? '▴ 收合' : '▾ 點開查看';
    });

    summary.append(titleSpan, chev);
    const subList = document.createElement('ul');
    subList.className = 'range-archive-list';
    for (const item of archiveMatches) {
      subList.append(buildRangeMatchRow(item, { isNew: false, nowSec, formatter }));
    }

    details.append(summary, subList);
    wrapLi.append(details);
    list.append(wrapLi);
  }

  list.hidden = !pendingMatches.length && !archiveMatches.length;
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
  needsPeer = false,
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
    sessionArchive: new Map(),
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
          const peerPair = needsPeer ? getSmtPeerPair(pair) : null;
          const [data, peerData] = await Promise.all([
            fetchScanCandlesCached(pair, targetInterval, runAbort.signal),
            peerPair ? fetchScanCandlesCached(peerPair, targetInterval, runAbort.signal).catch(() => null) : Promise.resolve(null),
          ]);
          const step = intervalMeta[targetInterval].stepSec;
          const isClosed = (time) => isFxBarClosed(time, targetInterval, pair);
          const pipSize = pipSizes[pair] ?? 0.0001;
          const scanOpts = {
            pair,
            isMetal: metalPairs.has(pair),
            peerData,
            pipSize,
            spread: proTradeCost(pipSize, pair),
            includeArchive: true,
            rr: getSelectedTargetRr(),
          };
          let ready = false;
          const pairFound = [];
          for (const kind of kinds) {
            const result = patternScanners[kind](data, step, asOf, isClosed, scanOpts);
            ready ||= result.ready;
            if (result.match) pairFound.push({ ...result.match, pair, interval: targetInterval, kind });
          }
          if (pairFound.length) {
            const pairPending = pairFound.filter((m) => isActionablePendingMatch(m, asOf));
            const pairTracking = pairFound.filter((m) => resolveEffectiveSignalStatus(m, asOf) === 'tracking');
            const pairExpired = pairFound.filter((m) => resolveEffectiveSignalStatus(m, asOf) === 'expired');
            matches.push(...pairPending, ...pairTracking);
            if (!pairPending.length && !pairTracking.length && pairExpired.length) {
              pairExpired.sort((a, b) => (b.formedAt ?? 0) - (a.formedAt ?? 0));
              matches.push(pairExpired[0]);
            }
          }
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

      const byKey = new Map();
      for (const m of matches) {
        const k = rangeMatchKey(m);
        byKey.set(k, m);
        state.sessionArchive.set(k, { item: m, seenAt: asOf });
      }
      for (const [k, rec] of state.sessionArchive.entries()) {
        if (asOf - rec.seenAt > 10_800) {
          state.sessionArchive.delete(k);
          continue;
        }
        if (!byKey.has(k) && rec.item.interval === interval) {
          const archived = {
            ...rec.item,
            signalStatus: 'expired',
            invalidReason: rec.item.invalidReason || '已逾掛單有效時間或結構已結束（勿重掛）',
          };
          byKey.set(k, archived);
        }
      }
      if (state.sessionArchive.size > 50) {
        const oldestKey = state.sessionArchive.keys().next().value;
        if (oldestKey) state.sessionArchive.delete(oldestKey);
      }

      const mergedMatches = [...byKey.values()];
      const pendingNow = mergedMatches.filter((m) => isActionablePendingMatch(m, asOf));
      const archiveNowCount = mergedMatches.length - pendingNow.length;

      const newKeys = new Set();
      if (state.active) {
        for (const result of pendingNow) {
          const key = rangeMatchKey(result);
          if (state.hasBaseline && !state.seenKeys.has(key)) newKeys.add(key);
          state.seenKeys.add(key);
        }
        if (state.seenKeys.size > 400) {
          state.seenKeys = new Set(pendingNow.map(rangeMatchKey));
        }
        state.hasBaseline = true;
      }

      if (!(fromAuto && rateLimited && checked === 0)) {
        renderRangeMatches(mergedMatches, resultsEl, newKeys);
      }
      if (newKeys.size > 0) {
        const newPendingMatches = pendingNow.filter((m) => newKeys.has(rangeMatchKey(m)));
        playScanAlert(soundInputEl, { profile: alertProfile });
        triggerScanPopupNotification({
          profile: alertProfile,
          newMatches: newPendingMatches,
          popupCheckbox: popupInputEl,
        });
      }

      let matchSummaryText;
      if (pendingNow.length > 0) {
        matchSummaryText = newKeys.size
          ? `找到 ${pendingNow.length} 筆未觸價有效掛單（🔔 新增 ${newKeys.size} 筆）`
          : `找到 ${pendingNow.length} 筆未觸價有效掛單`;
        if (archiveNowCount > 0) matchSummaryText += ` · 追蹤/已失效 ${archiveNowCount} 筆`;
      } else if (archiveNowCount > 0) {
        matchSummaryText = `0 筆未觸價新掛單 · 已收合 ${archiveNowCount} 筆已觸價/失效紀錄（不響鈴）`;
      } else {
        matchSummaryText = `沒找到剛成形的${nounLabel}`;
      }

      const summary = [
        `${intervalMeta[interval].label} 已判讀 ${checked} / ${jobs.length} 組`,
        matchSummaryText,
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
    state.sessionArchive.clear();
    state.hasBaseline = false;
    state.lastSummary = '';
    resultsEl.dataset.archiveOpen = '0';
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
  intervalInputsEl: stratScanIntervalInputs,
  patternSelectEl: stratScanPatternInput,
  runBtnEl: stratScanRunBtn,
  autoBtnEl: stratScanAutoBtn,
  soundInputEl: stratScanSoundInput,
  soundTestBtnEl: stratScanSoundTestBtn,
  popupInputEl: stratScanPopupInput,
  alertProfile: 'fx',
  statusEl: stratScanStatusEl,
  resultsEl: stratScanResultsEl,
  filterPair: (pair) => !metalPairs.has(pair) && !specialInstruments[pair],
  needsPeer: false,
  resolveKinds: (pattern) => (pattern === 'all-fx-strat' ? fxStrategyPatternKinds : [pattern]),
  nounLabel: '外匯策略訊號',
  idleStatusText: '掃描清單內的外匯貨幣對：僅推播「尚未觸價、仍有效」之限價掛單並附到期時間；已觸價或失效訊號收合追蹤防誤掛。',
});

createPatternScanner({
  intervalInputsEl: metalScanIntervalInputs,
  patternSelectEl: metalScanPatternInput,
  runBtnEl: metalScanRunBtn,
  autoBtnEl: metalScanAutoBtn,
  soundInputEl: metalScanSoundInput,
  soundTestBtnEl: metalScanSoundTestBtn,
  popupInputEl: metalScanPopupInput,
  alertProfile: 'metal',
  statusEl: metalScanStatusEl,
  resultsEl: metalScanResultsEl,
  filterPair: (pair) => metalPairs.has(pair),
  needsPeer: true,
  resolveKinds: (pattern) => (pattern === 'all-metal-strat' ? metalStrategyPatternKinds : [pattern]),
  nounLabel: '貴金屬策略訊號',
  idleStatusText: '專掃黃金（XAU/USD）與白銀（XAG/USD）：僅推播「尚未觸價、仍有效」之限價掛單並附到期時間；已觸價或失效訊號收合追蹤防誤掛。',
});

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
  needsPeer: false,
  resolveKinds: (pattern) => (pattern === 'all-basic' || pattern === 'all' ? basicPatternKinds : [pattern]),
  nounLabel: '基礎型態',
  idleStatusText: '使用已收盤 K 線掃描 39 組商品剛成形的基礎技術型態：橫盤箱型、上升／下降三角形、破底翻／破頂翻、回後買上漲（點選自動畫出支撐壓力與滿足點）。',
});

function initSmartRotationScanner() {
  const scanIntervalMs = 10_000;
  const initialFormationLookbackSec = 30;
  const intervalInputsEl = [...document.querySelectorAll('[name="smart-rot-interval"]')];
  const runBtnEl = $('smart-rot-run');
  const autoBtnEl = $('smart-rot-auto');
  const includeWatchEl = $('smart-rot-include-watch');
  const soundInputEl = $('smart-rot-sound');
  const soundTestBtnEl = $('smart-rot-sound-test');
  const popupInputEl = $('smart-rot-popup');
  const statusEl = $('smart-rot-status');
  const resultsEl = $('smart-rot-results');
  if (!runBtnEl || !autoBtnEl || !statusEl || !resultsEl) return;

  const state = {
    active: false,
    timer: null,
    countdownTimer: null,
    abortController: null,
    nextAt: 0,
    lastSummary: '',
    seenKeys: new Set(),
    sessionArchive: new Map(),
    hasBaseline: false,
    epoch: 0,
  };

  const getJobs = (plan) => includeWatchEl?.checked ? [...plan.primary, ...plan.watch] : plan.primary;
  const jobKey = (job) => `${job.pair}|${job.stratId}|${job.rr}`;
  let lastJobsSignature;
  const getSelectedInterval = () => intervalInputsEl.find((i) => i.checked)?.value ?? '5m';
  const clearTimers = () => {
    clearTimeout(state.timer);
    clearInterval(state.countdownTimer);
    state.timer = null;
    state.countdownTimer = null;
  };
  const syncAutoBtn = () => {
    autoBtnEl.classList.toggle('is-active', state.active);
    autoBtnEl.setAttribute('aria-pressed', String(state.active));
    autoBtnEl.textContent = state.active ? '停止自動輪動掃描' : '自動持續輪動掃描';
  };
  const updateCountdown = () => {
    if (!state.active || !state.nextAt || state.abortController) return;
    const sec = Math.max(1, Math.ceil((state.nextAt - Date.now()) / 1_000));
    const label = intervalMeta[getSelectedInterval()].label;
    statusEl.textContent = `${state.lastSummary} · 下次 ${label} 輪動掃描 ${sec} 秒後`;
  };
  const scheduleNext = (delayMs = scanIntervalMs) => {
    clearTimers();
    if (!state.active) return;
    state.nextAt = Date.now() + delayMs;
    state.timer = setTimeout(() => void runScan({ fromAuto: true }), delayMs);
    state.countdownTimer = setInterval(updateCountdown, 1_000);
    updateCountdown();
  };
  const stopAuto = (announce = true) => {
    state.active = false;
    state.epoch++;
    clearTimers();
    state.abortController?.abort();
    state.abortController = null;
    syncAutoBtn();
    runBtnEl.disabled = false;
    if (announce && state.lastSummary) statusEl.textContent = `${state.lastSummary} · 自動輪動掃描已停止`;
  };

  async function runScan({ fromAuto = false } = {}) {
    clearTimers();
    const startedAt = Date.now();
    const plan = window.SmartRotation?.getPlan?.();
    if (!plan) {
      statusEl.textContent = '正在等待策略排行資料載入，請稍候再按掃描…';
      if (state.active) scheduleNext(5_000);
      return;
    }
    const jobs = getJobs(plan);
    if (!jobs.length) {
      statusEl.textContent = '目前無符合條件的主力配對（可勾選「含輕倉觀察組」或切換輪動風格）。';
      resultsEl.replaceChildren();
      resultsEl.hidden = true;
      if (state.active) scheduleNext();
      return;
    }

    const epoch = state.epoch;
    state.abortController?.abort();
    const runAbort = new AbortController();
    state.abortController = runAbort;
    runBtnEl.disabled = true;

    const interval = getSelectedInterval();
    const step = intervalMeta[interval].stepSec;
    const asOf = Math.floor(Date.now() / 1_000);
    const matches = [];
    const currentJobKeys = new Set(jobs.map(jobKey));
    const candleRequests = new Map();
    function requestCandles(pair) {
      if (!candleRequests.has(pair)) candleRequests.set(pair, fetchScanCandlesCached(pair, interval, runAbort.signal));
      return candleRequests.get(pair);
    }
    let cursor = 0;
    let checked = 0;
    let failed = 0;
    let rateLimited = false;
    let retryAfterMs = 60_000;

    statusEl.textContent = `${fromAuto ? '自動輪動掃描中' : '掃描今日配對中'}（${intervalMeta[interval].label}）· 0 / ${jobs.length}`;

    async function worker() {
      while (!rateLimited && !runAbort.signal.aborted && cursor < jobs.length) {
        const job = jobs[cursor++];
        const pair = job.pair;
        try {
          const needsPeer = job.stratId === 4;
          const peerPair = needsPeer ? getSmtPeerPair(pair) : null;
          const [data, peerData] = await Promise.all([
            requestCandles(pair),
            peerPair ? requestCandles(peerPair).catch(() => null) : Promise.resolve(null),
          ]);
          const pipSize = pipSizes[pair] ?? 0.0001;
          const scanOpts = {
            pair,
            isMetal: metalPairs.has(pair),
            peerData,
            pipSize,
            spread: proTradeCost(pipSize, pair),
            includeArchive: true,
            rr: job.rr,
          };
          const kinds = [job.bullKind, job.bearKind];
          let ready = false;
          const pairFound = [];
          for (const kind of kinds) {
            const res = patternScanners[kind]?.(data, step, asOf, (time) => isFxBarClosed(time, interval, pair), scanOpts);
            if (!res) continue;
            ready ||= res.ready;
            if (res.match) {
              const tierTag = job.tier === 'primary' ? '🎯主力' : '🟡觀察';
              pairFound.push({
                ...res.match,
                pair,
                interval,
                kind,
                rr: job.rr,
                rotationJobKey: jobKey(job),
                stageLabel: `${tierTag} 1:${job.rr} · ${res.match.stageLabel || ''}`.trim(),
              });
            }
          }
          if (pairFound.length) {
            const pairPending = pairFound.filter((m) => isActionablePendingMatch(m, asOf));
            const pairTracking = pairFound.filter((m) => resolveEffectiveSignalStatus(m, asOf) === 'tracking');
            const pairExpired = pairFound.filter((m) => resolveEffectiveSignalStatus(m, asOf) === 'expired');
            matches.push(...pairPending, ...pairTracking);
            if (!pairPending.length && !pairTracking.length && pairExpired.length) {
              pairExpired.sort((a, b) => (b.formedAt ?? 0) - (a.formedAt ?? 0));
              matches.push(pairExpired[0]);
            }
          }
          if (ready) checked++;
        } catch (error) {
          if (runAbort.signal.aborted) return;
          failed++;
          if (error.code === 429) {
            rateLimited = true;
            if (Number.isFinite(error.retryAfterMs) && error.retryAfterMs > retryAfterMs) retryAfterMs = error.retryAfterMs;
          }
        }
        statusEl.textContent = `${fromAuto ? '自動輪動掃描中' : '掃描今日配對中'}（${intervalMeta[interval].label}）· ${checked + failed} / ${jobs.length}`;
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, worker));
      if (runAbort.signal.aborted || epoch !== state.epoch) return;

      const byKey = new Map();
      for (const m of matches) {
        const k = rangeMatchKey(m);
        byKey.set(k, m);
        state.sessionArchive.set(k, { item: m, seenAt: asOf });
      }
      for (const [k, rec] of state.sessionArchive.entries()) {
        if (!currentJobKeys.has(rec.item.rotationJobKey) || asOf - rec.seenAt > 10_800) {
          state.sessionArchive.delete(k);
          continue;
        }
        if (!byKey.has(k) && rec.item.interval === interval) {
          byKey.set(k, { ...rec.item, signalStatus: 'expired', invalidReason: rec.item.invalidReason || (rec.item.smcPlan?.orderType === 'market' ? '已逾市價訊號有效時間' : '已逾掛單有效時間') });
        }
      }

      const mergedMatches = [...byKey.values()];
      const pendingNow = mergedMatches.filter((m) => isActionablePendingMatch(m, asOf));
      const archiveNowCount = mergedMatches.length - pendingNow.length;

      const newKeys = new Set();
      if (state.active) {
        for (const result of pendingNow) {
          const key = rangeMatchKey(result);
          const formedAt = result.setupFormedAt ?? result.formedAt;
          const recentlyFormed = formedAt >= asOf - initialFormationLookbackSec && formedAt <= asOf;
          if ((resolveEffectiveSignalStatus(result, asOf) === 'pending' || result.smcPlan?.orderType === 'market')
            && (state.hasBaseline || recentlyFormed)
            && !state.seenKeys.has(key)) {
            newKeys.add(key);
          }
          state.seenKeys.add(key);
        }
        if (state.seenKeys.size > 400) state.seenKeys = new Set(pendingNow.map(rangeMatchKey));
        state.hasBaseline = true;
      }

      if (!(fromAuto && rateLimited && checked === 0)) {
        renderRangeMatches(mergedMatches, resultsEl, newKeys);
      }
      if (newKeys.size > 0) {
        const newPendingMatches = pendingNow.filter((m) => newKeys.has(rangeMatchKey(m)));
        const hasMetal = newPendingMatches.some((m) => metalPairs.has(m.pair));
        playScanAlert(soundInputEl, { profile: hasMetal ? 'metal' : 'fx' });
        triggerScanPopupNotification({
          profile: hasMetal ? 'metal' : 'fx',
          newMatches: newPendingMatches,
          popupCheckbox: popupInputEl,
          formation: true,
        });
      }

      let matchText;
      if (pendingNow.length > 0) {
        matchText = newKeys.size
          ? `找到 ${pendingNow.length} 筆輪動有效訊號（🔔 剛成形 ${newKeys.size} 筆）`
          : `找到 ${pendingNow.length} 筆輪動有效訊號`;
        if (archiveNowCount > 0) matchText += ` · 追蹤/已失效 ${archiveNowCount} 筆`;
      } else if (archiveNowCount > 0) {
        matchText = `0 筆新進場 · 已收合 ${archiveNowCount} 筆追蹤/失效紀錄`;
      } else {
        matchText = '目前無剛成形的輪動進場點';
      }
      state.lastSummary = `${intervalMeta[interval].label} 已掃描 ${checked}/${jobs.length} 套方案（略過 ${plan.avoid.length} 個未達標商品）· ${matchText}`;
      statusEl.textContent = state.lastSummary;
    } finally {
      if (state.abortController === runAbort) state.abortController = null;
      if (epoch === state.epoch) {
        runBtnEl.disabled = false;
        if (state.active) {
          const delayMs = rateLimited ? Math.max(retryAfterMs, 60_000) : Math.max(0, startedAt + scanIntervalMs - Date.now());
          scheduleNext(delayMs);
        }
      }
    }
  }

  runBtnEl.addEventListener('click', () => void runScan({ fromAuto: false }));
  autoBtnEl.addEventListener('click', () => {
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
    void runScan({ fromAuto: true });
  });
  soundTestBtnEl?.addEventListener('click', () => {
    unlockScanAudio();
    playScanAlert(soundInputEl, { profile: 'fx', force: true });
    const wantPopup = !popupInputEl || popupInputEl.checked;
    triggerScanPopupNotification({ profile: 'fx', popupCheckbox: popupInputEl, isTest: true, formation: true });
    if (wantPopup && typeof window.Notification === 'function' && Notification.permission === 'default') {
      void ensureNotificationPermission().then((perm) => {
        if (perm === 'granted') {
          triggerScanPopupNotification({ profile: 'fx', popupCheckbox: popupInputEl, isTest: true, skipToast: true, formation: true });
        }
      });
    }
  });
  popupInputEl?.addEventListener('change', () => {
    if (popupInputEl.checked) void ensureNotificationPermission();
  });
  function syncRotationJobs() {
    const plan = window.SmartRotation?.getPlan?.();
    if (!plan) return;

    const signature = JSON.stringify(getJobs(plan).map(job => `${jobKey(job)}|${job.tier}`).sort());
    if (signature === lastJobsSignature) return;
    const needsRescan = state.active || Boolean(state.abortController);
    const hadPlan = lastJobsSignature != null;
    lastJobsSignature = signature;

    if (hadPlan) {
      state.epoch++;
      state.abortController?.abort();
      state.abortController = null;
      clearTimers();
      state.sessionArchive.clear();
      resultsEl.replaceChildren();
      resultsEl.hidden = true;
      runBtnEl.disabled = false;
      statusEl.textContent = '入選方案已更新，可重新掃描。';
    }
    if (needsRescan) void runScan({ fromAuto: state.active });
  }
  includeWatchEl?.addEventListener('change', syncRotationJobs);
  window.addEventListener('fx-rotation-updated', syncRotationJobs);
  for (const input of intervalInputsEl) {
    input.addEventListener('change', () => {
      state.seenKeys.clear();
      state.hasBaseline = false;
      if (state.active) {
        clearTimers();
        void runScan({ fromAuto: true });
      }
    });
  }
  syncNotificationBadges();
}

initSmartRotationScanner();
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
smcToggle?.addEventListener('change', () => {
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
});
smcShowAllToggle?.addEventListener('change', () => {
  syncAssetStrategyTabs();
  if (smcShowAllToggle.checked && selection && !fullPeerBars.length && getSmtPeerPair(selection.pair)) {
    void refresh(true);
    return;
  }
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
  updateOrderPlan();
});
function handleStrategyModeChange() {
  const mode = getStrategyMode();
  if ((mode === 'st3' || (mode === 'auto' && analysis?.auto?.metaInfo?.chosenKey === 'st3')) && stLinesToggle && !stLinesToggle.checked) {
    stLinesToggle.checked = true;
  }
  lastMarkerSignature = '';
  applyAnalysisToChart(false);
  updateOrderPlan();
}
for (const input of strategyModeInputs) {
  input.addEventListener('change', handleStrategyModeChange);
}
strategyCompareHint?.addEventListener('click', () => {
  const cur = getStrategyMode();
  const fallback = metalPairs.has(selection?.pair ?? '') ? 'orb' : 'smc';
  const nextMode = cur === 'auto'
    ? (analysis?.auto?.metaInfo?.chosenKey ?? fallback)
    : 'auto';
  for (const input of strategyModeInputs) input.checked = input.value === nextMode;
  handleStrategyModeChange();
});
for (const input of [
  ...smcKzInputs,
  ...autoWindowInputs,
  ...autoCbInputs,
  ...smcTrendInputs,
  ...smcEntryInputs,
  ...smcExitInputs,
  ...orbModeInputs,
  ...orbEntryInputs,
  ...orbExitInputs,
  ...st3ModeInputs,
  ...st3EntryInputs,
  ...st3ExitInputs,
]) {
  input.addEventListener('change', () => {
    if (!bars.length) return;
    analysis = computeTechnicalAnalysis(bars);
    lastMarkerSignature = '';
    applyAnalysisToChart(false);
    updateOrderPlan();
  });
}
smcLoadMoreBtn?.addEventListener('click', () => void loadOlderHistory());
smcDrawerToggle?.addEventListener('click', () => {
  if (!backtestDrawer) return;
  backtestDrawer.hidden = !backtestDrawer.hidden;
  smcDrawerToggle.textContent = backtestDrawer.hidden ? '展開明細與 R 曲線' : '收起明細與 R 曲線';
  if (!backtestDrawer.hidden) renderBacktestDrawer();
});
for (const btn of [planApplySmcBtn, smcPendingPill]) {
  btn?.addEventListener('click', () => {
    const candidate = getAvailableSmcCandidate();
    if (candidate) {
      if (!candidate.signalStatus || candidate.signalStatus === 'pending') {
        applySmcPlanToOrderBar(candidate);
      }
      openSideCardFromCandidate(candidate);
    }
  });
}
for (const input of [...planDirInputs, ...planPresetInputs, planLinesToggle]) {
  input.addEventListener('change', () => {
    if (planPresetInputs.includes(input)) {
      customSmcPlan = null;
    }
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
  customSmcPlan = null;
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
    smartRotation: ['#smart-rotation-panel', 'a[href="#smart-rotation-panel"]'],
    strategyLeaderboard: ['#strategy-leaderboard', 'a[href="#strategy-leaderboard"]'],
    fxScan: ['.fx-strat-scan'],
    metalScan: ['.metal-strat-scan'],
    basicScan: ['.basic-scan'],
    toolbar: ['.toolbar'],
    headerActions: ['.header-actions'],
    ohlc: ['.ohlc'],
    orderPlan: ['#order-plan-bar'],
    smcBar: ['#smc-bar', '#backtest-drawer'],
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
    const legacyScansEl = document.querySelector('.legacy-scans');
    if (legacyScansEl) {
      const hideLegacyWrap = visibility.fxScan === false && visibility.metalScan === false;
      legacyScansEl.classList.toggle('panel-user-hidden', hideLegacyWrap);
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

function buildSideSignalFromMatch(result) {
  if (!result || !result.pair) return null;
  const pip = pipSizes[result.pair] ?? 0.0001;
  const stepSec = intervalMeta[result.interval]?.stepSec ?? 300;
  const patName = scanPatternLabels[result.kind] || result.kind || '策略訊號';

  if (result.smcPlan && Number.isFinite(result.smcPlan.entry) && Number.isFinite(result.smcPlan.sl) && Number.isFinite(result.smcPlan.tp)) {
    const entry = result.smcPlan.entry;
    const sl = result.smcPlan.sl;
    const tp = result.smcPlan.tp;
    const slDist = Math.abs(entry - sl);
    const tpDist = Math.abs(tp - entry);
    const rr = result.smcPlan.rr ?? result.rr ?? (slDist > 0 ? Number((tpDist / slDist).toFixed(1)) : 3);
    const isFilledStage = /^(S2|O2|T2|D2|Z2|C2)$/.test(result.stage || '');
    const signalStatus = result.signalStatus ?? (isFilledStage ? 'tracking' : 'pending');
    return {
      pair: result.pair,
      interval: result.interval,
      dir: result.smcPlan.dir === 'sell' ? 'sell' : 'buy',
      entry,
      sl,
      tp,
      rr,
      title: patName,
      method: result.routedKey ?? result.kind,
      stageText: result.stageLabel || '',
      orderType: result.smcPlan.orderType,
      isLimit: signalStatus === 'pending',
      signalStatus,
      setupFormedAt: result.setupFormedAt ?? result.formedAt ?? null,
      expiresAt: result.expiresAt ?? null,
      expireBars: result.expireBars ?? null,
      touchedAt: result.touchedAt ?? null,
      invalidAt: result.invalidAt ?? null,
      invalidReason: result.invalidReason || '',
    };
  }

  const defaultExpiresAt = Number.isFinite(result.formedAt) ? result.formedAt + 10 * stepSec : null;
  if (result.kind === 'false-breakdown' && Number.isFinite(result.extreme) && Number.isFinite(result.target)) {
    const entry = result.stage === 'A1' ? result.lower : result.upper;
    const sl = Math.min(result.extreme, entry - pip * 3);
    const tp = result.target;
    const rr = Math.abs(entry - sl) > 0 ? Number((Math.abs(tp - entry) / Math.abs(entry - sl)).toFixed(1)) : 2;
    return { pair: result.pair, interval: result.interval, dir: 'buy', entry, sl, tp, rr, title: patName, stageText: result.stageLabel || '', isLimit: true, signalStatus: 'pending', setupFormedAt: result.formedAt ?? null, expiresAt: defaultExpiresAt };
  }
  if (result.kind === 'false-breakout' && Number.isFinite(result.extreme) && Number.isFinite(result.target)) {
    const entry = result.stage === 'A1' ? result.upper : result.lower;
    const sl = Math.max(result.extreme, entry + pip * 3);
    const tp = result.target;
    const rr = Math.abs(entry - sl) > 0 ? Number((Math.abs(tp - entry) / Math.abs(entry - sl)).toFixed(1)) : 2;
    return { pair: result.pair, interval: result.interval, dir: 'sell', entry, sl, tp, rr, title: patName, stageText: result.stageLabel || '', isLimit: true, signalStatus: 'pending', setupFormedAt: result.formedAt ?? null, expiresAt: defaultExpiresAt };
  }
  if (result.kind === 'ascending-triangle' && Number.isFinite(result.upper) && Number.isFinite(result.lower) && Number.isFinite(result.target)) {
    const entry = result.upper;
    const sl = result.lower;
    const tp = result.target;
    const rr = Math.abs(entry - sl) > 0 ? Number((Math.abs(tp - entry) / Math.abs(entry - sl)).toFixed(1)) : 2;
    return { pair: result.pair, interval: result.interval, dir: 'buy', entry, sl, tp, rr, title: patName, stageText: '突破頸線參考', isLimit: true, signalStatus: 'pending', setupFormedAt: result.formedAt ?? null, expiresAt: defaultExpiresAt };
  }
  if (result.kind === 'descending-triangle' && Number.isFinite(result.upper) && Number.isFinite(result.lower) && Number.isFinite(result.target)) {
    const entry = result.lower;
    const sl = result.upper;
    const tp = result.target;
    const rr = Math.abs(entry - sl) > 0 ? Number((Math.abs(tp - entry) / Math.abs(entry - sl)).toFixed(1)) : 2;
    return { pair: result.pair, interval: result.interval, dir: 'sell', entry, sl, tp, rr, title: patName, stageText: '跌破頸線參考', isLimit: true, signalStatus: 'pending', setupFormedAt: result.formedAt ?? null, expiresAt: defaultExpiresAt };
  }
  if (result.kind === 'pullback-buy' && Number.isFinite(result.upper) && Number.isFinite(result.lower)) {
    const entry = result.upper;
    const sl = result.lower;
    const risk = Math.max(pip * 5, entry - sl);
    const tp = entry + risk * 3;
    return { pair: result.pair, interval: result.interval, dir: 'buy', entry, sl, tp, rr: 3, title: patName, stageText: '前低防守參考', isLimit: true, signalStatus: 'pending', setupFormedAt: result.formedAt ?? null, expiresAt: defaultExpiresAt };
  }
  if (result.kind === 'box' && Number.isFinite(result.upper) && Number.isFinite(result.lower)) {
    const width = Math.max(pip * 5, result.upper - result.lower);
    const entry = result.lower;
    const sl = entry - width * 0.5;
    const tp = result.upper;
    return { pair: result.pair, interval: result.interval, dir: 'buy', entry, sl, tp, rr: 2, title: patName, stageText: '箱底低接參考', isLimit: true, signalStatus: 'pending', setupFormedAt: result.formedAt ?? null, expiresAt: defaultExpiresAt };
  }
  return null;
}

function openSideCardFromCandidate(candidate) {
  if (!candidate || !selection) return;
  const slDist = Math.abs(candidate.entry - candidate.sl);
  const tpDist = Math.abs(candidate.tp - candidate.entry);
  const rr = candidate.rr ?? (slDist > 0 ? Number((tpDist / slDist).toFixed(1)) : 3);
  const status = candidate.signalStatus
    ?? (String(candidate.label || '').includes('追蹤') || String(candidate.label || '').includes('持倉') ? 'tracking' : 'pending');
  activeSideSignal = {
    pair: selection.pair,
    interval: selection.interval,
    dir: candidate.dir === 'sell' ? 'sell' : 'buy',
    entry: candidate.entry,
    sl: candidate.sl,
    tp: candidate.tp,
    rr,
    title: candidate.label || getStrategyDisplayName(getStrategyMode()),
    method: candidate.method,
    stageText: '',
    orderType: candidate.orderType,
    isLimit: status === 'pending',
    signalStatus: status,
    setupFormedAt: candidate.setupFormedAt ?? null,
    expiresAt: candidate.expiresAt ?? null,
    touchedAt: candidate.touchedAt ?? null,
    invalidReason: candidate.invalidReason || '',
  };
  sideCardOpen = true;
  renderSignalSideCard();
}

function syncLiveSideSignalState(sig, nowSec) {
  if (!sig || sig.signalStatus === 'historical' || sig.signalStatus === 'expired') return;
  const isBuy = sig.dir !== 'sell';
  const stepSec = intervalMeta[sig.interval]?.stepSec ?? 300;
  const riskDist = Math.abs(sig.entry - sig.sl);

  if (sig.signalStatus === 'pending' && Number.isFinite(sig.expiresAt) && nowSec >= sig.expiresAt) {
    sig.signalStatus = 'expired';
    sig.isLimit = false;
    sig.invalidAt = sig.expiresAt;
    sig.invalidReason = sig.invalidReason || '已過掛單到期時間未回踩（請立即撤單，勿再掛入）';
    return;
  }

  if (selection?.pair === sig.pair && selection?.interval === sig.interval && bars.length && Number.isFinite(sig.setupFormedAt)) {
    for (const b of bars) {
      if (typeof b.time !== 'number' || b.time < sig.setupFormedAt) continue;
      const barStamp = Math.min(nowSec, b.time + stepSec);
      const hitSl = isBuy ? b.low <= sig.sl : b.high >= sig.sl;
      const hitTp = isBuy ? b.high >= sig.tp : b.low <= sig.tp;
      const touched = isBuy ? b.low <= sig.entry : b.high >= sig.entry;

      if (sig.signalStatus === 'pending') {
        const ranAway = !touched && riskDist > 0 && (isBuy
          ? b.high >= sig.entry + 2.2 * riskDist
          : b.low <= sig.entry - 2.2 * riskDist);
        if (ranAway) {
          sig.signalStatus = 'expired';
          sig.isLimit = false;
          sig.invalidAt = barStamp;
          sig.invalidReason = '行情未回踩已先衝出逾 2.2R（結構走完，勿追掛）';
          break;
        }
        if (touched) {
          sig.signalStatus = 'tracking';
          sig.isLimit = false;
          sig.touchedAt = sig.touchedAt ?? barStamp;
          if (hitSl) {
            sig.signalStatus = 'expired';
            sig.invalidAt = barStamp;
            sig.invalidReason = '回踩觸價後已掃破停損結案（勿重掛）';
            break;
          }
        }
      } else if (sig.signalStatus === 'tracking' || sig.signalStatus === 'fresh-entry') {
        if (hitSl) {
          sig.signalStatus = 'expired';
          sig.invalidAt = barStamp;
          sig.invalidReason = '觸價後已觸及停損結案（勿重掛）';
          break;
        }
        if (hitTp) {
          sig.signalStatus = 'expired';
          sig.invalidAt = barStamp;
          sig.invalidReason = '觸價後已達標停利結案（勿重掛）';
          break;
        }
        if (sig.signalStatus === 'fresh-entry' && riskDist > 0) {
          const favR = isBuy ? (b.high - sig.entry) / riskDist : (sig.entry - b.low) / riskDist;
          if (favR >= 0.45) {
            sig.signalStatus = 'tracking';
          }
        }
      }
    }
    if (sig.signalStatus === 'fresh-entry' && riskDist > 0 && bars.length) {
      const lastClose = bars.at(-1).close;
      const curR = ((lastClose - sig.entry) * (isBuy ? 1 : -1)) / riskDist;
      const expiredNow = Number.isFinite(sig.expiresAt) && nowSec >= sig.expiresAt;
      if (expiredNow || curR < -0.35 || curR > 0.35) {
        sig.signalStatus = 'tracking';
      }
    }
  }
}

function renderSideCardWinRate(sig) {
  const stat = $('ssc-win-rate');
  if (!sig) return;
  stat.hidden = sig.signalStatus === 'historical';
  if (stat.hidden) return;
  const row = window.StrategyPerformance?.get72h(sig.pair, sig.method, sig.rr);
  const hasSample = row?.closed > 0 && Number.isFinite(row.wins);
  $('ssc-win-rate-value').textContent = hasSample ? `${(100 * row.wins / row.closed).toFixed(1)}%` : '—';
  $('ssc-win-rate-detail').textContent = hasSample
    ? `${row.closed} 筆已平倉 · 5 分 K`
    : row ? '無已平倉樣本 · 5 分 K' : '無對應資料 · 5 分 K';
}

window.addEventListener('fx-rotation-updated', () => {
  if (sideCardOpen) renderSideCardWinRate(activeSideSignal);
});

function renderSignalSideCard() {
  const stageEl = $('chart-stage');
  const cardEl = $('signal-side-card');
  const reopenBtn = $('ssc-reopen-btn');
  if (!stageEl || !cardEl) return;

  const hasMatchingSig = Boolean(activeSideSignal && (!selection || activeSideSignal.pair === selection.pair));
  const liveCandidate = getAvailableSmcCandidate();

  if (reopenBtn) {
    reopenBtn.hidden = sideCardOpen || (!hasMatchingSig && !liveCandidate);
  }

  if (!sideCardOpen || !hasMatchingSig) {
    cardEl.hidden = true;
    stageEl.classList.remove('has-side-card');
    return;
  }

  cardEl.hidden = false;
  stageEl.classList.add('has-side-card');

  const sig = activeSideSignal;
  const nowSec = Math.floor(Date.now() / 1_000);
  if (!replay.active) {
    syncLiveSideSignalState(sig, nowSec);
  }

  const effStatus = sig.signalStatus || (sig.isLimit ? 'pending' : 'tracking');
  const isPending = effStatus === 'pending';
  const isFreshEntry = effStatus === 'fresh-entry';
  const isTracking = effStatus === 'tracking';
  const isExpired = effStatus === 'expired';
  const isHistorical = effStatus === 'historical';
  const isLockedOrder = isTracking || isExpired;
  const isMarketOrder = sig.orderType === 'market';

  const pair = sig.pair;
  const stepSec = intervalMeta[sig.interval]?.stepSec ?? 300;
  const digits = quoteDigits[pair] ?? 5;
  const pip = pipSizes[pair] ?? 0.0001;
  const isBuy = sig.dir !== 'sell';

  cardEl.dataset.dir = isBuy ? 'buy' : 'sell';
  cardEl.dataset.status = effStatus;
  cardEl.classList.toggle('is-locked-signal', isLockedOrder);

  $('ssc-pair').textContent = pair;
  $('ssc-interval').textContent = intervalMeta[sig.interval]?.label || sig.interval || '';
  const dirBadge = $('ssc-dir-badge');
  dirBadge.textContent = isBuy ? '做多 BUY ▲' : '做空 SELL ▼';
  dirBadge.className = `ssc-dir-badge ${isBuy ? 'is-buy' : 'is-sell'}`;

  const rrLabel = Number.isFinite(sig.rr) ? `1:${sig.rr}` : '';
  const stagePart = sig.stageText ? ` · ${sig.stageText}` : '';
  $('ssc-strat-name').textContent = `${sig.title}${stagePart}${rrLabel ? `（${rrLabel}）` : ''}`;
  renderSideCardWinRate(sig);

  const bannerEl = $('ssc-status-banner');
  const bannerTitleEl = $('ssc-status-title');
  const bannerDetailEl = $('ssc-status-detail');
  if (bannerEl && bannerTitleEl && bannerDetailEl) {
    bannerEl.className = `ssc-status-banner is-${effStatus}`;
    if (isMarketOrder && !isHistorical) {
      bannerTitleEl.textContent = isLockedOrder ? '市價訊號 · 僅供追蹤' : '市價進場訊號';
      bannerDetailEl.textContent = isExpired
        ? sig.invalidReason || '訊號已失效'
        : (isTracking ? '已離開進場時機，下方價格僅供對照。' : '下方為訊號參考價，成交以券商報價為準。');
    } else if (isPending) {
      bannerTitleEl.textContent = '🟢 尚未觸價 · 限價掛單有效中';
      if (Number.isFinite(sig.expiresAt)) {
        const expClock = formatClockShort(sig.expiresAt, nowSec);
        const remBrief = formatRemainingBrief(sig.expiresAt, nowSec, stepSec);
        bannerDetailEl.textContent = `⏳ 到期時間 ${expClock}（${remBrief}，逾時未成交請撤單）`;
      } else {
        bannerDetailEl.textContent = '尚未觸及進場位，可依下方金額掛限價單與硬停損';
      }
    } else if (isFreshEntry) {
      const tClock = Number.isFinite(sig.touchedAt) ? `${formatClockShort(sig.touchedAt, nowSec)} ` : '';
      bannerTitleEl.textContent = '🟠 剛觸價 · 仍在進場區（未跑開，可進場）';
      bannerDetailEl.textContent = `${tClock}剛碰觸進場位且尚未大幅彈出（非二次回測），可視現價市價或貼近進場位承接並嚴守硬停損`;
    } else if (isTracking) {
      const tClock = Number.isFinite(sig.touchedAt) ? `${formatClockShort(sig.touchedAt, nowSec)} ` : '';
      bannerTitleEl.textContent = '⚠️ 已觸價追蹤中 · 請勿照舊價重掛';
      bannerDetailEl.textContent = `${tClock}已碰觸進場位；二次掛回原價易接破位單，已鎖定新單建議`;
    } else if (isExpired) {
      bannerTitleEl.textContent = '⛔ 訊號已失效／已過期 · 嚴禁掛單';
      bannerDetailEl.textContent = sig.invalidReason || '已超過掛單有效期限，若平台仍有舊掛單請立即撤單';
    } else {
      bannerTitleEl.textContent = '📖 歷史回測覆盤紀錄（已結案交易）';
      bannerDetailEl.textContent = '僅供還原當時點位，請勿作實盤掛單';
    }
  }

  const capBarEl = $('ssc-capital-bar');
  const trackBoxEl = $('ssc-tracking-box');
  const entryCopyBtn = $('ssc-entry-copy-btn');
  if (capBarEl) capBarEl.hidden = isLockedOrder;
  if (trackBoxEl) trackBoxEl.hidden = !isLockedOrder;
  if (entryCopyBtn) entryCopyBtn.hidden = !isPending;

  const equityInput = $('ssc-equity-input');
  const levSelect = $('ssc-lev-select');
  const riskSelect = $('ssc-risk-select');
  const equityU = Math.max(10, Number(equityInput?.value) || 100);
  const leverage = Math.max(1, Number(levSelect?.value) || 500);
  const riskPct = Math.max(0.5, Number(riskSelect?.value) || 5);
  const targetRiskU = equityU * (riskPct / 100);

  const entry = sig.entry;
  const sl = sig.sl;
  const tp = sig.tp;
  const slDist = Math.max(pip * 0.5, Math.abs(entry - sl));
  const tpDist = Math.max(pip * 0.5, Math.abs(tp - entry));
  const spread = proTradeCost(pip, pair);
  const netSlDist = slDist + spread;
  const netTpDist = tpDist - spread;
  const netRr = netTpDist / netSlDist;
  const slFrac = entry > 0 ? netSlDist / entry : 0;
  const tpFrac = entry > 0 ? netTpDist / entry : 0;

  const rawNotionalU = slFrac > 0 ? targetRiskU / slFrac : 0;
  const rawMarginU = rawNotionalU / leverage;
  const maxSafeMarginU = equityU * 0.90;
  const isCapped = rawMarginU > maxSafeMarginU;
  const marginU = isCapped ? maxSafeMarginU : rawMarginU;
  const notionalU = marginU * leverage;
  const actualRiskU = notionalU * slFrac;
  const actualRewardU = notionalU * tpFrac;
  const actualRiskPct = (actualRiskU / equityU) * 100;
  const actualRewardPct = (actualRewardU / equityU) * 100;

  const netSlPips = netSlDist / pip;
  const netTpPips = netTpDist / pip;

  const entryLabelEl = $('ssc-entry-label');
  const entryModeEl = $('ssc-entry-mode');
  const orderTypeEl = $('ssc-entry-order-type');
  const entryDirectionEl = $('ssc-entry-direction');
  $('ssc-entry-badges').hidden = isHistorical;
  orderTypeEl.dataset.orderType = isMarketOrder ? 'market' : 'limit';
  orderTypeEl.textContent = isMarketOrder ? '市價' : '掛單';
  entryDirectionEl.textContent = isBuy ? '做多' : '做空';
  entryDirectionEl.classList.toggle('is-buy', isBuy);
  entryDirectionEl.classList.toggle('is-sell', !isBuy);
  if (entryLabelEl) {
    entryLabelEl.textContent = isPending ? '📍 進場價格'
      : (isHistorical ? '📍 當時進場價' : (isMarketOrder && !isLockedOrder ? '📍 進場參考價' : '📍 原進場價（僅供對照）'));
  }
  if (entryModeEl) {
    entryModeEl.hidden = isMarketOrder && !isHistorical;
    if (isPending) {
      entryModeEl.textContent = isBuy ? 'Buy Limit 掛單' : 'Sell Limit 掛單';
      entryModeEl.className = 'ssc-tag';
    } else if (isTracking) {
      entryModeEl.textContent = '已觸價 · 勿重掛';
      entryModeEl.className = 'ssc-tag ssc-tag-warn';
    } else if (isExpired) {
      entryModeEl.textContent = '已失效 · 勿掛單';
      entryModeEl.className = 'ssc-tag ssc-tag-muted';
    } else {
      entryModeEl.textContent = '歷史覆盤';
      entryModeEl.className = 'ssc-tag ssc-tag-muted';
    }
  }

  $('ssc-entry-val').textContent = entry.toFixed(digits);
  const currentBar = selection?.pair === pair ? bars.at(-1) : null;
  const liveClose = currentBar && Number.isFinite(currentBar.close) ? currentBar.close : null;
  if (liveClose != null) {
    const diffPips = Math.abs(liveClose - entry) / pip;
    $('ssc-entry-sub').textContent = isPending
      ? `目前現價 ${liveClose.toFixed(digits)}（距掛單 ${diffPips.toFixed(1)} 點）`
      : `目前現價 ${liveClose.toFixed(digits)}（偏離原進場 ${diffPips.toFixed(1)} 點）`;
  } else {
    $('ssc-entry-sub').textContent = '載入即時報價中…';
  }

  const spreadSummary = $('ssc-spread-summary');
  const spreadLabel = 'Pro 手續費';
  const spreadCost = !isLockedOrder && entry > 0 ? ` · 約 ${(notionalU * spread / entry).toFixed(2)} u／筆` : '';
  spreadSummary.textContent = `${spreadLabel} ${spread.toFixed(digits)}（${(spread / pip).toFixed(2)} 點）${spreadCost}`;

  if (isLockedOrder) {
    const trackLabelEl = $('ssc-track-label');
    const trackValEl = $('ssc-track-val');
    const trackSubEl = $('ssc-track-sub');
    if (isTracking) {
      if (trackLabelEl) trackLabelEl.textContent = '📊 觸價後即時追蹤';
      if (liveClose != null) {
        const dirSign = isBuy ? 1 : -1;
        const netMove = (liveClose - entry) * dirSign - spread;
        const signedPips = netMove / pip;
        const signedR = netMove / netSlDist;
        const remToTpPips = Math.max(0, ((tp - liveClose) * dirSign) / pip);
        if (trackValEl) {
          trackValEl.textContent = `估算淨浮動 ${signedR >= 0 ? '+' : ''}${signedR.toFixed(2)} R（${signedPips >= 0 ? '+' : ''}${signedPips.toFixed(1)} 點 · 距停利價 ${remToTpPips.toFixed(1)} 點）`;
        }
      } else if (trackValEl) {
        trackValEl.textContent = '載入即時報價計算浮動 R 進度…';
      }
      if (trackSubEl) {
        trackSubEl.textContent = '已錯過首次進場，現價追單或重掛原價會破壞風報比；既有持倉請嚴守下方停利／停損。';
      }
    } else {
      if (trackLabelEl) trackLabelEl.textContent = '🔒 訊號已歸檔鎖定';
      if (trackValEl) trackValEl.textContent = sig.invalidReason || '超過掛單有效期限未觸價';
      const expStr = Number.isFinite(sig.expiresAt) ? `原到期時間 ${formatClockShort(sig.expiresAt, nowSec)} · ` : '';
      if (trackSubEl) {
        trackSubEl.textContent = `${expStr}請勿照舊價補掛，等待掃描器推送下一筆「尚未觸價」的新訊號。`;
      }
    }
  }

  const rrDisp = Number.isFinite(sig.rr) ? `${sig.rr}R` : `${(tpDist / slDist).toFixed(1)}R`;
  $('ssc-rr-tag').textContent = `目標 ${rrDisp}`;
  const netRrEl = $('ssc-net-rr');
  netRrEl.textContent = netRr > 0 ? `含手續費風報比 1:${netRr.toFixed(2)}` : '目標價差不足以覆蓋手續費';
  netRrEl.classList.toggle('ssc-sub-good', netRr > 0);
  netRrEl.classList.toggle('ssc-sub-bad', netRr <= 0);
  document.querySelectorAll('.ssc-rr-chip').forEach((chip) => {
    const val = Number(chip.dataset.sscRr);
    chip.classList.toggle('is-active', Number.isFinite(sig.rr) && Math.abs(sig.rr - val) < 0.05);
    chip.disabled = isLockedOrder;
  });
  $('ssc-tp-val').textContent = tp.toFixed(digits);
  const netTpPoints = `${netTpPips > 0 ? '+' : ''}${netTpPips.toFixed(1)} 點`;
  const tpSubEl = $('ssc-tp-sub');
  tpSubEl.textContent = isLockedOrder
    ? `到達目標價的估算淨損益 ${netTpPoints}`
    : `到達目標價的估算淨損益 ${formatUsdSigned(actualRewardU)}（${actualRewardPct.toFixed(1)}% · ${netTpPoints}）`;
  tpSubEl.classList.toggle('ssc-sub-good', netTpPips > 0);
  tpSubEl.classList.toggle('ssc-sub-bad', netTpPips <= 0);

  $('ssc-sl-val').textContent = sl.toFixed(digits);
  $('ssc-sl-sub').textContent = isLockedOrder
    ? `含手續費停損 −${netSlPips.toFixed(1)} 點（−1R 參考）`
    : `含手續費停損 −${actualRiskU.toFixed(2)} u（−${actualRiskPct.toFixed(1)}% · −${netSlPips.toFixed(1)} 點）`;

  updateSideCardNewsWarning();
}

function updateSideCardNewsWarning() {
  const newsWarnEl = $('ssc-news-warn');
  const cardEl = $('signal-side-card');
  if (!newsWarnEl || !cardEl || cardEl.hidden || !activeSideSignal) return;

  const { pair, signalStatus } = activeSideSignal;
  let pause = null;
  if (document.body.classList.contains('phone-view')) {
    if (!replay.active && signalStatus !== 'historical') pause = window.MacroRadar?.getOrderPause?.(pair);
    const paused = Boolean(pause);
    cardEl.classList.toggle('is-news-paused', paused);
    const entryCopyBtn = $('ssc-entry-copy-btn');
    if (entryCopyBtn) entryCopyBtn.disabled = paused;
    const locked = cardEl.classList.contains('is-locked-signal');
    cardEl.querySelectorAll('.ssc-cap-field input, .ssc-cap-field select, .ssc-rr-chip').forEach((control) => {
      control.disabled = paused || (locked && control.matches('.ssc-rr-chip'));
    });
  }

  const riskInfo = pause ? null : window.MacroRadar?.getPairRisk?.(pair);
  const text = pause || (['danger', 'soon'].includes(riskInfo?.level) ? riskInfo.text : '');
  newsWarnEl.hidden = !text;
  if (newsWarnEl.textContent !== text) newsWarnEl.textContent = text;
}

const TARGET_RR_STORAGE_KEY = 'fx_target_rr_v1';
const targetRrInputs = [...document.querySelectorAll('[name="target-rr"]')];

function getSelectedTargetRr() {
  const checked = targetRrInputs.find((i) => i.checked);
  const val = Number(checked?.value);
  return Number.isFinite(val) && val >= 0.5 ? val : 1.5;
}

function applyTargetRrChange(nextRr, { recompute = true } = {}) {
  const rr = Number(nextRr);
  if (!Number.isFinite(rr) || rr < 0.5) return;
  for (const inp of targetRrInputs) {
    inp.checked = Math.abs(Number(inp.value) - rr) < 0.01;
  }
  try { localStorage.setItem(TARGET_RR_STORAGE_KEY, String(rr)); } catch { /* ignore */ }

  if (activeSideSignal && activeSideSignal.signalStatus === 'pending') {
    const sign = activeSideSignal.dir === 'sell' ? -1 : 1;
    const riskD = Math.abs(activeSideSignal.entry - activeSideSignal.sl);
    if (riskD > 0) {
      activeSideSignal.rr = rr;
      activeSideSignal.tp = activeSideSignal.entry + sign * riskD * rr;
      if (customSmcPlan) {
        const pip = pipSizes[activeSideSignal.pair] ?? 0.0001;
        customSmcPlan.rr = rr;
        customSmcPlan.tpPips = Math.max(1.5, (riskD * rr) / pip);
      }
    }
  }
  if (recompute && bars.length) {
    analysis = computeTechnicalAnalysis(bars);
    applyAnalysisToChart(false);
    updateOrderPlan();
  }
  renderSignalSideCard();
}

function initTargetRrControl() {
  try {
    const saved = Number(localStorage.getItem(TARGET_RR_STORAGE_KEY));
    if ([1, 1.5, 2, 3].includes(saved)) {
      for (const inp of targetRrInputs) {
        inp.checked = Math.abs(Number(inp.value) - saved) < 0.01;
      }
    }
  } catch { /* ignore */ }

  for (const inp of targetRrInputs) {
    inp.addEventListener('change', () => {
      if (inp.checked) applyTargetRrChange(Number(inp.value), { recompute: true });
    });
  }
}

function initSignalSideCard() {
  const PREF_KEY = 'fx_side_card_prefs_v1';
  const equityInput = $('ssc-equity-input');
  const levSelect = $('ssc-lev-select');
  const riskSelect = $('ssc-risk-select');
  const closeBtn = $('ssc-close');
  const reopenBtn = $('ssc-reopen-btn');

  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (equityInput && Number.isFinite(Number(saved.equity)) && Number(saved.equity) >= 10) {
        equityInput.value = String(saved.equity);
      }
      if (levSelect && saved.leverage && [...levSelect.options].some((o) => o.value === String(saved.leverage))) {
        levSelect.value = String(saved.leverage);
      }
      if (riskSelect && saved.riskPct && [...riskSelect.options].some((o) => o.value === String(saved.riskPct))) {
        riskSelect.value = String(saved.riskPct);
      }
    }
  } catch { /* ignore */ }

  function savePrefsAndRender() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({
        equity: Number(equityInput?.value) || 100,
        leverage: Number(levSelect?.value) || 500,
        riskPct: Number(riskSelect?.value) || 5,
      }));
    } catch { /* ignore */ }
    renderSignalSideCard();
  }

  equityInput?.addEventListener('input', savePrefsAndRender);
  levSelect?.addEventListener('change', savePrefsAndRender);
  riskSelect?.addEventListener('change', savePrefsAndRender);

  closeBtn?.addEventListener('click', () => {
    sideCardOpen = false;
    renderSignalSideCard();
  });

  reopenBtn?.addEventListener('click', () => {
    if (activeSideSignal && (!selection || activeSideSignal.pair === selection.pair)) {
      sideCardOpen = true;
      renderSignalSideCard();
      return;
    }
    const candidate = getAvailableSmcCandidate();
    if (candidate) {
      if (!candidate.signalStatus || candidate.signalStatus === 'pending') {
        applySmcPlanToOrderBar(candidate);
      }
      openSideCardFromCandidate(candidate);
    }
  });

  setInterval(() => {
    if (sideCardOpen && activeSideSignal) {
      renderSignalSideCard();
    }
  }, 15_000);

  if (document.body.classList.contains('phone-view')) {
    setInterval(updateSideCardNewsWarning, 1_000);
    document.addEventListener('visibilitychange', updateSideCardNewsWarning);
  }

  document.querySelectorAll('.ssc-rr-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const nextRr = Number(chip.dataset.sscRr);
      if (Number.isFinite(nextRr)) {
        applyTargetRrChange(nextRr, { recompute: true });
      }
    });
  });

  document.querySelectorAll('.ssc-copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetId = btn.dataset.copyTarget;
      const rawText = $(targetId)?.textContent?.trim() || '';
      if (!rawText || rawText === '—') return;
      try {
        await navigator.clipboard.writeText(rawText);
        const orig = btn.textContent;
        btn.textContent = '已複製 ✓';
        setTimeout(() => { btn.textContent = orig; }, 1200);
      } catch { /* ignore clipboard errors */ }
    });
  });
}

initTargetRrControl();
initSignalSideCard();
initPanelVisibilityControls();
syncOscillatorPane();
changeSelection();


