/**
 * Head-to-Head Continuous-Equity Audit:
 *   Brent M5 `opening` (0.5% solo) vs Brent M5 `opening` (0.5%) + BTC H4 `donchianBreak` (0.5%)
 *
 * Uses the EXACT BTC H4 `donchianBreak` signal logic from `analyze-htf-portfolio.mjs` (a638f4a),
 * evaluated on ONE continuous equity curve with real MT5 Pro swap specs (`broker-swap-pro.json`,
 * distinct per-rollover `pct_current` pricing for BTC), 4-part cost breakdown, closed/open PnL
 * reconciliation, and current 20% max-DD realistic gates.
 *
 * Usage:
 *   node scripts/audit-brent-btc-h4.mjs --csv-dir <MT5_CSV目錄> [--swap-json broker-swap-pro.json] [--offset 2] [--capital 3000] [--warmup 30] [--recent 180]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DAY, STEP,
  parseMt5Csv,
  simulatePortfolio,
  TZ_OFFSET_SEC,
} from '../replay-audit-engine.mjs';
import { normalizeRows } from '../replay-combo-engine.mjs';
import { buildHtfSignalMaps } from './analyze-htf-portfolio.mjs';

export const BRENT_BTC_GATES = {
  maxDdPct: 20.0,
  minWorst7dPct: -5.0,
  minWorst30dPct: -8.0,
  minWorst90dPct: -5.0,
  minAnnualizedPct: 15.0,
  minCalmar: 1.5,
  minActiveTradesRecent: 15,
  minActiveSharePct: 10.0,
};

const FILE_PATTERNS = {
  BRUSD:  /^(?:X?BRUSD|BRENT)/i,
  BTCUSD: /^BTCUSD/i,
};

const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtDd  = (v) => (v == null || !Number.isFinite(v) ? '—' : `-${Math.abs(v).toFixed(2)}%`);
const fmtUsd = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}u`);
const fmtTw  = (sec) => {
  const d = new Date((sec + TZ_OFFSET_SEC) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} TW`;
};

function parseArgs(argv) {
  const out = {
    csvDir: null,
    swapJson: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../broker-swap-pro.json'),
    offset: 2,
    capital: 3000,
    warmup: 30,
    recent: 180,
    feePer01: 0.60, // 6 USD/lot round-turn
    m5MaxHoldMin: 240,
    dailyLossPct: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i];
    else if (a === '--swap-json') out.swapJson = argv[++i];
    else if (a === '--offset') out.offset = Number(argv[++i]);
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--warmup') out.warmup = Number(argv[++i]);
    else if (a === '--recent') out.recent = Number(argv[++i]);
    else if (a === '--fee') out.feePer01 = Number(argv[++i]);
  }
  return out;
}

function loadBrentBtcBars(csvDir, offsetHours) {
  const files = fs.readdirSync(csvDir).filter(f => f.toLowerCase().endsWith('.csv'));
  const bySym = new Map();
  for (const sym of ['BRUSD', 'BTCUSD']) {
    const matched = files.filter(f => FILE_PATTERNS[sym].test(f));
    if (!matched.length) throw new Error(`找不到 ${sym} 的 M5 CSV（目錄：${csvDir}）`);
    const combined = [];
    for (const f of matched) {
      const text = fs.readFileSync(path.join(csvDir, f), 'utf8');
      for (const row of parseMt5Csv(text, offsetHours)) combined.push(row);
    }
    bySym.set(sym, normalizeRows(combined));
  }
  return bySym;
}

function summarizeCosts(trades, symFilter = null) {
  let n = 0, gross = 0, comm = 0, slip = 0, swap = 0, net = 0, overnights = 0, swapDays = 0;
  for (const tr of trades) {
    if (symFilter && tr.symbol !== symFilter) continue;
    n++;
    gross += tr.grossUsd ?? 0;
    comm += tr.commUsd ?? 0;
    slip += tr.slipUsd ?? 0;
    swap += tr.swapUsd ?? 0;
    net += tr.netUsd ?? 0;
    if ((tr.overnights || 0) > 0) overnights++;
    swapDays += tr.swapDays || 0;
  }
  return { n, gross, comm, slip, swap, net, overnights, swapDays };
}

function fmtRoll(res) {
  if (!res) return '—';
  const rw = res.rollingWindows || [];
  return `${fmtPct(rw[0]?.worst, 1)} / ${fmtPct(rw[1]?.worst, 1)} / ${fmtPct(rw[2]?.worst, 1)}`;
}

export function runBrentBtcAudit(barsBySym, opts, slipBps, labelSuffix) {
  const swapSpecs = {};
  if (opts.swapJson && fs.existsSync(opts.swapJson)) {
    const raw = JSON.parse(fs.readFileSync(opts.swapJson, 'utf8'));
    for (const sym of ['BRUSD', 'BTCUSD']) {
      if (raw[sym]) swapSpecs[sym] = raw[sym];
    }
  }
  const rolloverUtcHour = ((24 - opts.offset) % 24 + 24) % 24;

  const brBars = barsBySym.get('BRUSD');
  const btcBars = barsBySym.get('BTCUSD');
  const commonStart = Math.max(brBars[0][0], btcBars[0][0]);
  const commonEnd = Math.min(brBars.at(-1)[0], btcBars.at(-1)[0]) + STEP;
  const contStart = commonStart + opts.warmup * DAY;
  const contEnd = commonEnd;
  const contDays = (contEnd - contStart) / DAY;
  const recentStart = contEnd - opts.recent * DAY;
  const earlyDays = (recentStart - contStart) / DAY;

  // Exact BTC H4 donchianBreak from analyze-htf-portfolio.mjs (a638f4a)
  const btcH4Maps = buildHtfSignalMaps(btcBars, 'H4', 14400);
  const btcH4Combo = {
    key: 'BTCUSD:H4_donchianBreak',
    symbol: 'BTCUSD',
    pair: 'BTC/USD',
    strategies: ['H4_donchianBreak'],
    stratName: 'H4 Donchian 20 順勢突破',
    rr: 2.0,
    digits: 2,
    maxHoldMin: 120 * 60,
    customSignals: btcH4Maps.maps.donchianBreak,
  };

  const brentM5Combo = {
    key: 'BRUSD:opening',
    symbol: 'BRUSD',
    pair: 'XBR/USD',
    strategies: ['opening'],
    stratName: '開盤突破',
    rr: 2.0,
    digits: 3,
    maxHoldMin: opts.m5MaxHoldMin,
  };

  const signalCache = new Map();
  const soloTradeCache = new Map();
  let reconcileTotal = 0;
  let reconcileFail = 0;

  const runSim = (combos, days, riskPct, maxOpenPos, windowStart, end) => {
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
      maxHoldMin: opts.m5MaxHoldMin,
      feePer01: opts.feePer01,
      slipBps,
      skipNews: false,
      wfEnable: false,
      wfLookback: 14,
      wfTopK: 3,
      swapRatesBySymbol: swapSpecs,
      brokerRolloverUtcHour: rolloverUtcHour,
      flattenBeforeRolloverMin: 0,
    };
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

  const evalCfg = (combos, riskPct, maxOpenPos, require2Active) => {
    const CONT = runSim(combos, contDays, riskPct, maxOpenPos, contStart, contEnd);
    const E = runSim(combos, earlyDays, riskPct, maxOpenPos, contStart, recentStart);
    const R = runSim(combos, opts.recent, riskPct, maxOpenPos, recentStart, contEnd);
    const annPct = (1 + CONT.returnPct / 100) > 0
      ? (Math.pow(1 + CONT.returnPct / 100, 365 / contDays) - 1) * 100
      : -100;
    const calmar = CONT.maxDdPct > 0 ? annPct / CONT.maxDdPct : 0;
    const rw = CONT.rollingWindows || [];
    const w7Ok = rw[0]?.worst != null && rw[0].worst >= BRENT_BTC_GATES.minWorst7dPct - 1e-9;
    const w30Ok = rw[1]?.worst != null && rw[1].worst >= BRENT_BTC_GATES.minWorst30dPct - 1e-9;
    const w90Ok = rw[2]?.total === 0 ? true : (rw[2]?.worst != null && rw[2].worst >= BRENT_BTC_GATES.minWorst90dPct - 1e-9);
    const ddOk = CONT.maxDdPct <= BRENT_BTC_GATES.maxDdPct + 1e-9;
    const annOk = annPct >= BRENT_BTC_GATES.minAnnualizedPct - 1e-9;
    const calmarOk = calmar >= BRENT_BTC_GATES.minCalmar - 1e-9;
    const subPosOk = E.returnPct > 0 && R.returnPct > 0;

    const recTotal = R.trades.length;
    const btcRecN = R.trades.filter(t => t.symbol === 'BTCUSD').length;
    const btcRecShare = recTotal > 0 ? (btcRecN / recTotal) * 100 : 0;
    const divOk = !require2Active || (btcRecN >= BRENT_BTC_GATES.minActiveTradesRecent && btcRecShare >= BRENT_BTC_GATES.minActiveSharePct - 1e-9);
    const passed = ddOk && w7Ok && w30Ok && w90Ok && annOk && calmarOk && subPosOk && divOk;
    return { CONT, E, R, annPct, calmar, passed, ddOk, w7Ok, w30Ok, w90Ok, annOk, calmarOk, subPosOk, divOk, btcRecN, btcRecShare, recTotal };
  };

  const rBr05 = evalCfg([brentM5Combo], 0.5, 1, false);
  const rPair = evalCfg([brentM5Combo, btcH4Combo], 0.5, 2, true);
  const rBr10 = evalCfg([brentM5Combo], 1.0, 1, false);
  const rBtc05 = evalCfg([btcH4Combo], 0.5, 1, false);

  console.log(`\n---\n### 滑價口徑：${labelSuffix}（\`slipBps=${slipBps}\`）\n`);
  console.log(`- **共同連續期間**（扣 ${opts.warmup} 天 warmup）：\`${fmtTw(contStart)}\` ～ \`${fmtTw(contEnd)}\`（**${contDays.toFixed(1)} 天**；較早段 ${earlyDays.toFixed(1)} 天 ＋ 最近段 ${opts.recent} 天）`);
  console.log(`- **實盤費用**：起始 \`${opts.capital}u\` Pro 標準倉（0.01 手、總風險上限 1.0%）｜ 佣金 \`${(opts.feePer01 * 10).toFixed(0)} USD/手\`（BTC 沿用共用假設 6 USD/手）｜ 實盤 Pro 隔夜費（\`broker-swap-pro.json\`，BTC 逐次日切當時價計費）。\n`);

  console.log(`#### 1. 單一連續淨值曲線直接對照（DD 上限 20% · 年化 ≥ 15% · Calmar ≥ 1.5 · 最差 7/30/90 天 ≥ −5%/−8%/−5%）\n`);
  console.log(`| 判定 | 配置 | 連續淨值報酬 / 收盤DD | 連續年化 / Calmar | 最差 7 / 30 / 90 天 | 已平倉筆數 | 已平倉毛損益 / 佣金 / 滑價 / 隔夜費 | 已平倉淨損益 / 期末持倉(淨浮動) / 期末帳戶總損益 | 分段報酬 [較早；最近] |`);
  console.log(`|---|---|---:|---:|---:|---:|---|---|---|`);

  const rows = [
    { label: '布蘭特 M5 `opening` 0.5% 單跑', r: rBr05, isPair: false },
    { label: '**布蘭特 0.5% ＋ BTC H4 Donchian 0.5%**', r: rPair, isPair: true },
    { label: '布蘭特 M5 `opening` 1.0% 單跑（等總風險基準）', r: rBr10, isPair: false },
    { label: 'BTC H4 Donchian 0.5% 單跑（獨立對照）', r: rBtc05, isPair: false },
  ];

  for (const row of rows) {
    const r = row.r;
    const cs = summarizeCosts(r.CONT.trades);
    const openCnt = r.CONT.openPositions?.length ?? 0;
    const openUpnl = r.CONT.openUnrealizedUsd ?? 0;
    const totalPnl = r.CONT.finalEquity - opts.capital;
    const costStr = `${fmtUsd(cs.gross)} / -${cs.comm.toFixed(2)}u / -${cs.slip.toFixed(2)}u / ${fmtUsd(cs.swap)}`;
    const pnlStr = `${fmtUsd(cs.net)} / ${openCnt}倉(${fmtUsd(openUpnl)}) / ${fmtUsd(totalPnl)}`;
    const tag = row.isPair ? (r.passed ? '🏆 達標' : '❌ 未達') : '📌 基準';
    console.log(
      `| ${tag} | ${row.label} | ${fmtPct(r.CONT.returnPct)} / ${fmtDd(r.CONT.maxDdPct)} | ${fmtPct(r.annPct, 1)} / ${r.calmar.toFixed(2)} | ${fmtRoll(r.CONT)} | ${cs.n} | ${costStr} | ${pnlStr} | ${fmtPct(r.E.returnPct)} ； ${fmtPct(r.R.returnPct)} |`
    );
  }

  // Dedicated BTC Contribution & Incremental Value Table
  const pairAll = summarizeCosts(rPair.CONT.trades);
  const pairBtc = summarizeCosts(rPair.CONT.trades, 'BTCUSD');
  const pairBr = summarizeCosts(rPair.CONT.trades, 'BRUSD');
  const btcContShare = pairAll.n > 0 ? (pairBtc.n / pairAll.n) * 100 : 0;

  const dRet = rPair.CONT.returnPct - rBr05.CONT.returnPct;
  const dAnn = rPair.annPct - rBr05.annPct;
  const dDd = rPair.CONT.maxDdPct - rBr05.CONT.maxDdPct;
  const dCalmar = rPair.calmar - rBr05.calmar;
  const rwPair90 = rPair.CONT.rollingWindows?.[2]?.worst ?? null;
  const rwBr90 = rBr05.CONT.rollingWindows?.[2]?.worst ?? null;
  const dW90 = (rwPair90 != null && rwBr90 != null) ? (rwPair90 - rwBr90) : null;

  console.log(`\n#### 2. BTC 在組合中的成交占比、成本拆解與相對「布蘭特 0.5% 單跑」的增量效益\n`);
  console.log(`- **BTC 成交占比**：連續期 **${pairBtc.n} / ${pairAll.n} 筆（${btcContShare.toFixed(1)}%）**；最近 ${opts.recent} 天 **${rPair.btcRecN} / ${rPair.recTotal} 筆（${rPair.btcRecShare.toFixed(1)}%）**（門檻：≥ ${BRENT_BTC_GATES.minActiveTradesRecent} 筆且 ≥ ${BRENT_BTC_GATES.minActiveSharePct}% → ${rPair.divOk ? '✅ 通過' : '❌ 未達'}）。`);
  console.log(`- **組合內各商品已平倉拆解（連續 ${contDays.toFixed(1)} 天）**：`);
  console.log(`  - \`BRUSD\`：${pairBr.n} 筆｜毛損益 ${fmtUsd(pairBr.gross)}｜佣金 -${pairBr.comm.toFixed(2)}u｜滑價 -${pairBr.slip.toFixed(2)}u｜隔夜費 ${fmtUsd(pairBr.swap)}（${pairBr.overnights} 筆跨夜／${pairBr.swapDays} 天）｜**淨損益 ${fmtUsd(pairBr.net)}**`);
  console.log(`  - \`BTCUSD\`：${pairBtc.n} 筆｜毛損益 ${fmtUsd(pairBtc.gross)}｜佣金 -${pairBtc.comm.toFixed(2)}u｜滑價 -${pairBtc.slip.toFixed(2)}u｜隔夜費 ${fmtUsd(pairBtc.swap)}（${pairBtc.overnights} 筆跨夜／${pairBtc.swapDays} 天）｜**淨損益 ${fmtUsd(pairBtc.net)}**`);
  console.log(`- **增量效益（組合 − 布蘭特 0.5% 單跑）**：Δ連續淨值報酬 **${fmtPct(dRet)}** ｜ Δ連續年化 **${fmtPct(dAnn, 1)}** ｜ Δ收盤最大回撤 **${dDd >= 0 ? '+' : ''}${dDd.toFixed(2)} pp** ｜ ΔCalmar **${dCalmar >= 0 ? '+' : ''}${dCalmar.toFixed(2)}** ｜ Δ最差 90 天 **${dW90 != null ? fmtPct(dW90, 1) : '—'}**。`);
  console.log(`- **逐項門檻檢核（組合）**：DD≤20%(${rPair.ddOk ? '✅' : '❌'})｜年化≥15%(${rPair.annOk ? '✅' : '❌'})｜Calmar≥1.5(${rPair.calmarOk ? '✅' : '❌'})｜7/30/90d(${rPair.w7Ok && rPair.w30Ok && rPair.w90Ok ? '✅' : '❌'})｜兩分段正(${rPair.subPosOk ? '✅' : '❌'})｜BTC活躍≥10%(${rPair.divOk ? '✅' : '❌'})。`);
  console.log(`- **訊號對帳**：本情境共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次。\n`);

  return { reconcileTotal, reconcileFail };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'audit-brent-btc-h4.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/audit-brent-btc-h4.mjs --csv-dir <MT5_CSV目錄> [--swap-json broker-swap-pro.json] [--offset 2] [--capital 3000] [--warmup 30] [--recent 180]');
    process.exit(0);
  }
  const barsBySym = loadBrentBtcBars(opts.csvDir, opts.offset);
  console.log(`\n## 布蘭特 M5 \`opening\` 0.5% 單跑 vs 布蘭特 0.5% ＋ BTC H4 Donchian 0.5% 連續淨值驗收報告\n`);
  const s2 = runBrentBtcAudit(barsBySym, opts, 2, '現行統一標準：每邊 1 bps（雙邊 2 bps）');
  const s1 = runBrentBtcAudit(barsBySym, opts, 1, '原 a638f4a 對照口徑：雙邊 1 bps');
  console.log(`---\n- **全兩口徑總訊號對帳**：共 ${s2.reconcileTotal + s1.reconcileTotal} 次模擬，通過 ${(s2.reconcileTotal - s2.reconcileFail) + (s1.reconcileTotal - s1.reconcileFail)} 次，異常 ${s2.reconcileFail + s1.reconcileFail} 次。\n`);
}
