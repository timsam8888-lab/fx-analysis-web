import fs from 'node:fs';
import path from 'node:path';
import {
  DAY, STEP, TZ_OFFSET_SEC,
  normalizeRows,
  parseMt5Csv,
  simulatePortfolio,
} from '../replay-audit-engine.mjs';

const FILE_ALIASES = {
  XAUUSD: [/xau/i, /gold/i],
  XAGUSD: [/xag/i, /silver/i],
  BRUSD:  [/xbr/i, /brent/i, /brusd/i, /ukoil/i],
  XTIUSD: [/xti/i, /wti/i, /usoil/i],
  XNGUSD: [/xng/i, /natgas/i, /ngas/i, /gas/i],
  BTCUSD: [/btc/i, /bitcoin/i],
};

const SYMBOLS = ['BRUSD', 'XAUUSD', 'XAGUSD', 'XTIUSD', 'XNGUSD', 'BTCUSD'];
const NON_BTC_SYMBOLS = ['BRUSD', 'XAUUSD', 'XAGUSD', 'XTIUSD', 'XNGUSD'];
const PAIR_BY_SYM = {
  BRUSD: 'XBR/USD',
  XAUUSD: 'XAU/USD',
  XAGUSD: 'XAG/USD',
  XTIUSD: 'XTI/USD',
  XNGUSD: 'XNG/USD',
  BTCUSD: 'BTC/USD',
};
const DIGITS_BY_SYM = {
  BRUSD: 3, XAUUSD: 2, XAGUSD: 3, XTIUSD: 3, XNGUSD: 4, BTCUSD: 2,
};

// Pre-specified small HTF strategy suite (fixed before running on real data)
export const HTF_TIMEFRAMES = [
  { id: 'H1', tfSec: 3600, maxHoldMin: 48 * 60 },   // 48h (48 H1 bars)
  { id: 'H4', tfSec: 14400, maxHoldMin: 120 * 60 }, // 120h (30 H4 bars)
];

export const HTF_STRATEGIES = [
  {
    id: 'donchianBreak',
    name: 'Donchian 20 順勢突破',
    rr: 2.0,
    slAtrMult: 1.5,
    desc: '收盤突破前 20 根高低點且 EMA20/EMA50 同向；停損 1.5×ATR14，固定 1:2.0',
  },
  {
    id: 'emaPullback',
    name: 'EMA20 順勢回踩',
    rr: 2.0,
    slAtrMult: 1.5,
    desc: 'EMA20/50 同向且 EMA50 具 5 根斜率，盤中回踩 EMA20 後收盤站回順勢 K；停損 1.5×ATR14，固定 1:2.0',
  },
  {
    id: 'bbMeanRev',
    name: '布林極端均值回歸',
    rr: 1.5,
    slAtrMult: 1.5,
    desc: '非極端單邊（|EMA20-EMA50|/ATR14 < 1.5）下刺穿 BB(20,2) 且 RSI14 < 30 / > 70 出現反轉 K；停損 1.5×ATR14，固定 1:1.5',
  },
];

function parseArgs(argv) {
  const out = {
    csvDir: '',
    offset: 2,
    capital: 3000,
    warmup: 30,
    recent: 180,
    maxRiskPct: 1.0,
    feePer01: 0.60,
    slipBps: 1.0,
    m5MaxHoldMin: 240,
    dailyLossPct: 5.0,
    topN: 12,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i] || '';
    else if (a === '--offset') out.offset = Number(argv[++i]);
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--warmup') out.warmup = Number(argv[++i]);
    else if (a === '--recent') out.recent = Number(argv[++i]);
    else if (a === '--max-risk-pct') out.maxRiskPct = Number(argv[++i]);
    else if (a === '--fee') out.feePer01 = Number(argv[++i]);
    else if (a === '--slip') out.slipBps = Number(argv[++i]);
    else if (a === '--m5-max-hold') out.m5MaxHoldMin = Number(argv[++i]);
    else if (a === '--daily-loss') out.dailyLossPct = Number(argv[++i]);
    else if (a === '--top') out.topN = Math.max(5, Math.round(Number(argv[++i]) || 12));
  }
  return out;
}

const fmtIso = ts => new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
const fmtTw = ts => new Date((ts + TZ_OFFSET_SEC) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' TW';
const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtDd = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `-${v.toFixed(d)}%`);

function collectCsvFiles(rootDir) {
  const out = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && /\.(csv|txt)$/i.test(ent.name)) {
        out.push(path.relative(rootDir, full));
      }
    }
  }
  walk(rootDir);
  return out.sort();
}

function loadAllCsvBars(csvDir, offsetHours) {
  const allFiles = collectCsvFiles(csvDir);
  const barsBySym = new Map();
  const filesBySym = new Map();

  for (const sym of SYMBOLS) {
    const patterns = FILE_ALIASES[sym];
    const matched = allFiles.filter(rel => patterns.some(re => re.test(path.basename(rel))));
    if (!matched.length) throw new Error(`找不到 ${sym} 對應的 CSV/TXT 檔案於 ${csvDir}`);
    const combined = [];
    for (const file of matched) {
      const text = fs.readFileSync(path.join(csvDir, file), 'utf8');
      for (const row of parseMt5Csv(text, offsetHours)) combined.push(row);
    }
    barsBySym.set(sym, normalizeRows(combined));
    filesBySym.set(sym, matched);
  }
  return { barsBySym, filesBySym };
}

/**
 * Strictly causal M5 -> HTF (H1 / H4) bar resampling.
 * Every completed HTF bar records `entryIdx` = index of the VERY FIRST M5 bar
 * strictly after that HTF bucket closes (t >= bucket + tfSec), guaranteeing zero look-ahead.
 */
export function resampleM5ToHtf(m5Bars, tfSec) {
  const htf = [];
  if (!m5Bars.length) return htf;

  let curBucket = Math.floor(m5Bars[0][0] / tfSec) * tfSec;
  let o = m5Bars[0][1];
  let h = m5Bars[0][2];
  let l = m5Bars[0][3];
  let c = m5Bars[0][4];
  let v = m5Bars[0][5] || 0;
  let lastM5Time = m5Bars[0][0];

  for (let i = 1; i < m5Bars.length; i++) {
    const bar = m5Bars[i];
    const b = Math.floor(bar[0] / tfSec) * tfSec;
    if (b === curBucket) {
      if (bar[2] > h) h = bar[2];
      if (bar[3] < l) l = bar[3];
      c = bar[4];
      v += bar[5] || 0;
      lastM5Time = bar[0];
    } else {
      // Previous HTF bar is now closed; M5 bar `i` is the first causal bar at or after closeTime
      const gapSec = bar[0] - lastM5Time;
      htf.push({
        time: curBucket,
        closeTime: curBucket + tfSec,
        o, h, l, c, v,
        entryIdx: gapSec <= 72 * 3600 ? i : -1,
        entryTime: gapSec <= 72 * 3600 ? bar[0] : -1,
      });
      curBucket = b;
      o = bar[1];
      h = bar[2];
      l = bar[3];
      c = bar[4];
      v = bar[5] || 0;
      lastM5Time = bar[0];
    }
  }
  // Trailing incomplete bucket has no subsequent entry bar, so entryIdx = -1
  htf.push({
    time: curBucket,
    closeTime: curBucket + tfSec,
    o, h, l, c, v,
    entryIdx: -1,
    entryTime: -1,
  });
  return htf;
}

function calcEma(values, period) {
  const out = new Float64Array(values.length);
  out.fill(NaN);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function calcAtr(htf, period = 14) {
  const n = htf.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  if (n <= period) return out;
  const tr = new Float64Array(n);
  tr[0] = htf[0].h - htf[0].l;
  for (let i = 1; i < n; i++) {
    const pc = htf[i - 1].c;
    tr[i] = Math.max(htf[i].h - htf[i].l, Math.abs(htf[i].h - pc), Math.abs(htf[i].l - pc));
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let prev = sum / period;
  out[period] = prev;
  for (let i = period + 1; i < n; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

function calcRsi(closes, period = 14) {
  const n = closes.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  if (n <= period) return out;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/**
 * Generates strictly causal HTF signal maps keyed by M5 `entryTime`.
 */
export function buildHtfSignalMaps(m5Bars, tfId, tfSec) {
  const htf = resampleM5ToHtf(m5Bars, tfSec);
  const n = htf.length;
  const closes = new Float64Array(n);
  for (let i = 0; i < n; i++) closes[i] = htf[i].c;

  const ema20 = calcEma(closes, 20);
  const ema50 = calcEma(closes, 50);
  const atr14 = calcAtr(htf, 14);
  const rsi14 = calcRsi(closes, 14);

  const maps = {
    donchianBreak: new Map(),
    emaPullback: new Map(),
    bbMeanRev: new Map(),
  };

  for (let j = 55; j < n; j++) {
    const bar = htf[j];
    if (bar.entryIdx < 0) continue;

    const e20 = ema20[j];
    const e50 = ema50[j];
    const e50Prev5 = ema50[j - 5];
    const atr = atr14[j];
    const rsi = rsi14[j];
    if (!(Number.isFinite(e20) && Number.isFinite(e50) && Number.isFinite(atr) && atr > 0 && Number.isFinite(rsi))) {
      continue;
    }

    // 20-bar Donchian & Bollinger stats strictly over completed bars
    let prevHigh20 = -Infinity;
    let prevLow20 = Infinity;
    for (let k = j - 20; k < j; k++) {
      if (htf[k].h > prevHigh20) prevHigh20 = htf[k].h;
      if (htf[k].l < prevLow20) prevLow20 = htf[k].l;
    }

    let sum20 = 0;
    for (let k = j - 19; k <= j; k++) sum20 += closes[k];
    const mean20 = sum20 / 20;
    let var20 = 0;
    for (let k = j - 19; k <= j; k++) {
      const d = closes[k] - mean20;
      var20 += d * d;
    }
    const sd20 = Math.sqrt(var20 / 20);
    const bbUpper = mean20 + 2.0 * sd20;
    const bbLower = mean20 - 2.0 * sd20;

    const slDist = 1.5 * atr;
    const pushSig = (stratId, stratName, side) => {
      const sigId = `${tfId}_${stratId}`;
      maps[stratId].set(bar.entryTime, {
        id: sigId,
        i: bar.entryIdx - 1,
        side,
        stop: bar.c - side * slDist,
        entryIdx: bar.entryIdx,
        entryTime: bar.entryTime,
        stratName: `${tfId} ${stratName}`,
      });
    };

    // 1. Donchian 20 Breakout
    if (bar.c > prevHigh20 && e20 > e50) {
      pushSig('donchianBreak', 'Donchian 20 順勢突破', 1);
    } else if (bar.c < prevLow20 && e20 < e50) {
      pushSig('donchianBreak', 'Donchian 20 順勢突破', -1);
    }

    // 2. EMA20 Pullback
    if (e20 > e50 && Number.isFinite(e50Prev5) && e50 > e50Prev5 && bar.l <= e20 && bar.c > e20 && bar.c > bar.o) {
      pushSig('emaPullback', 'EMA20 順勢回踩', 1);
    } else if (e20 < e50 && Number.isFinite(e50Prev5) && e50 < e50Prev5 && bar.h >= e20 && bar.c < e20 && bar.c < bar.o) {
      pushSig('emaPullback', 'EMA20 順勢回踩', -1);
    }

    // 3. Bollinger Extreme Mean Reversion
    if (Math.abs(e20 - e50) / atr < 1.5 && sd20 > 0) {
      if (bar.l < bbLower && rsi < 30 && bar.c > bar.o) {
        pushSig('bbMeanRev', '布林極端均值回歸', 1);
      } else if (bar.h > bbUpper && rsi > 70 && bar.c < bar.o) {
        pushSig('bbMeanRev', '布林極端均值回歸', -1);
      }
    }
  }

  return { htfCount: n, maps };
}

function summarizeSkips(skips) {
  let minLot = 0, budget = 0, posCap = 0, other = 0;
  for (const s of skips) {
    if (s.category === '最小手數風險超標') minLot++;
    else if (s.category === '總風險額度不足') budget++;
    else if (s.category === '同商品持倉中' || s.category === '達最大同時持倉') posCap++;
    else other++;
  }
  return { total: skips.length, minLot, budget, posCap, other };
}

function extractMetrics(res, compStratId = null, compSymbol = null) {
  const sk = summarizeSkips(res.skips);
  const rw = res.rollingWindows || [];
  let compTrades = res.trades.length;
  if (compStratId) {
    compTrades = res.trades.filter(tr =>
      tr.stratKey === compStratId && (!compSymbol || tr.symbol === compSymbol)
    ).length;
  }
  return {
    retPct: res.returnPct,
    maxDdPct: res.maxDdPct,
    stressMaxDdPct: res.stressMaxDdPct,
    w7: rw[0]?.worst ?? null,
    w30: rw[1]?.worst ?? null,
    w90: rw[2]?.worst ?? null,
    trades: res.trades.length,
    open: res.openCount,
    compTrades,
    rawSignals: res.rawSignalsTotal,
    reconciled: res.signalReconciled,
    sk,
    tieCount: res.sameBarTieCount,
    avgRiskPct: res.avgEntryRiskPct,
    peakRiskPct: res.peakTotalOpenRiskPct,
    gapSlCount: res.gapSlCount,
    gapExcessUsd: res.gapExcessLossUsd,
  };
}

export function runHtfPortfolioAnalysis(barsBySym, filesBySym, opts) {
  const signalCache = new Map();
  const soloTradeCache = new Map();

  // Compute common spans
  const starts6 = SYMBOLS.map(s => barsBySym.get(s)[0][0]);
  const ends6 = SYMBOLS.map(s => barsBySym.get(s).at(-1)[0]);
  const common6Start = Math.max(...starts6);
  const common6End = Math.min(...ends6) + STEP;

  const recentEnd = common6End;
  const recentStart = recentEnd - opts.recent * DAY;
  const earlierStart = common6Start + opts.warmup * DAY;
  const earlierEnd = recentStart;
  if (earlierEnd <= earlierStart) {
    throw new Error('較早段長度不足：common6Start + warmup >= recentStart');
  }

  const starts5 = NON_BTC_SYMBOLS.map(s => barsBySym.get(s)[0][0]);
  const common5Start = Math.max(...starts5);
  const early5Start = common5Start + opts.warmup * DAY;
  const early5End = common6Start;
  const hasEarly5 = (early5End - early5Start) >= 35 * DAY;

  const earlyDaysActual = (earlierEnd - earlierStart) / DAY;
  const early5RawDays = (early5End - common5Start) / DAY;
  const early5EffDays = (early5End - early5Start) / DAY;

  // Build HTF signal maps for all 6 symbols x 2 timeframes x 3 strategies
  const htfCombos = [];
  const htfCombosByTpl = new Map(); // `${tf.id}:${strat.id}` -> combo[]
  const htfBarCounts = new Map();   // `${sym}:${tf.id}` -> count

  for (const tf of HTF_TIMEFRAMES) {
    for (const strat of HTF_STRATEGIES) {
      htfCombosByTpl.set(`${tf.id}:${strat.id}`, []);
    }
  }

  for (const sym of SYMBOLS) {
    const m5Bars = barsBySym.get(sym);
    for (const tf of HTF_TIMEFRAMES) {
      const { htfCount, maps } = buildHtfSignalMaps(m5Bars, tf.id, tf.tfSec);
      htfBarCounts.set(`${sym}:${tf.id}`, htfCount);
      for (const strat of HTF_STRATEGIES) {
        const combo = {
          key: `${sym}:${tf.id}_${strat.id}`,
          tplKey: `${tf.id}:${strat.id}`,
          tfId: tf.id,
          stratId: strat.id,
          sigId: `${tf.id}_${strat.id}`,
          symbol: sym,
          pair: PAIR_BY_SYM[sym],
          strategies: [`${tf.id}_${strat.id}`],
          stratName: `${tf.id} ${strat.name}`,
          rr: strat.rr,
          digits: DIGITS_BY_SYM[sym],
          maxHoldMin: tf.maxHoldMin,
          customSignals: maps[strat.id],
        };
        htfCombos.push(combo);
        htfCombosByTpl.get(combo.tplKey).push(combo);
      }
    }
  }

  // Anchor M5 BRUSD:opening (1:2)
  const anchorM5 = {
    key: 'BRUSD:opening',
    symbol: 'BRUSD',
    pair: PAIR_BY_SYM.BRUSD,
    strategies: ['opening'],
    stratName: '開盤突破',
    rr: 2,
    digits: DIGITS_BY_SYM.BRUSD,
    maxHoldMin: opts.m5MaxHoldMin,
  };

  const makeParams = (days, riskPct, maxOpenPos) => ({
    days,
    capital: opts.capital,
    accountType: 'standard',
    sizingMode: 'pct',
    riskPct,
    fixedRiskUsd: opts.capital * (riskPct / 100),
    maxTotalOpenRiskPct: opts.maxRiskPct,
    skipMinLot: true,
    minLotTol: 1.0,
    maxLot: 0.10,
    maxOpenPos,
    maxPerSym: 1,
    dailyLossPct: opts.dailyLossPct,
    maxHoldMin: opts.m5MaxHoldMin,
    feePer01: opts.feePer01,
    slipBps: opts.slipBps,
    skipNews: false,
    wfEnable: false,
    wfLookback: 14,
    wfTopK: 3,
  });

  let reconcileTotal = 0;
  let reconcileFail = 0;
  const runSim = (combos, params, windowStart, end) => {
    const res = simulatePortfolio(combos, params, {
      rawBarsBySymbol: barsBySym,
      allCombos: combos,
      windowStart,
      end,
      signalCache,
      soloTradeCache,
    });
    reconcileTotal++;
    if (!res.signalReconciled) reconcileFail++;
    return res;
  };

  const eval3Periods = (combos6, combos5, riskPct, maxOpenPos, compStratId = null, compSymbol = null) => {
    const mE = extractMetrics(runSim(combos6, makeParams(Math.ceil(earlyDaysActual), riskPct, maxOpenPos), earlierStart, earlierEnd), compStratId, compSymbol);
    const mR = extractMetrics(runSim(combos6, makeParams(opts.recent, riskPct, maxOpenPos), recentStart, recentEnd), compStratId, compSymbol);
    const m5 = hasEarly5 && combos5.length
      ? extractMetrics(runSim(combos5, makeParams(Math.ceil(early5EffDays), riskPct, maxOpenPos), early5Start, early5End), compStratId, compSymbol)
      : null;
    return { mE, mR, m5 };
  };

  // Baselines: Brent M5 1.0% & Brent M5 0.5%留空
  const base1 = eval3Periods([anchorM5], [anchorM5], 1.0, 1);
  const base05 = eval3Periods([anchorM5], [anchorM5], 0.5, 1);

  // -------------------------------------------------------------------------
  // Print Report Header & Pre-Specified Protocol
  // -------------------------------------------------------------------------
  console.log(`\n## 6 商品 H1／H4 跨週期策略與共用風險預算實測報告\n`);
  console.log(`- **統一帳戶與成本口徑**：起始 \`${opts.capital}u\` 標準倉（最小 \`0.01\` 手、容忍 \`1.0x\`、上限 \`0.10\` 手）｜ 同時持倉預估停損總風險上限 \`≤ ${opts.maxRiskPct.toFixed(2)}%\`（含手續費 \`${opts.feePer01}u/0.1手\` 與滑價 \`${opts.slipBps}bps\`）｜ 單日熔斷 \`-${opts.dailyLossPct}%\` ｜ 券商時區 \`UTC+${opts.offset}\` ｜ 日界 \`UTC+8\``);
  console.log(`- **因果重採樣與執行規則**：由 M5 嚴格重採樣為完整收盤之 H1／H4 K 棒，僅在收盤後第一根 M5 開盤進場，並於 M5 逐根執行 MTM 淨值、停損／止盈／跳空與時間平倉（M5 布蘭特 \`${opts.m5MaxHoldMin / 60}h\`、H1 \`48h\`、H4 \`120h\`）。\n`);

  console.log(`### 資料期間與重採樣明細\n`);
  console.log(`| 商品 | 讀入檔數 | 首根 K 棒 (UTC) | 末根收盤 (UTC / 台灣) | M5 根數 | H1 根數 | H4 根數 |`);
  console.log(`|---|---:|---|---|---:|---:|---:|`);
  for (const sym of SYMBOLS) {
    const b = barsBySym.get(sym);
    console.log(`| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${filesBySym.get(sym).length} | ${fmtIso(b[0][0])} | ${fmtIso(b.at(-1)[0] + STEP)} / ${fmtTw(b.at(-1)[0] + STEP)} | ${b.length} | ${htfBarCounts.get(`${sym}:H1`)} | ${htfBarCounts.get(`${sym}:H4`)} |`);
  }

  console.log(`\n- **6 商品較早段**：共同起點 \`${fmtTw(common6Start)}\` ＋ 暖機 \`${opts.warmup}\` 天 → 實測 \`${fmtTw(earlierStart)}\` ～ \`${fmtTw(earlierEnd)}\`（有效 **${earlyDaysActual.toFixed(1)} 天**）`);
  console.log(`- **6 商品最近段**：\`${fmtTw(recentStart)}\` ～ \`${fmtTw(recentEnd)}\`（**${opts.recent} 天**）`);
  if (hasEarly5) {
    console.log(`- **5 商品早期對照（不含 BTC）**：共同起點 \`${fmtTw(common5Start)}\` ～ \`${fmtTw(early5End)}\`（原始 ${early5RawDays.toFixed(1)} 天；扣除暖機 ${opts.warmup} 天後有效 **${early5EffDays.toFixed(1)} 天**：\`${fmtTw(early5Start)}\` ～ \`${fmtTw(early5End)}\`）`);
  }

  console.log(`\n### 事前固定之精簡 HTF 策略池（2 週期 × 3 策略 = 6 模板 × 6 商品 = ${htfCombos.length} 單品候選）\n`);
  for (const s of HTF_STRATEGIES) {
    console.log(`- **\`${s.id}\`（${s.name}）**：${s.desc}`);
  }

  const fmtCellRetDd = m => m ? `${fmtPct(m.retPct)} / ${fmtDd(m.maxDdPct)} (${fmtDd(m.stressMaxDdPct)})` : '—';
  const fmtCellRoll = m => m ? `${fmtPct(m.w7, 1)} / ${fmtPct(m.w30, 1)} / ${fmtPct(m.w90, 1)}` : '—';
  const fmtCellOps = m => m ? `${m.trades}/${m.open} (${m.compTrades} · ${m.sk.minLot}/${m.sk.budget}/${m.sk.posCap})` : '—';
  const fmtCellRisk = (mE, mR, m5) => {
    const gapC = mE.gapSlCount + mR.gapSlCount + (m5?.gapSlCount || 0);
    const gapU = mE.gapExcessUsd + mR.gapExcessUsd + (m5?.gapExcessUsd || 0);
    return `早${mE.peakRiskPct.toFixed(2)}% / 近${mR.peakRiskPct.toFixed(2)}%${m5 ? ` / 5早${m5.peakRiskPct.toFixed(2)}%` : ''} · 缺口(${gapC}/${gapU.toFixed(1)}u)`;
  };

  const printTableHeader = () => {
    console.log(`| 判定 | 配置 | 較早 報酬/收盤DD(壓力) | 較早 最差7/30/90天 | 最近 報酬/收盤DD(壓力) | 最近 最差7/30/90天 | 5商品早期 報酬/收盤DD(壓力) | 5早 最差7/30/90天 | 成交(補位·手數/額度/持倉) [早；近；5早] | 峰風險% · 跳空超額 |`);
    console.log(`|---|---|---:|---:|---:|---:|---:|---:|---|---|`);
  };

  const printFullRow = (tag, label, b) => {
    const opsStr = `${fmtCellOps(b.mE)} ； ${fmtCellOps(b.mR)} ； ${fmtCellOps(b.m5)}`;
    console.log(
      `| ${tag} | ${label} | ${fmtCellRetDd(b.mE)} | ${fmtCellRoll(b.mE)} | ${fmtCellRetDd(b.mR)} | ${fmtCellRoll(b.mR)} | ${fmtCellRetDd(b.m5)} | ${fmtCellRoll(b.m5)} | ${opsStr} | ${fmtCellRisk(b.mE, b.mR, b.m5)} |`
    );
  };

  // -------------------------------------------------------------------------
  // Part 1: Single-Product HTF Diagnostics (36 candidates, 1.0% single-slot)
  // -------------------------------------------------------------------------
  console.log(`\n### 第一部分：單商品 H1／H4 獨立體檢（3000u · 1.0% · 0.01 手 · 全 ${htfCombos.length} 組）\n`);
  console.log(`> 先檢查各商品在 H1／H4 放大停損後，3000u 標準帳戶的「0.01 手最小手數跳過次數」與三段獨立表現。\n`);
  printTableHeader();
  printFullRow('📌 基準1', '布蘭特 M5 1.0%', base1);
  printFullRow('📌 基準2', '布蘭特 M5 0.5% 留空', base05);

  const soloRows = htfCombos.map(c => {
    const res = eval3Periods([c], c.symbol === 'BTCUSD' ? [] : [c], 1.0, 1);
    const posPeriods = (res.mE.retPct > 0 ? 1 : 0) + (res.mR.retPct > 0 ? 1 : 0) + (res.m5 && res.m5.retPct > 0 ? 1 : 0);
    return { combo: c, res, posPeriods };
  });
  soloRows.sort((a, b) => {
    if (b.posPeriods !== a.posPeriods) return b.posPeriods - a.posPeriods;
    return (b.res.mE.retPct + b.res.mR.retPct) - (a.res.mE.retPct + a.res.mR.retPct);
  });
  for (const r of soloRows) {
    const tag = r.res.mE.trades < 5 && r.res.mR.trades < 5 ? '⚪ 樣本<5' : (r.posPeriods >= 3 ? '🟢 3段正' : (r.posPeriods === 2 ? '🟡 2段正' : '❌'));
    printFullRow(tag, `\`${r.combo.key}\` 1:${r.combo.rr}`, r.res);
  }

  // -------------------------------------------------------------------------
  // Part 2: Pure HTF 6-Product Fixed Portfolios (6 templates x Mode A & Mode B)
  // -------------------------------------------------------------------------
  console.log(`\n### 第二部分：純 H1／H4 多商品固定組合（不依賴 M5 布蘭特，6 固定模板 × 模式 A/B）\n`);
  console.log(`> 每組皆為固定全商品池（6 商品段開全 6 檔，5 商品早期段開非 BTC 的 5 檔），無挑商品偏差。`);
  console.log(`> 判定門檻：僅比較最大回撤是否低於「布蘭特 1%」與「布蘭特 0.5% 留空」（標示 \`DD<0.5%\` 代表三段／兩段最大回撤皆低於 0.5% 留空，解讀時請同步對照右側最差 30／90 天與淨報酬）。\n`);
  printTableHeader();
  printFullRow('📌 基準1', '布蘭特 M5 1.0%', base1);
  printFullRow('📌 基準2', '布蘭特 M5 0.5% 留空', base05);

  const pureRows = [];
  for (const tf of HTF_TIMEFRAMES) {
    for (const strat of HTF_STRATEGIES) {
      const tplKey = `${tf.id}:${strat.id}`;
      const combos6 = htfCombosByTpl.get(tplKey);
      const combos5 = combos6.filter(c => c.symbol !== 'BTCUSD');

      const resA = eval3Periods(combos6, combos5, 0.5, 2);
      const resB = eval3Periods(combos6, combos5, 1.0, 1);

      for (const [modeLbl, res] of [['純HTF-A(0.5%×2)', resA], ['純HTF-B(1.0%單槽)', resB]]) {
        const beat1 = res.mE.maxDdPct < base1.mE.maxDdPct && res.mR.maxDdPct < base1.mR.maxDdPct && res.mE.retPct > 0 && res.mR.retPct > 0;
        const beat05 = beat1 && res.mE.maxDdPct < base05.mE.maxDdPct && res.mR.maxDdPct < base05.mR.maxDdPct;
        const beatAll3 = beat05 && (!res.m5 || (res.m5.maxDdPct < base05.m5.maxDdPct && res.m5.retPct > base05.m5.retPct));
        const tag = beatAll3 ? '🏆 3段DD<0.5%' : (beat05 ? '✅ 2段DD<0.5%' : (beat1 ? '🟡 2段DD<1%' : '❌ 未達'));
        pureRows.push({ tag, label: `${modeLbl} \`${tplKey}\``, res, beat05, beat1 });
        printFullRow(tag, `${modeLbl} \`${tplKey}\``, res);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Part 3: Hybrid (Brent M5 opening + Single HTF Companion) — Mode A & Mode B
  // -------------------------------------------------------------------------
  const evalHybridMode = (title, riskPct, maxOpenPos) => {
    const rows = htfCombos.map(c => {
      const combos6 = [anchorM5, c];
      const combos5 = c.symbol === 'BTCUSD' ? [] : [anchorM5, c];
      const res = eval3Periods(combos6, combos5, riskPct, maxOpenPos, c.sigId, c.symbol);

      const enough = res.mE.compTrades >= 5 && res.mR.compTrades >= 5;
      const ddBeat1 = res.mE.maxDdPct < base1.mE.maxDdPct - 1e-6 && res.mR.maxDdPct < base1.mR.maxDdPct - 1e-6;
      const w7Beat1 = (res.mE.w7 ?? -999) > (base1.mE.w7 ?? -999) + 1e-6 && (res.mR.w7 ?? -999) > (base1.mR.w7 ?? -999) + 1e-6;
      const w30Beat1 = (res.mE.w30 ?? -999) > (base1.mE.w30 ?? -999) + 1e-6 && (res.mR.w30 ?? -999) > (base1.mR.w30 ?? -999) + 1e-6;
      const pass1 = enough && ddBeat1 && w7Beat1 && w30Beat1;

      const ddBeat05 = res.mE.maxDdPct < base05.mE.maxDdPct - 1e-6 && res.mR.maxDdPct < base05.mR.maxDdPct - 1e-6;
      const pass05 = pass1 && ddBeat05;
      const avgDdRed = ((base1.mE.maxDdPct - res.mE.maxDdPct) + (base1.mR.maxDdPct - res.mR.maxDdPct)) / 2;
      return { combo: c, res, enough, ddBeat1, pass1, pass05, avgDdRed };
    });

    rows.sort((a, b) => {
      if (a.pass05 !== b.pass05) return a.pass05 ? -1 : 1;
      if (a.pass1 !== b.pass1) return a.pass1 ? -1 : 1;
      if (a.enough !== b.enough) return a.enough ? -1 : 1;
      if (a.ddBeat1 !== b.ddBeat1) return a.ddBeat1 ? -1 : 1;
      return b.avgDdRed - a.avgDdRed || (b.res.mE.retPct + b.res.mR.retPct) - (a.res.mE.retPct + a.res.mR.retPct);
    });

    const p1Cnt = rows.filter(r => r.pass1).length;
    const p05Cnt = rows.filter(r => r.pass05).length;
    console.log(`\n#### ${title}（勝 1% 門檻：**${p1Cnt} / ${rows.length}** 組；同時兩段回撤低於 0.5% 留空：**${p05Cnt} / ${rows.length}** 組）\n`);
    printTableHeader();
    printFullRow('📌 基準1', '布蘭特 M5 1.0%', base1);
    printFullRow('📌 基準2', '布蘭特 M5 0.5% 留空', base05);

    const limit = Math.max(opts.topN, p1Cnt);
    for (let i = 0; i < Math.min(limit, rows.length); i++) {
      const r = rows[i];
      const tag = r.pass05 ? '✅ 達標(勝0.5%)' : (r.pass1 ? '✅ 達標(勝1%)' : (!r.enough ? '⚪ 補位<5筆' : (r.ddBeat1 ? '🟡 僅降DD' : '❌ 未達')));
      printFullRow(tag, `布蘭特M5 ＋ \`${r.combo.key}\``, r.res);
    }
    return rows;
  };

  console.log(`\n### 第三部分：混合配置（布蘭特 M5 \`opening\` 優先 ＋ 單一 HTF 補位，總風險 ≤ ${opts.maxRiskPct.toFixed(2)}%）\n`);
  console.log(`> 補位樣本門檻因 H1／H4 頻率較低，調整為兩段各至少成交 5 筆平倉；同 K 衝突時固定由 \`BRUSD:opening\` 優先佔用額度。\n`);
  const hybridA = evalHybridMode('混合模式 A：布蘭特 M5 (0.5%) ＋ 單一 HTF (0.5%)，maxOpenPos = 2，總風險 ≤ 1.0%', 0.5, 2);
  const hybridB = evalHybridMode('混合模式 B：布蘭特 M5 (1.0%) ＋ 單一 HTF (1.0%)，maxOpenPos = 1（1% 單槽）', 1.0, 1);

  // -------------------------------------------------------------------------
  // Part 4: Hybrid Pool (Brent M5 0.5% + Non-BRUSD 5-Product HTF Pool 0.5%)
  // -------------------------------------------------------------------------
  console.log(`\n### 第四部分：布蘭特 M5 (0.5%) ＋ 其餘多商品 HTF 補位池 (0.5%，maxOpenPos = 2，總風險 ≤ ${opts.maxRiskPct.toFixed(2)}%)\n`);
  console.log(`> 將剩餘 0.5% 風險槽交給非布蘭特的 5 商品 HTF 池（5 商品早期段為不含 BTC 的 4 商品池），檢驗多商品 HTF 補位是否比「留空 0.5%」更值得。\n`);
  printTableHeader();
  printFullRow('📌 基準1', '布蘭特 M5 1.0%', base1);
  printFullRow('📌 基準2', '布蘭特 M5 0.5% 留空', base05);

  for (const tf of HTF_TIMEFRAMES) {
    for (const strat of HTF_STRATEGIES) {
      const tplKey = `${tf.id}:${strat.id}`;
      const comp6 = htfCombosByTpl.get(tplKey).filter(c => c.symbol !== 'BRUSD');
      const comp5 = comp6.filter(c => c.symbol !== 'BTCUSD');
      const res = eval3Periods([anchorM5, ...comp6], [anchorM5, ...comp5], 0.5, 2, `${tf.id}_${strat.id}`);

      const ddBeat1 = res.mE.maxDdPct < base1.mE.maxDdPct - 1e-6 && res.mR.maxDdPct < base1.mR.maxDdPct - 1e-6;
      const ddBeat05 = res.mE.maxDdPct < base05.mE.maxDdPct - 1e-6 && res.mR.maxDdPct < base05.mR.maxDdPct - 1e-6;
      const retBeat05 = res.mE.retPct > base05.mE.retPct && res.mR.retPct > base05.mR.retPct;
      const tag = ddBeat05 && retBeat05 ? '🏆 勝0.5%(報+DD)' : (ddBeat05 ? '✅ DD勝0.5%' : (ddBeat1 && retBeat05 ? '🟡 勝1%(報勝0.5%)' : '❌ 未達'));
      printFullRow(tag, `布蘭特M5 ＋ 5商品池 \`${tplKey}\``, res);
    }
  }

  console.log(`\n- **全批次訊號對帳檢查**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次（raw = closed + open + skipped）\n`);

  return {
    htfCandidateCount: htfCombos.length,
    hybridAPass1: hybridA.filter(r => r.pass1).length,
    hybridAPass05: hybridA.filter(r => r.pass05).length,
    hybridBPass1: hybridB.filter(r => r.pass1).length,
    reconcileTotal,
    reconcileFail,
  };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'analyze-htf-portfolio.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/analyze-htf-portfolio.mjs --csv-dir <MT5_CSV目錄> [--offset 2] [--capital 3000] [--warmup 30] [--recent 180] [--max-risk-pct 1.0]');
    process.exit(0);
  }
  const { barsBySym, filesBySym } = loadAllCsvBars(opts.csvDir, opts.offset);
  runHtfPortfolioAnalysis(barsBySym, filesBySym, opts);
}
