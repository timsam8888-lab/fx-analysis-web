import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DAY, STEP, TZ_OFFSET_SEC,
  normalizeRows,
  parseMt5Csv,
  getSwapRolloverEvents,
  simulatePortfolio,
} from '../replay-audit-engine.mjs';
import { buildHtfSignalMaps } from './analyze-htf-portfolio.mjs';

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

export const DEFAULT_SWAP_SPECS = JSON.parse(fs.readFileSync(DEFAULT_PRO_SWAP_PATH, 'utf8'));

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
    flattenBeforeMin: 15, // 15m before 22:00 UTC -> 21:45 UTC (23:45 UTC+2), before BTC 23:55 & commodity 23:59 close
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
  for (const sym of SYMBOLS) {
    const s = specs[sym];
    if (!s) continue;
    out[sym] = {
      ...s,
      longUsdPerLotDay: s.longUsdPerLotDay != null ? s.longUsdPerLotDay * mult : undefined,
      shortUsdPerLotDay: s.shortUsdPerLotDay != null ? s.shortUsdPerLotDay * mult : undefined,
      longAnnualPct: s.longAnnualPct != null ? s.longAnnualPct * mult : undefined,
      shortAnnualPct: s.shortAnnualPct != null ? s.shortAnnualPct * mult : undefined,
    };
  }
  return out;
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

export function runH4EmaPullbackAudit(barsBySym, opts) {
  const signalCache = new Map();
  const soloTradeCache = new Map();

  let swapSpecs = DEFAULT_SWAP_SPECS;
  let swapSource = '實盤 MT5 Pro 帳戶商品規格（broker-swap-pro.json）';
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
  const runOne = (combos, days, riskPct, swapRatesBySymbol, flattenBeforeRolloverMin = 0) => {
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
      flattenBeforeRolloverMin,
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

  const run3 = (combos6, combos5, riskPct, swapRates, flattenBeforeMin = 0) => ({
    E: runOne(combos6, earlyDays, riskPct, swapRates, flattenBeforeMin)(earlierStart, earlierEnd),
    R: runOne(combos6, opts.recent, riskPct, swapRates, flattenBeforeMin)(recentStart, recentEnd),
    P5: hasEarly5 ? runOne(combos5, early5Days, riskPct, swapRates, flattenBeforeMin)(early5Start, early5End) : null,
  });

  const b1 = run3([anchorM5], [anchorM5], 1.0, null);
  const b05 = run3([anchorM5], [anchorM5], 0.5, null);
  const h4NoSwap = run3(h4Combos6, h4Combos5, 1.0, null);
  const h4Swap1x = run3(h4Combos6, h4Combos5, 1.0, swapSpecs);
  const h4Swap2x = run3(h4Combos6, h4Combos5, 1.0, scaleSwapSpecs(swapSpecs, 2.0));
  const h4Flatten1x = run3(h4Combos6, h4Combos5, 1.0, swapSpecs, opts.flattenBeforeMin);

  const flattenUtcMin = ((rolloverUtcHour * 60 - opts.flattenBeforeMin) % 1440 + 1440) % 1440;
  const flattenUtcStr = `${String(Math.floor(flattenUtcMin / 60)).padStart(2, '0')}:${String(flattenUtcMin % 60).padStart(2, '0')} UTC`;
  const flattenBrokerMin = (flattenUtcMin + opts.offset * 60) % 1440;
  const flattenBrokerStr = `${String(Math.floor(flattenBrokerMin / 60)).padStart(2, '0')}:${String(flattenBrokerMin % 60).padStart(2, '0')} UTC+${opts.offset}`;

  // Print Report
  console.log(`\n## 純 H4 \`emaPullback\` 1% 單槽 — Pro 實盤隔夜費與日切前平倉對照審計報告\n`);
  console.log(`- **候選規格**：6 商品（早期段 5 商品不含 BTC）純 H4 \`emaPullback\`（EMA20/50 同向＋EMA50 5 根斜率＋回踩收盤站回，停損 1.5×ATR14，固定 1:2.0，原出場最長持倉 120h），起始 \`${opts.capital}u\` Pro 標準倉、\`0.01\` 手、\`1.0%\` 單槽（\`maxOpenPos=1\`）、含成本總風險上限 \`≤ ${opts.maxRiskPct.toFixed(2)}%\`。`);
  console.log(`- **帳戶風控參數（獨立顯示）**：單日虧損熔斷線 \`-${opts.dailyLossPct.toFixed(1)}%\`（帳戶風控機制，非凍結滾動報酬門檻）。`);
  console.log(`- **佣金與滑價口徑**：5 種大宗商品依規格表採 \`6 USD/手\`（\`0.60u/0.1手\`）＋滑價 \`${opts.slipBps}bps\`；**BTCUSD 規格表未列佣金，目前沿用共用假設 \`6 USD/手\`，仍待實盤成交紀錄確認**。`);
  console.log(`- **隔夜費口徑**：${swapSource}；券商日切 \`UTC+${opts.offset}\` 午夜（\`${String(rolloverUtcHour).padStart(2, '0')}:00 UTC\`），非 BTC 商品週三三倍計費、BTC 週五三倍計費、週末不重複計費；BTC \`pct_current\` 依**各次日切當時可取得之最新 M5 收盤價**逐次獨立累計。`);
  console.log(`- **日切前平倉對照口徑**：在日切前 \`${opts.flattenBeforeMin}\` 分鐘起（\`${flattenUtcStr}\` = 券商 \`${flattenBrokerStr}\`，位於 BTC \`23:55\` 與大宗商品 \`23:59\` 收盤前）對持倉於 K 棒開盤平倉（\`日切前平倉\`），同視窗內不再新開倉（\`日切前禁開倉\`）。`);
  console.log(`- **三段期間**：較早段 \`${fmtTw(earlierStart)}\` ～ \`${fmtTw(earlierEnd)}\`（${earlyDays.toFixed(1)} 天）｜ 最近段 \`${fmtTw(recentStart)}\` ～ \`${fmtTw(recentEnd)}\`（${opts.recent} 天）${hasEarly5 ? `｜ 5 商品早期段 \`${fmtTw(early5Start)}\` ～ \`${fmtTw(early5End)}\`（${early5Days.toFixed(1)} 天）` : ''}\n`);

  console.log(`### 一、隔夜費參數表（Pro 實盤商品規格）\n`);
  console.log(`| 商品 | 計費模式 | 多單隔夜利息 | 空單隔夜利息 | 三倍計費日 | 說明 |`);
  console.log(`|---|---|---:|---:|---|---|`);
  for (const sym of SYMBOLS) {
    const s = swapSpecs[sym];
    const modeLbl = s.mode === 'pct_current' ? '按百分比(當前價/360)' : '點模式(u/手/日)';
    const longLbl = s.mode === 'pct_current' ? `${s.longAnnualPct >= 0 ? '+' : ''}${s.longAnnualPct.toFixed(2)}%/年` : `${s.longUsdPerLotDay >= 0 ? '+' : ''}${s.longUsdPerLotDay.toFixed(3)}u`;
    const shortLbl = s.mode === 'pct_current' ? `${s.shortAnnualPct >= 0 ? '+' : ''}${s.shortAnnualPct.toFixed(2)}%/年` : `${s.shortUsdPerLotDay >= 0 ? '+' : ''}${s.shortUsdPerLotDay.toFixed(3)}u`;
    const tripleLbl = s.tripleSwapUtcDay === 3 ? '週三 (3×)' : (s.tripleSwapUtcDay === 5 ? '週五 (3×)' : '否 (每日 1×)');
    console.log(`| ${PAIR_BY_SYM[sym]} (\`${sym}\`) | ${modeLbl} | ${longLbl} | ${shortLbl} | ${tripleLbl} | ${s.note || '自訂'} |`);
  }

  console.log(`\n### 二、三段總覽對照（並列布蘭特 M5 1%／0.5% 留空、Pro 實盤隔夜費與日切前平倉）\n`);
  console.log(`| 配置 | 較早 報酬/收盤DD(壓力) | 較早 最差7/30/90天 | 最近 報酬/收盤DD(壓力) | 最近 最差7/30/90天 | 5商品早期 報酬/收盤DD(壓力) | 5早 最差7/30/90天 | 累計隔夜費 [早；近；5早] | 成交/跨夜筆/計費日 [早；近；5早] |`);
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
    const ovStr = `${bundle.E.trades.length}/${bundle.E.totalOvernightTrades}/${bundle.E.totalSwapDays}d ； ${bundle.R.trades.length}/${bundle.R.totalOvernightTrades}/${bundle.R.totalSwapDays}d ； ${bundle.P5 ? `${bundle.P5.trades.length}/${bundle.P5.totalOvernightTrades}/${bundle.P5.totalSwapDays}d` : '—'}`;
    console.log(`| ${label} | ${fmtCellRet(bundle.E)} | ${fmtCellW(bundle.E)} | ${fmtCellRet(bundle.R)} | ${fmtCellW(bundle.R)} | ${fmtCellRet(bundle.P5)} | ${fmtCellW(bundle.P5)} | ${swapStr} | ${ovStr} |`);
  };

  fmtRow('📌 基準1：布蘭特 M5 1.0%', b1);
  fmtRow('📌 基準2：布蘭特 M5 0.5% 留空', b05);
  fmtRow('純 H4 `emaPullback` 1%（原出場 · 無隔夜費）', h4NoSwap);
  fmtRow('純 H4 `emaPullback` 1%（原出場 · Pro 1× 實盤隔夜費）', h4Swap1x);
  fmtRow('純 H4 `emaPullback` 1%（原出場 · 2× 壓力費）', h4Swap2x);
  fmtRow(`純 H4 \`emaPullback\` 1%（日切前 ${opts.flattenBeforeMin}m 平倉 · Pro 1×）`, h4Flatten1x);

  // Per-product breakdown for each period (reconciled strictly on the 1x trade batch: preNet + swUsd === postNet)
  const printBreakdown = (title, res1x, syms) => {
    if (!res1x) return;
    console.log(`\n### ${title}（Pro 1× 隔夜費同批成交對帳 · 已平倉 ${res1x.trades.length} 筆、期末持有 ${res1x.openCount} 筆、扣費後已實現 ${fmtUsd(res1x.realizedNetUsd)}）\n`);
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

  printBreakdown('三、逐商品拆解（原出場）— 較早 6 商品段', h4Swap1x.E, SYMBOLS);
  printBreakdown('四、逐商品拆解（原出場）— 最近 180 天段', h4Swap1x.R, SYMBOLS);
  if (hasEarly5) {
    printBreakdown('五、逐商品拆解（原出場）— 5 商品早期段（不含 BTC）', h4Swap1x.P5, NON_BTC_SYMBOLS);
  }

  // Section 6: Intraday Pre-Rollover Flatten vs Original Exit Direct Comparison
  const periodList = [
    { name: '較早 6 商品段', orig: h4Swap1x.E, flat: h4Flatten1x.E, b05: b05.E },
    { name: '最近 180 天段', orig: h4Swap1x.R, flat: h4Flatten1x.R, b05: b05.R },
    ...(hasEarly5 ? [{ name: '5 商品早期段', orig: h4Swap1x.P5, flat: h4Flatten1x.P5, b05: b05.P5 }] : []),
  ];

  console.log(`\n### 六、日切前平倉（${flattenUtcStr} / ${flattenBrokerStr}）vs 原出場對照（同一批 H4 訊號 · 3000u Pro 1% 單槽）\n`);
  console.log(`| 期間 | 模式 | 實際成交筆 | 日切前平倉 / 禁開倉 | 仍跨夜筆 / 計費日 | 累計隔夜費 | 扣費後淨報酬 | 收盤最大回撤 | 最差 7 / 30 / 90 天 |`);
  console.log(`|---|---|---:|---:|---:|---:|---:|---:|---:|`);
  for (const p of periodList) {
    for (const [mLbl, r] of [['原出場 (120h)', p.orig], [`日切前平倉 (-${opts.flattenBeforeMin}m)`, p.flat]]) {
      const flatClosed = r.trades.filter(t => t.reason === '日切前平倉').length;
      const flatBlocked = summarizeSkips(r.skips).preRollover;
      const swTotal = r.totalSwapUsd + r.openSwapUsd;
      console.log(`| ${p.name} | ${mLbl} | ${r.trades.length} | ${flatClosed} / ${flatBlocked} | ${r.totalOvernightTrades} / ${r.totalSwapDays}d | ${fmtUsd(swTotal)} | ${fmtPct(r.returnPct)} | ${fmtDd(r.maxDdPct)} | ${fmtCellW(r)} |`);
    }
  }

  // Section 6b: Residual Overnight Trade Audit in Pre-Rollover Flatten Mode
  const fmtUtcShort = ts => new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 16) + 'Z';
  const fmtBrokerShort = ts => new Date((ts + opts.offset * 3600) * 1000).toISOString().replace('T', ' ').slice(11, 16) + ` UTC+${opts.offset}`;
  const findLastBarBefore = (bars, beforeTs, afterTs) => {
    let lo = 0, hi = bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (bars[mid][0] < beforeTs) lo = mid + 1;
      else hi = mid;
    }
    const idx = lo - 1;
    if (idx >= 0 && bars[idx][0] >= afterTs) return bars[idx][0];
    return null;
  };

  const residualRows = [];
  let causeEarlyClose = 0, causeLogic = 0, causeOther = 0;
  for (const p of periodList) {
    for (const tr of p.flat.trades) {
      if (!(tr.overnights > 0)) continue;
      const spec = swapSpecs[tr.symbol];
      const evs = getSwapRolloverEvents(tr.entryTime, tr.exitTime, {
        rolloverUtcHour,
        is24x7: spec?.is24x7 ?? false,
        tripleSwapUtcDay: spec?.tripleSwapUtcDay,
      });
      const firstRoll = evs[0]?.rolloverTs;
      const winStart = firstRoll != null ? firstRoll - opts.flattenBeforeMin * 60 : null;
      const bars = barsBySym.get(tr.symbol) || [];
      const lastBarBeforeRoll = firstRoll != null ? findLastBarBefore(bars, firstRoll, firstRoll - DAY) : null;
      let cause = '其他';
      if (lastBarBeforeRoll == null || (winStart != null && lastBarBeforeRoll < winStart)) {
        cause = '平倉視窗無 M5 棒';
        causeEarlyClose++;
      } else if (lastBarBeforeRoll >= winStart) {
        cause = '視窗內有K棒但未平倉(待查邏輯)';
        causeLogic++;
      } else {
        causeOther++;
      }
      residualRows.push({
        period: p.name,
        sym: tr.symbol,
        side: tr.side > 0 ? '多' : '空',
        entry: fmtUtcShort(tr.entryTime),
        firstRoll: firstRoll != null ? fmtUtcShort(firstRoll) : '—',
        lastBar: lastBarBeforeRoll != null ? `${fmtUtcShort(lastBarBeforeRoll)} (${fmtBrokerShort(lastBarBeforeRoll)})` : '無',
        exit: fmtUtcShort(tr.exitTime),
        reason: tr.reason,
        swapDays: tr.swapDays,
        swapUsd: tr.swapUsd,
        cause,
      });
    }
  }

  console.log(`\n### 六-B、日切前平倉仍跨夜筆逐筆明細（三段合計 ${residualRows.length} 筆：平倉視窗無 M5 棒 ${causeEarlyClose} 筆、邏輯異常 ${causeLogic} 筆、其他 ${causeOther} 筆；是否為節假日提早收市需另對照券商交易日曆）\n`);
  if (residualRows.length === 0) {
    console.log(`- 三段皆無殘留跨夜筆數。\n`);
  } else {
    console.log(`| 期間 | 商品 | 方向 | 進場 (UTC) | 首個跨過日切 (UTC) | 日切前最後可成交 M5 | 實際出場 (UTC) | 出場原因 | 計費日 / 隔夜費 | 歸因 |`);
    console.log(`|---|---|---|---|---|---|---|---|---:|---|`);
    for (const r of residualRows) {
      console.log(`| ${r.period} | \`${r.sym}\` | ${r.side} | ${r.entry} | ${r.firstRoll} | ${r.lastBar} | ${r.exit} | ${r.reason} | ${r.swapDays}d / ${fmtUsd(r.swapUsd)} | ${r.cause} |`);
    }
  }

  // Section 6c: Recent 180d Entry-Cohort Attribution (Common vs Orig-only vs Flatten-only)
  const entryKey = t => `${t.symbol}|${t.entryTime}|${t.side}`;
  const origRMap = new Map(h4Swap1x.R.trades.map(t => [entryKey(t), t]));
  const flatRMap = new Map(h4Flatten1x.R.trades.map(t => [entryKey(t), t]));

  const aggTrades = list => {
    const pre = list.reduce((s, t) => s + (t.netUsd - (t.swapUsd || 0)), 0);
    const sw = list.reduce((s, t) => s + (t.swapUsd || 0), 0);
    const net = list.reduce((s, t) => s + t.netUsd, 0);
    return { n: list.length, pre, sw, net };
  };

  const commonOrig = [], commonFlat = [], origOnly = [], flatOnly = [];
  for (const [k, tOrig] of origRMap) {
    if (flatRMap.has(k)) {
      commonOrig.push(tOrig);
      commonFlat.push(flatRMap.get(k));
    } else {
      origOnly.push(tOrig);
    }
  }
  for (const [k, tFlat] of flatRMap) {
    if (!origRMap.has(k)) flatOnly.push(tFlat);
  }

  const cO = aggTrades(commonOrig);
  const cF = aggTrades(commonFlat);
  const oOnly = aggTrades(origOnly);
  const fOnly = aggTrades(flatOnly);
  const totO = aggTrades(h4Swap1x.R.trades);
  const totF = aggTrades(h4Flatten1x.R.trades);

  console.log(`\n### 六-C、最近 180 天損益拆解：相同進場訊號 vs 僅原出場 vs 提早釋放單槽新增\n`);
  console.log(`| 進場分群 | 筆數 | 原出場 扣費前 / 隔夜費 / 淨損益 | 日切前平倉 扣費前 / 隔夜費 / 淨損益 | 淨損益差額 (平倉 − 原出場) |`);
  console.log(`|---|---:|---:|---:|---:|`);
  console.log(`| 1. 相同進場訊號的淨損益對照（含各自淨值手數與出場差異） | ${cO.n} | ${fmtUsd(cO.pre)} / ${fmtUsd(cO.sw)} / ${fmtUsd(cO.net)} | ${fmtUsd(cF.pre)} / ${fmtUsd(cF.sw)} / ${fmtUsd(cF.net)} | ${fmtUsd(cF.net - cO.net)} |`);
  console.log(`| 2. 僅原出場成交（日切禁開或單槽佔用差異） | ${oOnly.n} | ${fmtUsd(oOnly.pre)} / ${fmtUsd(oOnly.sw)} / ${fmtUsd(oOnly.net)} | — | ${fmtUsd(-oOnly.net)} |`);
  console.log(`| 3. 僅日切前平倉新增（提早空出單槽所多做） | ${fOnly.n} | — | ${fmtUsd(fOnly.pre)} / ${fmtUsd(fOnly.sw)} / ${fmtUsd(fOnly.net)} | ${fmtUsd(fOnly.net)} |`);
  console.log(`| **最近 180 天已平倉合計（對帳驗證）** | **${totO.n} → ${totF.n}** | **${fmtUsd(totO.pre)} / ${fmtUsd(totO.sw)} / ${fmtUsd(totO.net)}** | **${fmtUsd(totF.pre)} / ${fmtUsd(totF.sw)} / ${fmtUsd(totF.net)}** | **${fmtUsd(totF.net - totO.net)}** |`);
  if (Math.abs((cO.net + oOnly.net) - totO.net) > 1e-6 || Math.abs((cF.net + fOnly.net) - totF.net) > 1e-6) {
    throw new Error('最近 180 天進場分群拆解對帳異常');
  }

  // Section 7: Freeze readiness verdict (strict 7 / 30 / 90d >= 0.0% gates)
  const getWorst = (res, idx) => res?.rollingWindows?.[idx]?.worst ?? null;
  const evalGates = (key) => {
    const checkWin = (idx, minPct) => {
      const failed = [];
      for (const p of periodList) {
        const w = getWorst(p[key], idx);
        if (w == null || w < minPct - 1e-9) failed.push(`${p.name} ${fmtPct(w, 1)}`);
      }
      return { pass: failed.length === 0, failed };
    };
    const all3Pos = periodList.every(p => p[key].returnPct > 0);
    const all3DdBelow05 = periodList.every(p => p[key].maxDdPct < p.b05.maxDdPct);
    const g7 = checkWin(0, 0.0);
    const g30 = checkWin(1, 0.0);
    const g90 = checkWin(2, 0.0);
    const ready = all3Pos && all3DdBelow05 && g7.pass && g30.pass && g90.pass;
    return { all3Pos, all3DdBelow05, g7, g30, g90, ready };
  };

  const origGates = evalGates('orig');
  const flatGates = evalGates('flat');
  const fmtRolling = (key, idx) => periodList.map(p => `${p.name} ${fmtPct(getWorst(p[key], idx), 1)}`).join('、');

  console.log(`\n### 七、凍結前門檻判定（7／30／90 天滾動報酬門檻一律 ≥ 0.0%）\n`);
  console.log(`- **帳戶風控（獨立顯示）**：單日虧損熔斷線 \`-${opts.dailyLossPct.toFixed(1)}%\`（僅為單日停手保護，非凍結績效門檻）`);
  console.log(`- **[原出場 · Pro 1×]** 三段皆正報酬：${origGates.all3Pos ? '✅ 通過' : '❌ 未通過'}（${periodList.map(p => `${p.name} ${fmtPct(p.orig.returnPct)}`).join('、')}）`);
  console.log(`- **[原出場 · Pro 1×]** 三段回撤低於布蘭特 0.5%：${origGates.all3DdBelow05 ? '✅ 通過' : '❌ 未通過'}`);
  console.log(`- **[原出場 · Pro 1×]** 最差 7 天（≥ 0.0%）：${origGates.g7.pass ? '✅ 通過' : `❌ 未通過（${origGates.g7.failed.join('、')}）`}｜ 全段：${fmtRolling('orig', 0)}`);
  console.log(`- **[原出場 · Pro 1×]** 最差 30 天（≥ 0.0%）：${origGates.g30.pass ? '✅ 通過' : `❌ 未通過（${origGates.g30.failed.join('、')}）`}｜ 全段：${fmtRolling('orig', 1)}`);
  console.log(`- **[原出場 · Pro 1×]** 最差 90 天（≥ 0.0%）：${origGates.g90.pass ? '✅ 通過' : `❌ 未通過（${origGates.g90.failed.join('、')}）`}｜ 全段：${fmtRolling('orig', 2)}`);
  console.log(`- **[日切前平倉 · Pro 1×]** 三段皆正報酬：${flatGates.all3Pos ? '✅ 通過' : '❌ 未通過'}（${periodList.map(p => `${p.name} ${fmtPct(p.flat.returnPct)}`).join('、')}）｜ 最差 7/30/90 天達標：${flatGates.g7.pass && flatGates.g30.pass && flatGates.g90.pass ? '✅ 通過' : '❌ 未通過'}`);
  console.log(`- **綜合判定**：原出場 ${origGates.ready ? '✅ 符合凍結門檻' : '⏸️ 暫緩凍結（留在研究清單）'} ｜ 日切前平倉 ${flatGates.ready ? '✅ 符合凍結門檻' : '⏸️ 暫緩凍結（留在研究清單）'}`);
  console.log(`- **全批次訊號對帳檢查**：共 ${reconcileTotal} 次模擬，通過 ${reconcileTotal - reconcileFail} 次，異常 ${reconcileFail} 次（raw = closed + open + skipped）\n`);

  return {
    origGates,
    flatGates,
    reconcileTotal,
    reconcileFail,
  };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'audit-h4-emapullback.mjs') {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/audit-h4-emapullback.mjs --csv-dir <MT5_CSV目錄> [--swap-json <券商隔夜費JSON>] [--flatten-before-min 15] [--offset 2] [--capital 3000] [--warmup 30] [--recent 180]');
    process.exit(0);
  }
  const barsBySym = loadAllCsvBars(opts.csvDir, opts.offset);
  runH4EmaPullbackAudit(barsBySym, opts);
}
