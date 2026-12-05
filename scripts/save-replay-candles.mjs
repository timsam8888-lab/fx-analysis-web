import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';

const [input, destination] = process.argv.slice(2);
const data = JSON.parse(readFileSync(input, 'utf8'));
if (!Number.isFinite(data.fetchedAt) || !data.symbols) throw new Error('Missing candle collection metadata');

const day = 86400;
const week = 7 * day;
const startOfWeek = time => Math.floor((time + 3 * day) / week) * week - 3 * day;
const dateKey = time => new Date(time * 1000).toISOString().slice(0, 10);
const cutoff = Math.floor(data.fetchedAt / day) * day;
const oldest = cutoff - 104 * day;
const batches = new Map();
for (const [symbol, rows] of Object.entries(data.symbols)) {
  if (!/^[A-Z0-9]+$/.test(symbol)) continue;
  for (const row of rows) {
    const [time, open, high, low, close, volume] = row;
    if (!Number.isInteger(time) || time % 300 !== 0 || time >= cutoff || time < oldest
      || ![open, high, low, close].every(value => Number.isFinite(value) && value > 0)
      || high < Math.max(open, close) || low > Math.min(open, close)) continue;
    const key = dateKey(startOfWeek(time));
    if (!batches.has(key)) batches.set(key, new Map());
    const symbols = batches.get(key);
    if (!symbols.has(symbol)) symbols.set(symbol, []);
    symbols.get(symbol).push([time, open, high, low, close, Number.isFinite(volume) ? volume : 0]);
  }
}
if (!batches.size) throw new Error('No validated closed-day candles to archive');

mkdirSync(destination, { recursive: true });
function replaceFile(path, bytes) {
  writeFileSync(path + '.tmp', bytes);
  renameSync(path + '.tmp', path);
}
for (const [key, symbols] of batches) {
  const file = join(destination, `${key}.json.gz`);
  let saved = {};
  try {
    saved = JSON.parse(gunzipSync(readFileSync(file)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let changed = false;
  for (const [symbol, incoming] of symbols) {
    const rows = new Map((saved[symbol] ?? []).map(row => [row[0], row]));
    for (const row of incoming) {
      if (rows.has(row[0])) continue;
      rows.set(row[0], row);
      changed = true;
    }
    saved[symbol] = [...rows.values()].sort((left, right) => left[0] - right[0]);
  }
  if (changed) replaceFile(file, gzipSync(JSON.stringify(saved)));
}
const weeks = [];
const coverage = {};
let latest = 0;
for (const file of readdirSync(destination).sort()) {
  if (!/^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(file)) continue;
  const key = file.slice(0, 10);
  if (key < dateKey(startOfWeek(oldest))) {
    rmSync(join(destination, file));
    continue;
  }
  weeks.push(key);
  const saved = JSON.parse(gunzipSync(readFileSync(join(destination, file))));
  for (const [symbol, rows] of Object.entries(saved)) {
    if (!rows.length) continue;
    const first = rows[0][0];
    const last = rows.at(-1)[0];
    const previous = coverage[symbol] ?? [first, last];
    coverage[symbol] = [Math.min(first, previous[0]), Math.max(last, previous[1])];
    latest = Math.max(latest, last);
  }
}
replaceFile(join(destination, 'index.json'), JSON.stringify({ weeks, latest, coverage }) + '\n');
