/**
 * Pure Technical Price-Action CLI (ATR/Cost Gate + Volatility Squeeze Breakout + Spring Sweep)
 *
 * Uses the exact same `price-action-core.mjs` as `replay.html`.
 * Runs:
 *   1. ATR(14) / Total Friction Cost feasibility table across M5 / M15 / H1 (flags <15x)
 *   2. 70% In-Sample / 30% Out-of-Sample + 2x Slippage Stress across M5 / M15 / H1 and $1k / $3k / $5k
 *
 * Usage:
 *   node scripts/analyze-price-action.mjs --csv-dir <MT5_CSV目錄> [--offset 2] [--capital 3000]
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseReplayCsv, replayStrategyBars, CSV_PERIODS } from '../replay-csv-history.mjs';
import {
  PA_SYMBOLS,
  PA_SPECS,
  DEFAULT_PA_RULES,
  evaluateAtrCostGate,
  normalizeToOhlcTuples,
  runPriceActionEvaluation,
} from '../price-action-core.mjs';

const FILE_PATTERNS = {
  XAUUSD: /^XAUUSD/i,
  BRUSD:  /^(?:X?BRUSD|BRENT)/i,
  XTIUSD: /^XTIUSD/i,
  BTCUSD: /^BTCUSD/i,
};

const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtDd  = (v) => (v == null || !Number.isFinite(v) ? '—' : `-${Math.abs(v).toFixed(2)}%`);

function parseArgs(argv) {
  const out = { csvDir: null, offset: 2, capital: 3000, riskPct: 1.0, minRatio: 15 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i];
    else if (a === '--offset') out.offset = argv[++i] === 'us_dst' ? 'us_dst' : Number(argv[++i]);
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--risk') out.riskPct = Number(argv[++i]);
    else if (a === '--min-ratio') out.minRatio = Number(argv[++i]);
  }
  return out;
}

function loadMultiTfBars(csvDir, offset) {
  const files = fs.readdirSync(csvDir).filter(f => /\.(csv|txt)$/i.test(f));
  const m5BySym = new Map();
  const higherBySym = new Map();

  for (const sym of PA_SYMBOLS) {
    const matched = files.filter(f => FILE_PATTERNS[sym].test(f));
    const hMap = new Map(); // Map<periodSeconds, rows[]>
    let m5 = [];
    for (const f of matched) {
      const text = fs.readFileSync(path.join(csvDir, f), 'utf8');
      try {
        const parsed = parseReplayCsv(text, { period: 'auto', offset });
        const sec = CSV_PERIODS[parsed.period];
        if (sec === CSV_PERIODS.M5) m5 = m5.concat(parsed.rows);
        else if (sec) hMap.set(sec, (hMap.get(sec) || []).concat(parsed.rows));
      } catch {
        // skip non-OHLC files
      }
    }
    if (m5.length) m5BySym.set(sym, m5);
    higherBySym.set(sym, hMap);
  }
  return { m5BySym, higherBySym };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/analyze-price-action.mjs --csv-dir <MT5_CSV目錄> [--offset 2|us_dst] [--capital 3000] [--risk 1.0] [--min-ratio 15]');
    process.exit(0);
  }
  const { m5BySym, higherBySym } = loadMultiTfBars(opts.csvDir, opts.offset);
  const tfs = [
    { id: 'M5', sec: CSV_PERIODS.M5 },
    { id: 'M15', sec: CSV_PERIODS.M15 },
    { id: 'H1', sec: CSV_PERIODS.H1 },
  ];

  console.log(`\n## 純技術形態（波動壓縮突破＋破底翻）成本門檻與 70/30 樣本外報告\n`);
  console.log(`### 一、ATR(14) ÷ 單筆總摩擦成本 週期體檢（門檻 ≥ ${opts.minRatio}×）\n`);
  console.log(`| 商品 | 週期 | K棒數 (天數) | 中位 ATR(14) | 單筆總成本(價差) | ATR/成本 比值 | 判定 |`);
  console.log(`|---|---|---:|---:|---:|---:|---|`);

  const barsByTf = new Map();
  for (const tf of tfs) {
    const tfMap = new Map();
    for (const sym of PA_SYMBOLS) {
      const m5 = m5BySym.get(sym) || [];
      const bars = tf.sec === CSV_PERIODS.M5
        ? normalizeToOhlcTuples(m5)
        : normalizeToOhlcTuples(replayStrategyBars(m5, tf.sec, higherBySym.get(sym)));
      if (bars.length >= 30) tfMap.set(sym, bars);
      const g = evaluateAtrCostGate(bars, sym, tf.id, { slipBpsRT: 2.0 });
      const badge = g.status === 'pass' ? '✅ 通過 (≥15×)' : (g.status === 'tight' ? '⚠️ 偏緊 (8–15×)' : (g.status === 'fail' ? '❌ 淘汰 (<8×)' : '— 無資料'));
      console.log(`| ${PA_SPECS[sym].label} | ${tf.id} | ${g.barsCount} (${g.days.toFixed(0)}d) | ${g.medianAtr.toFixed(PA_SPECS[sym].digits)} | ${g.totalCostPx.toFixed(PA_SPECS[sym].digits)} | ${g.ratio.toFixed(1)}× | ${badge} |`);
    }
    barsByTf.set(tf.id, tfMap);
  }

  console.log(`\n### 二、70/30 樣本外切分與雙倍滑點壓測（僅納入訓練段 ATR/成本 ≥ ${opts.minRatio}× 商品 · 起始 ${opts.capital}u · 單筆 ${opts.riskPct}%）\n`);
  console.log(`| 週期 | 區段 | 淨報酬 / 最大回撤 | 年化 / Calmar | 總筆數 (月均) | 勝率 / PF / 均R | 0.01手跳單 |`);
  console.log(`|---|---|---:|---:|---:|---:|---:|`);

  for (const tf of tfs) {
    const ev = runPriceActionEvaluation(
      barsByTf.get(tf.id),
      { capital: opts.capital, riskPct: opts.riskPct, slipBpsRT: 2.0, minAtrCostRatio: opts.minRatio, tfLabel: tf.id },
      DEFAULT_PA_RULES
    );
    if (!ev || ev.empty) {
      console.log(`| ${tf.id} | — | 無商品通過 ≥${opts.minRatio}× 門檻 | — | — | — | — |`);
      continue;
    }
    for (const [lbl, r] of [
      ['全段', ev.full],
      ['前70% 訓練', ev.inSample],
      ['後30% 樣本外', ev.outOfSample],
      ['後30% 雙倍滑點', ev.oosStress2x],
    ]) {
      console.log(`| ${tf.id} | ${lbl} | ${fmtPct(r.returnPct)} / ${fmtDd(r.maxDdPct)} | ${fmtPct(r.annPct, 1)} / ${r.calmar.toFixed(2)} | ${r.tradesCount} (${r.monthlyTrades.toFixed(1)}/月) | ${r.winRate.toFixed(1)}% / ${r.profitFactor.toFixed(2)} / ${r.avgR >= 0 ? '+' : ''}${r.avgR.toFixed(2)}R | ${r.minLotSkips} |`);
    }
  }
  console.log('');
}

main();
