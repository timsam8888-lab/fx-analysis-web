import fs from 'node:fs';
import path from 'node:path';
import { DAY, STEP, parseMt5Csv, simulatePortfolio } from '../replay-audit-engine.mjs';

const BR_OPENING = {
  symbol: 'BRUSD',
  pair: 'XBR/USD',
  strategies: ['opening'],
  rr: 2,
  digits: 3,
};

const XAG_RETEST = {
  symbol: 'XAGUSD',
  pair: 'XAG/USD',
  strategies: ['retest'],
  rr: 3,
  digits: 3,
};

const FILE_ALIASES = {
  XAGUSD: [/xag/i, /silver/i],
  BRUSD:  [/xbr/i, /brent/i, /brusd/i],
};

function parseArgs(argv) {
  const out = {
    csvDir: '', offset: 2, days: 95, earlierDays: 85, capital: 3000, riskPct: 1.0,
    maxOpenPos: 2, accountType: 'standard', feePer01: 0.60, slipBps: 1.0,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i] || '';
    else if (a === '--offset') out.offset = Number(argv[++i]);
    else if (a === '--days') out.days = Number(argv[++i]);
    else if (a === '--earlier-days') out.earlierDays = Number(argv[++i]);
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--risk') out.riskPct = Number(argv[++i]);
    else if (a === '--max-pos') out.maxOpenPos = Number(argv[++i]);
    else if (a === '--account') out.accountType = argv[++i] || 'standard';
  }
  return out;
}

function loadCsvBars(csvDir, offset) {
  const files = fs.readdirSync(csvDir).filter(f => /\.(csv|txt)$/i.test(f));
  const barsBySym = new Map();
  for (const sym of ['BRUSD', 'XAGUSD']) {
    const patterns = FILE_ALIASES[sym];
    const match = files.find(f => patterns.some(re => re.test(f)));
    if (!match) throw new Error(`找不到 ${sym} 對應的 CSV 檔案於 ${csvDir}`);
    const text = fs.readFileSync(path.join(csvDir, match), 'utf8');
    barsBySym.set(sym, parseMt5Csv(text, offset));
  }
  return barsBySym;
}

function summarizeSkipCategories(skips) {
  let minLot = 0;
  let posCap = 0;
  let other = 0;
  for (const s of skips) {
    if (s.category === '最小手數風險超標') minLot++;
    else if (s.category === '同商品持倉中' || s.category === '達最大同時持倉') posCap++;
    else other++;
  }
  return { total: skips.length, minLot, posCap, other };
}

function printPeriodTable(title, configs, barsBySym, baseParams, windowStart, end) {
  const fmtSign = (n, d = 2) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}`;
  const fmtRoll = rw => rw.map(w => (w.worst != null ? `${fmtSign(w.worst, 1)}% (${w.positive}/${w.total})` : '—')).join(' ｜ ');

  console.log(`\n### ${title}\n`);
  console.log('| 配置 | 原始訊號 | 已平倉 / 期末持倉 | 跳過（最小手數 / 持倉 / 其他） | 勝率 / PF | 期末淨值（淨報酬） | 收盤最大回撤（壓力） | 最差 7 / 30 / 90 天 |');
  console.log('|---|---:|---:|---|---:|---:|---:|---|');

  for (const cfg of configs) {
    const res = simulatePortfolio(cfg.combos, baseParams, {
      rawBarsBySymbol: barsBySym,
      windowStart,
      end,
      signalCache: new Map(),
      soloTradeCache: new Map(),
    });
    const sk = summarizeSkipCategories(res.skips);
    const rawSignals = res.rawSignalsTotal;
    const okMark = res.signalReconciled ? '✓' : '⚠️對帳異常';
    const pf = res.profitFactor === Infinity ? '∞' : res.profitFactor.toFixed(2);
    console.log(
      `| ${cfg.name} | ${rawSignals} (${okMark}) | ${res.trades.length} / ${res.openCount} | ${sk.total} (${sk.minLot} / ${sk.posCap} / ${sk.other}) | ${res.winRate.toFixed(1)}% / ${pf} | ${res.finalEquity.toFixed(2)}u (${fmtSign(res.returnPct)}%) | -${res.maxDdPct.toFixed(2)}% (-${res.stressMaxDdPct.toFixed(2)}%) | ${fmtRoll(res.rollingWindows)} |`
    );
  }
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.csvDir) {
  console.log('用法: node scripts/test-top2-candidates.mjs --csv-dir <MT5_CSV目錄> [--offset 2] [--days 95] [--earlier-days 85] [--capital 3000] [--risk 1] [--account standard|cent]');
  process.exit(0);
}

const barsBySym = loadCsvBars(opts.csvDir, opts.offset);
const starts = ['BRUSD', 'XAGUSD'].map(s => barsBySym.get(s)?.[0]?.[0]).filter(Number.isFinite);
const ends = ['BRUSD', 'XAGUSD'].map(s => barsBySym.get(s)?.at(-1)?.[0]).filter(Number.isFinite);
const commonStart = Math.max(...starts);
const end = Math.min(...ends) + STEP;
const recentStart = end - opts.days * DAY;

const baseParams = {
  days: opts.days,
  capital: opts.capital,
  accountType: opts.accountType,
  sizingMode: 'pct',
  riskPct: opts.riskPct,
  fixedRiskUsd: opts.capital * (opts.riskPct / 100),
  skipMinLot: true,
  minLotTol: 1.0,
  maxLot: 0.10,
  maxOpenPos: opts.maxOpenPos,
  maxPerSym: 1,
  dailyLossPct: 5.0,
  maxHoldMin: 240,
  feePer01: opts.feePer01,
  slipBps: opts.slipBps,
  skipNews: false,
  wfEnable: false,
  wfLookback: 14,
  wfTopK: 3,
};

const configs = [
  { name: '⭐ 優先觀察：布蘭特 opening (1:2)', combos: [BR_OPENING] },
  { name: '研究保留：白銀 retest (1:3)',       combos: [XAG_RETEST] },
  { name: '研究保留：布蘭特＋白銀共用帳戶',     combos: [BR_OPENING, XAG_RETEST] },
];

printPeriodTable(
  `最近 ${opts.days} 天（${opts.capital}u ${opts.accountType} · 單筆 ${opts.riskPct}% · 關閉 LCB 輪動）`,
  configs, barsBySym, baseParams, recentStart, end
);

const earlierStart = recentStart - opts.earlierDays * DAY;
if (earlierStart >= commonStart - 5 * DAY) {
  printPeriodTable(
    `較早 ${opts.earlierDays} 天不重疊對照（同設定重新由 ${opts.capital}u 起算）`,
    configs, barsBySym, { ...baseParams, days: opts.earlierDays }, earlierStart, recentStart
  );
}
