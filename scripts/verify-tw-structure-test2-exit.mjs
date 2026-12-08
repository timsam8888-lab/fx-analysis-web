/**
 * Regression tests for test2 (tw-structure-core-test2.mjs): selectable MA exit length (hours -> bars),
 * uncapped comparison mode, cap-block counting, hold-time / swap stats, and parity with the current live engine.
 * Usage: node scripts/verify-tw-structure-test2-exit.mjs
 */
import * as v1 from '../tw-structure-core-test.mjs';
import * as t from '../tw-structure-core-test2.mjs';

let failed = 0;
function ok(name, cond, detail = '') {
  if (cond) console.log(`✅ ${name}${detail ? ' ' + detail : ''}`);
  else { failed++; console.error(`❌ ${name}${detail ? ' ' + detail : ''}`); }
}
function gen(seed, start, n, vol, tf = 14400) {
  let x = seed; const rnd = () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296;
  let p = start, ts = 1600000000 - (1600000000 % tf); const bars = []; let drift = 0;
  for (let i = 0; i < n; i++) {
    if (i % 80 === 0) drift = (rnd() - 0.5) * vol * 0.6;
    const o = p, c = o + drift + (rnd() - 0.5) * vol * 2;
    bars.push([ts, o, Math.max(o, c) + rnd() * vol, Math.min(o, c) - rnd() * vol, c, 100 + rnd() * 500]);
    p = c; ts += tf;
  }
  return bars;
}
const mk = () => new Map([
  ['EURUSD', gen(1, 1.1, 4000, 0.002)], ['GBPUSD', gen(4, 1.27, 4000, 0.0025)], ['AUDUSD', gen(7, 0.66, 4000, 0.0018)],
  ['NZDUSD', gen(8, 0.6, 4000, 0.0017)], ['XAUUSD', gen(11, 1900, 4000, 6)], ['BTCUSD', gen(12, 30000, 4000, 250)],
]);
const base = { capital: 3000, riskPct: 2, maxOpenPos: 2, maxTotalRiskPct: 4 };
const key = e => JSON.stringify([e.full.tradesCount, e.full.endEquity.toFixed(6), e.outOfSample.endEquity.toFixed(6), e.inSample.endEquity.toFixed(6), e.full.minLotSkips]);

// E1 default (MA5) is identical to the engine the live page uses now
{
  const a = v1.runTwStructureEvaluation(mk(), base, v1.DEFAULT_TW_RULES);
  const b = t.runTwStructureEvaluation(mk(), base, t.DEFAULT_TW_RULES);
  ok('E1 default MA5 identical to live engine', key(a) === key(b), key(b));
  const c = t.runTwStructureEvaluation(mk(), { ...base, exitMaPeriod: 5 }, t.DEFAULT_TW_RULES);
  ok('E1b explicit exitMaPeriod=5 identical', key(c) === key(b));
}

// E2 hours -> bars mapping
ok('E2a H4 120h = SMA30', t.exitPeriodBars('120', 4) === 30);
ok('E2b H1 120h = SMA120', t.exitPeriodBars('120', 1) === 120);
ok('E2c H4 40h = SMA10, 240h = SMA60', t.exitPeriodBars('40', 4) === 10 && t.exitPeriodBars('240', 4) === 60);
ok('E2d ma5 stays 5 bars on any timeframe', t.exitPeriodBars('ma5', 1) === 5 && t.exitPeriodBars('ma5', 4) === 5);

// E3 SMA30 exit: labels, longer holds, same entry signals
{
  const e5 = t.runTwStructureEvaluation(mk(), { ...base, maxOpenPos: Infinity, maxTotalRiskPct: Infinity }, t.DEFAULT_TW_RULES);
  const e30 = t.runTwStructureEvaluation(mk(), { ...base, maxOpenPos: Infinity, maxTotalRiskPct: Infinity, exitMaPeriod: 30, exitLabel: 'SMA30' }, t.DEFAULT_TW_RULES);
  ok('E3a SMA30 exit reasons labelled', e30.full.trades.some(tr => tr.reason.startsWith('SMA30')) && !e30.full.trades.some(tr => tr.reason.startsWith('MA5')));
  ok('E3b SMA30 holds longer on average', e30.full.avgHoldHours > e5.full.avgHoldHours, `(${e5.full.avgHoldHours.toFixed(1)}h -> ${e30.full.avgHoldHours.toFixed(1)}h)`);
  ok('E3c stats present', Number.isFinite(e30.full.totalSwap) && Number.isFinite(e30.full.avgSwapPerTrade) && e30.full.totalSpreadComm > 0);
}

// E4 cap blocks counted; uncapped mode blocks nothing and takes at least as many trades
{
  const capped = t.runTwStructureEvaluation(mk(), { ...base, exitMaPeriod: 30 }, t.DEFAULT_TW_RULES);
  const unc = t.runTwStructureEvaluation(mk(), { ...base, maxOpenPos: Infinity, maxTotalRiskPct: Infinity, exitMaPeriod: 30 }, t.DEFAULT_TW_RULES);
  ok('E4a capped run counts blocked signals', capped.full.capBlocks > 0, `(${capped.full.capBlocks} blocked)`);
  ok('E4b uncapped run blocks nothing', unc.full.capBlocks === 0);
  ok('E4c uncapped takes >= capped trades', unc.full.tradesCount >= capped.full.tradesCount, `(${capped.full.tradesCount} -> ${unc.full.tradesCount})`);
}

// E5 risk cap arithmetic for 4/6/8 full-risk positions
ok('E5a 2% x 8 with 16% cap = 16%', t.effectiveTotalRiskPct(2, 8, 16) === 16);
ok('E5b 2% x 8 with 4% cap = 4% (only 2 full)', t.effectiveTotalRiskPct(2, 8, 4) === 4);
ok('E5c 1% x 8 with 8% cap = 8%', t.effectiveTotalRiskPct(1, 8, 8) === 8);
{
  const e = t.runTwStructureEvaluation(mk(), { ...base, maxOpenPos: 8, maxTotalRiskPct: 16 }, t.DEFAULT_TW_RULES);
  const maxConcurrent = (() => {
    const ev = e.full.trades.flatMap(tr => [[tr.entryTime, 1], [tr.exitTime, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let cur = 0, m = 0; for (const [, d] of ev) { cur += d; m = Math.max(m, cur); } return m;
  })();
  ok('E5d 8 positions / 16% cap never exceeds 8 concurrent', maxConcurrent <= 8, `(max ${maxConcurrent})`);
}

// Keep H4 signals fixed; use 5-minute quotes to verify entry and session-close ordering.
{
  const h4 = gen(11, 1900, 1200, 6);
  const m5 = h4.flatMap(([ts, open, , , close]) => Array.from({ length: 48 }, (_, i) => {
    const o = open + (close - open) * i / 48;
    const c = open + (close - open) * (i + 1) / 48;
    return [ts + i * 300, o, Math.max(o, c), Math.min(o, c), c, 1];
  }));
  const entries = new Map([['XAUUSD', h4]]);
  const baseline = t.runTwStructureEvaluation(entries, base);
  const compare = rows => t.runTwStructureEvaluation(entries, {
    ...base, asia: { bars: new Map([['XAUUSD', rows]]), serverOffset: () => 2 },
  });
  const { asia, outOfSample } = compare(m5);
  const minute = ts => Math.floor(((ts + 7200) % 86400) / 60);
  const timedClose = asia.session.trades.find(tr => tr.reason === '亞洲時段 07:00 平倉');
  ok('E6a original OOS is unchanged by comparison', outOfSample.returnPct === baseline.outOfSample.returnPct);
  ok('E6b confirms an actual 07:00 M5-open exit', timedClose && minute(timedClose.exitTime) === 420);
  ok('E6c session has no entries outside 01:00–07:00',
     asia.session.trades.length > 0 && asia.session.trades.every(tr => minute(tr.entryTime) >= 60 && minute(tr.entryTime) < 420));
  ok('E6d full M5 coverage avoids crossing rollover', asia.session.totalSwap === 0 && asia.sessionStress.totalSwap === 0);
  const gap = compare(m5.filter(row => row[0] !== timedClose?.exitTime)).asia.session;
  const delayed = gap.trades.find(tr => tr.entryTime === timedClose?.entryTime);
  ok('E6e missing 07:00 bar delays the exit without inventing a price',
     delayed?.exitTime === timedClose.exitTime + 300 && gap.delayedSessionExits > 0);
  ok('E6f explicit missing M5 report', compare([]).asia.missing.includes('XAUUSD'));
}

if (failed) { console.error(`\n💥 ${failed} test(s) failed`); process.exit(1); }
console.log('\n🎉 ALL TEST2 (EXIT LENGTH / UNCAPPED / CAP BLOCKS) TESTS PASSED!');
