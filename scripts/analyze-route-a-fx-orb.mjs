/**
 * Route A: Major FX (EURUSD, GBPUSD, USDJPY, AUDUSD) + Brent ORB Pre-Registered Study CLI
 *
 * Pre-registered protocol (aligned before inspecting any backtest results):
 *   - Research Period Only (研究期): common overlap window minus warmup; out-of-sample reserved for new post-freeze bars.
 *   - Pre-fixed Reference Sessions (vs +4h non-open control):
 *       * EURUSD, GBPUSD : Europe/London 08:00~08:30 (vs 12:00~12:30), automatic GMT/BST DST
 *       * USDJPY, AUDUSD : Asia/Tokyo    09:00~09:30 (vs 13:00~13:30), no DST
 *       * BRUSD          : Europe/London 08:00~08:30 (vs 12:00~12:30), automatic GMT/BST DST
 *   - Fixed ORB rules: 30m range (min 4 M5 bars), 3h breakout window, max 1 trade/day/symbol,
 *     opposite-edge SL, 1:2.0 RR, 6h max hold, flatten 15m before broker rollover.
 *   - Consistent cost model applied identically to Brent & FX:
 *       * Slippage: 1 bps per side = 2 bps round-turn (slipBps = 2)
 *       * 4 Pre-Specified Sensitivity Scenarios:
 *           (us_dst [winter UTC+2 / summer UTC+3, flatten 21:45 / 20:45 UTC] vs fixed_utc2)
 *           × (6 USD/lot round-turn vs 12 USD/lot [6 USD one-way])
 *   - Solo FX Entry Gates (all 4 required):
 *       1. Open ORB post-cost Avg R > 0 and net return > 0
 *       2. Open ORB post-cost Avg R > +4h Control post-cost Avg R
 *       3. Continuous trades >= 60 AND recent 180d trades >= 25
 *       4. Earlier-period close DD <= 15% AND recent 180d close DD <= 15%
 *   - Portfolio Comparison (Brent Solo vs Brent + Qualified FX) on one continuous equity curve:
 *       * Active symbol gate (recent 180d): trades >= 15 AND share >= 10%
 *       * Required active symbols: >= 2 (if 1 FX qualified) or >= 3 (if >= 2 FX qualified)
 *       * Realistic gates: DD <= 12%, worst 7/30/90d >= -5%/-8%/-5%, continuous Ann >= +15%, Calmar >= 1.5, both sub-periods > 0
 *       * Diversification uplift vs Brent Solo ORB: Calmar > Brent Solo ORB, OR (DD < Brent Solo ORB && Ann >= +15%)
 *
 * Usage:
 *   node scripts/analyze-route-a-fx-orb.mjs --fx-dir <FX_CSV目錄> --brent-dir <布蘭特CSV目錄> [--capital 3000] [--warmup 30] [--recent 180]
 *   node scripts/analyze-route-a-fx-orb.mjs --csv-dir <含FX與布蘭特CSV目錄> [--capital 3000] [--warmup 30] [--recent 180]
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
import { ORB_RULES, buildOrbSignalMap } from './analyze-orb-study.mjs';

export const FX_SYMBOLS = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'];
export const ALL_ROUTE_A_SYMBOLS = ['BRUSD', ...FX_SYMBOLS];

export const ROUTE_A_SPECS = {
  BRUSD:  { pair: 'XBR/USD', digits: 3, market: '倫敦 ICE（歐盤開盤）', timeZone: 'Europe/London', openMin: 8 * 60, controlMin: 12 * 60 },
  EURUSD: { pair: 'EUR/USD', digits: 5, market: '倫敦外匯開盤',         timeZone: 'Europe/London', openMin: 8 * 60, controlMin: 12 * 60 },
  GBPUSD: { pair: 'GBP/USD', digits: 5, market: '倫敦外匯開盤',         timeZone: 'Europe/London', openMin: 8 * 60, controlMin: 12 * 60 },
  USDJPY: { pair: 'USD/JPY', digits: 3, market: '東京外匯開盤',         timeZone: 'Asia/Tokyo',    openMin: 9 * 60, controlMin: 13 * 60 },
  AUDUSD: { pair: 'AUD/USD', digits: 5, market: '東京／亞盤開盤',       timeZone: 'Asia/Tokyo',    openMin: 9 * 60, controlMin: 13 * 60 },
};

export const SOLO_FX_GATES = {
  minContTrades: 60,
  minRecentTrades: 25,
  maxSubDdPct: 15.0,
};

export const PORTFOLIO_GATES = {
  maxDdPct: 12.0,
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
  EURUSD: /^EURUSD/i,
  GBPUSD: /^GBPUSD/i,
  USDJPY: /^USDJPY/i,
  AUDUSD: /^AUDUSD/i,
};

const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtDd  = (v) => (v == null || !Number.isFinite(v) ? '—' : `-${Math.abs(v).toFixed(2)}%`);
const fmtR   = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(3)}R`);
const fmtHm  = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fmtTw  = (sec) => {
  const d = new Date((sec + TZ_OFFSET_SEC) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} TW`;
};

function parseArgs(argv) {
  const out = {
    csvDir: null,
    fxDir: null,
    brentDir: null,
    capital: 3000,
    warmup: 30,
    recent: 180,
    maxRiskPct: 1.0,
    slipBpsRoundTurn: 2, // 1 bps per side = 2 bps round-turn
    dailyLossPct: 5,
    m5MaxHoldMin: 240,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i];
    else if (a === '--fx-dir') out.fxDir = argv[++i];
    else if (a === '--brent-dir') out.brentDir = argv[++i];
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--warmup') out.warmup = Number(argv[++i]);
    else if (a === '--recent') out.recent = Number(argv[++i]);
    else if (a === '--slip-rt') out.slipBpsRoundTurn = Number(argv[++i]);
  }
  return out;
}

function collectCsvFiles(dirs) {
  const found = [];
  for (const dir of dirs) {
    if (!dir) continue;
    const files = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.csv'));
    for (const f of files) found.push({ name: f, fullPath: path.join(dir, f) });
  }
  return found;
}

function loadRouteABars(dirs, offsetMode) {
  const files = collectCsvFiles(dirs);
  const bySym = new Map();
  for (const sym of ALL_ROUTE_A_SYMBOLS) {
    const matched = files.filter(f => FILE_PATTERNS[sym].test(f.name));
    if (!matched.length) {
      throw new Error(`找不到 ${sym} 的 M5 CSV（已搜尋目錄：${dirs.filter(Boolean).join(', ')}）`);
    }
    const combined = [];
    for (const f of matched) {
      const text = fs.readFileSync(f.fullPath, 'utf8');
      const offsetArg = offsetMode === 'us_dst' ? 'us_dst' : 2;
      for (const row of parseMt5Csv(text, offsetArg)) combined.push(row);
    }
    bySym.set(sym, normalizeRows(combined));
  }
  return bySym;
}

function calcAvgRMetrics(res) {
  const n = res.trades.length;
  if (!n) return { n: 0, preAvgR: null, postAvgR: null };
  let preSum = 0;
  let postSum = 0;
  for (const tr of res.trades) {
    const prod = PRODUCTS[tr.symbol];
    const rawGross = (tr.exit - tr.entry) * tr.side * prod.units * tr.lots;
    const grossUsd = prod.quote === 'JPY' ? (tr.exit > 0 ? rawGross / tr.exit : 0) : rawGross;
    const risk = tr.plannedRiskUsd > 0 ? tr.plannedRiskUsd : 1;
    preSum += grossUsd / risk;
    postSum += tr.netUsd / risk;
  }
  return { n, preAvgR: preSum / n, postAvgR: postSum / n };
}

function summarizeSkips(skips) {
  let minLot = 0;
  for (const s of skips || []) {
    if (s.category === '最小手數風險超標') minLot++;
  }
  return { minLot };
}

function fmtRoll(res) {
  if (!res) return '—';
  const rw = res.rollingWindows || [];
  return `${fmtPct(rw[0]?.worst, 1)} / ${fmtPct(rw[1]?.worst, 1)} / ${fmtPct(rw[2]?.worst, 1)}`;
}

export function runRouteAScenario(barsBySym, opts, scenario) {
  const signalCache = new Map();
  const soloTradeCache = new Map();

  const commonStart = Math.max(...ALL_ROUTE_A_SYMBOLS.map(s => barsBySym.get(s)[0][0]));
  const commonEnd = Math.min(...ALL_ROUTE_A_SYMBOLS.map(s => barsBySym.get(s).at(-1)[0])) + STEP;
  const contStart = commonStart + opts.warmup * DAY;
  const contEnd = commonEnd;
  const contDays = (contEnd - contStart) / DAY;

  const recentEnd = commonEnd;
  const recentStart = recentEnd - opts.recent * DAY;
  const earlierStart = contStart;
  const earlierEnd = recentStart;
  const earlyDays = (earlierEnd - earlierStart) / DAY;

  if (earlyDays < 30) {
    throw new Error(`共同重疊期扣 warmup 後較早段僅 ${earlyDays.toFixed(1)} 天（不足 30 天）`);
  }

  const openComboBySym = new Map();
  const ctrlComboBySym = new Map();
  for (const sym of ALL_ROUTE_A_SYMBOLS) {
    const spec = ROUTE_A_SPECS[sym];
    const bars = barsBySym.get(sym);
    openComboBySym.set(sym, {
      key: `${sym}:orb_open`,
      symbol: sym,
      pair: spec.pair,
      strategies: ['orb_open'],
      stratName: `開盤 ORB (${fmtHm(spec.openMin)})`,
      rr: ORB_RULES.rr,
      digits: spec.digits,
      maxHoldMin: ORB_RULES.maxHoldMin,
      customSignals: buildOrbSignalMap(bars, spec.timeZone, spec.openMin, 'orb_open', `開盤 ORB (${fmtHm(spec.openMin)})`),
    });
    ctrlComboBySym.set(sym, {
      key: `${sym}:orb_ctrl`,
      symbol: sym,
      pair: spec.pair,
      strategies: ['orb_ctrl'],
      stratName: `非開盤對照 (${fmtHm(spec.controlMin)})`,
      rr: ORB_RULES.rr,
      digits: spec.digits,
      maxHoldMin: ORB_RULES.maxHoldMin,
      customSignals: buildOrbSignalMap(bars, spec.timeZone, spec.controlMin, 'orb_ctrl', `非開盤對照 (${fmtHm(spec.controlMin)})`),
    });
  }

  const brentM5Anchor = {
    key: 'BRUSD:opening',
    symbol: 'BRUSD',
    pair: 'XBR/USD',
    strategies: ['opening'],
    stratName: '開盤突破',
    rr: 2,
    digits: 3,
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
      feePer01: scenario.commPerLot / 10,
      slipBps: opts.slipBpsRoundTurn,
      skipNews: false,
      wfEnable: false,
      wfLookback: 14,
      wfTopK: 3,
      brokerRolloverMode: scenario.offsetMode === 'us_dst' ? 'us_dst' : 'fixed',
      brokerRolloverUtcHour: 22,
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

  const evalBundle = (combos, riskPct, maxOpenPos, useFlatten) => ({
    CONT: runSim(combos, contDays, riskPct, maxOpenPos, useFlatten)(contStart, contEnd),
    E: runSim(combos, earlyDays, riskPct, maxOpenPos, useFlatten)(earlierStart, earlierEnd),
    R: runSim(combos, opts.recent, riskPct, maxOpenPos, useFlatten)(recentStart, recentEnd),
  });

  // -------------------------------------------------------------------------
  // Step 1: Solo Screening of 4 FX Pairs (Open ORB vs +4h Control)
  // -------------------------------------------------------------------------
  console.log(`\n---\n### 情境：${scenario.label}\n`);
  console.log(`- **研究期共同重疊區間**（扣 ${opts.warmup} 天 warmup）：\`${fmtTw(contStart)}\` ～ \`${fmtTw(contEnd)}\`（連續 **${contDays.toFixed(1)} 天**；較早段 ${earlyDays.toFixed(1)} 天 ＋ 最近段 ${opts.recent} 天）`);
  console.log(`- **成本與時區口徑**：滑價 **每邊 ${(opts.slipBpsRoundTurn / 2).toFixed(1)} bps（雙邊 ${opts.slipBpsRoundTurn} bps）**（布蘭特與外匯完全一致）｜ 佣金 **${scenario.commPerLot} USD/手（來回）** ｜ 伺服器偏移 **${scenario.offsetDesc}**。\n`);

  console.log(`#### 1. 四檔外匯單商品篩選（研究期 · 3000u · 1.0% · 單槽 · 須全數通過 4 項門檻始入選）\n`);
  console.log(`| 入選 | 商品 (參考時段) | 開盤筆數 (近${opts.recent}天 / 跳單) | 開盤 成本前均R / 成本後均R | 開盤 連續報酬 / DD | 對照(+4h) 成本前均R / 成本後均R | Δ(成本後均R) | 分段DD [較早 / 最近] |`);
  console.log(`|---|---|---:|---:|---:|---:|---:|---:|`);

  const qualifiedFx = [];
  for (const sym of FX_SYMBOLS) {
    const spec = ROUTE_A_SPECS[sym];
    const bOpen = evalBundle([openComboBySym.get(sym)], 1.0, 1, true);
    const rCtrl = runSim([ctrlComboBySym.get(sym)], contDays, 1.0, 1, true)(contStart, contEnd);

    const mO = calcAvgRMetrics(bOpen.CONT);
    const mC = calcAvgRMetrics(rCtrl);
    const deltaR = (mO.postAvgR != null && mC.postAvgR != null) ? (mO.postAvgR - mC.postAvgR) : null;
    const recentN = bOpen.R.trades.length;
    const minLotSkips = summarizeSkips(bOpen.CONT.skips).minLot;

    const g1 = mO.postAvgR != null && mO.postAvgR > 0 && bOpen.CONT.returnPct > 0;
    const g2 = deltaR != null && deltaR > 0;
    const g3 = mO.n >= SOLO_FX_GATES.minContTrades && recentN >= SOLO_FX_GATES.minRecentTrades;
    const g4 = bOpen.E.maxDdPct <= SOLO_FX_GATES.maxSubDdPct + 1e-9 && bOpen.R.maxDdPct <= SOLO_FX_GATES.maxSubDdPct + 1e-9;
    const ok = g1 && g2 && g3 && g4;
    if (ok) qualifiedFx.push(sym);

    console.log(
      `| ${ok ? '✅ 入選' : '❌ 未選'} | ${spec.pair} (\`${sym}\` ${fmtHm(spec.openMin)}) | ${mO.n} (${recentN} / ${minLotSkips}) | ${fmtR(mO.preAvgR)} / ${fmtR(mO.postAvgR)} | ${fmtPct(bOpen.CONT.returnPct)} / ${fmtDd(bOpen.CONT.maxDdPct)} | ${fmtR(mC.preAvgR)} / ${fmtR(mC.postAvgR)} | ${fmtR(deltaR)} | ${fmtDd(bOpen.E.maxDdPct)} / ${fmtDd(bOpen.R.maxDdPct)} |`
    );
  }

  // -------------------------------------------------------------------------
  // Step 2: Portfolio Comparison on Common Overlap Period (Brent Solo vs Brent + Qualified FX)
  // -------------------------------------------------------------------------
  const calcPortMetrics = (b, symsInPort, requiredActive) => {
    const c = b.CONT;
    const annPct = (1 + c.returnPct / 100) > 0
      ? (Math.pow(1 + c.returnPct / 100, 365 / contDays) - 1) * 100
      : -100;
    const calmar = c.maxDdPct > 0 ? annPct / c.maxDdPct : 0;
    const rw = c.rollingWindows || [];
    const w7 = rw[0]?.worst ?? null;
    const w30 = rw[1]?.worst ?? null;
    const w90 = rw[2]?.worst ?? null;
    const w7Ok = w7 != null && w7 >= PORTFOLIO_GATES.minWorst7dPct - 1e-9;
    const w30Ok = w30 != null && w30 >= PORTFOLIO_GATES.minWorst30dPct - 1e-9;
    const w90Ok = rw[2]?.total === 0 ? true : (w90 != null && w90 >= PORTFOLIO_GATES.minWorst90dPct - 1e-9);
    const ddOk = c.maxDdPct <= PORTFOLIO_GATES.maxDdPct + 1e-9;
    const annOk = annPct >= PORTFOLIO_GATES.minAnnualizedPct - 1e-9;
    const calmarOk = calmar >= PORTFOLIO_GATES.minCalmar - 1e-9;
    const subPosOk = b.E.returnPct > 0 && b.R.returnPct > 0;

    const totalRecent = b.R.trades.length;
    let activeSyms = 0;
    const symShares = [];
    for (const sym of symsInPort) {
      const cnt = b.R.trades.filter(t => t.symbol === sym).length;
      const share = totalRecent > 0 ? (cnt / totalRecent) * 100 : 0;
      if (cnt >= PORTFOLIO_GATES.minActiveTradesRecent && share >= PORTFOLIO_GATES.minActiveSharePct - 1e-9) {
        activeSyms++;
      }
      symShares.push(`${sym}:${cnt}(${share.toFixed(0)}%)`);
    }
    const divOk = activeSyms >= requiredActive;
    const basePassed = ddOk && w7Ok && w30Ok && w90Ok && annOk && calmarOk && subPosOk && divOk;
    return { annPct, calmar, activeSyms, symShares: symShares.join(' '), basePassed };
  };

  console.log(`\n#### 2. 共同重疊研究期對照：布蘭特單跑 vs 布蘭特＋合格外匯（連續 ${contDays.toFixed(1)} 天淨值曲線 · 總風險 ≤ 1.0%）\n`);
  console.log(`| 判定 | 配置 | 連續報酬 / 收盤DD | 連續年化 / Calmar | 連續最差 7 / 30 / 90 天 | 筆數 (成本前均R / 成本後均R) | 近${opts.recent}天活躍商品 (筆數佔比) | 分段報酬 [較早；最近] |`);
  console.log(`|---|---|---:|---:|---:|---:|---|---|`);

  const bBrentOrb = evalBundle([openComboBySym.get('BRUSD')], 1.0, 1, true);
  const gBrentOrb = calcPortMetrics(bBrentOrb, ['BRUSD'], 1);
  const bBrentM5 = evalBundle([brentM5Anchor], 1.0, 1, false);
  const gBrentM5 = calcPortMetrics(bBrentM5, ['BRUSD'], 1);

  const printRow = (tag, label, b, g, totalSyms) => {
    const m = calcAvgRMetrics(b.CONT);
    console.log(
      `| ${tag} | ${label} | ${fmtPct(b.CONT.returnPct)} / ${fmtDd(b.CONT.maxDdPct)} | ${fmtPct(g.annPct, 1)} / ${g.calmar.toFixed(2)} | ${fmtRoll(b.CONT)} | ${m.n} (${fmtR(m.preAvgR)} / ${fmtR(m.postAvgR)}) | ${g.activeSyms}/${totalSyms} (${g.symShares}) | ${fmtPct(b.E.returnPct)} ； ${fmtPct(b.R.returnPct)} |`
    );
  };

  printRow('📌 基準A', '布蘭特單跑 ORB 1.0%', bBrentOrb, gBrentOrb, 1);
  printRow('📌 基準B', '布蘭特單跑 M5 `opening` 1.0%', bBrentM5, gBrentM5, 1);

  let passCount = 0;
  if (!qualifiedFx.length) {
    console.log(`\n- **本情境篩選結果**：**0 / 4** 檔外匯通過單商品入選門檻，依事前規則**不硬湊組合**。`);
  } else {
    const portSyms = ['BRUSD', ...qualifiedFx];
    const portCombos = portSyms.map(s => openComboBySym.get(s));
    const reqActive = qualifiedFx.length >= 2 ? 3 : 2;
    const modes = [
      { id: '1.0%×1', riskPct: 1.0, maxOpenPos: 1 },
      { id: '0.5%×2', riskPct: 0.5, maxOpenPos: 2 },
      { id: '0.33%×3', riskPct: 0.33, maxOpenPos: 3 },
    ];
    for (const m of modes) {
      const bPort = evalBundle(portCombos, m.riskPct, m.maxOpenPos, true);
      const gPort = calcPortMetrics(bPort, portSyms, reqActive);
      const uplift = gPort.calmar > gBrentOrb.calmar || (bPort.CONT.maxDdPct < bBrentOrb.CONT.maxDdPct && gPort.annPct >= PORTFOLIO_GATES.minAnnualizedPct);
      const passed = gPort.basePassed && uplift;
      if (passed) passCount++;
      const tag = passed ? '🏆 達標+分散勝出' : (gPort.basePassed ? '🟡 達標(未勝基準)' : '❌ 未達');
      printRow(tag, `布蘭特＋[${qualifiedFx.join('+')}] ${m.id}`, bPort, gPort, portSyms.length);
    }
    console.log(`\n- **本情境篩選與達標統計**：入選外匯 **${qualifiedFx.length} / 4**（${qualifiedFx.join(', ')}）；組合達標且勝出布蘭特單跑者 **${passCount} / 3** 組（研究期結果，樣本外留待新行情）。`);
  }

  console.log(`- **訊號對帳**：本情境共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次。`);
  return { qualifiedFx, passCount, reconcileTotal, reconcileFail };
}

export function runAllRouteAScenarios(opts) {
  const dirs = [opts.csvDir, opts.fxDir, opts.brentDir].filter(Boolean);
  if (!dirs.length) {
    console.log('用法: node scripts/analyze-route-a-fx-orb.mjs --fx-dir <FX_CSV目錄> --brent-dir <布蘭特CSV目錄> [--capital 3000] [--warmup 30] [--recent 180]');
    console.log('   或: node scripts/analyze-route-a-fx-orb.mjs --csv-dir <含FX與布蘭特CSV目錄> [--capital 3000] [--warmup 30] [--recent 180]');
    process.exit(0);
  }

  const scenarios = [
    { id: 'us_dst_comm6',     offsetMode: 'us_dst',     commPerLot: 6,  label: '主情境：美國 DST 伺服器（冬 UTC+2／夏 UTC+3）× 來回佣金 6 USD/手',   offsetDesc: 'us_dst（日切前平倉＝冬 21:45 / 夏 20:45 UTC）' },
    { id: 'us_dst_comm12',    offsetMode: 'us_dst',     commPerLot: 12, label: '佣金壓力：美國 DST 伺服器 × 來回佣金 12 USD/手（單邊 6 USD）',       offsetDesc: 'us_dst（日切前平倉＝冬 21:45 / 夏 20:45 UTC）' },
    { id: 'fixed2_comm6',     offsetMode: 'fixed_utc2', commPerLot: 6,  label: '時區敏感度：固定 UTC+2 × 來回佣金 6 USD/手',                         offsetDesc: 'fixed UTC+2（日切前平倉＝21:45 UTC）' },
    { id: 'fixed2_comm12',    offsetMode: 'fixed_utc2', commPerLot: 12, label: '雙重壓力：固定 UTC+2 × 來回佣金 12 USD/手（單邊 6 USD）',             offsetDesc: 'fixed UTC+2（日切前平倉＝21:45 UTC）' },
  ];

  console.log(`\n## 路線 A（四直盤外匯＋布蘭特）開盤區間突破 ORB 研究期對照報告\n`);
  console.log(`> **重要口徑聲明**：本報告為**研究期（樣本內篩選與組合對照）**，樣本外驗證留待規則固定後之新行情。USDJPY 停損風險、滑價、平倉損益與 MTM 皆依實時匯率換算美元；1% 為含預估成本按預定停損成交之風險上限，跳空時實際虧損仍可能高於 1%。\n`);

  const barsCache = new Map();
  let totalSim = 0;
  let totalFail = 0;
  for (const sc of scenarios) {
    if (!barsCache.has(sc.offsetMode)) {
      barsCache.set(sc.offsetMode, loadRouteABars(dirs, sc.offsetMode));
    }
    const res = runRouteAScenario(barsCache.get(sc.offsetMode), opts, sc);
    totalSim += res.reconcileTotal;
    totalFail += res.reconcileFail;
  }
  console.log(`\n---\n- **全四情境總訊號對帳**：共 ${totalSim} 次模擬，通過 ${totalSim - totalFail} 次，異常 ${totalFail} 次。\n`);
}

if (process.argv[1] && path.basename(process.argv[1]) === 'analyze-route-a-fx-orb.mjs') {
  runAllRouteAScenarios(parseArgs(process.argv.slice(2)));
}
