/**
 * Formal ECC Unit & Regression Test Suite for Taiwan-Stock Structure Engine (Tests 1-6)
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_TW_RULES,
  detectTwStructureSignals,
  runTwStructureEvaluation,
} from '../tw-structure-core.mjs';
import { replayStrategyBars, CSV_PERIODS } from '../replay-csv-history.mjs';

const H1 = 3600;
const BASE_T = 1704067200; // 2024-01-01 00:00 UTC

function makeBar(i, o, h, l, c, v = 1000, tf = H1) {
  return [BASE_T + i * tf, o, h, l, c, v];
}

// Helper: build a deterministic uptrend with clear HH + HL pivots and pullbacks
function buildUptrendWithTwoPullbacks() {
  const bars = [];
  // Warmup 60 bars gently rising 1800 -> 1920 so MA20 > MA60
  for (let i = 0; i < 60; i++) {
    const base = 1800 + i * 2.0;
    bars.push(makeBar(i, base - 0.5, base + 1.5, base - 1.5, base, 1000));
  }
  // Craft 4 alternating pivots: a (low), f (high), d (higher low L), e (higher high H)
  // Pivots need 5 left and 2 right bars strictly below/above
  const seq = [
    // Low a at index 65 (~1915)
    [1922, 1924, 1919, 1920, 1000],
    [1920, 1922, 1918, 1919, 1000],
    [1919, 1921, 1917, 1918, 1000],
    [1918, 1920, 1916, 1917, 1000],
    [1917, 1919, 1915.5, 1916, 1000],
    [1916, 1918, 1910, 1915, 1000], // idx 65: Low a = 1910
    [1916, 1923, 1915, 1922, 1000],
    [1922, 1930, 1921, 1929, 1000],
    // High f at index 72 (~1955)
    [1929, 1937, 1928, 1936, 1000],
    [1936, 1943, 1935, 1942, 1000],
    [1942, 1949, 1941, 1948, 1000],
    [1948, 1953, 1947, 1952, 1000],
    [1952, 1960, 1951, 1958, 1000], // idx 72: High f = 1960
    [1957, 1958, 1950, 1951, 1000],
    [1951, 1952, 1944, 1945, 1000],
    // Higher Low d (L) at index 78 (~1932 > a=1910)
    [1945, 1946, 1940, 1941, 1000],
    [1941, 1942, 1937, 1938, 1000],
    [1938, 1939, 1935, 1936, 1000],
    [1936, 1937, 1932, 1935, 1000], // idx 78: Higher Low d (L) = 1932
    [1936, 1946, 1935, 1945, 1000],
    [1945, 1955, 1944, 1954, 1000],
    // Higher High e (H) at index 84 (~1985 > f=1960)
    [1954, 1964, 1953, 1963, 1000],
    [1963, 1973, 1962, 1972, 1000],
    [1972, 1980, 1971, 1979, 1000],
    [1979, 1988, 1978, 1985, 1000], // idx 84: Higher High e (H) = 1988
    [1984, 1985, 1972, 1974, 1000], // idx 85: pullback bar 1
    [1974, 1975, 1960, 1962, 1000], // idx 86: pullback bar 2 (confirms pivot e at i=86! depth 28 >= 1*ATR)
    [1962, 1980, 1961, 1979, 1600], // idx 87: 1st pullback_long confirmation! (c > prev.h, v=1600 >= 1.3*1000)
    [1979, 1984, 1976, 1982, 1000], // idx 88: exec bar
    // 2nd pullback in SAME uptrend cycle (never closes < L=1932)
    [1982, 1983, 1970, 1972, 1000], // idx 89
    [1972, 1973, 1962, 1964, 1000], // idx 90
    [1964, 1982, 1963, 1981, 1600], // idx 91: would be 2nd pullback_long -> MUST BE BLOCKED by 2A!
    [1981, 1985, 1978, 1983, 1000], // idx 92
  ];
  for (const [o, h, l, c, v] of seq) {
    bars.push(makeBar(bars.length, o, h, l, c, v));
  }
  return bars;
}

// Test 1: Strict Zero-Repaint Causality
{
  const bars = buildUptrendWithTwoPullbacks();
  const fullSig = detectTwStructureSignals(bars, DEFAULT_TW_RULES).signals;
  assert.ok(fullSig.length >= 1, 'Expected at least 1 signal in synthetic uptrend');

  for (let cut = 70; cut < bars.length; cut++) {
    const truncated = detectTwStructureSignals(bars.slice(0, cut + 1), DEFAULT_TW_RULES).signals;
    const expected = fullSig.filter(s => s.barIndex <= cut - 1);
    assert.equal(truncated.length, expected.length, `Causality mismatch at cut=${cut}`);
    for (let j = 0; j < expected.length; j++) {
      assert.equal(truncated[j].barIndex, expected[j].barIndex);
      assert.equal(truncated[j].pattern, expected[j].pattern);
    }
  }
  console.log('✅ TW Test 1 PASS (Strict Zero-Repaint Causality across all truncation points)');
}

// Test 2: 2A First-Pullback-Only Regime Lock vs Unlocked comparison
{
  const bars = buildUptrendWithTwoPullbacks();
  const locked = detectTwStructureSignals(bars, { ...DEFAULT_TW_RULES, firstPullbackOnly: true, enableFloorLong: false }).signals;
  const unlocked = detectTwStructureSignals(bars, { ...DEFAULT_TW_RULES, firstPullbackOnly: false, enableFloorLong: false }).signals;

  const lockedLongs = locked.filter(s => s.pattern === 'pullback_long');
  const unlockedLongs = unlocked.filter(s => s.pattern === 'pullback_long');
  assert.equal(lockedLongs.length, 1, `Expected 1 locked pullback_long, got ${lockedLongs.length}`);
  assert.equal(unlockedLongs.length, 2, `Expected 2 unlocked pullback_long, got ${unlockedLongs.length}`);
  console.log('✅ TW Test 2 PASS (2A First-Pullback-Only Regime Lock: 1 locked vs 2 unlocked)');
}

// Test 3: 3A Floor Stock (Close < Open + Volume >= 2x + Close <= BB Lower + MA5 Exit)
{
  const bars = [];
  for (let i = 0; i < 75; i++) {
    bars.push(makeBar(i, 2000, 2002, 1998, 2000, 1000));
  }
  // Bar 75: BELOW BB lower + high volume, BUT green/up candle (c > o) -> MUST NOT trigger floor_long!
  bars.push(makeBar(75, 1970, 1982, 1969, 1980, 3000));
  // Bar 76: BELOW BB lower + high volume + red/down candle (c < o) -> MUST trigger floor_long!
  bars.push(makeBar(76, 1985, 1986, 1965, 1968, 3000));
  // Bar 77: entry at open 1968, stays below MA5 (~1989)
  bars.push(makeBar(77, 1968, 1980, 1965, 1978, 1000));
  // Bar 78: rebounds above MA5 -> schedules MA5回歸止盈
  bars.push(makeBar(78, 1978, 2005, 1977, 2002, 1000));
  // Bar 79: executes MA5回歸止盈 at open 2002
  bars.push(makeBar(79, 2002, 2006, 2000, 2004, 1000));

  const res = detectTwStructureSignals(bars, {
    ...DEFAULT_TW_RULES,
    enablePullbackLong: false,
    enableBounceShort: false,
    enableFloorLong: true,
  });
  assert.equal(res.signals.length, 1, `Expected exactly 1 floor_long signal, got ${res.signals.length}`);
  assert.equal(res.signals[0].barIndex, 76, 'Only Close < Open bar 76 should trigger');

  const ev = runTwStructureEvaluation(
    new Map([['XAUUSD', bars]]),
    { capital: 3000, riskPct: 2.0, slipBpsRT: 2.0 },
    { ...DEFAULT_TW_RULES, enablePullbackLong: false, enableBounceShort: false, enableFloorLong: true }
  );
  assert.equal(ev.full.tradesCount, 1);
  assert.equal(ev.full.trades[0].reason, 'MA5回歸止盈');
  assert.ok(ev.full.trades[0].netUsd > 0, 'Floor rebound to MA5 should be profitable');
  console.log('✅ TW Test 3 PASS (3A Floor Stock Close<Open + 2x Vol + BB Lower + MA5 Exit):', {
    netUsd: ev.full.trades[0].netUsd.toFixed(2),
    reason: ev.full.trades[0].reason,
  });
}

// Test 4: Same-Bar Entry SL Check + 0.01 Min-Lot Skip Enforcement
{
  const bars = [];
  for (let i = 0; i < 75; i++) {
    bars.push(makeBar(i, 2000, 2002, 1998, 2000, 1000));
  }
  // Bar 75: red/down panic candle triggers floor_long
  bars.push(makeBar(75, 1985, 1986, 1965, 1968, 3000));
  // Bar 76: opens at 1968, crashes intrabar to 1920 (way below SL = 1968 - 2*ATR), closes at 2010
  bars.push(makeBar(76, 1968, 2012, 1920, 2010, 1000));
  bars.push(makeBar(77, 2010, 2015, 2005, 2012, 1000));

  const ev = runTwStructureEvaluation(
    new Map([['XAUUSD', bars]]),
    { capital: 3000, riskPct: 2.0, slipBpsRT: 2.0 },
    { ...DEFAULT_TW_RULES, enablePullbackLong: false, enableBounceShort: false, enableFloorLong: true }
  );
  assert.equal(ev.full.tradesCount, 1);
  assert.equal(ev.full.trades[0].reason, '結構停損', 'Entry-bar intrabar SL MUST NOT be skipped');
  assert.ok(ev.full.trades[0].netUsd < 0);

  // Tiny capital $200 at 1% risk ($2 budget) -> 0.01 lot XAU risk exceeds $2 -> MUST skip
  const evSkip = runTwStructureEvaluation(
    new Map([['XAUUSD', bars]]),
    { capital: 200, riskPct: 1.0, slipBpsRT: 2.0 },
    { ...DEFAULT_TW_RULES, enablePullbackLong: false, enableBounceShort: false, enableFloorLong: true }
  );
  assert.equal(evSkip.full.tradesCount, 0);
  assert.equal(evSkip.full.minLotSkips, 1);
  console.log('✅ TW Test 4 PASS (Same-Bar Entry SL & 0.01 Min-Lot Skip Enforcement)');
}

// Test 5: Real MT5 Pro Swap Accrual & 4bps Double-Slippage Stress
{
  const bars = [];
  for (let i = 0; i < 75; i++) {
    bars.push(makeBar(i, 2000, 2002, 1998, 2000, 1000, H1));
  }
  bars.push(makeBar(75, 1985, 1986, 1965, 1968, 3000, H1));
  // Hold across 30 hours (>1 rollover) strictly below MA5 before exiting
  for (let i = 76; i < 106; i++) {
    const px = 1968 - (i - 76) * 0.05;
    bars.push(makeBar(i, px + 0.02, px + 0.5, px - 0.5, px, 1000, H1));
  }
  bars.push(makeBar(106, 1968, 2005, 1967, 2002, 1000, H1));
  bars.push(makeBar(107, 2002, 2005, 2000, 2002, 1000, H1));

  const ev2 = runTwStructureEvaluation(
    new Map([['XAUUSD', bars]]),
    { capital: 3000, riskPct: 2.0, slipBpsRT: 2.0 },
    { ...DEFAULT_TW_RULES, enablePullbackLong: false, enableBounceShort: false, enableFloorLong: true }
  );
  const ev4 = runTwStructureEvaluation(
    new Map([['XAUUSD', bars]]),
    { capital: 3000, riskPct: 2.0, slipBpsRT: 4.0 },
    { ...DEFAULT_TW_RULES, enablePullbackLong: false, enableBounceShort: false, enableFloorLong: true }
  );
  assert.ok(ev2.full.trades[0].swapUsd < 0, `Expected negative XAU long swap, got ${ev2.full.trades[0].swapUsd}`);
  assert.ok(ev4.full.trades[0].slipUsd > ev2.full.trades[0].slipUsd, '4bps stress must increase slippage');
  console.log('✅ TW Test 5 PASS (Real Pro Swap Accrual & 4bps Slippage Stress):', {
    swapUsd: ev2.full.trades[0].swapUsd.toFixed(2),
    slip2bps: ev2.full.trades[0].slipUsd.toFixed(2),
    slip4bps: ev4.full.trades[0].slipUsd.toFixed(2),
  });
}

// Test 6: replayStrategyBars H4 Adapter Compatibility & 70/30 OOS Split
{
  const m5 = [];
  for (let i = 0; i < 48 * 85; i++) { // 85 H4 bars worth of M5
    const p = 75 + Math.sin(i / 60) * 2;
    m5.push([BASE_T + i * 300, p, p + 0.1, p - 0.1, p + 0.02, 50]);
  }
  const h4Objs = replayStrategyBars(m5, CSV_PERIODS.H4, undefined);
  assert.ok(h4Objs.length >= 80, `Expected >=80 H4 bars, got ${h4Objs.length}`);
  const ev = runTwStructureEvaluation(new Map([['BRUSD', h4Objs]]), { capital: 3000, riskPct: 2.0 });
  assert.equal(ev.empty, false);
  assert.ok(ev.splitTime > ev.minT && ev.splitTime < ev.maxT);
  console.log('✅ TW Test 6 PASS (replayStrategyBars H4 Adapter & 70/30 Split):', { h4Bars: h4Objs.length });
}

console.log('\n🎉 ALL 6 TAIWAN-STOCK STRUCTURE ENGINE TESTS PASSED!');
