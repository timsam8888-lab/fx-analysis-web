import fs from 'node:fs';
import path from 'node:path';
import { DAY, STEP, parseMt5Csv, diagnoseSingleStrategies } from '../replay-audit-engine.mjs';

const COMBOS = [
  { symbol: 'XAUUSD', pair: 'XAU/USD', strategies: ['range', 'macd', 'asia'], rr: 3, digits: 2 },
  { symbol: 'XAGUSD', pair: 'XAG/USD', strategies: ['pull', 'range', 'goldRsi', 'goldCross'], rr: 3, digits: 3 },
  { symbol: 'BRUSD',  pair: 'XBR/USD', strategies: ['sma', 'walkMl'], rr: 2, digits: 3 },
  { symbol: 'XTIUSD', pair: 'XTI/USD', strategies: ['crows', 'zrev'], rr: 3, digits: 3 },
  { symbol: 'XNGUSD', pair: 'XNG/USD', strategies: ['oilRsi', 'crows', 'vwap', 'zrev'], rr: 3, digits: 4 },
  { symbol: 'BTCUSD', pair: 'BTC/USD', strategies: ['btcBand', 'cofi', 'walkMl'], rr: 1, digits: 2 },
];

const FILE_ALIASES = {
  XAUUSD: [/xau/i, /gold/i],
  XAGUSD: [/xag/i, /silver/i],
  BRUSD:  [/xbr/i, /brent/i, /brusd/i],
  XTIUSD: [/xti/i, /wti/i],
  XNGUSD: [/xng/i, /natgas/i, /gas/i],
  BTCUSD: [/btc/i],
};

function parseArgs(argv) {
  const out = { csvDir: '', offset: 2, days: 95, feePer01: 0.60, slipBps: 1.0, maxHoldMin: 240, rrList: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i] || '';
    else if (a === '--offset') out.offset = Number(argv[++i]);
    else if (a === '--days') out.days = Number(argv[++i]);
    else if (a === '--fee') out.feePer01 = Number(argv[++i]);
    else if (a === '--slip') out.slipBps = Number(argv[++i]);
    else if (a === '--max-hold') out.maxHoldMin = Number(argv[++i]);
    else if (a === '--rr') out.rrList = (argv[++i] || '').split(',').map(Number).filter(n => n > 0);
  }
  return out;
}

function loadCsvBars(csvDir, offset) {
  const files = fs.readdirSync(csvDir).filter(f => /\.(csv|txt)$/i.test(f));
  const barsBySym = new Map();
  for (const c of COMBOS) {
    const patterns = FILE_ALIASES[c.symbol];
    const match = files.find(f => patterns.some(re => re.test(f)));
    if (!match) throw new Error(`找不到 ${c.symbol} 對應的 CSV 檔案於 ${csvDir}`);
    const text = fs.readFileSync(path.join(csvDir, match), 'utf8');
    barsBySym.set(c.symbol, parseMt5Csv(text, offset));
  }
  return barsBySym;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.csvDir) {
  console.log('用法: node scripts/diagnose-signals.mjs --csv-dir <MT5_CSV目錄> [--offset 2] [--days 95] [--rr 1,2,3]');
  process.exit(0);
}

const barsBySym = loadCsvBars(opts.csvDir, opts.offset);
const ends = COMBOS.map(c => barsBySym.get(c.symbol)?.at(-1)?.[0]).filter(Number.isFinite);
const end = Math.min(...ends) + STEP;
const windowStart = end - opts.days * DAY;

const diag = diagnoseSingleStrategies(COMBOS, barsBySym, {
  days: opts.days,
  feePer01: opts.feePer01,
  slipBps: opts.slipBps,
  maxHoldMin: opts.maxHoldMin,
}, { windowStart, end, rrList: opts.rrList });

const fmtR = v => `${v >= 0 ? '+' : ''}${v.toFixed(3)}R`;
const counts = { both: 0, one: 0, cost: 0, neg: 0, zero: 0 };
for (const r of diag.rows) {
  if (r.diagnosis.includes('前後半段')) counts.both++;
  else if (r.diagnosis.includes('僅單段')) counts.one++;
  else if (r.diagnosis.includes('成本')) counts.cost++;
  else if (r.diagnosis.includes('本身')) counts.neg++;
  else counts.zero++;
}

console.log(`\n### 商品 × 單一進場策略 成本與前後半段診斷（近 ${opts.days} 天 · 費用 ${opts.feePer01}u/0.1手 · 滑價 ${opts.slipBps}bps）\n`);
console.log(`- 總組數：${diag.rows.length} ｜ ✅ 前後半段平均淨 R 皆正：${counts.both} ｜ ⚠️ 僅單段平均淨 R 為正：${counts.one} ｜ 💸 被成本吃掉：${counts.cost} ｜ ❌ 訊號本身虧損：${counts.neg}\n`);
console.log('| 商品 | 策略 | RR | 筆數 | 成本前平均 R | 平均成本 R | 成本後平均 R | 前半段 (筆 / 平均R) | 後半段 (筆 / 平均R) | 診斷 |');
console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|---|');
for (const r of diag.rows) {
  console.log(`| ${r.pair} | ${r.stratName} (\`${r.stratId}\`) | 1:${r.rr} | ${r.n} | ${fmtR(r.grossMeanR)} | -${r.costMeanR.toFixed(3)}R | ${fmtR(r.netMeanR)} | ${r.h1N} / ${fmtR(r.h1MeanR)} | ${r.h2N} / ${fmtR(r.h2MeanR)} | ${r.diagnosis} |`);
}
