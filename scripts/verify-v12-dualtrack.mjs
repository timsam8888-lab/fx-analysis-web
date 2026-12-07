import assert from 'node:assert/strict';
import {
  simulatePortfolioTrades,
  simulateV1Engine,
  evaluateFormalUnseal,
  evaluateUsdJpyInclusion,
  getRiskPerLotWithCost,
  V1_ENGINES,
} from '../replay-v1-dualtrack.mjs';

const mkTrade = (overrides) => ({
  engineId: 'btc_h4_dc',
  symbol: 'BTCUSD',
  label: 'BTC Test',
  entryTs: 1000,
  exitTs: 2000,
  side: 1,
  lots: 0.01,
  slDist: 1000,
  riskPerLotWithCost: 1031,
  riskUsd: 10.31,
  entry: 50000,
  exit: 50000,
  gross: 0,
  cost: -0.31,
  swap: 0,
  net: 0,
  gapExcessLossUsd: 0,
  reason: 'TP',
  isOos: false,
  ...overrides,
});

// =====================================================================
// Test 1: Chronological exitTs settlement order (Codex Bug #2 regression)
// =====================================================================
{
  // Trade A enters earlier (t=100) and exits LATER (t=500) with +$600
  // Trade B enters later (t=200) and exits EARLIER (t=400) with -$450 (exact 15% of $3,000!)
  // Old reverse-entryTs splice settled B then A OR A then B depending on splice order;
  // Chronological exitTs MUST settle B at t=400 first (hitting exact 15% DD -> halt!),
  // then A at t=500 (rebound to $3,150), and Trade C at t=600 MUST STILL BE LOCKED!
  const trades = [
    mkTrade({ engineId: 'btc_h4_dc', entryTs: 100, exitTs: 500, net: +600, riskUsd: 15 }),
    mkTrade({ engineId: 'xbr_h4_dc', symbol: 'BRUSD', entryTs: 200, exitTs: 400, net: -450, riskUsd: 15 }),
    mkTrade({ engineId: 'btc_h4_dc', entryTs: 600, exitTs: 700, net: +100, riskUsd: 15 }),
  ];
  const res = simulatePortfolioTrades(trades, new Map(), {
    capital: 3000,
    useCap: false,
    useBrentCap: false,
    useDaily: false,
    useGov30: false,
    useGlobalHalt: true,
    markPriceFn: () => null, // realized-only path for settlement order isolation
  });

  assert.equal(res.globalHalted, true, 'Must halt when t=400 exit hits exact 15.0% DD');
  assert.equal(res.maxDd, 15.0, 'Shared chart/breaker MaxDD must be exact 15.00%');
  assert.equal(res.exec.length, 2, 'Trade A and B execute; Trade C must be locked even after rebound');
  assert.equal(res.finalEq, 3150, 'Open Trade A exits normally at t=500 bringing realized eq to $3,150');
  const tC = res.processed.find(t => t.entryTs === 600);
  assert.equal(tC.skipped, '15%總回撤停機', 'Trade C must remain locked after equity rebounds above $3,000');
  console.log('✅ Test 1 PASS (Chronological exitTs Settlement + 15% Rebound Lock):', {
    maxDd: res.maxDd, finalEq: res.finalEq, tCSkip: tC.skipped,
  });
}

// =====================================================================
// Test 2: Mark-to-Market Unrealized Loss Exact 15% Boundary (14.99% vs 15.00%)
// =====================================================================
{
  // Realized loss = -$270 (9.0% of $3,000). Open BTC 0.01 lot entered at 60,000.
  // Cost for 0.01 lot BTC = (25*1 + 6)*0.01 = $0.31.
  // Case A: unrealized loss = -$179.70 -> total loss = $449.70 (14.99%) -> ALLOWED
  // Case B: unrealized loss = -$180.00 -> total loss = $450.00 (15.00%) -> LOCKED
  const runCase = (markClose) => {
    const trades = [
      mkTrade({ engineId: 'xbr_h4_dc', symbol: 'BRUSD', entryTs: 100, exitTs: 200, net: -270, riskUsd: 10 }),
      mkTrade({ engineId: 'btc_h4_dc', symbol: 'BTCUSD', entryTs: 250, exitTs: 900, side: 1, lots: 0.01, entry: 60000, net: +50, riskUsd: 10 }),
      mkTrade({ engineId: 'xau_m15_orb', symbol: 'XAUUSD', entryTs: 500, exitTs: 600, net: +30, riskUsd: 10 }),
    ];
    return simulatePortfolioTrades(trades, new Map(), {
      capital: 3000,
      useCap: false,
      useBrentCap: false,
      useDaily: false,
      useGov30: false,
      useGlobalHalt: true,
      markPriceFn: (sym, ts) => {
        if (sym === 'BTCUSD' && ts === 500) return { close: markClose, high: markClose, low: markClose };
        return null;
      },
    });
  };

  // Gross = (markClose - 60000)*0.01; estCost = 0.31; unrealized = gross - 0.31
  // For unrealized = -179.70 -> gross = -179.39 -> markClose = 60000 - 17939 = 42061
  const resAllow = runCase(42061);
  assert.equal(resAllow.globalHalted, false, '14.99% M2M DD must NOT halt');
  assert.equal(resAllow.processed.find(t => t.entryTs === 500).skipped, null, 'New trade at 14.99% M2M DD must be ALLOWED');

  // For unrealized = -180.00 -> gross = -179.69 -> markClose = 60000 - 17969 = 42031
  const resHalt = runCase(42031);
  assert.equal(resHalt.globalHalted, true, 'Exact 15.00% M2M DD must HALT');
  assert.equal(resHalt.processed.find(t => t.entryTs === 500).skipped, '15%總回撤停機', 'New trade at exact 15.00% M2M DD must be LOCKED');
  console.log('✅ Test 2 PASS (M2M Floating-Loss 14.99% Allow vs 15.00% Lock):', {
    ddAllow: resAllow.maxDd, ddHalt: resHalt.maxDd,
  });
}

// =====================================================================
// Test 3: Simultaneous Brent Entry — Donchian20 Priority + 0.01 Lot Boundary
// =====================================================================
{
  // Capital = $3,000 -> Brent 1.0% cap = $30.00.
  // Both xbr_h4_dc (Donchian20) and xbr_h4_long (EMA) trigger at exact same entryTs = 1000.
  // Give EMA in rawTrades FIRST to verify deterministic priority sorting puts Donchian20 FIRST!
  // Case A: Donchian20 uses $20.00; EMA riskPerLotWithCost = $1000 ($10.00 for 0.01 lot).
  //         Remaining Brent budget = $10.00 -> EMA shrinks to exact 0.01 lot and EXECUTES!
  // Case B: Donchian20 uses $20.01; Remaining Brent budget = $9.99 < $10.00 -> EMA SKIPPED!
  const runBrentBoundary = (dcRiskUsd) => {
    const trades = [
      mkTrade({
        engineId: 'xbr_h4_long', symbol: 'BRUSD', label: 'EMA',
        entryTs: 1000, exitTs: 2000, lots: 0.02, riskPerLotWithCost: 1000, riskUsd: 20.00, net: +40,
      }),
      mkTrade({
        engineId: 'xbr_h4_dc', symbol: 'BRUSD', label: 'Donchian20',
        entryTs: 1000, exitTs: 2000, lots: 0.02, riskPerLotWithCost: dcRiskUsd / 0.02, riskUsd: dcRiskUsd, net: +50,
      }),
    ];
    return simulatePortfolioTrades(trades, new Map(), {
      capital: 3000,
      useCap: true,
      useBrentCap: true,
      useDaily: false,
      useGov30: false,
      useGlobalHalt: true,
      markPriceFn: () => null,
    });
  };

  const exactOk = runBrentBoundary(20.00);
  const dcA = exactOk.processed.find(t => t.engineId === 'xbr_h4_dc');
  const emaA = exactOk.processed.find(t => t.engineId === 'xbr_h4_long');
  assert.equal(dcA.skipped, null, 'Donchian20 must win priority');
  assert.equal(dcA.lots, 0.02, 'Donchian20 keeps full 0.02 lots');
  assert.equal(emaA.skipped, null, 'EMA with exact $10.00 remaining must execute');
  assert.equal(emaA.lots, 0.01, 'EMA must shrink from 0.02 to exact 0.01 lots');
  assert.equal(emaA.net, 20, 'EMA net PnL must scale proportionally (40 -> 20)');

  const shortFail = runBrentBoundary(20.01);
  const dcB = shortFail.processed.find(t => t.engineId === 'xbr_h4_dc');
  const emaB = shortFail.processed.find(t => t.engineId === 'xbr_h4_long');
  assert.equal(dcB.skipped, null, 'Donchian20 must still execute');
  assert.equal(emaB.skipped, 'Brent1%額度不足', 'EMA $0.01 short of 0.01 lot must be skipped');
  console.log('✅ Test 3 PASS (Brent 1% Priority Donchian20>EMA & Exact 0.01-Lot Shrink/Skip):', {
    emaShrunkLots: emaA.lots, emaSkippedReason: emaB.skipped,
  });
}

// =====================================================================
// Test 4: Gap-Past-SL Records gapExcessLossUsd Separately
// =====================================================================
{
  // Build synthetic M5 bars for BRUSD H4 Donchian20 where a long triggers then gaps down past SL
  const cfg = V1_ENGINES.find(e => e.id === 'xbr_h4_dc');
  const rows = [];
  const startTs = 1704067200; // 2024-01-01 00:00 UTC (Monday)
  // 55 H4 bars = 55 * 48 = 2640 M5 bars of steady range 80.0 -> 80.5, then breakout bar at 82.0, then gap down to 70.0
  for (let h4 = 0; h4 < 65; h4++) {
    let o = 80.0, h = 80.4, l = 79.8, c = 80.2;
    if (h4 === 53) { o = 80.2; h = 81.5; l = 80.1; c = 81.4; } // Donchian20 breakout close > 80.4 -> enter at h4=54 open
    else if (h4 === 54) { o = 81.4; h = 81.6; l = 81.2; c = 81.5; } // Entry bar (SL ~ 81.4 - 2*ATR ~ 80.2)
    else if (h4 === 55) { o = 75.0; h = 75.2; l = 74.8; c = 75.0; } // Huge gap down past SL!
    else if (h4 > 55) { o = 75.0; h = 75.3; l = 74.9; c = 75.1; }
    for (let m = 0; m < 48; m++) {
      const ts = startTs + (h4 * 48 + m) * 300;
      const barO = m === 0 ? o : c;
      const barC = m === 47 ? c : (o + c) / 2;
      rows.push([ts, barO, Math.max(barO, barC, h), Math.min(barO, barC, l), barC, 100]);
    }
  }
  const trades = simulateV1Engine(cfg, rows, 3000);
  assert.ok(trades.length >= 1, 'Synthetic Donchian breakout must produce at least 1 trade');
  const gapTrade = trades[0];
  assert.equal(gapTrade.reason, 'SL(跳空)', 'Gap-past-SL must be labeled SL(跳空)');
  assert.ok(gapTrade.gapExcessLossUsd > 0, 'gapExcessLossUsd must be strictly positive');
  assert.ok(gapTrade.exit < gapTrade.entry - gapTrade.slDist, 'Exit must fill at gapped open below SL');
  const rpl = getRiskPerLotWithCost('BRUSD', gapTrade.slDist);
  assert.ok(Math.abs(gapTrade.riskPerLotWithCost - rpl) < 1e-6, 'Risk per lot must include spread+comm');
  console.log('✅ Test 4 PASS (Gap-Past-SL Fill & gapExcessLossUsd Field):', {
    reason: gapTrade.reason, exit: gapTrade.exit, gapExcessLossUsd: gapTrade.gapExcessLossUsd,
  });
}

// =====================================================================
// Test 5: Q7 Formal Unseal Gate (Seal Performance When Counts Insufficient)
// =====================================================================
{
  const missDays = evaluateFormalUnseal({ elapsedCalendarDays: 179, baselineClosedTrades: 40, usdjpyClosedTrades: 65 });
  assert.equal(missDays.unsealed, false);
  assert.equal(missDays.metricsSealed, true);
  assert.equal(missDays.nextReviewOffsetDays, 30);

  const missBase = evaluateFormalUnseal({ elapsedCalendarDays: 180, baselineClosedTrades: 34, usdjpyClosedTrades: 60 });
  assert.equal(missBase.unsealed, false);
  assert.equal(missBase.metricsSealed, true);

  const missJpy = evaluateFormalUnseal({ elapsedCalendarDays: 180, baselineClosedTrades: 35, usdjpyClosedTrades: 59 });
  assert.equal(missJpy.unsealed, false);
  assert.equal(missJpy.metricsSealed, true);

  const exactPass = evaluateFormalUnseal({ elapsedCalendarDays: 180, baselineClosedTrades: 35, usdjpyClosedTrades: 60 });
  assert.equal(exactPass.unsealed, true);
  assert.equal(exactPass.metricsSealed, false);
  assert.equal(exactPass.missing.length, 0);
  console.log('✅ Test 5 PASS (Q7 Formal Unseal Gate & 30d Reseal):', { exactPass });
}

// =====================================================================
// Test 6: Q8 USD/JPY Dual-Threshold Inclusion Gate (Relative 15% AND Absolute 1.0pp)
// =====================================================================
{
  // Base DD = 10% -> Relative 15% requires <= 8.50%, Absolute 1.0pp requires <= 9.00% -> binding = 8.50%
  const relPass = evaluateUsdJpyInclusion({ baseMaxDdPct: 10, candMaxDdPct: 8.50, baseStressNetUsd: 500, candStressNetUsd: 500 });
  assert.equal(relPass.accepted, true, '10% -> 8.50% with equal stress net must PASS');

  const relFail = evaluateUsdJpyInclusion({ baseMaxDdPct: 10, candMaxDdPct: 8.51, baseStressNetUsd: 500, candStressNetUsd: 600 });
  assert.equal(relFail.accepted, false, '10% -> 8.51% fails relative 15% threshold');
  assert.equal(relFail.relPass, false);
  assert.equal(relFail.absPass, true);

  // Base DD = 6% -> Relative 15% requires <= 5.10%, Absolute 1.0pp requires <= 5.00% -> binding = 5.00%
  const absPass = evaluateUsdJpyInclusion({ baseMaxDdPct: 6, candMaxDdPct: 5.00, baseStressNetUsd: 500, candStressNetUsd: 500 });
  assert.equal(absPass.accepted, true, '6% -> 5.00% meets both thresholds -> PASS');

  const absFail = evaluateUsdJpyInclusion({ baseMaxDdPct: 6, candMaxDdPct: 5.01, baseStressNetUsd: 500, candStressNetUsd: 600 });
  assert.equal(absFail.accepted, false, '6% -> 5.01% passes rel 15% (5.10%) but fails abs 1.0pp');
  assert.equal(absFail.relPass, true);
  assert.equal(absFail.absPass, false);

  // Stress net profit failure
  const netFail = evaluateUsdJpyInclusion({ baseMaxDdPct: 10, candMaxDdPct: 8.00, baseStressNetUsd: 500, candStressNetUsd: 499.99 });
  assert.equal(netFail.accepted, false, 'Stress net below baseline must FAIL');
  assert.equal(netFail.netPass, false);

  console.log('✅ Test 6 PASS (Q8 USD/JPY Dual-Threshold & Stress Net Gate):', {
    base10Req: relPass.requiredMaxDdPct, base6Req: absPass.requiredMaxDdPct,
  });
}

console.log('\n🎉 ALL 6 V1.3 DUAL-TRACK REGRESSION & FORMAL ACCEPTANCE TESTS PASSED!');
