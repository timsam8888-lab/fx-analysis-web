'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const phoneUrl = 'https://timsam8888-lab.github.io/fx-analysis-web/FX-analysis-phone/';
const interval = '5m';
const step = 300;
const lookback = 15 * 60;

async function sendMessage(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  assert(token && chatId, 'Set both Telegram repository secrets.');
  let response;
  try {
    response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new Error('Could not reach Telegram.');
  }
  assert(response.ok && (await response.json()).ok, `Telegram rejected the message (HTTP ${response.status}).`);
}

async function scan(snapshotPath, statePath, dryRun) {
  const instruments = require('../instruments.js');
  const { specialInstruments } = instruments;
  const { fetchCryptoCandles } = await import('../crypto-candles.mjs');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const phone = fs.readFileSync(path.join(root, 'FX-analysis-phone/index.html'), 'utf8');
  const minWinRate = Number(phone.match(/id="smart-rotation-panel" data-min-win-rate="(\d+)"/)?.[1]);
  assert(minWinRate > 0 && minWinRate <= 100, 'Missing mobile rotation win rate.');
  const context = vm.createContext({
    URL, URLSearchParams, fetch,
    energyInstruments: specialInstruments,
    cryptoInstruments: Object.fromEntries(Object.entries(specialInstruments).filter(([pair]) => /^(BTC|ETH)\//.test(pair))),
    compareTime: (a, b) => a - b,
    refreshBySource: {},
  });

  for (const file of ['daily-rotation.js', 'range-scan.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  }
  // Read the same declarations the browser uses without starting the DOM application.
  for (const name of ['intervalMeta', 'nyClock', 'pipSizes', 'patternScanners', 'isNyWeekendClosed',
    'isFxBarClosed', 'getSmtPeerPair', 'fetchBiquote', 'rangeMatchKey', 'resolveEffectiveSignalStatus']) {
    const declaration = app.match(new RegExp(
      `^(?:const |(?:async )?function )${name}\\b[\\s\\S]*?^\\}[);]*`, 'm',
    ));
    assert(declaration, `Missing app declaration: ${name}`);
    vm.runInContext(declaration[0], context, { filename: 'app.js' });
  }

  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  assert(snapshot.byRr && snapshot.settings?.spreadProfile === 'pro-0.6pip-v2', 'Unsupported strategy snapshot.');
  const now = Math.floor(Date.now() / 1000);
  assert(now - snapshot.generatedAt < 3 * 3600, 'Strategy performance data is more than 3 hours old.');

  const pairs = instruments.flatMap(([, rows]) => rows.map(([pair]) => pair));
  const strategyIds = vm.runInContext('strategyGroups.all', context);
  const plan = context.computeDailyRotation(snapshot, pairs, 'steady', {
    maxPerPair: Infinity, minWinRate, rankByWinRate: true, rejectNegativeWindows: true, strategyIds,
  });
  const marketCount = plan.primary.filter(job => job.orderType === 'market').length;
  console.log(`Eligible primary strategies: ${plan.primary.length - marketCount} limit, ${marketCount} market (72h win rate ≥${minWinRate}%).`);

  const candles = new Map();
  const required = new Set(plan.primary.map(job => job.pair));
  for (const job of plan.primary) {
    if (job.stratId === 4) {
      const peer = context.getSmtPeerPair(job.pair);
      if (peer) required.add(peer);
    }
  }
  const queue = [...required];
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length) {
      const pair = queue.shift();
      try {
        const signal = AbortSignal.timeout(15000);
        const bars = context.cryptoInstruments[pair]
          ? await fetchCryptoCandles(pair, interval, { limit: 300, signal, closedOnly: false })
          : (await context.fetchBiquote(pair, interval, signal, { scanWindow: true })).candles;
        candles.set(pair, bars);
      } catch (error) {
        console.warn(`Unable to load ${pair}: ${error.message}`);
      }
    }
  }));

  const asOf = Math.floor(Date.now() / 1000);
  const scanners = vm.runInContext('patternScanners', context);
  const pipSizes = vm.runInContext('pipSizes', context);
  const sent = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
  const pending = new Map();
  for (const job of plan.primary) {
    const { pair, rr } = job;
    const bars = candles.get(pair);
    const peerData = job.stratId === 4 ? candles.get(context.getSmtPeerPair(pair)) : undefined;
    if (!bars?.length || (job.stratId === 4 && !peerData?.length)) continue;
    const pipSize = specialInstruments[pair]?.pip ?? pipSizes[pair] ?? 0.0001;
    const options = {
      pair, isMetal: job.isMetal, peerData, pipSize, rr,
      spread: context.proTradeCost(pipSize, pair),
    };
    const isClosed = time => context.isFxBarClosed(time, interval, pair);
    for (const kind of [job.bullKind, job.bearKind]) {
      const { match } = scanners[kind](bars, step, asOf, isClosed, options);
      const formedAt = match?.setupFormedAt ?? match?.formedAt;
      if (!(formedAt >= asOf - lookback && formedAt <= asOf)) continue;
      const isMarket = job.orderType === 'market';
      const eligibleStatus = isMarket ? 'fresh-entry' : 'pending';
      if (context.resolveEffectiveSignalStatus(match, asOf) !== eligibleStatus) continue;
      const id = context.rangeMatchKey({ ...match, pair, interval, kind, rr, rotationJobKey: true });
      if (Object.hasOwn(sent, id)) continue;
      const direction = kind.endsWith('-bull') ? '做多' : '做空';
      const order = isMarket ? '市價' : '掛單';
      pending.set(id, `${pair} · ${order}${direction} · ${job.stratLabel} · 1:${rr} · 72h ${job.wr72.toFixed(1)}%`);
    }
  }
  console.log(`Fetched ${candles.size}/${required.size} candle series. New signals: ${pending.size}.`);
  if (!dryRun) {
    const heading = 'FX-analysis · 5 分 K 新訊號';
    const entries = [...pending];
    for (let offset = 0; offset < entries.length; offset += 25) {
      const batch = entries.slice(offset, offset + 25);
      await sendMessage([heading, ...batch.map(([, line]) => line), '', phoneUrl].join('\n'));
      for (const [id] of batch) sent[id] = asOf;
      const retained = Object.fromEntries(Object.entries(sent).filter(([, time]) => time >= asOf - 24 * 3600));
      fs.writeFileSync(statePath, JSON.stringify(retained));
      if (offset === 0 && process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, 'history_changed=true\n');
      }
    }
  }
  if (candles.size < required.size) throw new Error('Some candle series could not be loaded.');
}

async function main() {
  const [mode, snapshotPath, statePath] = process.argv.slice(2);
  if (mode === 'test') {
    await sendMessage('FX-analysis GitHub Actions 鎖屏通知測試');
    console.log('Telegram accepted the test message.');
  } else {
    assert(['scan', 'dry-run'].includes(mode), 'Expected scan, dry-run or test.');
    await scan(snapshotPath, statePath, mode === 'dry-run');
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
