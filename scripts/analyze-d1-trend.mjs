/**
 * D1 Multi-Asset Trend Following (20-Day Breakout Entry / 10-Day Channel Exit) Diagnostic CLI
 *
 * Pre-registered protocol (aligned before inspecting any backtest results):
 *   - Universe (10 symbols): XAUUSD, XAGUSD, BRUSD, XTIUSD, XNGUSD, BTCUSD, EURUSD, GBPUSD, USDJPY, AUDUSD
 *   - Causal D1 aggregation from M5 bars along broker rollover day (default `us_dst`: winter UTC+2 / summer UTC+3).
 *   - Warmup strictly by valid completed D1 bar count: 20 reference bars [k-20..k-1] + 1 signal bar [k] (k >= 20),
 *     with Wilder ATR(20) ready at k = 20. Execution on next trading day's first tradable M5 bar open.
 *   - Entry: D1 close[k] > max(High[k-20..k-1]) -> Long; close[k] < min(Low[k-20..k-1]) -> Short.
 *   - Protective Hard SL: 2.0 * Wilder ATR(20) from entry price, monitored intrabar on every M5 bar (incl. gaps).
 *   - Exit: 10-day Donchian channel strictly excluding signal bar k (close[k] < min(Low[k-10..k-1]) for Long;
 *     close[k] > max(High[k-10..k-1]) for Short), executed at next trading day's first tradable M5 bar open.
 *     No fixed 1:2 TP cap (rr = 0).
 *   - Main Risk Budget: 1.0% total open risk (1.0% x 1 slot, and 0.5% x 2 slots). Max DD gate: 20%.
 *   - Two Lot Granularities on the exact same common 10-symbol period, dates & costs:
 *       1) Standard 0.01 lot (primary Pro account test)
 *       2) Diagnostic 0.0001 lot equivalent (cent-scale diagnostic only; actual cent specs subject to broker check)
 *   - 4-Part Cost Breakdown: Gross, Commission, Slippage (1 bps/side = 2 bps round-turn), Swap, Net.
 *       * 6 commodities/BTC: current MT5 Pro swap specs (broker-swap-pro.json) as scenario estimate
 *         (historical swap rates unverified; BTC commission uses shared 6 USD/lot assumption).
 *       * 4 FX pairs: 0-swap control scenario + long/short charged lot-days + break-even swap cost (USD/lot/day).
 *
 * Usage:
 *   node scripts/analyze-d1-trend.mjs --commod-dir <6商品CSV目錄> --fx-dir <4外匯CSV目錄> [--swap-json broker-swap-pro.json] [--offset-mode us_dst] [--capital 3000] [--recent 180]
 *   node scripts/analyze-d1-trend.mjs --csv-dir <含全部10檔CSV目錄> [--swap-json broker-swap-pro.json] [--offset-mode us_dst] [--capital 3000] [--recent 180]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DAY, STEP, PRODUCTS,
  parseMt5Csv,
  getUsDstServerOffsetHours,
  simulatePortfolio,
  TZ_OFFSET_SEC,
} from '../replay-audit-engine.mjs';
import { normalizeRows } from '../replay-combo-engine.mjs';

export const COMMOD_SYMBOLS = ['XAUUSD', 'XAGUSD', 'BRUSD', 'XTIUSD', 'XNGUSD', 'BTCUSD'];
export const FX_SYMBOLS = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'];
export const ALL_D1_SYMBOLS = [...COMMOD_SYMBOLS, ...FX_SYMBOLS];

export const D1_RULES = {
  entryPeriod: 20,
  exitPeriod: 10,
  atrPeriod: 20,
  slAtrMult: 2.0,
};

export const D1_GATES = {
  maxDdPct: 20.0,
  minWorst7dPct: -5.0,
  minWorst30dPct: -8.0,
  minWorst90dPct: -5.0,
  minAnnualizedPct: 15.0,
  minCalmar: 1.5,
  minActiveTradesRecent: 5,
  minActiveSymbols: 3,
};

const DIGITS_BY_SYM = {
  XAUUSD: 2, XAGUSD: 3, BRUSD: 3, XTIUSD: 3, XNGUSD: 4, BTCUSD: 2,
  EURUSD: 5, GBPUSD: 5, USDJPY: 3, AUDUSD: 5,
};

const FILE_PATTERNS = {
  XAUUSD: /^XAUUSD/i,
  XAGUSD: /^XAGUSD/i,
  BRUSD:  /^(?:X?BRUSD|BRENT)/i,
  XTIUSD: /^XTIUSD/i,
  XNGUSD: /^XNGUSD/i,
  BTCUSD: /^BTCUSD/i,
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
    csvDir: null,
    commodDir: null,
    fxDir: null,
    swapJson: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../broker-swap-pro.json'),
    offsetMode: 'us_dst',
    capital: 3000,
    recent: 180,
    maxRiskPct: 1.0,
    commPerLot: 6.0,
    slipBpsRoundTurn: 2, // 1 bps/side = 2 bps round-turn
    dailyLossPct: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i];
    else if (a === '--commod-dir') out.commodDir = argv[++i];
    else if (a === '--fx-dir') out.fxDir = argv[++i];
    else if (a === '--swap-json') out.swapJson = argv[++i];
    else if (a === '--offset-mode') out.offsetMode = argv[++i];
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--recent') out.recent = Number(argv[++i]);
    else if (a === '--comm') out.commPerLot = Number(argv[++i]);
    else if (a === '--slip-rt') out.slipBpsRoundTurn = Number(argv[++i]);
  }
  return out;
}

/**
 * Strictly causal daily bar aggregation from M5 bars along broker rollover days.
 * Each daily bar k completes strictly before dailyBars[k + 1].firstM5Time opens.
 */
export function buildCausalDailyBars(m5Bars, offsetMode = 'us_dst') {
  const dBars = [];
  let cur = null;
  for (let idx = 0; idx < m5Bars.length; idx++) {
    const [t, o, h, l, c] = m5Bars[idx];
    const offH = offsetMode === 'us_dst' ? getUsDstServerOffsetHours(t) : 2;
    const dayId = Math.floor((t + offH * 3600) / DAY);
    if (!cur || cur.dayId !== dayId) {
      if (cur) dBars.push(cur);
      cur = {
        dayId,
        open: o,
        high: h,
        low: l,
        close: c,
        firstM5Time: t,
        firstM5Idx: idx,
        lastM5Time: t,
        barCount: 1,
      };
    } else {
      if (h > cur.high) cur.high = h;
      if (l < cur.low) cur.low = l;
      cur.close = c;
      cur.lastM5Time = t;
      cur.barCount++;
    }
  }
  if (cur) dBars.push(cur);
  return dBars;
}

/**
 * Builds strictly causal D1 20-day Donchian entry signals and 10-day Donchian exit signals.
 * - First eligible signal bar: k = entryPeriod (requires 20 prior reference bars [0..19] + signal bar 20,
 *   and Wilder ATR(20) initialized from TR[1..20]).
 * - 10-day exit channel strictly excludes signal bar k (uses [k-10..k-1]).
 * - Execution timestamp is dailyBars[k + 1].firstM5Time (next trading day's first tradable M5 bar open).
 */
export function buildD1DonchianSignals(m5Bars, offsetMode = 'us_dst', rules = D1_RULES) {
  const dBars = buildCausalDailyBars(m5Bars, offsetMode);
  const entryPeriod = rules.entryPeriod ?? 20;
  const exitPeriod = rules.exitPeriod ?? 10;
  const atrPeriod = rules.atrPeriod ?? 20;
  const slAtrMult = rules.slAtrMult ?? 2.0;

  const entrySignals = new Map();
  const exitSignals = new Map();
  const n = dBars.length;
  if (n <= Math.max(entryPeriod, atrPeriod) + 1) {
    return { dBars, entrySignals, exitSignals, firstExecTime: null };
  }

  // True Range & Wilder ATR(20)
  const tr = new Array(n);
  const atr = new Array(n).fill(null);
  tr[0] = dBars[0].high - dBars[0].low;
  for (let k = 1; k < n; k++) {
    const prevC = dBars[k - 1].close;
    tr[k] = Math.max(
      dBars[k].high - dBars[k].low,
      Math.abs(dBars[k].high - prevC),
      Math.abs(dBars[k].low - prevC)
    );
  }
  let atrSum = 0;
  for (let k = 1; k <= atrPeriod; k++) atrSum += tr[k];
  atr[atrPeriod] = atrSum / atrPeriod;
  for (let k = atrPeriod + 1; k < n; k++) {
    atr[k] = (atr[k - 1] * (atrPeriod - 1) + tr[k]) / atrPeriod;
  }

  const firstSignalIdx = Math.max(entryPeriod, atrPeriod);
  const firstExecTime = dBars[firstSignalIdx + 1]?.firstM5Time ?? null;

  for (let k = exitPeriod; k < n - 1; k++) {
    const nextBar = dBars[k + 1];
    const execTime = nextBar.firstM5Time;
    const execIdx = nextBar.firstM5Idx;
    const execOpen = m5Bars[execIdx][1];

    // 10-day exit channel strictly excluding signal bar k -> [k - exitPeriod .. k - 1]
    let exitLow = Infinity;
    let exitHigh = -Infinity;
    for (let j = k - exitPeriod; j < k; j++) {
      if (dBars[j].low < exitLow) exitLow = dBars[j].low;
      if (dBars[j].high > exitHigh) exitHigh = dBars[j].high;
    }
    const closeLong = dBars[k].close < exitLow;
    const closeShort = dBars[k].close > exitHigh;
    if (closeLong || closeShort) {
      exitSignals.set(execTime, {
        closeLong,
        closeShort,
        reason: `${exitPeriod}日通道出場`,
        d1BarIdx: k,
        exitLow,
        exitHigh,
      });
    }

    // 20-day entry channel strictly excluding signal bar k -> [k - entryPeriod .. k - 1]
    if (k >= firstSignalIdx && atr[k] > 0) {
      let refHigh = -Infinity;
      let refLow = Infinity;
      for (let j = k - entryPeriod; j < k; j++) {
        if (dBars[j].high > refHigh) refHigh = dBars[j].high;
        if (dBars[j].low < refLow) refLow = dBars[j].low;
      }
      let side = 0;
      if (dBars[k].close > refHigh) side = 1;
      else if (dBars[k].close < refLow) side = -1;

      if (side !== 0) {
        const stopDist = slAtrMult * atr[k];
        const stop = side > 0 ? execOpen - stopDist : execOpen + stopDist;
        if (stop > 0 && Math.abs(execOpen - stop) > 1e-9) {
          entrySignals.set(execTime, {
            id: 'D1_donchian20_10',
            i: Math.max(0, execIdx - 1),
            side,
            stop,
            entryIdx: execIdx,
            entryTime: execTime,
            stratName: 'D1 20/10 趨勢突破',
            d1BarIdx: k,
            atr20: atr[k],
          });
        }
      }
    }
  }

  return { dBars, entrySignals, exitSignals, firstExecTime };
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

function loadAllD1Bars(dirs, offsetMode) {
  const files = collectCsvFiles(dirs);
  const bySym = new Map();
  const offsetArg = offsetMode === 'us_dst' ? 'us_dst' : 2;
  for (const sym of ALL_D1_SYMBOLS) {
    const matched = files.filter(f => FILE_PATTERNS[sym].test(f.name));
    if (!matched.length) {
      throw new Error(`找不到 ${sym} 的 M5 CSV（已搜尋：${dirs.filter(Boolean).join(', ')}）`);
    }
    const combined = [];
    for (const f of matched) {
      const text = fs.readFileSync(f.fullPath, 'utf8');
      for (const row of parseMt5Csv(text, offsetArg)) combined.push(row);
    }
    bySym.set(sym, normalizeRows(combined));
  }
  return bySym;
}

function summarizeTradeCosts(res) {
  let gross = 0, comm = 0, slip = 0, swap = 0, net = 0;
  let preRSum = 0, postRSum = 0;
  let longLotDays = 0, shortLotDays = 0;
  for (const tr of res.trades) {
    gross += tr.grossUsd ?? 0;
    comm += tr.commUsd ?? 0;
    slip += tr.slipUsd ?? 0;
    swap += tr.swapUsd ?? 0;
    net += tr.netUsd ?? 0;
    const risk = tr.plannedRiskUsd > 0 ? tr.plannedRiskUsd : 1;
    preRSum += (tr.grossUsd ?? 0) / risk;
    postRSum += (tr.netUsd ?? 0) / risk;
    const ld = (tr.lots || 0) * (tr.swapDays || 0);
    if (tr.side > 0) longLotDays += ld;
    else shortLotDays += ld;
  }
  const n = res.trades.length;
  return {
    n,
    gross,
    comm,
    slip,
    swap,
    net,
    preAvgR: n ? preRSum / n : null,
    postAvgR: n ? postRSum / n : null,
    longLotDays,
    shortLotDays,
    totalLotDays: longLotDays + shortLotDays,
  };
}

function calcMinLotRiskStats(sym, bars, entrySignals, windowStart, end, commPerLot, slipBpsRoundTurn) {
  const prod = PRODUCTS[sym];
  const slipRate = slipBpsRoundTurn / 10000;
  const risks = [];
  for (const [entryTime, sig] of entrySignals) {
    if (entryTime < windowStart || entryTime >= end) continue;
    const entryPrice = bars[sig.entryIdx][1];
    const riskDist = Math.abs(entryPrice - sig.stop);
    const lossPerLot = prod.quote === 'JPY'
      ? Math.max(riskDist / sig.stop, riskDist / entryPrice) * prod.units
      : riskDist * prod.units;
    const slipPerLot = prod.quote === 'JPY'
      ? slipRate * prod.units
      : ((entryPrice + sig.stop) / 2) * slipRate * prod.units;
    const slRisk001 = 0.01 * (lossPerLot + commPerLot + slipPerLot);
    risks.push(slRisk001);
  }
  if (!risks.length) return { count: 0, min: null, med: null, max: null };
  risks.sort((a, b) => a - b);
  const mid = Math.floor(risks.length / 2);
  const med = risks.length % 2 ? risks[mid] : (risks[mid - 1] + risks[mid]) / 2;
  return { count: risks.length, min: risks[0], med, max: risks[risks.length - 1] };
}

function fmtRoll(res) {
  if (!res) return '—';
  const rw = res.rollingWindows || [];
  return `${fmtPct(rw[0]?.worst, 1)} / ${fmtPct(rw[1]?.worst, 1)} / ${fmtPct(rw[2]?.worst, 1)}`;
}

export function runD1TrendStudy(barsBySym, opts) {
  // Load Pro swap specs for 6 commodities/BTC; FX explicitly 0-swap control
  const swapSpecs = {};
  if (opts.swapJson && fs.existsSync(opts.swapJson)) {
    const raw = JSON.parse(fs.readFileSync(opts.swapJson, 'utf8'));
    for (const sym of COMMOD_SYMBOLS) {
      if (raw[sym]) swapSpecs[sym] = raw[sym];
    }
  }
  for (const sym of FX_SYMBOLS) {
    swapSpecs[sym] = { longUsdPerLotDay: 0, shortUsdPerLotDay: 0, is24x7: false, tripleSwapUtcDay: 3 };
  }

  // Build causal D1 bars & 20/10 signals for all 10 symbols
  const d1Info = new Map();
  const comboBySym = new Map();
  for (const sym of ALL_D1_SYMBOLS) {
    const bars = barsBySym.get(sym);
    const info = buildD1DonchianSignals(bars, opts.offsetMode, D1_RULES);
    d1Info.set(sym, info);
    comboBySym.set(sym, {
      key: `${sym}:D1_donchian20_10`,
      symbol: sym,
      pair: PRODUCTS[sym].label,
      strategies: ['D1_donchian20_10'],
      stratName: 'D1 20/10 趨勢突破',
      rr: 0, // No fixed TP cap — let trends run until 10-day channel exit
      digits: DIGITS_BY_SYM[sym],
      maxHoldMin: 0, // No time cap
      customSignals: info.entrySignals,
      customExitSignals: info.exitSignals,
    });
  }

  // Common 10-symbol effective period (warmup strictly by valid D1 bar count: 20 ref + 1 signal)
  const common10Start = Math.max(...ALL_D1_SYMBOLS.map(s => d1Info.get(s).firstExecTime));
  const common10End = Math.min(...ALL_D1_SYMBOLS.map(s => barsBySym.get(s).at(-1)[0])) + STEP;
  const common10Days = (common10End - common10Start) / DAY;
  const recent10Start = common10End - opts.recent * DAY;
  const early10Days = (recent10Start - common10Start) / DAY;

  // Longer 4-FX common effective period
  const commonFxStart = Math.max(...FX_SYMBOLS.map(s => d1Info.get(s).firstExecTime));
  const commonFxEnd = Math.min(...FX_SYMBOLS.map(s => barsBySym.get(s).at(-1)[0])) + STEP;
  const commonFxDays = (commonFxEnd - commonFxStart) / DAY;
  const recentFxStart = commonFxEnd - opts.recent * DAY;

  let reconcileTotal = 0;
  let reconcileFail = 0;
  const signalCache = new Map();
  const soloTradeCache = new Map();

  const runSim = (combos, days, riskPct, maxOpenPos, accountType) => {
    const p = {
      days: Math.ceil(days),
      capital: opts.capital,
      accountType, // 'standard' (0.01) or 'cent' (0.0001 diagnostic)
      sizingMode: 'pct',
      riskPct,
      fixedRiskUsd: opts.capital * (riskPct / 100),
      maxTotalOpenRiskPct: opts.maxRiskPct, // 1.0% main budget
      skipMinLot: true,
      minLotTol: 1.0,
      maxLot: 0.10,
      maxOpenPos,
      maxPerSym: 1,
      dailyLossPct: opts.dailyLossPct,
      maxHoldMin: 0,
      feePer01: opts.commPerLot / 10,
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

  console.log(`\n## D1 多商品趨勢追蹤（20 日收盤突破／10 日通道出場／2×Wilder ATR(20)）可行性診斷報告\n`);
  console.log(`- **研究期聲明**：本輪為現有樣本之可行性與成本診斷（非凍結驗收）；若確認具足夠成交與正期望，再以 3～5 年歷史複驗。布蘭特 M5 \`opening\` 1:2 維持獨立樣本外基準。`);
  console.log(`- **有效期間（暖機依有效日線根數：20 根參考棒＋1 根突破棒，且 ATR(20) 可用）**：`);
  console.log(`  - **10 商品共同有效期間**：\`${fmtTw(common10Start)}\` ～ \`${fmtTw(common10End)}\`（**${common10Days.toFixed(1)} 天**；較早段 ${early10Days.toFixed(1)} 天 ＋ 最近段 ${opts.recent} 天）`);
  console.log(`  - **4 直盤外匯較長有效期間**：\`${fmtTw(commonFxStart)}\` ～ \`${fmtTw(commonFxEnd)}\`（**${commonFxDays.toFixed(1)} 天**）`);
  console.log(`- **主風控與成本口徑**：起始 \`${opts.capital}u\` ｜ 主情境帳戶總停損風險上限 **${opts.maxRiskPct.toFixed(1)}%**（1.0%×1 倉、0.5%×2 倉；總風險 2% 暫不混入主表）｜ 收盤淨值最大回撤門檻 **${D1_GATES.maxDdPct}%** ｜ 滑價 **每邊 ${(opts.slipBpsRoundTurn / 2).toFixed(1)} bps（雙邊 ${opts.slipBpsRoundTurn} bps）** ｜ 佣金 **${opts.commPerLot} USD/手（來回）**（BTC 沿用假設 6 USD/手）｜ 伺服器偏移 **${opts.offsetMode}** ｜ 六商品隔夜費採現行 Pro 規格情境估算（歷史費率待確認），外匯為 **0 隔夜費對照情境**並另列歸零隔夜費門檻。\n`);

  // -------------------------------------------------------------------------
  // Part 1: Per-Symbol Diagnostic on Common 10-Symbol Period (0.01 lot vs 0.0001 lot diagnostic)
  // -------------------------------------------------------------------------
  console.log(`### 一、逐商品診斷：0.01 手（Pro 標準倉）vs 0.0001 手等效（診斷用）（共同 ${common10Days.toFixed(1)} 天 · 1.0% 單槽）\n`);
  console.log(`> 0.0001 手等效僅作策略本質診斷；實際美分倉可交易商品、合約與成本須依券商規格核對。\n`);
  console.log(`| 商品 | 訊號數 | 0.01手 成交 / 超預算跳單 | 0.01手 含費停損風險 [最小 / 中位 / 最大] | 0.01手 淨損益 (均R) | 0.0001手(診斷) 筆數 | 0.0001手 毛損益 | 佣金 | 滑價 | 隔夜費 | 0.0001手 淨損益 (均R) |`);
  console.log(`|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|`);

  const fxZeroSwapRows = [];
  for (const sym of ALL_D1_SYMBOLS) {
    const combo = comboBySym.get(sym);
    const rStd = runSim([combo], common10Days, 1.0, 1, 'standard')(common10Start, common10End);
    const rCen = runSim([combo], common10Days, 1.0, 1, 'cent')(common10Start, common10End);
    const cStd = summarizeTradeCosts(rStd);
    const cCen = summarizeTradeCosts(rCen);
    const minLotSkips = (rStd.skips || []).filter(s => s.category === '最小手數風險超標').length;
    const rStat = calcMinLotRiskStats(sym, barsBySym.get(sym), d1Info.get(sym).entrySignals, common10Start, common10End, opts.commPerLot, opts.slipBpsRoundTurn);
    const riskStr = rStat.count
      ? `$${rStat.min.toFixed(1)} / $${rStat.med.toFixed(1)} / $${rStat.max.toFixed(1)}`
      : '—';

    console.log(
      `| ${PRODUCTS[sym].label} (\`${sym}\`) | ${rStat.count} | ${cStd.n} / ${minLotSkips} | ${riskStr} | ${fmtUsd(cStd.net)} (${fmtR(cStd.postAvgR)}) | ${cCen.n} | ${fmtUsd(cCen.gross)} | -${cCen.comm.toFixed(2)}u | -${cCen.slip.toFixed(2)}u | ${fmtUsd(cCen.swap)} | ${fmtUsd(cCen.net)} (${fmtR(cCen.postAvgR)}) |`
    );

    if (FX_SYMBOLS.includes(sym)) {
      const beStd = (cStd.net > 0 && cStd.totalLotDays > 0) ? (cStd.net / cStd.totalLotDays) : null;
      const beCen = (cCen.net > 0 && cCen.totalLotDays > 0) ? (cCen.net / cCen.totalLotDays) : null;
      fxZeroSwapRows.push({ sym, cStd, cCen, beStd, beCen });
    }
  }

  // FX Zero-Swap Control & Break-Even Swap Table (Common 10-Symbol Period + Longer 4-FX Period)
  console.log(`\n#### 外匯零隔夜費對照：多空計費手數天與淨利歸零隔夜費門檻（共同 ${common10Days.toFixed(1)} 天）\n`);
  console.log(`| 外匯商品 | 0.01手 多單手數天 / 空單手數天 | 0.01手 淨損益 | 0.01手 歸零隔夜費 (USD/手/天) | 0.0001手 多單手數天 / 空單手數天 | 0.0001手 淨損益 | 0.0001手 歸零隔夜費 (USD/手/天) |`);
  console.log(`|---|---:|---:|---:|---:|---:|---:|`);
  for (const row of fxZeroSwapRows) {
    console.log(
      `| ${PRODUCTS[row.sym].label} (\`${row.sym}\`) | ${row.cStd.longLotDays.toFixed(3)} / ${row.cStd.shortLotDays.toFixed(3)} | ${fmtUsd(row.cStd.net)} | ${row.beStd != null ? `-${row.beStd.toFixed(2)}` : '已虧損/無持倉'} | ${row.cCen.longLotDays.toFixed(4)} / ${row.cCen.shortLotDays.toFixed(4)} | ${fmtUsd(row.cCen.net)} | ${row.beCen != null ? `-${row.beCen.toFixed(2)}` : '已虧損/無持倉'} |`
    );
  }

  // -------------------------------------------------------------------------
  // Part 2: 10-Symbol Portfolio Comparison (0.01 lot vs 0.0001 lot diagnostic, 1.0% total risk cap)
  // -------------------------------------------------------------------------
  const all10Combos = ALL_D1_SYMBOLS.map(s => comboBySym.get(s));
  const fx4Combos = FX_SYMBOLS.map(s => comboBySym.get(s));

  const evalPort = (combos, startT, endT, days, recentStartT, riskPct, maxOpenPos, accountType) => {
    const CONT = runSim(combos, days, riskPct, maxOpenPos, accountType)(startT, endT);
    const E = runSim(combos, (recentStartT - startT) / DAY, riskPct, maxOpenPos, accountType)(startT, recentStartT);
    const R = runSim(combos, opts.recent, riskPct, maxOpenPos, accountType)(recentStartT, endT);
    const annPct = (1 + CONT.returnPct / 100) > 0
      ? (Math.pow(1 + CONT.returnPct / 100, 365 / days) - 1) * 100
      : -100;
    const calmar = CONT.maxDdPct > 0 ? annPct / CONT.maxDdPct : 0;
    const rw = CONT.rollingWindows || [];
    const w7Ok = rw[0]?.worst != null && rw[0].worst >= D1_GATES.minWorst7dPct - 1e-9;
    const w30Ok = rw[1]?.worst != null && rw[1].worst >= D1_GATES.minWorst30dPct - 1e-9;
    const w90Ok = rw[2]?.total === 0 ? true : (rw[2]?.worst != null && rw[2].worst >= D1_GATES.minWorst90dPct - 1e-9);
    const ddOk = CONT.maxDdPct <= D1_GATES.maxDdPct + 1e-9;
    const annOk = annPct >= D1_GATES.minAnnualizedPct - 1e-9;
    const calmarOk = calmar >= D1_GATES.minCalmar - 1e-9;
    const subPosOk = E.returnPct > 0 && R.returnPct > 0;
    let activeSyms = 0;
    for (const c of combos) {
      if (R.trades.filter(t => t.symbol === c.symbol).length >= D1_GATES.minActiveTradesRecent) activeSyms++;
    }
    const divOk = activeSyms >= Math.min(D1_GATES.minActiveSymbols, combos.length);
    const passed = ddOk && w7Ok && w30Ok && w90Ok && annOk && calmarOk && subPosOk && divOk;
    return { CONT, E, R, annPct, calmar, activeSyms, passed, costs: summarizeTradeCosts(CONT) };
  };

  console.log(`\n### 二、10 商品組合對照：0.01 手（主測）vs 0.0001 手等效（診斷用）（共同 ${common10Days.toFixed(1)} 天 · 總風險上限 1.0% · DD 上限 20%）\n`);
  console.log(`| 判定 | 配置與手數粒度 | 連續淨值報酬 / 收盤DD | 連續年化 / Calmar | 最差 7 / 30 / 90 天 | 已平倉筆數 (均R) | 已平倉毛損益 / 佣金 / 滑價 / 隔夜費 | 已平倉淨損益 / 期末持倉(淨浮動) / 期末帳戶總損益 | 近${opts.recent}天活躍商品 | 分段報酬 [較早；最近] |`);
  console.log(`|---|---|---:|---:|---:|---:|---|---|---:|---|`);

  const portRows = [
    { label: '10商品 1.0%×1（0.01手主測）', riskPct: 1.0, maxPos: 1, acct: 'standard' },
    { label: '10商品 0.5%×2（0.01手主測）', riskPct: 0.5, maxPos: 2, acct: 'standard' },
    { label: '10商品 1.0%×1（0.0001手診斷）', riskPct: 1.0, maxPos: 1, acct: 'cent' },
    { label: '10商品 0.5%×2（0.0001手診斷）', riskPct: 0.5, maxPos: 2, acct: 'cent' },
  ];
  for (const r of portRows) {
    const res = evalPort(all10Combos, common10Start, common10End, common10Days, recent10Start, r.riskPct, r.maxPos, r.acct);
    const cs = res.costs;
    const openCnt = res.CONT.openPositions?.length ?? 0;
    const openUpnl = res.CONT.openUnrealizedUsd ?? 0;
    const totalPnl = res.CONT.finalEquity - opts.capital;
    const costStr = `${fmtUsd(cs.gross)} / -${cs.comm.toFixed(2)}u / -${cs.slip.toFixed(2)}u / ${fmtUsd(cs.swap)}`;
    const pnlStr = `${fmtUsd(cs.net)} / ${openCnt}倉(${fmtUsd(openUpnl)}) / ${fmtUsd(totalPnl)}`;
    console.log(
      `| ${res.passed ? '🏆 達標' : '❌ 未達'} | ${r.label} | ${fmtPct(res.CONT.returnPct)} / ${fmtDd(res.CONT.maxDdPct)} | ${fmtPct(res.annPct, 1)} / ${res.calmar.toFixed(2)} | ${fmtRoll(res.CONT)} | ${cs.n} (${fmtR(cs.postAvgR)}) | ${costStr} | ${pnlStr} | ${res.activeSyms}/10 | ${fmtPct(res.E.returnPct)} ； ${fmtPct(res.R.returnPct)} |`
    );
  }

  // -------------------------------------------------------------------------
  // Part 3: Longer 4-FX Span Diagnostic (~457d, 0.01 lot vs 0.0001 lot, 0-swap control)
  // -------------------------------------------------------------------------
  console.log(`\n### 三、四直盤外匯較長樣本另報（${commonFxDays.toFixed(1)} 天 · 總風險上限 1.0% · 零隔夜費對照）\n`);
  console.log(`| 判定 | 配置與手數粒度 | 連續淨值報酬 / 收盤DD | 連續年化 / Calmar | 最差 7 / 30 / 90 天 | 已平倉筆數 (均R) | 已平倉毛損益 / 佣金 / 滑價 | 已平倉淨損益 / 期末持倉(淨浮動) / 期末帳戶總損益 | 多空手數天 (歸零隔夜費 USD/手/天) | 分段報酬 [較早；最近] |`);
  console.log(`|---|---|---:|---:|---:|---:|---|---|---|---|`);

  const fxPortRows = [
    { label: '4外匯 1.0%×1（0.01手主測）', riskPct: 1.0, maxPos: 1, acct: 'standard' },
    { label: '4外匯 0.5%×2（0.01手主測）', riskPct: 0.5, maxPos: 2, acct: 'standard' },
    { label: '4外匯 1.0%×1（0.0001手診斷）', riskPct: 1.0, maxPos: 1, acct: 'cent' },
    { label: '4外匯 0.5%×2（0.0001手診斷）', riskPct: 0.5, maxPos: 2, acct: 'cent' },
  ];
  for (const r of fxPortRows) {
    const res = evalPort(fx4Combos, commonFxStart, commonFxEnd, commonFxDays, recentFxStart, r.riskPct, r.maxPos, r.acct);
    const cs = res.costs;
    const openCnt = res.CONT.openPositions?.length ?? 0;
    const openUpnl = res.CONT.openUnrealizedUsd ?? 0;
    const totalPnl = res.CONT.finalEquity - opts.capital;
    const be = (cs.net > 0 && cs.totalLotDays > 0) ? `-${(cs.net / cs.totalLotDays).toFixed(2)}` : '已虧損/無持倉';
    const costStr = `${fmtUsd(cs.gross)} / -${cs.comm.toFixed(2)}u / -${cs.slip.toFixed(2)}u`;
    const pnlStr = `${fmtUsd(cs.net)} / ${openCnt}倉(${fmtUsd(openUpnl)}) / ${fmtUsd(totalPnl)}`;
    console.log(
      `| ${res.passed ? '🏆 達標' : '❌ 未達'} | ${r.label} | ${fmtPct(res.CONT.returnPct)} / ${fmtDd(res.CONT.maxDdPct)} | ${fmtPct(res.annPct, 1)} / ${res.calmar.toFixed(2)} | ${fmtRoll(res.CONT)} | ${cs.n} (${fmtR(cs.postAvgR)}) | ${costStr} | ${pnlStr} | ${cs.longLotDays.toFixed(2)}/${cs.shortLotDays.toFixed(2)} (${be}) | ${fmtPct(res.E.returnPct)} ； ${fmtPct(res.R.returnPct)} |`
    );
  }

  console.log(`\n- **全批次訊號對帳檢查**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次（raw = closed + open + skipped）。\n`);
  return { reconcileTotal, reconcileFail };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'analyze-d1-trend.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  const dirs = [opts.csvDir, opts.commodDir, opts.fxDir].filter(Boolean);
  if (!dirs.length) {
    console.log('用法: node scripts/analyze-d1-trend.mjs --commod-dir <6商品CSV目錄> --fx-dir <4外匯CSV目錄> [--swap-json broker-swap-pro.json] [--offset-mode us_dst] [--capital 3000] [--recent 180]');
    console.log('   或: node scripts/analyze-d1-trend.mjs --csv-dir <含全部10檔CSV目錄> [--swap-json broker-swap-pro.json] [--offset-mode us_dst] [--capital 3000] [--recent 180]');
    process.exit(0);
  }
  const barsBySym = loadAllD1Bars(dirs, opts.offsetMode);
  runD1TrendStudy(barsBySym, opts);
}
