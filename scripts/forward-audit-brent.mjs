import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STEP, normalizeRows, parseMt5Csv, simulatePortfolio } from '../replay-audit-engine.mjs';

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

export function loadMergedBrentBars(csvDir, offsetHours) {
  const files = fs.readdirSync(csvDir)
    .filter(f => /\.(csv|txt)$/i.test(f) && /xbr|brent|brusd/i.test(f))
    .sort();
  if (!files.length) throw new Error(`找不到 BRUSD/XBRUSD CSV 於 ${csvDir}`);
  const combined = [];
  for (const file of files) {
    const rows = parseMt5Csv(fs.readFileSync(path.join(csvDir, file), 'utf8'), offsetHours);
    for (const r of rows) combined.push(r);
  }
  return { files, bars: normalizeRows(combined) };
}

export function runForwardBrentAudit(csvDir, overrideBaseline = baseline) {
  const frozenAt = Math.floor(Date.parse(overrideBaseline.frozenAtUtc) / 1000);
  const forwardStart = Math.floor(Date.parse(overrideBaseline.forwardStartUtc) / 1000);
  if (forwardStart < frozenAt) {
    throw new Error(`Invalid baseline: forwardStartUtc (${overrideBaseline.forwardStartUtc}) < frozenAtUtc (${overrideBaseline.frozenAtUtc})`);
  }

  const { files, bars } = loadMergedBrentBars(csvDir, overrideBaseline.brokerTimezoneOffsetHours);
  const dataStart = bars[0][0];
  const dataEnd = bars.at(-1)[0] + STEP;

  if (dataEnd <= forwardStart) {
    return { baseline: overrideBaseline, files, barsCount: bars.length, dataStart, dataEnd, forwardStart, res: null };
  }

  const res = simulatePortfolio([overrideBaseline.combo], {
    ...overrideBaseline.params,
    days: Math.max(1, Math.ceil((dataEnd - forwardStart) / 86400)),
  }, {
    rawBarsBySymbol: new Map([[overrideBaseline.combo.symbol, bars]]),
    windowStart: forwardStart,
    end: dataEnd,
  });

  return { baseline: overrideBaseline, files, barsCount: bars.length, dataStart, dataEnd, forwardStart, res };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.csvDir) {
    console.log('用法: node scripts/forward-audit-brent.mjs --csv-dir <MT5_CSV目錄>');
    console.log(`凍結基準: ${baseline.baselineId} (v${baseline.specVersion}, engine ${baseline.engineCommit}) | 券商時區 ${baseline.brokerTimezone} | 凍結 ${baseline.frozenAtUtc} | 向前起算 ${baseline.forwardStartUtc}`);
    process.exit(0);
  }

  const out = runForwardBrentAudit(opts.csvDir);
  console.log(`\n### 🔒 布蘭特向前驗證（凍結基準：${baseline.baselineId} v${baseline.specVersion} · engine \`${baseline.engineCommit}\`）\n`);
  console.log(`- **凍結時間**：${baseline.frozenAtUtc} ｜ **向前起算時間**：${baseline.forwardStartUtc} ｜ **券商時區**：${baseline.brokerTimezone}`);
  console.log(`- **讀入檔案（${out.files.length} 份合併去重）**：${out.files.join(', ')}`);
  console.log(`- **實際 K 棒範圍**：${new Date(out.dataStart * 1000).toISOString()} ～ ${new Date(out.dataEnd * 1000).toISOString()}（共 ${out.barsCount} 根 M5）`);
  console.log(`- **固定規格**：${baseline.combo.pair} \`${baseline.combo.strategies.join('+')}\` 1:${baseline.combo.rr} ｜ 本金 ${baseline.params.capital}u ｜ 單筆 ${baseline.params.riskPct}% ｜ 最小 0.01 手 ｜ 手續費 ${baseline.params.feePer01}u/0.1手 ｜ 滑價 ${baseline.params.slipBps}bps ｜ 最大持倉 ${baseline.params.maxHoldMin}分`);

  if (!out.res) {
    console.log(`\n⏸ 目前合併後最新 K 棒收盤時間 (${new Date(out.dataEnd * 1000).toISOString()}) 尚未超過向前起算時間 (${baseline.forwardStartUtc})，向前新訊號 = 0 筆。`);
    process.exit(0);
  }

  const res = out.res;
  console.log(`\n- **向前區間**：${new Date(out.forwardStart * 1000).toISOString()} ～ ${new Date(out.dataEnd * 1000).toISOString()}`);
  console.log(`- **訊號對帳**：原始訊號 ${res.rawSignalsTotal}（${res.signalReconciled ? '✓ 完全對帳' : '⚠️異常'}） = 已平倉 ${res.trades.length} + 期末持倉 ${res.openCount} + 跳過 ${res.skips.length}`);
  console.log(`- **績效**：期末淨值 ${res.finalEquity.toFixed(2)}u (${res.returnPct >= 0 ? '+' : ''}${res.returnPct.toFixed(2)}%) ｜ 餘額 ${res.finalBalance.toFixed(2)}u ｜ 浮動 ${res.openUnrealizedUsd >= 0 ? '+' : ''}${res.openUnrealizedUsd.toFixed(2)}u ｜ 收盤回撤 -${res.maxDdPct.toFixed(2)}%`);

  if (res.trades.length) {
    console.log('\n| # | 方向 | 手數 | 進場 (UTC) | 出場 (UTC) | 進場價 | 出場價 | 原因 | 淨損益 (u / R) |');
    console.log('|---:|---|---:|---|---|---:|---:|---|---:|');
    for (const t of res.trades) {
      console.log(`| ${t.id} | ${t.side > 0 ? '做多' : '做空'} | ${t.lots.toFixed(2)} | ${new Date(t.entryTime * 1000).toISOString()} | ${new Date(t.exitTime * 1000).toISOString()} | ${t.entry.toFixed(3)} | ${t.exit.toFixed(3)} | ${t.reason} | ${t.netUsd >= 0 ? '+' : ''}${t.netUsd.toFixed(2)}u (${t.rMultiple >= 0 ? '+' : ''}${t.rMultiple.toFixed(2)}R) |`);
    }
  }
}
