/**
 * US Equity Index ORB Study CLI (SPXUSD & NASUSD)
 *
 * Pre-registered protocol (aligned before inspecting any backtest results):
 *   1. First outputs 0.01-lot fee-inclusive SL risk distribution (min/median/P90/max) & over-1%-budget skips.
 *   2. Fair Control (事後資料完整日對照):
 *        - NY 09:30~10:00 (30m range, >=4 M5 bars) vs NY 13:30~14:00 (+4h)
 *        - 90m entry window: actual entry bar open <= 11:30 NY (am) / <= 15:30 NY (pm), inclusive
 *        - 75m max hold counted from actual entry time; opposite-edge SL; 1:2.0 RR; max 1/day/sym
 *        - Post-hoc common complete-day filter (reports excluded dates & reasons)
 *   3. Independent Causal Execution Simulation (獨立因果執行模擬):
 *        - 3h entry window (10:00~13:00 NY / 14:00~17:00 NY), 6h max hold, flatten 15m before broker rollover
 *        - Strictly causal (no post-hoc afternoon filter); lists any missing-bar/overnight exits & swap fees
 *   4. 2x2 Sensitivity Matrix: (us_dst vs fixed_utc2) x (6 USD/lot vs 12 USD/lot), 1 bps/side (2 bps RT) slip,
 *      3,000u, 1.0% total open risk cap (dynamic by live equity), 20% max DD gate.
 *
 * Usage:
 *   node scripts/analyze-index-orb.mjs --csv-dir <指數CSV目錄> [--swap-json broker-swap-pro.json] [--capital 3000] [--warmup 30] [--recent 180]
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
import { getLocalClock } from './analyze-orb-study.mjs';

export const INDEX_SYMBOLS = ['SPXUSD', 'NASUSD'];

export const INDEX_SPECS = {
  SPXUSD: { pair: 'SPX/USD', digits: 2, openMin: 9 * 60 + 30, ctrlMin: 13 * 60 + 30, minStopDist: 0.50 }, // 50 pts * 0.01
  NASUSD: { pair: 'NAS/USD', digits: 1, openMin: 9 * 60 + 30, ctrlMin: 13 * 60 + 30, minStopDist: 5.0 },  // 50 pts * 0.1
};

const FILE_PATTERNS = {
  SPXUSD: /^SPXUSD/i,
  NASUSD: /^NASUSD/i,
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
    swapJson: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../broker-swap-pro.json'),
    capital: 3000,
    warmup: 30,
    recent: 180,
    slipBpsRoundTurn: 2,
    dailyLossPct: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i];
    else if (a === '--swap-json') out.swapJson = argv[++i];
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--warmup') out.warmup = Number(argv[++i]);
    else if (a === '--recent') out.recent = Number(argv[++i]);
  }
  return out;
}

function loadIndexBars(csvDir, offsetMode) {
  const files = fs.readdirSync(csvDir).filter(f => f.toLowerCase().endsWith('.csv'));
  const bySym = new Map();
  const offsetArg = offsetMode === 'us_dst' ? 'us_dst' : 2;
  for (const sym of INDEX_SYMBOLS) {
    const matched = files.filter(f => FILE_PATTERNS[sym].test(f));
    if (!matched.length) throw new Error(`找不到 ${sym} 的 M5 CSV（目錄：${csvDir}）`);
    const combined = [];
    for (const f of matched) {
      const text = fs.readFileSync(path.join(csvDir, f), 'utf8');
      for (const row of parseMt5Csv(text, offsetArg)) combined.push(row);
    }
    bySym.set(sym, normalizeRows(combined));
  }
  return bySym;
}

/**
 * Builds causal Index ORB signals with exact actual-entry-time window check.
 * - `rangeStartMin`: local NY minute-of-day (e.g. 570 for 09:30, 810 for 13:30)
 * - `entryWindowMin`: 90 for fair control (<= 11:30 / <= 15:30 NY), 180 for causal exec sim
 * - `allowedDaysSet`: optional Set<dateKey> for post-hoc common complete-day fair control
 */
export function buildIndexOrbSignals(m5Bars, rangeStartMin, entryWindowMin, stratId, stratName, allowedDaysSet = null, minStopDist = 0, statsOut = null) {
  const signals = new Map();
  const rangeEndMin = rangeStartMin + 30;
  const maxEntryMin = rangeEndMin + entryWindowMin; // inclusive! e.g. 11:30 NY (690) or 15:30 NY (930)
  let dayState = null;

  for (let i = 0; i < m5Bars.length - 1; i++) {
    const [t, , h, l, c] = m5Bars[i];
    const clk = getLocalClock(t, 'America/New_York');
    if (allowedDaysSet && !allowedDaysSet.has(clk.dateKey)) continue;

    if (!dayState || dayState.dateKey !== clk.dateKey) {
      dayState = { dateKey: clk.dateKey, rangeHigh: -Infinity, rangeLow: Infinity, rangeBars: 0, fired: false };
    }

    if (clk.minuteOfDay >= rangeStartMin && clk.minuteOfDay < rangeEndMin) {
      if (h > dayState.rangeHigh) dayState.rangeHigh = h;
      if (l < dayState.rangeLow) dayState.rangeLow = l;
      dayState.rangeBars++;
      continue;
    }

    if (dayState.fired || dayState.rangeBars < 4 || clk.minuteOfDay < rangeEndMin) continue;

    const nextBar = m5Bars[i + 1];
    const nextT = nextBar[0];
    const nextClk = getLocalClock(nextT, 'America/New_York');
    // Actual entry bar open must be on the same NY trading day and <= maxEntryMin (inclusive)
    if (nextClk.dateKey !== clk.dateKey || nextClk.minuteOfDay > maxEntryMin) continue;

    let side = 0;
    if (c > dayState.rangeHigh) side = 1;
    else if (c < dayState.rangeLow) side = -1;
    if (side === 0) continue;

    const entryOpen = nextBar[1];
    const stop = side > 0 ? dayState.rangeLow : dayState.rangeHigh;
    const stopDist = Math.abs(entryOpen - stop);
    if (minStopDist > 0 && stopDist < minStopDist - 1e-9) {
      if (statsOut) statsOut.stopLevelSkips = (statsOut.stopLevelSkips || 0) + 1;
      dayState.fired = true;
      continue;
    }
    if ((side > 0 && stop < entryOpen) || (side < 0 && stop > entryOpen)) {
      signals.set(nextT, {
        id: stratId,
        i,
        side,
        stop,
        entryIdx: i + 1,
        entryTime: nextT,
        stratName,
      });
      dayState.fired = true;
    }
  }
  return signals;
}

/**
 * Post-hoc audit helper: identifies NY trading days where BOTH 09:30 and 13:30 have >=4 range bars
 * AND at least one M5 bar exists in [16:30 NY, 16:45 NY] so both windows have full budget.
 */
export function auditCommonCompleteDays(m5Bars) {
  const byDay = new Map();
  for (const [t] of m5Bars) {
    const clk = getLocalClock(t, 'America/New_York');
    let d = byDay.get(clk.dateKey);
    if (!d) {
      d = { dateKey: clk.dateKey, amBars: 0, pmBars: 0, closeBars: 0 };
      byDay.set(clk.dateKey, d);
    }
    if (clk.minuteOfDay >= 570 && clk.minuteOfDay < 600) d.amBars++;
    if (clk.minuteOfDay >= 810 && clk.minuteOfDay < 840) d.pmBars++;
    if (clk.minuteOfDay >= 990 && clk.minuteOfDay <= 1005) d.closeBars++; // 16:30~16:45 NY
  }
  const validDays = new Set();
  const excluded = [];
  for (const d of byDay.values()) {
    if (d.amBars >= 4 && d.pmBars >= 4 && d.closeBars >= 1) {
      validDays.add(d.dateKey);
    } else {
      const reasons = [];
      if (d.amBars < 4) reasons.push(`上午建箱缺棒(${d.amBars})`);
      if (d.pmBars < 4) reasons.push(`下午建箱缺棒(${d.pmBars})`);
      if (d.closeBars < 1) reasons.push('16:30~16:45 NY缺棒/提早收市');
      excluded.push({ dateKey: d.dateKey, reason: reasons.join('+') });
    }
  }
  return { validDays, excluded, totalDays: byDay.size };
}

function summarizeCosts(trades) {
  let n = 0, gross = 0, comm = 0, slip = 0, swap = 0, net = 0, preRSum = 0, postRSum = 0, overnights = 0;
  for (const tr of trades) {
    n++;
    gross += tr.grossUsd ?? 0;
    comm += tr.commUsd ?? 0;
    slip += tr.slipUsd ?? 0;
    swap += tr.swapUsd ?? 0;
    net += tr.netUsd ?? 0;
    const risk = tr.plannedRiskUsd > 0 ? tr.plannedRiskUsd : 1;
    preRSum += (tr.grossUsd ?? 0) / risk;
    postRSum += (tr.netUsd ?? 0) / risk;
    if ((tr.overnights || 0) > 0) overnights++;
  }
  return { n, gross, comm, slip, swap, net, preAvgR: n ? preRSum / n : null, postAvgR: n ? postRSum / n : null, overnights };
}

function calc001RiskDist(sym, bars, signals, startT, endT, commPerLot, slipBpsRT) {
  const units = PRODUCTS[sym].units;
  const slipRate = slipBpsRT / 10000;
  const risks = [];
  let over30 = 0;
  for (const [entryT, sig] of signals) {
    if (entryT < startT || entryT >= endT) continue;
    const entryPx = bars[sig.entryIdx][1];
    const dist = Math.abs(entryPx - sig.stop);
    const slRisk001 = 0.01 * (dist * units + commPerLot + ((entryPx + sig.stop) / 2) * slipRate * units);
    risks.push(slRisk001);
    if (slRisk001 > 30) over30++;
  }
  if (!risks.length) return { count: 0, over30: 0, pctOver30: 0 };
  risks.sort((a, b) => a - b);
  const q = p => risks[Math.min(risks.length - 1, Math.floor(risks.length * p))];
  return { count: risks.length, min: risks[0], med: q(0.5), p90: q(0.9), max: risks.at(-1), over30, pctOver30: (over30 / risks.length) * 100 };
}

function fmtRoll(res) {
  const rw = res?.rollingWindows || [];
  return `${fmtPct(rw[0]?.worst, 1)} / ${fmtPct(rw[1]?.worst, 1)} / ${fmtPct(rw[2]?.worst, 1)}`;
}

export function runIndexOrbStudy(barsBySym, opts) {
  const swapSpecs = {};
  if (opts.swapJson && fs.existsSync(opts.swapJson)) {
    const raw = JSON.parse(fs.readFileSync(opts.swapJson, 'utf8'));
    for (const sym of INDEX_SYMBOLS) if (raw[sym]) swapSpecs[sym] = raw[sym];
  }

  const commonStart = Math.max(...INDEX_SYMBOLS.map(s => barsBySym.get(s)[0][0]));
  const commonEnd = Math.min(...INDEX_SYMBOLS.map(s => barsBySym.get(s).at(-1)[0])) + STEP;
  const contStart = commonStart + opts.warmup * DAY;
  const contEnd = commonEnd;
  const contDays = (contEnd - contStart) / DAY;
  const recentStart = contEnd - opts.recent * DAY;

  console.log(`\n## 美股指數（SPXUSD & NASUSD）ORB 研究期實測報告\n`);
  console.log(`- **共同有效期間**（扣 ${opts.warmup} 天 warmup）：\`${fmtTw(contStart)}\` ～ \`${fmtTw(contEnd)}\`（**${contDays.toFixed(1)} 天**；最近段 ${opts.recent} 天）`);
  console.log(`- **規格說明**：\`SPXUSD\`（合約 100、小數位 2、0.01 手每 1 指數點 = \`$1.00\`）、\`NASUSD\`（合約 10、小數位 1、0.01 手每 1 指數點 = \`$0.10\`），週五 3× 隔夜費；實際 tick size/value 待 Pro Demo 以 \`SYMBOL_TRADE_TICK_SIZE\` 與 \`OrderCalcProfit\` 核對。\n`);

  // Step 1: 0.01-lot risk distribution (us_dst, comm=6)
  console.log(`### 一、0.01 手含費停損風險分布（90 分鐘進場視窗 · 佣金 6 USD/手 · 雙邊滑價 2 bps）\n`);
  console.log(`| 商品 | 時段 | 訊號數 | 最小 | 中位數 | P90 | 最大 | >$30 (1%起始) 筆數 / 占比 |`);
  console.log(`|---|---|---:|---:|---:|---:|---:|---:|`);
  for (const sym of INDEX_SYMBOLS) {
    const bars = barsBySym.get(sym);
    const sp = INDEX_SPECS[sym];
    for (const [lbl, min] of [['09:30 開盤', sp.openMin], ['13:30 對照', sp.ctrlMin]]) {
      const sigs = buildIndexOrbSignals(bars, min, 90, 'orb', lbl);
      const st = calc001RiskDist(sym, bars, sigs, contStart, contEnd, 6, opts.slipBpsRoundTurn);
      console.log(`| \`${sym}\` | ${lbl} | ${st.count} | $${st.min?.toFixed(2) ?? '—'} | $${st.med?.toFixed(2) ?? '—'} | $${st.p90?.toFixed(2) ?? '—'} | $${st.max?.toFixed(2) ?? '—'} | ${st.over30} / ${st.pctOver30.toFixed(1)}% |`);
    }
  }

  // Post-hoc common complete-day audit per timezone (us_dst & fixed_utc2)
  const barsByOffset = new Map([
    ['us_dst', barsBySym],
    ['fixed_utc2', loadIndexBars(opts.csvDir, 'fixed_utc2')],
  ]);
  const validByOffset = new Map();
  console.log(`\n### 二、各時區事後共同完整交易日篩選檢核（僅用於主對照，完整列出剔除日）\n`);
  for (const offsetMode of ['us_dst', 'fixed_utc2']) {
    const bMap = barsByOffset.get(offsetMode);
    const vSym = new Map();
    console.log(`#### 時區情境：\`${offsetMode}\``);
    for (const sym of INDEX_SYMBOLS) {
      const aud = auditCommonCompleteDays(bMap.get(sym));
      vSym.set(sym, aud.validDays);
      console.log(`- \`${sym}\`：總交易日 ${aud.totalDays} 天｜完整日 **${aud.validDays.size} 天**｜剔除 **${aud.excluded.length} 天**：${aud.excluded.map(e => `${e.dateKey}[${e.reason}]`).join('、') || '無'}`);
    }
    validByOffset.set(offsetMode, vSym);
  }

  let reconcileTotal = 0, reconcileFail = 0;
  const runMatrix = (offsetMode, commPerLot) => {
    const barsCache = barsByOffset.get(offsetMode);
    const validBySym = validByOffset.get(offsetMode);
    const runSim = (combos, days, riskPct, maxPos, useFlatten, wStart, wEnd) => {
      const res = simulatePortfolio(combos, {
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
        maxOpenPos: maxPos,
        maxPerSym: 1,
        dailyLossPct: opts.dailyLossPct,
        maxHoldMin: 75,
        feePer01: commPerLot / 10,
        slipBps: opts.slipBpsRoundTurn,
        skipNews: false,
        wfEnable: false,
        wfLookback: 14,
        wfTopK: 3,
        swapRatesBySymbol: swapSpecs,
        brokerRolloverMode: offsetMode === 'us_dst' ? 'us_dst' : 'fixed',
        brokerRolloverUtcHour: 22,
        flattenBeforeRolloverMin: useFlatten ? 15 : 0,
      }, { rawBarsBySymbol: barsCache, allCombos: combos, windowStart: wStart, end: wEnd });
      reconcileTotal++;
      if (!res.signalReconciled) reconcileFail++;
      return res;
    };

    console.log(`\n---\n### 情境：${offsetMode} × 來回佣金 ${commPerLot} USD/手\n`);
    console.log(`| 類別 | 配置 | 連續報酬 / DD | 年化 / Calmar | 最差 7/30/90d | 筆數 (0.01手跳 / <50點跳) | 成本前/後均R | 毛 / 佣 / 滑 / 息 / 淨損益 | 跨夜筆數 |`);
    console.log(`|---|---|---:|---:|---:|---:|---:|---|---:|`);

    const anomalyRows = [];
    for (const [modeLbl, entryWin, holdMin, usePostHoc, useFlat] of [
      ['公平對照(90m/75m)', 90, 75, true, false],
      ['因果模擬(3h/6h)', 180, 360, false, true],
    ]) {
      for (const [grpLbl, isOpen] of [['09:30 開盤', true], ['13:30 對照', false]]) {
        const stopStats = { stopLevelSkips: 0 };
        const combos = INDEX_SYMBOLS.map(sym => {
          const sp = INDEX_SPECS[sym];
          const min = isOpen ? sp.openMin : sp.ctrlMin;
          const allowed = usePostHoc ? validBySym.get(sym) : null;
          return {
            key: `${sym}:${modeLbl}:${grpLbl}`,
            symbol: sym,
            pair: sp.pair,
            strategies: ['index_orb'],
            stratName: `${grpLbl} ${modeLbl}`,
            rr: 2.0,
            digits: sp.digits,
            maxHoldMin: holdMin,
            customSignals: buildIndexOrbSignals(barsCache.get(sym), min, entryWin, 'index_orb', grpLbl, allowed, sp.minStopDist, stopStats),
          };
        });
        const res = runSim(combos, contDays, 0.5, 2, useFlat, contStart, contEnd);
        const cs = summarizeCosts(res.trades);
        const minLotSkips = (res.skips || []).filter(s => s.category === '最小手數風險超標').length;
        const ann = (1 + res.returnPct / 100) > 0 ? (Math.pow(1 + res.returnPct / 100, 365 / contDays) - 1) * 100 : -100;
        const cal = res.maxDdPct > 0 ? ann / res.maxDdPct : 0;
        console.log(
          `| ${modeLbl} | ${grpLbl} (0.5%×2) | ${fmtPct(res.returnPct)} / ${fmtDd(res.maxDdPct)} | ${fmtPct(ann, 1)} / ${cal.toFixed(2)} | ${fmtRoll(res)} | ${cs.n} (${minLotSkips} / ${stopStats.stopLevelSkips}) | ${fmtR(cs.preAvgR)}/${fmtR(cs.postAvgR)} | ${fmtUsd(cs.gross)} / -${cs.comm.toFixed(2)}u / -${cs.slip.toFixed(2)}u / ${fmtUsd(cs.swap)} / ${fmtUsd(cs.net)} | ${cs.overnights} |`
        );
        for (const tr of res.trades) {
          const schedExit = tr.entryTime + holdMin * 60;
          if ((tr.overnights || 0) > 0 || tr.exitTime > schedExit) {
            anomalyRows.push({
              tag: `${modeLbl}·${grpLbl}`,
              sym: tr.symbol,
              entryTw: fmtTw(tr.entryTime),
              schedTw: fmtTw(schedExit),
              actualTw: fmtTw(tr.exitTime),
              reason: tr.reason,
              overnights: tr.overnights || 0,
              swapUsd: tr.swapUsd || 0,
            });
          }
        }
      }
    }

    if (anomalyRows.length) {
      console.log(`\n#### 逐筆異常出場／跨夜明細（${offsetMode} × ${commPerLot}u，共 ${anomalyRows.length} 筆）\n`);
      console.log(`| 類別 | 商品 | 實際進場 | 預定最晚出場 | 實際出場 | 出場原因 | 跨夜數 | 隔夜費 |`);
      console.log(`|---|---|---|---|---|---|---:|---:|`);
      for (const a of anomalyRows) {
        console.log(`| ${a.tag} | \`${a.sym}\` | ${a.entryTw} | ${a.schedTw} | ${a.actualTw} | ${a.reason} | ${a.overnights} | ${fmtUsd(a.swapUsd)} |`);
      }
    }
  };

  runMatrix('us_dst', 6);
  runMatrix('us_dst', 12);
  runMatrix('fixed_utc2', 6);
  runMatrix('fixed_utc2', 12);
  console.log(`\n- **全四情境訊號對帳**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次。\n`);
  return { reconcileTotal, reconcileFail };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'analyze-index-orb.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/analyze-index-orb.mjs --csv-dir <指數CSV目錄> [--swap-json broker-swap-pro.json] [--capital 3000] [--warmup 30] [--recent 180]');
    process.exit(0);
  }
  runIndexOrbStudy(loadIndexBars(opts.csvDir, 'us_dst'), opts);
}
