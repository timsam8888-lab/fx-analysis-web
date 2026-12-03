import { parquetReadObjects } from './vendor/hyparquet.mjs';

const archiveBase = 'https://huggingface.co/datasets/Yllvar/fx-historical-data/resolve/4e694887c7f63d7e2c15a66aeebc4f45450cb381';
const fileIntervals = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1d': 'D1' };

export async function readReplayArchive(pair, interval, signal) {
  const symbol = pair.replace('/', '');
  const file = `${archiveBase}/${symbol}/${symbol}_${fileIntervals[interval]}.parquet`;
  const response = await fetch(file, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
  if (!response.ok) throw new Error(`歷史資料庫 HTTP ${response.status}`);

  const rows = await parquetReadObjects({
    file: await response.arrayBuffer(),
    columns: ['Time', 'Open', 'High', 'Low', 'Close', 'Volume'],
  });
  const bars = new Map();
  for (const { Time, Open, High, Low, Close, Volume } of rows) {
    if (!(Time instanceof Date) || !Number.isFinite(Time.getTime())) continue;
    if (![Open, High, Low, Close].every((price) => Number.isFinite(price) && price > 0) || High < Low) continue;
    const time = interval === '1d' ? Time.toISOString().slice(0, 10) : Math.floor(Time.getTime() / 1000);
    bars.set(time, { time, open: Open, high: High, low: Low, close: Close, volume: Number(Volume) || 0 });
  }
  return [...bars.values()].sort((a, b) => a.time < b.time ? -1 : 1);
}
