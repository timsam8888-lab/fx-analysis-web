import { alignLegs, pairTemplates, pairOutcome, bookTemplates, bookOutcome, walkForwardSignals } from './replay-advanced.mjs?v=2';

export const DAY = 86400;
export const STEP = 300;
export const PRODUCTS = {
  XAUUSD: { label: 'XAU/USD', group: 'metals', units: 100 },
  XAGUSD: { label: 'XAG/USD', group: 'metals', units: 5000 },
  BRUSD: { label: 'BR/USD', group: 'energy', units: 1000 },
  XTIUSD: { label: 'XTI/USD', group: 'energy', units: 1000 },
  XNGUSD: { label: 'XNG/USD', group: 'energy', units: 10000 },
  BTCUSD: { label: 'BTC/USD', group: 'btc', units: 1 },
  XAUXAG: { label: '黃金／白銀雙腿', group: 'pairs', legs: ['XAUUSD', 'XAGUSD'] },
  XTIBR: { label: 'WTI／布蘭特雙腿', group: 'pairs', legs: ['XTIUSD', 'BRUSD'] },
};

const strategy = (name, groups, detail, source) => ({ name, groups, detail, url: 'https://github.com/' + source });
export const STRATEGIES = {
  pull: strategy('均線趨勢回踩再突破', ['metals'], 'EMA14／18／24 同向，先回踩 EMA18 再突破回踩 K 棒。', 'ilahuerta-IA/backtrader-pullback-window-xauusd'),
  range: strategy('20 根區間突破', ['metals'], '突破前 20 根高低，EMA20／50 同向，止損依 ATR。', 'NziCode/mt5-trading-bots'),
  macd: strategy('MACD＋近期高低', ['metals'], 'MACD 穿越訊號線並位於 10 根區間的對應半側。', '3aLaee/xauusd-trading-bot'),
  goldRsi: strategy('EMA＋RSI＋隨機指標', ['metals'], 'EMA20／50 順勢，RSI7 與隨機指標達極值後交叉。', 'Sandyyy123/xauusd-scalper-research'),
  goldCross: strategy('EMA9／21＋結構止損', ['metals'], 'EMA9／21 交叉，RSI14 過濾，止損放近期擺盪點。', 'NziCode/mt5-trading-bots'),
  asia: strategy('亞洲箱突破＋趨勢', ['metals'], 'UTC 00–07 時建箱，07–12 時收盤突破且 EMA20／50 同向，箱體中點止損。', 'Akinchan-Jain-7/XAUUSD_AsianRangeBreakoutStrategy'),
  reentry: strategy('首四小時假突破', ['metals'], '紐約當天首四小時建箱，收盤出箱後又收回時反向做，止損放突破極值。', 'strattest/first-4h-candle-reentry'),
  retest: strategy('箱體突破回踩', ['metals'], '前 24 根箱體，突破後 12 根內回踩同向收盤，初始止損至少 1.8 ATR。', 'WEDlD57/xagusd-silver-bot'),
  fvg: strategy('H1 順勢 FVG 限價', ['metals'], 'H1 EMA 同向且三根價格缺口夠寬，掛缺口內側，10 根未成交撤單。', 'foeed/FvgGold-EA'),
  sweep: strategy('掃亞洲箱＋吞噬', ['energy'], 'UTC 亞洲箱掃價後兩小時內等吞噬收盤，止損放掃價極值外。以已收盤 M5 偵測。', 'SubashMourougayane/hand-of-midas'),
  sma: strategy('SMA10／30 交叉', ['energy'], '兩條均線交叉做多空，初始停損 1.5 ATR。', 'NicholasTanWeiHong/backtrader-with-brent-futures'),
  oilRsi: strategy('RSI30／70 回歸', ['energy'], 'RSI14 自極端穿回時進場，初始停損 1.5 ATR。', 'NicholasTanWeiHong/backtrader-with-brent-futures'),
  crows: strategy('三根同色反轉', ['energy'], '連續三根同色 K 棒後做反向，初始停損 1.5 ATR。', 'NicholasTanWeiHong/backtrader-with-brent-futures'),
  vwap: strategy('VWAP 耗竭回歸', ['energy'], '偏離日內 VWAP 2 ATR、成交量高於均量且出現反向 K 棒。', 'squesalman/meanreversion'),
  opening: strategy('首小時突破', ['energy'], 'UTC 07–08 時建箱，08–16 時收盤突破，波動停損。', 'LinusWeigand/ttf-natural-gas-intraday-breakout-strategy'),
  oilEma: strategy('EMA10／30 交叉', ['energy'], 'EMA10／30 交叉做多空，初始停損 1.5 ATR。', 'daghmouminouri-ctrl/micro-wti-ema-backtesting'),
  zrev: strategy('Z 分數均值回歸', ['energy'], '收盤自 ±2 個標準差穿回，初始停損 1.5 ATR。', 'mehdievaltimes/Commodity-Price-Signal-Backtester'),
  btcRsi: strategy('短週期 RSI 極值', ['btc'], 'RSI7 進入 20／80 極值時反向，初始停損 1.5%。', 'jiangkaili/binance-trader-bot'),
  btcBand: strategy('布林帶＋RSI＋EMA', ['btc'], '布林外帶、RSI 35／65 與 EMA50 方向同時成立，初始停損 0.8%。', 'NziCode/mt5-trading-bots'),
  cluc: strategy('Cluc 布林超跌', ['btc'], '跌至布林下軌的 98.5% 以下、低於 EMA50，委託條件含成交量，原型只做多。', 'freqtrade/freqtrade-strategies'),
  cofi: strategy('CofiBit 隨機動能', ['btc'], '開盤低於低價 EMA5、低位 Stochastic 交叉且 ADX 大於 25，原型只做多。', 'freqtrade/freqtrade-strategies'),
  umacd: strategy('UniversalMACD 比率', ['btc'], 'EMA12／26 的比率進入原版買入區，原型只做多。', 'freqtrade/freqtrade-strategies'),
  pairRatio: strategy('固定名目比價差', ['pairs'], '兩腿等名目金額，5 分 K 對齊後，以滾動 Z 分數穿越 2 觸發。', 'adebove/WTI-BRENT-Spread-Trading'),
  pairHedge: strategy('滾動避險比價差', ['pairs'], '使用訊號前 96 根 K 線的 OLS 避險比，入場後固定兩腿比率。', 'Arpityadav4/Gold-Silver-Futures-Pairs-Trading-Risk-Managed-Backtesting-System'),
  bookImbalance: strategy('BTC 委託簿買賣量失衡', ['btc'], '需同一來源 BTC/USD 歷史最佳買賣價和掛單量。每五分鐘檢查，按報價方向試算成交。', 'hummingbot/hummingbot'),
  walkMl: strategy('逐日更新的機器學習', ['metals', 'energy', 'btc'], '邏輯迴歸使用過去報酬與波動，日線換日只用已知標籤重訓。', 'octopus444/technical-trading-rules-based-strategies-btc'),
  contra: strategy('短均線逆向', ['btc'], '以 SMA7／10 與 1% 帶寬確認偏離，再做逆向。', 'octopus444/technical-trading-rules-based-strategies-btc'),
};

const crossUp = (a, b, c, d) => a <= b && c > d;
const crossDown = (a, b, c, d) => crossUp(b, a, d, c);
const sum = values => values.reduce((total, x) => total + x, 0);
const avg = values => sum(values) / values.length;
const ema = (current, value, period) => current == null ? value : current + (value - current) * 2 / (period + 1);
const wilder = (current, value, period) => current == null ? value : current + (value - current) / period;
const nyClock = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });

export function normalizeRows(input, end = Infinity) {
  const clean = new Map();
  for (const row of input) {
    const [t, o, h, l, c, v] = row;
    if (Number.isInteger(t) && t % STEP === 0 && t + STEP <= end &&
        [o, h, l, c].every(n => Number.isFinite(n) && n > 0) &&
        h >= Math.max(o, c) && l <= Math.min(o, c)) {
      clean.set(t, [t, o, h, l, c, Number.isFinite(v) && v > 0 ? v : 0]);
    }
  }
  return [...clean.values()].sort((a, b) => a[0] - b[0]);
}

function updateBox(box, h, l) {
  box.high = Math.max(box.high, h);
  box.low = Math.min(box.low, l);
  box.count++;
}
const newBox = () => ({ high: -Infinity, low: Infinity, count: 0, side: 0, extreme: null });
const top = bars => Math.max(...bars.map(b => b[2]));
const bottom = bars => Math.min(...bars.map(b => b[3]));

function buildSignals(bars, ids) {
  const signals = [];
  const e = {}, features = {};
  const periods = [9, 10, 12, 14, 18, 20, 21, 24, 26, 30, 50];
  let atr, pdi, mdi, adx, gain7, loss7, gain14, loss14, lowEma;
  let bucket, hourBars = [], h20, h50;
  let dayKey, nyKey, nyHour, lastHour, asia, ny, opening, sessionVol, sessionValue;
  let swept, retest;
  const stoch = [];
  for (let i = 0; i < bars.length; i++) {
    const [t, o, h, l, c, volume] = bars[i];
    const prev = bars[i - 1] ?? bars[i];
    const [, po, ph, pl, pc] = prev;
    const old = { ...features, e: { ...e } };
    for (const length of periods) e[length] = ema(e[length], c, length);
    const macd = e[12] - e[26];
    features.macdLine = ema(features.macdLine, macd, 9);
    features.macd = macd - features.macdLine;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    atr = wilder(atr, tr, 14);
    const up = h - ph;
    const down = pl - l;
    pdi = wilder(pdi, up > down ? Math.max(up, 0) : 0, 14);
    mdi = wilder(mdi, down > up ? Math.max(down, 0) : 0, 14);
    adx = wilder(adx, pdi + mdi ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0, 14);
    gain7 = wilder(gain7, Math.max(0, c - pc), 7);
    loss7 = wilder(loss7, Math.max(0, pc - c), 7);
    gain14 = wilder(gain14, Math.max(0, c - pc), 14);
    loss14 = wilder(loss14, Math.max(0, pc - c), 14);
    features.rsi = gain7 + loss7 ? 100 * gain7 / (gain7 + loss7) : 50;
    features.rsi14 = gain14 + loss14 ? 100 * gain14 / (gain14 + loss14) : 50;
    lowEma = ema(lowEma, l, 5);
    const utcBucket = Math.floor(t / 3600);
    if (utcBucket !== bucket) {
      if (hourBars.length === 12) {
        h20 = ema(h20, pc, 20);
        h50 = ema(h50, pc, 50);
      }
      bucket = utcBucket;
      hourBars = [];
    }
    hourBars.push(t);
    const day = Math.floor(t / DAY);
    const hour = utcBucket % 24;
    if (day !== dayKey) {
      dayKey = day;
      asia = newBox();
      opening = newBox();
      sessionVol = 0;
      sessionValue = 0;
      swept = null;
    }
    sessionVol += volume;
    sessionValue += (h + l + c) / 3 * volume;
    if (hour < 7) updateBox(asia, h, l);
    if (hour === 7) updateBox(opening, h, l);
    if (utcBucket !== lastHour) {
      const parts = nyClock.formatToParts(t * 1000);
      const datePart = parts.find(part => part.type === 'day').value;
      const hourPart = parts.find(part => part.type === 'hour').value;
      if (datePart !== nyKey) ny = newBox();
      nyKey = datePart;
      nyHour = Number(hourPart);
      lastHour = utcBucket;
    }
    if (nyHour < 4) updateBox(ny, h, l);
    const kBars = bars.slice(Math.max(0, i - 4), i + 1);
    const kRange = top(kBars) - bottom(kBars);
    features.k = kRange ? 100 * (c - bottom(kBars)) / kRange : 50;
    stoch.push(features.k);
    if (stoch.length > 3) stoch.shift();
    features.d = avg(stoch);
    if (i < 60 || !atr) continue;
    const closes = bars.slice(i - 29, i + 1).map(b => b[4]);
    const center = avg(closes.slice(-20));
    const deviation = Math.sqrt(avg(closes.slice(-20).map(n => (n - center) ** 2)));
    features.z = deviation ? (c - center) / deviation : 0;
    features.sma = avg(closes.slice(-10)) - avg(closes);
    features.bias = avg(closes.slice(-7)) / avg(closes.slice(-10)) - 1;
    features.umacd = e[12] / e[26] - 1;
    const trend = Math.sign(e[20] - e[50]);
    const slowTrend = Math.sign((h20 ?? 0) - (h50 ?? 0));
    const prior = bars.slice(i - 24, i);
    const h20bar = top(prior.slice(-20));
    const l20bar = bottom(prior.slice(-20));
    const recentVolumes = avg(prior.map(b => b[5]));
    const emit = (id, side, stop = c - side * 1.5 * atr, limit) => {
      const anchor = limit ?? c;
      if (side && Number.isFinite(stop) && (anchor - stop) * side > 0) {
        signals.push({ id, i, side, stop, limit });
      }
    };

    for (const id of ids) {
      switch (id) {
        case 'pull': {
          const side = e[14] > e[18] && e[18] > e[24] && pl <= old.e[18] && c > ph ? 1
            : e[14] < e[18] && e[18] < e[24] && ph >= old.e[18] && c < pl ? -1 : 0;
          if (side) emit(id, side, c - side * 2.5 * atr);
          break;
        }
        case 'range':
          if (c > h20bar && trend > 0 || c < l20bar && trend < 0) emit(id, trend, c - trend * atr);
          break;
        case 'macd': {
          const mid = (top(prior.slice(-10)) + bottom(prior.slice(-10))) / 2;
          if (old.macd <= 0 && features.macd > 0 && c >= mid) emit(id, 1);
          if (old.macd >= 0 && features.macd < 0 && c <= mid) emit(id, -1);
          break;
        }
        case 'goldRsi':
          if (trend > 0 && features.rsi < 35 && features.k < 30 && crossUp(old.k, old.d, features.k, features.d)) emit(id, 1, c - atr);
          if (trend < 0 && features.rsi > 65 && features.k > 70 && crossDown(old.k, old.d, features.k, features.d)) emit(id, -1, c + atr);
          break;
        case 'goldCross':
          if (crossUp(old.e[9], old.e[21], e[9], e[21]) && features.rsi14 < 70) emit(id, 1, Math.min(l, bottom(prior.slice(-10))) - 0.1 * atr);
          if (crossDown(old.e[9], old.e[21], e[9], e[21]) && features.rsi14 > 30) emit(id, -1, Math.max(h, top(prior.slice(-10))) + 0.1 * atr);
          break;
        case 'asia':
          if (hour >= 7 && hour < 12 && asia.count >= 48) {
            const mid = (asia.low + asia.high) / 2;
            if (trend > 0 && pc <= asia.high && c > asia.high) emit(id, 1, mid);
            if (trend < 0 && pc >= asia.low && c < asia.low) emit(id, -1, mid);
          }
          break;
        case 'reentry':
          if (nyHour >= 4 && ny.count >= 40) {
            if (c > ny.high) {
              ny.extreme = ny.side === -1 ? Math.max(ny.extreme, h) : h;
              ny.side = -1;
            } else if (c < ny.low) {
              ny.extreme = ny.side === 1 ? Math.min(ny.extreme, l) : l;
              ny.side = 1;
            } else if (ny.side) {
              emit(id, ny.side, ny.extreme);
              ny.side = 0;
            }
          }
          break;
        case 'retest':
          if (retest && (i > retest.i + 12 || retest.side !== trend)) retest = null;
          if (retest) {
            const { side, boundary } = retest;
            const touched = side > 0 ? l <= boundary && c > boundary && c > o : h >= boundary && c < boundary && c < o;
            if (touched) {
              const stop = side > 0 ? Math.min(l, c - 1.8 * atr) : Math.max(h, c + 1.8 * atr);
              emit(id, side, stop);
              retest = null;
            }
          }
          if (!retest && trend && (top(prior) - bottom(prior)) <= 8 * atr) {
            const boundary = trend > 0 ? top(prior) : bottom(prior);
            if ((c - boundary) * trend > 0.12 * atr) retest = { i, side: trend, boundary };
          }
          break;
        case 'fvg': {
          const [, , twoHigh, twoLow] = bars[i - 2];
          if (slowTrend === 1 && l - twoHigh > 0.2 * atr && pc > po) {
            emit(id, 1, twoHigh - 0.15 * atr, twoHigh + (l - twoHigh) / 2);
          }
          if (slowTrend === -1 && twoLow - h > 0.2 * atr && pc < po) {
            emit(id, -1, twoLow + 0.15 * atr, h + (twoLow - h) / 2);
          }
          break;
        }
        case 'sweep':
          if (hour >= 7 && hour < 13 && asia.count >= 48) {
            if (l < asia.low - 0.15 * atr && c > asia.low) swept = { i, side: 1, stop: l - 0.15 * atr };
            else if (h > asia.high + 0.15 * atr && c < asia.high) swept = { i, side: -1, stop: h + 0.15 * atr };
            if (swept && i - swept.i <= 24) {
              const engulf = swept.side > 0 ? pc < po && o <= pc && c > po : pc > po && o >= pc && c < po;
              if (engulf) {
                emit(id, swept.side, swept.stop);
                swept = null;
              }
            }
          }
          break;
        case 'sma':
          if (old.sma <= 0 && features.sma > 0) emit(id, 1);
          if (old.sma >= 0 && features.sma < 0) emit(id, -1);
          break;
        case 'oilRsi':
          if (old.rsi14 < 30 && features.rsi14 >= 30) emit(id, 1);
          if (old.rsi14 > 70 && features.rsi14 <= 70) emit(id, -1);
          break;
        case 'crows': {
          const same = prior.slice(-2).concat([bars[i]]);
          if (same.every(b => b[4] < b[1]) && bars[i - 3][4] >= bars[i - 3][1]) emit(id, 1);
          if (same.every(b => b[4] > b[1]) && bars[i - 3][4] <= bars[i - 3][1]) emit(id, -1);
          break;
        }
        case 'vwap':
          if (sessionVol && recentVolumes && volume >= recentVolumes * 1.25) {
            const mid = sessionValue / sessionVol;
            if (c < mid - 2 * atr && c > o) emit(id, 1);
            if (c > mid + 2 * atr && c < o) emit(id, -1);
          }
          break;
        case 'opening':
          if (hour >= 8 && hour < 16 && opening.count >= 9) {
            if (pc <= opening.high && c > opening.high) emit(id, 1);
            if (pc >= opening.low && c < opening.low) emit(id, -1);
          }
          break;
        case 'oilEma':
          if (crossUp(old.e[10], old.e[30], e[10], e[30])) emit(id, 1);
          if (crossDown(old.e[10], old.e[30], e[10], e[30])) emit(id, -1);
          break;
        case 'zrev':
          if (old.z < -2 && features.z >= -2) emit(id, 1);
          if (old.z > 2 && features.z <= 2) emit(id, -1);
          break;
        case 'btcRsi':
          if (old.rsi >= 20 && features.rsi < 20) emit(id, 1, c * 0.985);
          if (old.rsi <= 80 && features.rsi > 80) emit(id, -1, c * 1.015);
          break;
        case 'btcBand':
          if (features.z <= -2 && features.rsi14 < 35 && trend > 0) emit(id, 1, c * 0.992);
          if (features.z >= 2 && features.rsi14 > 65 && trend < 0) emit(id, -1, c * 1.008);
          break;
        case 'cluc':
          if (c < e[50] && c < (center - 2 * deviation) * 0.985 && recentVolumes && volume < 20 * recentVolumes) emit(id, 1, c * 0.95);
          break;
        case 'cofi':
          if (o < lowEma && crossUp(old.k, old.d, features.k, features.d) && features.k < 25 && features.d < 25 && adx > 25) emit(id, 1);
          break;
        case 'umacd':
          if (features.umacd >= -0.01416 && features.umacd <= -0.01176 && !(old.umacd >= -0.01416 && old.umacd <= -0.01176)) emit(id, 1);
          break;
        case 'contra':
          if (old.bias >= -0.01 && features.bias < -0.01) emit(id, 1);
          if (old.bias <= 0.01 && features.bias > 0.01) emit(id, -1);
          break;
      }
    }
  }
  return signals;
}

function fillSignal(bars, signal) {
  const { i, side, limit } = signal;
  const first = i + 1;
  const expiry = bars[i][0] + STEP * 11;
  if (limit == null) {
    if (bars[first]?.[0] === bars[i][0] + STEP) return { j: first, price: bars[first][1], atOpen: true };
    return null;
  }
  for (let j = first; j < bars.length && bars[j][0] < expiry; j++) {
    const [time, open, high, low] = bars[j];
    if (j === first && time !== bars[i][0] + STEP || j > first && time - bars[j - 1][0] !== STEP) {
      return { until: time };
    }
    if (side > 0 ? open <= limit : open >= limit) return { j, price: open, atOpen: true };
    if (side > 0 ? low <= limit : high >= limit) return { j, price: limit, atOpen: false };
  }
  return { until: expiry };
}

function outcome(bars, signal, fill, rr, priceFee, slipRate) {
  if (!fill || fill.j == null) return fill?.until ? { until: fill.until, filled: false } : null;
  const { side, stop } = signal;
  const { j, price, atOpen } = fill;
  const risk = (price - stop) * side;
  if (risk <= price * 1e-10) return null;
  const target = price + side * risk * rr;
  const expires = bars[j][0] + STEP * 48;
  for (let k = j; k < bars.length; k++) {
    const [time, open, high, low] = bars[k];
    let exit;
    if (k > j && (side > 0 ? open <= stop : open >= stop)) exit = open;
    else if (k > j && (side > 0 ? open >= target : open <= target)) exit = target;
    else if (time >= expires) exit = open;
    else if (side > 0 ? low <= stop : high >= stop) exit = stop;
    else if ((k > j || atOpen) && (side > 0 ? high >= target : low <= target)) exit = target;
    if (exit != null) {
      const cost = priceFee + (price + exit) / 2 * slipRate;
      return { until: time + STEP, filled: true, r: ((exit - price) * side - cost) / risk };
    }
  }
  return { until: Infinity, filled: true };
}

function windowMetrics(events, startIndex, mask) {
  let net = 0, topEquity = 0, dd = 0, trades = 0, wins = 0, active = 0;
  let free = -Infinity;
  for (let i = startIndex; i < events.length;) {
    const { time, orders } = events[i++];
    if (time < free) continue;
    let order;
    let side;
    for (const candidate of orders) {
      if (!(candidate.bit & mask)) continue;
      if (side != null && candidate.side !== side) {
        order = null;
        break;
      }
      side = candidate.side;
      order ??= candidate;
    }
    if (!order) continue;
    free = order.until;
    if (!order.filled) continue;
    if (order.r == null) {
      active++;
      continue;
    }
    trades++;
    if (order.r > 0) wins++;
    net += order.r;
    topEquity = Math.max(topEquity, net);
    dd = Math.max(dd, topEquity - net);
    while (i < events.length && events[i].time < free) i++;
  }
  return { net, dd, trades, wins, active };
}

const round = x => Math.round(x * 1e6) / 1e6;
const winRate = x => x.trades ? x.wins / x.trades : 0;
const compare = (a, b) => round(b.net) - round(a.net) || round(a.dd) - round(b.dd) ||
  winRate(b) - winRate(a) || b.trades - a.trades || a.count - b.count || a.mask - b.mask || a.rr - b.rr;

function groupEvents(orders) {
  orders.sort((a, b) => a.time - b.time || a.bit - b.bit);
  const events = [];
  for (const order of orders) {
    if (!order) continue;
    if (events.at(-1)?.time !== order.time) events.push({ time: order.time, orders: [] });
    events.at(-1).orders.push(order);
  }
  return events;
}

function shapeEvents(bars, templates, rr, fee, slip) {
  return templates.flatMap(({ signal, fill, bit }) => {
    const result = outcome(bars, signal, fill, rr, fee, slip);
    return result ? [{ ...result, time: bars[signal.i][0] + STEP, bit, side: signal.side }] : [];
  });
}

export function analyzeCombos({ symbol, rows, selected, ratios, end, minTrades = 3, commission = 6, slippage = 1, book = {} }) {
  const product = PRODUCTS[symbol];
  const ids = Object.keys(STRATEGIES).filter(id => selected.includes(id) && STRATEGIES[id].groups.includes(product.group));
  if (!ids.length) return null;
  const joint = product.legs && alignLegs(...rows.map(leg => normalizeRows(leg, end)));
  const bars = joint ? joint.map(([left]) => left) : normalizeRows(rows, end);
  const bookBit = ids.includes('bookImbalance') ? 1 << ids.indexOf('bookImbalance') : 0;
  let completeBookFrom = end;
  if (bookBit) {
    while (book[completeBookFrom - STEP]?.[0][0] <= completeBookFrom - STEP + 30 &&
           book[completeBookFrom - STEP]?.[1][0] >= completeBookFrom - 30) completeBookFrom -= STEP;
  }
  const first = bars[0]?.[0];
  const last = bars.at(-1)?.[0];
  const grace = product.group === 'btc' ? 3 * STEP : 70 * 3600;
  const eligible = [];
  for (let days = 1; days <= 20; days++) {
    const start = end - DAY * days;
    // Allow weekend opens inside the three preceding warm-up days. Require actual pre-window bars.
    if (first <= start && bars.some((bar, i) => i >= 60 && bar[0] <= start) && last >= end - grace) eligible.push(days);
  }
  const result = { symbol, ids, first, last, periods: Array(20).fill(null), combined: [], bookDays: bookBit ? Math.max(0, Math.floor((end - completeBookFrom) / DAY)) : null };
  if (!eligible.length) return result;

  const masks = Array.from({ length: 2 ** ids.length - 1 }, (_, i) => ({
    mask: i + 1, count: (i + 1).toString(2).replace(/0/g, '').length,
  }));
  const fee = product.units ? commission / product.units : 0;
  const slip = slippage / 10000;
  const normalSignals = joint ? [] : buildSignals(bars, ids.filter(id => id !== 'bookImbalance' && id !== 'walkMl'));
  if (ids.includes('walkMl')) normalSignals.push(...walkForwardSignals(bars, fee / bars[0][4] + slip));
  const templates = normalSignals.map(signal => ({
    signal, fill: fillSignal(bars, signal), bit: 1 << ids.indexOf(signal.id),
  }));
  const bookOrders = bookBit && result.bookDays > 0 ? bookTemplates(book, bars, bookBit) : [];
  const pairOrders = joint ? pairTemplates(joint, ids) : [];
  const legUnits = product.legs?.map(leg => PRODUCTS[leg].units);
  for (const days of eligible) result.periods[days - 1] = [];
  const combined = new Map();
  for (const rr of ratios) {
    const events = groupEvents([
      ...shapeEvents(bars, templates, rr, fee, slip),
      ...bookOrders.map(({ time, bit, side, ...quote }) => ({ ...bookOutcome({ time, side, ...quote }, rr, fee, slip), time, bit, side })),
      ...pairOrders.map(({ time, bit, side, ...order }) => ({ ...pairOutcome({ time, side, ...order }, rr, commission, slip, legUnits), time, bit, side })),
    ]);
    for (const days of eligible) {
      const start = events.findIndex(event => event.time >= end - DAY * days);
      if (start < 0) continue;
      const rankings = result.periods[days - 1];
      for (const { mask, count } of masks) {
        if (mask & bookBit && days > result.bookDays) continue;
        const metrics = windowMetrics(events, start, mask);
        if (metrics.trades >= minTrades) rankings.push({ ...metrics, mask, count, rr });
      }
    }
  }
  for (const rankings of result.periods) {
    if (!rankings?.length) continue;
    rankings.sort(compare);
    rankings.forEach((row, i) => {
      const key = row.mask + ':' + row.rr;
      const total = combined.get(key) ?? { mask: row.mask, count: row.count, rr: row.rr, score: 0, good: 0, ranked: 0, meanNet: 0, maxDD: 0 };
      total.score += (rankings.length - i) / rankings.length;
      total.good += row.net > 0 ? 1 : 0;
      total.ranked++;
      total.meanNet += row.net;
      total.maxDD = Math.max(total.maxDD, row.dd);
      combined.set(key, total);
    });
  }
  result.combined = [...combined.values()].map(row => ({
    ...row, score: row.score * 100 / eligible.length, meanNet: row.meanNet / row.ranked,
  })).sort((a, b) => b.score - a.score || b.meanNet - a.meanNet || a.maxDD - b.maxDD || a.count - b.count);
  return result;
}
