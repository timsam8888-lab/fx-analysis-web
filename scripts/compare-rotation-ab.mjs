import fs from 'node:fs';
import path from 'node:path';
import {
  DAY, STEP,
  parseMt5Csv,
  simulatePortfolio,
  runMatchedRandomControl,
} from '../replay-audit-engine.mjs';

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
  const out = {
    csvDir: '', offset: 2, days: 95, capital: 3000, riskPct: 1.0,
    lookback: 14, topK: 3, maxOpenPos: 2, seeds: 20,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--csv-dir') out.csvDir = argv[++i] || '';
    else if (a === '--offset') out.offset = Number(argv[++i]);
    else if (a === '--days') out.days = Number(argv[++i]);
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--risk') out.riskPct = Number(argv[++i]);
    else if (a === '--lookback') out.lookback = Number(argv[++i]);
    else if (a === '--topk') out.topK = Number(argv[++i]);
    else if (a === '--max-pos') out.maxOpenPos = Number(argv[++i]);
    else if (a === '--seeds') out.seeds = Math.max(1, Math.round(Number(argv[++i]) || 20));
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

function runAb(barsBySym, opts) {
  const ends = COMBOS.map(c => barsBySym.get(c.symbol)?.at(-1)?.[0]).filter(Number.isFinite);
  const end = Math.min(...ends) + STEP;
  const windowStart = end - opts.days * DAY;

  const baseParams = {
    days: opts.days,
    capital: opts.capital,
    accountType: 'standard',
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
    feePer01: 0.60,
    slipBps: 1.0,
    skipNews: false,
    wfLookback: opts.lookback,
    wfTopK: opts.topK,
  };

  const ctx = {
    rawBarsBySymbol: barsBySym,
    windowStart,
    end,
    signalCache: new Map(),
    soloTradeCache: new Map(),
  };
  const resOn = simulatePortfolio(COMBOS, { ...baseParams, wfEnable: true }, ctx);
  const resOff = simulatePortfolio(COMBOS, { ...baseParams, wfEnable: false }, ctx);
  const rnd = runMatchedRandomControl(COMBOS, baseParams, ctx, resOn, opts.seeds);

  const fmtSign = (n, d = 2) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}`;
  const fmtRoll = rw => rw.map(w => (w.worst != null ? `${fmtSign(w.worst, 1)}%` : '—')).join(' / ');

  console.log(`\n### 輪動開關 + 同數隨機選品對照（近 ${opts.days} 天 · ${opts.capital}u · 單筆 ${opts.riskPct}% · 最多 ${opts.maxOpenPos} 倉 · ${opts.seeds} 組隨機種子）\n`);
  console.log('| 指標 | 開啟每日輪動 (ON) | 隨機選品中位數（區間） | 關閉輪動全開 (OFF) |');
  console.log('|---|---:|---:|---:|');
  console.log(`| 期末淨值 | ${resOn.finalEquity.toFixed(2)}u | ${rnd.medianEquity.toFixed(2)}u | ${resOff.finalEquity.toFixed(2)}u |`);
  console.log(`| 淨報酬 | ${fmtSign(resOn.returnPct)}% | ${fmtSign(rnd.medianRet)}% (${fmtSign(rnd.minRet, 1)}% ～ ${fmtSign(rnd.maxRet, 1)}%) | ${fmtSign(resOff.returnPct)}% |`);
  console.log(`| 收盤最大回撤 | -${resOn.maxDdPct.toFixed(2)}% | -${rnd.medianDd.toFixed(2)}% (-${rnd.minDd.toFixed(1)}% ～ -${rnd.maxDd.toFixed(1)}%) | -${resOff.maxDdPct.toFixed(2)}% |`);
  console.log(`| 盤中壓力回撤 | -${resOn.stressMaxDdPct.toFixed(2)}% | -${rnd.medianStressDd.toFixed(2)}% | -${resOff.stressMaxDdPct.toFixed(2)}% |`);
  console.log(`| 已平倉筆數 | ${resOn.trades.length} | ${rnd.medianTrades} (${rnd.minTrades}～${rnd.maxTrades}) | ${resOff.trades.length} |`);
  console.log(`| 勝率 / PF | ${resOn.winRate.toFixed(1)}% / ${resOn.profitFactor === Infinity ? '∞' : resOn.profitFactor.toFixed(2)} | PF 中位 ${rnd.medianPf.toFixed(2)} | ${resOff.winRate.toFixed(1)}% / ${resOff.profitFactor === Infinity ? '∞' : resOff.profitFactor.toFixed(2)} |`);
  console.log(`| 最差 7/30/90 天 | ${fmtRoll(resOn.rollingWindows)} | — | ${fmtRoll(resOff.rollingWindows)} |`);
  console.log(`\n- **輪動勝過隨機選品（淨報酬）**：\`${rnd.beatRetCount} / ${rnd.seedCount}\` 組（${((rnd.beatRetCount / rnd.seedCount) * 100).toFixed(1)}%）`);
  console.log(`- **輪動優於隨機選品（最大回撤較低）**：\`${rnd.beatDdCount} / ${rnd.seedCount}\` 組（${((rnd.beatDdCount / rnd.seedCount) * 100).toFixed(1)}%）`);

  console.log('\n### 各商品損益貢獻拆解\n');
  console.log('| 商品 | 輪動 ON 筆數 | 輪動 ON 淨損益 (u / R) | 輪動 OFF 筆數 | 輪動 OFF 淨損益 (u / R) | 改善 Δu |');
  console.log('|---|---:|---:|---:|---:|---:|');
  for (const c of COMBOS) {
    const a = resOn.perProduct.get(c.symbol);
    const b = resOff.perProduct.get(c.symbol);
    console.log(`| ${c.pair} | ${a.trades} | ${fmtSign(a.netUsd)}u (${fmtSign(a.netR)}R) | ${b.trades} | ${fmtSign(b.netUsd)}u (${fmtSign(b.netR)}R) | ${fmtSign(a.netUsd - b.netUsd)}u |`);
  }
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.csvDir) {
  console.log('用法: node scripts/compare-rotation-ab.mjs --csv-dir <MT5_CSV目錄> [--offset 2] [--days 95] [--capital 3000] [--risk 1] [--lookback 14] [--topk 3] [--seeds 20]');
  process.exit(0);
}
const barsBySym = loadCsvBars(opts.csvDir, opts.offset);
runAb(barsBySym, opts);
