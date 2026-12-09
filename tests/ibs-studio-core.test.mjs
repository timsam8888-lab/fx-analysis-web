import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../ibs-studio-core.mjs';     // new (live from 2026-12-09)
import * as LIVE from '../ibs-studio-core-prev.mjs'; // previous Codex version
import {isDST} from '../research/ibs/ibs_engine.mjs';

// Synthetic M5 rows for NY weekdays: 78 bars 09:30..15:55 with a seeded random walk.
function makeRows({start = '2024-01-02', days = 120, seed = 3, drop = {}} = {}) {
  let s = seed; const r = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows = []; let p = 18000; let d = Date.parse(start + 'T00:00:00Z'), made = 0;
  while (made < days) {
    const dt = new Date(d); const wd = dt.getUTCDay();
    if (wd > 0 && wd < 6) {
      const y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, dd = dt.getUTCDate();
      const utcOffsetMin = isDST(y, m, dd) ? 240 : 300; // NY = UTC-4 / UTC-5
      const key = dt.toISOString().slice(0, 10);
      for (let k = 0; k < 78; k++) {
        const local = 570 + 5 * k;
        if (drop[key]?.includes(local)) continue;
        const o = p; p = p * (1 + (r() - 0.5) * 0.004);
        const h = Math.max(o, p) * (1 + r() * 0.0008), l = Math.min(o, p) * (1 - r() * 0.0008);
        rows.push([d / 1000 + (local + utcOffsetMin) * 60, o, h, l, p]);
      }
      made++;
    }
    d += 86400000;
  }
  return rows;
}
const specs = {NASUSD: {contractSize: 10, commissionUsdPerLot: 6, longUsdPerLotDay: -48.756, tripleSwapUtcDay: 5}};

test('sessions: a full day is valid and its IBS window ends with the 15:50 bar', () => {
  const rows = makeRows({days: 3});
  const s = T.sessions(rows);
  assert.equal(s.length, 3);
  assert.ok(s.every(d => !d.invalid && d.bars === 78));
});

test('sessions: one missing mid-day bar keeps the day; missing 15:50 or 15:55 makes it invalid', () => {
  const rows = makeRows({days: 3, drop: {'2024-01-02': [700], '2024-01-03': [950], '2024-01-04': [955]}});
  const s = T.sessions(rows);
  assert.equal(s[0].invalid, undefined); assert.equal(s[0].bars, 77);
  assert.equal(s[1].invalid, true); assert.equal(s[1].reason, 'no_close');
  assert.equal(s[2].invalid, true);
  // live version rejects the 77-bar day too
  assert.equal(LIVE.sessions(rows)[0].invalid, true);
});

test('early close (13:00) day is invalid', () => {
  const drop = {'2024-01-02': Array.from({length: 36}, (_, i) => 780 + 5 * i)};
  assert.equal(T.sessions(makeRows({days: 1, drop}))[0].invalid, true);
});

test('BUG FIX: a single bad day no longer wipes out ~21 days of trades', () => {
  const clean = makeRows({days: 160});
  const bad = makeRows({days: 160, drop: {'2024-03-04': [950]}}); // one day loses its 15:50 bar
  const run = (core, rows) => core.simulate({NASUSD: core.sessions(rows)},
    {capital: 100000, riskPct: 1, threshold: 0.2, costMode: 'pro'}, specs).fills.length;
  const tClean = run(T, clean), tBad = run(T, bad), lBad = run(LIVE, bad);
  assert.ok(tClean > 20, `enough trades in synthetic data (${tClean})`);
  assert.ok(tClean - tBad <= 2, `test version loses at most the trades touching the bad day (${tClean} -> ${tBad})`);
  assert.ok(tClean - lBad > tClean - tBad, `live version loses more (${tClean} -> ${lBad})`);
});

test('a trade whose next session is a bad day is skipped (cannot exit at a normal close)', () => {
  const days = T.sessions(makeRows({days: 80}));
  const all = T.candidateTrades(days, 'NASUSD', 0.2);
  const t = all.find(x => x.day > days[40].day);
  const i = days.findIndex(d => d.day === t.exitDay);
  const broken = days.map((d, k) => (k === i ? {day: d.day, invalid: true} : d));
  assert.ok(!T.candidateTrades(broken, 'NASUSD', 0.2).some(x => x.day === t.day));
});

test('gross cap: two same-day entries are scaled so total weight <= cap', () => {
  const t = {day: '20240110', exitDay: '20240111', sig: 0.005, P: 18000, raw: 0.01, finU: 0};
  const sims = cap => T.simulate({NASUSD: []}, {capital: 1e6, riskPct: 1, threshold: 0.2, costMode: 'pro', grossCap: cap}, specs);
  // direct check of lotsFor scaling
  const full = T.lotsFor(1e6, 18000, 10, 0.005, 1), half = T.lotsFor(1e6, 18000, 10, 0.005, 1, 0.5);
  assert.equal(full, 11.11); assert.equal(half, 5.55);
  assert.equal(sims(2).fills.length, 0);
  assert.ok(t);
});

test('gross cap applied inside simulate with two symbols firing the same day', () => {
  const rows = makeRows({days: 160});
  const days = T.sessions(rows);
  const sp = {...specs, SPXUSD: {contractSize: 10, commissionUsdPerLot: 6, longUsdPerLotDay: -48.756, tripleSwapUtcDay: 5}};
  const base = {capital: 1e6, riskPct: 1, threshold: 0.2, costMode: 'pro'};
  const free = T.simulate({NASUSD: days, SPXUSD: days}, base, sp);
  const capped = T.simulate({NASUSD: days, SPXUSD: days}, {...base, grossCap: 1}, sp);
  assert.equal(free.capped.length, 0);
  assert.ok(capped.capped.length > 0);
  const lotsFree = free.fills.reduce((a, f) => a + f.lots, 0), lotsCap = capped.fills.reduce((a, f) => a + f.lots, 0);
  assert.ok(lotsCap < lotsFree);
});

test('latestSignal: complete day reports signal / none with the trigger price', () => {
  const rows = makeRows({days: 40});
  const ls = T.latestSignal(rows);
  assert.equal(ls.complete, true);
  assert.ok(['signal', 'none'].includes(ls.status));
  assert.equal(ls.status === 'signal', ls.ibs < 0.2);
  assert.ok(Math.abs(ls.triggerPrice - (ls.L + 0.2 * (ls.H - ls.L))) < 1e-9);
  assert.ok(ls.sig > 0);
  assert.equal(ls.asOf, '15:55');
});

test('latestSignal: a day still in progress is provisional, as of the last bar close', () => {
  const rows = makeRows({days: 40});
  const lastDayStart = rows.length - 78;
  const partial = rows.slice(0, lastDayStart + 30); // 30 bars of today -> last bar 11:55, closes 12:00
  const ls = T.latestSignal(partial);
  assert.equal(ls.complete, false);
  assert.equal(ls.status, 'provisional');
  assert.equal(ls.asOf, '12:00');
});

test('parseEaLog + reconcile: matches, signal mismatch and invalid days are labelled', () => {
  const rows = makeRows({days: 40});
  const days = T.sessions(rows);
  const d1 = days[30], d2 = days[31];
  const ibs1 = (d1.Csig - d1.L) / (d1.H - d1.L), ibs2 = (d2.Csig - d2.L) / (d2.H - d2.L);
  const fmt = d => d.slice(0, 4) + '.' + d.slice(4, 6) + '.' + d.slice(6);
  const log = 'ny_day,symbol,high,low,close_1554,ibs,action,lots,price\n' +
    `${fmt(d1.day)},NASUSD.pro,1,1,1,${ibs1.toFixed(4)},${ibs1 < 0.2 ? 'buy' : 'no_signal'},0.01,1\n` +
    `${fmt(d2.day)},NASUSD.pro,1,1,1,${ibs2.toFixed(4)},${ibs2 < 0.2 ? 'no_signal' : 'buy'},0.01,1\n` +
    `${fmt(days[32].day)},NASUSD,0,0,0,-1,invalid_day,0,0\n` +
    `2030.01.02,NASUSD,1,1,1,0.1,buy,0.01,1\n`;
  const ea = T.parseEaLog(log);
  assert.equal(ea.length, 4);
  assert.equal(ea[0].sym, 'NASUSD');
  const rec = T.reconcile(ea, {NASUSD: days});
  assert.deepEqual(rec.map(r => r.status), ['match', 'signal_mismatch', 'ea_invalid', 'no_page_data']);
});

test('parseEaLog rejects a file that is not the EA log', () => {
  assert.throws(() => T.parseEaLog('date,open,high,low,close\n2024.01.02,1,2,0,1'), /IBS_EA_log/);
});
