import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STEP, parseMt5Csv, simulatePortfolio } from '../replay-audit-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const baselinePath = path.resolve(__dirname, '../forward-baseline-brent.json');
const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));

function parseArgs(argv) {
  const out = { csvDir: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--csv-dir') out.csvDir = argv[++i] || '';
  }
  return out;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.csvDir) {
  console.log(`用法: node scripts/forward-audit-brent.mjs --csv-dir <MT5_CSV目錄>`);
  console.log(`凍結基準: ${baseline.baselineId} (v${baseline.specVersion}) | 券商時區 ${baseline.brokerTimezone} | 向前起算 ${baseline.forwardStartUtc}`);
  process.exit(0);
}

const files = fs.readdirSync(opts.csvDir).filter(f => /\.(csv|txt)$/i.test(f));
const match = files.find(f => /xbr|brent|brusd/i.test(f));
if (!match) throw new Error(`找不到 BRUSD/XBRUSD CSV 於 ${opts.csvDir}`);

const bars = parseMt5Csv(fs.readFileSync(path.join(opts.csvDir, match), 'utf8'), baseline.brokerTimezoneOffsetHours);
const forwardStart = Math.floor(Date.parse(baseline.forwardStartUtc) / 1000);
const dataEnd = bars.at(-1)[0] + STEP;

console.log(`\n### 🔒 布蘭特向前驗證（凍結基準：${baseline.baselineId} v${baseline.specVersion}）\n`);
console.log(`- **凍結時間**：${baseline.frozenAtUtc} ｜ **向前起算時間**：${baseline.forwardStartUtc} ｜ **券商時區**：${baseline.brokerTimezone}`);
console.log(`- **固定規格**：${baseline.combo.pair} \`${baseline.combo.strategies.join('+')}\` 1:${baseline.combo.rr} ｜ 本金 ${baseline.params.capital}u ｜ 單筆 ${baseline.params.riskPct}% ｜ 最小 0.01 手 ｜ 手續費 ${baseline.params.feePer01}u/0.1手 ｜ 滑價 ${baseline.params.slipBps}bps ｜ 最大持倉 ${baseline.params.maxHoldMin}分`);

if (dataEnd <= forwardStart) {
  console.log(`\n⏸ 目前 CSV 最新 K 棒時間 (${new Date(dataEnd * 1000).toISOString()}) 尚未超過向前起算時間 (${baseline.forwardStartUtc})，向前新訊號 = 0 筆。`);
  process.exit(0);
}

const res = simulatePortfolio([baseline.combo], { ...baseline.params, days: Math.ceil((dataEnd - forwardStart) / 86400) }, {
  rawBarsBySymbol: new Map([[baseline.combo.symbol, bars]]),
  windowStart: forwardStart,
  end: dataEnd,
});

console.log(`\n- **向前區間**：${new Date(forwardStart * 1000).toISOString()} ～ ${new Date(dataEnd * 1000).toISOString()}`);
console.log(`- **訊號對帳**：原始訊號 ${res.rawSignalsTotal}（${res.signalReconciled ? '✓ 完全對帳' : '⚠️異常'}） = 已平倉 ${res.trades.length} + 期末持倉 ${res.openCount} + 跳過 ${res.skips.length}`);
console.log(`- **績效**：期末淨值 ${res.finalEquity.toFixed(2)}u (${res.returnPct >= 0 ? '+' : ''}${res.returnPct.toFixed(2)}%) ｜ 餘額 ${res.finalBalance.toFixed(2)}u ｜ 浮動 ${res.openUnrealizedUsd >= 0 ? '+' : ''}${res.openUnrealizedUsd.toFixed(2)}u ｜ 收盤回撤 -${res.maxDdPct.toFixed(2)}%`);

if (res.trades.length) {
  console.log('\n| # | 方向 | 手數 | 進場 (UTC) | 出場 (UTC) | 進場價 | 出場價 | 原因 | 淨損益 (u / R) |');
  console.log('|---:|---|---:|---|---|---:|---:|---|---:|');
  for (const t of res.trades) {
    console.log(`| ${t.id} | ${t.side > 0 ? '做多' : '做空'} | ${t.lots.toFixed(2)} | ${new Date(t.entryTime * 1000).toISOString()} | ${new Date(t.exitTime * 1000).toISOString()} | ${t.entry.toFixed(3)} | ${t.exit.toFixed(3)} | ${t.reason} | ${t.netUsd >= 0 ? '+' : ''}${t.netUsd.toFixed(2)}u (${t.rMultiple >= 0 ? '+' : ''}${t.rMultiple.toFixed(2)}R) |`);
  }
}
