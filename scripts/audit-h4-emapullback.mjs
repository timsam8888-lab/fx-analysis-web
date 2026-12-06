import fs from 'node:fs';
import path from 'node:path';
import {
  DAY, STEP, TZ_OFFSET_SEC,
  normalizeRows,
  parseMt5Csv,
  simulatePortfolio,
} from '../replay-audit-engine.mjs';
import { buildHtfSignalMaps } from './analyze-htf-portfolio.mjs';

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
 * Typical retail MT5 CFD overnight swap reference (USD per 1.00 standard lot per swap-day).
 * Negative = financing charge; positive = credit.
 * Non-BTC commodities carry 3x rollover on Wednesday 22:00 UTC (00:00 UTC+2); BTC is 24/7 1x daily.
 * Replace with exact broker Contract Specification via --swap-json <path> before freezing live spec.
 */
export const DEFAULT_SWAP_SPECS = {
  XAUUSD: { longUsdPerLotDay: -45.0, shortUsdPerLotDay: 15.0,  is24x7: false, tripleSwapUtcDay: 3, note: '黃金 ~100oz 典型多付空收' },
  XAGUSD: { longUsdPerLotDay: -30.0, shortUsdPerLotDay: -5.0,  is24x7: false, tripleSwapUtcDay: 3, note: '白銀 ~5000oz 典型雙向扣費' },
  BRUSD:  { longUsdPerLotDay: -18.0, shortUsdPerLotDay: -12.0, is24x7: false, tripleSwapUtcDay: 3, note: '布蘭特 ~1000bbl 典型現貨油扣費' },
  XTIUSD: { longUsdPerLotDay: -18.0, shortUsdPerLotDay: -12.0, is24x7: false, tripleSwapUtcDay: 3, note: 'WTI ~1000bbl 典型現貨油扣費' },
  XNGUSD: { longUsdPerLotDay: -15.0, shortUsdPerLotDay: -10.0, is24x7: false, tripleSwapUtcDay: 3, note: '天然氣 ~10000MMBtu 典型雙向扣費' },
  BTCUSD: { longUsdPerLotDay: -45.0, shortUsdPerLotDay: -45.0, is24x7: true,  tripleSwapUtcDay: null, note: 'BTC ~1BTC CFD 年化~18% 每日計費' },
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
    h4MaxHoldMin: 120 * 60,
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

function scaleSwapSpecs(specs, mult) {
  const out = {};
  for (const [sym, s] of Object.entries(specs)) {
    out[sym] = {
      ...s,
      longUsdPerLotDay: (s.longUsdPerLotDay || 0) * mult,
      shortUsdPerLotDay: (s.shortUsdPerLotDay || 0) * mult,
    };
  }
  return out;
}

function summarizeSkips(skips) {
  let minLot = 0, budget = 0, posCap = 0;
  for (const s of skips) {
    if (s.category === '最小手數風險超標') minLot++;
    else if (s.category === '總風險額度不足') budget++;
    else if (s.category === '同商品持倉中' || s.category === '達最大同時持倉') posCap++;
  }
  return { minLot, budget, posCap };
}

export function runH4EmaPullbackAudit(barsBySym, opts) {
  const signalCache = new Map();
  const soloTradeCache = new Map();

  let swapSpecs = DEFAULT_SWAP_SPECS;
  let swapSource = '內建典型零售 MT5 CFD 參考值（正式凍結前請改用 --swap-json 帶入實盤券商規格）';
  if (opts.swapJson) {
    const raw = JSON.parse(fs.readFileSync(opts.swapJson, 'utf8'));
    swapSpecs = { ...DEFAULT_SWAP_SPECS };
    for (const sym of SYMBOLS) {
      if (raw[sym]) swapSpecs[sym] = { ...swapSpecs[sym], ...raw[sym] };
    }
    swapSource = `自訂券商隔夜費檔案：${opts.swapJson}`;
  }
  const rolloverUtcHour = ((24 - opts.offset) % 24 + 24) % 24; // UTC+2 -> 22:00 UTC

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

  // Build H4 emaPullback combos (identical to analyze-htf-portfolio.mjs)
  const h4Combos6 = SYMBOLS.map(sym => {
    const { maps } = buildHtfSignalMaps(barsBySym.get(sym), 'H4', 14400);
    return {
      key: `${sym}:H4_emaPullback`,
      symbol: sym,
      pair: PAIR_BY_SYM[sym],
      strategies: ['H4_emaPullback'],
      stratName: 'H4 EMA20 順勢回踩',
      rr: 2.0,
      digits: DIGITS_BY_SYM[sym],
      maxHoldMin: opts.h4MaxHoldMin,
      customSignals: maps.emaPullback,
    };
  });
  const h4Combos5 = h4Combos6.filter(c => c.symbol !== 'BTCUSD');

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
  const runOne = (combos, days, riskPct, swapRatesBySymbol) => {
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
      maxOpenPos: 1,
      maxPerSym: 1,
      dailyLossPct: opts.dailyLossPct,
      maxHoldMin: opts.m5MaxHoldMin,
      feePer01: opts.feePer01,
      slipBps: opts.slipBps,
      skipNews: false,
      wfEnable: false,
      wfLookback: 14,
      wfTopK: 3,
      swapRatesBySymbol,
      brokerRolloverUtcHour: rolloverUtcHour,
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

  const run3 = (combos6, combos5, riskPct, swapRates) => ({
    E: runOne(combos6, earlyDays, riskPct, swapRates)(earlierStart, earlierEnd),
    R: runOne(combos6, opts.recent, riskPct, swapRates)(recentStart, recentEnd),
    P5: hasEarly5 ? runOne(combos5, early5Days, riskPct, swapRates)(early5Start, early5End) : null,
  });

  const b1 = run3([anchorM5], [anchorM5], 1.0, null);
  const b05 = run3([anchorM5], [anchorM5], 0.5, null);
  const h4NoSwap = run3(h4Combos6, h4Combos5, 1.0, null);
  const h4Swap1x = run3(h4Combos6, h4Combos5, 1.0, swapSpecs);
  const h4Swap2x = run3(h4Combos6, h4Combos5, 1.0, scaleSwapSpecs(swapSpecs, 2.0));

  // Print Report
  console.log(`\n## 純 H4 \`emaPullback\` 1% 單槽 — 逐商品貢獻與隔夜費重算審計報告\n`);
  console.log(`- **候選規格**：6 商品（早期段 5 商品不含 BTC）純 H4 \`emaPullback\`（EMA20/50 同向＋EMA50 5 根斜率＋回踩收盤站回，停損 1.5×ATR14，固定 1:2.0，最長持倉 120h），起始 \`${opts.capital}u\` 標準倉、\`0.01\` 手、\`1.0%\` 單槽（\`maxOpenPos=1\`）、含成本總風險上限 \`≤ ${opts.maxRiskPct.toFixed(2)}%\`。`);
  console.log(`- **隔夜費口徑**：${swapSource}；券商日切 \`UTC+${opts.offset}\` 午夜（\`${String(rolloverUtcHour).padStart(2, '0')}:00 UTC\`），非 BTC 商品週三三倍計費、週末不重複計費，BTC 每日 1× 計費。`);
  console.log(`- **三段期間**：較早段 \`${fmtTw(earlierStart)}\` ～ \`${fmtTw(earlierEnd)}\`（${earlyDays.toFixed(1)} 天）｜ 最近段 \`${fmtTw(recentStart)}\` ～ \`${fmtTw(recentEnd)}\`（${opts.recent} 天）${hasEarly5 ? `｜ 5 商品早期段 \`${fmtTw(early5Start)}\` ～ \`${fmtTw(early5End)}\`（${early5Days.toFixed(1)} 天）` : ''}\n`);

  console.log(`### 一、隔夜費參數表（USD / 1.00 標準手 / 每日）\n`);
  console.log(`| 商品 | 多單隔夜費 (u/手/日) | 空單隔夜費 (u/手/日) | 週三三倍 | 說明 |`);
  console.log(`|---|---:|---:|---|---|`);
  for (const sym of SYMBOLS) {
    const s = swapSpecs[sym];
    console.log(`| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${s.longUsdPerLotDay.toFixed(2)} | ${s.shortUsdPerLotDay.toFixed(2)} | ${s.tripleSwapUtcDay === 3 ? '是 (3×)' : '否 (24/7 1×)'} | ${s.note || '自訂'} |`);
  }

  console.log(`\n### 二、三段總覽對照（並列布蘭特 M5 1%／0.5% 留空與最差 7／30／90 天）\n`);
  console.log(`| 配置 | 較早 報酬/收盤DD(壓力) | 較早 最差7/30/90天 | 最近 報酬/收盤DD(壓力) | 最近 最差7/30/90天 | 5商品早期 報酬/收盤DD(壓力) | 5早 最差7/30/90天 | 累計隔夜費 [早；近；5早] | 跨夜筆/計費日 [早；近；5早] |`);
  console.log(`|---|---:|---:|---:|---:|---:|---:|---|---|`);

  const fmtCellRet = r => r ? `${fmtPct(r.returnPct)} / ${fmtDd(r.maxDdPct)} (${fmtDd(r.stressMaxDdPct)})` : '—';
  const fmtCellW = r => {
    if (!r) return '—';
    const rw = r.rollingWindows || [];
    return `${fmtPct(rw[0]?.worst, 1)} / ${fmtPct(rw[1]?.worst, 1)} / ${fmtPct(rw[2]?.worst, 1)}`;
  };
  const fmtRow = (label, bundle) => {
    const sE = bundle.E.totalSwapUsd + bundle.E.openSwapUsd;
    const sR = bundle.R.totalSwapUsd + bundle.R.openSwapUsd;
    const s5 = bundle.P5 ? bundle.P5.totalSwapUsd + bundle.P5.openSwapUsd : null;
    const swapStr = `${fmtUsd(sE)} ； ${fmtUsd(sR)} ； ${s5 != null ? fmtUsd(s5) : '—'}`;
    const ovStr = `${bundle.E.totalOvernightTrades}/${bundle.E.totalSwapDays}d ； ${bundle.R.totalOvernightTrades}/${bundle.R.totalSwapDays}d ； ${bundle.P5 ? `${bundle.P5.totalOvernightTrades}/${bundle.P5.totalSwapDays}d` : '—'}`;
    console.log(`| ${label} | ${fmtCellRet(bundle.E)} | ${fmtCellW(bundle.E)} | ${fmtCellRet(bundle.R)} | ${fmtCellW(bundle.R)} | ${fmtCellRet(bundle.P5)} | ${fmtCellW(bundle.P5)} | ${swapStr} | ${ovStr} |`);
  };

  fmtRow('📌 基準1：布蘭特 M5 1.0%', b1);
  fmtRow('📌 基準2：布蘭特 M5 0.5% 留空', b05);
  fmtRow('純 H4 `emaPullback` 1%（無隔夜費）', h4NoSwap);
  fmtRow('純 H4 `emaPullback` 1%（1× 隔夜費）', h4Swap1x);
  fmtRow('純 H4 `emaPullback` 1%（2× 壓力費）', h4Swap2x);

  // Per-product breakdown for each period (reconciled strictly on the 1x trade batch: preNet + swUsd === postNet)
  const printBreakdown = (title, res1x, syms) => {
    if (!res1x) return;
    console.log(`\n### ${title}（1× 隔夜費同批成交對帳 · 已平倉 ${res1x.trades.length} 筆、期末持有 ${res1x.openCount} 筆、扣費後已實現 ${fmtUsd(res1x.realizedNetUsd)}）\n`);
    console.log(`| 商品 | 成交筆 (多/空) | 勝率 | 跨夜筆 / 計費天數 | 均持倉(h) | 扣隔夜費前損益 | 1× 隔夜費 | 扣隔夜費後淨損益 | 跳過(手數/額度/持倉) |`);
    console.log(`|---|---:|---:|---:|---:|---:|---:|---:|---|`);
    let totTrades = 0, totLongs = 0, totShorts = 0, totWins = 0, totOv = 0, totSwDays = 0, totHoldMin = 0;
    let totPre = 0, totSw = 0, totPost = 0;
    let totMinLot = 0, totBudget = 0, totPosCap = 0;
    let rowReconcileFail = 0;

    for (const sym of syms) {
      const trs1 = res1x.trades.filter(t => t.symbol === sym);
      const longs = trs1.filter(t => t.side > 0).length;
      const shorts = trs1.filter(t => t.side < 0).length;
      const wins = trs1.filter(t => t.netUsd > 0).length;
      const wr = trs1.length ? `${((wins / trs1.length) * 100).toFixed(1)}%` : '—';
      const ovTrades = trs1.filter(t => t.overnights > 0).length;
      const swDays = trs1.reduce((s, t) => s + (t.swapDays || 0), 0);
      const holdMinSum = trs1.reduce((s, t) => s + t.holdMin, 0);
      const avgH = trs1.length ? (holdMinSum / trs1.length / 60).toFixed(1) : '—';
      const swUsd = trs1.reduce((s, t) => s + (t.swapUsd || 0), 0);
      const postNet = trs1.reduce((s, t) => s + t.netUsd, 0);
      const preNet = trs1.reduce((s, t) => s + (t.netUsd - (t.swapUsd || 0)), 0);
      if (Math.abs((preNet + swUsd) - postNet) > 1e-6) rowReconcileFail++;
      const sk = summarizeSkips(res1x.skips.filter(s => s.symbol === sym));

      totTrades += trs1.length; totLongs += longs; totShorts += shorts; totWins += wins;
      totOv += ovTrades; totSwDays += swDays; totHoldMin += holdMinSum;
      totPre += preNet; totSw += swUsd; totPost += postNet;
      totMinLot += sk.minLot; totBudget += sk.budget; totPosCap += sk.posCap;

      console.log(`| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${trs1.length} (${longs}/${shorts}) | ${wr} | ${ovTrades} / ${swDays}d | ${avgH} | ${fmtUsd(preNet)} | ${fmtUsd(swUsd)} | ${fmtUsd(postNet)} | ${sk.minLot}/${sk.budget}/${sk.posCap} |`);
    }
    const totWr = totTrades ? `${((totWins / totTrades) * 100).toFixed(1)}%` : '—';
    const totAvgH = totTrades ? (totHoldMin / totTrades / 60).toFixed(1) : '—';
    console.log(`| **帳戶合計** | **${totTrades} (${totLongs}/${totShorts})** | **${totWr}** | **${totOv} / ${totSwDays}d** | **${totAvgH}** | **${fmtUsd(totPre)}** | **${fmtUsd(totSw)}** | **${fmtUsd(totPost)}** | **${totMinLot}/${totBudget}/${totPosCap}** |`);
    if (rowReconcileFail > 0 || Math.abs((totPre + totSw) - totPost) > 1e-6) {
      throw new Error(`逐商品隔夜費口徑對帳異常：${title}`);
    }
  };

  printBreakdown('三、逐商品拆解 — 較早 6 商品段', h4Swap1x.E, SYMBOLS);
  printBreakdown('四、逐商品拆解 — 最近 180 天段', h4Swap1x.R, SYMBOLS);
  if (hasEarly5) {
    printBreakdown('五、逐商品拆解 — 5 商品早期段（不含 BTC）', h4Swap1x.P5, NON_BTC_SYMBOLS);
  }

  // Freeze readiness verdict (including user's rolling 7 / 30 / 90d worst-window gates)
  const periods = [
    { name: '較早段', r1x: h4Swap1x.E, r0x: h4NoSwap.E, b05: b05.E },
    { name: '最近段', r1x: h4Swap1x.R, r0x: h4NoSwap.R, b05: b05.R },
    ...(hasEarly5 ? [{ name: '5商品早期段', r1x: h4Swap1x.P5, r0x: h4NoSwap.P5, b05: b05.P5 }] : []),
  ];

  const getWorst = (res, idx) => res?.rollingWindows?.[idx]?.worst ?? null;
  const checkWindowGate = (idx, minPct) => {
    const failed = [];
    for (const p of periods) {
      const w = getWorst(p.r1x, idx);
      if (w == null || w < minPct - 1e-9) failed.push(`${p.name} ${fmtPct(w, 1)}`);
    }
    return { pass: failed.length === 0, failed };
  };

  const all3Pos1x = periods.every(p => p.r1x.returnPct > 0);
  const all3DdBelow05 = periods.every(p => p.r1x.maxDdPct < p.b05.maxDdPct);
  const all3Pos2x = h4Swap2x.E.returnPct > 0 && h4Swap2x.R.returnPct > 0 && (!h4Swap2x.P5 || h4Swap2x.P5.returnPct > 0);
  const gate7d = checkWindowGate(0, -5.0);
  const gate30d = checkWindowGate(1, 0.0);
  const gate90d = checkWindowGate(2, 0.0);
  const freezeReady = all3Pos1x && all3DdBelow05 && gate7d.pass && gate30d.pass && gate90d.pass;

  const fmtRollingSummary = idx => periods.map(p => `${p.name} ${fmtPct(getWorst(p.r1x, idx), 1)}`).join('、');

  console.log(`\n### 六、凍結前門檻判定（含最差滾動 7／30／90 天檢核）\n`);
  console.log(`- **1× 隔夜費後三段皆為正報酬**：${all3Pos1x ? '✅ 通過' : '❌ 未通過'}（${periods.map(p => `${p.name} ${fmtPct(p.r1x.returnPct)}`).join('、')}）`);
  console.log(`- **1× 隔夜費後三段最大回撤皆低於布蘭特 0.5% 留空**：${all3DdBelow05 ? '✅ 通過' : '❌ 未通過'}（${periods.map(p => `${p.name} ${fmtDd(p.r1x.maxDdPct)} vs ${fmtDd(p.b05.maxDdPct)}`).join('、')}）`);
  console.log(`- **1× 最差滾動 7 天（門檻 ≥ -5.0%）**：${gate7d.pass ? '✅ 通過' : `❌ 未通過（未達：${gate7d.failed.join('、')}）`}｜ 全段：${fmtRollingSummary(0)}`);
  console.log(`- **1× 最差滾動 30 天（門檻 ≥ 0.0%）**：${gate30d.pass ? '✅ 通過' : `❌ 未通過（未達：${gate30d.failed.join('、')}）`}｜ 全段：${fmtRollingSummary(1)}`);
  console.log(`- **1× 最差滾動 90 天（門檻 ≥ 0.0%）**：${gate90d.pass ? '✅ 通過' : `❌ 未通過（未達：${gate90d.failed.join('、')}）`}｜ 全段：${fmtRollingSummary(2)}`);
  console.log(`- **2× 隔夜費壓力測試三段仍為正報酬**：${all3Pos2x ? '✅ 通過' : '❌ 未通過'}（較早 ${fmtPct(h4Swap2x.E.returnPct)}、最近 ${fmtPct(h4Swap2x.R.returnPct)}${h4Swap2x.P5 ? `、5早 ${fmtPct(h4Swap2x.P5.returnPct)}` : ''}）`);
  console.log(`- **綜合判定**：${freezeReady ? '✅ 符合凍結門檻（請以實盤券商 --swap-json 複驗後凍結）' : '⏸️ 暫緩凍結（留在研究清單）'}`);
  console.log(`- **全批次訊號對帳檢查**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次（raw = closed + open + skipped）\n`);

  return {
    all3Pos1x,
    all3DdBelow05,
    all3Pos2x,
    gate7dPass: gate7d.pass,
    gate30dPass: gate30d.pass,
    gate90dPass: gate90d.pass,
    freezeReady,
    reconcileTotal,
    reconcileFail,
  };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'audit-h4-emapullback.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/audit-h4-emapullback.mjs --csv-dir <MT5_CSV目錄> [--swap-json <券商隔夜費JSON>] [--offset 2] [--capital 3000] [--warmup 30] [--recent 180]');
    process.exit(0);
  }
  const barsBySym = loadAllCsvBars(opts.csvDir, opts.offset);
  runH4EmaPullbackAudit(barsBySym, opts);
}
