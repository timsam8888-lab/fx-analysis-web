'use strict';

// Results describe the most recent structure visible on closed candles.
function scanFreshConsolidation(data, stepSeconds, nowSeconds, isClosedSlot) {
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-36);
  const latest = closed.at(-1);
  if (!latest || nowSeconds - latest.time > 4 * stepSeconds) return { match: null, ready: false };

  let first = closed.length - 1;
  while (first > 0) {
    const newer = closed[first].time;
    const older = closed[first - 1].time;
    let missing = 0;
    for (let slot = older + stepSeconds; slot < newer; slot += stepSeconds) {
      if (!isClosedSlot(slot) && ++missing > 2) break;
    }
    if (missing > 2) break;
    first--;
  }
  if (closed.length - first < 12) return { match: null, ready: false };

  // Prefer the longest valid box so sliding over an older box doesn't renew it.
  for (let start = first; start <= closed.length - 12; start++) {
    const windowBars = closed.slice(start);
    const high = Math.max(...windowBars.map((bar) => bar.high));
    const low = Math.min(...windowBars.map((bar) => bar.low));
    const width = high - low;
    const barRanges = windowBars.map((bar) => bar.high - bar.low).sort((a, b) => a - b);
    const typicalRange = barRanges[Math.floor(barRanges.length / 2)];
    if (typicalRange <= 0 || width < 2 * typicalRange || width > 8 * typicalRange) continue;

    const edgeTolerance = width * 0.15;
    const touches = [];
    for (const [index, bar] of windowBars.entries()) {
      const nearHigh = bar.high >= high - edgeTolerance;
      const nearLow = bar.low <= low + edgeTolerance;
      if (nearHigh === nearLow) continue;
      const side = nearHigh ? 'upper' : 'lower';
      const previous = touches.at(-1);
      if (!previous || (previous.side !== side && index - previous.index >= 2)) {
        touches.push({ side, index });
      }
      if (touches.length === 4) break;
    }
    if (touches.length !== 4) continue;

    const upper = windowBars[touches.find(({ side }) => side === 'upper').index].high;
    const lower = windowBars[touches.find(({ side }) => side === 'lower').index].low;
    // A wick may test the box edge, but a close outside the fixed bounds ends the setup.
    if (windowBars.slice(touches[1].index).some(({ close }) => close > upper || close < lower)) continue;

    const formation = touches[3].index;
    const formationBar = windowBars[formation];
    const match = formation >= windowBars.length - 3 && latest.time - formationBar.time <= 3 * stepSeconds
      ? { upper, lower, formedAt: formationBar.time + stepSeconds }
      : null;
    return { match, ready: true };
  }
  return { match: null, ready: true };
}

function fitFlagEdge(points) {
  const meanIndex = points.reduce((sum, point) => sum + point.index, 0) / points.length;
  const meanPrice = points.reduce((sum, point) => sum + point.price, 0) / points.length;
  let covariance = 0;
  let variance = 0;
  for (const { index, price } of points) {
    const offset = index - meanIndex;
    covariance += offset * (price - meanPrice);
    variance += offset * offset;
  }
  const slope = covariance / variance;
  return { slope, at: (index) => meanPrice + slope * (index - meanIndex) };
}

function findFlagChannel(bars, start) {
  const flag = bars.slice(start);
  const peaks = [];
  const troughs = [];
  for (let index = 0; index < flag.length - 1; index++) {
    const bar = flag[index];
    const previous = bars[start + index - 1];
    const next = flag[index + 1];
    const peak = bar.high >= previous.high && bar.high > next.high;
    const trough = bar.low <= previous.low && bar.low < next.low;
    if (peak === trough) continue;
    if (peak) peaks.push({ index, price: bar.high, side: 1 });
    else troughs.push({ index, price: bar.low, side: -1 });
  }
  if (peaks.length < 2 || troughs.length < 2) return null;

  const upper = fitFlagEdge(peaks);
  const lower = fitFlagEdge(troughs);
  const last = flag.length - 1;
  const startWidth = upper.at(0) - lower.at(0);
  const endWidth = upper.at(last) - lower.at(last);
  const width = (startWidth + endWidth) / 2;
  if (width <= 0 || Math.abs(startWidth - endWidth) > 0.35 * width) return null;
  if (upper.slope * lower.slope <= 0 || Math.min(Math.abs(upper.slope), Math.abs(lower.slope)) * last < 0.25 * width) return null;

  const tolerance = 0.2 * width;
  const epsilon = width * 1e-8;
  // Shadows can test the edges, but the entire flag must close inside the channel.
  if (flag.some((bar, index) => {
    const top = upper.at(index);
    const bottom = lower.at(index);
    return bar.close > top + epsilon || bar.close < bottom - epsilon
      || bar.high > top + tolerance || bar.low < bottom - tolerance;
  })) return null;

  const direction = upper.slope < 0 ? 1 : -1;
  const touches = [...peaks, ...troughs].sort((a, b) => a.index - b.index);
  let lastSide = -direction;
  let alternating = 0;
  for (const { index, price, side } of touches) {
    const edge = side === 1 ? upper : lower;
    if (lastSide === side || Math.abs(price - edge.at(index)) > tolerance) continue;
    lastSide = side;
    if (++alternating === 4) return { upper, lower, width, direction, formation: index };
  }
  return null;
}

function hasFlagpole(bars, start, channel) {
  const { direction, width, upper, lower } = channel;
  const first = bars[start];
  const end = direction === 1 ? first.high : first.low;
  const edgeAtStart = direction === 1 ? upper.at(0) : lower.at(0);
  if (Math.abs(end - edgeAtStart) > 0.2 * width) return false;

  const flag = bars.slice(start);
  const deepest = direction === 1 ? Math.min(...flag.map((bar) => bar.low)) : Math.max(...flag.map((bar) => bar.high));
  const drift = Math.abs((upper.slope + lower.slope) / 2);

  for (let length = 3; length <= Math.min(10, start); length++) {
    const pole = bars.slice(start - length, start);
    const origin = pole[0].open;
    const move = (first.close - origin) * direction;
    if (move < 2 * width || move / (length + 1) < 2 * drift) continue;
    if ((deepest - origin) * direction <= 0) continue;
    let previous = origin;
    let distance = 0;
    for (const { close } of [...pole, first]) {
      distance += Math.abs(close - previous);
      previous = close;
    }
    if (move >= 0.7 * distance) return true;
  }
  return false;
}

function scanFreshFlag(data, stepSeconds, nowSeconds, kind) {
  const recent = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-34);
  const latest = recent.at(-1);
  if (!latest || nowSeconds - latest.time > 4 * stepSeconds) return { match: null, ready: false };
  let first = recent.length - 1;
  while (first > 0 && recent[first].time - recent[first - 1].time === stepSeconds) first--;
  const bars = recent.slice(first);
  if (bars.length < 11) return { match: null, ready: false };

  // Starting with the longest candidate lets the original fourth touch retain its timestamp.
  for (let start = Math.max(3, bars.length - 24); start <= bars.length - 8; start++) {
    const channel = findFlagChannel(bars, start);
    if (!channel) continue;
    const type = channel.direction === 1 ? 'down-flag' : 'up-flag';
    if ((kind && type !== kind) || !hasFlagpole(bars, start, channel)) continue;
    const last = bars.length - 1 - start;
    if (last - channel.formation > 2) return { match: null, ready: true };
    return {
      ready: true,
      match: {
        kind: type,
        upper: channel.upper.at(last),
        lower: channel.lower.at(last),
        formedAt: bars[start + channel.formation].time + stepSeconds,
        channel: {
          startTime: bars[start].time,
          endTime: latest.time,
          upper: channel.upper.at(0),
          lower: channel.lower.at(0),
        },
      },
    };
  }
  return { match: null, ready: true };
}
