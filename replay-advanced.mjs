const STEP = 300;
const DAY = 86400;
const clamp = n => Math.max(-4, Math.min(4, n));
const mean = a => a.reduce((sum, n) => sum + n, 0) / a.length;

export function parseBookCsv(text, start, end) {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (lines[0]?.toLowerCase().split(',').map(s => s.trim()).join(',') !== 'timestamp,bid,ask,bid_qty,ask_qty') {
    throw new Error('BTC 委託簿 CSV 欄位應為 timestamp,bid,ask,bid_qty,ask_qty');
  }
  const buckets = new Map();
  let previous = -Infinity;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const [stamp, bid, ask, bidQty, askQty] = lines[i].split(',').map(Number);
    const seconds = stamp > 1e12 ? stamp / 1000 : stamp;
    if (!(seconds > 1e9 && seconds >= previous && bid > 0 && ask > bid && bidQty > 0 && askQty > 0 &&
        [seconds, bid, ask, bidQty, askQty].every(Number.isFinite))) {
      throw new Error('委託簿第 ' + (i + 1) + ' 行有無效報價，或時間未由舊到新排列');
    }
    previous = seconds;
    if (seconds < start || seconds >= end) continue;
    const bucket = Math.floor(seconds / STEP) * STEP;
    const row = [seconds, bid, ask, bidQty, askQty];
    const current = buckets.get(bucket);
    if (current) current[1] = row;
    else buckets.set(bucket, [row, row]);
  }
  return Object.fromEntries(buckets);
}

export function bookTemplates(book, bars, bit) {
  const templates = [];
  for (let i = 1; i < bars.length - 1; i++) {
    const previous = book[bars[i - 1][0]]?.[1];
    const quote = book[bars[i][0]]?.[1];
    const t = bars[i][0];
    if (!quote || !previous || quote[0] < t + STEP - 30 || previous[0] < t - 30) continue;
    const imbalance = row => (row[3] - row[4]) / (row[3] + row[4]);
    const tilt = imbalance(quote);
    if (Math.abs(tilt) < 0.35 || Math.sign(tilt) !== Math.sign(imbalance(previous))) continue;
    const entry = book[t + STEP]?.[0];
    if (!entry || entry[0] > t + STEP + 30) continue;
    const side = Math.sign(tilt);
    if ((side > 0 ? entry[4] : entry[3]) < 0.01) continue;
    templates.push({ book, bit, time: t + STEP, side, entry });
  }
  return templates;
}

export function bookOutcome(template, rr, fee, slip) {
  const { book, entry, time, side } = template;
  const price = side > 0 ? entry[2] : entry[1];
  const risk = price * 0.002;
  for (let i = 0; i < 12; i++) {
    const t = time + i * STEP;
    const snapshot = book[t]?.[1];
    if (!snapshot || snapshot[0] < t + STEP - 30) return { until: Infinity, filled: true };
    if ((side > 0 ? snapshot[3] : snapshot[4]) < 0.01) continue;
    const exit = side > 0 ? snapshot[1] : snapshot[2];
    const gross = side * (exit - price);
    if (gross <= -risk || gross >= risk * rr || i === 11) {
      return { until: t + STEP, filled: true, r: (gross - fee - (price + exit) / 2 * slip) / risk };
    }
  }
  return { until: Infinity, filled: true };
}

export function alignLegs(a, b) {
  const byTime = new Map(b.map(row => [row[0], row]));
  return a.filter(row => byTime.has(row[0])).map(row => [row, byTime.get(row[0])]);
}

export function pairTemplates(joint, ids) {
  const templates = [];
  const logs = joint.map(([a, b]) => [Math.log(a[4]), Math.log(b[4])]);
  for (let i = 96; i < joint.length - 1; i++) {
    const t = joint[i][0][0];
    if (joint[i + 1][0][0] !== t + STEP) continue;
    const history = logs.slice(i - 96, i);
    const x = mean(history.map(row => row[0]));
    const y = mean(history.map(row => row[1]));
    const variance = mean(history.map(row => (row[1] - y) ** 2));
    const covariance = mean(history.map(row => (row[0] - x) * (row[1] - y)));
    for (const [index, id] of ids.entries()) {
      const beta = id === 'pairRatio' ? 1 : covariance / variance;
      if (!(beta >= 0.2 && beta <= 5)) continue;
      const deviation = row => row[0] - x - beta * (row[1] - y);
      const sigma = Math.sqrt(mean(history.map(row => deviation(row) ** 2)));
      if (!(sigma > 0.0001)) continue;
      const previous = deviation(logs[i - 1]) / sigma;
      const current = deviation(logs[i]) / sigma;
      const side = current < -2 && previous >= -2 ? 1 : current > 2 && previous <= 2 ? -1 : 0;
      if (side) templates.push({ joint, bit: 1 << index, time: t + STEP, i: i + 1, side, beta, risk: 1.25 * sigma });
    }
  }
  return templates;
}

export function pairOutcome(template, rr, commission, slip, units) {
  const { joint, i, side, beta, risk, time } = template;
  const [a, b] = joint[i];
  const left = a[1];
  const right = b[1];
  const fee = commission / (units[0] * left) + beta * commission / (units[1] * right);
  for (let j = i; j < joint.length; j++) {
    const [outA, outB] = joint[j];
    const timedOut = outA[0] >= time + 4 * 3600;
    const column = timedOut ? 1 : 4;
    const pnl = side * ((outA[column] / left - 1) - beta * (outB[column] / right - 1));
    if (timedOut || pnl <= -risk || pnl >= risk * rr) {
      return { until: outA[0] + STEP, filled: true, r: (pnl - fee - (1 + beta) * slip) / risk };
    }
  }
  return { until: Infinity, filled: true };
}

// Labels use a future close for training, so a sample is eligible only once that
// close is strictly inside the preceding training window.
export function walkForwardSignals(bars, feeRate) {
  const signals = [];
  const data = bars.map(row => row[4]);
  const points = [];
  const horizon = 12;
  const sigmoid = z => 1 / (1 + Math.exp(-z));
  let weights, lastFit = -1;
  for (let i = 30; i < bars.length; i++) {
    const t = bars[i][0];
    if (t - bars[i - 12][0] !== 12 * STEP) continue;
    const price = data[i];
    const delta = lag => Math.log(price / data[i - lag]);
    const vol = mean(data.slice(i - 11, i + 1).map((value, k) => Math.abs(Math.log(value / data[i - 12 + k]))));
    const strength = Math.max(vol, 0.0001);
    const x = [1, clamp(delta(1) / strength), clamp(delta(4) / (2 * strength)), clamp(delta(12) / (4 * strength))];
    const day = Math.floor(t / DAY);
    if (day !== lastFit) {
      lastFit = day;
      const eligible = points.filter(p => p.i + horizon < i && bars[p.i + horizon][0] < day * DAY &&
        bars[p.i + horizon][0] - bars[p.i][0] === horizon * STEP &&
        bars[p.i][0] >= t - 14 * DAY);
      weights = null;
      if (eligible.length >= 576) {
        weights = [0, 0, 0, 0];
        for (let pass = 0; pass < 7; pass++) {
          for (const sample of eligible) {
            const r = data[sample.i + horizon] / bars[sample.i + 1][1] - 1;
            const y = r > feeRate ? 1 : r < -feeRate ? 0 : 0.5;
            const p = sigmoid(weights.reduce((score, w, j) => score + w * sample.x[j], 0));
            for (let j = 0; j < weights.length; j++) weights[j] += 0.004 * ((y - p) * sample.x[j] - 0.02 * weights[j]);
          }
        }
      }
    }
    if (weights) {
      const probability = sigmoid(weights.reduce((score, w, j) => score + w * x[j], 0));
      const side = probability > 0.58 ? 1 : probability < 0.42 ? -1 : 0;
      const risk = price * Math.max(0.001, 6 * strength);
      if (side) signals.push({ id: 'walkMl', i, side, stop: price - side * risk });
    }
    points.push({ i, x });
  }
  return signals;
}
