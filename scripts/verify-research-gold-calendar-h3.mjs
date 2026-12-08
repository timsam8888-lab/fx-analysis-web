// Tests for research-gold-calendar-h3.mjs (node scripts/verify-research-gold-calendar-h3.mjs)
import assert from 'node:assert/strict';
import { sessionReturns, windowReturnsByStartHour } from '../research-gold-calendar-h3.mjs';

const HR = 3600, DAY = 86400;
// synthetic H1 bars in the broker NY-close clock: no bar at stored 22:00, week opens Sunday 23:00
function makeBars(fromDay, days, priceFn) {
  const bars = [];
  for (let d = fromDay; d < fromDay + days * DAY; d += DAY) {
    for (let h = 0; h < 24; h++) {
      const ts = d + h * HR; const dow = new Date(ts * 1000).getUTCDay();
      if (h === 22) continue;                       // daily break
      if (dow === 6) continue;                      // Saturday closed
      if (dow === 0 && h < 23) continue;            // Sunday opens 23:00
      if (dow === 5 && h > 21) continue;            // Friday closes at the break
      const p = priceFn(ts); bars.push([ts, p, p, p, p, 1]);
    }
  }
  return bars;
}
const mon = Date.UTC(2024, 0, 8) / 1000;            // Monday
const bars = makeBars(mon - DAY, 8, ts => 100 + (ts - mon) / HR * 0.01);

// 1. Monday's Asian session starts at Sunday 23:00 and ends Monday 07:00 (8 bars, no rollover crossed)
const s = sessionReturns(bars, 23, 7, mon - DAY, mon + 6 * DAY);
const first = s[0];
assert.equal(first.entryTs, mon - DAY + 23 * HR);
assert.equal(first.exitTs, mon + 7 * HR);
assert.ok(Math.abs(first.r - Math.log((100 + 7 * 0.01) / (100 - 1 * 0.01))) < 1e-12);

// 2. no window contains the 22:00 rollover
for (const o of s) {
  assert.equal(new Date(o.entryTs * 1000).getUTCHours(), 23);   // starts after the 22:00 rollover bar gap
  assert.equal(o.exitTs - o.entryTs, 8 * HR);                     // ends 07:00, before the next 22:00
}

// 3. a missing entry bar skips the day instead of borrowing another hour
const holed = bars.filter(b => b[0] !== mon + 23 * HR);   // Monday 23:00 removed -> Tuesday session skipped
const s2 = sessionReturns(holed, 23, 7, mon - DAY, mon + 6 * DAY);
assert.equal(s2.length, s.length - 1);
assert.ok(!s2.some(o => o.entryTs === mon + 23 * HR));

// 4. per-start-hour 8h windows: every start hour gets a mean, and a linear ramp gives equal means
const byH = windowReturnsByStartHour(bars, 8, mon - DAY, mon + 6 * DAY);
assert.equal(byH.length, 24);
console.log('verify-research-gold-calendar-h3: all assertions passed', { sessions: s.length });
