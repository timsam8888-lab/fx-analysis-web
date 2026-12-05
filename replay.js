'use strict';

(() => {
  const LC = window.LightweightCharts;
  const $ = (id) => document.getElementById(id);

  const QUOTE_DIGITS = {
    'CAD/JPY': 3,
    'CHF/JPY': 3,
    'EUR/JPY': 3,
    'GBP/JPY': 3,
    'NZD/JPY': 3,
    'USD/JPY': 3, 'GBP/USD': 5, 'USD/CAD': 5, 'AUD/USD': 5,
    'USD/CHF': 5, 'USD/HKD': 5, 'USD/SGD': 5, 'EUR/GBP': 5, 'AUD/JPY': 3, 'GBP/AUD': 5,
    'USD/MXN': 5, 'NZD/USD': 5, 'USD/SEK': 5,
    'XAU/USD': 2, 'XAG/USD': 3,
  };
  const PIP_SIZES = {
    'CAD/JPY': 0.01,
    'CHF/JPY': 0.01,
    'EUR/JPY': 0.01,
    'GBP/JPY': 0.01,
    'NZD/JPY': 0.01,
    'USD/JPY': 0.01, 'AUD/JPY': 0.01, 'XAU/USD': 0.01, 'XAG/USD': 0.001,
  };
  const METAL_PAIRS = new Set(['XAU/USD', 'XAG/USD']);
  const DEMO_PRICES = {
    'EUR/USD': 1.08,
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
    'USD/JPY': 149.2, 'GBP/USD': 1.268, 'USD/CAD': 1.385,
    'AUD/USD': 0.654, 'USD/CHF': 0.882, 'USD/HKD': 7.78, 'USD/SGD': 1.335,
    'EUR/GBP': 0.855, 'AUD/JPY': 107, 'GBP/AUD': 1.96, 'USD/MXN': 19.6, 'NZD/USD': 0.594, 'USD/SEK': 10.65,
    'XAU/USD': 2665.0, 'XAG/USD': 31.2,
  };
  const INTERVAL_META = {
    '1m': { label: '1m', stepSec: 60, intraday: true },
    '3m': { label: '3m', stepSec: 180, intraday: true, aggregateFrom: '1m' },
    '5m': { label: '5m', stepSec: 300, intraday: true },
    '15m': { label: '15m', stepSec: 900, intraday: true },
    '30m': { label: '30m', stepSec: 1800, intraday: true },
    '1h': { label: '1h', stepSec: 3600, intraday: true },
    '4h': { label: '4h', stepSec: 14400, intraday: true },
    '1d': { label: '1D', stepSec: 86400, intraday: false },
  };
  const OANDA_INTERVALS = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1d': 'D' };
  const ARCHIVE_PAIRS = new Set([
    'USD/JPY', 'GBP/USD', 'USD/CAD', 'AUD/USD', 'USD/CHF', 'AUD/JPY',
    'GBP/AUD', 'EUR/GBP', 'NZD/USD', 'XAU/USD', 'XAG/USD',
    'EUR/USD',
    'AUD/CAD',
    'AUD/CHF',
    'AUD/NZD',
    'CAD/CHF',
    'CAD/JPY',
    'CHF/JPY',
    'EUR/CAD',
    'EUR/JPY',
    'EUR/NZD',
    'GBP/CAD',
    'GBP/CHF',
    'GBP/JPY',
    'GBP/NZD',
    'NZD/CAD',
    'NZD/CHF',
    'NZD/JPY',
  ]);
  const HISTORY_PAGE_SIZE = 500;
  let historyRequest;
  let previousRangeFrom;

  const THEMES = {
    dark: {
      bg: '#131722',
      text: '#b2b5be',
      grid: '#1e222d',
      border: '#2a2e39',
      crosshair: '#787b86',
      up: '#089981',
      down: '#f23645',
    },
    light: {
      bg: '#ffffff',
      text: '#434651',
      grid: '#f0f3fa',
      border: '#e0e3eb',
      crosshair: '#787b86',
      up: '#089981',
      down: '#f23645',
    },
  };

  const state = {
    theme: 'dark',
    pair: 'USD/JPY',
    interval: '5m',
    fullBars: [],
    peerBars: [],
    visibleBars: [],
    replayIdx: 0,
    startIdx: 0,
    playing: false,
    playTimer: null,
    speedMs: 650,
    loading: false,
    loadingEarlier: false,
    historyExhausted: false,
    historyNote: '',
    archive: null,

    // Tools & Drawings
    tool: 'cursor', // cursor | scissors | trendline | hline | rect | long-rr | short-rr
    magnet: false,
    drawings: [],
    draftPoint: null,
    hoverMouse: null,
    scissorsHoverTime: null,

    // Order Ticket
    side: 'buy',
    orderType: 'market',
    rrRatio: 1.5,
    slTpManual: false,

    // Paper Trading Account
    initEquity: 100,
    leverage: 500,
    balance: 100,
    positions: [],
    pendingOrders: [],
    history: [],
    equityPoints: [100],
    nextId: 1,

    // Strategy Signals
    detectedSignals: [],
    seenSignalKeys: new Set(),
  };

  // DOM Elements
  const pairEl = $('rp-pair');
  const tfBtns = [...document.querySelectorAll('.tv-tf-btn')];
  const sourceEl = $('rp-source');
  const rotationPane = document.querySelector('[data-pane="rotation"]');
  const rotationStatus = $('rp-rotation-status');
  const rotationTable = $('rp-rotation-table');
  const rotationRows = $('rp-rotation-rows');
  const rotationStyle = $('rp-rotation-style');
  const rotationAuto = $('rp-rotation-auto');
  const rotationWatch = $('rp-rotation-watch');
  let rotationWorker;
  let rotationRunning;
  let rotationCompletedKey;
  let rotationManualKey;
  try {
    const style = localStorage.getItem('fx_rotation_style_v1');
    if ([...rotationStyle.options].some(option => option.value === style)) rotationStyle.value = style;
  } catch {}
  const archiveOption = sourceEl.querySelector('[value="archive"]');
  let preferredSource = sourceEl.value;
  const indBtn = $('rp-ind-btn');
  const indMenu = $('rp-ind-menu');
  const pickTopBtn = $('rp-pick-top');
  const loadMoreBtn = $('rp-load-more');
  const dateJumpBtn = $('rp-date-jump');
  const dateDialog = $('rp-date-dialog');
  const dateInput = $('rp-date-input');
  const dateError = $('rp-date-error');
  const resetViewBtn = $('rp-reset-view');
  const toggleRightBtn = $('rp-toggle-right');
  const themeBtn = $('rp-theme-btn');
  const rightPanel = $('rp-right-panel');

  const chartStage = $('rp-chart-stage');
  const chartHost = $('rp-chart');
  const overlayCanvas = $('rp-overlay');
  const ctx = overlayCanvas.getContext('2d');
  const toolBanner = $('rp-tool-banner');
  const toastEl = $('rp-toast');

  const hudPair = $('hud-pair');
  const hudTf = $('hud-tf');
  const hudClock = $('hud-clock');
  const hudOhlc = $('hud-ohlc');
  const hudStatus = $('hud-status');

  const pickBarBtn = $('rp-pick-bar');
  const jumpStartBtn = $('rp-jump-start');
  const prevBtn = $('rp-prev');
  const playBtn = $('rp-play');
  const nextBtn = $('rp-next');
  const skip5Btn = $('rp-skip5');
  const speedEl = $('rp-speed');
  const sliderEl = $('rp-slider');
  const progressEl = $('rp-progress');

  const toolBtns = [...document.querySelectorAll('.tv-tool[data-tool]')];
  const magnetBtn = $('rp-magnet-btn');
  const undoDrawBtn = $('rp-undo-draw');
  const clearDrawBtn = $('rp-clear-draw');

  const indEma20 = $('ind-ema20');
  const indEma50 = $('ind-ema50');
  const indEma200 = $('ind-ema200');
  const indSt = $('ind-st');
  const indBb = $('ind-bb');
  const indRsi = $('ind-rsi');
  const detectSignalsEl = $('rp-detect-signals');
  const pauseOnSignalEl = $('rp-pause-on-signal');

  const initEquityEl = $('rp-init-equity');
  const leverageEl = $('rp-leverage');
  const resetAccBtn = $('rp-reset-acc');
  const sideBuyBtn = $('ord-side-buy');
  const sideSellBtn = $('ord-side-sell');
  const askPriceEl = $('ord-ask-price');
  const bidPriceEl = $('ord-bid-price');
  const typeMarketBtn = $('ord-type-market');
  const typeLimitBtn = $('ord-type-limit');
  const ordEntryEl = $('ord-entry');
  const ordEntryNote = $('ord-entry-mode-note');
  const ordRiskPctEl = $('ord-risk-pct');
  const rrChips = [...document.querySelectorAll('.tv-rr-chip')];
  const ordSlEl = $('ord-sl');
  const ordTpEl = $('ord-tp');
  const calcMarginEl = $('calc-margin');
  const calcLotsEl = $('calc-lots');
  const calcRewardEl = $('calc-reward');
  const calcRiskEl = $('calc-risk');
  const ordSubmitBtn = $('ord-submit');
  const quickPosBox = $('rp-quick-pos');
  const qpBeBtn = $('qp-be');
  const qpHalfBtn = $('qp-half');
  const qpCloseBtn = $('qp-close');

  const signalsListEl = $('rp-signals-list');
  const sigCountEl = $('rp-sig-count');

  const drawerEl = $('rp-bottom-drawer');
  const drawerToggleBtn = $('rp-drawer-toggle');
  const tabBtns = [...document.querySelectorAll('.tv-tab')];
  const tabPanes = [...document.querySelectorAll('.tv-tab-pane')];

  // Helpers
  const digitsOf = (pair = state.pair) => specialInstruments[pair]?.digits ?? QUOTE_DIGITS[pair] ?? 5;
  const pipOf = (pair = state.pair) => specialInstruments[pair]?.pip ?? PIP_SIZES[pair] ?? 0.0001;
  const pad2 = (n) => String(n).padStart(2, '0');

  function formatTime(t) {
    if (typeof t === 'number') {
      const d = new Date(t * 1000);
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }
    if (typeof t === 'string') return t;
    if (t && typeof t === 'object' && 'year' in t) {
      return `${t.year}-${pad2(t.month)}-${pad2(t.day)}`;
    }
    return '—';
  }

  function formatShortTime(t) {
    if (typeof t === 'number') {
      const d = new Date(t * 1000);
      return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }
    return formatTime(t);
  }

  function pipValuePerLotUsd(pair, price) {
    if (specialInstruments[pair]) return contractUnits(pair) * pipOf(pair);
    if (pair === 'XAU/USD') return 1;
    if (pair === 'XAG/USD') return 5;
    if (pair.endsWith('/USD')) return 10;
    if (pair.startsWith('USD/')) {
      const pip = pipOf(pair);
      return price > 0 ? (100000 * pip) / price : 10;
    }
    const baseUsd = indicativeCrossBaseUsd[pair];
    return baseUsd && price > 0 ? (100000 * pipOf(pair) * baseUsd) / price : 10;
  }

  function contractUnits(pair) {
    if (specialInstruments[pair]) return specialInstruments[pair].units;
    if (pair === 'XAU/USD') return 100;
    if (pair === 'XAG/USD') return 5000;
    return 100000;
  }

  function calcPnlUsd(pair, dir, entry, exit, lots) {
    const pip = pipOf(pair);
    const spread = proTradeCost(pip, pair);
    const pips = ((exit - entry) * (dir === 'buy' ? 1 : -1) - spread) / pip;
    return pips * pipValuePerLotUsd(pair, exit || entry) * lots;
  }

  function calcMarginUsd(pair, price, lots, leverage) {
    if (!price || !lots || !leverage) return 0;
    const units = contractUnits(pair);
    const notional = pair.startsWith('USD/') ? units * lots : units * lots * (indicativeCrossBaseUsd[pair] ?? price);
    return notional / leverage;
  }

  let toastTimer = null;
  function showToast(msg, ms = 2400) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
  }

  // Initialize Chart (Lightweight Charts v5.3.0)
  const initTheme = THEMES[state.theme];
  const chart = LC.createChart(chartHost, {
    autoSize: true,
    layout: {
      background: { type: LC.ColorType.Solid, color: initTheme.bg },
      textColor: initTheme.text,
      fontSize: 12,
    },
    grid: {
      vertLines: { color: initTheme.grid },
      horzLines: { color: initTheme.grid },
    },
    rightPriceScale: { borderColor: initTheme.border, scaleMargins: { top: 0.08, bottom: 0.14 } },
    timeScale: { borderColor: initTheme.border, timeVisible: true, secondsVisible: false, rightOffset: 10 },
    crosshair: {
      mode: LC.CrosshairMode.Normal,
      vertLine: { color: initTheme.crosshair, style: LC.LineStyle.Dashed },
      horzLine: { color: initTheme.crosshair, style: LC.LineStyle.Dashed },
    },
  });

  const candleSeries = chart.addSeries(LC.CandlestickSeries, {
    upColor: initTheme.up,
    downColor: initTheme.down,
    borderUpColor: initTheme.up,
    borderDownColor: initTheme.down,
    wickUpColor: initTheme.up,
    wickDownColor: initTheme.down,
  });

  const candleMarkers = LC.createSeriesMarkers(candleSeries, []);

  const ema20Series = chart.addSeries(LC.LineSeries, {
    color: '#2962ff', lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  });
  const ema50Series = chart.addSeries(LC.LineSeries, {
    color: '#06b6d4', lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  });
  const ema200Series = chart.addSeries(LC.LineSeries, {
    color: '#f59e0b', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  });
  const stSeries = chart.addSeries(LC.LineSeries, {
    color: '#089981', lineWidth: 1.8, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  });
  const bbUpperSeries = chart.addSeries(LC.LineSeries, {
    color: '#787b86aa', lineWidth: 1.2, lineStyle: LC.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  });
  const bbLowerSeries = chart.addSeries(LC.LineSeries, {
    color: '#787b86aa', lineWidth: 1.2, lineStyle: LC.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  });

  let rsiSeries = null;
  let activePriceLines = [];

  function syncRsiPane() {
    const show = indRsi.checked;
    if (show && !rsiSeries) {
      rsiSeries = chart.addSeries(LC.LineSeries, {
        title: 'RSI 14',
        color: '#fb923c',
        lineWidth: 1.7,
        priceLineVisible: false,
        lastValueVisible: true,
        crosshairMarkerVisible: false,
        priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
      }, 1);
      rsiSeries.createPriceLine({ price: 70, color: '#f2364566', lineWidth: 1, lineStyle: LC.LineStyle.Dashed, axisLabelVisible: false });
      rsiSeries.createPriceLine({ price: 30, color: '#08998166', lineWidth: 1, lineStyle: LC.LineStyle.Dashed, axisLabelVisible: false });
      chart.panes()[0]?.setStretchFactor(0.78);
      chart.panes()[1]?.setStretchFactor(0.22);
    } else if (!show && rsiSeries) {
      chart.removeSeries(rsiSeries);
      if (chart.panes().length > 1) chart.removePane(1);
      chart.panes()[0]?.setStretchFactor(1);
      rsiSeries = null;
    }
  }

  function applyTheme(nextTheme) {
    state.theme = nextTheme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    themeBtn.textContent = state.theme === 'dark' ? '☀️ 淺色' : '🌙 深色';
    try { localStorage.setItem('fx_replay_theme_v1', state.theme); } catch {}
    const t = THEMES[state.theme];
    chart.applyOptions({
      layout: { background: { type: LC.ColorType.Solid, color: t.bg }, textColor: t.text },
      grid: { vertLines: { color: t.grid }, horzLines: { color: t.grid } },
      rightPriceScale: { borderColor: t.border },
      timeScale: { borderColor: t.border },
    });
    redrawOverlay();
  }

  // Indicators Math
  function calcEma(bars, period) {
    if (!bars.length) return [];
    const k = 2 / (period + 1);
    let ema = bars[0].close;
    return bars.map((b, i) => {
      ema = i === 0 ? b.close : b.close * k + ema * (1 - k);
      return { time: b.time, value: ema };
    });
  }

  function calcBb(bars, period = 20, mult = 2) {
    const upper = [];
    const lower = [];
    for (let i = period - 1; i < bars.length; i++) {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
      const mean = sum / period;
      let v = 0;
      for (let j = i - period + 1; j <= i; j++) v += (bars[j].close - mean) ** 2;
      const sd = Math.sqrt(v / period);
      upper.push({ time: bars[i].time, value: mean + mult * sd });
      lower.push({ time: bars[i].time, value: mean - mult * sd });
    }
    return { upper, lower };
  }

  function calcRsi(bars, period = 14) {
    if (bars.length <= period) return [];
    const out = [];
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = bars[i].close - bars[i - 1].close;
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgG = gains / period;
    let avgL = losses / period;
    const val0 = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    out.push({ time: bars[period].time, value: val0 });
    for (let i = period + 1; i < bars.length; i++) {
      const diff = bars[i].close - bars[i - 1].close;
      avgG = (avgG * (period - 1) + (diff > 0 ? diff : 0)) / period;
      avgL = (avgL * (period - 1) + (diff < 0 ? -diff : 0)) / period;
      const rsi = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
      out.push({ time: bars[i].time, value: rsi });
    }
    return out;
  }

  function calcAtr(bars, period = 14) {
    if (bars.length < 2) return 0;
    const len = Math.min(period, bars.length - 1);
    let sum = 0;
    for (let i = bars.length - len; i < bars.length; i++) {
      const b = bars[i];
      const prev = bars[i - 1];
      sum += Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close));
    }
    return sum / len;
  }

  function calcSuperTrendPoints(bars, period = 11, mult = 2.0) {
    if (typeof computeSuperTrendBand === 'function' && bars.length > period + 2) {
      const st = computeSuperTrendBand(bars, period, mult);
      const pts = [];
      for (let i = 0; i < bars.length; i++) {
        if (Number.isFinite(st.line[i])) {
          pts.push({ time: bars[i].time, value: st.line[i], color: st.dir[i] === 1 ? '#089981' : '#f23645' });
        }
      }
      return pts;
    }
    return [];
  }

  // Data Fetching (biquote + demo fallback)
  function isFxWeekendClosed(timeSec, interval) {
    if (cryptoInstruments[state.pair] || !INTERVAL_META[interval]?.intraday || typeof timeSec !== 'number') return false;
    const d = new Date(timeSec * 1000);
    const day = d.getUTCDay();
    const hour = d.getUTCHours();
    if (day === 6) return true;
    if (day === 5 && hour >= 22) return true;
    if (day === 0 && hour < 21) return true;
    return false;
  }

  function aggregateBars(raw, stepSec) {
    const map = new Map();
    for (const b of raw) {
      const bucket = Math.floor(b.time / stepSec) * stepSec;
      const ex = map.get(bucket);
      if (!ex) {
        map.set(bucket, { time: bucket, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 });
      } else {
        ex.high = Math.max(ex.high, b.high);
        ex.low = Math.min(ex.low, b.low);
        ex.close = b.close;
        ex.volume += b.volume || 0;
      }
    }
    return [...map.values()].sort((a, b) => a.time - b.time);
  }

  async function fetchBiquoteBars(pair, interval, before, signal) {
    const symbol = energyInstruments[pair]?.biquote ?? pair.replace('/', '');
    const meta = INTERVAL_META[interval];
    const providerInterval = meta.aggregateFrom ?? interval;
    const url = new URL(`https://biquote.io/api/${symbol}/ohlc`);
    const limit = String(meta.aggregateFrom ? 3 * HISTORY_PAGE_SIZE : HISTORY_PAGE_SIZE);
    const params = { interval: providerInterval, limit };
    if (before != null) params.to = new Date((barSeconds(before) - 1) * 1000).toISOString();
    url.search = new URLSearchParams(params);
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    if (payload.symbol !== symbol || payload.interval !== providerInterval || !Array.isArray(payload.bars)) {
      throw new Error('回傳的商品或週期不符');
    }
    const intraday = INTERVAL_META[providerInterval].intraday;
    const byTime = new Map();
    for (const row of payload.bars) {
      if (row.isOpen === true) continue;
      const ts = Date.parse(row.openTime);
      const { open, high, low, close } = row;
      if (!Number.isFinite(ts) || ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0) || high < low) continue;
      const time = intraday ? Math.floor(ts / 1000) : new Date(ts).toISOString().slice(0, 10);
      if (intraday && isFxWeekendClosed(time, providerInterval)) continue;
      if (!byTime.has(time)) byTime.set(time, { time, open, high, low, close, volume: Number(row.volume) || 0 });
    }
    const sorted = [...byTime.values()].sort((a, b) => (typeof a.time === 'number' ? a.time - b.time : String(a.time).localeCompare(String(b.time))));
    return meta.aggregateFrom ? aggregateBars(sorted, meta.stepSec) : sorted;
  }

  function barSeconds(time) {
    return typeof time === 'number' ? time : Date.parse(`${time}T00:00:00Z`) / 1000;
  }

  async function fetchOandaBars(pair, interval, before, signal) {
    const token = localStorage.getItem('fx_oanda_token')?.trim();
    if (!token) throw new Error('請先在首頁的 OANDA 設定儲存 Access Token');
    const host = localStorage.getItem('fx_oanda_env') === 'live' ? 'api-fxtrade.oanda.com' : 'api-fxpractice.oanda.com';
    const meta = INTERVAL_META[interval];
    const granularity = OANDA_INTERVALS[meta.aggregateFrom ?? interval];
    const instrument = specialInstruments[pair]?.oanda ?? pair.replace('/', '_');
    const url = new URL(`https://${host}/v3/instruments/${instrument}/candles`);
    const params = { granularity, count: String(meta.aggregateFrom ? 3 * HISTORY_PAGE_SIZE : HISTORY_PAGE_SIZE), price: 'M' };
    if (before != null) params.to = new Date((barSeconds(before) - 1) * 1000).toISOString();
    url.search = new URLSearchParams(params);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if ([401, 403].includes(res.status)) throw new Error('請確認首頁的 OANDA Token 與模擬／正式帳號設定');
    if (!res.ok) throw new Error(`OANDA HTTP ${res.status}`);
    const payload = await res.json();
    if (payload.instrument !== instrument || payload.granularity !== granularity || !Array.isArray(payload.candles)) {
      throw new Error('OANDA 回傳的商品或週期不符');
    }
    const bars = [];
    for (const row of payload.candles) {
      if (!row.complete || !row.mid) continue;
      const ts = Date.parse(row.time);
      const [open, high, low, close] = [row.mid.o, row.mid.h, row.mid.l, row.mid.c].map(Number);
      if (!Number.isFinite(ts) || ![open, high, low, close].every((price) => Number.isFinite(price) && price > 0) || high < low) continue;
      bars.push({
        time: meta.intraday ? Math.floor(ts / 1000) : new Date(ts + 3 * 3600000).toISOString().slice(0, 10),
        open, high, low, close,
        volume: Number(row.volume) || 0,
      });
    }
    return meta.aggregateFrom ? aggregateBars(bars, meta.stepSec) : bars;
  }

  async function loadArchiveBars(pair, interval, signal) {
    if (!ARCHIVE_PAIRS.has(pair)) throw new Error('此商品請用近期行情，或用 OANDA 取較長的歷史');
    const { readReplayArchive } = await import('./replay-archive.mjs?v=20261203');
    const meta = INTERVAL_META[interval];
    const bars = await readReplayArchive(pair, meta.aggregateFrom ?? interval, signal);
    return meta.aggregateFrom ? aggregateBars(bars, meta.stepSec) : bars;
  }

  function generateDemoBars(pair, interval, count = 420, endSec = null) {
    const meta = INTERVAL_META[interval];
    const step = meta.stepSec;
    const base = specialInstruments[pair]?.demo ?? DEMO_PRICES[pair] ?? 1.1;
    const vol = cryptoInstruments[pair] ? base * 0.0006 : pair === 'XAU/USD' ? 2.4 : (pair === 'XAG/USD' ? 0.08 : (pair === 'USD/JPY' ? 0.12 : 0.0007));
    let seed = pair.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7) + step;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const nowSec = endSec ?? Math.floor(Date.now() / 1000);
    const startSec = Math.floor(nowSec / step) * step - count * step;
    const bars = [];
    let price = base;
    for (let i = 0; i < count; i++) {
      const tSec = startSec + i * step;
      const trend = Math.sin(i / 28) * vol * 0.45 + Math.cos(i / 11) * vol * 0.25;
      const move = (rand() - 0.495) * vol * 2.2 + trend;
      const open = price;
      const close = Math.max(base * 0.5, open + move);
      const wickHi = Math.abs(rand() * vol * 1.1);
      const wickLo = Math.abs(rand() * vol * 1.1);
      const high = Math.max(open, close) + wickHi;
      const low = Math.min(open, close) - wickLo;
      price = close;
      const time = meta.intraday ? tSec : new Date(tSec * 1000).toISOString().slice(0, 10);
      bars.push({ time, open, high, low, close, volume: Math.round(100 + rand() * 500) });
    }
    return bars;
  }

  function syncHistoryControls() {
    loadMoreBtn.disabled = state.loading || state.loadingEarlier || !state.fullBars.length || state.historyExhausted;
    dateJumpBtn.disabled = state.loading || state.loadingEarlier || !state.fullBars.length;
    loadMoreBtn.textContent = state.loadingEarlier ? '載入中…' : (state.historyExhausted ? '已達來源上限' : '＋更早 K 棒');
    prevBtn.disabled = state.loading || !state.fullBars.length || (state.replayIdx <= 1 && (state.loadingEarlier || state.historyExhausted));
  }

  function fetchHistoryPage(source, pair, interval, before, signal, archive) {
    if (cryptoInstruments[pair] && (source === 'archive' || source === 'live')) {
      return import('./crypto-candles.mjs?v=20261204btc').then(({ fetchCryptoCandles }) =>
        fetchCryptoCandles(pair, interval, { before, limit: before == null ? 1000 : HISTORY_PAGE_SIZE, signal }));
    }
    if (source === 'archive') {
      const bars = archive.get(pair) ?? [];
      const end = before == null ? bars.length : bars.findLastIndex((bar) => bar.time < before) + 1;
      return bars.slice(Math.max(0, end - HISTORY_PAGE_SIZE), end);
    }
    if (source === 'demo') {
      return generateDemoBars(pair, interval, HISTORY_PAGE_SIZE, before == null ? null : barSeconds(before));
    }
    return source === 'oanda'
      ? fetchOandaBars(pair, interval, before, signal)
      : fetchBiquoteBars(pair, interval, before, signal);
  }

  function updateHistoryStatus(note) {
    const earliest = state.fullBars[0];
    hudStatus.textContent = earliest
      ? `${note} · 已載入 ${formatTime(earliest.time)} ～ ${formatTime(state.fullBars.at(-1).time)} · 共 ${state.fullBars.length} 根`
      : note;
  }

  async function loadHistoryData() {
    historyRequest?.abort();
    const request = new AbortController();
    historyRequest = request;
    archiveOption.disabled = !ARCHIVE_PAIRS.has(state.pair) && !cryptoInstruments[state.pair];
    state.source = preferredSource === 'archive' && archiveOption.disabled ? 'live' : preferredSource;
    sourceEl.value = state.source;
    const { pair, interval, source } = state;
    const peerPair = cryptoInstruments[pair]?.peer ?? (pair === 'XAU/USD' ? 'XAG/USD' : (pair === 'XAG/USD' ? 'XAU/USD' : null));
    const archive = new Map();
    const sourceName = sourceEl.selectedOptions[0].textContent;
    stopPlay();
    state.loading = true;
    refreshReplayRotation();
    state.loadingEarlier = false;
    state.historyExhausted = false;
    state.archive = null;
    state.historyNote = sourceName;
    syncHistoryControls();
    hudStatus.textContent = `正在載入 ${pair}（${INTERVAL_META[interval].label}）歷史 K 線…`;
    let loaded = [];
    let peer = [];
    let notice = cryptoInstruments[pair] && (source === 'archive' || source === 'live') ? 'Bitstamp 歷史資料' : sourceName;
    async function initialPage(symbol) {
      if (source === 'archive' && !cryptoInstruments[symbol]) archive.set(symbol, await loadArchiveBars(symbol, interval, request.signal));
      if (request.signal.aborted) return [];
      return fetchHistoryPage(source, symbol, interval, null, request.signal, archive);
    }
    try {
      [loaded, peer] = await Promise.all([
        initialPage(pair),
        peerPair ? initialPage(peerPair).catch(() => []) : [],
      ]);
      if (!loaded.length) notice = '此來源目前沒有可用的 K 線，請切換資料來源';
    } catch (error) {
      notice = `載入失敗 · ${error.message || '請稍後再試'}`;
    }
    if (request.signal.aborted) return;

    state.fullBars = loaded;
    state.peerBars = peer;
    state.archive = archive;
    state.drawings = [];
    state.draftPoint = null;
    state.seenSignalKeys.clear();
    state.detectedSignals = [];

    const digits = digitsOf();
    const minMove = Number((10 ** -digits).toFixed(digits));
    candleSeries.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove } });

    const defaultStart = loaded.length ? Math.max(1, Math.floor(loaded.length * 0.45)) : 0;
    state.startIdx = defaultStart;
    state.replayIdx = defaultStart;
    sliderEl.max = String(Math.max(1, loaded.length));
    sliderEl.disabled = !loaded.length;
    state.loading = false;
    resetAccount(false);
    renderReplayFrame({ fit: true });
    state.historyNote = notice;
    updateHistoryStatus(notice);
    if (reviewDialog.open) setReviewDateDefaults();
    autoFillSlTpFromAtr();
    updateOrderCalc();
  }

  async function loadEarlierBars() {
    if (state.loading || state.loadingEarlier || state.historyExhausted || !state.fullBars.length) return 0;
    const request = historyRequest;
    const { pair, interval, source, archive } = state;
    const oldestTime = state.fullBars[0].time;
    const peerPair = cryptoInstruments[pair]?.peer ?? (pair === 'XAU/USD' ? 'XAG/USD' : (pair === 'XAG/USD' ? 'XAU/USD' : null));
    const peerBefore = state.peerBars[0]?.time ?? oldestTime;
    state.loadingEarlier = true;
    syncHistoryControls();
    try {
      const [older, peerOlder] = await Promise.all([
        fetchHistoryPage(source, pair, interval, oldestTime, request.signal, archive),
        peerPair ? Promise.resolve().then(() => fetchHistoryPage(source, peerPair, interval, peerBefore, request.signal, archive)).catch(() => []) : [],
      ]);
      if (request.signal.aborted) return 0;
      const strictlyOlder = older.filter((bar) => bar.time < oldestTime);
      const addCount = strictlyOlder.length;
      if (!addCount) {
        state.historyExhausted = true;
        const alternateSource = ARCHIVE_PAIRS.has(pair) ? '「歷史資料庫」或「OANDA」' : '「OANDA」';
        const notice = source === 'live' ? `已達近期行情上限，可切換${alternateSource}` : '已達此來源最早資料';
        updateHistoryStatus(notice);
        showToast(notice);
        return 0;
      }

      const range = chart.timeScale().getVisibleLogicalRange();
      state.fullBars = [...strictlyOlder, ...state.fullBars];
      state.peerBars = [...peerOlder.filter((bar) => bar.time < peerBefore), ...state.peerBars];
      state.startIdx += addCount;
      state.replayIdx += addCount;
      sliderEl.max = String(state.fullBars.length);
      renderReplayFrame();
      if (range) chart.timeScale().setVisibleLogicalRange({ from: range.from + addCount, to: range.to + addCount });
      updateHistoryStatus(state.historyNote);
      showToast(`已往前補載 ${addCount} 根 K 棒`);
      return addCount;
    } catch {
      if (!request.signal.aborted) showToast('暫時無法載入更早 K 棒，請再試一次');
      return 0;
    } finally {
      if (!request.signal.aborted) {
        state.loadingEarlier = false;
        syncHistoryControls();
      }
    }
  }

  function findBarOnOrAfter(bars, time) {
    let low = 0;
    let high = bars.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (bars[mid].time < time) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  function dateJumpBars() {
    return state.archive?.get(state.pair) ?? state.fullBars;
  }

  function openDateJump() {
    const bars = dateJumpBars();
    if (!bars.length || state.loading || state.loadingEarlier) return;
    stopPlay();
    dateInput.min = formatTime(bars[0].time).slice(0, 10);
    dateInput.max = formatTime(bars.at(-1).time).slice(0, 10);
    dateInput.value = formatTime(state.fullBars[state.replayIdx - 1]?.time).slice(0, 10);
    $('rp-date-range').textContent = `可選日期 ${dateInput.min} ～ ${dateInput.max}`;
    dateError.hidden = true;
    dateDialog.showModal();
  }

  function jumpToDate(event) {
    event.preventDefault();
    if (state.loading || state.loadingEarlier || !dateInput.reportValidity()) return;
    const date = dateInput.value;
    const time = INTERVAL_META[state.interval].intraday ? Date.parse(`${date}T00:00:00`) / 1000 : date;
    const bars = dateJumpBars();
    const target = findBarOnOrAfter(bars, time);
    if (target === bars.length) {
      dateError.textContent = '所選日期之後沒有可用的 K 棒。';
      dateError.hidden = false;
      return;
    }

    const bar = bars[target];
    if (bars !== state.fullBars) {
      const first = Math.max(0, target - HISTORY_PAGE_SIZE);
      state.fullBars = bars.slice(first);
      state.historyExhausted = first === 0;
      const peer = [...state.archive.entries()].find(([pair]) => pair !== state.pair)?.[1] ?? [];
      const peerFirst = Math.max(0, findBarOnOrAfter(peer, state.fullBars[0].time) - 1);
      state.peerBars = peer.slice(peerFirst);
      sliderEl.max = String(state.fullBars.length);
    }
    const index = findBarOnOrAfter(state.fullBars, bar.time) + 1;
    state.startIdx = index;
    state.replayIdx = index;
    state.seenSignalKeys.clear();
    state.detectedSignals = [];
    state.slTpManual = false;
    ordEntryEl.value = '';
    setTool('cursor');
    resetAccount(false);
    renderReplayFrame({ fit: true });
    autoFillSlTpFromAtr();
    updateOrderCalc();
    updateHistoryStatus(state.historyNote);
    dateDialog.close();
    showToast(`已從 ${formatTime(bar.time)} 開始覆盤`);
  }

  // Rendering Chart & Indicators
  function currentBar() {
    return state.visibleBars.at(-1) ?? null;
  }

  function updateHud(bar) {
    hudPair.textContent = state.pair;
    hudTf.textContent = INTERVAL_META[state.interval].label;
    if (!bar) {
      hudClock.textContent = '—';
      hudOhlc.textContent = '—';
      return;
    }
    const d = digitsOf();
    const isUp = bar.close >= bar.open;
    const chg = bar.open > 0 ? ((bar.close - bar.open) / bar.open) * 100 : 0;
    hudClock.textContent = formatTime(bar.time);
    hudOhlc.innerHTML = `O <span class="${isUp ? 'up' : 'dn'}">${bar.open.toFixed(d)}</span>  H <span class="${isUp ? 'up' : 'dn'}">${bar.high.toFixed(d)}</span>  L <span class="${isUp ? 'up' : 'dn'}">${bar.low.toFixed(d)}</span>  C <span class="${isUp ? 'up' : 'dn'}">${bar.close.toFixed(d)}</span> <span class="${isUp ? 'up' : 'dn'}">(${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)</span>`;
  }

  function updateIndicators(bars) {
    ema20Series.setData(indEma20.checked ? calcEma(bars, 20) : []);
    ema50Series.setData(indEma50.checked ? calcEma(bars, 50) : []);
    ema200Series.setData(indEma200.checked ? calcEma(bars, 200) : []);
    stSeries.setData(indSt.checked ? calcSuperTrendPoints(bars, 11, 2.0) : []);
    if (indBb.checked) {
      const bb = calcBb(bars, 20, 2);
      bbUpperSeries.setData(bb.upper);
      bbLowerSeries.setData(bb.lower);
    } else {
      bbUpperSeries.setData([]);
      bbLowerSeries.setData([]);
    }
    syncRsiPane();
    if (rsiSeries) {
      rsiSeries.setData(calcRsi(bars, 14));
    }
  }

  function syncPositionAndOrderLines() {
    for (const line of activePriceLines) {
      try { candleSeries.removePriceLine(line); } catch {}
    }
    activePriceLines = [];

    for (const p of state.positions) {
      activePriceLines.push(candleSeries.createPriceLine({
        price: p.entry,
        color: p.dir === 'buy' ? '#089981' : '#f23645',
        lineWidth: 2,
        lineStyle: LC.LineStyle.Solid,
        axisLabelVisible: true,
        title: `${p.dir === 'buy' ? 'BUY' : 'SELL'} ${p.lots}手`,
      }));
      if (Number.isFinite(p.sl)) {
        activePriceLines.push(candleSeries.createPriceLine({
          price: p.sl,
          color: '#f23645',
          lineWidth: 1.5,
          lineStyle: LC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'SL 停損',
        }));
      }
      if (Number.isFinite(p.tp)) {
        activePriceLines.push(candleSeries.createPriceLine({
          price: p.tp,
          color: '#089981',
          lineWidth: 1.5,
          lineStyle: LC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'TP 停利',
        }));
      }
    }

    for (const o of state.pendingOrders) {
      activePriceLines.push(candleSeries.createPriceLine({
        price: o.entry,
        color: '#2962ff',
        lineWidth: 1.5,
        lineStyle: LC.LineStyle.Dotted,
        axisLabelVisible: true,
        title: `${o.dir === 'buy' ? 'Buy Limit' : 'Sell Limit'} ${o.lots}手`,
      }));
    }
  }

  function syncTradeMarkers() {
    const markers = [];
    for (const t of state.history) {
      markers.push({
        time: t.entryTime,
        position: t.dir === 'buy' ? 'belowBar' : 'aboveBar',
        color: t.dir === 'buy' ? '#089981' : '#f23645',
        shape: t.dir === 'buy' ? 'arrowUp' : 'arrowDown',
        text: `${t.dir === 'buy' ? '多' : '空'} #${t.id}`,
      });
      markers.push({
        time: t.exitTime,
        position: t.pnlUsd >= 0 ? 'aboveBar' : 'belowBar',
        color: t.pnlUsd >= 0 ? '#089981' : '#f23645',
        shape: 'circle',
        text: `${t.reasonShort} ${t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd.toFixed(1)}u`,
      });
    }
    for (const p of state.positions) {
      markers.push({
        time: p.entryTime,
        position: p.dir === 'buy' ? 'belowBar' : 'aboveBar',
        color: p.dir === 'buy' ? '#089981' : '#f23645',
        shape: p.dir === 'buy' ? 'arrowUp' : 'arrowDown',
        text: `持倉 #${p.id}`,
      });
    }
    const visTimes = new Set(state.visibleBars.map((b) => String(b.time)));
    const valid = markers
      .filter((m) => m.time != null && visTimes.has(String(m.time)))
      .sort((a, b) => (typeof a.time === 'number' && typeof b.time === 'number' ? a.time - b.time : String(a.time).localeCompare(String(b.time))));
    candleMarkers.setMarkers(valid);
  }

  function renderReplayFrame({ fit = false } = {}) {
    const showingFullForScissors = state.tool === 'scissors';
    const bars = showingFullForScissors
      ? state.fullBars
      : state.fullBars.slice(0, state.replayIdx);
    state.visibleBars = bars;
    candleSeries.setData(bars);
    updateIndicators(bars);
    syncPositionAndOrderLines();
    syncTradeMarkers();

    const cur = currentBar();
    updateHud(cur);
    if (cur) {
      const d = digitsOf();
      askPriceEl.textContent = cur.close.toFixed(d);
      bidPriceEl.textContent = cur.close.toFixed(d);
      if (state.orderType === 'market') {
        ordEntryEl.value = cur.close.toFixed(d);
        if (!state.slTpManual) autoFillSlTpFromAtr();
      }
    } else {
      askPriceEl.textContent = '—';
      bidPriceEl.textContent = '—';
    }

    sliderEl.value = String(state.replayIdx);
    progressEl.textContent = `${state.replayIdx} / ${state.fullBars.length}`;
    syncHistoryControls();
    playBtn.disabled = !bars.length;
    nextBtn.disabled = state.replayIdx >= state.fullBars.length;
    skip5Btn.disabled = state.replayIdx >= state.fullBars.length;

    if (fit && bars.length) {
      const from = Math.max(0, bars.length - 95);
      chart.timeScale().setVisibleLogicalRange({ from, to: bars.length + 10 });
    }
    updateAccountUi();
    updateOrderCalc();
    redrawOverlay();
    detectSignalsAtCurrentBar();
    refreshReplayRotation();
  }

  // Strategy Detection on Current Replay Bar
  function detectSignalsAtCurrentBar() {
    const cur = state.fullBars[state.replayIdx - 1];
    if (state.loading || !detectSignalsEl.checked || typeof cur?.time !== 'number') {
      state.detectedSignals = [];
      renderSignalsPanel();
      return;
    }
    const replayBars = state.fullBars.slice(Math.max(0, state.replayIdx - 500), state.replayIdx);
    const step = INTERVAL_META[state.interval].stepSec;
    const asOf = cur.time + step;
    const isClosed = (t) => isFxWeekendClosed(t, state.interval);
    const isMetal = METAL_PAIRS.has(state.pair);
    const peerCut = state.peerBars.filter((b) => typeof b.time === 'number' && b.time <= cur.time);
    const opts = {
      pair: state.pair,
      isMetal,
      peerData: peerCut,
      pipSize: pipOf(),
      spread: proTradeCost(pipOf(), state.pair),
      includeArchive: false,
      rr: state.rrRatio,
    };

    let scanners = isMetal
      ? [
          ['方案二 ORB 多', scanFreshAsianOrbBull],
          ['方案二 ORB 空', scanFreshAsianOrbBear],
          ['方案四 SMT 多', scanFreshSmtBull],
          ['方案四 SMT 空', scanFreshSmtBear],
          ['方案五 影線多', scanFreshZoneRejectBull],
          ['方案五 影線空', scanFreshZoneRejectBear],
        ]
      : [
          ['方案一 SMC 多', scanFreshSmcBull],
          ['方案一 SMC 空', scanFreshSmcBear],
          ['方案三 ST3 多', scanFreshTripleStBull],
          ['方案三 ST3 空', scanFreshTripleStBear],
          ['方案六 唐奇安多', scanFreshDonchianBull],
          ['方案六 唐奇安空', scanFreshDonchianBear],
        ];

    if (cryptoInstruments[state.pair]) {
      scanners = strategyGroups.all.flatMap(id => stratKindsById[id].map(kind =>
        [rotationStrategyLabels[id], replayStrategyScanners[kind]]));
    }
    const found = [];
    let hasBrandNew = false;
    for (const [label, fn] of scanners) {
      if (typeof fn !== 'function') continue;
      try {
        const res = fn(replayBars, step, asOf, isClosed, opts);
        if (res?.match && (res.match.signalStatus === 'pending' || (res.match.signalStatus === 'fresh-entry' && res.match.smcPlan?.orderType === 'market')) && res.match.smcPlan) {
          const m = res.match;
          const key = `${label}:${m.setupFormedAt ?? m.formedAt}`;
          const isNew = !state.seenSignalKeys.has(key);
          if (isNew) {
            state.seenSignalKeys.add(key);
            hasBrandNew = true;
          }
          found.push({ label, match: m, isNew });
        }
      } catch { /* ignore */ }
    }
    state.detectedSignals = found;
    renderSignalsPanel();
    if (hasBrandNew && pauseOnSignalEl.checked && state.playing) {
      stopPlay();
      showToast(`🎯 偵測到新策略訊號：${found[0].label}，已自動暫停`, 3200);
    }
  }

  function renderSignalsPanel() {
    sigCountEl.textContent = `${state.detectedSignals.length} 筆`;
    if (!state.detectedSignals.length) {
      signalsListEl.innerHTML = '<div class="tv-empty-sm">目前此根 K 線無可操作的策略訊號。繼續播放或按 → 步進。</div>';
      return;
    }
    const d = digitsOf();
    signalsListEl.replaceChildren();
    for (const item of state.detectedSignals) {
      const p = item.match.smcPlan;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tv-sig-item';
      const title = document.createElement('strong');
      title.textContent = `${p.dir === 'buy' ? '🟢' : '🔴'} ${item.label}（${p.rr ?? 3}R）`;
      const detail = document.createElement('span');
      detail.textContent = `${p.orderType === 'market' ? '市價' : '掛單'} ${p.entry.toFixed(d)} · SL ${p.sl.toFixed(d)} · TP ${p.tp.toFixed(d)}`;
      btn.append(title, detail);
      btn.addEventListener('click', () => {
        applySetupToOrderTicket(p.dir, p.orderType || 'limit', p.entry, p.sl, p.tp);
        showToast(`已帶入 ${item.label} 下單參數`);
      });
      signalsListEl.append(btn);
    }
  }

  const replayStrategyScanners = {
    'smc-bull': scanFreshSmcBull, 'smc-bear': scanFreshSmcBear,
    'orb-bull': scanFreshAsianOrbBull, 'orb-bear': scanFreshAsianOrbBear,
    'st3-bull': scanFreshTripleStBull, 'st3-bear': scanFreshTripleStBear,
    'smt-bull': scanFreshSmtBull, 'smt-bear': scanFreshSmtBear,
    'zwr-bull': scanFreshZoneRejectBull, 'zwr-bear': scanFreshZoneRejectBear,
    'don-bull': scanFreshDonchianBull, 'don-bear': scanFreshDonchianBear,
    'mpb-bull': scanFreshMarketPullbackBull, 'mpb-bear': scanFreshMarketPullbackBear,
    'mtp-bull': scanFreshMarketTrendPullBull, 'mtp-bear': scanFreshMarketTrendPullBear,
    'mec-bull': scanFreshMarketEmaCrossBull, 'mec-bear': scanFreshMarketEmaCrossBear,
    'mr2-bull': scanFreshMarketRsi2Bull, 'mr2-bear': scanFreshMarketRsi2Bear,
    'mrr-bull': scanFreshMarketReverseRsiBull, 'mrr-bear': scanFreshMarketReverseRsiBear,
    'mbb-bull': scanFreshMarketBbReversionBull, 'mbb-bear': scanFreshMarketBbReversionBear,
  };

  function rotationInput() {
    const time = state.fullBars[state.replayIdx - 1]?.time;
    if (state.loading || (state.source !== 'archive' && !(cryptoInstruments[state.pair] && state.source === 'live')) || time == null) return null;
    const cutoff = barSeconds(time) + INTERVAL_META[state.interval].stepSec;
    const style = rotationStyle.value;
    const includeWatch = rotationWatch.checked;
    return {
      pair: state.pair, cutoff, style, includeWatch, interval: state.interval,
      key: [state.pair, cutoff, state.interval, style, includeWatch].join(':'),
    };
  }

  function refreshReplayRotation(force = false) {
    if (rotationPane.hidden || drawerEl.classList.contains('is-collapsed')) return;
    const input = rotationInput();
    if (!input) {
      rotationCompletedKey = null;
      rotationTable.hidden = true;
      rotationStatus.textContent = state.loading ? '正在載入覆盤 K 棒…'
        : state.source !== 'archive' ? '請切到「歷史資料庫」使用策略調整與自動掃描。' : '目前沒有可用的覆盤 K 棒。';
      return;
    }
    if (force) rotationManualKey = input.key;
    if (rotationCompletedKey === input.key && !force) return;

    rotationCompletedKey = null;
    rotationTable.hidden = true;
    const asOf = formatTime(input.cutoff);
    if (!rotationAuto.checked && rotationManualKey !== input.key) {
      rotationStatus.textContent = `${asOf} · 自動掃描已暫停，可按「掃描當根」。`;
      return;
    }
    rotationStatus.textContent = `${asOf} · 正在計算 ${input.pair} 的策略…`;
    if (rotationRunning) return;

    try {
      if (!rotationWorker) {
        rotationWorker = new Worker('./replay-rotation-worker.js?v=20261205review');
        rotationWorker.onmessage = ({ data }) => finishReplayRotation(data);
        rotationWorker.onerror = () => {
          rotationWorker.terminate();
          rotationWorker = null;
          finishReplayRotation({ id: rotationRunning, error: '計算中斷' });
        };
      }
      rotationRunning = input.key;
      rotationWorker.postMessage({
        ...input,
        id: input.key,
      });
    } catch {
      rotationRunning = null;
      rotationStatus.textContent = '暫時無法計算，請按「掃描當根」重試。';
    }
  }

  function finishReplayRotation({ id, result, error }) {
    rotationRunning = null;
    const input = rotationInput();
    if (rotationPane.hidden || drawerEl.classList.contains('is-collapsed')) return;
    if (input?.key !== id) {
      refreshReplayRotation();
      return;
    }
    if (!rotationAuto.checked && rotationManualKey !== id) return;
    rotationCompletedKey = id;
    rotationManualKey = null;
    if (error) {
      rotationStatus.textContent = '暫時無法計算，請按「掃描當根」重試。';
      rotationTable.hidden = true;
      return;
    }
    renderReplayRotation(input, result);
  }

  function renderReplayRotation(input, { primary, watch, avoid, covered, scanned, jobs, signals }) {
    const asOf = formatTime(input.cutoff);
    const scanText = input.interval === '1d'
      ? '日線僅顯示排行，掛單掃描支援日內週期'
      : `掃描 ${INTERVAL_META[input.interval].label} · ${scanned.length}/${jobs} 組 · ${signals.length} 筆訊號`;
    rotationStatus.textContent = `${asOf} · 依 5 分 K 計算前 24／48／72 小時 · ${input.pair} · ${scanText}`;
    if (!covered) {
      rotationStatus.textContent += ' · 這個時間點沒有足夠歷史資料。';
      rotationTable.hidden = true;
      return;
    }
    const scannedPairs = new Set((input.includeWatch ? [...primary, ...watch] : primary).map(job => job.pair));
    const rows = [];
    const fmtR = value => `${value > 0 ? '+' : ''}${value.toFixed(2)}R`;
    for (const job of [...primary, ...watch, ...avoid]) {
      const row = document.createElement('tr');
      row.insertCell().textContent = job.pair;
      row.insertCell().textContent = { primary: '主力', watch: '輕倉觀察', avoid: '避開／熔斷' }[job.tier];
      row.insertCell().textContent = job.stratLabel ? `${job.stratLabel} · 1:${job.rr}` : '—';
      row.insertCell().textContent = job.closed72 ? `${job.wr72.toFixed(1)}%（${job.closed72} 筆）` : '—';
      row.insertCell().textContent = job.stratLabel ? `${fmtR(job.netR24)}／${fmtR(job.netR72)}` : '—';
      const signalCell = row.insertCell();
      const matches = signals.filter(signal => signal.pair === job.pair);
      if (!matches.length) {
        signalCell.textContent = scanned.includes(job.pair) ? '無可操作訊號'
          : (scannedPairs.has(job.pair) && input.interval !== '1d' ? '掃描資料不足' : '—');
      }
      for (const { order } of matches) {
        const digits = digitsOf(job.pair);
        const { dir, entry, sl, tp } = order;
        const label = `${order.orderType === 'market' ? '市價' : '掛單'} ${dir === 'buy' ? '做多' : '做空'} ${entry.toFixed(digits)} · SL ${sl.toFixed(digits)} · TP ${tp.toFixed(digits)}`;
        signalCell.append(rotationButton(label, () => applyRotationOrder(input, order)));
      }
      rows.push(row);
    }
    rotationRows.replaceChildren(...rows);
    rotationTable.hidden = false;
  }

  function rotationButton(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tv-btn tv-btn-xs';
    button.textContent = label;
    button.addEventListener('click', action);
    return button;
  }

  function applyRotationOrder(input, order) {
    if (rotationInput()?.key !== input.key) return;
    stopPlay();
    if (state.tool === 'scissors') setTool('cursor');
    applySetupToOrderTicket(order.dir, order.orderType || 'limit', order.entry, order.sl, order.tp);
    showToast('已帶入覆盤下單參數');
  }

  // Paper Trading Simulation Engine
  async function stepReplayBy(delta) {
    if (state.loading || !state.fullBars.length) return;
    if (delta < 0 && state.replayIdx <= 1) {
      if (!await loadEarlierBars()) return;
    }
    if (state.tool === 'scissors') setTool('cursor');
    const target = Math.max(1, Math.min(state.fullBars.length, state.replayIdx + delta));
    if (target === state.replayIdx) {
      if (state.playing) stopPlay();
      return;
    }
    if (delta > 0) {
      for (let idx = state.replayIdx; idx < target; idx++) {
        const bar = state.fullBars[idx];
        processBarForOrdersAndPositions(bar);
      }
    }
    state.replayIdx = target;
    renderReplayFrame({ fit: false });
    if (state.replayIdx >= state.fullBars.length && state.playing) {
      stopPlay();
      showToast('已重播至最後一根 K 線');
    }
  }

  function processBarForOrdersAndPositions(bar) {
    // 1. Check pending limit orders
    for (let i = state.pendingOrders.length - 1; i >= 0; i--) {
      const o = state.pendingOrders[i];
      const filled = o.dir === 'buy' ? bar.low <= o.entry : bar.high >= o.entry;
      if (filled) {
        state.pendingOrders.splice(i, 1);
        const pos = {
          id: o.id,
          pair: o.pair,
          dir: o.dir,
          lots: o.lots,
          entry: o.entry,
          entryTime: bar.time,
          sl: o.sl,
          tp: o.tp,
          initialRiskDist: Math.abs(o.entry - o.sl),
        };
        state.positions.push(pos);
        showToast(`🔔 限價單成交：${pos.dir === 'buy' ? 'BUY' : 'SELL'} @ ${pos.entry.toFixed(digitsOf(pos.pair))}`);
        // Conservative check if SL hit on same fill bar
        const hitSlSame = pos.dir === 'buy' ? bar.low <= pos.sl : bar.high >= pos.sl;
        if (Number.isFinite(pos.sl) && hitSlSame) {
          closePosition(pos.id, pos.sl, bar.time, '停損 SL', 'SL');
        }
      }
    }

    // 2. Check open positions SL / TP
    for (let i = state.positions.length - 1; i >= 0; i--) {
      const p = state.positions[i];
      const hitSl = Number.isFinite(p.sl) && (p.dir === 'buy' ? bar.low <= p.sl : bar.high >= p.sl);
      const hitTp = Number.isFinite(p.tp) && (p.dir === 'buy' ? bar.high >= p.tp : bar.low <= p.tp);
      if (hitSl) {
        const isBe = Math.abs(p.sl - p.entry) <= pipOf(p.pair) * 0.5;
        closePosition(p.id, p.sl, bar.time, isBe ? '保本出場 BE' : '停損 SL', isBe ? 'BE' : 'SL');
      } else if (hitTp) {
        closePosition(p.id, p.tp, bar.time, '停利 TP', 'TP');
      }
    }
  }

  function closePosition(posId, exitPrice, exitTime, reason, reasonShort, fraction = 1) {
    const idx = state.positions.findIndex((p) => p.id === posId);
    if (idx < 0) return;
    const p = state.positions[idx];
    const closeLots = fraction < 1 ? Math.max(0.01, Math.round(p.lots * fraction * 100) / 100) : p.lots;
    const actualCloseLots = Math.min(p.lots, closeLots);
    const pnlUsd = calcPnlUsd(p.pair, p.dir, p.entry, exitPrice, actualCloseLots);
    const riskD = p.initialRiskDist || pipOf(p.pair) * 10;
    const rMult = ((exitPrice - p.entry) * (p.dir === 'buy' ? 1 : -1)) / riskD;

    state.balance += pnlUsd;
    state.equityPoints.push(Number(state.balance.toFixed(2)));
    state.history.unshift({
      id: p.id,
      pair: p.pair,
      dir: p.dir,
      lots: actualCloseLots,
      entry: p.entry,
      exit: exitPrice,
      entryTime: p.entryTime,
      exitTime,
      reason,
      reasonShort,
      pnlUsd,
      rMult,
    });

    if (actualCloseLots >= p.lots - 0.0001) {
      state.positions.splice(idx, 1);
    } else {
      p.lots = Math.round((p.lots - actualCloseLots) * 100) / 100;
    }
    showToast(`${reason}：${pnlUsd >= 0 ? '+' : ''}${pnlUsd.toFixed(2)} u (${rMult >= 0 ? '+' : ''}${rMult.toFixed(2)}R)`);
    syncPositionAndOrderLines();
    syncTradeMarkers();
    updateAccountUi();
  }

  function movePositionToBe(posId) {
    const p = state.positions.find((x) => x.id === posId);
    if (!p) return;
    p.sl = p.entry;
    showToast(`已將 #${p.id} 停損移至保本價 ${p.entry.toFixed(digitsOf(p.pair))}`);
    syncPositionAndOrderLines();
    updateAccountUi();
  }

  function resetAccount(notify = true) {
    state.initEquity = Math.max(10, Number(initEquityEl.value) || 100);
    state.leverage = Math.max(1, Number(leverageEl.value) || 500);
    state.balance = state.initEquity;
    state.positions = [];
    state.pendingOrders = [];
    state.history = [];
    state.equityPoints = [state.initEquity];
    state.nextId = 1;
    syncPositionAndOrderLines();
    syncTradeMarkers();
    updateAccountUi();
    updateOrderCalc();
    if (notify) showToast(`模擬帳戶已重置為 ${state.initEquity.toFixed(2)} u`);
  }

  // Order Ticket Logic
  function setOrderSide(side) {
    state.side = side === 'sell' ? 'sell' : 'buy';
    state.slTpManual = false;
    sideBuyBtn.classList.toggle('is-active', state.side === 'buy');
    sideSellBtn.classList.toggle('is-active', state.side === 'sell');
    ordSubmitBtn.className = `tv-submit-btn ${state.side === 'buy' ? 'is-buy' : 'is-sell'}`;
    autoFillSlTpFromAtr();
    updateOrderCalc();
  }

  function setOrderType(type) {
    state.orderType = type === 'limit' ? 'limit' : 'market';
    typeMarketBtn.classList.toggle('is-active', state.orderType === 'market');
    typeLimitBtn.classList.toggle('is-active', state.orderType === 'limit');
    ordEntryEl.readOnly = state.orderType === 'market';
    ordEntryNote.textContent = state.orderType === 'market' ? '（依當前收盤市價）' : '（請輸入或點部位尺帶入）';
    const cur = currentBar();
    if (cur && state.orderType === 'market') {
      ordEntryEl.value = cur.close.toFixed(digitsOf());
    }
    updateOrderCalc();
  }

  function autoFillSlTpFromAtr() {
    const cur = currentBar();
    if (!cur) return;
    const d = digitsOf();
    const entry = state.orderType === 'market' ? cur.close : (Number(ordEntryEl.value) || cur.close);
    const atr = calcAtr(state.visibleBars, 14) || pipOf() * 12;
    const slDist = Math.max(pipOf() * 4, atr * 1.2);
    const sign = state.side === 'buy' ? 1 : -1;
    ordEntryEl.value = entry.toFixed(d);
    ordSlEl.value = (entry - sign * slDist).toFixed(d);
    ordTpEl.value = (entry + sign * slDist * state.rrRatio).toFixed(d);
  }

  function applySetupToOrderTicket(dir, orderType, entry, sl, tp) {
    const d = digitsOf();
    state.side = dir === 'sell' ? 'sell' : 'buy';
    sideBuyBtn.classList.toggle('is-active', state.side === 'buy');
    sideSellBtn.classList.toggle('is-active', state.side === 'sell');
    ordSubmitBtn.className = `tv-submit-btn ${state.side === 'buy' ? 'is-buy' : 'is-sell'}`;
    setOrderType(orderType);
    ordEntryEl.value = entry.toFixed(d);
    ordSlEl.value = sl.toFixed(d);
    ordTpEl.value = tp.toFixed(d);
    updateOrderCalc();
  }

  function computeOrderSizing() {
    const cur = currentBar();
    const entry = state.orderType === 'market' ? (cur?.close ?? 0) : (Number(ordEntryEl.value) || 0);
    const sl = Number(ordSlEl.value);
    const tp = Number(ordTpEl.value);
    const riskPct = Number(ordRiskPctEl.value) || 5;
    const leverage = Math.max(1, Number(leverageEl.value) || 500);
    const equity = Math.max(1, getAccountEquity());
    const pip = pipOf();

    if (!entry || !Number.isFinite(sl) || Math.abs(entry - sl) < pip * 0.5) {
      return { valid: false };
    }
    const slDist = Math.abs(entry - sl);
    const tpDist = Number.isFinite(tp) ? Math.abs(tp - entry) : slDist * state.rrRatio;
    const slPips = slDist / pip;
    const tpPips = tpDist / pip;
    const spreadPips = proTradeCost(pip, state.pair) / pip;
    const pipVal = pipValuePerLotUsd(state.pair, entry);
    const targetRiskU = equity * (riskPct / 100);
    let lots = Math.max(0.01, Math.round((targetRiskU / Math.max(0.01, (slPips + spreadPips) * pipVal)) * 100) / 100);
    let marginU = calcMarginUsd(state.pair, entry, lots, leverage);
    const maxSafeMargin = equity * 0.9;
    if (marginU > maxSafeMargin && marginU > 0) {
      lots = Math.max(0.01, Math.floor((lots * (maxSafeMargin / marginU)) * 100) / 100);
      marginU = calcMarginUsd(state.pair, entry, lots, leverage);
    }
    const riskU = (slPips + spreadPips) * pipVal * lots;
    const rewardU = (tpPips - spreadPips) * pipVal * lots;
    const notionalU = marginU * leverage;
    return { valid: true, entry, sl, tp, lots, marginU, notionalU, riskU, rewardU };
  }

  function updateOrderCalc() {
    const s = computeOrderSizing();
    const sideWord = state.side === 'buy' ? '做多 BUY' : '做空 SELL';
    const prefix = state.orderType === 'market' ? '市價' : (state.side === 'buy' ? '掛 Buy Limit ' : '掛 Sell Limit ');
    if (!s.valid) {
      calcMarginEl.textContent = '— u';
      calcLotsEl.textContent = '— 手 · — u';
      calcRewardEl.textContent = '+— u';
      calcRiskEl.textContent = '−— u';
      ordSubmitBtn.textContent = `${prefix}${sideWord}`;
      return;
    }
    calcMarginEl.textContent = `${s.marginU.toFixed(2)} u`;
    calcLotsEl.textContent = `${s.lots.toFixed(2)} 手 · ${Math.round(s.notionalU).toLocaleString('en-US')} u`;
    calcRewardEl.textContent = `+${s.rewardU.toFixed(2)} u`;
    calcRiskEl.textContent = `−${s.riskU.toFixed(2)} u`;
    ordSubmitBtn.textContent = `${prefix}${sideWord}（${s.marginU.toFixed(2)} u）`;
  }

  function submitOrder() {
    const cur = currentBar();
    if (!cur) return;
    const s = computeOrderSizing();
    if (!s.valid) {
      showToast('請確認進場價與停損價設定有效');
      return;
    }
    if (state.side === 'buy' && s.sl >= s.entry) {
      showToast('做多單的停損價 SL 必須低於進場價');
      return;
    }
    if (state.side === 'sell' && s.sl <= s.entry) {
      showToast('做空單的停損價 SL 必須高於進場價');
      return;
    }

    const id = state.nextId++;
    if (state.orderType === 'market') {
      state.positions.push({
        id,
        pair: state.pair,
        dir: state.side,
        lots: s.lots,
        entry: cur.close,
        entryTime: cur.time,
        sl: s.sl,
        tp: Number.isFinite(s.tp) ? s.tp : null,
        initialRiskDist: Math.abs(cur.close - s.sl),
      });
      showToast(`已開倉 #${id}：${state.side === 'buy' ? 'BUY' : 'SELL'} ${s.lots.toFixed(2)}手 @ ${cur.close.toFixed(digitsOf())}`);
    } else {
      state.pendingOrders.push({
        id,
        pair: state.pair,
        dir: state.side,
        lots: s.lots,
        entry: s.entry,
        sl: s.sl,
        tp: Number.isFinite(s.tp) ? s.tp : null,
        createdAt: cur.time,
      });
      showToast(`已掛單 #${id}：${state.side === 'buy' ? 'Buy Limit' : 'Sell Limit'} @ ${s.entry.toFixed(digitsOf())}`);
    }
    syncPositionAndOrderLines();
    syncTradeMarkers();
    updateAccountUi();
  }

  // Account & Bottom Drawer UI
  function getAccountEquity() {
    const cur = currentBar();
    let upnl = 0;
    if (cur) {
      for (const p of state.positions) {
        upnl += calcPnlUsd(p.pair, p.dir, p.entry, cur.close, p.lots);
      }
    }
    return state.balance + upnl;
  }

  function updateAccountUi() {
    const cur = currentBar();
    let upnl = 0;
    let usedMargin = 0;
    for (const p of state.positions) {
      const live = cur ? cur.close : p.entry;
      upnl += calcPnlUsd(p.pair, p.dir, p.entry, live, p.lots);
      usedMargin += calcMarginUsd(p.pair, p.entry, p.lots, state.leverage);
    }
    const equity = state.balance + upnl;
    const retPct = state.initEquity > 0 ? ((equity - state.initEquity) / state.initEquity) * 100 : 0;

    $('acc-equity').textContent = `${equity.toFixed(2)} u`;
    const retEl = $('acc-ret');
    retEl.textContent = `(${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}%)`;
    retEl.className = retPct > 0 ? 'good' : (retPct < 0 ? 'bad' : 'flat');
    $('acc-balance').textContent = `${state.balance.toFixed(2)} u`;
    const upnlEl = $('acc-upnl');
    upnlEl.textContent = `${upnl >= 0 ? '+' : ''}${upnl.toFixed(2)} u`;
    upnlEl.className = upnl > 0 ? 'good' : (upnl < 0 ? 'bad' : '');
    $('acc-margin').textContent = `${usedMargin.toFixed(2)} u`;

    $('tab-pos-count').textContent = String(state.positions.length);
    $('tab-ord-count').textContent = String(state.pendingOrders.length);
    $('tab-hist-count').textContent = String(state.history.length);
    quickPosBox.hidden = state.positions.length === 0;

    renderPositionsTable();
    renderOrdersTable();
    renderHistoryTable();
    renderAnalytics();
  }

  function renderPositionsTable() {
    const tbody = $('rp-pos-tbody');
    if (!state.positions.length) {
      tbody.innerHTML = '<tr class="tv-empty-row"><td colspan="9">目前無持倉 — 可在右側面板下單或用左側「部位尺」直接規劃進場</td></tr>';
      return;
    }
    const cur = currentBar();
    tbody.replaceChildren();
    for (const p of state.positions) {
      const d = digitsOf(p.pair);
      const live = cur ? cur.close : p.entry;
      const pnl = calcPnlUsd(p.pair, p.dir, p.entry, live, p.lots);
      const rNow = p.initialRiskDist > 0 ? ((live - p.entry) * (p.dir === 'buy' ? 1 : -1)) / p.initialRiskDist : 0;
      const margin = calcMarginUsd(p.pair, p.entry, p.lots, state.leverage);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><b>${p.pair}</b></td>
        <td><span class="tv-dir-pill ${p.dir}">${p.dir === 'buy' ? '做多 BUY' : '做空 SELL'}</span></td>
        <td>${p.lots.toFixed(2)} 手 / ${margin.toFixed(1)}u</td>
        <td>${p.entry.toFixed(d)}</td>
        <td>${live.toFixed(d)}</td>
        <td class="bad">${Number.isFinite(p.sl) ? p.sl.toFixed(d) : '—'}</td>
        <td class="good">${Number.isFinite(p.tp) ? p.tp.toFixed(d) : '—'}</td>
        <td class="${pnl >= 0 ? 'good' : 'bad'}"><b>${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} u</b> (${rNow >= 0 ? '+' : ''}${rNow.toFixed(2)}R)</td>
        <td></td>
      `;
      const ops = tr.lastElementChild;
      const beBtn = document.createElement('button');
      beBtn.type = 'button';
      beBtn.className = 'tv-btn tv-btn-xs';
      beBtn.textContent = 'BE';
      beBtn.addEventListener('click', () => movePositionToBe(p.id));

      const halfBtn = document.createElement('button');
      halfBtn.type = 'button';
      halfBtn.className = 'tv-btn tv-btn-xs';
      halfBtn.textContent = '平50%';
      halfBtn.style.marginLeft = '4px';
      halfBtn.addEventListener('click', () => closePosition(p.id, live, cur?.time, '部分平倉 50%', '平半', 0.5));

      const clsBtn = document.createElement('button');
      clsBtn.type = 'button';
      clsBtn.className = 'tv-btn tv-btn-xs tv-btn-danger';
      clsBtn.textContent = '平倉';
      clsBtn.style.marginLeft = '4px';
      clsBtn.addEventListener('click', () => closePosition(p.id, live, cur?.time, '手動平倉', '手動', 1));

      ops.append(beBtn, halfBtn, clsBtn);
      tbody.append(tr);
    }
  }

  function renderOrdersTable() {
    const tbody = $('rp-ord-tbody');
    if (!state.pendingOrders.length) {
      tbody.innerHTML = '<tr class="tv-empty-row"><td colspan="8">目前無未成交限價掛單</td></tr>';
      return;
    }
    tbody.replaceChildren();
    for (const o of state.pendingOrders) {
      const d = digitsOf(o.pair);
      const margin = calcMarginUsd(o.pair, o.entry, o.lots, state.leverage);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><b>${o.pair}</b></td>
        <td><span class="tv-dir-pill ${o.dir}">${o.dir === 'buy' ? 'Buy Limit' : 'Sell Limit'}</span></td>
        <td>${o.lots.toFixed(2)} 手 / ${margin.toFixed(1)}u</td>
        <td>${o.entry.toFixed(d)}</td>
        <td class="bad">${Number.isFinite(o.sl) ? o.sl.toFixed(d) : '—'}</td>
        <td class="good">${Number.isFinite(o.tp) ? o.tp.toFixed(d) : '—'}</td>
        <td>${formatShortTime(o.createdAt)}</td>
        <td></td>
      `;
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'tv-btn tv-btn-xs tv-btn-danger';
      cancelBtn.textContent = '撤單';
      cancelBtn.addEventListener('click', () => {
        state.pendingOrders = state.pendingOrders.filter((x) => x.id !== o.id);
        syncPositionAndOrderLines();
        updateAccountUi();
        showToast(`已撤銷掛單 #${o.id}`);
      });
      tr.lastElementChild.append(cancelBtn);
      tbody.append(tr);
    }
  }

  function renderHistoryTable() {
    const tbody = $('rp-hist-tbody');
    if (!state.history.length) {
      tbody.innerHTML = '<tr class="tv-empty-row"><td colspan="9">尚無平倉交易紀錄</td></tr>';
      return;
    }
    tbody.replaceChildren();
    for (const t of state.history) {
      const d = digitsOf(t.pair);
      const tr = document.createElement('tr');
      tr.style.cursor = 'pointer';
      tr.title = '點擊定位圖表至此筆交易';
      tr.innerHTML = `
        <td>#${t.id}</td>
        <td><b>${t.pair}</b></td>
        <td><span class="tv-dir-pill ${t.dir}">${t.dir === 'buy' ? '做多' : '做空'}</span></td>
        <td>${formatShortTime(t.entryTime)} → ${formatShortTime(t.exitTime)}</td>
        <td>${t.entry.toFixed(d)}</td>
        <td>${t.exit.toFixed(d)}</td>
        <td>${t.reason}</td>
        <td>${t.lots.toFixed(2)}</td>
        <td class="${t.pnlUsd >= 0 ? 'good' : 'bad'}"><b>${t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd.toFixed(2)} u</b> (${t.rMult >= 0 ? '+' : ''}${t.rMult.toFixed(2)}R)</td>
      `;
      tr.addEventListener('click', () => {
        const idx = state.visibleBars.findIndex((b) => String(b.time) === String(t.entryTime));
        if (idx >= 0) {
          chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, idx - 25), to: idx + 35 });
        }
      });
      tbody.append(tr);
    }
  }

  function renderAnalytics() {
    const trades = state.history;
    const count = trades.length;
    $('kpi-trades').textContent = String(count);
    if (!count) {
      $('kpi-winrate').textContent = '—';
      $('kpi-pf').textContent = '—';
      $('kpi-netr').textContent = '0.00 R';
      $('kpi-netu').textContent = '0.00 u';
      $('kpi-mdd').textContent = '0.0%';
      $('rp-equity-svg').textContent = '完成至少 1 筆交易後顯示資金曲線';
      return;
    }
    const wins = trades.filter((t) => t.pnlUsd > 0);
    const grossWin = wins.reduce((s, t) => s + t.pnlUsd, 0);
    const grossLoss = Math.abs(trades.filter((t) => t.pnlUsd < 0).reduce((s, t) => s + t.pnlUsd, 0));
    const netU = trades.reduce((s, t) => s + t.pnlUsd, 0);
    const netR = trades.reduce((s, t) => s + t.rMult, 0);
    const wr = (wins.length / count) * 100;
    const pf = grossLoss > 0 ? grossWin / grossLoss : Infinity;

    let peak = state.equityPoints[0] || state.initEquity;
    let maxDd = 0;
    for (const eq of state.equityPoints) {
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
    }

    $('kpi-winrate').textContent = `${wr.toFixed(1)}%`;
    $('kpi-pf').textContent = Number.isFinite(pf) ? pf.toFixed(2) : '∞';
    const rEl = $('kpi-netr');
    rEl.textContent = `${netR >= 0 ? '+' : ''}${netR.toFixed(2)} R`;
    rEl.className = netR >= 0 ? 'good' : 'bad';
    const uEl = $('kpi-netu');
    uEl.textContent = `${netU >= 0 ? '+' : ''}${netU.toFixed(2)} u`;
    uEl.className = netU >= 0 ? 'good' : 'bad';
    $('kpi-mdd').textContent = `${maxDd.toFixed(1)}%`;

    // Render SVG Equity Curve
    const pts = state.equityPoints;
    const w = 360;
    const h = 96;
    const pad = 8;
    const minEq = Math.min(...pts, state.initEquity);
    const maxEq = Math.max(...pts, state.initEquity);
    const span = Math.max(1, maxEq - minEq);
    const coords = pts.map((v, i) => {
      const x = pad + (pts.length > 1 ? (i / (pts.length - 1)) * (w - pad * 2) : (w - pad * 2) / 2);
      const y = h - pad - ((v - minEq) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const baseY = h - pad - ((state.initEquity - minEq) / span) * (h - pad * 2);
    const stroke = netU >= 0 ? '#089981' : '#f23645';
    $('rp-equity-svg').innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <line x1="${pad}" y1="${baseY.toFixed(1)}" x2="${w - pad}" y2="${baseY.toFixed(1)}" stroke="#787b8666" stroke-dasharray="3 3" stroke-width="1"/>
        <polyline fill="none" stroke="${stroke}" stroke-width="2" points="${coords.join(' ')}"/>
      </svg>
    `;
  }

  // Playback Controls
  function stopPlay() {
    state.playing = false;
    clearInterval(state.playTimer);
    state.playTimer = null;
    playBtn.textContent = '▶';
    playBtn.classList.remove('is-playing');
  }

  function togglePlay() {
    if (state.playing) {
      stopPlay();
      return;
    }
    if (state.loading || !state.fullBars.length) return;
    if (state.tool === 'scissors') setTool('cursor');
    if (state.replayIdx >= state.fullBars.length) {
      state.replayIdx = state.startIdx;
      renderReplayFrame({ fit: false });
    }
    state.playing = true;
    playBtn.textContent = '⏸';
    playBtn.classList.add('is-playing');
    state.playTimer = setInterval(() => stepReplayBy(1), state.speedMs);
  }

  // Drawing & Scissors Canvas Overlay
  function setTool(nextTool) {
    const prevWasScissors = state.tool === 'scissors';
    state.tool = nextTool;
    state.draftPoint = null;
    state.scissorsHoverTime = null;
    for (const btn of toolBtns) {
      btn.classList.toggle('is-active', btn.dataset.tool === nextTool);
    }
    pickTopBtn.classList.toggle('is-active', nextTool === 'scissors');
    chartStage.classList.toggle('is-scissors-mode', nextTool === 'scissors');
    chartStage.classList.toggle('is-drawing-mode', nextTool !== 'cursor' && nextTool !== 'scissors');

    const hints = {
      scissors: '✂ 剪刀選起點：移動藍線並點擊任一根 K 棒，切斷右側未來行情開始覆盤（Esc 取消）',
      trendline: '╱ 趨勢線：在圖上點擊第 1 點，再點第 2 點完成畫線（Esc 取消）',
      hline: '─ 水平線：點擊圖表上任一價格位置放置支撐／壓力線',
      rect: '▭ 矩形箱體：點擊左上角與右下角兩點繪製供需區間',
      'long-rr': `▲ 多單部位尺 (${state.rrRatio}R)：先點「進場價」，再點「停損價 SL」，將自動帶入右側下單面板`,
      'short-rr': `▼ 空單部位尺 (${state.rrRatio}R)：先點「進場價」，再點「停損價 SL」，將自動帶入右側下單面板`,
    };
    if (hints[nextTool]) {
      toolBanner.textContent = hints[nextTool];
      toolBanner.hidden = false;
    } else {
      toolBanner.hidden = true;
    }

    if (nextTool === 'scissors') {
      stopPlay();
      renderReplayFrame({ fit: false });
    } else if (prevWasScissors) {
      renderReplayFrame({ fit: false });
    } else {
      redrawOverlay();
    }
  }

  function resizeOverlay() {
    const rect = chartHost.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    overlayCanvas.width = Math.max(1, Math.round(rect.width * dpr));
    overlayCanvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redrawOverlay();
  }

  function snapPointFromEvent(ev) {
    const rect = overlayCanvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const time = chart.timeScale().coordinateToTime(x);
    let price = candleSeries.coordinateToPrice(y);
    if (price == null) return null;

    if (state.magnet && time != null) {
      const bar = state.visibleBars.find((b) => String(b.time) === String(time));
      if (bar) {
        const candidates = [bar.open, bar.high, bar.low, bar.close];
        price = candidates.reduce((best, c) => (Math.abs(c - price) < Math.abs(best - price) ? c : best), candidates[0]);
      }
    }
    return { x, y, time, price };
  }

  function timeToX(t) {
    if (t == null) return null;
    return chart.timeScale().timeToCoordinate(t);
  }

  function priceToY(p) {
    if (!Number.isFinite(p)) return null;
    return candleSeries.priceToCoordinate(p);
  }

  function drawRrBox(p1, p2, dir, rrRatio, isPreview = false) {
    const x1 = p1.time != null ? timeToX(p1.time) : p1.x;
    const x2Raw = p2.time != null ? timeToX(p2.time) : p2.x;
    const yEntry = priceToY(p1.price);
    const ySl = priceToY(p2.price);
    if (x1 == null || yEntry == null || ySl == null) return;
    const entry = p1.price;
    const sl = p2.price;
    const sign = dir === 'buy' ? 1 : -1;
    const slDist = Math.abs(entry - sl);
    const tp = entry + sign * slDist * rrRatio;
    const yTp = priceToY(tp);
    if (yTp == null) return;

    const xLeft = Math.min(x1, x2Raw ?? (x1 + 90));
    const width = Math.max(85, Math.abs((x2Raw ?? (x1 + 90)) - x1));

    ctx.save();
    ctx.globalAlpha = isPreview ? 0.72 : 1;
    // Reward zone (green)
    ctx.fillStyle = 'rgba(8, 153, 129, 0.22)';
    ctx.fillRect(xLeft, Math.min(yEntry, yTp), width, Math.abs(yTp - yEntry));
    // Risk zone (red)
    ctx.fillStyle = 'rgba(242, 54, 69, 0.22)';
    ctx.fillRect(xLeft, Math.min(yEntry, ySl), width, Math.abs(ySl - yEntry));

    // Borders
    ctx.strokeStyle = '#089981';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(xLeft, yTp);
    ctx.lineTo(xLeft + width, yTp);
    ctx.stroke();

    ctx.strokeStyle = '#f23645';
    ctx.beginPath();
    ctx.moveTo(xLeft, ySl);
    ctx.lineTo(xLeft + width, ySl);
    ctx.stroke();

    ctx.strokeStyle = '#d1d4dc';
    ctx.beginPath();
    ctx.moveTo(xLeft, yEntry);
    ctx.lineTo(xLeft + width, yEntry);
    ctx.stroke();

    // Label pill
    const d = digitsOf();
    const label = `${dir === 'buy' ? 'LONG' : 'SHORT'} 1:${rrRatio} · E ${entry.toFixed(d)} · SL ${sl.toFixed(d)} · TP ${tp.toFixed(d)}`;
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, sans-serif';
    const tw = ctx.measureText(label).width + 12;
    ctx.fillStyle = state.theme === 'dark' ? 'rgba(30,34,45,0.92)' : 'rgba(255,255,255,0.94)';
    ctx.fillRect(xLeft, yEntry - 18, tw, 16);
    ctx.fillStyle = state.theme === 'dark' ? '#f0f3fa' : '#131722';
    ctx.fillText(label, xLeft + 6, yEntry - 6);
    ctx.restore();
  }

  function redrawOverlay() {
    const w = overlayCanvas.clientWidth;
    const h = overlayCanvas.clientHeight;
    ctx.clearRect(0, 0, w, h);

    // 1. Saved drawings
    for (const d of state.drawings) {
      if (d.type === 'hline') {
        const y = priceToY(d.price);
        if (y == null) continue;
        ctx.save();
        ctx.strokeStyle = '#2962ff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        const tag = d.price.toFixed(digitsOf());
        ctx.font = '700 11px -apple-system, sans-serif';
        const tw = ctx.measureText(tag).width + 10;
        ctx.fillStyle = '#2962ff';
        ctx.fillRect(8, y - 16, tw, 15);
        ctx.fillStyle = '#fff';
        ctx.fillText(tag, 13, y - 5);
        ctx.restore();
      } else if (d.type === 'trendline') {
        const x1 = timeToX(d.p1.time);
        const y1 = priceToY(d.p1.price);
        const x2 = timeToX(d.p2.time);
        const y2 = priceToY(d.p2.price);
        if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
        ctx.save();
        ctx.strokeStyle = '#2962ff';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        for (const [cx, cy] of [[x1, y1], [x2, y2]]) {
          ctx.fillStyle = '#2962ff';
          ctx.beginPath();
          ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (d.type === 'rect') {
        const x1 = timeToX(d.p1.time);
        const y1 = priceToY(d.p1.price);
        const x2 = timeToX(d.p2.time);
        const y2 = priceToY(d.p2.price);
        if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
        ctx.save();
        ctx.fillStyle = 'rgba(41, 98, 255, 0.16)';
        ctx.strokeStyle = '#2962ff';
        ctx.lineWidth = 1.3;
        ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        ctx.restore();
      } else if (d.type === 'long-rr' || d.type === 'short-rr') {
        drawRrBox(d.p1, d.p2, d.type === 'long-rr' ? 'buy' : 'sell', d.rrRatio, false);
      }
    }

    // 2. Live draft preview
    if (state.draftPoint && state.hoverMouse) {
      const p1 = state.draftPoint;
      const p2 = state.hoverMouse;
      if (state.tool === 'trendline') {
        const x1 = timeToX(p1.time) ?? p1.x;
        const y1 = priceToY(p1.price) ?? p1.y;
        ctx.save();
        ctx.strokeStyle = '#2962ff';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.restore();
      } else if (state.tool === 'rect') {
        const x1 = timeToX(p1.time) ?? p1.x;
        const y1 = priceToY(p1.price) ?? p1.y;
        ctx.save();
        ctx.fillStyle = 'rgba(41, 98, 255, 0.14)';
        ctx.strokeStyle = '#2962ff';
        ctx.setLineDash([4, 4]);
        ctx.fillRect(Math.min(x1, p2.x), Math.min(y1, p2.y), Math.abs(p2.x - x1), Math.abs(p2.y - y1));
        ctx.strokeRect(Math.min(x1, p2.x), Math.min(y1, p2.y), Math.abs(p2.x - x1), Math.abs(p2.y - y1));
        ctx.restore();
      } else if (state.tool === 'long-rr' || state.tool === 'short-rr') {
        drawRrBox(p1, p2, state.tool === 'long-rr' ? 'buy' : 'sell', state.rrRatio, true);
      }
    }

    // 3. TradingView Blue Scissors Cut-Line preview
    if (state.tool === 'scissors' && state.hoverMouse) {
      const cx = state.hoverMouse.x;
      ctx.save();
      ctx.fillStyle = 'rgba(41, 98, 255, 0.13)';
      ctx.fillRect(cx, 0, Math.max(0, w - cx), h);
      ctx.strokeStyle = '#2962ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, h);
      ctx.stroke();

      const timeStr = state.scissorsHoverTime != null ? formatTime(state.scissorsHoverTime) : '點擊設為覆盤起點';
      const label = `✂ ${timeStr}`;
      ctx.font = '700 11.5px -apple-system, sans-serif';
      const tw = ctx.measureText(label).width + 14;
      const bx = Math.min(w - tw - 8, Math.max(8, cx - tw / 2));
      ctx.fillStyle = '#2962ff';
      ctx.fillRect(bx, 46, tw, 22);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, bx + 7, 61);
      ctx.restore();
    }
  }

  overlayCanvas.addEventListener('mousemove', (ev) => {
    const pt = snapPointFromEvent(ev);
    if (!pt) return;
    state.hoverMouse = pt;
    if (state.tool === 'scissors') {
      state.scissorsHoverTime = pt.time;
    }
    redrawOverlay();
  });

  overlayCanvas.addEventListener('mouseleave', () => {
    state.hoverMouse = null;
    redrawOverlay();
  });

  overlayCanvas.addEventListener('click', (ev) => {
    const pt = snapPointFromEvent(ev);
    if (!pt) return;

    if (state.tool === 'scissors') {
      let idx = -1;
      if (pt.time != null) {
        idx = state.fullBars.findIndex((b) => String(b.time) === String(pt.time));
      }
      if (idx < 0) {
        const logical = chart.timeScale().coordinateToLogical(pt.x);
        if (logical != null) idx = Math.round(logical);
      }
      const clamped = Math.max(1, Math.min(state.fullBars.length, idx + 1));
      state.startIdx = clamped;
      state.replayIdx = clamped;
      state.seenSignalKeys.clear();
      setTool('cursor');
      renderReplayFrame({ fit: false });
      showToast(`✂ 已設定覆盤起點：${formatTime(state.fullBars[clamped - 1]?.time)}`);
      return;
    }

    if (state.tool === 'hline') {
      state.drawings.push({ type: 'hline', price: pt.price });
      setTool('cursor');
      return;
    }

    if (['trendline', 'rect', 'long-rr', 'short-rr'].includes(state.tool)) {
      if (pt.time == null) {
        showToast('請點擊在 K 線區域內');
        return;
      }
      if (!state.draftPoint) {
        state.draftPoint = pt;
        redrawOverlay();
      } else {
        const type = state.tool;
        const p1 = state.draftPoint;
        const p2 = pt;
        state.drawings.push({ type, p1, p2, rrRatio: state.rrRatio });
        if (type === 'long-rr' || type === 'short-rr') {
          const dir = type === 'long-rr' ? 'buy' : 'sell';
          const sign = dir === 'buy' ? 1 : -1;
          const slDist = Math.max(pipOf() * 2, Math.abs(p1.price - p2.price));
          const sl = p1.price - sign * slDist;
          const tp = p1.price + sign * slDist * state.rrRatio;
          applySetupToOrderTicket(dir, 'limit', p1.price, sl, tp);
          showToast(`已依部位尺帶入 ${dir === 'buy' ? '做多' : '做空'} 1:${state.rrRatio} 掛單參數`);
        }
        setTool('cursor');
      }
    }
  });

  // Chart subscriptions
  chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
    redrawOverlay();
    const movingLeft = range && previousRangeFrom != null && range.from < previousRangeFrom;
    previousRangeFrom = range?.from;
    if (movingLeft && !state.playing && range.from <= 5) void loadEarlierBars();
  });
  chart.subscribeCrosshairMove((param) => {
    if (param?.time != null) {
      const bar = state.visibleBars.find((b) => String(b.time) === String(param.time));
      if (bar) {
        updateHud(bar);
        return;
      }
    }
    updateHud(currentBar());
  });
  new ResizeObserver(() => resizeOverlay()).observe(chartHost);

  // UI Event Bindings
  pairEl.addEventListener('change', () => {
    state.pair = pairEl.value;
    void loadHistoryData();
  });

  for (const btn of tfBtns) {
    btn.addEventListener('click', () => {
      state.interval = btn.dataset.tf;
      for (const b of tfBtns) b.classList.toggle('is-active', b === btn);
      void loadHistoryData();
    });
  }

  sourceEl.addEventListener('change', () => {
    preferredSource = sourceEl.value;
    void loadHistoryData();
  });

  indBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const open = indMenu.hidden;
    indMenu.hidden = !open;
    indBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      const r = indBtn.getBoundingClientRect();
      indMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - 250, r.left))}px`;
      indMenu.style.top = `${r.bottom + 4}px`;
    }
  });
  indMenu.addEventListener('click', (ev) => ev.stopPropagation());
  document.addEventListener('click', () => {
    if (!indMenu.hidden) {
      indMenu.hidden = true;
      indBtn.setAttribute('aria-expanded', 'false');
    }
  });

  for (const cb of [indEma20, indEma50, indEma200, indSt, indBb, indRsi]) {
    cb.addEventListener('change', () => updateIndicators(state.visibleBars));
  }
  detectSignalsEl.addEventListener('change', () => detectSignalsAtCurrentBar());

  pickTopBtn.addEventListener('click', () => setTool(state.tool === 'scissors' ? 'cursor' : 'scissors'));
  pickBarBtn.addEventListener('click', () => setTool(state.tool === 'scissors' ? 'cursor' : 'scissors'));
  loadMoreBtn.addEventListener('click', () => void loadEarlierBars());
  dateJumpBtn.addEventListener('click', openDateJump);
  $('rp-date-form').addEventListener('submit', jumpToDate);
  $('rp-date-cancel').addEventListener('click', () => dateDialog.close());
  resetViewBtn.addEventListener('click', () => chart.timeScale().fitContent());
  toggleRightBtn.addEventListener('click', () => {
    rightPanel.hidden = !rightPanel.hidden;
    toggleRightBtn.classList.toggle('is-active', !rightPanel.hidden);
    setTimeout(resizeOverlay, 30);
  });
  themeBtn.addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));

  for (const btn of toolBtns) {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  }
  magnetBtn.addEventListener('click', () => {
    state.magnet = !state.magnet;
    magnetBtn.classList.toggle('is-active', state.magnet);
    showToast(state.magnet ? '🧲 磁吸模式已開啟（自動吸附 OHLC）' : '磁吸模式已關閉');
  });
  undoDrawBtn.addEventListener('click', () => {
    if (state.drawings.pop()) redrawOverlay();
  });
  clearDrawBtn.addEventListener('click', () => {
    state.drawings = [];
    state.draftPoint = null;
    redrawOverlay();
    showToast('已清除全部畫線');
  });

  // Playback buttons
  jumpStartBtn.addEventListener('click', () => {
    stopPlay();
    state.replayIdx = state.startIdx;
    renderReplayFrame({ fit: false });
  });
  prevBtn.addEventListener('click', () => { stopPlay(); stepReplayBy(-1); });
  playBtn.addEventListener('click', () => togglePlay());
  nextBtn.addEventListener('click', () => { stopPlay(); stepReplayBy(1); });
  skip5Btn.addEventListener('click', () => { stopPlay(); stepReplayBy(5); });
  speedEl.addEventListener('change', () => {
    state.speedMs = Number(speedEl.value) || 650;
    if (state.playing) {
      stopPlay();
      togglePlay();
    }
  });
  sliderEl.addEventListener('input', () => {
    stopPlay();
    const target = Number(sliderEl.value);
    if (Number.isFinite(target)) {
      state.replayIdx = Math.max(1, Math.min(state.fullBars.length, target));
      renderReplayFrame({ fit: false });
    }
  });

  // Order Ticket bindings
  initEquityEl.addEventListener('change', () => resetAccount(true));
  leverageEl.addEventListener('change', () => {
    state.leverage = Math.max(1, Number(leverageEl.value) || 500);
    updateAccountUi();
    updateOrderCalc();
  });
  resetAccBtn.addEventListener('click', () => resetAccount(true));
  sideBuyBtn.addEventListener('click', () => setOrderSide('buy'));
  sideSellBtn.addEventListener('click', () => setOrderSide('sell'));
  typeMarketBtn.addEventListener('click', () => setOrderType('market'));
  typeLimitBtn.addEventListener('click', () => setOrderType('limit'));
  ordRiskPctEl.addEventListener('change', () => updateOrderCalc());
  for (const inp of [ordEntryEl, ordSlEl, ordTpEl]) {
    inp.addEventListener('input', () => {
      if (inp === ordSlEl || inp === ordTpEl) state.slTpManual = true;
      updateOrderCalc();
    });
  }
  for (const chip of rrChips) {
    chip.addEventListener('click', () => {
      state.rrRatio = Number(chip.dataset.rr) || 1.5;
      for (const c of rrChips) c.classList.toggle('is-active', c === chip);
      try { localStorage.setItem('fx_target_rr_v1', String(state.rrRatio)); } catch {}
      const entry = Number(ordEntryEl.value);
      const sl = Number(ordSlEl.value);
      if (Number.isFinite(entry) && Number.isFinite(sl) && Math.abs(entry - sl) > 0) {
        const sign = state.side === 'buy' ? 1 : -1;
        ordTpEl.value = (entry + sign * Math.abs(entry - sl) * state.rrRatio).toFixed(digitsOf());
      }
      detectSignalsAtCurrentBar();
      updateOrderCalc();
    });
  }
  ordSubmitBtn.addEventListener('click', () => submitOrder());

  qpBeBtn.addEventListener('click', () => {
    for (const p of state.positions) movePositionToBe(p.id);
  });
  qpHalfBtn.addEventListener('click', () => {
    const cur = currentBar();
    if (!cur) return;
    for (const p of [...state.positions]) closePosition(p.id, cur.close, cur.time, '部分平倉 50%', '平半', 0.5);
  });
  qpCloseBtn.addEventListener('click', () => {
    const cur = currentBar();
    if (!cur) return;
    for (const p of [...state.positions]) closePosition(p.id, cur.close, cur.time, '全部手動平倉', '全平', 1);
  });

  $('rp-rotation-run').addEventListener('click', () => refreshReplayRotation(true));
  rotationAuto.addEventListener('change', () => refreshReplayRotation());
  rotationStyle.addEventListener('change', () => refreshReplayRotation(true));
  rotationWatch.addEventListener('change', () => refreshReplayRotation(true));

  const reviewDialog = $('rp-review-dialog');
  const reviewOpen = $('rp-review-open');
  const reviewForm = $('rp-review-form');
  const reviewStart = $('rp-review-start');
  const reviewEnd = $('rp-review-end');
  const reviewStatus = $('rp-review-status');
  const reviewOutput = $('rp-review-output');
  const reviewRun = $('rp-review-run');
  let reviewWorker = null;
  function setReviewDateDefaults() {
    if (reviewStart.value || reviewEnd.value || state.loading) return;
    const latest = state.archive?.get(state.pair)?.at(-1);
    const end = (latest ? barSeconds(latest.time) : Date.now() / 1000) + 8 * 3600;
    reviewEnd.value = new Date(end * 1000).toISOString().slice(0, 10);
    reviewStart.value = new Date((end - 13 * 86400) * 1000).toISOString().slice(0, 10);
  }

  reviewOpen.addEventListener('click', () => {
    setReviewDateDefaults();
    stopPlay();
    reviewDialog.showModal();
  });
  $('rp-review-close').addEventListener('click', () => reviewDialog.close());

  function renderReplayReview(result) {
    const pct = value => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
    const timeLabel = slot => `${pad2(slot)}:00–${pad2(slot + 1)}:00`;
    const bestOf = rows => rows.filter(row => row.closed).sort((a, b) => b.netR - a.netR || b.closed - a.closed)[0];
    const bestSession = bestOf(result.sessions);
    const bestWinHour = result.sessions.filter(row => row.closed).sort((a, b) =>
      b.wins / b.closed - a.wins / a.closed || b.closed - a.closed || b.netR - a.netR)[0];
    const bestRatio = bestOf(result.fixed);
    const metrics = row => [
      String(row.closed),
      row.closed ? `${(100 * row.wins / row.closed).toFixed(1)}%` : '—',
      row.closed ? pct(row.netR) : '—',
      row.closed ? `${(row.netR / row.closed).toFixed(2)}R` : '—',
    ];
    const makeRow = (label, values, best) => {
      const row = document.createElement('tr');
      row.classList.toggle('is-best', best);
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = label;
      row.append(heading);
      for (const value of values) row.insertCell().textContent = value;
      return row;
    };
    const taipei = new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const covered = result.products.filter(product => !product.reason);
    reviewStatus.textContent = `已納入 ${covered.length}／${result.products.length} 個商品 · 智慧輪動：全部 12 套 · ${result.products.length - covered.length} 個商品缺資料或暖機不足`;
    $('rp-review-coverage-title').textContent = `查看商品資料涵蓋範圍（${covered.length}／${result.products.length}）`;
    $('rp-review-products').replaceChildren(...result.products.map(product => {
      const dates = Number.isFinite(product.first) ? `${taipei.format(product.first * 1000)} ～ ${taipei.format(product.last * 1000)}` : '';
      const from = product.strategyStart > product.first && product.strategyStart <= product.last
        ? `；可評估起點 ${taipei.format(product.strategyStart * 1000)}` : '';
      const coverage = [product.source, dates + from, product.reason].filter(Boolean).join(' · ');
      return makeRow(product.pair, [coverage, product.reason ? '—' : `${product.wins}／${product.closed}`,
        product.closed ? `${(100 * product.wins / product.closed).toFixed(1)}%` : '—',
        product.closed ? pct(product.netR) : '—'], false);
    }));
    $('rp-review-plans').replaceChildren(...result.products.map(product => {
      const plan = product.closingPlan;
      if (!plan) return makeRow(product.pair, [product.reason || (product.selectedDay ? '無合格方案' : '結束日無 K 棒'),
        '—', '—', '—', '—', '—'], false);
      const precision = digitsOf(product.pair);
      const prices = key => plan.signals.map(signal => signal[key].toFixed(precision)).join('／') || '—';
      const detail = plan.signals.map(signal => `${signal.type === 'market' ? '市價' : '掛單'}${signal.dir === 'buy' ? '做多' : '做空'}`).join('／') || '無有效訊號';
      return makeRow(product.pair, [`方案${rotationStrategyLabels[plan.id]} · 1:${plan.rr} · ${detail} · ${taipei.format(plan.cutoff * 1000)}`,
        `${(100 * plan.stats.wins / plan.stats.closed).toFixed(1)}%（${plan.stats.closed} 筆）`,
        pct(plan.stats.netR), prices('entry'), prices('sl'), prices('tp')], false);
    }));
    const auto = result.auto;
    const notes = [auto.closed ? `自動倍率 ${pct(auto.netR)}（${auto.wins} 勝／${auto.closed} 筆已平倉，合併勝率 ${(100 * auto.wins / auto.closed).toFixed(1)}%，最大回撤 ${auto.drawdownR.toFixed(2)}%）` : '自動倍率在此區間沒有已平倉交易'];
    if (auto.open) notes.push(`期末 ${auto.open} 筆未平倉`);
    if (bestSession) notes.push(`最高報酬時段 ${timeLabel(bestSession.slot)}（${pct(bestSession.netR)}）`);
    if (bestWinHour) notes.push(`最高勝率時段 ${timeLabel(bestWinHour.slot)}（${(100 * bestWinHour.wins / bestWinHour.closed).toFixed(1)}%，${bestWinHour.closed} 筆）`);
    if (bestRatio) notes.push(`最高報酬固定倍率 1:${bestRatio.rr}（${pct(bestRatio.netR)}）`);
    $('rp-review-summary').textContent = notes.join(' · ');
    $('rp-review-sessions').replaceChildren(...result.sessions.map(row =>
      makeRow(timeLabel(row.slot), metrics(row), row === bestSession)));
    $('rp-review-ratios').replaceChildren(...result.fixed.map(row => {
      const session = bestOf(row.sessions);
      return makeRow(`1:${row.rr}`, [...metrics(row), row.closed ? `${row.drawdownR.toFixed(2)}%` : '—',
        session ? `${timeLabel(session.slot)}（${pct(session.netR)}）` : '—'], row === bestRatio);
    }));
    reviewOutput.hidden = false;
  }

  reviewForm.addEventListener('submit', event => {
    event.preventDefault();
    if (reviewWorker || !reviewForm.reportValidity()) return;
    const start = Date.parse(`${reviewStart.value}T00:00:00+08:00`) / 1000;
    const end = Date.parse(`${reviewEnd.value}T00:00:00+08:00`) / 1000 + 86400;
    reviewOutput.hidden = true;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > 90 * 86400) {
      reviewStatus.textContent = '請選擇 1 到 90 天的日期區間。';
      return;
    }
    const pairs = [...pairEl.options].map(option => option.value).filter(Boolean);
    let style = 'steady';
    let token;
    let live = false;
    try {
      style = localStorage.getItem('fx_rotation_style_v1') || style;
      token = localStorage.getItem('fx_oanda_token')?.trim();
      live = localStorage.getItem('fx_oanda_env') === 'live';
    } catch { /* Storage may be unavailable. */ }
    reviewStatus.textContent = `正在載入與回顧 ${pairs.length} 個商品…`;
    reviewRun.disabled = reviewStart.disabled = reviewEnd.disabled = true;
    function finish(error, result) {
      reviewWorker?.terminate();
      reviewWorker = null;
      reviewRun.disabled = reviewStart.disabled = reviewEnd.disabled = false;
      if (error) reviewStatus.textContent = error;
      else renderReplayReview(result);
    }
    try {
      reviewWorker = new Worker('./replay-rotation-worker.js?v=20261205hourly');
      reviewWorker.onmessage = ({ data }) => {
        if (data.progress) {
          reviewStatus.textContent = `已處理 ${data.progress.done}／${data.progress.total} 個商品…`;
          return;
        }
        finish(data.error, data.result);
      };
      reviewWorker.onerror = () => finish('回顧計算中斷，請再試一次。');
      reviewWorker.postMessage({ id: 'review', review: {
        pairs, start, end, style, archivePairs: [...ARCHIVE_PAIRS], token, live,
      } });
    } catch {
      finish('無法啟動回顧計算，請重新整理後再試。');
    }
  });

  // Bottom Drawer Tabs
  for (const tab of tabBtns) {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      for (const b of tabBtns) {
        b.classList.toggle('is-active', b === tab);
        b.setAttribute('aria-selected', String(b === tab));
      }
      for (const pane of tabPanes) {
        const active = pane.dataset.pane === target;
        pane.hidden = !active;
        pane.classList.toggle('is-active', active);
      }
      if (drawerEl.classList.contains('is-collapsed')) {
        drawerEl.classList.remove('is-collapsed');
        drawerToggleBtn.textContent = '▾';
        setTimeout(resizeOverlay, 180);
      }
      if (target === 'rotation') refreshReplayRotation();
    });
  }
  drawerToggleBtn.addEventListener('click', () => {
    const collapsed = drawerEl.classList.toggle('is-collapsed');
    drawerToggleBtn.textContent = collapsed ? '▴' : '▾';
    if (!collapsed) refreshReplayRotation();
    setTimeout(resizeOverlay, 180);
  });

  // Keyboard Shortcuts
  document.addEventListener('keydown', (ev) => {
    if (dateDialog.open || reviewDialog.open) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (ev.code === 'Space') {
      if (document.activeElement === dateJumpBtn || document.activeElement === reviewOpen) return;
      ev.preventDefault();
      togglePlay();
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      stopPlay();
      stepReplayBy(1);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      stopPlay();
      stepReplayBy(-1);
    } else if (ev.key === 'j' || ev.key === 'J') {
      setTool(state.tool === 'scissors' ? 'cursor' : 'scissors');
    } else if (ev.key === 'Escape') {
      setTool('cursor');
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      if (state.drawings.pop()) redrawOverlay();
    }
  });

  // Bootstrap from URL query & saved theme
  function init() {
    let savedTheme = 'dark';
    try {
      const t = localStorage.getItem('fx_replay_theme_v1');
      if (t === 'light' || t === 'dark') savedTheme = t;
      const savedRr = Number(localStorage.getItem('fx_target_rr_v1'));
      if ([1, 1.5, 2, 3].includes(savedRr)) {
        state.rrRatio = savedRr;
        for (const c of rrChips) c.classList.toggle('is-active', Number(c.dataset.rr) === savedRr);
      }
    } catch {}
    applyTheme(savedTheme);

    const qs = new URLSearchParams(window.location.search);
    const requestedPair = qs.get('pair');
    const qPair = requestedPair === 'XXNG/USD' ? 'XNG/USD' : requestedPair;
    const qTf = qs.get('interval');
    const qSource = qs.get('source');
    if ([...pairEl.options].some(option => option.value === qPair)) {
      state.pair = qPair;
      pairEl.value = qPair;
    }
    if (Object.hasOwn(INTERVAL_META, qTf)) {
      state.interval = qTf;
      for (const b of tfBtns) b.classList.toggle('is-active', b.dataset.tf === qTf);
    }
    if ([...sourceEl.options].some((option) => option.value === qSource)) {
      preferredSource = qSource;
    }
    resizeOverlay();
    void loadHistoryData();
  }

  init();
})();
