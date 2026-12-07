/**
 * 4-Major-FX D1 20/10 Re-Audit with Verified MT5 Pro Swap Specs
 *
 * Compares 4 major FX pairs (EURUSD, GBPUSD, USDJPY, AUDUSD) on their full effective D1 period:
 *   1) Primary: Current MT5 Pro Swap (`broker-swap-pro.json`, incl. USDJPY per-rollover JPY->USD) x 6 USD/lot comm
 *   2) Control: Zero-Swap Control x 6 USD/lot comm (direct comparison with prior run)
 *   3) Sensitivity: Current MT5 Pro Swap x 12 USD/lot comm (6 USD one-way)
 *
 * Usage:
 *   node scripts/audit-fx-d1-pro-swap.mjs --fx-dir <4直盤FX_CSV目錄> [--swap-json broker-swap-pro.json] [--offset-mode us_dst] [--capital 3000] [--recent 180]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DAY, STEP, PRODUCTS,
  parseMt5Csv,
  simulatePortfolio,
  TZ_OFFSET_SEC,
} from '../replay-audit-engine.mjs';
import { normalizeRows } from '../replay-combo-engine.mjs';
import { FX_SYMBOLS, D1_RULES, D1_GATES, buildD1DonchianSignals } from './analyze-d1-trend.mjs';

const DIGITS_BY_SYM = { EURUSD: 5, GBPUSD: 5, USDJPY: 3, AUDUSD: 5 };
const FILE_PATTERNS = {
  EURUSD: /^EURUSD/i,
  GBPUSD: /^GBPUSD/i,
  USDJPY: /^USDJPY/i,
  AUDUSD: /^AUDUSD/i,
};

const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtDd  = (v) => (v == null || !Number.isFinite(v) ? '—' : `-${Math.abs(v).toFixed(2)}%`);
const fmtUsd = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}u`);
const fmtR   = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(3)}R`);
const fmtTw  = (sec) => {
  const d = new Date((sec + TZ_OFFSET_SEC) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} TW`;
};

function parseArgs(argv) {
  const out = {
    fxDir: null,
    swapJson: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../broker-swap-pro.json'),
    offsetMode: 'us_dst',
    capital: 3000,
    recent: 180,
    slipBpsRoundTurn: 2,
    dailyLossPct: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fx-dir' || a === '--csv-dir') out.fxDir = argv[++i];
    else if (a === '--swap-json') out.swapJson = argv[++i];
    else if (a === '--offset-mode') out.offsetMode = argv[++i];
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--recent') out.recent = Number(argv[++i]);
  }
  return out;
}

function loadFxBars(fxDir, offsetMode) {
  const files = fs.readdirSync(fxDir).filter(f => f.toLowerCase().endsWith('.csv'));
  const bySym = new Map();
  const offsetArg = offsetMode === 'us_dst' ? 'us_dst' : 2;
  for (const sym of FX_SYMBOLS) {
    const matched = files.filter(f => FILE_PATTERNS[sym].test(f));
    if (!matched.length) throw new Error(`找不到 ${sym} 的 M5 CSV（目錄：${fxDir}）`);
    const combined = [];
    for (const f of matched) {
      const text = fs.readFileSync(path.join(fxDir, f), 'utf8');
      for (const row of parseMt5Csv(text, offsetArg)) combined.push(row);
    }
    bySym.set(sym, normalizeRows(combined));
  }
  return bySym;
}

function summarizeCosts(trades) {
  let n = 0, gross = 0, comm = 0, slip = 0, swap = 0, net = 0, postRSum = 0;
  for (const tr of trades) {
    n++;
    gross += tr.grossUsd ?? 0;
    comm += tr.commUsd ?? 0;
    slip += tr.slipUsd ?? 0;
    swap += tr.swapUsd ?? 0;
    net += tr.netUsd ?? 0;
    const risk = tr.plannedRiskUsd > 0 ? tr.plannedRiskUsd : 1;
    postRSum += (tr.netUsd ?? 0) / risk;
  }
  return { n, gross, comm, slip, swap, net, postAvgR: n ? postRSum / n : null };
}

function fmtRoll(res) {
  if (!res) return '—';
  const rw = res.rollingWindows || [];
  return `${fmtPct(rw[0]?.worst, 1)} / ${fmtPct(rw[1]?.worst, 1)} / ${fmtPct(rw[2]?.worst, 1)}`;
}

export function runFxD1ProSwapAudit(barsBySym, opts) {
  const proSwapSpecs = {};
  const zeroSwapSpecs = {};
  const rawSwap = JSON.parse(fs.readFileSync(opts.swapJson, 'utf8'));
  for (const sym of FX_SYMBOLS) {
    if (!rawSwap[sym]) throw new Error(`${opts.swapJson} 缺少 ${sym} 隔夜費規格`);
    proSwapSpecs[sym] = rawSwap[sym];
    zeroSwapSpecs[sym] = { longUsdPerLotDay: 0, shortUsdPerLotDay: 0, is24x7: false, tripleSwapUtcDay: 3 };
  }

  const d1Info = new Map();
  const comboBySym = new Map();
  for (const sym of FX_SYMBOLS) {
    const info = buildD1DonchianSignals(barsBySym.get(sym), opts.offsetMode, D1_RULES);
    d1Info.set(sym, info);
    comboBySym.set(sym, {
      key: `${sym}:D1_donchian20_10`,
      symbol: sym,
      pair: PRODUCTS[sym].label,
      strategies: ['D1_donchian20_10'],
      stratName: 'D1 20/10 趨勢突破',
      rr: 0,
      digits: DIGITS_BY_SYM[sym],
      maxHoldMin: 0,
      customSignals: info.entrySignals,
      customExitSignals: info.exitSignals,
    });
  }

  const startT = Math.max(...FX_SYMBOLS.map(s => d1Info.get(s).firstExecTime));
  const endT = Math.min(...FX_SYMBOLS.map(s => barsBySym.get(s).at(-1)[0])) + STEP;
  const totalDays = (endT - startT) / DAY;
  const recentStartT = endT - opts.recent * DAY;

  let reconcileTotal = 0;
  let reconcileFail = 0;
  const signalCache = new Map();
  const soloTradeCache = new Map();

  const runSim = (combos, days, riskPct, maxOpenPos, commPerLot, swapSpecs, wStart, wEnd) => {
    const p = {
      days: Math.ceil(days),
      capital: opts.capital,
      accountType: 'standard',
      sizingMode: 'pct',
      riskPct,
      fixedRiskUsd: opts.capital * (riskPct / 100),
      maxTotalOpenRiskPct: 1.0,
      skipMinLot: true,
      minLotTol: 1.0,
      maxLot: 0.10,
      maxOpenPos,
      maxPerSym: 1,
      dailyLossPct: opts.dailyLossPct,
      maxHoldMin: 0,
      feePer01: commPerLot / 10,
      slipBps: opts.slipBpsRoundTurn,
      skipNews: false,
      wfEnable: false,
      wfLookback: 14,
      wfTopK: 3,
      swapRatesBySymbol: swapSpecs,
      brokerRolloverMode: opts.offsetMode === 'us_dst' ? 'us_dst' : 'fixed',
      brokerRolloverUtcHour: 22,
      flattenBeforeRolloverMin: 0,
    };
    const res = simulatePortfolio(combos, p, {
      rawBarsBySymbol: barsBySym,
      allCombos: combos,
      windowStart: wStart,
      end: wEnd,
      signalCache,
      soloTradeCache,
    });
    reconcileTotal++;
    if (!res.signalReconciled) reconcileFail++;
    return res;
  };

  console.log(`\n## 四直盤外匯 D1 20/10 實盤 Pro 隔夜費複驗報告（現行費率 vs 零隔夜費對照）\n`);
  console.log(`- **有效期間**：\`${fmtTw(startT)}\` ～ \`${fmtTw(endT)}\`（**${totalDays.toFixed(1)} 天**；最近段 ${opts.recent} 天）`);
  console.log(`- **規格與口徑**：起始 \`${opts.capital}u\` Pro 標準倉（0.01 手、總風險上限 1.0%、DD 門檻 20%）｜ 滑價每邊 1 bps（雙邊 2 bps）｜ 伺服器偏移 **${opts.offsetMode}** ｜ 現行 Pro 隔夜費（\`broker-swap-pro.json\`，週三 3×，USDJPY 逐次日切匯率換美元；歷史費率待確認）｜ 主情境佣金來回 **6 USD/手**，並列 **12 USD/手** 敏感度。\n`);

  // Part 1: Per-FX Solo Comparison (Pro Swap vs Zero Swap)
  console.log(`### 一、單商品對照：現行 Pro 隔夜費 vs 零隔夜費（0.01 手 · 1.0% 單槽 · 佣金 6 USD/手）\n`);
  console.log(`| 貨幣對 | 筆數 | 毛損益 | 佣金 / 滑價 | Pro 隔夜費 | Pro 淨損益 (均R) | 零隔夜費淨損益 | 期末帳戶總損益 [Pro / 零費] |`);
  console.log(`|---|---:|---:|---|---:|---:|---:|---|`);
  for (const sym of FX_SYMBOLS) {
    const combo = comboBySym.get(sym);
    const rPro = runSim([combo], totalDays, 1.0, 1, 6, proSwapSpecs, startT, endT);
    const rZer = runSim([combo], totalDays, 1.0, 1, 6, zeroSwapSpecs, startT, endT);
    const cPro = summarizeCosts(rPro.trades);
    const cZer = summarizeCosts(rZer.trades);
    const totPro = rPro.finalEquity - opts.capital;
    const totZer = rZer.finalEquity - opts.capital;
    console.log(
      `| ${PRODUCTS[sym].label} (\`${sym}\`) | ${cPro.n} | ${fmtUsd(cPro.gross)} | -${cPro.comm.toFixed(2)}u / -${cPro.slip.toFixed(2)}u | ${fmtUsd(cPro.swap)} | ${fmtUsd(cPro.net)} (${fmtR(cPro.postAvgR)}) | ${fmtUsd(cZer.net)} | ${fmtUsd(totPro)} / ${fmtUsd(totZer)} |`
    );
  }

  // Part 2: 4-FX Portfolio Comparison (Primary Pro 6u vs Zero-Swap 6u vs Pro 12u Sensitivity)
  const fx4Combos = FX_SYMBOLS.map(s => comboBySym.get(s));
  console.log(`\n### 二、四直盤組合對照：現行 Pro 隔夜費（6u / 12u）vs 零隔夜費（6u）（連續 ${totalDays.toFixed(1)} 天）\n`);
  console.log(`| 判定 | 情境與配置 | 連續淨值報酬 / 收盤DD | 連續年化 / Calmar | 最差 7 / 30 / 90 天 | 已平倉筆數 | 已平倉毛損益 / 佣金 / 滑價 / 隔夜費 | 已平倉淨損益 / 期末持倉(淨浮動) / 期末帳戶總損益 | 分段報酬 [較早；最近] |`);
  console.log(`|---|---|---:|---:|---:|---:|---|---|---|`);

  const scenarios = [
    { label: 'Pro 隔夜費 × 佣金 6u（1.0%×1）',  risk: 1.0, maxPos: 1, comm: 6,  swaps: proSwapSpecs },
    { label: '零隔夜費對照 × 佣金 6u（1.0%×1）', risk: 1.0, maxPos: 1, comm: 6,  swaps: zeroSwapSpecs },
    { label: 'Pro 隔夜費 × 佣金 12u（1.0%×1）', risk: 1.0, maxPos: 1, comm: 12, swaps: proSwapSpecs },
    { label: 'Pro 隔夜費 × 佣金 6u（0.5%×2）',  risk: 0.5, maxPos: 2, comm: 6,  swaps: proSwapSpecs },
    { label: '零隔夜費對照 × 佣金 6u（0.5%×2）', risk: 0.5, maxPos: 2, comm: 6,  swaps: zeroSwapSpecs },
    { label: 'Pro 隔夜費 × 佣金 12u（0.5%×2）', risk: 0.5, maxPos: 2, comm: 12, swaps: proSwapSpecs },
  ];

  for (const sc of scenarios) {
    const CONT = runSim(fx4Combos, totalDays, sc.risk, sc.maxPos, sc.comm, sc.swaps, startT, endT);
    const E = runSim(fx4Combos, (recentStartT - startT) / DAY, sc.risk, sc.maxPos, sc.comm, sc.swaps, startT, recentStartT);
    const R = runSim(fx4Combos, opts.recent, sc.risk, sc.maxPos, sc.comm, sc.swaps, recentStartT, endT);
    const annPct = (1 + CONT.returnPct / 100) > 0
      ? (Math.pow(1 + CONT.returnPct / 100, 365 / totalDays) - 1) * 100
      : -100;
    const calmar = CONT.maxDdPct > 0 ? annPct / CONT.maxDdPct : 0;
    const rw = CONT.rollingWindows || [];
    const passed =
      CONT.maxDdPct <= D1_GATES.maxDdPct + 1e-9 &&
      (rw[0]?.worst ?? -999) >= D1_GATES.minWorst7dPct - 1e-9 &&
      (rw[1]?.worst ?? -999) >= D1_GATES.minWorst30dPct - 1e-9 &&
      (rw[2]?.total === 0 || (rw[2]?.worst ?? -999) >= D1_GATES.minWorst90dPct - 1e-9) &&
      annPct >= D1_GATES.minAnnualizedPct - 1e-9 &&
      calmar >= D1_GATES.minCalmar - 1e-9 &&
      E.returnPct > 0 && R.returnPct > 0;

    const cs = summarizeCosts(CONT.trades);
    const openCnt = CONT.openPositions?.length ?? 0;
    const openUpnl = CONT.openUnrealizedUsd ?? 0;
    const totalPnl = CONT.finalEquity - opts.capital;
    const costStr = `${fmtUsd(cs.gross)} / -${cs.comm.toFixed(2)}u / -${cs.slip.toFixed(2)}u / ${fmtUsd(cs.swap)}`;
    const pnlStr = `${fmtUsd(cs.net)} / ${openCnt}倉(${fmtUsd(openUpnl)}) / ${fmtUsd(totalPnl)}`;

    console.log(
      `| ${passed ? '🏆 達標' : '❌ 未達'} | ${sc.label} | ${fmtPct(CONT.returnPct)} / ${fmtDd(CONT.maxDdPct)} | ${fmtPct(annPct, 1)} / ${calmar.toFixed(2)} | ${fmtRoll(CONT)} | ${cs.n} | ${costStr} | ${pnlStr} | ${fmtPct(E.returnPct)} ； ${fmtPct(R.returnPct)} |`
    );
  }

  console.log(`\n- **全批次訊號對帳檢查**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次。\n`);
  return { reconcileTotal, reconcileFail };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'audit-fx-d1-pro-swap.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.fxDir) {
    console.log('用法: node scripts/audit-fx-d1-pro-swap.mjs --fx-dir <4直盤FX_CSV目錄> [--swap-json broker-swap-pro.json] [--offset-mode us_dst] [--capital 3000] [--recent 180]');
    process.exit(0);
  }
  const barsBySym = loadFxBars(opts.fxDir, opts.offsetMode);
  runFxD1ProSwapAudit(barsBySym, opts);
}
