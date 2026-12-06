import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DAY, STEP, PRODUCTS, TZ_OFFSET_SEC,
  normalizeRows,
  parseMt5Csv,
  simulatePortfolio,
} from '../replay-audit-engine.mjs';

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

/**
 * Pre-specified ORB reference markets, local DST-aware timezones, opening times,
 * and matched non-open control times (+4h later in same local timezone).
 * Fixed BEFORE inspecting any results.
 */
export const ORB_SPECS = {
  BRUSD: {
    market: '倫敦 ICE（歐盤開盤）',
    timeZone: 'Europe/London',
    openMin: 8 * 60,        // 08:00 London (DST-aware)
    controlMin: 12 * 60,    // 12:00 London (non-open midday control)
    isReferenceSession: false,
  },
  XAUUSD: {
    market: '紐約 COMEX 黃金開盤',
    timeZone: 'America/New_York',
    openMin: 8 * 60 + 20,   // 08:20 New York (DST-aware)
    controlMin: 12 * 60 + 20,
    isReferenceSession: false,
  },
  XAGUSD: {
    market: '紐約 COMEX 白銀開盤',
    timeZone: 'America/New_York',
    openMin: 8 * 60 + 25,   // 08:25 New York (DST-aware)
    controlMin: 12 * 60 + 25,
    isReferenceSession: false,
  },
  XTIUSD: {
    market: '紐約 NYMEX 原油開盤',
    timeZone: 'America/New_York',
    openMin: 9 * 60,        // 09:00 New York (DST-aware)
    controlMin: 13 * 60,
    isReferenceSession: false,
  },
  XNGUSD: {
    market: '紐約 NYMEX 天然氣開盤',
    timeZone: 'America/New_York',
    openMin: 9 * 60,        // 09:00 New York (DST-aware)
    controlMin: 13 * 60,
    isReferenceSession: false,
  },
  BTCUSD: {
    market: '紐約美股開盤參考時段（24/7 參考時段）',
    timeZone: 'America/New_York',
    openMin: 9 * 60 + 30,   // 09:30 New York (reference session)
    controlMin: 13 * 60 + 30,
    isReferenceSession: true,
  },
};

// Pre-fixed ORB rules (zero parameter sweep)
export const ORB_RULES = {
  rangeMin: 30,          // 30-min Opening Range (6 M5 bars)
  minRangeBars: 4,       // require >= 4 valid M5 bars inside the 30-min range
  breakoutWindowMin: 180,// 3-hour breakout window after range ends
  rr: 2.0,               // fixed 1:2.0 RR, SL = opposite edge of the 30-min range
  maxHoldMin: 360,       // 6-hour max hold + pre-rollover flatten
  flattenBeforeMin: 15,  // 21:45 UTC = 23:45 UTC+2 (before BTC 23:55 & commodity 23:59 close)
};

// Realistic multi-asset gates (continuous 6-product equity curve for Annualized & Calmar)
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
  }
  return out;
}

const fmtIso = ts => new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
const fmtTw = ts => new Date((ts + TZ_OFFSET_SEC) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' TW';
const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtDd = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `-${v.toFixed(d)}%`);
const fmtUsd = v => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}u`);
const fmtR = v => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(3)}R`);
const fmtHm = min => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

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
  }
  return barsBySym;
}

// Fast DST-aware local clock lookup cached per UTC hour (DST only shifts on hour boundaries)
const _tzFmtCache = new Map();
const _tzHourCache = new Map();

export function getLocalClock(tsSec, timeZone) {
  let fmt = _tzFmtCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    });
    _tzFmtCache.set(timeZone, fmt);
  }
  let hMap = _tzHourCache.get(timeZone);
  if (!hMap) {
    hMap = new Map();
    _tzHourCache.set(timeZone, hMap);
  }
  const hourKey = Math.floor(tsSec / 3600);
  let info = hMap.get(hourKey);
  if (!info) {
    const parts = fmt.formatToParts(new Date(hourKey * 3600 * 1000));
    let y = '', m = '', d = '', h = 0;
    for (const p of parts) {
      if (p.type === 'year') y = p.value;
      else if (p.type === 'month') m = p.value;
      else if (p.type === 'day') d = p.value;
      else if (p.type === 'hour') h = Number(p.value) % 24;
    }
    info = { dateKey: `${y}-${m}-${d}`, hour: h };
    hMap.set(hourKey, info);
  }
  const minInHour = Math.floor(((tsSec % 3600) + 3600) % 3600 / 60);
  return { dateKey: info.dateKey, minuteOfDay: info.hour * 60 + minInHour };
}

/**
 * Strictly causal Opening Range Breakout (ORB) signal builder.
 * - Accumulates the 30-min range [startMin, startMin + rangeMin) in local DST-aware timezone.
 * - During [startMin + rangeMin, startMin + rangeMin + breakoutWindowMin), fires AT MOST ONCE
 *   per local day on the first M5 bar whose close strictly exceeds orHigh (Long) or falls below orLow (Short).
 * - Entry occurs strictly at the next M5 bar open (`entryIdx = i + 1`, `bars[i+1][0] === bars[i][0] + STEP`).
 */
export function buildOrbSignalMap(m5Bars, timeZone, startMin, sigId, stratName) {
  const sigMap = new Map();
  const rangeEndMin = startMin + ORB_RULES.rangeMin;
  const breakEndMin = rangeEndMin + ORB_RULES.breakoutWindowMin;

  let curDay = '';
  let orHigh = -Infinity;
  let orLow = Infinity;
  let orBars = 0;
  let firedToday = false;

  for (let i = 0; i < m5Bars.length - 1; i++) {
    const bar = m5Bars[i];
    const { dateKey, minuteOfDay } = getLocalClock(bar[0], timeZone);

    if (dateKey !== curDay) {
      curDay = dateKey;
      orHigh = -Infinity;
      orLow = Infinity;
      orBars = 0;
      firedToday = false;
    }

    if (minuteOfDay >= startMin && minuteOfDay < rangeEndMin) {
      if (bar[2] > orHigh) orHigh = bar[2];
      if (bar[3] < orLow) orLow = bar[3];
      orBars++;
    } else if (!firedToday && minuteOfDay >= rangeEndMin && minuteOfDay < breakEndMin) {
      if (orBars < ORB_RULES.minRangeBars || !(orHigh > orLow)) continue;
      const close = bar[4];
      let side = 0;
      if (close > orHigh) side = 1;
      else if (close < orLow) side = -1;
      if (!side) continue;

      const nextBar = m5Bars[i + 1];
      if (nextBar[0] !== bar[0] + STEP) continue;

      const stop = side > 0 ? orLow : orHigh;
      firedToday = true;
      sigMap.set(nextBar[0], {
        id: sigId,
        i,
        side,
        stop,
        entryIdx: i + 1,
        entryTime: nextBar[0],
        stratName,
      });
    }
  }
  return sigMap;
}

function calcAvgRMetrics(res) {
  const n = res.trades.length;
  if (!n) return { n: 0, preAvgR: null, postAvgR: null, winRate: 0 };
  let preSum = 0;
  let postSum = 0;
  let wins = 0;
  for (const tr of res.trades) {
    const units = PRODUCTS[tr.symbol].units;
    const grossUsd = (tr.exit - tr.entry) * tr.side * units * tr.lots;
    const preR = tr.plannedRiskUsd > 0 ? grossUsd / tr.plannedRiskUsd : 0;
    preSum += preR;
    postSum += tr.rMultiple;
    if (tr.netUsd > 0) wins++;
  }
  return {
    n,
    preAvgR: preSum / n,
    postAvgR: postSum / n,
    winRate: (wins / n) * 100,
  };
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

export function runOrbStudy(barsBySym, opts) {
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

  // Periods: 1 continuous 6-product curve + 3 sub-periods
  const common6Start = Math.max(...SYMBOLS.map(s => barsBySym.get(s)[0][0]));
  const common6End = Math.min(...SYMBOLS.map(s => barsBySym.get(s).at(-1)[0])) + STEP;
  const cont6Start = common6Start + opts.warmup * DAY;
  const cont6End = common6End;
  const cont6Days = (cont6End - cont6Start) / DAY;

  const recentEnd = common6End;
  const recentStart = recentEnd - opts.recent * DAY;
  const earlierStart = cont6Start;
  const earlierEnd = recentStart;
  const earlyDays = (earlierEnd - earlierStart) / DAY;

  const common5Start = Math.max(...NON_BTC_SYMBOLS.map(s => barsBySym.get(s)[0][0]));
  const early5Start = common5Start + opts.warmup * DAY;
  const early5End = common6Start;
  const hasEarly5 = (early5End - early5Start) >= 35 * DAY;
  const early5Days = (early5End - early5Start) / DAY;

  // Build Open ORB and Non-Open Control combos for all 6 symbols
  const openCombos6 = [];
  const ctrlCombos6 = [];
  for (const sym of SYMBOLS) {
    const spec = ORB_SPECS[sym];
    const bars = barsBySym.get(sym);
    openCombos6.push({
      key: `${sym}:orb_open`,
      symbol: sym,
      pair: PAIR_BY_SYM[sym],
      strategies: ['orb_open'],
      stratName: `開盤 ORB (${fmtHm(spec.openMin)})`,
      rr: ORB_RULES.rr,
      digits: DIGITS_BY_SYM[sym],
      maxHoldMin: ORB_RULES.maxHoldMin,
      customSignals: buildOrbSignalMap(bars, spec.timeZone, spec.openMin, 'orb_open', `開盤 ORB (${fmtHm(spec.openMin)})`),
    });
    ctrlCombos6.push({
      key: `${sym}:orb_ctrl`,
      symbol: sym,
      pair: PAIR_BY_SYM[sym],
      strategies: ['orb_ctrl'],
      stratName: `非開盤對照 (${fmtHm(spec.controlMin)})`,
      rr: ORB_RULES.rr,
      digits: DIGITS_BY_SYM[sym],
      maxHoldMin: ORB_RULES.maxHoldMin,
      customSignals: buildOrbSignalMap(bars, spec.timeZone, spec.controlMin, 'orb_ctrl', `非開盤對照 (${fmtHm(spec.controlMin)})`),
    });
  }
  const openCombos5 = openCombos6.filter(c => c.symbol !== 'BTCUSD');
  const ctrlCombos5 = ctrlCombos6.filter(c => c.symbol !== 'BTCUSD');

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
  const runSim = (combos, days, riskPct, maxOpenPos, useFlatten) => {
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
      flattenBeforeRolloverMin: useFlatten ? ORB_RULES.flattenBeforeMin : 0,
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

  const evalBundle = (c6, c5, riskPct, maxOpenPos, useFlatten) => ({
    CONT: runSim(c6, cont6Days, riskPct, maxOpenPos, useFlatten)(cont6Start, cont6End),
    E: runSim(c6, earlyDays, riskPct, maxOpenPos, useFlatten)(earlierStart, earlierEnd),
    R: runSim(c6, opts.recent, riskPct, maxOpenPos, useFlatten)(recentStart, recentEnd),
    P5: hasEarly5 && c5.length ? runSim(c5, early5Days, riskPct, maxOpenPos, useFlatten)(early5Start, early5End) : null,
  });

  const evaluateContinuousGates = (b) => {
    const c = b.CONT;
    const annPct = (1 + c.returnPct / 100) > 0
      ? (Math.pow(1 + c.returnPct / 100, 365 / cont6Days) - 1) * 100
      : -100;
    const calmar = c.maxDdPct > 0 ? annPct / c.maxDdPct : 0;

    const subList = [b.E, b.R, ...(b.P5 ? [b.P5] : [])];
    const all3Pos = subList.every(r => r.returnPct > 0);
    const ddOk = c.maxDdPct <= REALISTIC_GATES.maxDdPct + 1e-9 && (!b.P5 || b.P5.maxDdPct <= REALISTIC_GATES.maxDdPct + 1e-9);
    const checkRoll = (res) => {
      const rw = res?.rollingWindows || [];
      const w7 = rw[0]?.worst ?? null;
      const w30 = rw[1]?.worst ?? null;
      const w90 = rw[2]?.worst ?? null;
      return {
        w7Ok: w7 != null && w7 >= REALISTIC_GATES.minWorst7dPct - 1e-9,
        w30Ok: w30 != null && w30 >= REALISTIC_GATES.minWorst30dPct - 1e-9,
        // If a sub-period is shorter than 90 days (e.g. smoke test), skip 90d only when count === 0
        w90Ok: rw[2]?.total === 0 ? true : (w90 != null && w90 >= REALISTIC_GATES.minWorst90dPct - 1e-9),
      };
    };
    const rc = checkRoll(c);
    const rp5 = b.P5 ? checkRoll(b.P5) : { w7Ok: true, w30Ok: true, w90Ok: true };
    const w7Ok = rc.w7Ok && rp5.w7Ok;
    const w30Ok = rc.w30Ok && rp5.w30Ok;
    const w90Ok = rc.w90Ok && rp5.w90Ok;
    const annOk = annPct >= REALISTIC_GATES.minAnnualizedPct - 1e-9;
    const calmarOk = calmar >= REALISTIC_GATES.minCalmar - 1e-9;

    // Active symbols & metals count evaluated on recent 180d (b.R) per agreed gate definition
    let activeSyms = 0;
    let metalsTrades = 0;
    for (const sym of SYMBOLS) {
      const cnt = b.R.trades.filter(t => t.symbol === sym).length;
      if (cnt >= REALISTIC_GATES.minTradesPerActiveSymbol) activeSyms++;
      if (sym === 'XAUUSD' || sym === 'XAGUSD') metalsTrades += cnt;
    }
    const divOk = activeSyms >= REALISTIC_GATES.minActiveSymbols;
    const passed = all3Pos && ddOk && w7Ok && w30Ok && w90Ok && annOk && calmarOk && divOk;
    return { passed, all3Pos, ddOk, w7Ok, w30Ok, w90Ok, annOk, calmarOk, divOk, annPct, calmar, activeSyms, metalsTrades };
  };

  // Print Header & Pre-Specified Protocol
  console.log(`\n## 6 商品開盤區間突破（ORB）vs 非開盤對照時段實測報告\n`);
  console.log(`- **統一帳戶與成本口徑**：起始 \`${opts.capital}u\` Pro 標準倉（最小 \`0.01\` 手、容忍 \`1.0x\`、上限 \`0.10\` 手）｜ 總同時持倉預估停損風險上限 \`≤ ${opts.maxRiskPct.toFixed(2)}%\` ｜ 佣金 \`6 USD/手\`（BTCUSD 規格表未列佣金，沿用共用假設 \`6 USD/手\`）＋滑價 \`${opts.slipBps}bps\` ｜ 實盤隔夜費 ${swapSource}（BTC 逐次日切當時價計費）｜ 單日熔斷 \`-${opts.dailyLossPct}%\`。`);
  console.log(`- **事前固定 ORB 規則（零參數掃描）**：當地時區（含真實夏令時間 DST）開盤起 **${ORB_RULES.rangeMin} 分鐘**（6 根 M5，至少 ${ORB_RULES.minRangeBars} 根有效棒）建立開盤區間；隨後 **${ORB_RULES.breakoutWindowMin / 60} 小時**內第一根收盤突破區間高／低點於下根 M5 開盤進場，每日每商品**最多 1 次**；停損＝區間對側、固定盈虧比 **1:${ORB_RULES.rr.toFixed(1)}**；最長持倉 **${ORB_RULES.maxHoldMin / 60} 小時**且於日切前 **${ORB_RULES.flattenBeforeMin} 分鐘**（\`21:45 UTC\` / \`23:45 UTC+2\`）平倉。`);
  console.log(`- **連續淨值與務實門檻**：6 商品連續實測期 \`${fmtTw(cont6Start)}\` ～ \`${fmtTw(cont6End)}\`（**${cont6Days.toFixed(1)} 天**，年化與 Calmar 皆以**單一連續淨值曲線**計算）；另附較早段（${earlyDays.toFixed(1)} 天）、最近段（${opts.recent} 天）${hasEarly5 ? `與 5 商品早期段（${early5Days.toFixed(1)} 天）` : ''}跨段檢核。\n`);

  console.log(`### 一、事前固定之各商品參考市場、開盤時段與非開盤對照時段（DST 自動轉換）\n`);
  console.log(`| 商品 | 參考市場 | 當地時區 | 開盤 ORB 時段 | 對照非開盤時段 (+4h) | 備註 |`);
  console.log(`|---|---|---|---|---|---|`);
  for (const sym of SYMBOLS) {
    const s = ORB_SPECS[sym];
    console.log(`| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${s.market} | \`${s.timeZone}\` | ${fmtHm(s.openMin)}~${fmtHm(s.openMin + ORB_RULES.rangeMin)} | ${fmtHm(s.controlMin)}~${fmtHm(s.controlMin + ORB_RULES.rangeMin)} | ${s.isReferenceSession ? 'BTC 24/7，標為參考時段' : '依當地夏令/冬令時間自動切換'} |`);
  }

  // -------------------------------------------------------------------------
  // Part 2: Per-Product Solo Comparison (Open ORB vs Non-Open Control) on Continuous 6-Product Span
  // -------------------------------------------------------------------------
  console.log(`\n### 二、單商品對照：開盤 ORB vs 非開盤對照時段（連續 ${cont6Days.toFixed(1)} 天 · 3000u · 1.0% · 0.01 手）\n`);
  console.log(`> 直接檢驗「開盤時段本身是否比非開盤時段提供更高的成本前／成本後平均 R」。\n`);
  console.log(`| 商品 | 開盤 ORB 筆數 (手數跳) | 開盤 成本前均R / 成本後均R | 開盤 淨報酬 / DD | 非開盤對照 筆數 (手數跳) | 對照 成本前均R / 成本後均R | 對照 淨報酬 / DD | 開盤優勢 Δ(成本後均R) |`);
  console.log(`|---|---:|---:|---:|---:|---:|---:|---:|`);
  for (let i = 0; i < SYMBOLS.length; i++) {
    const sym = SYMBOLS[i];
    const rOpen = runSim([openCombos6[i]], cont6Days, 1.0, 1, true)(cont6Start, cont6End);
    const rCtrl = runSim([ctrlCombos6[i]], cont6Days, 1.0, 1, true)(cont6Start, cont6End);
    const mO = calcAvgRMetrics(rOpen);
    const mC = calcAvgRMetrics(rCtrl);
    const skO = summarizeSkips(rOpen.skips);
    const skC = summarizeSkips(rCtrl.skips);
    const deltaR = (mO.postAvgR != null && mC.postAvgR != null) ? (mO.postAvgR - mC.postAvgR) : null;
    console.log(
      `| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${mO.n} (${skO.minLot}) | ${fmtR(mO.preAvgR)} / ${fmtR(mO.postAvgR)} | ${fmtPct(rOpen.returnPct)} / ${fmtDd(rOpen.maxDdPct)} | ${mC.n} (${skC.minLot}) | ${fmtR(mC.preAvgR)} / ${fmtR(mC.postAvgR)} | ${fmtPct(rCtrl.returnPct)} / ${fmtDd(rCtrl.maxDdPct)} | ${fmtR(deltaR)} |`
    );
  }

  // -------------------------------------------------------------------------
  // Part 3: Full 6-Product Account Portfolio Comparison (Continuous Equity Curve + Sub-Periods)
  // -------------------------------------------------------------------------
  const fmtRoll = r => {
    if (!r) return '—';
    const rw = r.rollingWindows || [];
    return `${fmtPct(rw[0]?.worst, 1)} / ${fmtPct(rw[1]?.worst, 1)} / ${fmtPct(rw[2]?.worst, 1)}`;
  };

  console.log(`\n### 三、完整 6 商品帳戶對照：開盤 ORB vs 非開盤對照（連續 ${cont6Days.toFixed(1)} 天淨值曲線 · 總風險 ≤ 1.0%）\n`);
  console.log(`| 判定 | 配置 | 連續期 淨報酬 / 收盤DD | 連續年化 / Calmar | 連續最差 7 / 30 / 90 天 | 5早最差 7 / 30 / 90 天 | 筆數 (成本前均R / 成本後均R) | 近${opts.recent}天活躍商品(金銀筆) | 分段報酬 [較早；最近；5早] | 累計隔夜費(連續) |`);
  console.log(`|---|---|---:|---:|---:|---:|---:|---:|---|---:|`);

  const printPortRow = (tag, label, b, g) => {
    const m = calcAvgRMetrics(b.CONT);
    const sw = b.CONT.totalSwapUsd + b.CONT.openSwapUsd;
    const subStr = `${fmtPct(b.E.returnPct)} ； ${fmtPct(b.R.returnPct)} ； ${b.P5 ? fmtPct(b.P5.returnPct) : '—'}`;
    console.log(
      `| ${tag} | ${label} | ${fmtPct(b.CONT.returnPct)} / ${fmtDd(b.CONT.maxDdPct)} | ${fmtPct(g.annPct, 1)} / ${g.calmar.toFixed(2)} | ${fmtRoll(b.CONT)} | ${fmtRoll(b.P5)} | ${m.n} (${fmtR(m.preAvgR)} / ${fmtR(m.postAvgR)}) | ${g.activeSyms}/6 (${g.metalsTrades}) | ${subStr} | ${fmtUsd(sw)} |`
    );
  };

  const b1 = evalBundle([anchorM5], [anchorM5], 1.0, 1, false);
  const b05 = evalBundle([anchorM5], [anchorM5], 0.5, 1, false);
  printPortRow('📌 基準1', '布蘭特 M5 `opening` 1.0%', b1, evaluateContinuousGates(b1));
  printPortRow('📌 基準2', '布蘭特 M5 `opening` 0.5% 留空', b05, evaluateContinuousGates(b05));

  const modes = [
    { id: 'B(1.0%×1)', riskPct: 1.0, maxOpenPos: 1 },
    { id: 'A(0.5%×2)', riskPct: 0.5, maxOpenPos: 2 },
    { id: 'C(0.33%×3)', riskPct: 0.33, maxOpenPos: 3 },
  ];

  let passCount = 0;
  for (const m of modes) {
    const bOpen = evalBundle(openCombos6, openCombos5, m.riskPct, m.maxOpenPos, true);
    const gOpen = evaluateContinuousGates(bOpen);
    if (gOpen.passed) passCount++;
    const tagO = gOpen.passed ? '🏆 達標' : (gOpen.all3Pos && gOpen.ddOk ? '🟡 三段正+DD≤12%' : (gOpen.all3Pos ? '🔵 三段正' : '❌ 未達'));
    printPortRow(tagO, `開盤 ORB ${m.id}`, bOpen, gOpen);

    const bCtrl = evalBundle(ctrlCombos6, ctrlCombos5, m.riskPct, m.maxOpenPos, true);
    const gCtrl = evaluateContinuousGates(bCtrl);
    const tagC = gCtrl.passed ? '🏆 達標(對照)' : '⚪ 對照組';
    printPortRow(tagC, `非開盤對照 ${m.id}`, bCtrl, gCtrl);
  }

  console.log(`\n- **達標統計**：3 組開盤 ORB 完整帳戶配置中，通過全部新務實門檻者 **${passCount} / 3** 組。`);
  console.log(`- **全批次訊號對帳檢查**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次（raw = closed + open + skipped）\n`);

  return { passCount, reconcileTotal, reconcileFail };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'analyze-orb-study.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/analyze-orb-study.mjs --csv-dir <MT5_CSV目錄> [--swap-json <券商隔夜費JSON>] [--offset 2] [--capital 3000] [--warmup 30] [--recent 180]');
    process.exit(0);
  }
  const barsBySym = loadAllCsvBars(opts.csvDir, opts.offset);
  runOrbStudy(barsBySym, opts);
}
