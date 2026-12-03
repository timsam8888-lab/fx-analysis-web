'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = join(__dirname, '..');
const engine = vm.createContext({});
vm.runInContext(fs.readFileSync(join(root, 'range-scan.js'), 'utf8'), engine);
const app = fs.readFileSync(join(root, 'app.js'), 'utf8');
const config = vm.createContext({});
for (const name of ['pipSizes']) {
  const declaration = app.match(new RegExp(`const ${name} = \\{[\\s\\S]*?\\n\\};`));
  assert(declaration, `Missing ${name} in app.js`);
  vm.runInContext(declaration[0], config);
}

const pairs = [...fs.readFileSync(join(root, 'index.html'), 'utf8')
  .match(/<select id="pair">([\s\S]*?)<\/select>/)[1].matchAll(/value="([A-Z]{3}\/[A-Z]{3})"/g)].map(match => match[1]);
const peers = { 'GBP/USD': 'EUR/USD', 'XAU/USD': 'XAG/USD', 'XAG/USD': 'XAU/USD' };
const conversionPairs = ['EUR/USD', 'GBP/USD', 'AUD/USD', 'USD/JPY'];
// Reference candles support SMT and cross-rate conversion without adding ranked instruments.
const requiredPairs = new Set([...pairs, ...Object.values(peers), ...conversionPairs]);
const strategies = {
  1: 'backtestSmcStrategy',
  2: 'backtestAsianOrbStrategy',
  3: 'backtestTripleStStrategy',
  4: 'backtestSmtDivergenceStrategy',
  5: 'backtestZoneRejectionStrategy',
  6: 'backtestDonchianCompressionStrategy',
};
const intervals = [24, 48, 72];
const rrTargets = [1, 1.5, 2, 3];
const margin = 0.1;
const leverage = 500;
const notional = margin * leverage;
const rr = 1.5;
const step = 300;
const input = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
// A candle has to have closed before collection began, with time for the feed to settle.
const cutoff = Math.floor((input.fetchedAt - 30) / step) * step;
assert(Number.isFinite(cutoff));

const series = {};
const latestBars = {};
for (const pair of requiredPairs) {
  const values = input.symbols[pair.replace('/', '')];
  assert(Array.isArray(values), `Missing bars for ${pair}`);
  const bars = values.filter(row => row[0] + step <= cutoff)
    .map(([time, open, high, low, close, volume = 0]) => ({ time, open, high, low, close, volume }));
  assert(bars.length >= 1000 && bars[0].time <= cutoff - 72 * 3600, `History too short for ${pair}`);
  assert(bars.every((b, i) => b.time % step === 0 && [b.open, b.high, b.low, b.close].every(x => x > 0 && Number.isFinite(x))
    && b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close) && (!i || b.time > bars[i - 1].time)),
  `Invalid or unordered OHLC bars for ${pair}`);
  series[pair] = bars;
}
const closeTimes = Object.values(series).map(bars => bars.at(-1).time + step);
assert(Math.max(...closeTimes) - Math.min(...closeTimes) <= 6 * 3600, 'Some instruments appear to be stale');
for (const pair of pairs) latestBars[pair] = series[pair].at(-1).time + step;

const rates = Object.fromEntries(conversionPairs.map(pair =>
  [pair, new Map(series[pair].map(bar => [bar.time, bar]))]));
function pnl(pair, trade) {
  const [base, quote] = pair.split('/');
  const move = trade.rMultiple * trade.riskDist; // Strategy engine already deducts the configured spread.
  if (quote === 'USD') return notional * move / trade.entry;
  if (base === 'USD') return notional * move / trade.exit;
  const baseUsd = rates[base + '/USD']?.get(trade.entryTime)?.open;
  const quoteUsd = quote === 'JPY'
    ? 1 / rates['USD/JPY'].get(trade.exitTime)?.close
    : rates[quote + '/USD']?.get(trade.exitTime)?.close;
  assert(baseUsd > 0 && quoteUsd > 0, `Missing ${pair} conversion rate`);
  return notional * move * quoteUsd / baseUsd;
}

const stdSpreads = vm.runInContext('backtestSpreads', engine);
const byRr = {};
for (const targetRr of rrTargets) {
  const rrWindows = Object.fromEntries(intervals.map(hours => [hours, {}]));
  for (const pair of pairs) {
    const isMetal = pair.startsWith('XA');
    const pipSize = configPip(pair);
    const spread = stdSpreads[pair];
    assert(Number.isFinite(spread) && spread > 0, `Missing STD spread for ${pair}`);
    const options = { rr: targetRr, pipSize, spread, killzoneOnly: true, isMetal };
    for (const hours of intervals) rrWindows[hours][pair] = {};
    for (const [id, method] of Object.entries(strategies)) {
      if (id === '4' && !peers[pair]) continue;
      const args = id === '4' ? [series[pair], series[peers[pair]], options] : [series[pair], options];
      const result = engine[method](...args);
      const trades = result.trades.map(trade => {
        const profit = pnl(pair, trade);
        assert(Number.isFinite(profit) && Number.isFinite(trade.rMultiple) && Number.isFinite(trade.entryTime)
          && trade.exitTime >= trade.entryTime && trade.exitTime < cutoff, `Invalid trade for ${pair} / ${id}`);
        return { entry: trade.entryTime, profit, r: trade.rMultiple };
      });
      const active = result.openPosition?.entryTime ?? result.openPosition?.fillTime;
      assert(!result.openPosition || Number.isFinite(active), `Missing fill time for ${pair} / ${id}`);
      for (const hours of intervals) {
        const start = cutoff - hours * 3600;
        const settled = trades.filter(trade => trade.entry >= start);
        const open = Number(active >= start);
        rrWindows[hours][pair][id] = {
          filled: settled.length + open, closed: settled.length, open,
          wins: settled.filter(trade => trade.profit > 1e-12).length,
          net: Number(settled.reduce((sum, trade) => sum + trade.profit, 0).toFixed(6)),
          netR: Number(settled.reduce((sum, trade) => sum + trade.r, 0).toFixed(4)),
        };
      }
    }
  }
  byRr[String(targetRr)] = rrWindows;
}
function configPip(pair) {
  return vm.runInContext('pipSizes', config)[pair] ?? 0.0001;
}
const snapshot = {
  version: 1,
  generatedAt: input.fetchedAt,
  cutoff,
  provider: input.provider,
  latestBars,
  settings: { balance: 100, margin, leverage, notional, rr, rrTargets, step, spreadProfile: 'std-2026-12-03', spreads: stdSpreads },
  windows: byRr[String(rr)],
  byRr,
};
fs.writeFileSync(process.argv[3], JSON.stringify(snapshot, null, 2) + '\n');
console.log(`Published ${pairs.length} instruments (${rrTargets.map(r => r + 'R').join('/')}) as of ${new Date(cutoff * 1000).toISOString()}`);
