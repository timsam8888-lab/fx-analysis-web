/**
 * Regression tests for the TEST version of the Taiwan-stock structure engine (tw-structure-core-test.mjs):
 * floor-stock removal, 36-pair FX universe, USD conversion, missing-conversion skip, real swap handling and the total-risk cap.
 * Usage: node scripts/verify-tw-structure-test-fx.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as live from '../tw-structure-core.mjs';
import * as t from '../tw-structure-core-test.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
function ok(name, cond, detail = '') {
  if (cond) console.log(`✅ ${name}${detail ? ' ' + detail : ''}`);
  else { failed++; console.error(`❌ ${name}${detail ? ' ' + detail : ''}`); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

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
const flat = (ref, price) => ref.map(b => [b[0], price, price, price, price, 0]);

// 1. Floor stock removed
{
  ok('T1a DEFAULT_TW_RULES has no floor / Bollinger keys',
    !('enableFloorLong' in t.DEFAULT_TW_RULES) && !('floorVolMult' in t.DEFAULT_TW_RULES) && !('bbPeriod' in t.DEFAULT_TW_RULES));
  const ev = t.runTwStructureEvaluation(new Map([['EURUSD', gen(1, 1.1, 3000, 0.002)], ['GBPUSD', gen(4, 1.27, 3000, 0.0025)]]),
    { capital: 3000, riskPct: 2, maxOpenPos: 2, maxTotalRiskPct: 4 });
  ok('T1b only pullback_long / bounce_short pattern rows', ev.full.perPattern.map(p => p.key).join() === 'pullback_long,bounce_short');
  ok('T1c no floor_long trade', ev.full.trades.every(tr => tr.pattern !== 'floor_long') && ev.full.tradesCount > 0, `(${ev.full.tradesCount} trades)`);
}

// 2. Original four instruments behave exactly like the live engine with floor stock switched off
{
  const mk = () => new Map([['XAUUSD', gen(11, 1900, 3000, 6)], ['BTCUSD', gen(12, 30000, 3000, 250)], ['XTIUSD', gen(13, 80, 3000, 0.6)]]);
  const opts = { capital: 3000, riskPct: 2, maxOpenPos: 2, maxTotalRiskPct: 4 };
  const a = live.runTwStructureEvaluation(mk(), opts, { ...live.DEFAULT_TW_RULES, enableFloorLong: false });
  const b = t.runTwStructureEvaluation(mk(), opts, t.DEFAULT_TW_RULES);
  const key = e => JSON.stringify([e.full.tradesCount, e.full.endEquity.toFixed(6), e.outOfSample.endEquity.toFixed(6), e.full.minLotSkips]);
  ok('T2 non-FX symbols identical to live (floor off)', key(a) === key(b), key(b));
}

// 3. USD conversion rates
{
  const ref = gen(1, 150, 100, 0.2);
  const { rateFn } = t.makeUsdPerQuote(new Map(), new Map([['USDJPY', flat(ref, 150)], ['GBPUSD', flat(ref, 1.25)], ['USDCHF', flat(ref, 0.8)]]));
  ok('T3a JPY -> USD = 1/150', near(rateFn('EURJPY', ref[10][0]), 1 / 150));
  ok('T3b GBP -> USD = 1.25', near(rateFn('EURGBP', ref[10][0]), 1.25));
  ok('T3c CHF -> USD = 1/0.8', near(rateFn('EURCHF', ref[10][0]), 1.25));
  ok('T3d USD quote -> 1', rateFn('EURUSD', ref[10][0]) === 1 && rateFn('XAUUSD', ref[10][0]) === 1);
}

// 4. Missing conversion pair is skipped; supplying it includes the pair
{
  const m = new Map([['EURUSD', gen(1, 1.1, 3000, 0.002)], ['AUDCAD', gen(5, 0.9, 3000, 0.0015)]]);
  const ev = t.runTwStructureEvaluation(m, { capital: 3000, riskPct: 2, maxOpenPos: 2, maxTotalRiskPct: 4 });
  ok('T4a AUDCAD skipped without USDCAD', ev.skipped.length === 1 && ev.skipped[0].sym === 'AUDCAD' && ev.skipped[0].reason.includes('USDCAD'));
  ok('T4b skipped pair does not trade', !ev.symbolsUsed.includes('AUDCAD') && ev.full.trades.every(tr => tr.sym !== 'AUDCAD'));
  const ev2 = t.runTwStructureEvaluation(m, { capital: 3000, riskPct: 2, maxOpenPos: 2, maxTotalRiskPct: 4, rateBars: new Map([['USDCAD', gen(9, 1.35, 3000, 0.002)]]) });
  ok('T4c AUDCAD included when USDCAD rate bars are supplied', ev2.skipped.length === 0 && ev2.symbolsUsed.includes('AUDCAD'));
  const only = t.runTwStructureEvaluation(new Map([['AUDCAD', gen(5, 0.9, 3000, 0.0015)]]), { capital: 3000 });
  ok('T4d all symbols skipped -> empty result with skip list', only.empty === true && only.skipped.length === 1);
}

// 5. Trade P&L is converted to USD (flat USDJPY=100 makes the expectation exact)
{
  const eurjpy = gen(3, 160, 3000, 0.30);
  const rate = flat(eurjpy, 100);
  const ev = t.runTwStructureEvaluation(new Map([['EURJPY', eurjpy]]), { capital: 100000, riskPct: 2, maxOpenPos: 1, maxTotalRiskPct: 2, rateBars: new Map([['USDJPY', rate]]) });
  const tr = ev.full.trades;
  ok('T5a trades produced', tr.length > 5, `(${tr.length})`);
  ok('T5b gross USD = side * delta * 100000 * lots / 100', tr.every(x => near(x.grossUsd, x.side * (x.exitPx - x.entryPx) * 100000 * x.lots / 100, 1e-9)));
  ok('T5c loss per trade is bounded in R (no unconverted JPY blow-up)', tr.every(x => x.rMult > -3 && x.rMult < 15), `(R ${Math.min(...tr.map(x => x.rMult)).toFixed(2)}..${Math.max(...tr.map(x => x.rMult)).toFixed(2)})`);
  ok('T5d spread / slippage costs are USD-scale', tr.every(x => x.spreadUsd > 0 && x.spreadUsd < 200 * x.lots + 1));
}

// 6. Real swap handling
{
  // 1 lot long USDJPY on the triple day: 5.226pt * 0.001 * 100000 * 3 = 1567.8 JPY -> /150 USD
  const jpy = t.calcRolloverSwapUsd('USDJPY', 1, 1, 150, 3);
  ok('T6a USDJPY long triple-day swap (JPY)', near(jpy, 1567.8, 1e-9), `(${jpy.toFixed(3)} JPY -> ${(jpy / 150).toFixed(3)} USD)`);
  ok('T6b USDJPY short normal-day swap (JPY)', near(t.calcRolloverSwapUsd('USDJPY', -1, 1, 150, 2), -1600, 1e-9));
  ok('T6c USDCAD triples on Thursday only', near(t.calcRolloverSwapUsd('USDCAD', 1, 1, 1.35, 4), 3 * 3.52 * 1e-5 * 1e5) && near(t.calcRolloverSwapUsd('USDCAD', 1, 1, 1.35, 3), 3.52 * 1e-5 * 1e5));
  ok('T6d all 36 FX pairs carry real swap points', t.TW_FX_SYMBOLS.length === 36 && t.TW_FX_SYMBOLS.every(s => t.TW_SPECS[s].swapMode === 'points' && Number.isFinite(t.TW_SPECS[s].longSwap) && Number.isFinite(t.TW_SPECS[s].shortSwap)));
  ok('T6e 100000-unit contracts, JPY pairs use 3 digits', t.TW_FX_SYMBOLS.every(s => t.TW_SPECS[s].units === 100000 && t.TW_SPECS[s].digits === (s.endsWith('JPY') ? 3 : 5)));
}

// 7. broker-swap-pro.json overrides (verified file wins for the symbols it contains)
{
  const json = JSON.parse(fs.readFileSync(path.join(root, 'broker-swap-pro.json'), 'utf8'));
  const xauBefore = JSON.stringify([t.TW_SPECS.XAUUSD.longSwap, t.TW_SPECS.XAUUSD.shortSwap]);
  const applied = t.applyBrokerSwapOverrides(json);
  ok('T7a EURUSD / GBPUSD / USDJPY / AUDUSD taken from broker-swap-pro.json', ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'].every(s => applied.includes(s) && t.TW_SPECS[s].swapSource === 'broker-swap-pro.json'));
  ok('T7b EURUSD swap = -4.753 / +1.51', t.TW_SPECS.EURUSD.longSwap === -4.753 && t.TW_SPECS.EURUSD.shortSwap === 1.51);
  ok('T7c USDJPY swap = 5.328 / -16.19, still converted to USD', t.TW_SPECS.USDJPY.longSwap === 5.328 && t.TW_SPECS.USDJPY.shortSwap === -16.19 && t.TW_SPECS.USDJPY.quote === 'JPY');
  ok('T7d XAUUSD values unchanged by identical JSON', JSON.stringify([t.TW_SPECS.XAUUSD.longSwap, t.TW_SPECS.XAUUSD.shortSwap]) === xauBefore);
  ok('T7e pairs missing from the JSON keep the screenshot table', t.TW_SPECS.GBPJPY.swapSource === 'MT5 規格截圖 2026-12-08' && t.TW_SPECS.GBPJPY.longSwap === 8.015);
  ok('T7f bad input is ignored', t.applyBrokerSwapOverrides(null).length === 0 && t.applyBrokerSwapOverrides({ EURUSD: { mode: 'points' } }).length === 0);
}

// 8. Total-risk cap
{
  ok('T8a 8 positions x 2% capped at 4%', t.effectiveTotalRiskPct(2, 8, 4) === 4);
  ok('T8b 2 positions x 2% with 12% cap stays 4%', t.effectiveTotalRiskPct(2, 2, 12) === 4);
  ok('T8c 8 x 2% with 12% cap = 12%, never 16%', t.effectiveTotalRiskPct(2, 8, 12) === 12);
  ok('T8d no cap falls back to risk x count', t.effectiveTotalRiskPct(5, 2, null) === 10);
}

// 9. Frozen baseline untouched (content guard)
{
  const frozen = ['forward-baseline-brent.json', 'scripts/forward-audit-brent.mjs'].filter(f => fs.existsSync(path.join(root, f)));
  ok('T9 frozen baseline files present and readable', frozen.length === 2 && frozen.every(f => fs.statSync(path.join(root, f)).size > 0));
}

if (failed) { console.error(`\n💥 ${failed} test(s) FAILED`); process.exit(1); }
console.log('\n🎉 ALL TW-STRUCTURE TEST-VERSION (FX / USD CONVERSION / SWAP / RISK CAP) TESTS PASSED!');
