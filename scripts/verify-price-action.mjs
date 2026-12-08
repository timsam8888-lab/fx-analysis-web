import assert from 'node:assert/strict';
import { replayStrategyBars, CSV_PERIODS } from '../replay-csv-history.mjs';
import {
  evaluateAtrCostGate,
  detectPriceActionSignals,
  normalizeToOhlcTuples,
  runPriceActionEvaluation,
} from '../price-action-core.mjs';

function testAtrCostGate() {
  const start = Math.floor(Date.UTC(2026, 0, 5, 0, 0, 0) / 1000);
  // XAUUSD totalCostPx at 2600 (2bps RT): spread 0.25 + comm 0.06 + slip 0.52 = 0.83
  // Make M5 bars with ATR = 2.0 -> ratio ~2.41 (fail < 8)
  const m5Bars = [];
  for (let i = 0; i < 60; i++) m5Bars.push([start + i * 300, 2600, 2601, 2599, 2600, 100]);
  const gM5 = evaluateAtrCostGate(m5Bars, 'XAUUSD', 'M5', { slipBpsRT: 2 });
  assert.equal(gM5.status, 'fail', `Expected XAU M5 ATR=2.0 to fail (<8x), got ${gM5.ratio}`);
  assert.ok(Math.abs(gM5.totalCostPx - 0.83) < 1e-6);

  // Make H1 bars with ATR = 16.0 -> ratio ~19.28 (pass >= 15)
  const h1Bars = [];
  for (let i = 0; i < 60; i++) h1Bars.push([start + i * 3600, 2600, 2608, 2592, 2600, 100]);
  const gH1 = evaluateAtrCostGate(h1Bars, 'XAUUSD', 'H1', { slipBpsRT: 2 });
  assert.equal(gH1.status, 'pass', `Expected XAU H1 ATR=16.0 to pass (>=15x), got ${gH1.ratio}`);
  console.log('✅ PA Test 1 PASS (ATR / TotalCost Gate):', {
    m5Ratio: gM5.ratio.toFixed(2),
    m5Status: gM5.status,
    h1Ratio: gH1.ratio.toFixed(2),
    h1Status: gH1.status,
  });
}

function testZeroRepaintSqueezeAndSpring() {
  const start = Math.floor(Date.UTC(2026, 0, 5, 0, 0, 0) / 1000);
  const bars = [];
  // 0..19: normal range [99, 101] (ATR = 2.0)
  for (let i = 0; i < 20; i++) bars.push([start + i * 900, 100, 101, 99, 100, 100]);
  // 20..31: tight compression [99.8, 100.2] (range 0.4 <= 2.5 * ATR)
  for (let i = 20; i < 32; i++) bars.push([start + i * 900, 100, 100.2, 99.8, 100, 100]);
  // 32: bullish breakout close 100.8 > 100.2 -> squeeze_break Long at bar 33 open!
  bars.push([start + 32 * 900, 100.0, 100.9, 99.9, 100.8, 100]);
  bars.push([start + 33 * 900, 100.8, 101.0, 100.5, 100.7, 100]);
  // 34..45: steady range [100.0, 102.0] (range 2.0; let's make wide enough so boxRange > 2.5 * ATR or test spring below low)
  for (let i = 34; i < 46; i++) bars.push([start + i * 900, 101.0, 102.0, 100.0, 101.0, 100]);
  // 46: intrabar sweep below 100.0 (low = 99.2) and bullish close back at 100.5 > 100.0 -> spring_sweep Long at bar 47 open!
  bars.push([start + 46 * 900, 100.2, 100.6, 99.2, 100.5, 100]);
  bars.push([start + 47 * 900, 100.5, 101.5, 100.4, 101.2, 100]);

  const fullSigs = detectPriceActionSignals(bars);
  const sq = fullSigs.find(s => s.signalIdx === 32);
  const sp = fullSigs.find(s => s.signalIdx === 46);
  assert.ok(sq && sq.pattern === 'squeeze_break' && sq.side === 1, 'Expected squeeze_break Long at bar 32 -> 33');
  assert.ok(sp && sp.pattern === 'spring_sweep' && sp.side === 1, 'Expected spring_sweep Long at bar 46 -> 47');

  // Strict Prefix-Invariance: truncating at bar 34 must produce IDENTICAL signal at bar 32
  const prefSigs = detectPriceActionSignals(bars.slice(0, 35));
  const sqPref = prefSigs.find(s => s.signalIdx === 32);
  assert.ok(sqPref && sqPref.entryTime === sq.entryTime && Math.abs(sqPref.sl - sq.sl) < 1e-12, 'Zero-repaint prefix invariance failed');

  console.log('✅ PA Test 2 PASS (Squeeze Breakout, Spring Sweep & Zero-Repaint Prefix Invariance):', {
    squeezeEntryIdx: sq.entryIdx,
    springEntryIdx: sp.entryIdx,
    prefixExactMatch: true,
  });
}

function testEvaluationCostReconciliationAndOosSplit() {
  const start = Math.floor(Date.UTC(2026, 0, 5, 0, 0, 0) / 1000);
  const makeBars = (base, stepPx) => {
    const out = [];
    let px = base;
    for (let i = 0; i < 600; i++) {
      const t = start + i * 900; // M15
      const cycle = i % 20;
      const amp = cycle < 12 ? stepPx * 0.15 : stepPx * 1.4;
      const dir = (Math.floor(i / 20) % 2 === 0) ? 1 : -1;
      const o = px;
      const c = Math.max(base * 0.5, o + dir * amp * 0.5);
      const h = Math.max(o, c) + amp * 0.5;
      const l = Math.min(o, c) - amp * 0.5;
      px = c;
      out.push([t, o, h, l, c, 100]);
    }
    return out;
  };

  const barsBySym = new Map([
    ['BRUSD', makeBars(75.0, 0.25)],
    ['XAUUSD', makeBars(2600.0, 18.0)],
  ]);

  const ev3k = runPriceActionEvaluation(barsBySym, { capital: 3000, riskPct: 1.0, slipBpsRT: 2.0 });
  assert.ok(ev3k && ev3k.full.tradesCount > 0, 'Expected trades in evaluation');
  assert.ok(ev3k.outOfSample.tradesCount > 0, 'Expected trades in 30% OOS segment');

  for (const tr of ev3k.full.trades) {
    const calcNet = tr.grossUsd - tr.spreadUsd - tr.commUsd - tr.slipUsd + tr.swapUsd;
    assert.ok(Math.abs(calcNet - tr.netUsd) < 1e-9, `Cost reconciliation mismatch on trade ${tr.id}`);
  }

  // On $1,000 capital ($10 risk budget), high-ATR XAU 0.01 lot must trigger minLotSkips
  const ev1k = runPriceActionEvaluation(barsBySym, { capital: 1000, riskPct: 1.0, slipBpsRT: 2.0 });
  assert.ok(ev1k.full.minLotSkips > 0, 'Expected 0.01-lot risk skips on $1,000 capital');

  console.log('✅ PA Test 3 PASS (Cost Reconciliation, 70/30 OOS Split, 2x Stress & $1k Min-Lot Skip):', {
    fullTrades3k: ev3k.full.tradesCount,
    oosTrades3k: ev3k.outOfSample.tradesCount,
    oosReturn3k: ev3k.outOfSample.returnPct.toFixed(2) + '%',
    oosStress2xReturn3k: ev3k.oosStress2x.returnPct.toFixed(2) + '%',
    minLotSkips1k: ev1k.full.minLotSkips,
  });
}

function testEntryBarIntrabarStopLoss() {
  // Exact reproduction of Codex's audit finding:
  // Entry at bar 33 open = 100.8, SL ~ 99.x, bar 33 intrabar low drops to 95.0 (hits SL on entry bar!),
  // bar 34 rallies to 105.0. Engine MUST exit at SL on bar 33, NOT TP on bar 34!
  const start = Math.floor(Date.UTC(2026, 0, 5, 0, 0, 0) / 1000);
  const bars = [];
  for (let i = 0; i < 20; i++) bars.push([start + i * 900, 100, 101, 99, 100, 100]);
  for (let i = 20; i < 32; i++) bars.push([start + i * 900, 100, 100.2, 99.8, 100, 100]);
  bars.push([start + 32 * 900, 100.0, 100.9, 99.9, 100.8, 100]); // breakout signal bar
  bars.push([start + 33 * 900, 100.8, 100.9, 95.0, 96.0, 100]);  // entry bar: plunges to 95.0 -> MUST hit SL!
  bars.push([start + 34 * 900, 96.0, 106.0, 96.0, 105.0, 100]);  // next bar rallies past TP
  for (let i = 35; i < 60; i++) bars.push([start + i * 900, 105.0, 105.2, 104.8, 105.0, 100]);

  const ev = runPriceActionEvaluation(new Map([['BRUSD', bars]]), { capital: 3000, riskPct: 1.0, slipBpsRT: 2.0 });
  assert.ok(ev && !ev.empty && ev.full.tradesCount >= 1);
  const first = ev.full.trades[0];
  assert.equal(first.entryTime, start + 33 * 900);
  assert.equal(first.exitTime, start + 33 * 900, 'Must stop out on entry bar itself, not skip to next bar');
  assert.equal(first.reason, '停損 SL', `Expected 停損 SL on entry bar, got ${first.reason}`);
  assert.ok(first.netUsd < 0);

  console.log('✅ PA Test 4 PASS (Same-Bar Entry SL Regression):', {
    entryTime: first.entryTime,
    exitTime: first.exitTime,
    reason: first.reason,
    netUsd: first.netUsd.toFixed(2),
  });
}

function testReplayStrategyBarsAdapterAndCostGate() {
  const start = Math.floor(Date.UTC(2026, 0, 5, 0, 0, 0) / 1000);
  const m5 = [];
  for (let i = 0; i < 600; i++) m5.push([start + i * 300, 2600, 2601, 2599, 2600, 100]);
  const h1Native = [];
  for (let i = 0; i < 80; i++) h1Native.push([start + i * 3600, 2600, 2608, 2592, 2600, 1000]);
  const imports = new Map([[CSV_PERIODS.H1, h1Native]]);

  // Verify exact argument order (m5, targetSec, importsMap) -> normalizeToOhlcTuples works without TypeError
  const adaptedH1 = normalizeToOhlcTuples(replayStrategyBars(m5, CSV_PERIODS.H1, imports));
  assert.ok(adaptedH1.length >= 60 && Array.isArray(adaptedH1[0]) && adaptedH1[0].length === 6);

  // Verify minAtrCostRatio=15 excludes low-ATR M5 and keeps high-ATR H1
  const evM5Gated = runPriceActionEvaluation(new Map([['XAUUSD', m5]]), { capital: 3000, minAtrCostRatio: 15, tfLabel: 'M5' });
  assert.equal(evM5Gated.empty, true, 'Low-ATR M5 must be excluded by >=15x cost gate');
  assert.equal(evM5Gated.excludedByCostGate.length, 1);

  console.log('✅ PA Test 5 PASS (replayStrategyBars Adapter & >=15x Cost-Gate Exclusion):', {
    adaptedH1Len: adaptedH1.length,
    m5ExcludedByGate: evM5Gated.excludedByCostGate[0].sym,
    m5Ratio: evM5Gated.excludedByCostGate[0].ratio.toFixed(2),
  });
}

testAtrCostGate();
testZeroRepaintSqueezeAndSpring();
testEvaluationCostReconciliationAndOosSplit();
testEntryBarIntrabarStopLoss();
testReplayStrategyBarsAdapterAndCostGate();
console.log('\n🎉 ALL PRICE-ACTION ENGINE TESTS PASSED!');
