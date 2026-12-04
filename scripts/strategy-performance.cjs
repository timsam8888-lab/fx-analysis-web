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

const instruments = require('../instruments.js');
const { specialInstruments } = instruments;
const pairs = instruments.flatMap(([, instruments]) => instruments.map(([pair]) => pair));
const peers = { 'BTC/USD': specialInstruments['BTC/USD'].peer, 'GBP/USD': 'EUR/USD', 'XAU/USD': 'XAG/USD', 'XAG/USD': 'XAU/USD' };
const conversionPairs = ['EUR/USD', 'GBP/USD', 'AUD/USD', 'NZD/USD', 'USD/JPY', 'USD/CAD', 'USD/CHF'];
// Reference candles support SMT and cross-rate conversion without adding ranked instruments.
const requiredPairs = new Set([...pairs, ...Object.values(peers), ...conversionPairs]);
const strategies = {
  1: 'backtestSmcStrategy',
  2: 'backtestAsianOrbStrategy',
  3: 'backtestTripleStStrategy',
  4: 'backtestSmtDivergenceStrategy',
  5: 'backtestZoneRejectionStrategy',
  6: 'backtestDonchianCompressionStrategy',
  7: 'backtestMarketPullbackWindowStrategy',
  8: 'backtestMarketTrendPullStrategy',
  9: 'backtestMarketEmaCrossStrategy',
  10: 'backtestMarketRsi2Strategy',
  11: 'backtestMarketReverseRsiStrategy',
  12: 'backtestMarketBbReversionStrategy',
};
const intervals = [24, 48, 72];
const rrTargets = [1, 1.3, 1.5, 1.7, 2, 3];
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
  if (!Array.isArray(values)) continue;
  const bars = values.filter(row => row[0] + step <= cutoff)
    .map(([time, open, high, low, close, volume = 0]) => ({ time, open, high, low, close, volume }));
  if (bars.length < 1000 || bars[0].time > cutoff - 72 * 3600) continue;
  assert(bars.every((b, i) => b.time % step === 0 && [b.open, b.high, b.low, b.close].every(x => x > 0 && Number.isFinite(x))
    && b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close) && (!i || b.time > bars[i - 1].time)),
  `Invalid or unordered OHLC bars for ${pair}`);
  series[pair] = bars;
}
const stdSpreads = vm.runInContext('backtestSpreads', engine);
const group = pair => pair === 'BTC/USD' || pair === 'ETH/USD' ? 'crypto' : 'fx';
const newest = { crypto: -Infinity, fx: -Infinity };
for (const [pair, bars] of Object.entries(series)) {
  newest[group(pair)] = Math.max(newest[group(pair)], bars.at(-1).time);
}
for (const pair of Object.keys(series)) {
  if (newest[group(pair)] - series[pair].at(-1).time > 6 * 3600) delete series[pair];
}
assert(Object.keys(stdSpreads).every(pair => series[pair]), 'Missing established instrument history');

function conversionPair(currency) {
  return ['JPY', 'CHF', 'CAD'].includes(currency) ? 'USD/' + currency : currency + '/USD';
}

const rankedPairs = pairs.filter(pair => {
  const [base, quote] = pair.split('/');
  return series[pair] && (base === 'USD' || quote === 'USD'
    || (series[conversionPair(base)] && series[conversionPair(quote)]));
});
for (const pair of rankedPairs) latestBars[pair] = series[pair].at(-1).time + step;
function usdRate(currency, time, field) {
  const pair = conversionPair(currency);
  const bar = series[pair]?.findLast(row => row.time <= time);
  const price = bar?.[field];
  return pair.startsWith('USD/') ? 1 / price : price;
}
function pnl(pair, trade) {
  const [base, quote] = pair.split('/');
  const move = trade.rMultiple * trade.riskDist; // Strategy engine already deducts the configured spread.
  if (quote === 'USD') return notional * move / trade.entry;
  if (base === 'USD') return notional * move / trade.exit;
  const baseUsd = usdRate(base, trade.entryTime, 'open');
  const quoteUsd = usdRate(quote, trade.exitTime, 'close');
  assert(baseUsd > 0 && quoteUsd > 0, `Missing ${pair} conversion rate`);
  return notional * move * quoteUsd / baseUsd;
}

const spreads = Object.fromEntries(pairs.map(pair => [pair, engine.proTradeCost(configPip(pair), pair)]));
const byRr = {};
for (const targetRr of rrTargets) {
  const rrWindows = Object.fromEntries(intervals.map(hours => [hours, {}]));
  for (const pair of rankedPairs) {
    const isMetal = pair.startsWith('XA');
    const pipSize = configPip(pair);
    const spread = spreads[pair];
    assert(Number.isFinite(spread) && spread > 0, `Missing Pro cost for ${pair}`);
    const options = { rr: targetRr, pipSize, spread, killzoneOnly: true, isMetal };
    for (const hours of intervals) rrWindows[hours][pair] = {};
    for (const [id, method] of Object.entries(strategies)) {
      if (id === '4' && !series[peers[pair]]) continue;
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
  return specialInstruments[pair]?.pip ?? vm.runInContext('pipSizes', config)[pair] ?? 0.0001;
}
const snapshot = {
  version: 1,
  generatedAt: input.fetchedAt,
  cutoff,
  provider: input.provider,
  latestBars,
  settings: {
    balance: 100, margin, leverage, notional, rr, rrTargets, step,
    spreadProfile: 'pro-0.6pip-v2', commissionPips: 0.6,
    strategyGroups: { limit: [1, 2, 3, 4, 5, 6], market: [7, 8, 9, 10, 11, 12] },
    spreads, estimatedSpreadPairs: [],
  },
  windows: byRr[String(rr)],
  byRr,
};
fs.writeFileSync(process.argv[3], JSON.stringify(snapshot, null, 2) + '\n');
console.log(`Published ${rankedPairs.length} instruments (${rrTargets.map(r => r + 'R').join('/')}) as of ${new Date(cutoff * 1000).toISOString()}`);
