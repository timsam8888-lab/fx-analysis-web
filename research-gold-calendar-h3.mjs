// Gold calendar study (2026-12-08), layer H3: Asian-session long on MT5 H1 bars.
// Bars are [ts, open, high, low, close, vol] in the broker's New-York-close clock
// (no bar at stored 22:00 in any season; rollover = stored 22:00), see research/gold-calendar/PREREG.md.
const HR = 3600, DAY = 86400;

/** Session log returns, entry at open of stored hour `eh` (>=12 means the previous calendar day),
 *  exit at open of stored hour `xh` on day d. Days whose entry or exit bar is missing are skipped. */
export function sessionReturns(bars, eh, xh, fromTs, toTs) {
  const idx = new Map(bars.map((b, i) => [b[0], i]));
  const out = [];
  const d0 = Math.floor(fromTs / DAY) * DAY;
  for (let d = d0; d < toTs; d += DAY) {
    const dow = new Date(d * 1000).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const entryTs = eh >= 12 ? d - DAY + eh * HR : d + eh * HR;
    const exitTs = d + xh * HR;
    if (entryTs < fromTs) continue;
    const i = idx.get(entryTs), j = idx.get(exitTs);
    if (i === undefined || j === undefined) continue;
    out.push({ d, entryTs, exitTs, year: new Date(d * 1000).getUTCFullYear(), px: bars[i][1], r: Math.log(bars[j][1] / bars[i][1]) });
  }
  return out;
}

/** Mean log return of every `lenH`-hour window by start hour (0-23); null where none exist. */
export function windowReturnsByStartHour(bars, lenH, fromTs, toTs) {
  const idx = new Map(bars.map((b, i) => [b[0], i]));
  const sums = Array(24).fill(0), counts = Array(24).fill(0);
  for (const b of bars) {
    if (b[0] < fromTs || b[0] >= toTs) continue;
    const j = idx.get(b[0] + lenH * HR); if (j === undefined) continue;
    const h = new Date(b[0] * 1000).getUTCHours();
    sums[h] += Math.log(bars[j][1] / b[1]); counts[h]++;
  }
  return sums.map((s, h) => (counts[h] ? s / counts[h] : null));
}

/** Net return per session after spread (USD/oz) + commission (USD/oz), longs filled at bid + spread. */
export function netOf(sessions, spreadUsd, commissionUsd = 0.06) {
  return sessions.map(o => o.r - (spreadUsd + commissionUsd) / o.px);
}
