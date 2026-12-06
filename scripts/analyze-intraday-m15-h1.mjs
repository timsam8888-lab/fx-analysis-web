import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DAY, STEP, TZ_OFFSET_SEC,
  normalizeRows,
  parseMt5Csv,
  simulatePortfolio,
} from '../replay-audit-engine.mjs';
import { resampleM5ToHtf } from './analyze-htf-portfolio.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PRO_SWAP_PATH = path.resolve(__dirname, '../broker-swap-pro.json');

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

// Pre-specified M15 / H1 Intraday Suite (fixed before running on real CSVs)
export const INTRADAY_TIMEFRAMES = [
  { id: 'M15', tfSec: 900,  maxHoldMin: 8 * 60 },  // 8h intraday cap
  { id: 'H1',  tfSec: 3600, maxHoldMin: 12 * 60 }, // 12h intraday cap
];

export const INTRADAY_STRATEGIES = [
  {
    id: 'donchianBreak',
    name: 'Donchian 16 日內順勢突破',
    rr: 2.0,
    slAtrMult: 1.2,
    desc: '收盤突破前 16 根高低點且 EMA20/EMA50 同向；停損 1.2×ATR14，固定 1:2.0',
  },
  {
    id: 'emaPullback',
    name: 'EMA20 日內順勢回踩',
    rr: 2.0,
    slAtrMult: 1.2,
    desc: 'EMA20/50 同向且 EMA50 具 5 根斜率，回踩 EMA20 收盤站回順勢 K 且 RSI14 處於健康區間 (多 45~68 / 空 32~55)；停損 1.2×ATR14，固定 1:2.0',
  },
  {
    id: 'bbMeanRev',
    name: '布林極端日內均值回歸',
    rr: 1.5,
    slAtrMult: 1.2,
    desc: '震盪環境（|EMA20-EMA50|/ATR14 < 1.2）刺穿 BB(20,2) 且 RSI14 < 30 / > 70 出現反轉 K；停損 1.2×ATR14，固定 1:1.5',
  },
];

// New Realistic Multi-Asset Acceptance Thresholds (agreed with user)
export const REALISTIC_GATES = {
  maxDdPct: 12.0,
  minWorst7dPct: -5.0,
  minWorst30dPct: -8.0,
  minWorst90dPct: -5.0,
  minAnnualizedPct: 15.0,
  minCalmar: 1.5,
  minActiveSymbols: 3,
  minTradesPerActiveSymbol: 5,
};

function parseArgs(argv) {
  const out = {
    csvDir: '',
    swapJson: '',
    offset: 2,
    capital: 3000,
    warmup: 30,
    recent: 180,
    maxRiskPct: 1.0,
    feePer01: 0.60,
    slipBps: 1.0,
    m5MaxHoldMin: 240,
    dailyLossPct: 5.0,
    flattenBeforeMin: 15,   // 21:45 UTC = 23:45 UTC+2 (before BTC 23:55 & commodity 23:59 close)
    noNewEntryBeforeMin: 120, // 20:00 UTC = 22:00 UTC+2 (give every intraday trade >= 2h runway)
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i] || '';
    else if (a === '--swap-json') out.swapJson = argv[++i] || '';
    else if (a === '--offset') out.offset = Number(argv[++i]);
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--warmup') out.warmup = Number(argv[++i]);
    else if (a === '--recent') out.recent = Number(argv[++i]);
    else if (a === '--max-risk-pct') out.maxRiskPct = Number(argv[++i]);
    else if (a === '--fee') out.feePer01 = Number(argv[++i]);
    else if (a === '--slip') out.slipBps = Number(argv[++i]);
    else if (a === '--daily-loss') out.dailyLossPct = Number(argv[++i]);
    else if (a === '--flatten-before-min') out.flattenBeforeMin = Number(argv[++i]);
    else if (a === '--no-entry-before-min') out.noNewEntryBeforeMin = Number(argv[++i]);
  }
  return out;
}

const fmtIso = ts => new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
const fmtTw = ts => new Date((ts + TZ_OFFSET_SEC) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' TW';
const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtDd = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `-${v.toFixed(d)}%`);
const fmtUsd = v => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}u`);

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
  let gains = 0, losses = 0;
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
 * Strictly causal M15 / H1 intraday signal generator keyed by next M5 entryTime.
 */
export function buildIntradaySignalMaps(m5Bars, tfId, tfSec) {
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

    let prevHigh16 = -Infinity;
    let prevLow16 = Infinity;
    for (let k = j - 16; k < j; k++) {
      if (htf[k].h > prevHigh16) prevHigh16 = htf[k].h;
      if (htf[k].l < prevLow16) prevLow16 = htf[k].l;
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

    const slDist = 1.2 * atr;
    const pushSig = (stratId, stratName, side) => {
      maps[stratId].set(bar.entryTime, {
        id: `${tfId}_${stratId}`,
        i: bar.entryIdx - 1,
        side,
        stop: bar.c - side * slDist,
        entryIdx: bar.entryIdx,
        entryTime: bar.entryTime,
        stratName: `${tfId} ${stratName}`,
      });
    };

    // 1. Donchian 16 Breakout
    if (bar.c > prevHigh16 && e20 > e50) {
      pushSig('donchianBreak', 'Donchian 16 突破', 1);
    } else if (bar.c < prevLow16 && e20 < e50) {
      pushSig('donchianBreak', 'Donchian 16 突破', -1);
    }

    // 2. EMA20 Pullback with healthy RSI momentum filter
    if (e20 > e50 && Number.isFinite(e50Prev5) && e50 > e50Prev5 && bar.l <= e20 && bar.c > e20 && bar.c > bar.o && rsi >= 45 && rsi <= 68) {
      pushSig('emaPullback', 'EMA20 日內回踩', 1);
    } else if (e20 < e50 && Number.isFinite(e50Prev5) && e50 < e50Prev5 && bar.h >= e20 && bar.c < e20 && bar.c < bar.o && rsi >= 32 && rsi <= 55) {
      pushSig('emaPullback', 'EMA20 日內回踩', -1);
    }

    // 3. Bollinger Extreme Intraday Mean Reversion
    if (Math.abs(e20 - e50) / atr < 1.2 && sd20 > 0) {
      if (bar.l < bbLower && rsi < 30 && bar.c > bar.o) {
        pushSig('bbMeanRev', '布林日內回歸', 1);
      } else if (bar.h > bbUpper && rsi > 70 && bar.c < bar.o) {
        pushSig('bbMeanRev', '布林日內回歸', -1);
      }
    }
  }

  return { htfCount: n, maps };
}

function summarizeSkips(skips) {
  let minLot = 0, budget = 0, posCap = 0, preRollover = 0;
  for (const s of skips) {
    if (s.category === '最小手數風險超標') minLot++;
    else if (s.category === '總風險額度不足') budget++;
    else if (s.category === '同商品持倉中' || s.category === '達最大同時持倉') posCap++;
    else if (s.category === '日切前禁開倉') preRollover++;
  }
  return { minLot, budget, posCap, preRollover };
}

export function runIntradayM15H1Analysis(barsBySym, filesBySym, opts) {
  const signalCache = new Map();
  const soloTradeCache = new Map();

  let swapSpecs = JSON.parse(fs.readFileSync(DEFAULT_PRO_SWAP_PATH, 'utf8'));
  let swapSource = '實盤 MT5 Pro 帳戶商品規格（broker-swap-pro.json）';
  if (opts.swapJson) {
    const raw = JSON.parse(fs.readFileSync(opts.swapJson, 'utf8'));
    for (const sym of SYMBOLS) {
      if (raw[sym]) swapSpecs[sym] = { ...swapSpecs[sym], ...raw[sym] };
    }
    swapSource = `自訂券商隔夜費檔案：${opts.swapJson}`;
  }
  const rolloverUtcHour = ((24 - opts.offset) % 24 + 24) % 24;

  // Periods
  const common6Start = Math.max(...SYMBOLS.map(s => barsBySym.get(s)[0][0]));
  const common6End = Math.min(...SYMBOLS.map(s => barsBySym.get(s).at(-1)[0])) + STEP;
  const recentEnd = common6End;
  const recentStart = recentEnd - opts.recent * DAY;
  const earlierStart = common6Start + opts.warmup * DAY;
  const earlierEnd = recentStart;
  const earlyDays = (earlierEnd - earlierStart) / DAY;

  const common5Start = Math.max(...NON_BTC_SYMBOLS.map(s => barsBySym.get(s)[0][0]));
  const early5Start = common5Start + opts.warmup * DAY;
  const early5End = common6Start;
  const hasEarly5 = (early5End - early5Start) >= 35 * DAY;
  const early5Days = (early5End - early5Start) / DAY;

  // Build M15 / H1 combos
  const combosAll = [];
  const combosByTpl = new Map();
  const barCounts = new Map();
  for (const tf of INTRADAY_TIMEFRAMES) {
    for (const st of INTRADAY_STRATEGIES) combosByTpl.set(`${tf.id}:${st.id}`, []);
  }
  for (const sym of SYMBOLS) {
    const m5Bars = barsBySym.get(sym);
    for (const tf of INTRADAY_TIMEFRAMES) {
      const { htfCount, maps } = buildIntradaySignalMaps(m5Bars, tf.id, tf.tfSec);
      barCounts.set(`${sym}:${tf.id}`, htfCount);
      for (const st of INTRADAY_STRATEGIES) {
        const combo = {
          key: `${sym}:${tf.id}_${st.id}`,
          tplKey: `${tf.id}:${st.id}`,
          tfId: tf.id,
          stratId: st.id,
          symbol: sym,
          pair: PAIR_BY_SYM[sym],
          strategies: [`${tf.id}_${st.id}`],
          stratName: `${tf.id} ${st.name}`,
          rr: st.rr,
          digits: DIGITS_BY_SYM[sym],
          maxHoldMin: tf.maxHoldMin,
          customSignals: maps[st.id],
        };
        combosAll.push(combo);
        combosByTpl.get(combo.tplKey).push(combo);
      }
    }
  }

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

  let reconcileTotal = 0;
  let reconcileFail = 0;
  const runSim = (combos, days, riskPct, maxOpenPos, useIntradayFlatten) => {
    const p = {
      days: Math.ceil(days),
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
      swapRatesBySymbol: swapSpecs,
      brokerRolloverUtcHour: rolloverUtcHour,
      flattenBeforeRolloverMin: useIntradayFlatten ? opts.flattenBeforeMin : 0,
      noNewEntryBeforeRolloverMin: useIntradayFlatten ? opts.noNewEntryBeforeMin : 0,
    };
    return (windowStart, end) => {
      const res = simulatePortfolio(combos, p, {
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
  };

  const run3 = (combos6, combos5, riskPct, maxOpenPos, useIntradayFlatten) => ({
    E: runSim(combos6, earlyDays, riskPct, maxOpenPos, useIntradayFlatten)(earlierStart, earlierEnd),
    R: runSim(combos6, opts.recent, riskPct, maxOpenPos, useIntradayFlatten)(recentStart, recentEnd),
    P5: hasEarly5 && combos5.length
      ? runSim(combos5, early5Days, riskPct, maxOpenPos, useIntradayFlatten)(early5Start, early5End)
      : null,
  });

  const base1 = run3([anchorM5], [anchorM5], 1.0, 1, false);
  const base05 = run3([anchorM5], [anchorM5], 0.5, 1, false);

  const fmtCellRet = r => r ? `${fmtPct(r.returnPct)} / ${fmtDd(r.maxDdPct)}` : '—';
  const fmtCellW = r => {
    if (!r) return '—';
    const rw = r.rollingWindows || [];
    return `${fmtPct(rw[0]?.worst, 1)} / ${fmtPct(rw[1]?.worst, 1)} / ${fmtPct(rw[2]?.worst, 1)}`;
  };

  const evaluateRealisticGates = (bundle) => {
    const list = [bundle.E, bundle.R, ...(bundle.P5 ? [bundle.P5] : [])];
    const allPos = list.every(r => r.returnPct > 0);
    const maxDdAll = Math.max(...list.map(r => r.maxDdPct));
    const ddOk = maxDdAll <= REALISTIC_GATES.maxDdPct + 1e-9;

    const w7Ok = list.every(r => (r.rollingWindows?.[0]?.worst ?? -999) >= REALISTIC_GATES.minWorst7dPct - 1e-9);
    const w30Ok = list.every(r => (r.rollingWindows?.[1]?.worst ?? -999) >= REALISTIC_GATES.minWorst30dPct - 1e-9);
    const w90Ok = list.every(r => {
      const w = r.rollingWindows?.[2]?.worst;
      return w == null || w >= REALISTIC_GATES.minWorst90dPct - 1e-9;
    });

    const totalDays6 = earlyDays + opts.recent;
    const comp6 = (1 + bundle.E.returnPct / 100) * (1 + bundle.R.returnPct / 100);
    const annPct = comp6 > 0 ? (Math.pow(comp6, 365 / totalDays6) - 1) * 100 : -100;
    const maxDd6 = Math.max(bundle.E.maxDdPct, bundle.R.maxDdPct);
    const calmar = maxDd6 > 0 ? annPct / maxDd6 : 0;

    // Diversification check on Recent 180d
    let activeSymsR = 0;
    let metalsTradesR = 0;
    for (const sym of SYMBOLS) {
      const cnt = bundle.R.trades.filter(t => t.symbol === sym).length;
      if (cnt >= REALISTIC_GATES.minTradesPerActiveSymbol) activeSymsR++;
      if (sym === 'XAUUSD' || sym === 'XAGUSD') metalsTradesR += cnt;
    }
    const divOk = activeSymsR >= REALISTIC_GATES.minActiveSymbols;
    const annOk = annPct >= REALISTIC_GATES.minAnnualizedPct - 1e-9;
    const calmarOk = calmar >= REALISTIC_GATES.minCalmar - 1e-9;

    const passed = allPos && ddOk && w7Ok && w30Ok && w90Ok && annOk && calmarOk && divOk;
    return {
      passed, allPos, ddOk, w7Ok, w30Ok, w90Ok, annOk, calmarOk, divOk,
      annPct, calmar, maxDdAll, activeSymsR, metalsTradesR,
    };
  };

  // Print Report Header
  const runwayMin = Math.max(0, opts.noNewEntryBeforeMin - opts.flattenBeforeMin);
  console.log(`\n## 6 商品日切前平倉 M15／H1 日內多商品策略實測報告（新務實標準）\n`);
  console.log(`- **實盤帳戶與成本口徑**：起始 \`${opts.capital}u\` Pro 標準倉（最小 \`0.01\` 手、容忍 \`1.0x\`、上限 \`0.10\` 手）｜ 總同時持倉預估停損風險上限 \`≤ ${opts.maxRiskPct.toFixed(2)}%\` ｜ 佣金 \`6 USD/手\`（BTCUSD 規格表未列佣金，沿用共用假設 \`6 USD/手\`）＋滑價 \`${opts.slipBps}bps\` ｜ 隔夜費套用 ${swapSource}（BTC 逐次日切當時價累計）｜ 單日熔斷 \`-${opts.dailyLossPct}%\`。`);
  console.log(`- **日切前平倉紀律**：日切 \`${String(rolloverUtcHour).padStart(2, '0')}:00 UTC\` 前 \`${opts.noNewEntryBeforeMin}\` 分鐘起停止開新倉，日切前 \`${opts.flattenBeforeMin}\` 分鐘強制平倉（位於 BTC \`23:55\` 與大宗商品 \`23:59\` 收盤前；兩截點相距 **${runwayMin} 分鐘**；若遇平倉視窗無 M5 棒仍可能產生少數跨夜成交）。`);
  console.log(`- **新務實達標門檻**：三段皆正報酬 ｜ 三段收盤最大回撤 ≤ \`${REALISTIC_GATES.maxDdPct}%\` ｜ 最差 7 / 30 / 90 天 ≥ \`${REALISTIC_GATES.minWorst7dPct}% / ${REALISTIC_GATES.minWorst30dPct}% / ${REALISTIC_GATES.minWorst90dPct}%\` ｜ 分段估算年化 ≥ \`+${REALISTIC_GATES.minAnnualizedPct}%\` 且分段估算 Calmar ≥ \`${REALISTIC_GATES.minCalmar}\`（由兩段各自起跑報酬串接並取兩段最大回撤，候選接近達標時須另以單一連續淨值曲線複驗）｜ 最近 180 天至少 \`${REALISTIC_GATES.minActiveSymbols}\` 個商品各成交 ≥ \`${REALISTIC_GATES.minTradesPerActiveSymbol}\` 筆。\n`);

  console.log(`### 資料期間與重採樣明細\n`);
  console.log(`| 商品 | 首根 K 棒 (UTC) | 末根收盤 (UTC / 台灣) | M5 根數 | M15 根數 | H1 根數 |`);
  console.log(`|---|---|---|---:|---:|---:|`);
  for (const sym of SYMBOLS) {
    const b = barsBySym.get(sym);
    console.log(`| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${fmtIso(b[0][0])} | ${fmtIso(b.at(-1)[0] + STEP)} / ${fmtTw(b.at(-1)[0] + STEP)} | ${b.length} | ${barCounts.get(`${sym}:M15`)} | ${barCounts.get(`${sym}:H1`)} |`);
  }
  console.log(`\n- **三段期間**：較早 6 商品段 \`${fmtTw(earlierStart)}\` ～ \`${fmtTw(earlierEnd)}\`（${earlyDays.toFixed(1)} 天）｜ 最近段 \`${fmtTw(recentStart)}\` ～ \`${fmtTw(recentEnd)}\`（${opts.recent} 天）${hasEarly5 ? `｜ 5 商品早期段 \`${fmtTw(early5Start)}\` ～ \`${fmtTw(early5End)}\`（${early5Days.toFixed(1)} 天）` : ''}\n`);

  console.log(`### 事前固定之精簡 M15／H1 日內策略池（2 週期 × 3 策略 = 6 模板，無參數掃描）\n`);
  for (const st of INTRADAY_STRATEGIES) {
    console.log(`- **\`${st.id}\`（${st.name}）**：${st.desc}`);
  }

  // -------------------------------------------------------------------------
  // Part 1: Single-Product Intraday Tradability & 0.01-Lot Check (36 candidates)
  // -------------------------------------------------------------------------
  console.log(`\n### 第一部分：單商品 M15／H1 日內可成交性與 0.01 手體檢（3000u · 1.0% · 全 ${combosAll.length} 組）\n`);
  console.log(`> 檢驗改用 M15／H1 並收緊停損至 1.2×ATR14 後，黃金（\`XAUUSD\`）與白銀（\`XAGUSD\`）在 3000u / 0.01 手下是否成功解鎖成交。\n`);
  console.log(`| 候選 | 較早 報酬/DD | 最近 報酬/DD | 5早 報酬/DD | 成交筆 [早；近；5早] | 0.01手跳過 [早；近；5早] | 跨夜筆 / 隔夜費(近) |`);
  console.log(`|---|---:|---:|---:|---|---|---:|`);
  const soloRows = combosAll.map(c => ({
    combo: c,
    res: run3([c], c.symbol === 'BTCUSD' ? [] : [c], 1.0, 1, true),
  }));
  soloRows.sort((a, b) => (b.res.E.returnPct + b.res.R.returnPct) - (a.res.E.returnPct + a.res.R.returnPct));
  for (const r of soloRows) {
    const skE = summarizeSkips(r.res.E.skips);
    const skR = summarizeSkips(r.res.R.skips);
    const sk5 = r.res.P5 ? summarizeSkips(r.res.P5.skips) : null;
    const trStr = `${r.res.E.trades.length} ； ${r.res.R.trades.length} ； ${r.res.P5 ? r.res.P5.trades.length : '—'}`;
    const mlStr = `${skE.minLot} ； ${skR.minLot} ； ${sk5 ? sk5.minLot : '—'}`;
    const swR = r.res.R.totalSwapUsd + r.res.R.openSwapUsd;
    console.log(`| \`${r.combo.key}\` 1:${r.combo.rr} | ${fmtCellRet(r.res.E)} | ${fmtCellRet(r.res.R)} | ${fmtCellRet(r.res.P5)} | ${trStr} | ${mlStr} | ${r.res.R.totalOvernightTrades} / ${fmtUsd(swR)} |`);
  }

  // -------------------------------------------------------------------------
  // Part 2: Pure M15 / H1 6-Product Fixed Portfolios (6 templates x 3 risk modes = 18 combos)
  // -------------------------------------------------------------------------
  console.log(`\n### 第二部分：純 M15／H1 六商品固定多商品組合（6 固定模板 × 3 風險配置 = 18 組，總風險 ≤ 1.0%）\n`);
  console.log(`| 判定 | 配置 | 較早 報酬/DD | 較早 最差7/30/90天 | 最近 報酬/DD | 最近 最差7/30/90天 | 5早 報酬/DD | 分段估算年化 / Calmar | 活躍商品(金銀筆) | 累計隔夜費 [早；近；5早] |`);
  console.log(`|---|---|---:|---:|---:|---:|---:|---:|---:|---|`);

  const printPortRow = (tag, label, b, g) => {
    const sE = b.E.totalSwapUsd + b.E.openSwapUsd;
    const sR = b.R.totalSwapUsd + b.R.openSwapUsd;
    const s5 = b.P5 ? b.P5.totalSwapUsd + b.P5.openSwapUsd : null;
    console.log(
      `| ${tag} | ${label} | ${fmtCellRet(b.E)} | ${fmtCellW(b.E)} | ${fmtCellRet(b.R)} | ${fmtCellW(b.R)} | ${fmtCellRet(b.P5)} | ${fmtPct(g.annPct, 1)} / ${g.calmar.toFixed(2)} | ${g.activeSymsR}/6 (${g.metalsTradesR}) | ${fmtUsd(sE)} ； ${fmtUsd(sR)} ； ${s5 != null ? fmtUsd(s5) : '—'} |`
    );
  };

  printPortRow('📌 基準1', '布蘭特 M5 1.0% (不平倉)', base1, evaluateRealisticGates(base1));
  printPortRow('📌 基準2', '布蘭特 M5 0.5% 留空', base05, evaluateRealisticGates(base05));

  const portRows = [];
  const modes = [
    { id: 'B(1.0%×1)', riskPct: 1.0, maxOpenPos: 1 },
    { id: 'A(0.5%×2)', riskPct: 0.5, maxOpenPos: 2 },
    { id: 'C(0.33%×3)', riskPct: 0.33, maxOpenPos: 3 },
  ];
  for (const tf of INTRADAY_TIMEFRAMES) {
    for (const st of INTRADAY_STRATEGIES) {
      const tplKey = `${tf.id}:${st.id}`;
      const c6 = combosByTpl.get(tplKey);
      const c5 = c6.filter(c => c.symbol !== 'BTCUSD');
      for (const m of modes) {
        const b = run3(c6, c5, m.riskPct, m.maxOpenPos, true);
        const g = evaluateRealisticGates(b);
        const tag = g.passed ? '🏆 達標' : (g.allPos && g.ddOk ? '🟡 三段正+DD≤12%' : (g.allPos ? '🔵 三段正' : '❌ 未達'));
        portRows.push({ tag, label: `${m.id} \`${tplKey}\``, b, g });
      }
    }
  }
  portRows.sort((a, b) => {
    if (a.g.passed !== b.g.passed) return a.g.passed ? -1 : 1;
    if (a.g.allPos !== b.g.allPos) return a.g.allPos ? -1 : 1;
    return b.g.calmar - a.g.calmar || b.g.annPct - a.g.annPct;
  });
  for (const row of portRows) {
    printPortRow(row.tag, row.label, row.b, row.g);
  }

  // -------------------------------------------------------------------------
  // Part 3: Per-Product Diversification Breakdown for Top 3 Portfolios (Recent 180d)
  // -------------------------------------------------------------------------
  const topShow = portRows.slice(0, 3);
  console.log(`\n### 第三部分：排名前 3 組多商品組合 — 最近 180 天逐商品分散與損益拆解\n`);
  for (const row of topShow) {
    const r = row.b.R;
    console.log(`#### ${row.tag} ${row.label}（最近 180 天平倉 ${r.trades.length} 筆、淨報酬 ${fmtPct(r.returnPct)}、收盤回撤 ${fmtDd(r.maxDdPct)}、年化 ${fmtPct(row.g.annPct, 1)}、Calmar ${row.g.calmar.toFixed(2)}）\n`);
    console.log(`| 商品 | 成交筆 (多/空) | 勝率 | 跨夜筆 | 扣隔夜費前 | 隔夜費 | 扣費後淨損益 | 跳過(手數/額度/持倉/日切禁開) |`);
    console.log(`|---|---:|---:|---:|---:|---:|---:|---|`);
    for (const sym of SYMBOLS) {
      const trs = r.trades.filter(t => t.symbol === sym);
      const longs = trs.filter(t => t.side > 0).length;
      const shorts = trs.filter(t => t.side < 0).length;
      const wins = trs.filter(t => t.netUsd > 0).length;
      const wr = trs.length ? `${((wins / trs.length) * 100).toFixed(1)}%` : '—';
      const ov = trs.filter(t => t.overnights > 0).length;
      const sw = trs.reduce((s, t) => s + (t.swapUsd || 0), 0);
      const net = trs.reduce((s, t) => s + t.netUsd, 0);
      const pre = trs.reduce((s, t) => s + (t.netUsd - (t.swapUsd || 0)), 0);
      const sk = summarizeSkips(r.skips.filter(s => s.symbol === sym));
      console.log(`| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${trs.length} (${longs}/${shorts}) | ${wr} | ${ov} | ${fmtUsd(pre)} | ${fmtUsd(sw)} | ${fmtUsd(net)} | ${sk.minLot}/${sk.budget}/${sk.posCap}/${sk.preRollover} |`);
    }
    console.log('');
  }

  const passedCount = portRows.filter(r => r.g.passed).length;
  console.log(`- **達標統計**：18 組純 M15／H1 固定多商品組合中，通過全部新務實門檻者 **${passedCount} / ${portRows.length}** 組。`);
  console.log(`- **全批次訊號對帳檢查**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次（raw = closed + open + skipped）\n`);

  return { passedCount, reconcileTotal, reconcileFail };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'analyze-intraday-m15-h1.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/analyze-intraday-m15-h1.mjs --csv-dir <MT5_CSV目錄> [--swap-json <券商隔夜費JSON>] [--flatten-before-min 15] [--no-entry-before-min 120] [--offset 2] [--capital 3000] [--warmup 30] [--recent 180]');
    process.exit(0);
  }
  const { barsBySym, filesBySym } = loadAllCsvBars(opts.csvDir, opts.offset);
  runIntradayM15H1Analysis(barsBySym, filesBySym, opts);
}
