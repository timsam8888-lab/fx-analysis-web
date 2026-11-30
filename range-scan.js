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

function fitSlopedEdge(points) {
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

function recentSlopedBars(data, stepSeconds, nowSeconds) {
  const recent = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-34);
  const latest = recent.at(-1);
  if (!latest || nowSeconds - latest.time > 4 * stepSeconds) return [];
  let first = recent.length - 1;
  while (first > 0 && recent[first].time - recent[first - 1].time === stepSeconds) first--;
  return recent.slice(first);
}

function slopedFormation(bars, start, stepSeconds, kind, channel) {
  const last = bars.length - 1 - start;
  if (last - channel.formation > 2) return { match: null, ready: true };
  return {
    ready: true,
    match: {
      kind,
      upper: channel.upper.at(last),
      lower: channel.lower.at(last),
      formedAt: bars[start + channel.formation].time + stepSeconds,
      channel: {
        startTime: bars[start].time,
        endTime: bars.at(-1).time,
        upper: channel.upper.at(0),
        lower: channel.lower.at(0),
      },
    },
  };
}

function convexHull(points, direction) {
  const hull = [];
  for (const point of points) {
    while (hull.length >= 2) {
      const a = hull.at(-2);
      const b = hull.at(-1);
      const cross = (b.index - a.index) * (point.price - a.price) - (b.price - a.price) * (point.index - a.index);
      if (cross * direction <= 0) hull.pop();
      else break;
    }
    hull.push(point);
  }
  return hull;
}

function findRightTriangle(bars, start, direction) {
  const windowBars = bars.slice(start);
  const last = windowBars.length - 1;
  const peaks = [];
  const troughs = [];
  for (let index = 0; index < last; index++) {
    const bar = windowBars[index];
    const previous = bars[start + index - 1];
    const next = windowBars[index + 1];
    const peak = bar.high >= previous.high && bar.high > next.high;
    const trough = bar.low <= previous.low && bar.low < next.low;
    if (peak === trough) continue;
    if (peak) peaks.push({ index, price: bar.high, side: 1 });
    else troughs.push({ index, price: bar.low, side: -1 });
  }
  if (peaks.length < 2 || troughs.length < 2) return null;

  const windowHigh = Math.max(...windowBars.map((bar) => bar.high));
  const windowLow = Math.min(...windowBars.map((bar) => bar.low));
  const height = windowHigh - windowLow;
  const barRanges = windowBars.map((bar) => bar.high - bar.low).sort((a, b) => a - b);
  const typicalRange = barRanges[Math.floor(barRanges.length / 2)];
  if (typicalRange <= 0 || height < 2 * typicalRange) return null;

  const flatSide = direction;
  const slopedSide = -direction;
  const flatSource = direction === 1 ? peaks : troughs;
  const slopedSource = direction === 1 ? troughs : peaks;
  const flatPivots = direction === 1
    ? flatSource.filter(({ price }) => price >= windowHigh - 0.15 * height)
    : flatSource.filter(({ price }) => price <= windowLow + 0.15 * height);
  if (flatPivots.length < 2) return null;

  const flatPrices = flatPivots.map(({ price }) => price);
  const flatSpread = Math.max(...flatPrices) - Math.min(...flatPrices);
  const fittedFlat = fitSlopedEdge(flatPivots);
  if (flatSpread > 0.12 * height || Math.abs(fittedFlat.slope) * last > 0.08 * height) return null;

  const flatLevel = direction === 1 ? Math.max(...flatPrices) : Math.min(...flatPrices);
  const flatEdge = { slope: 0, at: () => flatLevel };
  const touches = [...peaks, ...troughs].sort((a, b) => a.index - b.index);
  const hull = convexHull(slopedSource, direction);
  const slopedCandidates = hull.length >= 2 && hull.length < slopedSource.length
    ? [slopedSource, hull]
    : [slopedSource];

  for (const slopedPoints of slopedCandidates) {
    const slopedEdge = fitSlopedEdge(slopedPoints);
    if (slopedEdge.slope * direction <= 0) continue;
    const upper = direction === 1 ? flatEdge : slopedEdge;
    const lower = direction === 1 ? slopedEdge : flatEdge;
    const startWidth = upper.at(0) - lower.at(0);
    const endWidth = upper.at(last) - lower.at(last);
    if (startWidth < 2 * typicalRange || endWidth <= 0.08 * startWidth || endWidth > 0.65 * startWidth) continue;

    const epsilon = startWidth * 1e-8;
    const outside = windowBars.some((bar, index) => {
      const top = upper.at(index);
      const bottom = lower.at(index);
      const tolerance = Math.max(0.2 * (top - bottom), 0.05 * startWidth);
      return bar.close > top + epsilon || bar.close < bottom - epsilon
        || bar.high > top + tolerance || bar.low < bottom - tolerance;
    });
    if (outside) continue;

    let previousSloped;
    let lastSide;
    let alternating = 0;
    let formation;
    let invalid = false;
    for (const { index, price, side } of touches) {
      const top = upper.at(index);
      const bottom = lower.at(index);
      const edge = side === 1 ? top : bottom;
      const touchTolerance = side === flatSide
        ? 0.15 * startWidth
        : Math.max(0.2 * (top - bottom), 0.05 * startWidth);
      if (Math.abs(price - edge) > touchTolerance) continue;
      if (!alternating && index > 2) {
        invalid = true;
        break;
      }
      if (side === slopedSide) {
        if (previousSloped !== undefined && (price - previousSloped) * direction <= 0) {
          invalid = true;
          break;
        }
        previousSloped = price;
      }
      if (side === lastSide) continue;
      lastSide = side;
      if (++alternating === 4) formation = index;
    }
    if (!invalid && formation !== undefined) {
      return { upper, lower, formation, target: flatLevel + direction * startWidth };
    }
  }
  return null;
}

function scanFreshTriangle(data, stepSeconds, nowSeconds, kind = 'ascending-triangle') {
  const bars = recentSlopedBars(data, stepSeconds, nowSeconds);
  if (bars.length < 9) return { match: null, ready: false };
  const direction = kind === 'descending-triangle' ? -1 : 1;

  for (let start = Math.max(1, bars.length - 32); start <= bars.length - 8; start++) {
    const channel = findRightTriangle(bars, start, direction);
    if (!channel) continue;
    const result = slopedFormation(bars, start, stepSeconds, kind, channel);
    if (result.match) {
      result.match.target = channel.target;
      result.match.guideLines = [{ price: channel.target, title: '滿足點', color: '#2665d5' }];
    }
    return result;
  }
  return { match: null, ready: true };
}

function scanFreshAscendingTriangle(data, stepSeconds, nowSeconds) {
  return scanFreshTriangle(data, stepSeconds, nowSeconds, 'ascending-triangle');
}

function scanFreshDescendingTriangle(data, stepSeconds, nowSeconds) {
  return scanFreshTriangle(data, stepSeconds, nowSeconds, 'descending-triangle');
}

function findConsolidationBox(windowBars) {
  const high = Math.max(...windowBars.map((bar) => bar.high));
  const low = Math.min(...windowBars.map((bar) => bar.low));
  const width = high - low;
  const barRanges = windowBars.map((bar) => bar.high - bar.low).sort((a, b) => a - b);
  const typicalRange = barRanges[Math.floor(barRanges.length / 2)];
  if (typicalRange <= 0 || width < 2 * typicalRange || width > 8 * typicalRange) return null;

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
  if (touches.length !== 4) return null;

  const upper = windowBars[touches.find(({ side }) => side === 'upper').index].high;
  const lower = windowBars[touches.find(({ side }) => side === 'lower').index].low;
  if (upper <= lower) return null;
  if (windowBars.slice(touches[1].index).some(({ close }) => close > upper || close < lower)) return null;
  return { upper, lower, width: upper - lower };
}

function scanFreshFalseBreak(data, stepSeconds, nowSeconds, isClosedSlot, kind = 'false-breakdown') {
  const direction = kind === 'false-breakout' ? -1 : 1;
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-48);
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
  const bars = closed.slice(first);
  if (bars.length < 10) return { match: null, ready: false };

  const last = bars.length - 1;
  const extremeLabel = direction === 1 ? '破底低點' : '破頂高點';
  // Prefer the longest valid prior box before the false break and sharp V-reversal.
  for (let boxStart = 0; boxStart <= bars.length - 10; boxStart++) {
    const maxBreak = Math.min(bars.length - 2, boxStart + 32);
    for (let breakIndex = maxBreak; breakIndex >= boxStart + 8; breakIndex--) {
      const box = findConsolidationBox(bars.slice(boxStart, breakIndex));
      if (!box) continue;
      const { upper, lower, width } = box;
      const breakEdge = direction === 1 ? lower : upper;
      const oppositeEdge = direction === 1 ? upper : lower;
      if ((bars[breakIndex].close - breakEdge) * direction >= 0) continue;

      let reclaimIndex = -1;
      for (let i = breakIndex + 1; i <= last; i++) {
        if ((bars[i].close - breakEdge) * direction >= 0) {
          reclaimIndex = i;
          break;
        }
      }
      if (reclaimIndex === -1) continue;

      const outsideCount = reclaimIndex - breakIndex;
      if (outsideCount < 1 || outsideCount > 10) continue;

      let vIndex = breakIndex;
      let vPrice = direction === 1 ? bars[breakIndex].low : bars[breakIndex].high;
      for (let i = breakIndex + 1; i <= reclaimIndex; i++) {
        const candidate = direction === 1 ? bars[i].low : bars[i].high;
        if ((candidate - vPrice) * direction < 0) {
          vPrice = candidate;
          vIndex = i;
        }
      }
      const depth = (breakEdge - vPrice) * direction;
      if (depth < 0.25 * width || depth > 2.5 * width) continue;
      if (vIndex - breakIndex + 1 > 6 || reclaimIndex - vIndex > 6) continue;

      let extremeCloses = 0;
      for (let i = breakIndex; i < reclaimIndex; i++) {
        if ((bars[i].close - vPrice) * direction <= 0.25 * depth) extremeCloses++;
      }
      if (extremeCloses > 2) continue;

      if (bars.slice(reclaimIndex).some(({ close }) => (close - breakEdge) * direction < 0)) continue;

      let breakoutIndex = -1;
      for (let i = reclaimIndex; i <= last; i++) {
        if ((bars[i].close - oppositeEdge) * direction > 0) {
          breakoutIndex = i;
          break;
        }
      }

      if (breakoutIndex === -1) {
        if (last - reclaimIndex > 2 || latest.time - bars[reclaimIndex].time > 3 * stepSeconds) continue;
        return {
          ready: true,
          match: {
            kind,
            stage: 'A1',
            stageLabel: direction === 1 ? 'A1 站回箱底' : 'A1 跌回箱頂',
            upper,
            lower,
            extreme: vPrice,
            target: oppositeEdge,
            formedAt: bars[reclaimIndex].time + stepSeconds,
            channel: {
              startTime: bars[boxStart].time,
              endTime: latest.time,
              upper,
              lower,
            },
            guideLines: [
              { price: vPrice, title: extremeLabel, color: '#b53247' },
              { price: oppositeEdge, title: 'A1 滿足點', color: '#2665d5' },
            ],
          },
        };
      }

      if (breakoutIndex - reclaimIndex > 12) continue;
      if (last - breakoutIndex > 2 || latest.time - bars[breakoutIndex].time > 3 * stepSeconds) continue;
      if (bars.slice(breakoutIndex).some(({ close }) => (close - oppositeEdge) * direction <= 0)) continue;
      const a2Target = oppositeEdge + direction * width;
      if ((latest.close - a2Target) * direction >= 0) continue;

      return {
        ready: true,
        match: {
          kind,
          stage: 'A2',
          stageLabel: direction === 1 ? 'A2 突破箱頂' : 'A2 跌破箱底',
          upper,
          lower,
          extreme: vPrice,
          target: a2Target,
          formedAt: bars[breakoutIndex].time + stepSeconds,
          channel: {
            startTime: bars[boxStart].time,
            endTime: latest.time,
            upper,
            lower,
          },
          guideLines: [
            { price: vPrice, title: extremeLabel, color: '#b53247' },
            { price: a2Target, title: 'A2 滿足點', color: '#2665d5' },
          ],
        },
      };
    }
  }
  return { match: null, ready: true };
}

function scanFreshFalseBreakdown(data, stepSeconds, nowSeconds, isClosedSlot) {
  return scanFreshFalseBreak(data, stepSeconds, nowSeconds, isClosedSlot, 'false-breakdown');
}

function scanFreshFalseBreakout(data, stepSeconds, nowSeconds, isClosedSlot) {
  return scanFreshFalseBreak(data, stepSeconds, nowSeconds, isClosedSlot, 'false-breakout');
}
