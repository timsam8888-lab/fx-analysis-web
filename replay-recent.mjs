const base = 'https://raw.githubusercontent.com/timsam8888-lab/fx-analysis-web/strategy-data/replay-m5/';
const week = 7 * 86400;

export async function readRecentReplayIndex() {
  const response = await fetch(base + 'index.json', { cache: 'no-cache', signal: AbortSignal.timeout(9000) });
  if (!response.ok) return { weeks: [] };
  const payload = await response.json();
  return {
    weeks: Array.isArray(payload.weeks) ? payload.weeks.filter(key => /^\d{4}-\d{2}-\d{2}$/.test(key)) : [],
    latest: payload.latest,
    coverage: payload.coverage,
  };
}

async function loadWeek(key) {
  const response = await fetch(base + key + '.json.gz', { cache: 'no-cache', signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw new Error('無法讀取 ' + key + ' 的歷史資料');
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
}

export async function readRecentReplayRange(from, end, { strict = false } = {}) {
  const { weeks } = await readRecentReplayIndex();
  const overlapping = weeks.filter(key => {
    const start = Date.parse(key) / 1000;
    return start < end && start + week > from;
  });
  return Promise.all(overlapping.map(key => strict ? loadWeek(key) : loadWeek(key).catch(() => ({}))));
}
