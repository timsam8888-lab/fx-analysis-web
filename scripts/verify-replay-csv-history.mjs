import assert from 'node:assert/strict';
import { CSV_PERIODS, latestCompletedPrices, parseReplayCsv, replayStrategyBars } from '../replay-csv-history.mjs';
import { auditSoloEngines } from '../replay-v1-dualtrack.mjs';
import { auditFxSolo } from '../replay-fx-v1.mjs';

const start = Date.UTC(2025, 0, 1) / 1000;
const makeRow = (time, price, width = 1) => [time, price, price + width, price - width, price, 1];
const mt5Csv = rows => '<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\n' +
  rows.map(([time, ...values]) => {
    const [date, clock] = new Date(time * 1000).toISOString().slice(0, 19).split('T');
    return [date.replaceAll('-', '.'), clock, ...values].join('\t');
  }).join('\n');

for (const [period, seconds] of Object.entries(CSV_PERIODS)) {
  const rows = Array.from({ length: 8 }, (_, index) => makeRow(start + index * seconds, 100 + index));
  const csvText = mt5Csv(rows);
  const imported = parseReplayCsv(csvText, { period, offset: 2 });
  assert.equal(imported.rows.length, 8);
  assert.equal(imported.rows[0][0], start - 7200);
  assert.equal(imported.period, period);
  const autoImported = parseReplayCsv(csvText, { period: 'auto', offset: 2 });
  assert.equal(autoImported.period, period, `auto-detect must resolve ${period}`);
  assert.equal(autoImported.rows.length, 8);
  const wrong = period === 'M5' ? 'H4' : 'M5';
  assert.throws(() => parseReplayCsv(csvText, { period: wrong, offset: 2 }), /請改選正確週期/);
}
const timestamp = new Date(start * 1000).toISOString();
const absolute = parseReplayCsv(`DateTime,Open,High,Low,Close\n${timestamp},100,101,99,100`, { period: 'H4', offset: 2 });
assert.equal(absolute.rows[0][0], start);

const end = start + CSV_PERIODS.H4;
const higher = new Map([[CSV_PERIODS.H4, [makeRow(start, 90), makeRow(end, 91)]]]);
const m5 = Array.from({ length: 49 }, (_, index) => makeRow(start + index * CSV_PERIODS.M5, 100));
const bars = replayStrategyBars(m5, CSV_PERIODS.H4, higher);
assert.deepEqual(bars.map(bar => [bar.t, bar.o, bar.coverage]), [[start, 100, 14400], [end, 91, 14400]]);
assert.equal(replayStrategyBars([], CSV_PERIODS.M15, higher).length, 0);
const firstSessionHour = end + 4 * 3600 + 3600;
const hourOnly = new Map([[CSV_PERIODS.H1, [makeRow(firstSessionHour, 101)]]]);
const [sessionBar] = replayStrategyBars([], CSV_PERIODS.H4, hourOnly);
assert.equal(sessionBar.t, firstSessionHour - 3600);
assert.equal(sessionBar.openAt, firstSessionHour);
assert.equal(latestCompletedPrices([], higher, end - 1), undefined);
assert.equal(latestCompletedPrices([], higher, end).close, 90);

const shifted = new Map([[CSV_PERIODS.H4, [makeRow(start - 7200, 110), makeRow(end - 7200, 120)]]]);
assert.deepEqual(replayStrategyBars(m5, CSV_PERIODS.H4, shifted).map(bar => bar.t), [start - 7200, end - 7200]);

const trendRows = (price, unit) => Array.from({ length: 160 }, (_, index) => {
  const direction = index < 100 ? index : 200 - index;
  return makeRow(start + index * CSV_PERIODS.H4, price + direction * unit, unit * 0.3);
});
const btc = new Map([['BTCUSD', new Map([[CSV_PERIODS.H4, trendRows(50000, 100)]])]]);
const fx = new Map([['USDJPY', new Map([[CSV_PERIODS.H4, trendRows(140, 0.1)]])]]);
const whitelistSolo = auditSoloEngines(new Map(), 3000, btc);
const fxSolo = auditFxSolo(new Map(), 3000, fx);
assert.ok(whitelistSolo.get('btc_h4_dc').n > 0, 'Whitelist H4 should backtest on H4-only history');
assert.ok(fxSolo.get('usdjpy_h4_dc').n > 0, 'FX H4 should backtest on H4-only history');
assert.equal(whitelistSolo.get('btc_m15_orb').n, 0);
assert.equal(fxSolo.get('usdjpy_m15_orb').n, 0);
const smallWhitelist = auditSoloEngines(new Map(), 100, btc).get('btc_h4_dc');
const smallFx = auditFxSolo(new Map(), 100, fx).get('usdjpy_h4_dc');
assert.equal(smallWhitelist.n, 0);
assert.equal(smallFx.n, 0);
assert.ok(smallWhitelist.minLotSkips > 0, 'H4 reports minimum-lot skips separately');
assert.ok(smallFx.minLotSkips > 0, 'FX reports minimum-lot skips separately');

console.log('Replay CSV: M5/M15/H1/H4 parsing, phase alignment, source priority, causal pricing and both H4 engines passed.');
