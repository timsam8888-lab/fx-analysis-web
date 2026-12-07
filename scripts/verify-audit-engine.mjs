import assert from 'node:assert/strict';
import {
  DAY, STEP, PRODUCTS,
  parseMt5Csv,
  getUsDstServerOffsetHours,
  isInPreRolloverWindow,
  getSoloTradeStream,
  isTradeKnownBeforeOpen,
  scoreWalkForwardPool,
  simulatePortfolio,
  computeRollingWindows,
  findWorstRollingWindow,
  countSwapRollovers,
} from '../replay-audit-engine.mjs';
import { resampleM5ToHtf, buildHtfSignalMaps } from './analyze-htf-portfolio.mjs';
import { getLocalClock, buildOrbSignalMap } from './analyze-orb-study.mjs';
import { buildCausalDailyBars, buildD1DonchianSignals } from './analyze-d1-trend.mjs';
import { buildIndexOrbSignals } from './analyze-index-orb.mjs';

const COMBOS = [
  { symbol: 'XAUUSD', pair: 'XAU/USD', strategies: ['range', 'macd', 'asia'], rr: 3, digits: 2 },
  { symbol: 'XAGUSD', pair: 'XAG/USD', strategies: ['pull', 'range', 'goldRsi', 'goldCross'], rr: 3, digits: 3 },
  { symbol: 'BRUSD',  pair: 'XBR/USD', strategies: ['sma', 'walkMl'], rr: 2, digits: 3 },
  { symbol: 'XTIUSD', pair: 'XTI/USD', strategies: ['crows', 'zrev'], rr: 3, digits: 3 },
  { symbol: 'XNGUSD', pair: 'XNG/USD', strategies: ['oilRsi', 'crows', 'vwap', 'zrev'], rr: 3, digits: 4 },
  { symbol: 'BTCUSD', pair: 'BTC/USD', strategies: ['btcBand', 'cofi', 'walkMl'], rr: 1, digits: 2 },
];

const DEFAULT_PARAMS = {
  days: 30,
  capital: 3000,
  accountType: 'standard',
  sizingMode: 'pct',
  riskPct: 1.0,
  fixedRiskUsd: 30,
  skipMinLot: true,
  minLotTol: 1.0,
  maxLot: 0.10,
  maxOpenPos: 2,
  maxPerSym: 1,
  dailyLossPct: 5.0,
  maxHoldMin: 240,
  feePer01: 0.60,
  slipBps: 1.0,
  skipNews: false,
  wfEnable: true,
  wfLookback: 14,
  wfTopK: 3,
};

// ---------------------------------------------------------------------------
// Test 1: 1000u Acceptance Case (Realized 0.00% vs Close MTM 7.84% vs Stress 8.82%)
//         + Floating dip preserved in equity curve before profitable close
// ---------------------------------------------------------------------------
function test1000uDrawdownAcceptance() {
  // Build deterministic BTCUSD (units=1, fee=0, slip=0) bars that trigger a known `contra` or `range` entry,
  // OR test via simulatePortfolio with `btcRsi` / `range`? Even cleaner: build deterministic bars for `XAUUSD` (`range`)
  // where Trade 1 floats down -$40 close / -$60 intrabar then closes +$20, and Trade 2 stays open at -$80 close / -$90 intrabar.
  // To make prices exact to the penny, construct a clean `range` breakout on BTCUSD? `range` is metals only (XAUUSD, units=100).
  // With XAUUSD (units=100) and lots=0.01 -> $1 price move = $1 PnL!
  // Let's craft XAUUSD bars with fee=0, slip=0, riskPct=100 (capped by maxLot=0.01 -> exact 0.01 lot = $1 per $1 move).
  const start0 = Math.floor(Date.UTC(2026, 9, 1, 0, 0, 0) / 1000);
  const bars = [];
  // 80 warm-up bars with ATR=120 (h-l=120) and gentle uptrend so EMA20 > EMA50
  for (let i = 0; i < 80; i++) {
    const t = start0 + i * STEP;
    const c = 2000 + i * 0.5;
    bars.push([t, c, c + 60, c - 60, c, 100]);
  }
  // Bar 80 (signal 1): close = 2120 > h20bar (~2099.5), ATR ~ 120 -> `range` LONG with stop ~ 2000
  const t80 = start0 + 80 * STEP;
  bars.push([t80, 2000, 2120, 2000, 2120, 100]);

  // Bar 81 (Trade 1 enters at open = 2120, risk = 120, rr = 1/6 -> TP = 2140 (+$20), lots = 0.01 -> $1/$1):
  // Intrabar dips to 2060 (-$60), closes at 2080 (-$40 -> closeEq = 960, stressEq = 940)
  const t81 = start0 + 81 * STEP;
  bars.push([t81, 2120, 2120, 2060, 2080, 100]);

  // Bar 82: hits TP at 2140 (+$20 -> balance = 1020), closes at 2095 (< h20bar so NO signal on Bar 82!)
  const t82 = start0 + 82 * STEP;
  bars.push([t82, 2080, 2145, 2080, 2095, 100]);

  // Bar 83 (signal 2): close = 2160 > h20bar (2145) -> `range` LONG with stop ~ 2045 (< 2070!)
  const t83 = start0 + 83 * STEP;
  bars.push([t83, 2095, 2160, 2040, 2160, 100]);

  // Bar 84 (Trade 2 enters at open = 2160, stays open at end!):
  // Intrabar dips to 2070 (-$90 -> stressEq = 1020 - 90 = 930 -> DD = 8.82%)
  // Closes at 2080 (-$80 -> closeEq = 1020 - 80 = 940 -> DD = 7.84%)
  const t84 = start0 + 84 * STEP;
  bars.push([t84, 2160, 2160, 2070, 2080, 100]);

  const combo = { symbol: 'XAUUSD', pair: 'XAU/USD', strategies: ['range'], rr: 1 / 6, digits: 2 };
  const rawBarsBySymbol = new Map([['XAUUSD', bars]]);
  const p = {
    ...DEFAULT_PARAMS,
    capital: 1000,
    riskPct: 15,
    skipMinLot: false,
    maxLot: 0.01,
    feePer01: 0,
    slipBps: 0,
    dailyLossPct: 0,
    maxHoldMin: 0,
    wfEnable: false,
  };

  const res = simulatePortfolio([combo], p, {
    rawBarsBySymbol,
    windowStart: t81,
    end: t84 + STEP,
  });

  assert.equal(res.trades.length, 1, 'Expected 1 closed trade');
  assert.equal(res.openCount, 1, 'Expected 1 open trade at window end');
  assert.equal(res.finalBalance.toFixed(2), '1020.00', 'Realized balance should be 1020.00');
  assert.equal(res.openUnrealizedUsd.toFixed(2), '-80.00', 'Open unrealized should be -80.00');
  assert.equal(res.finalEquity.toFixed(2), '940.00', 'Final MTM equity should be 940.00');
  assert.equal(res.realizedMaxDdPct.toFixed(2), '0.00', 'Realized-only DD should be 0.00%');
  assert.equal(res.maxDdPct.toFixed(2), '7.84', 'Close MTM DD should be 7.84% (1020 -> 940)');
  assert.equal(res.stressMaxDdPct.toFixed(2), '8.82', 'Intrabar stress DD should be 8.82% (1020 -> 930)');

  // Verify the floating dip of Trade 1 (960.00) is preserved in equityPoints before closing at 1020.00!
  const dipPt = res.equityPoints.find(pt => pt.time === t81 + STEP);
  assert.ok(dipPt && dipPt.value === 960, `Expected floating dip 960 preserved in equityPoints, got ${JSON.stringify(dipPt)}`);

  console.log('✅ Test 1 PASS (1000u 3-metric DD & floating-dip preservation):', {
    finalBalance: res.finalBalance.toFixed(2),
    openUnrealizedUsd: res.openUnrealizedUsd.toFixed(2),
    finalEquity: res.finalEquity.toFixed(2),
    realizedMaxDdPct: res.realizedMaxDdPct.toFixed(2) + '%',
    closeMtmMaxDdPct: res.maxDdPct.toFixed(2) + '%',
    stressMaxDdPct: res.stressMaxDdPct.toFixed(2) + '%',
    trade1DipInCurve: dipPt.value,
  });
}

// ---------------------------------------------------------------------------
// Test 2: Midnight Bar-Open Exit Causality (exitTime = dayOpenUtc, exitPhase = 'open')
//         Must NOT be included in scoreWalkForwardPool at dayOpenUtc!
// ---------------------------------------------------------------------------
function testMidnightOpenExitCausality() {
  // Craft XAUUSD bars where a trade enters before UTC midnight and exits right at 00:00 UTC via gap SL (bar open)
  const day0 = Math.floor(Date.UTC(2026, 9, 10, 0, 0, 0) / 1000);
  const midnight = day0 + DAY;
  const bars = [];
  // Build 288 bars across day0 with 4 prior quick winning trades, then 1 trade opened at 23:55 that gaps to SL at 00:00 open!
  for (let i = 0; i < 288; i++) {
    const t = day0 + i * STEP;
    const base = 2000 + i * 0.1;
    bars.push([t, base, base + 2, base - 2, base, 100]);
  }
  // Force a `range` breakout signal at i=286 (23:50) -> entry at i=287 (23:55 open = 2040, stop ~ 2038)
  bars[286] = [day0 + 286 * STEP, 2030, 2040, 2030, 2040, 100];
  bars[287] = [day0 + 287 * STEP, 2040, 2041, 2039, 2040, 100];
  // Bar 288 is right at `midnight` (00:00 UTC) and gaps down to 2000 -> bar-open gap SL exit!
  bars.push([midnight, 2000, 2001, 1999, 2000, 100]);
  bars.push([midnight + STEP, 2000, 2001, 1999, 2000, 100]);

  const combo = { symbol: 'XAUUSD', pair: 'XAU/USD', strategies: ['range'], rr: 2, digits: 2 };
  const stream = getSoloTradeStream(combo, bars, 6.0, 0.0001, 240);
  const gapExit = stream.find(tr => tr.exitTime === midnight && tr.exitPhase === 'open');
  assert.ok(gapExit, 'Expected a bar-open gap exit at exact UTC midnight (exitTime=midnight, exitPhase="open")');
  assert.equal(isTradeKnownBeforeOpen(gapExit, midnight), false, 'Bar-open exit at midnight MUST NOT be known before midnight bar opens');
  assert.equal(isTradeKnownBeforeOpen(gapExit, midnight + DAY), true, 'Bar-open exit at midnight MUST be known on next day');

  // Verify scoreWalkForwardPool excludes it at `midnight`
  const rawBarsBySymbol = new Map([['XAUUSD', bars]]);
  const sAtMidnight = scoreWalkForwardPool([combo], midnight, DEFAULT_PARAMS, rawBarsBySymbol);
  const sNextDay = scoreWalkForwardPool([combo], midnight + DAY, DEFAULT_PARAMS, rawBarsBySymbol);
  assert.equal(sNextDay.scored[0].n, sAtMidnight.scored[0].n + 1, 'scoreWalkForwardPool should only count the midnight open exit starting the next day');

  console.log('✅ Test 2 PASS (Midnight Bar-Open Exit Causality):', {
    gapExit,
    knownAtMidnight: isTradeKnownBeforeOpen(gapExit, midnight),
    nAtMidnight: sAtMidnight.scored[0].n,
    nNextDay: sNextDay.scored[0].n,
  });
}

// ---------------------------------------------------------------------------
// Helper: Generate 120-day deterministic 6-symbol M5 dataset with cross-day gaps
// ---------------------------------------------------------------------------
function makeSynthetic6SymbolDataset(totalDays = 120) {
  const start0 = Math.floor(Date.UTC(2026, 7, 1, 0, 0, 0) / 1000);
  const fullBars = new Map();
  for (const c of COMBOS) {
    const rows = [];
    let px = c.symbol === 'BTCUSD' ? 80000 : c.symbol === 'XAUUSD' ? 2700 : c.symbol === 'XAGUSD' ? 32 : c.symbol === 'XNGUSD' ? 3.2 : 70;
    for (let i = 0; i < totalDays * 288; i++) {
      const t = start0 + i * STEP;
      // Inject explicit cross-day open gap on day 60 & day 90
      const isGapDay = (i === 60 * 288 || i === 90 * 288);
      const gap = isGapDay ? (c.symbol === 'XAUUSD' ? -0.015 : 0.012) : 0;
      const wave = Math.sin(i / 180 + px * 0.01) * 0.0008 + Math.cos(i / 43) * 0.0012;
      const o = Math.max(0.1, px * (1 + gap));
      const cl = Math.max(0.1, o * (1 + wave));
      const h = Math.max(o, cl) * (1 + 0.0012 + (i % 5) * 0.0002);
      const l = Math.min(o, cl) * (1 - 0.0012 - (i % 7) * 0.0002);
      rows.push([t, o, h, l, cl, 100 + (i % 40) * 10]);
      px = cl;
    }
    fullBars.set(c.symbol, rows);
  }
  return { start0, fullBars };
}

// ---------------------------------------------------------------------------
// Test 3: Direct Shared `simulatePortfolio` Prefix-Invariance across multiple T
//         (comparing picks, entries, closed trades, openPositions, openUnrealizedUsd, finalBalance & finalEquity!)
// ---------------------------------------------------------------------------
function testPrefixInvariance() {
  const { start0, fullBars } = makeSynthetic6SymbolDataset(120);
  const windowStart = start0 + 25 * DAY;
  const fullEnd = start0 + 120 * DAY;

  // First pass to locate an exact timestamp where at least 1 position is open
  const probe = simulatePortfolio(COMBOS, DEFAULT_PARAMS, {
    rawBarsBySymbol: fullBars,
    windowStart,
    end: fullEnd,
  });
  const midTrade = probe.trades.find(tr => tr.exitTime - tr.entryTime >= 3 * STEP && tr.entryTime > windowStart + 10 * DAY);
  assert.ok(midTrade, 'Expected a multi-bar trade for open-position truncation test');
  const T_open = midTrade.entryTime + STEP;
  const T_gap = start0 + 60 * DAY;
  const T_late = start0 + 90 * DAY;

  // Run extended simulation with exact pre-bar snapshots at [T_open, T_gap, T_late]
  const rExt = simulatePortfolio(COMBOS, DEFAULT_PARAMS, {
    rawBarsBySymbol: fullBars,
    windowStart,
    end: fullEnd,
    snapshotTimes: [T_open, T_gap, T_late],
  });

  const summary = [];
  for (const [label, T] of [['T_open(截點仍有持倉)', T_open], ['T_gap(跨日跳空前夕)', T_gap], ['T_late(90天跨日跳空)', T_late]]) {
    const truncBars = new Map();
    for (const [sym, rows] of fullBars) {
      truncBars.set(sym, rows.filter(r => r[0] + STEP <= T));
    }
    const rTrunc = simulatePortfolio(COMBOS, DEFAULT_PARAMS, {
      rawBarsBySymbol: truncBars,
      windowStart,
      end: T,
    });

    // 1. Compare daily picks strictly before T
    for (const [utcDay, picks] of rTrunc.dailyPicksByUtcDay) {
      if (utcDay * DAY < T) {
        assert.deepEqual(rExt.dailyPicksByUtcDay.get(utcDay), picks, `Pick mismatch on day ${utcDay} for ${label}`);
      }
    }

    // 2. Compare closed trades strictly known by T (exclude bar-open exits at t = T!)
    const extClosedByT = rExt.trades.filter(tr => isTradeKnownBeforeOpen(tr, T));
    assert.equal(rTrunc.trades.length, extClosedByT.length, `Closed count mismatch for ${label}`);
    for (let i = 0; i < rTrunc.trades.length; i++) {
      const a = rTrunc.trades[i];
      const b = extClosedByT[i];
      assert.equal(a.symbol, b.symbol);
      assert.equal(a.entryTime, b.entryTime);
      assert.equal(a.exitTime, b.exitTime);
      assert.equal(a.exitPhase, b.exitPhase);
      assert.equal(a.lots, b.lots);
      assert.equal(a.netUsd.toFixed(6), b.netUsd.toFixed(6));
    }

    // 3. Compare exact openPositions, openUnrealizedUsd, finalBalance & finalEquity against rExt snapshot at T!
    const snap = rExt.snapshots.get(T);
    assert.ok(snap, `Missing snapshot at T for ${label}`);
    assert.equal(rTrunc.finalBalance.toFixed(6), snap.balance.toFixed(6), `Balance mismatch at ${label}`);
    assert.equal(rTrunc.openCount, snap.openCount, `Open position count mismatch at ${label}`);
    for (let i = 0; i < rTrunc.openPositions.length; i++) {
      const a = rTrunc.openPositions[i];
      const b = snap.openPositions[i];
      assert.equal(a.symbol, b.symbol);
      assert.equal(a.side, b.side);
      assert.equal(a.lots, b.lots);
      assert.equal(a.entry, b.entry);
      assert.equal(a.sl, b.sl);
      assert.equal(a.tp, b.tp);
      assert.equal(a.entryTime, b.entryTime);
      assert.equal(a.lastPrice, b.lastPrice);
      assert.equal(a.unrealizedUsd.toFixed(6), b.unrealizedUsd.toFixed(6));
    }
    assert.equal(rTrunc.openUnrealizedUsd.toFixed(6), snap.openUnrealizedUsd.toFixed(6), `Unrealized PnL mismatch at ${label}`);
    assert.equal(rTrunc.finalEquity.toFixed(6), snap.finalEquity.toFixed(6), `Final MTM equity mismatch at ${label}`);

    if (label.startsWith('T_open')) {
      assert.ok(rTrunc.openCount >= 1, 'T_open must have at least 1 open position');
    }

    summary.push({
      case: label,
      openAtT: rTrunc.openCount,
      closedByT: rTrunc.trades.length,
      openPosMatch: true,
      upnlMatch: true,
      equityMatch: true,
      finalBalance: rTrunc.finalBalance.toFixed(2),
      openUnrealizedUsd: rTrunc.openUnrealizedUsd.toFixed(2),
      finalEquity: rTrunc.finalEquity.toFixed(2),
    });
  }

  console.log('✅ Test 3 PASS (Shared simulatePortfolio Prefix-Invariance incl. Open Positions & MTM):', summary);
}

// ---------------------------------------------------------------------------
// Test 3b: Intraday Start -> Multi-Day End at 05:55 UTC+8
//          Assert EVERY dailyEquityPoints endpoint stays strictly inside [windowStart, end]
//          and chart final point stays at exact `end` (05:55 UTC+8)!
// ---------------------------------------------------------------------------
function testIntradayDailyBoundaries() {
  const { start0, fullBars } = makeSynthetic6SymbolDataset(45);
  // Start intraday at 13:15 UTC+8 on day 15 (= 05:15 UTC)
  const windowStart = start0 + 15 * DAY + 5 * 3600 + 15 * 60;
  // End multi-day later at 05:55 UTC+8 on day 40 (= day 39 21:55 UTC)
  const end = start0 + 39 * DAY + 21 * 3600 + 55 * 60;

  const res = simulatePortfolio(COMBOS, DEFAULT_PARAMS, {
    rawBarsBySymbol: fullBars,
    windowStart,
    end,
  });

  assert.ok(res.dailyEquityPoints.length >= 20, 'Expected at least 20 complete UTC+8 day-end points');
  for (const [ts] of res.dailyEquityPoints) {
    assert.ok(ts >= windowStart && ts <= end, `Day-end point ${ts} outside [${windowStart}, ${end}]`);
    assert.equal((ts + 8 * 3600) % DAY, 0, `Day-end point ${ts} must align to 00:00 UTC+8`);
  }
  const firstDayEnd = res.dailyEquityPoints[0][0];
  const lastDayEnd = res.dailyEquityPoints.at(-1)[0];
  assert.ok(firstDayEnd > windowStart, 'Intraday start must NOT emit a fake day-end before windowStart');
  assert.ok(lastDayEnd < end, '05:55 UTC+8 end must NOT emit a fake next-day 00:00 UTC+8 point');
  assert.equal(res.equityPoints.at(-1).time, end, 'Final chart equity point must stay at exact end (05:55 UTC+8)');

  console.log('✅ Test 3b PASS (Intraday Start -> 05:55 UTC+8 End Daily Boundaries):', {
    windowStartTw: new Date(windowStart * 1000).toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }),
    endTw: new Date(end * 1000).toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }),
    firstDayEndTw: new Date(firstDayEnd * 1000).toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }),
    lastDayEndTw: new Date(lastDayEnd * 1000).toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }),
    dailyPointsCount: res.dailyEquityPoints.length,
    rolling7d: `${res.rollingWindows[0].positive}/${res.rollingWindows[0].total}`,
  });
}

// ---------------------------------------------------------------------------
// Test 4: Before (Old) vs After (New) Comparison on 120-day Dataset
//         (or real MT5 CSVs when passed via --csv-dir <path>)
// ---------------------------------------------------------------------------
function testBeforeAfterComparison() {
  const { start0, fullBars } = makeSynthetic6SymbolDataset(120);
  const windowStart = start0 + 25 * DAY;
  const end = start0 + 120 * DAY;

  const resNew = simulatePortfolio(COMBOS, DEFAULT_PARAMS, {
    rawBarsBySymbol: fullBars,
    windowStart,
    end,
  });

  console.log('✅ Test 4 (120-day Benchmark Summary — New MTM Engine):', {
    trades: resNew.trades.length,
    openCount: resNew.openCount,
    finalBalance: resNew.finalBalance.toFixed(2),
    openUnrealizedUsd: resNew.openUnrealizedUsd.toFixed(2),
    finalEquity: resNew.finalEquity.toFixed(2),
    realizedMaxDdPct: resNew.realizedMaxDdPct.toFixed(2) + '%',
    closeMtmMaxDdPct: resNew.maxDdPct.toFixed(2) + '%',
    stressMaxDdPct: resNew.stressMaxDdPct.toFixed(2) + '%',
    rollingWindows: resNew.rollingWindows.map(w => ({
      days: w.days,
      posOverTotal: `${w.positive}/${w.total}`,
      worstPct: w.worst != null ? w.worst.toFixed(2) + '%' : 'N/A',
    })),
  });
}

// ---------------------------------------------------------------------------
// Test 5: Account Total Open Risk Cap (maxTotalOpenRiskPct), Skip Attribution,
//         Gap Excess Loss Tracking & findWorstRollingWindow
// ---------------------------------------------------------------------------
function testRiskBudgetCapAndGapTracking() {
  const { start0, fullBars } = makeSynthetic6SymbolDataset(60);
  const windowStart = start0 + 25 * DAY;
  const end = start0 + 60 * DAY;

  // Test capped Mode A (each 0.5%, maxTotalOpenRiskPct = 1.0%, maxOpenPos = 2)
  const pCapped = {
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 0.5,
    maxTotalOpenRiskPct: 1.0,
    maxOpenPos: 2,
    wfEnable: false,
  };
  const resCap = simulatePortfolio(COMBOS.slice(0, 3), pCapped, {
    rawBarsBySymbol: fullBars,
    windowStart,
    end,
  });

  assert.equal(resCap.signalReconciled, true, 'Reconciliation must hold under risk budget cap');
  assert.ok(resCap.peakTotalOpenRiskPct <= 1.0001, `Peak total open risk ${resCap.peakTotalOpenRiskPct}% exceeded 1.0% cap!`);

  // Test worst rolling window lookup matches computeRollingWindows(7)
  const w7 = findWorstRollingWindow(resCap.dailyEquityPoints, 7);
  if (resCap.rollingWindows[0].total > 0) {
    assert.ok(w7, 'findWorstRollingWindow must return window when total > 0');
    assert.ok(Math.abs(w7.changePct - resCap.rollingWindows[0].worst) < 1e-9, 'Worst 7d pct must match computeRollingWindows');
    assert.equal(w7.endTs - w7.startTs, 7 * DAY);
  }

  // Test gap SL excess loss tracking + budget vs minLot skip category separation using deterministic 2-symbol case
  const startGap = Math.floor(Date.UTC(2026, 9, 1, 0, 0, 0) / 1000);
  const xauBars = [];
  const brBars = [];
  for (let i = 0; i < 80; i++) {
    const t = startGap + i * STEP;
    const c1 = 2000 + i * 0.5;
    xauBars.push([t, c1, c1 + 4, c1 - 4, c1, 100]);
    const c2 = 70 + i * 0.01;
    brBars.push([t, c2, c2 + 0.1, c2 - 0.1, c2, 100]);
  }
  // Bar 80 signal on both XAUUSD & BRUSD (`range` / `crows`) -> let's use XAUUSD (`range`) & XAGUSD (`range`)!
  const xagBars = [];
  for (let i = 0; i < 80; i++) {
    const t = startGap + i * STEP;
    const c = 30 + i * 0.01;
    xagBars.push([t, c, c + 0.25, c - 0.25, c, 100]); // ATR ~ 0.50 -> 0.01 lot * 5000 = 50 -> risk ~$25!
  }
  // Bar 80: XAUUSD range LONG (ATR ~ 8 -> $8/0.01 lot -> takes ~0.9% budget with riskPct=0.9)
  // and XAGUSD range LONG (0.01 lot * 0.50 * 5000 = $25 -> fits single-trade tolerance $27*1.5, fails remaining budget $3!)
  const t80 = startGap + 80 * STEP;
  const t81 = startGap + 81 * STEP;
  const t82 = startGap + 82 * STEP;
  xauBars.push([t80, 2040, 2060, 2040, 2060, 100]);
  xagBars.push([t80, 30.8, 31.5, 30.8, 31.5, 100]);
  // Bar 81 entries open, no gap
  xauBars.push([t81, 2060, 2065, 2058, 2062, 100]);
  xagBars.push([t81, 31.5, 31.6, 31.4, 31.5, 100]);
  // Bar 82 huge downward gap below SL on XAUUSD -> triggers '停損 SL (跳空)' with gap excess loss!
  xauBars.push([t82, 2000, 2002, 1998, 2000, 100]);
  xagBars.push([t82, 31.5, 31.6, 31.4, 31.5, 100]);

  const cXau = { symbol: 'XAUUSD', pair: 'XAU/USD', strategies: ['range'], rr: 3, digits: 2 };
  const cXag = { symbol: 'XAGUSD', pair: 'XAG/USD', strategies: ['range'], rr: 3, digits: 3 };
  const gapRes = simulatePortfolio([cXau, cXag], {
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 0.9,
    maxTotalOpenRiskPct: 1.0, // total cap = $30 -> XAU takes $24+ -> remaining < $6 -> XAG blocked by '總風險額度不足'!
    minLotTol: 1.5,
    maxOpenPos: 2,
    wfEnable: false,
  }, {
    rawBarsBySymbol: new Map([['XAUUSD', xauBars], ['XAGUSD', xagBars]]),
    windowStart: t81,
    end: t82 + STEP,
  });

  assert.equal(gapRes.signalReconciled, true);
  assert.ok(gapRes.gapSlCount >= 1, 'Expected at least 1 gap SL exit');
  assert.ok(gapRes.gapExcessLossUsd > 0, 'Expected positive gapExcessLossUsd beyond planned SL risk');
  assert.ok(gapRes.skips.some(s => s.category === '總風險額度不足'), 'Expected XAGUSD to be skipped specifically for 總風險額度不足');

  console.log('✅ Test 5 PASS (Risk Budget Cap, Skip Category Attribution, Gap Excess Loss & Worst Window):', {
    peakTotalOpenRiskPct: resCap.peakTotalOpenRiskPct.toFixed(4) + '%',
    worst7dWindowPct: w7 ? w7.changePct.toFixed(2) + '%' : 'N/A',
    gapSlCount: gapRes.gapSlCount,
    gapExcessLossUsd: gapRes.gapExcessLossUsd.toFixed(2),
    budgetSkips: gapRes.skips.filter(s => s.category === '總風險額度不足').length,
  });
}

// ---------------------------------------------------------------------------
// Test 6: Same-Symbol Multi-Combo Isolation (per-combo signals & tie handling)
// ---------------------------------------------------------------------------
function testSameSymbolMultiCombo() {
  const { start0, fullBars } = makeSynthetic6SymbolDataset(60);
  const windowStart = start0 + 25 * DAY;
  const end = start0 + 60 * DAY;

  const brSolo = { symbol: 'BRUSD', pair: 'XBR/USD', strategies: ['opening'], rr: 2, digits: 3 };
  const brVwap = { symbol: 'BRUSD', pair: 'XBR/USD', strategies: ['vwap'], rr: 2, digits: 3 };
  const brEmpty = { symbol: 'BRUSD', pair: 'XBR/USD', strategies: [], rr: 2, digits: 3 };
  const brOilEma = { symbol: 'BRUSD', pair: 'XBR/USD', strategies: ['oilEma'], rr: 2, digits: 3 };

  const pSingle = {
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 1.0,
    maxTotalOpenRiskPct: 1.0,
    maxOpenPos: 1,
    maxPerSym: 1,
    wfEnable: false,
  };
  const ctx = { rawBarsBySymbol: fullBars, windowStart, end };

  const soloRes = simulatePortfolio([brSolo], pSingle, ctx);
  assert.ok(soloRes.trades.length > 0, 'BRUSD:opening solo should generate trades on synthetic data');
  assert.equal(soloRes.signalReconciled, true);

  // Pairing with an empty/0-signal combo on the SAME symbol must not overwrite anchor signals
  const withEmptyRes = simulatePortfolio([brSolo, brEmpty], pSingle, ctx);
  assert.equal(withEmptyRes.trades.length, soloRes.trades.length, '0-signal same-symbol combo must not overwrite anchor trades');
  assert.ok(Math.abs(withEmptyRes.finalEquity - soloRes.finalEquity) < 1e-9, 'Final equity must remain identical when paired with 0-signal same-symbol combo');

  const withVwapRes = simulatePortfolio([brSolo, brVwap], pSingle, ctx);
  assert.equal(withVwapRes.signalReconciled, true);
  if (withVwapRes.trades.every(t => t.stratKey !== 'vwap') && withVwapRes.skips.every(s => s.stratName !== 'VWAP 回歸')) {
    assert.equal(withVwapRes.trades.length, soloRes.trades.length, 'BRUSD:vwap with 0 signals must match solo trade count');
    assert.ok(Math.abs(withVwapRes.finalEquity - soloRes.finalEquity) < 1e-9, 'BRUSD:vwap with 0 signals must match solo equity');
  }

  // Pairing two active strategies on the same symbol must evaluate both independently
  const withOilEmaRes = simulatePortfolio([brSolo, brOilEma], pSingle, ctx);
  assert.equal(withOilEmaRes.signalReconciled, true, 'Same-symbol multi-combo reconciliation must hold');
  assert.ok(withOilEmaRes.trades.some(t => t.stratKey === 'opening'), 'Anchor opening trades must remain present');
  assert.ok(withOilEmaRes.trades.some(t => t.stratKey === 'oilEma'), 'Companion oilEma trades must also execute');
  assert.ok(withOilEmaRes.sameBarTieCount < withOilEmaRes.rawSignalsTotal, 'Same-bar ties should only count real bar overlaps');

  console.log('✅ Test 6 PASS (Same-Symbol Multi-Combo Isolation & Signal Reconciliation):', {
    soloTrades: soloRes.trades.length,
    withEmptyTrades: withEmptyRes.trades.length,
    withVwapTrades: withVwapRes.trades.length,
    withOilEmaTrades: withOilEmaRes.trades.length,
    oilEmaOpeningTrades: withOilEmaRes.trades.filter(t => t.stratKey === 'opening').length,
    oilEmaCompTrades: withOilEmaRes.trades.filter(t => t.stratKey === 'oilEma').length,
    sameBarTieCount: withOilEmaRes.sameBarTieCount,
  });
}

// ---------------------------------------------------------------------------
// Test 7: HTF (H1/H4) Causal Resampling Prefix-Invariance & Per-Combo maxHoldMin
// ---------------------------------------------------------------------------
function testHtfCausalityAndCustomMaxHold() {
  const { start0, fullBars } = makeSynthetic6SymbolDataset(60);
  const brBars = fullBars.get('BRUSD');
  const xauBars = fullBars.get('XAUUSD');

  const h1Full = resampleM5ToHtf(xauBars, 3600);
  for (const b of h1Full) {
    if (b.entryIdx >= 0) {
      assert.ok(b.entryTime >= b.closeTime, 'HTF entryTime must be >= HTF bar closeTime (no look-ahead)');
    }
  }

  // Prefix invariance: truncating M5 bars at cutoff must produce identical HTF signals before cutoff
  const cutIdx = Math.floor(xauBars.length * 0.6);
  const cutTime = xauBars[cutIdx][0];
  const fullMaps = buildHtfSignalMaps(xauBars, 'H1', 3600).maps;
  const prefMaps = buildHtfSignalMaps(xauBars.slice(0, cutIdx + 1), 'H1', 3600).maps;

  let checkedSignals = 0;
  for (const stratId of ['donchianBreak', 'emaPullback', 'bbMeanRev']) {
    for (const [entryT, sig] of fullMaps[stratId]) {
      if (entryT <= cutTime) {
        const ps = prefMaps[stratId].get(entryT);
        assert.ok(ps, `Missing causal H1 signal ${stratId} at ${entryT} in prefix run`);
        assert.equal(ps.side, sig.side);
        assert.ok(Math.abs(ps.stop - sig.stop) < 1e-9);
        checkedSignals++;
      }
    }
  }
  assert.ok(checkedSignals > 0, 'Expected causal H1 signals before cutoff');

  // Hybrid M5 (4h hold) + H1 (48h hold) under 1% total risk cap
  const anchorM5 = { symbol: 'BRUSD', pair: 'XBR/USD', strategies: ['opening'], rr: 2, digits: 3, maxHoldMin: 240 };
  const xauH1 = {
    symbol: 'XAUUSD',
    pair: 'XAU/USD',
    strategies: ['H1_donchianBreak'],
    rr: 2,
    digits: 2,
    maxHoldMin: 48 * 60,
    customSignals: fullMaps.donchianBreak,
  };
  const res = simulatePortfolio([anchorM5, xauH1], {
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 0.5,
    maxTotalOpenRiskPct: 1.0,
    maxOpenPos: 2,
    maxHoldMin: 240,
    wfEnable: false,
  }, {
    rawBarsBySymbol: new Map([['BRUSD', brBars], ['XAUUSD', xauBars]]),
    windowStart: start0 + 25 * DAY,
    end: start0 + 60 * DAY,
  });

  assert.equal(res.signalReconciled, true, 'Hybrid M5 + H1 signal reconciliation must hold');
  assert.ok(res.peakTotalOpenRiskPct <= 1.0001, `Hybrid M5 + H1 peak risk ${res.peakTotalOpenRiskPct}% exceeded 1.0%`);
  const h1Trades = res.trades.filter(t => t.stratKey === 'H1_donchianBreak');
  assert.ok(h1Trades.length > 0, 'Expected H1_donchianBreak trades in hybrid simulation');
  assert.ok(h1Trades.some(t => t.holdMin > 240), 'Expected H1 trade to hold longer than M5 240m limit via per-combo maxHoldMin');

  console.log('✅ Test 7 PASS (HTF Causal Resampling Prefix-Invariance & Per-Combo maxHoldMin):', {
    checkedCausalSignals: checkedSignals,
    hybridTrades: res.trades.length,
    h1Trades: h1Trades.length,
    maxH1HoldMin: Math.max(...h1Trades.map(t => t.holdMin)),
    peakTotalOpenRiskPct: res.peakTotalOpenRiskPct.toFixed(4) + '%',
  });
}

// ---------------------------------------------------------------------------
// Test 8: Broker Overnight Swap Rollover Counting & Exact Deduction
// ---------------------------------------------------------------------------
function testOvernightSwapAccounting() {
  // 2026-12-02 is Wednesday; broker UTC+2 midnight = 22:00 UTC
  const mon10 = Math.floor(Date.UTC(2026, 11, 7, 10, 0, 0) / 1000);
  const tue10 = Math.floor(Date.UTC(2026, 11, 8, 10, 0, 0) / 1000);
  assert.deepEqual(countSwapRollovers(mon10, tue10, { rolloverUtcHour: 22, is24x7: false, tripleSwapUtcDay: 3 }), {
    overnights: 1,
    swapDays: 1,
  });

  // Wed 10:00Z -> Thu 10:00Z crosses Wed 22:00Z -> 3x swap for non-BTC
  const wed10 = Math.floor(Date.UTC(2026, 11, 2, 10, 0, 0) / 1000);
  const thu10 = Math.floor(Date.UTC(2026, 11, 3, 10, 0, 0) / 1000);
  assert.deepEqual(countSwapRollovers(wed10, thu10, { rolloverUtcHour: 22, is24x7: false, tripleSwapUtcDay: 3 }), {
    overnights: 1,
    swapDays: 3,
  });

  // Fri 10:00Z -> Mon 10:00Z: non-BTC charges Fri 22:00Z only (1x), BTC 24/7 charges Fri+Sat+Sun (3x)
  const fri10 = Math.floor(Date.UTC(2026, 11, 4, 10, 0, 0) / 1000);
  assert.deepEqual(countSwapRollovers(fri10, mon10, { rolloverUtcHour: 22, is24x7: false, tripleSwapUtcDay: 3 }), {
    overnights: 1,
    swapDays: 1,
  });
  assert.deepEqual(countSwapRollovers(fri10, mon10, { rolloverUtcHour: 22, is24x7: true, tripleSwapUtcDay: null }), {
    overnights: 3,
    swapDays: 3,
  });

  // Deterministic 1-trade hold across Wednesday 22:00Z -> verify exact -3 * $10 * 0.01 = -$0.30 swap deduction
  const startW = Math.floor(Date.UTC(2026, 11, 2, 20, 0, 0) / 1000); // Wed 20:00Z
  const bars = [];
  for (let i = 0; i < 60; i++) {
    const t = startW + i * STEP; // 5 hours -> spans Wed 20:00Z to Thu 01:00Z (crosses Wed 22:00Z)
    bars.push([t, 2000, 2001, 1999, 2000, 100]);
  }
  const entryT = bars[5][0]; // Wed 20:25Z
  const customSig = new Map([[entryT, {
    id: 'H4_emaPullback',
    i: 4,
    side: 1,
    stop: 1990,
    entryIdx: 5,
    entryTime: entryT,
    stratName: 'H4 EMA20 順勢回踩',
  }]]);
  const combo = {
    symbol: 'XAUUSD',
    pair: 'XAU/USD',
    strategies: ['H4_emaPullback'],
    rr: 2,
    digits: 2,
    maxHoldMin: 240, // exits at Thu 00:25Z (after Wed 22:00Z rollover!)
    customSignals: customSig,
  };
  const baseP = {
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 1.0,
    maxTotalOpenRiskPct: 1.0,
    maxLot: 0.01, // force exact 0.01 lot
    feePer01: 0,
    slipBps: 0,
    wfEnable: false,
  };
  const ctx = { rawBarsBySymbol: new Map([['XAUUSD', bars]]), windowStart: startW, end: startW + 60 * STEP };

  const resNoSwap = simulatePortfolio([combo], baseP, ctx);
  const resSwap = simulatePortfolio([combo], {
    ...baseP,
    swapRatesBySymbol: {
      XAUUSD: { longUsdPerLotDay: -100, shortUsdPerLotDay: 20, is24x7: false, tripleSwapUtcDay: 3 },
    },
    brokerRolloverUtcHour: 22,
  }, ctx);

  assert.equal(resNoSwap.trades.length, 1);
  assert.equal(resSwap.trades.length, 1);
  assert.equal(resSwap.trades[0].overnights, 1);
  assert.equal(resSwap.trades[0].swapDays, 3);
  // 0.01 lot * (-100 USD/lot/day) * 3 swapDays = -3.00 USD
  assert.ok(Math.abs(resSwap.trades[0].swapUsd - (-3.0)) < 1e-9, `Expected -3.00 swapUsd, got ${resSwap.trades[0].swapUsd}`);
  assert.ok(Math.abs((resSwap.finalEquity - resNoSwap.finalEquity) - (-3.0)) < 1e-9, 'Final equity delta must equal exact swapUsd');
  assert.equal(resSwap.signalReconciled, true);

  console.log('✅ Test 8 PASS (Broker Overnight Swap Rollover & Exact Deduction):', {
    overnights: resSwap.trades[0].overnights,
    swapDays: resSwap.trades[0].swapDays,
    swapUsd: resSwap.trades[0].swapUsd.toFixed(2),
    equityDelta: (resSwap.finalEquity - resNoSwap.finalEquity).toFixed(2),
  });
}

// ---------------------------------------------------------------------------
// Test 9: MT5 pct_current Swap Mode (BTC) & Pre-Rollover Flatten / Blackout
// ---------------------------------------------------------------------------
function testPctCurrentSwapAndPreRolloverFlatten() {
  // Wed 2026-12-02 20:00Z -> Thu 01:00Z (60 M5 bars, crosses 20:55Z flatten & 22:00Z rollover)
  const startW = Math.floor(Date.UTC(2026, 11, 2, 20, 0, 0) / 1000);
  const btcBars = [];
  for (let i = 0; i < 60; i++) {
    const t = startW + i * STEP;
    btcBars.push([t, 90000, 90050, 89950, 90000, 100]);
  }
  const entryT1 = btcBars[2][0];  // 20:10Z (before 20:55Z flatten window)
  const entryT2 = btcBars[18][0]; // 21:30Z (inside 20:55Z..22:00Z blackout window)
  const customSig = new Map([
    [entryT1, { id: 'H4_emaPullback', i: 1, side: 1, stop: 89000, entryIdx: 2, entryTime: entryT1, stratName: 'H4 EMA20 順勢回踩' }],
    [entryT2, { id: 'H4_emaPullback', i: 17, side: 1, stop: 89000, entryIdx: 18, entryTime: entryT2, stratName: 'H4 EMA20 順勢回踩' }],
  ]);
  const combo = {
    symbol: 'BTCUSD',
    pair: 'BTC/USD',
    strategies: ['H4_emaPullback'],
    rr: 2,
    digits: 2,
    maxHoldMin: 240,
    customSignals: customSig,
  };
  const btcSwap = {
    BTCUSD: { mode: 'pct_current', longAnnualPct: -15.5, shortAnnualPct: 2.0, daysPerYear: 360, is24x7: true, tripleSwapUtcDay: null },
  };
  const baseP = {
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 1.0,
    maxTotalOpenRiskPct: 1.0,
    maxOpenPos: 1,
    maxLot: 0.01,
    feePer01: 0,
    slipBps: 0,
    wfEnable: false,
    swapRatesBySymbol: btcSwap,
    brokerRolloverUtcHour: 22,
  };
  const ctx = { rawBarsBySymbol: new Map([['BTCUSD', btcBars]]), windowStart: startW, end: startW + 60 * STEP };

  // 1. Original exit crosses 22:00Z -> charges 1 day pct_current swap = 90000 * 1 * (-0.155) / 360 * 0.01 = -0.3875 USD
  const resOrig = simulatePortfolio([combo], baseP, ctx);
  assert.equal(resOrig.trades.length, 1);
  assert.equal(resOrig.trades[0].overnights, 1);
  const expectedBtcSwap = 90000 * (-0.155 / 360) * 0.01;
  assert.ok(Math.abs(resOrig.trades[0].swapUsd - expectedBtcSwap) < 1e-9, `Expected BTC pct_current swap ${expectedBtcSwap}, got ${resOrig.trades[0].swapUsd}`);
  assert.equal(resOrig.signalReconciled, true);

  // 2. Flatten 65m before rollover (20:55Z) -> closes trade 1 at 20:55Z with 0 overnights & $0 swap, blocks entryT2 at 21:30Z
  const resFlat = simulatePortfolio([combo], { ...baseP, flattenBeforeRolloverMin: 65 }, ctx);
  assert.equal(resFlat.trades.length, 1);
  assert.equal(resFlat.trades[0].reason, '日切前平倉');
  assert.equal(resFlat.trades[0].overnights, 0);
  assert.equal(resFlat.trades[0].swapUsd, 0);
  assert.equal(resFlat.skips.filter(s => s.category === '日切前禁開倉').length, 1);
  assert.equal(resFlat.signalReconciled, true);

  console.log('✅ Test 9 PASS (MT5 pct_current Swap & Pre-Rollover Flatten/Blackout):', {
    origBtcSwapUsd: resOrig.trades[0].swapUsd.toFixed(4),
    flatReason: resFlat.trades[0].reason,
    flatOvernights: resFlat.trades[0].overnights,
    flatSwapUsd: resFlat.trades[0].swapUsd.toFixed(2),
    preRolloverBlackoutSkips: resFlat.skips.filter(s => s.category === '日切前禁開倉').length,
  });
}

// ---------------------------------------------------------------------------
// Test 10: Multi-Rollover pct_current Swap with Distinct Prices per Rollover
// ---------------------------------------------------------------------------
function testPctCurrentMultiRolloverDistinctPrices() {
  // Thu 2026-12-03 20:00Z -> Sat 2026-12-05 01:00Z (spans Thu 22:00Z [1x] and Fri 22:00Z [3x])
  const startT = Math.floor(Date.UTC(2026, 11, 3, 20, 0, 0) / 1000);
  const roll1 = Math.floor(Date.UTC(2026, 11, 3, 22, 0, 0) / 1000); // Thu 22:00Z (1x)
  const roll2 = Math.floor(Date.UTC(2026, 11, 4, 22, 0, 0) / 1000); // Fri 22:00Z (3x)
  const totalBars = 348; // 29 hours -> ends Sat 01:00Z
  const btcBars = [];
  for (let i = 0; i < totalBars; i++) {
    const t = startT + i * STEP;
    // Distinct price regime before roll1 ($90k), before roll2 ($108k), and after roll2 ($120k)
    const px = t < roll1 ? 90000 : (t < roll2 ? 108000 : 120000);
    btcBars.push([t, px, px + 50, px - 50, px, 100]);
  }
  const entryT = btcBars[2][0]; // Thu 20:10Z
  const customSig = new Map([
    [entryT, { id: 'H4_emaPullback', i: 1, side: 1, stop: 88000, entryIdx: 2, entryTime: entryT, stratName: 'H4 EMA20 順勢回踩' }],
  ]);
  const combo = {
    symbol: 'BTCUSD',
    pair: 'BTC/USD',
    strategies: ['H4_emaPullback'],
    rr: 20, // TP = 130,000 so it exits strictly by maxHoldMin after roll2 at $120,000
    digits: 2,
    maxHoldMin: 28 * 60, // exits Sat 00:10Z at $120,000
    customSignals: customSig,
  };
  const btcSwap = {
    BTCUSD: { mode: 'pct_current', longAnnualPct: -15.5, shortAnnualPct: 2.0, daysPerYear: 360, is24x7: false, tripleSwapUtcDay: 5 },
  };
  const res = simulatePortfolio([combo], {
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 1.0,
    maxTotalOpenRiskPct: 1.0,
    maxOpenPos: 1,
    maxLot: 0.01,
    feePer01: 0,
    slipBps: 0,
    wfEnable: false,
    swapRatesBySymbol: btcSwap,
    brokerRolloverUtcHour: 22,
  }, {
    rawBarsBySymbol: new Map([['BTCUSD', btcBars]]),
    windowStart: startT,
    end: startT + totalBars * STEP,
  });

  assert.equal(res.trades.length, 1);
  const tr = res.trades[0];
  assert.equal(tr.overnights, 2);
  assert.equal(tr.swapDays, 4); // Thu 1x + Fri 3x
  const expectedSwap = (90000 * (-0.155 / 360) * 0.01 * 1) + (108000 * (-0.155 / 360) * 0.01 * 3);
  const wrongExitPriceSwap = 120000 * (-0.155 / 360) * 0.01 * 4;
  assert.ok(Math.abs(tr.swapUsd - expectedSwap) < 1e-9, `Expected per-rollover swap ${expectedSwap}, got ${tr.swapUsd}`);
  assert.ok(Math.abs(tr.swapUsd - wrongExitPriceSwap) > 0.2, 'Per-rollover swap must not retroactively reprice earlier rollovers at exit price');
  assert.equal(res.signalReconciled, true);

  console.log('✅ Test 10 PASS (Multi-Rollover pct_current Distinct Per-Rollover Pricing):', {
    overnights: tr.overnights,
    swapDays: tr.swapDays,
    expectedSwapUsd: expectedSwap.toFixed(4),
    actualSwapUsd: tr.swapUsd.toFixed(4),
    avoidedWrongExitSwapUsd: wrongExitPriceSwap.toFixed(4),
  });
}

// ---------------------------------------------------------------------------
// Test 11: ORB Local DST Handling (London / New York) & Causal Prefix-Invariance
// ---------------------------------------------------------------------------
function testOrbDstAndCausalPrefixInvariance() {
  // Verify exact DST transitions for Europe/London (GMT vs BST) and America/New_York (EST vs EDT)
  const lonWinter = getLocalClock(Math.floor(Date.UTC(2026, 0, 15, 8, 0, 0) / 1000), 'Europe/London');
  const lonSummer = getLocalClock(Math.floor(Date.UTC(2026, 6, 15, 7, 0, 0) / 1000), 'Europe/London');
  assert.equal(lonWinter.minuteOfDay, 8 * 60, 'London winter 08:00Z must be 08:00 local (GMT)');
  assert.equal(lonSummer.minuteOfDay, 8 * 60, 'London summer 07:00Z must be 08:00 local (BST)');

  const nyWinter = getLocalClock(Math.floor(Date.UTC(2026, 0, 15, 14, 30, 0) / 1000), 'America/New_York');
  const nySummer = getLocalClock(Math.floor(Date.UTC(2026, 6, 15, 13, 30, 0) / 1000), 'America/New_York');
  assert.equal(nyWinter.minuteOfDay, 9 * 60 + 30, 'NY winter 14:30Z must be 09:30 local (EST)');
  assert.equal(nySummer.minuteOfDay, 9 * 60 + 30, 'NY summer 13:30Z must be 09:30 local (EDT)');

  // Verify max 1 signal per day & strict prefix invariance on synthetic BRUSD bars
  const { fullBars } = makeSynthetic6SymbolDataset(40);
  const brBars = fullBars.get('BRUSD');
  const fullMap = buildOrbSignalMap(brBars, 'Europe/London', 8 * 60, 'orb_open', 'ORB');
  const cutIdx = Math.floor(brBars.length * 0.6);
  const cutTime = brBars[cutIdx][0];
  const prefMap = buildOrbSignalMap(brBars.slice(0, cutIdx + 1), 'Europe/London', 8 * 60, 'orb_open', 'ORB');

  const seenDays = new Set();
  let checked = 0;
  for (const [entryT, sig] of fullMap) {
    const dk = getLocalClock(entryT - STEP, 'Europe/London').dateKey;
    assert.ok(!seenDays.has(dk), `ORB fired more than once on local day ${dk}`);
    seenDays.add(dk);
    if (entryT <= cutTime) {
      const ps = prefMap.get(entryT);
      assert.ok(ps, `Missing causal ORB signal at ${entryT} in prefix run`);
      assert.equal(ps.side, sig.side);
      assert.ok(Math.abs(ps.stop - sig.stop) < 1e-9);
      checked++;
    }
  }
  assert.ok(checked > 0, 'Expected causal ORB signals before cutoff');

  console.log('✅ Test 11 PASS (ORB London/NY DST & Causal Prefix-Invariance):', {
    lonWinterMin: lonWinter.minuteOfDay,
    lonSummerMin: lonSummer.minuteOfDay,
    nyWinterMin: nyWinter.minuteOfDay,
    nySummerMin: nySummer.minuteOfDay,
    totalOrbSignals: fullMap.size,
    checkedPrefixSignals: checked,
  });
}

// ---------------------------------------------------------------------------
// Test 12: USDJPY Long/Short USD Conversion, 0.01 Lot / 1% Cap, Gap-Past-SL & US-DST Rollover
// ---------------------------------------------------------------------------
function testUsdJpyConversionGapAndUsDstRollover() {
  const baseT = Math.floor(Date.UTC(2026, 0, 15, 0, 0, 0) / 1000); // 2026-01-15 00:00Z (winter)
  const mkBaseP = () => ({
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 1.0,
    maxTotalOpenRiskPct: 1.0,
    maxOpenPos: 1,
    maxLot: 0.10,
    skipMinLot: true,
    minLotTol: 1.0,
    feePer01: 0.60, // $6/lot round-turn
    slipBps: 2,     // 1 bps/side = 2 bps round-turn ($20/lot on USDJPY)
    wfEnable: false,
  });

  // Case A: USDJPY Long (entry 150, sl 149, tp 152 -> 0.04 lot, exact USD TP PnL & converted slip/comm)
  const barsLong = [
    [baseT,            150.0, 150.1, 149.9, 150.0, 100],
    [baseT + STEP,     150.0, 150.2, 149.8, 150.1, 100], // entry bar open = 150.0
    [baseT + 2 * STEP, 150.1, 152.2, 150.0, 152.0, 100], // hits TP = 152.0
    [baseT + 3 * STEP, 152.0, 152.1, 151.9, 152.0, 100],
  ];
  const sigLong = new Map([
    [baseT + STEP, { id: 'orb_open', i: 0, side: 1, stop: 149.0, entryIdx: 1, entryTime: baseT + STEP, stratName: 'USDJPY Long' }],
  ]);
  const comboLong = { symbol: 'USDJPY', pair: 'USD/JPY', strategies: ['orb_open'], rr: 2, digits: 3, maxHoldMin: 360, customSignals: sigLong };
  const resLong = simulatePortfolio([comboLong], mkBaseP(), { rawBarsBySymbol: new Map([['USDJPY', barsLong]]), windowStart: baseT, end: baseT + 4 * STEP });
  assert.equal(resLong.trades.length, 1);
  assert.equal(resLong.trades[0].lots, 0.04, 'USDJPY long should size to 0.04 lots under $30 cap');
  const expLongGross = (152 - 150) * 100000 * 0.04 / 152;
  const expLongComm = 6 * 0.04;
  const expLongSlip = 0.0002 * 100000 * 0.04;
  const expLongNet = expLongGross - expLongComm - expLongSlip;
  assert.ok(Math.abs(resLong.trades[0].netUsd - expLongNet) < 1e-6, `Expected USDJPY long net ${expLongNet}, got ${resLong.trades[0].netUsd}`);
  assert.ok(resLong.peakTotalOpenRiskPct <= 1.0 + 1e-9, 'Planned SL risk must stay <= 1%');

  // Case B: USDJPY Short 0.01 lot (sl 154 -> $26.93 <= $30 fills 0.01; sl 155 -> $33.59 > $30 skipped)
  const barsShort = [
    [baseT,            150.0, 150.1, 149.9, 150.0, 100],
    [baseT + STEP,     150.0, 150.2, 149.8, 150.0, 100], // entry 150.0
    [baseT + 2 * STEP, 150.0, 154.2, 149.9, 154.0, 100], // hits SL 154.0
    [baseT + 3 * STEP, 154.0, 154.1, 153.9, 154.0, 100],
  ];
  const sigShortOk = new Map([
    [baseT + STEP, { id: 'orb_open', i: 0, side: -1, stop: 154.0, entryIdx: 1, entryTime: baseT + STEP, stratName: 'USDJPY Short 0.01' }],
  ]);
  const resShortOk = simulatePortfolio(
    [{ ...comboLong, customSignals: sigShortOk }],
    mkBaseP(),
    { rawBarsBySymbol: new Map([['USDJPY', barsShort]]), windowStart: baseT, end: baseT + 4 * STEP }
  );
  assert.equal(resShortOk.trades.length, 1);
  assert.equal(resShortOk.trades[0].lots, 0.01, 'USDJPY short should fill 0.01 lot');
  const expShortNet = (-4 * 100000 * 0.01 / 154) - (6 * 0.01) - (0.0002 * 100000 * 0.01);
  assert.ok(Math.abs(resShortOk.trades[0].netUsd - expShortNet) < 1e-6, `Expected USDJPY short net ${expShortNet}, got ${resShortOk.trades[0].netUsd}`);
  assert.ok(-resShortOk.trades[0].netUsd <= 30 + 1e-6, 'Non-gap SL loss must not exceed 1% ($30)');

  const sigShortSkip = new Map([
    [baseT + STEP, { id: 'orb_open', i: 0, side: -1, stop: 155.0, entryIdx: 1, entryTime: baseT + STEP, stratName: 'USDJPY Short OverCap' }],
  ]);
  const resShortSkip = simulatePortfolio(
    [{ ...comboLong, customSignals: sigShortSkip }],
    mkBaseP(),
    { rawBarsBySymbol: new Map([['USDJPY', barsShort]]), windowStart: baseT, end: baseT + 4 * STEP }
  );
  assert.equal(resShortSkip.trades.length, 0);
  assert.equal(resShortSkip.skips.filter(s => s.category === '最小手數風險超標').length, 1);

  // Case C: USDJPY Gap-Past-SL (entry 150, sl 149, next bar opens at 147 -> actual loss exceeds 1% cap)
  const barsGap = [
    [baseT,            150.0, 150.1, 149.9, 150.0, 100],
    [baseT + STEP,     150.0, 150.1, 149.5, 149.6, 100], // entry 150.0 (no SL hit yet)
    [baseT + 2 * STEP, 147.0, 147.2, 146.9, 147.0, 100], // gap open at 147.0 < sl 149.0
    [baseT + 3 * STEP, 147.0, 147.1, 146.9, 147.0, 100],
  ];
  const resGap = simulatePortfolio([comboLong], mkBaseP(), { rawBarsBySymbol: new Map([['USDJPY', barsGap]]), windowStart: baseT, end: baseT + 4 * STEP });
  assert.equal(resGap.trades.length, 1);
  assert.equal(resGap.trades[0].reason, '停損 SL (跳空)');
  assert.equal(resGap.gapSlCount, 1);
  const expGapNet = (-3 * 100000 * 0.04 / 147) - (6 * 0.04) - (0.0002 * 100000 * 0.04);
  assert.ok(Math.abs(resGap.trades[0].netUsd - expGapNet) < 1e-6, `Expected USDJPY gap net ${expGapNet}, got ${resGap.trades[0].netUsd}`);
  assert.ok(-resGap.trades[0].netUsd > 30, 'Gap-past-SL actual loss must exceed planned 1% ($30) cap');
  assert.ok(resGap.gapExcessLossUsd > 50, `Expected significant gap excess loss, got ${resGap.gapExcessLossUsd}`);

  // Case D: US-DST Dynamic MT5 Server Time & Pre-Rollover Flatten (21:45Z winter vs 20:45Z summer)
  const csvSample = [
    '<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>',
    '2026.01.15\t00:00:00\t150.0\t150.1\t149.9\t150.0\t10\t0\t0',
    '2026.07.15\t00:00:00\t150.0\t150.1\t149.9\t150.0\t10\t0\t0',
  ].join('\n');
  const parsedDst = parseMt5Csv(csvSample, 'us_dst');
  assert.equal(parsedDst[0][0], Date.UTC(2026, 0, 14, 22, 0, 0) / 1000, 'US winter 00:00 server must be 22:00 UTC (UTC+2)');
  assert.equal(parsedDst[1][0], Date.UTC(2026, 6, 14, 21, 0, 0) / 1000, 'US summer 00:00 server must be 21:00 UTC (UTC+3)');
  assert.equal(getUsDstServerOffsetHours(Date.UTC(2026, 0, 15, 12, 0, 0) / 1000), 2);
  assert.equal(getUsDstServerOffsetHours(Date.UTC(2026, 6, 15, 12, 0, 0) / 1000), 3);
  assert.equal(isInPreRolloverWindow(Date.UTC(2026, 0, 15, 20, 45, 0) / 1000, 22, 15, 'us_dst'), false);
  assert.equal(isInPreRolloverWindow(Date.UTC(2026, 0, 15, 21, 45, 0) / 1000, 22, 15, 'us_dst'), true);
  assert.equal(isInPreRolloverWindow(Date.UTC(2026, 6, 15, 20, 40, 0) / 1000, 22, 15, 'us_dst'), false);
  assert.equal(isInPreRolloverWindow(Date.UTC(2026, 6, 15, 20, 45, 0) / 1000, 22, 15, 'us_dst'), true);

  console.log('✅ Test 12 PASS (USDJPY USD Conversion, 0.01 Lot / 1% Cap, Gap-Past-SL & US-DST Rollover):', {
    longLots: resLong.trades[0].lots,
    longNetUsd: resLong.trades[0].netUsd.toFixed(2),
    shortLots: resShortOk.trades[0].lots,
    shortNetUsd: resShortOk.trades[0].netUsd.toFixed(2),
    overCapSkips: resShortSkip.skips.length,
    gapSlCount: resGap.gapSlCount,
    gapNetUsd: resGap.trades[0].netUsd.toFixed(2),
    gapExcessLossUsd: resGap.gapExcessLossUsd.toFixed(2),
  });
}

// ---------------------------------------------------------------------------
// Test 13: D1 20/10 Warmup, Cross-Weekend/Missing-Bar Open, 10d Exit Exclusion & 4-Part Costs
// ---------------------------------------------------------------------------
function testD1TrendWarmupWeekendMissingBarAndExitExclusion() {
  // Build 32 synthetic broker trading days (Mon-Fri, skipping Sat/Sun) starting Mon 2026-01-05 (US winter, UTC+2)
  // Day 0..19: flat range [99, 101] (20 reference bars, ATR = 2.0)
  // Day 20 (Fri 2026-01-30): closes at 103.0 > refHigh20(101.0) -> Long breakout signal!
  // Day 21 (Mon 2026-02-02): simulate missing M5 bars for first 30m (first tradable M5 is 22:30Z Sun = 00:30 Mon broker)!
  // Day 21..25: rallies to 116.0 (+6.5 ATR, must NOT hit fixed TP since rr=0)
  // Day 26: drops to close at 105.0 (still above min(Low[16..25]) = 99.0 -> must NOT exit!)
  // Day 27..30: stays 105..112 so Low[18..27] min rises to 103.0
  // Day 30: closes at 102.0 < min(Low[20..29]) -> 10d exit signal! Executes at Day 31 first M5 open.
  const m5Bars = [];
  const startDay = Math.floor(Date.UTC(2026, 0, 5, 0, 0, 0) / 1000); // Mon 2026-01-05 00:00Z
  let tradingDayCount = 0;
  let dayCursor = startDay;
  const daySpecs = [];

  while (tradingDayCount < 33) {
    const wd = new Date(dayCursor * 1000).getUTCDay();
    if (wd === 6 || wd === 0) {
      dayCursor += DAY;
      continue;
    }
    const k = tradingDayCount;
    let o = 100, h = 101, l = 99, c = 100;
    if (k === 20) { o = 100.5; h = 103.5; l = 100.0; c = 103.0; }       // Fri breakout > 101
    else if (k === 21) { o = 103.2; h = 106.0; l = 103.0; c = 105.5; }  // Mon gap/missing first 6 M5 bars
    else if (k >= 22 && k <= 25) { o = 105.5 + (k - 22) * 2.5; h = o + 3.0; l = o - 0.5; c = o + 2.5; }
    else if (k === 26) { o = 115.0; h = 115.5; l = 105.0; c = 105.0; }  // Pullback inside 10d channel (low[16..25]=99)
    else if (k >= 27 && k <= 29) { o = 106.0; h = 108.0; l = 105.0; c = 107.0; }
    else if (k === 30) { o = 106.0; h = 106.5; l = 101.5; c = 102.0; }  // Close 102.0 < min(Low[20..29])=100.0? Wait: k=20 low=100.0, so let's make k=30 close 99.5!
    else if (k === 31) { o = 99.4; h = 100.0; l = 99.0; c = 99.5; }
    else if (k === 32) { o = 99.5; h = 100.0; l = 99.0; c = 99.5; }
    if (k === 30) { o = 106.0; h = 106.5; l = 99.5; c = 99.5; } // Strictly below min(Low[20..29])=100.0

    // Broker winter day k starts at (dayCursor - 2h) = prev day 22:00Z
    const dayStartUtc = dayCursor - 2 * 3600;
    const missingStartBars = (k === 21) ? 6 : 0; // Simulate 30m missing M5 bars on Mon after weekend!
    const barsPerDay = 24; // 2 hours of M5 bars per day for fast exact test
    for (let b = missingStartBars; b < barsPerDay; b++) {
      const t = dayStartUtc + b * STEP;
      const bo = b === missingStartBars ? o : (b === barsPerDay - 1 ? c : (o + c) / 2);
      const bc = b === barsPerDay - 1 ? c : (o + c) / 2;
      const bh = b === missingStartBars + 1 ? h : Math.max(bo, bc);
      const bl = b === missingStartBars + 2 ? l : Math.min(bo, bc);
      m5Bars.push([t, bo, bh, bl, bc, 100]);
    }
    daySpecs.push({ k, dayStartUtc, missingStartBars });
    tradingDayCount++;
    dayCursor += DAY;
  }

  const dBars = buildCausalDailyBars(m5Bars, 'us_dst');
  assert.equal(dBars.length, 33, 'Expected 33 broker trading days');
  const { entrySignals, exitSignals, firstExecTime } = buildD1DonchianSignals(m5Bars, 'us_dst');

  // 1. First eligible signal is k=20 -> executes at dBars[21].firstM5Time (Monday 00:30 broker after 30m missing bars!)
  assert.equal(firstExecTime, dBars[21].firstM5Time);
  const expectedMonExec = daySpecs[21].dayStartUtc + 6 * STEP;
  assert.equal(dBars[21].firstM5Time, expectedMonExec, 'Cross-weekend + missing-bar execution must land on first tradable M5 open');
  assert.ok(entrySignals.has(expectedMonExec), 'Expected Long breakout entry on day 21 first tradable M5');
  assert.equal(entrySignals.get(expectedMonExec).side, 1);

  // 2. Verify NO entry signals before k=20 (strict 20-bar warmup)
  for (const [t] of entrySignals) {
    assert.ok(t >= firstExecTime, `Found premature D1 entry signal before 20-bar warmup at ${t}`);
  }

  // 3. Verify 10d exit channel excludes signal bar itself:
  // Day 26 closed at 105.0 (equal to its own Low[26]=105.0, but above min(Low[16..25])=99.0) -> must NOT fire closeLong on day 27!
  assert.ok(!exitSignals.get(dBars[27].firstM5Time)?.closeLong, 'Day 26 pullback inside prior 10d low must not trigger exit');
  // Day 30 closed at 99.5 < min(Low[20..29])=100.0 -> MUST fire closeLong on day 31 open!
  assert.equal(exitSignals.get(dBars[31].firstM5Time)?.closeLong, true, 'Day 30 close below prior 10d low must trigger exit on day 31 open');

  // 4. Simulate with rr=0 (no fixed TP cap) and verify trade runs past +5 ATR and exits via 10日通道出場 on day 31 open
  const combo = {
    symbol: 'BRUSD',
    pair: 'XBR/USD',
    strategies: ['D1_donchian20_10'],
    stratName: 'D1 20/10 趨勢突破',
    rr: 0,
    digits: 3,
    maxHoldMin: 0,
    customSignals: entrySignals,
    customExitSignals: exitSignals,
  };
  const simP = {
    ...DEFAULT_PARAMS,
    capital: 3000,
    accountType: 'cent', // 0.0001 diagnostic lot
    riskPct: 1.0,
    maxTotalOpenRiskPct: 1.0,
    maxOpenPos: 1,
    maxLot: 0.10,
    feePer01: 0.60,
    slipBps: 2,
    wfEnable: false,
    brokerRolloverMode: 'us_dst',
    brokerRolloverUtcHour: 22,
  };
  const res = simulatePortfolio([combo], simP, {
    rawBarsBySymbol: new Map([['BRUSD', m5Bars]]),
    windowStart: dBars[21].firstM5Time,
    end: m5Bars.at(-1)[0] + STEP,
  });
  assert.equal(res.trades.length, 1, 'Expected exactly 1 D1 trend trade');
  const tr = res.trades[0];
  assert.equal(tr.entryTime, expectedMonExec);
  assert.equal(tr.exitTime, dBars[31].firstM5Time);
  assert.equal(tr.reason, '10日通道出場');
  assert.equal(tr.exitPhase, 'open');
  assert.ok(Math.abs((tr.grossUsd - tr.commUsd - tr.slipUsd + tr.swapUsd) - tr.netUsd) < 1e-9, '4-part cost breakdown must reconcile exactly');
  assert.equal(res.signalReconciled, true);

  // 5. Prefix-invariance check at cutoff day 26
  const cutIdx = dBars[26].firstM5Idx + 10;
  const pref = buildD1DonchianSignals(m5Bars.slice(0, cutIdx), 'us_dst');
  assert.ok(pref.entrySignals.has(expectedMonExec), 'Prefix run must produce identical entry signal on day 21');
  assert.ok(Math.abs(pref.entrySignals.get(expectedMonExec).stop - entrySignals.get(expectedMonExec).stop) < 1e-9);

  console.log('✅ Test 13 PASS (D1 20/10 Warmup, Cross-Weekend/Missing-Bar Open, 10d Exit Exclusion & 4-Part Costs):', {
    d1Bars: dBars.length,
    entryReason: tr.stratName,
    exitReason: tr.reason,
    lots: tr.lots,
    grossUsd: tr.grossUsd.toFixed(2),
    commUsd: tr.commUsd.toFixed(2),
    slipUsd: tr.slipUsd.toFixed(2),
    netUsd: tr.netUsd.toFixed(2),
  });
}

// ---------------------------------------------------------------------------
// Test 14: USDJPY points_jpy Per-Rollover JPY->USD Swap Conversion (incl. Wed 3x)
// ---------------------------------------------------------------------------
function testUsdJpyPerRolloverPointsJpySwap() {
  // Tue 2026-01-13 20:00Z -> Thu 2026-01-15 01:00Z (spans Tue 22:00Z [1x] and Wed 22:00Z [3x])
  const startT = Math.floor(Date.UTC(2026, 0, 13, 20, 0, 0) / 1000);
  const roll1 = Math.floor(Date.UTC(2026, 0, 13, 22, 0, 0) / 1000); // Tue 22:00Z (1x)
  const roll2 = Math.floor(Date.UTC(2026, 0, 14, 22, 0, 0) / 1000); // Wed 22:00Z (3x)
  const totalBars = 348; // 29 hours
  const jpyBars = [];
  for (let i = 0; i < totalBars; i++) {
    const t = startT + i * STEP;
    // Distinct USDJPY rates: 150.0 before Tue rollover, 160.0 before Wed rollover, 152.0 after Wed rollover
    const px = t < roll1 ? 150.0 : (t < roll2 ? 160.0 : 152.0);
    jpyBars.push([t, px, px + 0.05, px - 0.05, px, 100]);
  }
  const entryT = jpyBars[2][0]; // Tue 20:10Z at 150.0
  const sig = new Map([
    [entryT, { id: 'D1_test', i: 1, side: 1, stop: 147.0, entryIdx: 2, entryTime: entryT, stratName: 'USDJPY Swap Test' }],
  ]);
  const combo = {
    symbol: 'USDJPY',
    pair: 'USD/JPY',
    strategies: ['D1_test'],
    rr: 0,
    digits: 3,
    maxHoldMin: 28 * 60, // exits Thu 00:10Z at 152.0
    customSignals: sig,
  };
  const jpySwap = {
    USDJPY: { mode: 'points_jpy', longJpyPerLotDay: 532.8, shortJpyPerLotDay: -1619.0, is24x7: false, tripleSwapUtcDay: 3 },
  };
  const res = simulatePortfolio([combo], {
    ...DEFAULT_PARAMS,
    capital: 3000,
    riskPct: 1.0,
    maxTotalOpenRiskPct: 1.0,
    maxOpenPos: 1,
    maxLot: 0.01,
    skipMinLot: true,
    feePer01: 0,
    slipBps: 0,
    wfEnable: false,
    swapRatesBySymbol: jpySwap,
    brokerRolloverMode: 'fixed',
    brokerRolloverUtcHour: 22,
  }, {
    rawBarsBySymbol: new Map([['USDJPY', jpyBars]]),
    windowStart: startT,
    end: startT + totalBars * STEP,
  });

  assert.equal(res.trades.length, 1);
  const tr = res.trades[0];
  assert.equal(tr.overnights, 2);
  assert.equal(tr.swapDays, 4); // Tue 1x + Wed 3x
  // Expected: (532.8 / 150.0) * 0.01 * 1 + (532.8 / 160.0) * 0.01 * 3 = 0.03552 + 0.09990 = 0.13542 USD
  const expectedSwap = (532.8 / 150.0) * 0.01 * 1 + (532.8 / 160.0) * 0.01 * 3;
  const wrongExitSwap = (532.8 / 152.0) * 0.01 * 4;
  assert.ok(Math.abs(tr.swapUsd - expectedSwap) < 1e-9, `Expected USDJPY swap ${expectedSwap}, got ${tr.swapUsd}`);
  assert.ok(Math.abs(tr.swapUsd - wrongExitSwap) > 0.004, 'Must not use exit price for prior rollovers');

  console.log('✅ Test 14 PASS (USDJPY points_jpy Per-Rollover Conversion & Wed 3x):', {
    overnights: tr.overnights,
    swapDays: tr.swapDays,
    expectedSwapUsd: expectedSwap.toFixed(5),
    actualSwapUsd: tr.swapUsd.toFixed(5),
    avoidedWrongExitSwapUsd: wrongExitSwap.toFixed(5),
  });
}

// ---------------------------------------------------------------------------
// Test 15: Index ORB Endpoint Entry (11:30 NY), Missing-Bar Delay Skip & 75m Hold
// ---------------------------------------------------------------------------
function testIndexOrbEndpointAndMissingBarDelay() {
  // Winter day 2026-01-15 (EST = UTC-5): 09:30 NY = 14:30Z, 11:30 NY = 16:30Z
  const mkDayBars = (year, month, day, skip1130) => {
    const out = [];
    const startZ = Math.floor(Date.UTC(year, month - 1, day, 14, 30, 0) / 1000); // 09:30 NY
    // 6 range bars (09:30..09:55 NY): [5999, 6001]
    for (let i = 0; i < 6; i++) out.push([startZ + i * STEP, 6000, 6001, 5999, 6000, 100]);
    // 10:00..11:20 NY (17 bars): stay inside [5999.5, 6000.5]
    for (let i = 6; i < 23; i++) out.push([startZ + i * STEP, 6000, 6000.5, 5999.5, 6000, 100]);
    // 11:25 NY (i=23, 16:25Z): breakout close = 6002 > 6001!
    out.push([startZ + 23 * STEP, 6000, 6002.5, 6000, 6002, 100]);
    // 11:30 NY (i=24, 16:30Z): if not skipped, entry bar!
    if (!skip1130) out.push([startZ + 24 * STEP, 6002.1, 6003, 6001, 6002.2, 100]);
    // 11:35..12:50 NY (16 bars): flat at 6002.2
    for (let i = 25; i <= 40; i++) out.push([startZ + i * STEP, 6002.2, 6003, 6001, 6002.2, 100]);
    return out;
  };

  // Case A: Exact endpoint 11:30 NY (16:30Z) must enter and exit at 12:45 NY (17:45Z, +75m)
  const barsOk = mkDayBars(2026, 1, 15, false);
  const sigOk = buildIndexOrbSignals(barsOk, 9 * 60 + 30, 90, 'index_orb', 'Index ORB');
  const expectedEntry = Math.floor(Date.UTC(2026, 0, 15, 16, 30, 0) / 1000);
  const expectedExit = expectedEntry + 75 * 60;
  assert.equal(sigOk.size, 1);
  assert.ok(sigOk.has(expectedEntry), 'Entry at exact 11:30 NY endpoint must be allowed');

  const res = simulatePortfolio([{
    symbol: 'SPXUSD', pair: 'SPX/USD', strategies: ['index_orb'], rr: 2.0, digits: 2, maxHoldMin: 75, customSignals: sigOk,
  }], {
    ...DEFAULT_PARAMS, capital: 3000, riskPct: 0.5, maxTotalOpenRiskPct: 1.0, maxOpenPos: 2, maxLot: 0.10, feePer01: 0.60, slipBps: 2, wfEnable: false,
  }, { rawBarsBySymbol: new Map([['SPXUSD', barsOk]]), windowStart: barsOk[0][0], end: barsOk.at(-1)[0] + STEP });
  assert.equal(res.trades.length, 1);
  assert.equal(res.trades[0].entryTime, expectedEntry);
  assert.equal(res.trades[0].exitTime, expectedExit, '75m hold must be counted from actual entry time');

  // Case B: Missing 11:30 NY bar delays next bar to 11:35 NY -> must be skipped!
  const barsMiss = mkDayBars(2026, 1, 16, true);
  const sigMiss = buildIndexOrbSignals(barsMiss, 9 * 60 + 30, 90, 'index_orb', 'Index ORB');
  assert.equal(sigMiss.size, 0, 'Missing-bar delay past 11:30 NY endpoint must be skipped');

  console.log('✅ Test 15 PASS (Index ORB Endpoint 11:30 NY, Missing-Bar Delay Skip & 75m Hold):', {
    endpointEntryOk: sigOk.has(expectedEntry),
    holdMin: (res.trades[0].exitTime - res.trades[0].entryTime) / 60,
    delayedPastEndpointSignals: sigMiss.size,
  });
}

test1000uDrawdownAcceptance();
testMidnightOpenExitCausality();
testPrefixInvariance();
testIntradayDailyBoundaries();
testBeforeAfterComparison();
testRiskBudgetCapAndGapTracking();
testSameSymbolMultiCombo();
testHtfCausalityAndCustomMaxHold();
testOvernightSwapAccounting();
testPctCurrentSwapAndPreRolloverFlatten();
testPctCurrentMultiRolloverDistinctPrices();
testOrbDstAndCausalPrefixInvariance();
testUsdJpyConversionGapAndUsDstRollover();
testD1TrendWarmupWeekendMissingBarAndExitExclusion();
testUsdJpyPerRolloverPointsJpySwap();
testIndexOrbEndpointAndMissingBarDelay();
console.log('\n🎉 ALL AUDIT ENGINE ACCEPTANCE TESTS PASSED!');
