import fs from 'node:fs';
import path from 'node:path';
import {
  DAY, STEP, PRODUCTS, STRATEGIES, TZ_OFFSET_SEC,
  normalizeRows,
  parseMt5Csv,
  prewarmSingleStrategySignals,
  simulatePortfolio,
  findWorstRollingWindow,
} from '../replay-audit-engine.mjs';

const DEFAULT_RR = {
  XAUUSD: 3,
  XAGUSD: 3,
  BRUSD:  2,
  XTIUSD: 3,
  XNGUSD: 3,
  BTCUSD: 1,
};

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
    maxHoldMin: 240,
    dailyLossPct: 5.0,
    topN: 15,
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
    else if (a === '--max-hold') out.maxHoldMin = Number(argv[++i]);
    else if (a === '--daily-loss') out.dailyLossPct = Number(argv[++i]);
    else if (a === '--top') out.topN = Math.max(5, Math.round(Number(argv[++i]) || 15));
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

function buildFixedCandidatePool() {
  const anchor = {
    key: 'BRUSD:opening',
    symbol: 'BRUSD',
    pair: PAIR_BY_SYM.BRUSD,
    strategies: ['opening'],
    stratName: STRATEGIES.opening.name,
    rr: DEFAULT_RR.BRUSD,
    digits: DIGITS_BY_SYM.BRUSD,
  };

  const orderedSyms = ['XAUUSD', 'XAGUSD', 'BRUSD', 'XTIUSD', 'XNGUSD', 'BTCUSD'];
  const stratIds = Object.keys(STRATEGIES).filter(id => id !== 'bookImbalance');
  const others = [];

  for (const sym of orderedSyms) {
    const group = PRODUCTS[sym]?.group;
    for (const stratId of stratIds) {
      if (!STRATEGIES[stratId].groups.includes(group)) continue;
      if (sym === 'BRUSD' && stratId === 'opening') continue;
      others.push({
        key: `${sym}:${stratId}`,
        symbol: sym,
        pair: PAIR_BY_SYM[sym],
        strategies: [stratId],
        stratName: STRATEGIES[stratId].name,
        rr: DEFAULT_RR[sym],
        digits: DIGITS_BY_SYM[sym],
      });
    }
  }
  return { anchor, others };
}

function getDailyReturnMap(dailyEquityPoints) {
  const map = new Map();
  for (let i = 1; i < dailyEquityPoints.length; i++) {
    const prevEq = dailyEquityPoints[i - 1][1];
    const [ts, eq] = dailyEquityPoints[i];
    if (prevEq > 0) map.set(ts, (eq / prevEq - 1) * 100);
  }
  return map;
}

function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = out[out.length - 1];
    if (cur[0] <= last[1]) last[1] = Math.max(last[1], cur[1]);
    else out.push([cur[0], cur[1]]);
  }
  return out;
}

function getHoldIntervals(res, endTs) {
  const raw = [];
  for (const t of res.trades) raw.push([t.entryTime, Math.min(endTs, t.exitTime)]);
  for (const p of res.openPositions) raw.push([p.entryTime, endTs]);
  return mergeIntervals(raw);
}

function intervalTotalSec(intervals) {
  let s = 0;
  for (const [a, b] of intervals) s += Math.max(0, b - a);
  return s;
}

function intervalIntersectionSec(a, b) {
  let i = 0, j = 0, sec = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]);
    const hi = Math.min(a[i][1], b[j][1]);
    if (hi > lo) sec += hi - lo;
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return sec;
}

function computeComplementStats(anchorRes, candRes, endTs) {
  const aRetMap = getDailyReturnMap(anchorRes.dailyEquityPoints);
  const cRetMap = getDailyReturnMap(candRes.dailyEquityPoints);

  let brentLossDays = 0;
  let candWinOnLoss = 0;
  let candLossOnLoss = 0;
  let candZeroOnLoss = 0;
  let candSumOnLoss = 0;

  for (const [ts, aRet] of aRetMap) {
    if (aRet < -1e-6) {
      brentLossDays++;
      const cRet = cRetMap.get(ts) ?? 0;
      candSumOnLoss += cRet;
      if (cRet > 1e-6) candWinOnLoss++;
      else if (cRet < -1e-6) candLossOnLoss++;
      else candZeroOnLoss++;
    }
  }

  const w7 = findWorstRollingWindow(anchorRes.dailyEquityPoints, 7);
  const w30 = findWorstRollingWindow(anchorRes.dailyEquityPoints, 30);
  const candEqByTs = new Map(candRes.dailyEquityPoints);

  const windowReturn = w => {
    if (!w) return null;
    const s = candEqByTs.get(w.startTs);
    const e = candEqByTs.get(w.endTs);
    if (s == null || e == null || s <= 0) return null;
    return (e / s - 1) * 100;
  };

  const brentIntervals = getHoldIntervals(anchorRes, endTs);
  const candIntervals = getHoldIntervals(candRes, endTs);
  const brentHoldSec = intervalTotalSec(brentIntervals);
  const overlapSec = intervalIntersectionSec(brentIntervals, candIntervals);

  return {
    brentLossDays,
    candWinOnLoss,
    candLossOnLoss,
    candZeroOnLoss,
    downsideOverlapPct: brentLossDays > 0 ? (candLossOnLoss / brentLossDays) * 100 : 0,
    avgRetOnBrentLoss: brentLossDays > 0 ? candSumOnLoss / brentLossDays : 0,
    w7Window: w7,
    w30Window: w30,
    candAtBrentW7: windowReturn(w7),
    candAtBrentW30: windowReturn(w30),
    brentHoldHours: brentHoldSec / 3600,
    holdOverlapPct: brentHoldSec > 0 ? (overlapSec / brentHoldSec) * 100 : 0,
  };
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

function extractPeriodMetrics(res, compCand = null) {
  const sk = summarizeSkips(res.skips);
  const rw = res.rollingWindows || [];
  const compTrades = compCand
    ? res.trades.filter(tr => tr.symbol === compCand.symbol && tr.stratKey === compCand.strategies[0]).length
    : res.trades.length;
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

export function runComplementarityAnalysis(barsBySym, filesBySym, opts) {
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
    throw new Error(`較早段長度不足：common6Start + warmup >= recentStart`);
  }

  const starts5 = NON_BTC_SYMBOLS.map(s => barsBySym.get(s)[0][0]);
  const common5Start = Math.max(...starts5);
  const early5Start = common5Start + opts.warmup * DAY;
  const early5End = common6Start;
  const hasEarly5 = (early5End - early5Start) >= 35 * DAY;

  const { anchor, others } = buildFixedCandidatePool();
  const allCands = [anchor, ...others];
  const commPerLot = opts.feePer01 * 10;
  const slipRate = opts.slipBps / 10000;
  for (const sym of SYMBOLS) {
    const bars = barsBySym.get(sym) || [];
    prewarmSingleStrategySignals(allCands.filter(c => c.symbol === sym), bars, commPerLot, slipRate, signalCache);
  }

  const makeParams = (days, riskPct, maxOpenPos, useTotalCap = true) => ({
    days,
    capital: opts.capital,
    accountType: 'standard',
    sizingMode: 'pct',
    riskPct,
    fixedRiskUsd: opts.capital * (riskPct / 100),
    maxTotalOpenRiskPct: useTotalCap ? opts.maxRiskPct : 0,
    skipMinLot: true,
    minLotTol: 1.0,
    maxLot: 0.10,
    maxOpenPos,
    maxPerSym: 1,
    dailyLossPct: opts.dailyLossPct,
    maxHoldMin: opts.maxHoldMin,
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

  // -------------------------------------------------------------------------
  // Print Dataset & Pool Header
  // -------------------------------------------------------------------------
  console.log(`\n## 6 商品互補性診斷與共用風險預算實測報告\n`);
  console.log(`- **帳戶參數**：起始 \`${opts.capital}u\` 標準倉（最小 \`0.01\` 手、容忍 \`1.0x\`、上限 \`0.10\` 手）｜ 單日熔斷 \`-${opts.dailyLossPct}%\` ｜ 最大持倉 \`${opts.maxHoldMin}\` 分 ｜ 費用 \`${opts.feePer01}u/0.1手\` ｜ 滑價 \`${opts.slipBps}bps\` ｜ 券商時區 \`UTC+${opts.offset}\` ｜ 日界 \`UTC+8\`\n`);

  console.log(`### 資料期間與讀檔明細\n`);
  console.log(`| 商品 | 讀入檔案數 | 首根 K 棒 (UTC) | 末根收盤 (UTC / 台灣) | M5 總根數 |`);
  console.log(`|---|---:|---|---|---:|`);
  for (const sym of SYMBOLS) {
    const b = barsBySym.get(sym);
    const files = filesBySym.get(sym);
    console.log(`| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${files.length} | ${fmtIso(b[0][0])} | ${fmtIso(b.at(-1)[0] + STEP)} / ${fmtTw(b.at(-1)[0] + STEP)} | ${b.length} |`);
  }

  const earlyDaysActual = (earlierEnd - earlierStart) / DAY;
  const early5RawDays = (early5End - common5Start) / DAY;
  const early5EffDays = (early5End - early5Start) / DAY;
  console.log(`\n- **6 商品較早段（含暖機）**：共同起點 \`${fmtTw(common6Start)}\` ＋ 暖機 \`${opts.warmup}\` 天 → 實測 \`${fmtTw(earlierStart)}\` ～ \`${fmtTw(earlierEnd)}\`（有效 **${earlyDaysActual.toFixed(1)} 天**）`);
  console.log(`- **6 商品最近段**：\`${fmtTw(recentStart)}\` ～ \`${fmtTw(recentEnd)}\`（**${opts.recent} 天**）`);
  if (hasEarly5) {
    console.log(`- **5 商品早期對照（不含 BTC）**：共同起點 \`${fmtTw(common5Start)}\` ～ \`${fmtTw(early5End)}\`（原始 ${early5RawDays.toFixed(1)} 天；扣除前端暖機 ${opts.warmup} 天後，實際重跑有效區間縮短為 **${early5EffDays.toFixed(1)} 天**：\`${fmtTw(early5Start)}\` ～ \`${fmtTw(early5End)}\`）`);
  } else {
    console.log(`- **5 商品早期對照（不含 BTC）**：共同起點 \`${fmtTw(common5Start)}\` 至六商品起點僅 ${early5RawDays.toFixed(1)} 天，扣除暖機後不足 35 天，不列入早期測試。`);
  }

  console.log(`\n### 實測固定盈虧比（Fixed RR）候選池（基準 1 組 + 候選 ${others.length} 組）\n`);
  console.log(`- **基準錨點**：\`BRUSD:opening\` (1:${DEFAULT_RR.BRUSD})`);
  for (const sym of ['XAUUSD', 'XAGUSD', 'BRUSD', 'XTIUSD', 'XNGUSD', 'BTCUSD']) {
    const list = others.filter(o => o.symbol === sym).map(o => `\`${o.strategies[0]}\``).join('、');
    console.log(`- **${PAIR_BY_SYM[sym]} (1:${DEFAULT_RR[sym]})**：${list}`);
  }

  // -------------------------------------------------------------------------
  // Baselines (Brent 1.0% cap=1.0%, Legacy reference, Brent 0.5% cap=1.0%)
  // -------------------------------------------------------------------------
  const pB1Early = makeParams(Math.ceil(earlyDaysActual), 1.0, 1, true);
  const pB1Recent = makeParams(opts.recent, 1.0, 1, true);
  const b1EarlyRes = runSim([anchor], pB1Early, earlierStart, earlierEnd);
  const b1RecentRes = runSim([anchor], pB1Recent, recentStart, recentEnd);

  const bLegacyEarly = runSim([anchor], makeParams(Math.ceil(earlyDaysActual), 1.0, 1, false), earlierStart, earlierEnd);
  const bLegacyRecent = runSim([anchor], makeParams(opts.recent, 1.0, 1, false), recentStart, recentEnd);

  const pB2Early = makeParams(Math.ceil(earlyDaysActual), 0.5, 1, true);
  const pB2Recent = makeParams(opts.recent, 0.5, 1, true);
  const b2EarlyRes = runSim([anchor], pB2Early, earlierStart, earlierEnd);
  const b2RecentRes = runSim([anchor], pB2Recent, recentStart, recentEnd);

  const b1E = extractPeriodMetrics(b1EarlyRes);
  const b1R = extractPeriodMetrics(b1RecentRes);
  const b2E = extractPeriodMetrics(b2EarlyRes);
  const b2R = extractPeriodMetrics(b2RecentRes);

  // -------------------------------------------------------------------------
  // Phase 1: Single-Strategy Complementarity Diagnostics
  // -------------------------------------------------------------------------
  const phase1 = [];
  for (const cand of others) {
    const sEarly = runSim([cand], pB1Early, earlierStart, earlierEnd);
    const sRecent = runSim([cand], pB1Recent, recentStart, recentEnd);
    const cEarly = computeComplementStats(b1EarlyRes, sEarly, earlierEnd);
    const cRecent = computeComplementStats(b1RecentRes, sRecent, recentEnd);
    const mE = extractPeriodMetrics(sEarly);
    const mR = extractPeriodMetrics(sRecent);
    phase1.push({ cand, mE, mR, cEarly, cRecent });
  }

  const w7EStr = b1EarlyRes.rollingWindows[0]?.worst != null ? fmtPct(b1EarlyRes.rollingWindows[0].worst) : '—';
  const w7RStr = b1RecentRes.rollingWindows[0]?.worst != null ? fmtPct(b1RecentRes.rollingWindows[0].worst) : '—';
  const w30EStr = b1EarlyRes.rollingWindows[1]?.worst != null ? fmtPct(b1EarlyRes.rollingWindows[1].worst) : '—';
  const w30RStr = b1RecentRes.rollingWindows[1]?.worst != null ? fmtPct(b1RecentRes.rollingWindows[1].worst) : '—';

  const b1W7E = findWorstRollingWindow(b1EarlyRes.dailyEquityPoints, 7);
  const b1W30E = findWorstRollingWindow(b1EarlyRes.dailyEquityPoints, 30);
  const b1W7R = findWorstRollingWindow(b1RecentRes.dailyEquityPoints, 7);
  const b1W30R = findWorstRollingWindow(b1RecentRes.dailyEquityPoints, 30);

  console.log(`\n### 第一階段：單策略獨立診斷與布蘭特互補性（3000u · 1% · 0.01 手 · 全 ${others.length} 個候選）\n`);
  console.log(`- **布蘭特基準（含手續費/滑價進停損額度）**：較早段 報酬 **${fmtPct(b1E.retPct)}** / 回撤 **${fmtDd(b1E.maxDdPct)}**（最差7天 ${w7EStr} [${b1W7E ? `${fmtTw(b1W7E.startTs)}~${fmtTw(b1W7E.endTs)}` : '—'}]，最差30天 ${w30EStr}）；最近段 報酬 **${fmtPct(b1R.retPct)}** / 回撤 **${fmtDd(b1R.maxDdPct)}**（最差7天 ${w7RStr} [${b1W7R ? `${fmtTw(b1W7R.startTs)}~${fmtTw(b1W7R.endTs)}` : '—'}]，最差30天 ${w30RStr}）`);
  console.log(`- **布蘭特純淨價停損舊口徑對照（不計手續費佔額）**：較早段 ${fmtPct(bLegacyEarly.returnPct)} / ${fmtDd(bLegacyEarly.maxDdPct)}；最近段 ${fmtPct(bLegacyRecent.returnPct)} / ${fmtDd(bLegacyRecent.maxDdPct)}\n`);

  const sortedP1 = [...phase1].sort((a, b) => {
    const aPos = (a.mE.retPct > 0 ? 1 : 0) + (a.mR.retPct > 0 ? 1 : 0);
    const bPos = (b.mE.retPct > 0 ? 1 : 0) + (b.mR.retPct > 0 ? 1 : 0);
    if (bPos !== aPos) return bPos - aPos;
    return (b.mE.retPct + b.mR.retPct) - (a.mE.retPct + a.mR.retPct);
  });

  console.log(`| 候選 (` + `商品:策略 1:RR` + `) | 較早 單跑報酬 / 回撤 (筆/手數跳) | 最近 單跑報酬 / 回撤 (筆/手數跳) | 布蘭特虧損日(較早 賺/虧/零 · 均報酬) | 布蘭特虧損日(最近 賺/虧/零 · 均報酬) | 布蘭特最差7天表現(早 / 近) | 布蘭特最差30天表現(早 / 近) | 持倉重疊(早 / 近) |`);
  console.log(`|---|---|---|---:|---:|---:|---:|---:|`);
  for (const row of sortedP1) {
    const { cand, mE, mR, cEarly, cRecent } = row;
    const eLossStr = `${cEarly.candWinOnLoss}/${cEarly.candLossOnLoss}/${cEarly.candZeroOnLoss} (${fmtPct(cEarly.avgRetOnBrentLoss)})`;
    const rLossStr = `${cRecent.candWinOnLoss}/${cRecent.candLossOnLoss}/${cRecent.candZeroOnLoss} (${fmtPct(cRecent.avgRetOnBrentLoss)})`;
    console.log(
      `| \`${cand.key}\` 1:${cand.rr} | ${fmtPct(mE.retPct)} / ${fmtDd(mE.maxDdPct)} (${mE.trades}/${mE.sk.minLot}) | ${fmtPct(mR.retPct)} / ${fmtDd(mR.maxDdPct)} (${mR.trades}/${mR.sk.minLot}) | ${eLossStr} | ${rLossStr} | ${fmtPct(cEarly.candAtBrentW7)} / ${fmtPct(cRecent.candAtBrentW7)} | ${fmtPct(cEarly.candAtBrentW30)} / ${fmtPct(cRecent.candAtBrentW30)} | ${cEarly.holdOverlapPct.toFixed(1)}% / ${cRecent.holdOverlapPct.toFixed(1)}% |`
    );
  }

  // -------------------------------------------------------------------------
  // Phase 2: Shared-Account Risk-Budget-Matched Portfolio Comparisons
  // -------------------------------------------------------------------------
  console.log(`\n### 第二階段：共用帳戶嚴控總停損風險 ≤ ${opts.maxRiskPct.toFixed(2)}% 對照\n`);
  console.log(`- **同 K 棒訊號排序規則**：固定以 \`BRUSD:opening\` 優先佔用剩餘風險額度，其後才是配對候選（兩組訊號於同一根 M5 開盤同時觸發的次數已獨立列出為「同K衝突」）。`);
  console.log(`- **預先訂定之入選條件（同時滿足才算達標）**：(1) 較早段與最近段**兩段收盤最大回撤皆嚴格低於**布蘭特 1% 基準（< ${fmtDd(b1E.maxDdPct)} 且 < ${fmtDd(b1R.maxDdPct)}）；(2) 兩段**最差 7 天與最差 30 天皆優於**布蘭特 1% 基準；(3) 補位策略於兩段**各至少實際成交 10 筆平倉**（排除靠空手或卡 0.01 手縮水）。`);
  console.log(`- **同商品多策略說明**：配對 \`BRUSD:*\` 同屬布蘭特原油時，仍受單商品最多 1 倉（\`maxPerSym = 1\`）保護，不會對同一商品重複疊倉。\n`);

  const evaluatePair = (cand, riskPct, maxOpenPos) => {
    const pEarly = makeParams(Math.ceil(earlyDaysActual), riskPct, maxOpenPos, true);
    const pRecent = makeParams(opts.recent, riskPct, maxOpenPos, true);
    const rE = runSim([anchor, cand], pEarly, earlierStart, earlierEnd);
    const rR = runSim([anchor, cand], pRecent, recentStart, recentEnd);
    const mE = extractPeriodMetrics(rE, cand);
    const mR = extractPeriodMetrics(rR, cand);

    const ddImprovedBoth = mE.maxDdPct < b1E.maxDdPct - 1e-6 && mR.maxDdPct < b1R.maxDdPct - 1e-6;
    const beatsB2Dd = mE.maxDdPct < b2E.maxDdPct - 1e-6 && mR.maxDdPct < b2R.maxDdPct - 1e-6;
    const w7ImprovedBoth = (mE.w7 ?? -999) > (b1E.w7 ?? -999) + 1e-6 && (mR.w7 ?? -999) > (b1R.w7 ?? -999) + 1e-6;
    const w30ImprovedBoth = (mE.w30 ?? -999) > (b1E.w30 ?? -999) + 1e-6 && (mR.w30 ?? -999) > (b1R.w30 ?? -999) + 1e-6;
    const enoughTrades = mE.compTrades >= 10 && mR.compTrades >= 10;
    const passed = ddImprovedBoth && w7ImprovedBoth && w30ImprovedBoth && enoughTrades;
    const avgDdReduction = ((b1E.maxDdPct - mE.maxDdPct) + (b1R.maxDdPct - mR.maxDdPct)) / 2;

    return { cand, mE, mR, passed, enoughTrades, ddImprovedBoth, beatsB2Dd, avgDdReduction };
  };

  const runModeTable = (modeTitle, riskPct, maxOpenPos, includeB2) => {
    const rows = others.map(cand => evaluatePair(cand, riskPct, maxOpenPos));
    rows.sort((a, b) => {
      if (a.passed !== b.passed) return a.passed ? -1 : 1;
      if (a.enoughTrades !== b.enoughTrades) return a.enoughTrades ? -1 : 1;
      if (a.ddImprovedBoth !== b.ddImprovedBoth) return a.ddImprovedBoth ? -1 : 1;
      return b.avgDdReduction - a.avgDdReduction || (b.mE.retPct + b.mR.retPct) - (a.mE.retPct + a.mR.retPct);
    });

    const passCount = rows.filter(r => r.passed).length;
    const beatsB2Count = rows.filter(r => r.passed && r.beatsB2Dd).length;
    const ddOnlyCount = rows.filter(r => r.enoughTrades && r.ddImprovedBoth).length;
    if (includeB2) {
      console.log(`\n#### ${modeTitle}（通過全部入選條件：**${passCount} / ${rows.length}** 組；同時低於 0.5% 留空基準：**${beatsB2Count}** 組；兩段回撤皆降（≥10筆）：**${ddOnlyCount} / ${rows.length}** 組）\n`);
    } else {
      console.log(`\n#### ${modeTitle}（通過全部入選條件：**${passCount} / ${rows.length}** 組；兩段回撤皆降（≥10筆）：**${ddOnlyCount} / ${rows.length}** 組）\n`);
    }
    console.log(`| 判定 | 配置 | 較早 報酬 / 收盤回撤 (壓力) | 較早 最差7 / 30 / 90天 | 較早 平/持 (補位筆 · 跳:手數/額度/持倉 · 衝突) | 最近 報酬 / 收盤回撤 (壓力) | 最近 最差7 / 30 / 90天 | 最近 平/持 (補位筆 · 跳:手數/額度/持倉 · 衝突) | 實際風險均/峰% · 跳空超額(筆/u) |`);
    console.log(`|---|---|---:|---:|---|---:|---:|---|---|`);

    const fmtRow = (tag, label, mE, mR) => {
      const eSkip = `${mE.sk.minLot}/${mE.sk.budget}/${mE.sk.posCap}`;
      const rSkip = `${mR.sk.minLot}/${mR.sk.budget}/${mR.sk.posCap}`;
      const riskStr = `早 ${mE.avgRiskPct.toFixed(2)}/${mE.peakRiskPct.toFixed(2)}% · 近 ${mR.avgRiskPct.toFixed(2)}/${mR.peakRiskPct.toFixed(2)}% · 缺口(${mE.gapSlCount + mR.gapSlCount}/${(mE.gapExcessUsd + mR.gapExcessUsd).toFixed(1)}u)`;
      return `| ${tag} | ${label} | ${fmtPct(mE.retPct)} / ${fmtDd(mE.maxDdPct)} (${fmtDd(mE.stressMaxDdPct)}) | ${fmtPct(mE.w7, 1)} / ${fmtPct(mE.w30, 1)} / ${fmtPct(mE.w90, 1)} | ${mE.trades}/${mE.open} (${mE.compTrades} · ${eSkip} · ${mE.tieCount}) | ${fmtPct(mR.retPct)} / ${fmtDd(mR.maxDdPct)} (${fmtDd(mR.stressMaxDdPct)}) | ${fmtPct(mR.w7, 1)} / ${fmtPct(mR.w30, 1)} / ${fmtPct(mR.w90, 1)} | ${mR.trades}/${mR.open} (${mR.compTrades} · ${rSkip} · ${mR.tieCount}) | ${riskStr} |`;
    };

    console.log(fmtRow('📌 基準1', '布蘭特 1.0% 單槽', b1E, b1R));
    if (includeB2) console.log(fmtRow('📌 基準2', '布蘭特 0.5% 留空', b2E, b2R));

    const limit = Math.max(opts.topN, passCount);
    for (let i = 0; i < Math.min(limit, rows.length); i++) {
      const r = rows[i];
      let badge;
      if (r.passed) {
        badge = includeB2 ? (r.beatsB2Dd ? '✅ 達標(勝0.5%)' : '✅ 達標(勝1%)') : '✅ 達標';
      } else if (!r.enoughTrades) {
        badge = '⚪ 補位<10筆';
      } else if (r.ddImprovedBoth) {
        badge = '🟡 僅降DD';
      } else {
        badge = '❌ 未達';
      }
      console.log(fmtRow(badge, `布蘭特 ＋ \`${r.cand.key}\``, r.mE, r.mR));
    }
    return rows;
  };

  const modeBRows = runModeTable('模式 B：1% 單槽分時共用（single-slot 1.0%，maxOpenPos = 1）', 1.0, 1, false);
  const modeARows = runModeTable('模式 A：等權縮倉並行（each 0.5%，total open risk ≤ 1.0%，maxOpenPos = 2）', 0.5, 2, true);

  // -------------------------------------------------------------------------
  // Phase 3: 5-Product Early Period Cross-Check (excl. BTC)
  // -------------------------------------------------------------------------
  if (hasEarly5) {
    const p5B1 = makeParams(Math.ceil(early5EffDays), 1.0, 1, true);
    const p5B2 = makeParams(Math.ceil(early5EffDays), 0.5, 1, true);
    const r5B1 = runSim([anchor], p5B1, early5Start, early5End);
    const r5B2 = runSim([anchor], p5B2, early5Start, early5End);
    const m5B1 = extractPeriodMetrics(r5B1);
    const m5B2 = extractPeriodMetrics(r5B2);

    const pickTopNonBtc = modeRows => {
      const passedNonBtc = modeRows.filter(r => r.passed && r.cand.symbol !== 'BTCUSD');
      if (passedNonBtc.length >= 5) return passedNonBtc.map(r => r.cand);
      return modeRows.filter(r => r.cand.symbol !== 'BTCUSD').slice(0, 5).map(r => r.cand);
    };

    const topB = pickTopNonBtc(modeBRows);
    const topA = pickTopNonBtc(modeARows);

    console.log(`\n### 第三階段：5 商品較早期段跨段驗證（不含 BTC · 有效區間 \`${fmtTw(early5Start)}\` ～ \`${fmtTw(early5End)}\`，共 ${early5EffDays.toFixed(1)} 天）\n`);
    console.log(`| 模式 | 配置 | 淨報酬 / 收盤回撤 (壓力) | 最差 7 / 30 / 90 天 | 已平/持 (補位筆) | 跳過(手數/額度/持倉) | 同K衝突 | 均/峰風險% | 跳空超額(筆/u) |`);
    console.log(`|---|---|---:|---:|---:|---|---:|---:|---:|`);

    const print5Row = (modeLbl, name, m) => {
      console.log(
        `| ${modeLbl} | ${name} | ${fmtPct(m.retPct)} / ${fmtDd(m.maxDdPct)} (${fmtDd(m.stressMaxDdPct)}) | ${fmtPct(m.w7, 1)} / ${fmtPct(m.w30, 1)} / ${fmtPct(m.w90, 1)} | ${m.trades}/${m.open} (${m.compTrades}) | ${m.sk.minLot}/${m.sk.budget}/${m.sk.posCap} | ${m.tieCount} | ${m.avgRiskPct.toFixed(2)}/${m.peakRiskPct.toFixed(2)}% | ${m.gapSlCount}/${m.gapExcessUsd.toFixed(1)}u |`
      );
    };
    print5Row('📌 基準1', '布蘭特 1.0%', m5B1);
    print5Row('📌 基準2', '布蘭特 0.5%', m5B2);
    for (const c of topB) {
      const m = extractPeriodMetrics(runSim([anchor, c], p5B1, early5Start, early5End), c);
      print5Row('模式 B', `布蘭特＋\`${c.key}\``, m);
    }
    for (const c of topA) {
      const m = extractPeriodMetrics(runSim([anchor, c], makeParams(Math.ceil(early5EffDays), 0.5, 2, true), early5Start, early5End), c);
      print5Row('模式 A', `布蘭特＋\`${c.key}\``, m);
    }
  }

  console.log(`\n- **全批次訊號對帳檢查**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次（raw = closed + open + skipped）\n`);

  return {
    poolCount: others.length,
    modeBPass: modeBRows.filter(r => r.passed).length,
    modeAPass: modeARows.filter(r => r.passed).length,
    earlyDaysActual,
    early5EffDays: hasEarly5 ? early5EffDays : 0,
    reconcileTotal,
    reconcileFail,
  };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'analyze-complementarity.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/analyze-complementarity.mjs --csv-dir <MT5_CSV目錄> [--offset 2] [--capital 3000] [--warmup 30] [--recent 180] [--max-risk-pct 1.0]');
    process.exit(0);
  }
  const { barsBySym, filesBySym } = loadAllCsvBars(opts.csvDir, opts.offset);
  runComplementarityAnalysis(barsBySym, filesBySym, opts);
}
