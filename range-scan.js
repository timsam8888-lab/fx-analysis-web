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

function findPullbackBuyPivots(bars, endExclusive) {
  const list = [];
  for (let k = 5; k < endExclusive - 2; k++) {
    let maxH = -Infinity;
    let minL = Infinity;
    for (let j = k - 5; j <= k + 2; j++) {
      if (bars[j].high > maxH) maxH = bars[j].high;
      if (bars[j].low < minL) minL = bars[j].low;
    }
    const isHigh = bars[k].high === maxH;
    const isLow = bars[k].low === minL;
    if (isHigh === isLow) continue;
    const value = isHigh ? bars[k].high : bars[k].low;
    const last = list.at(-1);
    if (last?.high !== isHigh) {
      list.push({ high: isHigh, k, value });
    } else if (isHigh ? value >= last.value : value <= last.value) {
      list[list.length - 1] = { high: isHigh, k, value };
    }
  }
  return list;
}

function computeWilderAtr(bars) {
  const n = bars.length;
  const atr = new Float64Array(n).fill(NaN);
  let smoothTR = 0;
  for (let i = 1; i < n; i++) {
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
    if (i <= 14) {
      smoothTR += tr;
      if (i === 14) atr[i] = smoothTR / 14;
    } else {
      smoothTR = smoothTR - smoothTR / 14 + tr;
      atr[i] = smoothTR / 14;
    }
  }
  return atr;
}

function evaluatePullbackBuyAt(bars, index, atr, precomputedPivots) {
  if (index < 65 || index >= bars.length) return null;
  const curAtr = atr[index];
  if (!Number.isFinite(curAtr) || curAtr <= 0) return null;

  const bar = bars[index];
  const prev = bars[index - 1];
  const prev2 = bars[index - 2];
  const prevVol = Number(prev.volume);
  const curVol = Number(bar.volume);
  if (!Number.isFinite(prevVol) || prevVol <= 0 || !Number.isFinite(curVol) || curVol <= 0) return null;
  const volRatio = curVol / prevVol;
  if (volRatio < 1.3) return null;

  // Crosses previous bar's high, bullish candle with capped upper wick, meaningful upward thrust.
  if (bar.close <= prev.high) return null;
  const body = bar.close - bar.open;
  if (body <= 0 || bar.high - bar.close > 1.2 * body) return null;
  if (bar.close - prev.close < 0.5 * curAtr) return null;

  // Bullish moving average alignment: close > MA20 > MA60.
  let sum20 = 0;
  let sum60 = 0;
  for (let j = index - 59; j <= index; j++) {
    const c = bars[j].close;
    sum60 += c;
    if (j >= index - 19) sum20 += c;
  }
  const ma20 = sum20 / 20;
  const ma60 = sum60 / 60;
  if (!(bar.close > ma20 && ma20 > ma60)) return null;

  const ps = (precomputedPivots ?? findPullbackBuyPivots(bars, index)).slice(-4);
  if (ps.length < 4) return null;
  const [a, b, d, e] = ps;
  if (!e.high) return null;
  if (index - e.k > 30 || index - e.k < 2) return null;

  // Dow uptrend: Higher High (e > b) and Higher Low (d > a).
  const H = e.value;
  const L = d.value;
  if (H <= b.value || L <= a.value) return null;

  // Pullback holds above L, prior bar still in pullback below H, and meaningful pullback depth.
  if (prev.close >= H || prev.close > prev2.close || bar.close < L) return null;
  let swingLow = Infinity;
  for (let j = e.k + 1; j <= index; j++) {
    if (bars[j].close < L) return null;
    if (bars[j].low < swingLow) swingLow = bars[j].low;
  }
  const pullback = H - swingLow;
  const waveHeight = H - L;
  if (waveHeight <= 0 || pullback < 0.25 * waveHeight || pullback < 1.2 * curAtr) return null;

  return { H, L, swingLow, volRatio, pivotLowIndex: d.k, pivotHighIndex: e.k };
}

function scanFreshPullbackBuy(data, stepSeconds, nowSeconds, isClosedSlot) {
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-120);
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
  if (bars.length < 70) return { match: null, ready: false };

  const atr = computeWilderAtr(bars);
  const last = bars.length - 1;
  for (let i = last; i >= Math.max(65, last - 2); i--) {
    if (latest.time - bars[i].time > 3 * stepSeconds) break;
    const hit = evaluatePullbackBuyAt(bars, i, atr);
    if (!hit) continue;
    return {
      ready: true,
      match: {
        kind: 'pullback-buy',
        upper: hit.H,
        lower: hit.L,
        volRatio: hit.volRatio,
        formedAt: bars[i].time + stepSeconds,
        channel: {
          startTime: bars[hit.pivotLowIndex].time,
          endTime: latest.time,
          upper: hit.H,
          lower: hit.L,
        },
        guideLines: [
          { price: hit.H, title: '前高 H', color: '#0f766e' },
          { price: hit.L, title: '前低防守 L', color: '#b53247' },
        ],
      },
    };
  }
  return { match: null, ready: true };
}

function computeSmcEma(bars, period) {
  const n = bars.length;
  const ema = new Float64Array(n).fill(NaN);
  if (!n) return ema;
  const k = 2 / (period + 1);
  let val = bars[0].close;
  ema[0] = val;
  for (let i = 1; i < n; i++) {
    val = bars[i].close * k + val * (1 - k);
    ema[i] = val;
  }
  return ema;
}

function computeSmcAtrAndAdx(bars) {
  const n = bars.length;
  const atr = new Float64Array(n).fill(NaN);
  const adx = new Float64Array(n).fill(NaN);
  const tr = new Float64Array(n);
  const pdm = new Float64Array(n);
  const mdm = new Float64Array(n);
  const dx = new Float64Array(n).fill(NaN);

  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
    const up = bars[i].high - bars[i - 1].high;
    const dn = bars[i - 1].low - bars[i].low;
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }

  let smoothTR = 0;
  let smoothP = 0;
  let smoothM = 0;
  for (let i = 1; i < n; i++) {
    if (i <= 14) {
      smoothTR += tr[i];
      smoothP += pdm[i];
      smoothM += mdm[i];
      if (i === 14) {
        atr[i] = smoothTR / 14;
        const pdi = smoothTR ? (100 * smoothP) / smoothTR : 0;
        const mdi = smoothTR ? (100 * smoothM) / smoothTR : 0;
        dx[i] = pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
      }
    } else {
      smoothTR = smoothTR - smoothTR / 14 + tr[i];
      smoothP = smoothP - smoothP / 14 + pdm[i];
      smoothM = smoothM - smoothM / 14 + mdm[i];
      atr[i] = smoothTR / 14;
      const pdi = smoothTR ? (100 * smoothP) / smoothTR : 0;
      const mdi = smoothTR ? (100 * smoothM) / smoothTR : 0;
      dx[i] = pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
    }
  }

  let adxVal = 0;
  for (let i = 14; i < n; i++) {
    if (i < 28) {
      adxVal += dx[i];
      if (i === 27) {
        adxVal /= 14;
        adx[i] = adxVal;
      }
    } else {
      adxVal = (adxVal * 13 + dx[i]) / 14;
      adx[i] = adxVal;
    }
  }
  return { atr, adx };
}

function getSmcSessionInfo(time) {
  if (typeof time !== 'number' || !Number.isFinite(time)) {
    return { intraday: false, inKillzone: true, zone: '日線結構', shortZone: '日線' };
  }
  const utcHour = new Date(time * 1_000).getUTCHours();
  if (utcHour >= 6 && utcHour < 12) {
    return { intraday: true, inKillzone: true, zone: '倫敦 Killzone (14:00–20:00)', shortZone: '倫敦KZ' };
  }
  if (utcHour >= 12 && utcHour < 18) {
    return { intraday: true, inKillzone: true, zone: '紐約 Killzone (20:00–02:00)', shortZone: '紐約KZ' };
  }
  return { intraday: true, inKillzone: false, zone: '亞盤 / 非核心時段', shortZone: '非KZ' };
}

// Evaluates whether closed candle `index` completes a 3-candle institutional FVG
// preceded by a Liquidity Sweep + Reclaim + Micro CHoCH (zero lookahead).
function evaluateSmcSetupAt(bars, index, indicators, dir, { trendGuard = true } = {}) {
  if (index < 34 || index >= bars.length) return null;
  const curAtr = indicators.atr[index];
  if (!Number.isFinite(curAtr) || curAtr <= 0) return null;

  const c0 = bars[index - 2];
  const c1 = bars[index - 1];
  const c2 = bars[index];

  // 1. 3-Candle Fair Value Gap (FVG) + Displacement candle c1
  let fvgTop;
  let fvgBottom;
  if (dir === 1) {
    if (c2.low <= c0.high) return null;
    fvgBottom = c0.high;
    fvgTop = c2.low;
    const dispBody = c1.close - c1.open;
    const c1Range = c1.high - c1.low;
    if (dispBody < 0.5 * curAtr || (c1Range > 0 && dispBody / c1Range < 0.45)) return null;
    if (c2.close < c2.open || c2.close < fvgTop) return null;
  } else {
    if (c2.high >= c0.low) return null;
    fvgTop = c0.low;
    fvgBottom = c2.high;
    const dispBody = c1.open - c1.close;
    const c1Range = c1.high - c1.low;
    if (dispBody < 0.5 * curAtr || (c1Range > 0 && dispBody / c1Range < 0.45)) return null;
    if (c2.close > c2.open || c2.close > fvgBottom) return null;
  }

  const fvgSize = fvgTop - fvgBottom;
  if (fvgSize < 0.1 * curAtr || fvgSize > 2.6 * curAtr) return null;
  const fvgMid = (fvgTop + fvgBottom) / 2;

  // 2. HTF Trend / Runaway Regime Guard (EMA 200 + ADX 14)
  const ema200Val = indicators.ema200[index];
  const ema200Prev = indicators.ema200[Math.max(0, index - 12)];
  const adxVal = indicators.adx[index];
  const withHtfTrend = Number.isFinite(ema200Val)
    ? ((c2.close - ema200Val) * dir >= -0.8 * curAtr && (ema200Val - ema200Prev) * dir >= -0.5 * curAtr)
    : true;
  if (trendGuard && !withHtfTrend && Number.isFinite(adxVal) && adxVal >= 26) {
    return null;
  }

  // Dealing Range Discount / Premium check (48-bar structural range)
  const drStart = Math.max(0, index - 48);
  let drHigh = -Infinity;
  let drLow = Infinity;
  for (let j = drStart; j <= index; j++) {
    if (bars[j].high > drHigh) drHigh = bars[j].high;
    if (bars[j].low < drLow) drLow = bars[j].low;
  }
  const drSpan = drHigh - drLow;
  if (drSpan <= 0) return null;
  const drPos = (fvgMid - drLow) / drSpan;
  if (dir === 1 && drPos > (withHtfTrend ? 0.62 : 0.40)) return null;
  if (dir === -1 && drPos < (withHtfTrend ? 0.38 : 0.60)) return null;

  let matched = null;

  // Tier A: 24-bar Session / Pre-Killzone Range Liquidity Sweep (ICT Judas Swing)
  const sweepWin = 7;
  if (index >= sweepWin + 24) {
    let poolHigh = -Infinity;
    let poolLow = Infinity;
    let poolIdx = index - sweepWin - 1;
    for (let j = index - sweepWin - 24; j <= index - sweepWin - 1; j++) {
      if (dir === 1 && bars[j].low < poolLow) { poolLow = bars[j].low; poolIdx = j; }
      if (dir === -1 && bars[j].high > poolHigh) { poolHigh = bars[j].high; poolIdx = j; }
    }
    const poolPrice = dir === 1 ? poolLow : poolHigh;
    let sweepExtreme = dir === 1 ? Infinity : -Infinity;
    let sweepIdx = index - sweepWin;
    let closesBeyond = 0;
    for (let s = index - sweepWin; s < index; s++) {
      const ext = dir === 1 ? bars[s].low : bars[s].high;
      if ((ext - sweepExtreme) * dir < 0) { sweepExtreme = ext; sweepIdx = s; }
      if ((bars[s].close - poolPrice) * dir < 0) closesBeyond++;
    }
    const sweepDepth = (poolPrice - sweepExtreme) * dir;
    if (sweepDepth >= 0.05 * curAtr && sweepDepth <= 2.2 * curAtr && closesBeyond <= 2 && (c2.close - poolPrice) * dir >= 0.12 * curAtr) {
      let chochRef = dir === 1 ? -Infinity : Infinity;
      for (let s = sweepIdx; s < index - 1; s++) {
        const rv = dir === 1 ? bars[s].high : bars[s].low;
        if ((rv - chochRef) * dir > 0) chochRef = rv;
      }
      if (!Number.isFinite(chochRef) || (c2.close - chochRef) * dir > 0 || (c1.close - chochRef) * dir > 0) {
        matched = { model: '區間獵殺', poolIdx, poolPrice, sweepIdx, sweepExtreme, sweepDepth };
      }
    }
  }

  // Tier B: Confirmed Unmitigated Swing Pivot Liquidity Sweep (First-sweep matching)
  if (!matched) {
    const leftBars = withHtfTrend ? 4 : 6;
    const poolMin = Math.max(leftBars, index - 72);
    const poolMax = index - 5;
    const recentSweepWindow = Math.max(poolMin + 3, index - 10);
    for (let p = poolMax; p >= poolMin; p--) {
      if (p + 2 >= index - 1) continue;
      const pPrice = dir === 1 ? bars[p].low : bars[p].high;
      let isPivot = true;
      for (let k = p - leftBars; k <= p + 2; k++) {
        if (k === p) continue;
        const kPrice = dir === 1 ? bars[k].low : bars[k].high;
        if (dir === 1 ? kPrice < pPrice : kPrice > pPrice) { isPivot = false; break; }
      }
      if (!isPivot) continue;

      let firstSweepIdx = -1;
      for (let m = p + 3; m <= index - 1; m++) {
        const mExt = dir === 1 ? bars[m].low : bars[m].high;
        if ((pPrice - mExt) * dir > 0) { firstSweepIdx = m; break; }
      }
      if (firstSweepIdx < recentSweepWindow) continue;

      let sweepIdx = firstSweepIdx;
      let sweepExtreme = dir === 1 ? bars[firstSweepIdx].low : bars[firstSweepIdx].high;
      let closesBeyond = 0;
      for (let m = firstSweepIdx; m < index; m++) {
        const mExt = dir === 1 ? bars[m].low : bars[m].high;
        if ((mExt - sweepExtreme) * dir < 0) { sweepExtreme = mExt; sweepIdx = m; }
        if ((bars[m].close - pPrice) * dir < 0) closesBeyond++;
      }
      const sweepDepth = (pPrice - sweepExtreme) * dir;
      if (sweepDepth < 0.04 * curAtr || sweepDepth > 2.2 * curAtr || closesBeyond > 2) continue;
      if ((c2.close - pPrice) * dir < 0.1 * curAtr) continue;

      let chochRef = dir === 1 ? -Infinity : Infinity;
      for (let m = sweepIdx; m < index - 1; m++) {
        const rv = dir === 1 ? bars[m].high : bars[m].low;
        if ((rv - chochRef) * dir > 0) chochRef = rv;
      }
      if (Number.isFinite(chochRef) && (c2.close - chochRef) * dir <= 0 && (c1.close - chochRef) * dir <= 0) {
        continue;
      }
      matched = { model: '前低/前高獵殺', poolIdx: p, poolPrice: pPrice, sweepIdx, sweepExtreme, sweepDepth };
      break;
    }
  }

  if (!matched) return null;

  const fvgEdge = dir === 1 ? fvgTop : fvgBottom;
  const slAnchor = dir === 1 ? Math.min(matched.sweepExtreme, fvgBottom) : Math.max(matched.sweepExtreme, fvgTop);
  const buffer = Math.max(0.15 * fvgSize, 0.18 * curAtr);
  const rawSl = slAnchor - dir * buffer;

  return {
    dir,
    withHtfTrend,
    formedIdx: index,
    formedTime: c2.time,
    fvgStartTime: c0.time,
    fvgTop,
    fvgBottom,
    fvgMid,
    fvgEdge,
    fvgSize,
    ...matched,
    rawSl,
    atr: curAtr,
    session: getSmcSessionInfo(c2.time),
  };
}

function buildSmcPlanFromSetup(setup, { entryMode = 'mid', rr = 3.0, minSpread = 0 } = {}) {
  const entry = entryMode === 'edge' ? setup.fvgEdge : setup.fvgMid;
  const rawRisk = Math.abs(entry - setup.rawSl);
  const minRisk = Math.max(0.75 * setup.atr, minSpread * 5);
  const maxRisk = 3.2 * setup.atr;
  if (!Number.isFinite(rawRisk) || rawRisk > maxRisk) return null;
  const riskDist = Math.max(rawRisk, minRisk);
  const slPrice = entry - setup.dir * riskDist;
  const tp15R = entry + setup.dir * 1.5 * riskDist;
  const tpPrice = entry + setup.dir * rr * riskDist;
  const tp4R = entry + setup.dir * 4.0 * riskDist;
  return {
    ...setup,
    entry,
    riskDist,
    slPrice,
    tp15R,
    tpPrice,
    tp4R,
  };
}

function scanFreshSmcFvg(data, stepSeconds, nowSeconds, isClosedSlot, dir = 1) {
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-140);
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
  if (bars.length < 40) return { match: null, ready: false };

  const { atr, adx } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);
  const indicators = { atr, adx, ema200 };
  const last = bars.length - 1;
  const kind = dir === 1 ? 'smc-bull' : 'smc-bear';
  const sweepTitle = dir === 1 ? '獵殺低點' : '獵殺高點';

  // Priority 1: Stage S2 — A valid SMC FVG formed in [last - 20 .. last - 1] just got mitigated (pulled back to 50% FVG) in the last 3 closed bars!
  for (let i = last - 1; i >= Math.max(34, last - 20); i--) {
    const raw = evaluateSmcSetupAt(bars, i, indicators, dir, { trendGuard: true });
    if (!raw) continue;
    const plan = buildSmcPlanFromSetup(raw, { entryMode: 'mid', rr: 3.0 });
    if (!plan) continue;

    let firstFill = -1;
    let invalidated = false;
    for (let m = i + 1; m <= last; m++) {
      const b = bars[m];
      const ranAway = dir === 1
        ? b.high >= plan.entry + 2.2 * plan.riskDist && b.low > plan.entry
        : b.low <= plan.entry - 2.2 * plan.riskDist && b.high < plan.entry;
      if (firstFill === -1 && ranAway) { invalidated = true; break; }
      if (dir === 1 ? b.low <= plan.slPrice : b.high >= plan.slPrice) { invalidated = true; break; }
      if (firstFill === -1 && (dir === 1 ? b.low <= plan.entry : b.high >= plan.entry)) {
        firstFill = m;
      }
      if (firstFill !== -1 && (dir === 1 ? b.high >= plan.tpPrice : b.low <= plan.tpPrice)) {
        invalidated = true;
        break;
      }
    }
    if (invalidated || firstFill < last - 2 || latest.time - bars[firstFill].time > 3 * stepSeconds) continue;

    const kzSuffix = plan.session.inKillzone ? ` · ${plan.session.shortZone}` : '';
    return {
      ready: true,
      match: {
        kind,
        stage: 'S2',
        stageLabel: `S2 回踩進場${kzSuffix}`,
        upper: plan.fvgTop,
        lower: plan.fvgBottom,
        entry: plan.entry,
        sl: plan.slPrice,
        target: plan.tpPrice,
        extreme: plan.sweepExtreme,
        formedAt: bars[firstFill].time + stepSeconds,
        smcPlan: {
          dir: dir === 1 ? 'buy' : 'sell',
          entry: plan.entry,
          sl: plan.slPrice,
          tp: plan.tpPrice,
          riskDist: plan.riskDist,
        },
        channel: {
          startTime: plan.fvgStartTime,
          endTime: latest.time,
          upper: plan.fvgTop,
          lower: plan.fvgBottom,
        },
        guideLines: [
          { price: plan.entry, title: 'FVG 50% 進場', color: '#245bc0' },
          { price: plan.slPrice, title: `SMC 停損 (${sweepTitle})`, color: '#b53247' },
          { price: plan.tpPrice, title: '3R 停利目標', color: '#087a67' },
        ],
      },
    };
  }

  // Priority 2: Stage S1 — Fresh SMC FVG formed in the last 3 closed bars, waiting for limit pullback!
  for (let i = last; i >= Math.max(34, last - 2); i--) {
    if (latest.time - bars[i].time > 3 * stepSeconds) break;
    const raw = evaluateSmcSetupAt(bars, i, indicators, dir, { trendGuard: true });
    if (!raw) continue;
    const plan = buildSmcPlanFromSetup(raw, { entryMode: 'mid', rr: 3.0 });
    if (!plan) continue;

    let broken = false;
    for (let m = i + 1; m <= last; m++) {
      if (dir === 1 ? bars[m].low <= plan.slPrice : bars[m].high >= plan.slPrice) {
        broken = true;
        break;
      }
    }
    if (broken) continue;

    const kzSuffix = plan.session.inKillzone ? ` · ${plan.session.shortZone}` : '';
    return {
      ready: true,
      match: {
        kind,
        stage: 'S1',
        stageLabel: `S1 待回踩掛單${kzSuffix}`,
        upper: plan.fvgTop,
        lower: plan.fvgBottom,
        entry: plan.entry,
        sl: plan.slPrice,
        target: plan.tpPrice,
        extreme: plan.sweepExtreme,
        formedAt: bars[i].time + stepSeconds,
        smcPlan: {
          dir: dir === 1 ? 'buy' : 'sell',
          entry: plan.entry,
          sl: plan.slPrice,
          tp: plan.tpPrice,
          riskDist: plan.riskDist,
        },
        channel: {
          startTime: plan.fvgStartTime,
          endTime: latest.time,
          upper: plan.fvgTop,
          lower: plan.fvgBottom,
        },
        guideLines: [
          { price: plan.entry, title: 'FVG 50% 掛單', color: '#245bc0' },
          { price: plan.slPrice, title: `SMC 停損 (${sweepTitle})`, color: '#b53247' },
          { price: plan.tpPrice, title: '3R 停利目標', color: '#087a67' },
        ],
      },
    };
  }

  return { match: null, ready: true };
}

function scanFreshSmcBull(data, stepSeconds, nowSeconds, isClosedSlot) {
  return scanFreshSmcFvg(data, stepSeconds, nowSeconds, isClosedSlot, 1);
}

function scanFreshSmcBear(data, stepSeconds, nowSeconds, isClosedSlot) {
  return scanFreshSmcFvg(data, stepSeconds, nowSeconds, isClosedSlot, -1);
}

function backtestSmcStrategy(bars, {
  pipSize = 0.0001,
  spread = 0.0001,
  killzoneOnly = true,
  trendGuard = true,
  entryMode = 'mid',
  exitMode = 'fixed3r',
} = {}) {
  const n = bars.length;
  const latestSession = n ? getSmcSessionInfo(bars[n - 1].time) : { intraday: true, inKillzone: false, zone: '載入中…', shortZone: '—' };
  if (n < 40) {
    return {
      trades: [],
      markers: [],
      activePending: null,
      openPosition: null,
      ema200Points: [],
      sessionInfo: latestSession,
      stats: { count: 0, wins: 0, winRate: 0, pf: null, netR: 0, netPips: 0, maxDdR: 0, avgWinR: null, avgLossR: null, simEquity100u: 100 },
    };
  }

  const { atr, adx } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);
  const indicators = { atr, adx, ema200 };
  const ema200Points = bars.map((b, idx) => ({ time: b.time, value: ema200[idx] }));

  const trades = [];
  const markers = [];
  let pos = null;
  let pending = null;
  let cumR = 0;
  let cumPips = 0;
  let peakR = 0;
  let maxDdR = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let winCount = 0;
  let lossCount = 0;
  let simEquity100u = 100;

  function recordTrade(activePos, exitPrice, exitTime, totalR, reason) {
    const netPips = (totalR * activePos.riskDist) / pipSize;
    cumR += totalR;
    cumPips += netPips;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDdR) maxDdR = dd;
    if (totalR > 0) {
      winCount++;
      grossWinR += totalR;
    } else {
      lossCount++;
      grossLossR += Math.abs(totalR);
    }
    simEquity100u = Math.max(0, simEquity100u * (1 + 0.05 * totalR));

    trades.push({
      id: trades.length + 1,
      dir: activePos.dir,
      model: activePos.model,
      sessionZone: activePos.session.shortZone,
      formedTime: activePos.formedTime,
      fvgStartTime: activePos.fvgStartTime,
      fvgTop: activePos.fvgTop,
      fvgBottom: activePos.fvgBottom,
      sweepExtreme: activePos.sweepExtreme,
      entryTime: activePos.fillTime,
      entry: activePos.entry,
      slPrice: activePos.slPrice,
      tpPrice: activePos.tpPrice,
      riskDist: activePos.riskDist,
      exitTime,
      exit: exitPrice,
      reason,
      rMultiple: totalR,
      cumR,
      pips: netPips,
      cumPips,
      simEquity: simEquity100u,
    });

    markers.push({
      time: exitTime,
      position: activePos.dir === 1 ? 'aboveBar' : 'belowBar',
      color: totalR >= 0 ? '#087a67' : '#b53247',
      shape: 'square',
      text: `${totalR >= 0 ? '+' : ''}${totalR.toFixed(1)}R`,
    });
  }

  for (let t = 34; t < n; t++) {
    const bar = bars[t];

    // 1. Manage open trade (zero-lookahead, worst-case SL priority if same-bar conflict)
    if (pos) {
      if (exitMode === 'runner') {
        // Structural Swing Trail (left 5, right 3 confirmed at t; NO premature Break-Even at entry!)
        const pIdx = t - 3;
        if (pIdx > pos.fillIdx + 3 && pIdx >= 5) {
          let isSwing = true;
          const pVal = pos.dir === 1 ? bars[pIdx].low : bars[pIdx].high;
          for (let k = pIdx - 5; k <= pIdx + 3; k++) {
            if (k === pIdx) continue;
            const kVal = pos.dir === 1 ? bars[k].low : bars[k].high;
            if (pos.dir === 1 ? kVal < pVal : kVal > pVal) { isSwing = false; break; }
          }
          if (isSwing) {
            const candidate = pVal - pos.dir * (0.1 * pos.atr);
            if ((candidate - pos.trailSl) * pos.dir > 0) pos.trailSl = candidate;
          }
        }
        const hitSl = pos.dir === 1 ? bar.low <= pos.trailSl : bar.high >= pos.trailSl;
        if (hitSl) {
          const remWeight = pos.trimmed ? 0.5 : 1.0;
          const legMove = (pos.trailSl - pos.entry) * pos.dir - spread;
          const totalR = pos.realizedR + remWeight * (legMove / pos.riskDist);
          const reason = (pos.trailSl - pos.entry) * pos.dir > 0 ? '結構移動停利' : (pos.trimmed ? '減半後回撤出場' : '結構止損');
          recordTrade(pos, pos.trailSl, bar.time, totalR, reason);
          pos = null;
        } else {
          if (!pos.trimmed && (pos.dir === 1 ? bar.high >= pos.tp15R : bar.low <= pos.tp15R)) {
            pos.trimmed = true;
            pos.realizedR += 0.5 * ((1.5 * pos.riskDist - spread) / pos.riskDist);
          }
          if (pos.dir === 1 ? bar.high >= pos.tp4R : bar.low <= pos.tp4R) {
            const remWeight = pos.trimmed ? 0.5 : 1.0;
            const totalR = pos.realizedR + remWeight * ((4.0 * pos.riskDist - spread) / pos.riskDist);
            recordTrade(pos, pos.tp4R, bar.time, totalR, '波段止盈 4R');
            pos = null;
          }
        }
      } else {
        const hitSl = pos.dir === 1 ? bar.low <= pos.slPrice : bar.high >= pos.slPrice;
        const hitTp = pos.dir === 1 ? bar.high >= pos.tpPrice : bar.low <= pos.tpPrice;
        if (hitSl) {
          const rawMove = (pos.slPrice - pos.entry) * pos.dir - spread;
          recordTrade(pos, pos.slPrice, bar.time, rawMove / pos.riskDist, '結構止損 -1R');
          pos = null;
        } else if (hitTp) {
          const rawMove = (pos.tpPrice - pos.entry) * pos.dir - spread;
          recordTrade(pos, pos.tpPrice, bar.time, rawMove / pos.riskDist, '止盈 +3R');
          pos = null;
        }
      }
    }

    // 2. Manage pending FVG limit order
    if (!pos && pending) {
      const age = t - pending.formedIdx;
      const missedTarget = pending.entry + pending.dir * 2.2 * pending.riskDist;
      const ranAway = pending.dir === 1
        ? bar.high >= missedTarget && bar.low > pending.entry
        : bar.low <= missedTarget && bar.high < pending.entry;
      const closedInvalid = pending.dir === 1 ? bar.close <= pending.slPrice : bar.close >= pending.slPrice;

      if (age > 24 || ranAway) {
        pending = null;
      } else if (pending.dir === 1 ? bar.low <= pending.entry : bar.high >= pending.entry) {
        const filledPos = {
          ...pending,
          fillIdx: t,
          fillTime: bar.time,
          trailSl: pending.slPrice,
          trimmed: false,
          realizedR: 0,
        };
        markers.push({
          time: bar.time,
          position: pending.dir === 1 ? 'belowBar' : 'aboveBar',
          color: pending.dir === 1 ? '#0d9488' : '#d97706',
          shape: pending.dir === 1 ? 'arrowUp' : 'arrowDown',
          text: pending.dir === 1 ? 'SMC多' : 'SMC空',
        });
        pending = null;
        // Same-bar worst-case SL check
        const sameBarSl = filledPos.dir === 1 ? bar.low <= filledPos.slPrice : bar.high >= filledPos.slPrice;
        if (sameBarSl) {
          const rawMove = (filledPos.slPrice - filledPos.entry) * filledPos.dir - spread;
          recordTrade(filledPos, filledPos.slPrice, bar.time, rawMove / filledPos.riskDist, '當根穿透止損');
        } else {
          pos = filledPos;
        }
      } else if (closedInvalid) {
        pending = null;
      }
    }

    // 3. Scan for new SMC Sweep + FVG setup on closed bar `t`
    if (!pos) {
      const bull = evaluateSmcSetupAt(bars, t, indicators, 1, { trendGuard });
      const bear = evaluateSmcSetupAt(bars, t, indicators, -1, { trendGuard });
      const cand = bull || bear;
      if (cand && (!killzoneOnly || !cand.session.intraday || cand.session.inKillzone)) {
        const built = buildSmcPlanFromSetup(cand, { entryMode, rr: 3.0, minSpread: spread });
        if (built) pending = built;
      }
    }
  }

  const totalCount = trades.length;
  const pf = grossLossR > 0 ? grossWinR / grossLossR : (grossWinR > 0 ? Infinity : null);
  return {
    trades,
    markers,
    activePending: !pos ? pending : null,
    openPosition: pos,
    ema200Points,
    sessionInfo: latestSession,
    stats: {
      count: totalCount,
      wins: winCount,
      losses: lossCount,
      winRate: totalCount ? (winCount / totalCount) * 100 : 0,
      pf,
      netR: cumR,
      netPips: cumPips,
      maxDdR,
      avgWinR: winCount ? grossWinR / winCount : null,
      avgLossR: lossCount ? grossLossR / lossCount : null,
      simEquity100u,
    },
  };
}

function computeWilderAtrByPeriod(bars, period) {
  const n = bars.length;
  const atr = new Float64Array(n).fill(NaN);
  let smooth = 0;
  for (let i = 1; i < n; i++) {
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
    if (i <= period) {
      smooth += tr;
      if (i === period) atr[i] = smooth / period;
    } else {
      smooth = smooth - smooth / period + tr;
      atr[i] = smooth / period;
    }
  }
  return atr;
}

function computeSuperTrendBand(bars, period, multiplier) {
  const n = bars.length;
  const atr = computeWilderAtrByPeriod(bars, period);
  const upper = new Float64Array(n).fill(NaN);
  const lower = new Float64Array(n).fill(NaN);
  const line = new Float64Array(n).fill(NaN);
  const dir = new Int8Array(n);

  for (let i = period; i < n; i++) {
    if (!Number.isFinite(atr[i])) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const basicUpper = hl2 + multiplier * atr[i];
    const basicLower = hl2 - multiplier * atr[i];
    if (!Number.isFinite(upper[i - 1])) {
      upper[i] = basicUpper;
      lower[i] = basicLower;
      dir[i] = bars[i].close >= hl2 ? 1 : -1;
    } else {
      upper[i] = (basicUpper < upper[i - 1] || bars[i - 1].close > upper[i - 1]) ? basicUpper : upper[i - 1];
      lower[i] = (basicLower > lower[i - 1] || bars[i - 1].close < lower[i - 1]) ? basicLower : lower[i - 1];
      if (dir[i - 1] === -1 && bars[i].close > upper[i]) dir[i] = 1;
      else if (dir[i - 1] === 1 && bars[i].close < lower[i]) dir[i] = -1;
      else dir[i] = dir[i - 1];
    }
    line[i] = dir[i] === 1 ? lower[i] : upper[i];
  }
  return { dir, line, upper, lower };
}

function evaluateTripleStSetupAt(bars, index, ctx, dir, { pullbackOnly = true } = {}) {
  if (index < 34 || index >= bars.length) return null;
  const curAtr = ctx.atr[index];
  const curAdx = ctx.adx[index];
  const emaVal = ctx.ema200[index];
  const emaPrev = ctx.ema200[Math.max(0, index - 20)];
  if (!Number.isFinite(curAtr) || curAtr <= 0 || !Number.isFinite(curAdx) || !Number.isFinite(emaVal)) return null;

  // ADX >= 20 confirms genuine momentum (complements mean-reversion ADX < 25)
  if (curAdx < 20) return null;

  const bar = bars[index];
  // Price above/below EMA 200 and EMA 200 sloping in trade direction
  if ((bar.close - emaVal) * dir <= 0) return null;
  if ((emaVal - emaPrev) * dir < 0.12 * curAtr) return null;

  const { stFast, stMid, stSlow } = ctx;
  const alignedNow = stSlow.dir[index] === dir && stMid.dir[index] === dir && stFast.dir[index] === dir;
  if (!alignedNow) return null;

  const alignedPrev = stSlow.dir[index - 1] === dir && stMid.dir[index - 1] === dir && stFast.dir[index - 1] === dir;
  if (alignedPrev) return null;

  if (pullbackOnly) {
    // Slow(12,3) & Mid(11,2) held trend while Fast(10,1) dipped counter-trend during pullback and just flipped back!
    if (!(stSlow.dir[index - 1] === dir && stMid.dir[index - 1] === dir && stFast.dir[index - 1] === -dir)) {
      return null;
    }
  }

  // Filter extreme exhaustion spike (> 2.2x ATR single candle)
  if (Math.abs(bar.close - bar.open) > 2.2 * curAtr) return null;

  const fastRail = stFast.line[index];
  const midRail = stMid.line[index];
  const slowRail = stSlow.line[index];
  const retestEntry = (fastRail + bar.close) / 2;
  const marketEntry = bar.close;
  const slAnchor = midRail - dir * 0.15 * curAtr;

  return {
    dir,
    model: pullbackOnly ? '回檔再共振' : '三線同向共振',
    formedIdx: index,
    formedTime: bar.time,
    fvgStartTime: bars[Math.max(0, index - 3)].time,
    fastRail,
    midRail,
    slowRail,
    fvgTop: Math.max(fastRail, midRail),
    fvgBottom: Math.min(fastRail, midRail),
    retestEntry,
    marketEntry,
    rawSl: slAnchor,
    atr: curAtr,
    adx: curAdx,
    session: getSmcSessionInfo(bar.time),
  };
}

function buildTripleStPlan(setup, { entryMode = 'retest', rr = 3.0, minSpread = 0 } = {}) {
  const entry = entryMode === 'market' ? setup.marketEntry : setup.retestEntry;
  const rawRisk = Math.abs(entry - setup.rawSl);
  const minRisk = Math.max(0.8 * setup.atr, minSpread * 5);
  const maxRisk = 3.2 * setup.atr;
  if (!Number.isFinite(rawRisk) || rawRisk > maxRisk) return null;
  const riskDist = Math.max(rawRisk, minRisk);
  const slPrice = entry - setup.dir * riskDist;
  const tp2R = entry + setup.dir * 2.0 * riskDist;
  const tpPrice = entry + setup.dir * rr * riskDist;
  const tp5R = entry + setup.dir * 5.0 * riskDist;
  return {
    ...setup,
    entry,
    riskDist,
    slPrice,
    tp2R,
    tpPrice,
    tp5R,
  };
}

function scanFreshTripleSt(data, stepSeconds, nowSeconds, isClosedSlot, dir = 1) {
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-140);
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
  if (bars.length < 40) return { match: null, ready: false };

  const { atr, adx } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);
  const stFast = computeSuperTrendBand(bars, 10, 1.0);
  const stMid = computeSuperTrendBand(bars, 11, 2.0);
  const stSlow = computeSuperTrendBand(bars, 12, 3.0);
  const ctx = { atr, adx, ema200, stFast, stMid, stSlow };
  const last = bars.length - 1;
  const kind = dir === 1 ? 'st3-bull' : 'st3-bear';

  // Priority 1: T2 — Retest of `(ST_Fast + Close)/2` occurred in the last 3 closed candles and held above ST_Mid SL!
  for (let i = last - 1; i >= Math.max(34, last - 12); i--) {
    const raw = evaluateTripleStSetupAt(bars, i, ctx, dir, { pullbackOnly: true });
    if (!raw) continue;
    const plan = buildTripleStPlan(raw, { entryMode: 'retest', rr: 3.0 });
    if (!plan) continue;

    let firstFill = -1;
    let invalidated = false;
    for (let m = i + 1; m <= last; m++) {
      const b = bars[m];
      const ranAway = dir === 1
        ? b.high >= plan.entry + 2.0 * plan.riskDist && b.low > plan.entry
        : b.low <= plan.entry - 2.0 * plan.riskDist && b.high < plan.entry;
      if (firstFill === -1 && ranAway) { invalidated = true; break; }
      if (dir === 1 ? b.low <= plan.slPrice : b.high >= plan.slPrice) { invalidated = true; break; }
      if (firstFill === -1 && (dir === 1 ? b.low <= plan.entry : b.high >= plan.entry)) firstFill = m;
      if (firstFill !== -1 && (dir === 1 ? b.high >= plan.tpPrice : b.low <= plan.tpPrice)) { invalidated = true; break; }
    }
    if (invalidated || firstFill < last - 2 || latest.time - bars[firstFill].time > 3 * stepSeconds) continue;

    const kzSuffix = plan.session.inKillzone ? ` · ${plan.session.shortZone}` : '';
    return {
      ready: true,
      match: {
        kind,
        stage: 'T2',
        stageLabel: `T2 回踩快線進場${kzSuffix}`,
        upper: plan.fvgTop,
        lower: plan.fvgBottom,
        entry: plan.entry,
        sl: plan.slPrice,
        target: plan.tpPrice,
        adx: plan.adx,
        formedAt: bars[firstFill].time + stepSeconds,
        smcPlan: {
          dir: dir === 1 ? 'buy' : 'sell',
          entry: plan.entry,
          sl: plan.slPrice,
          tp: plan.tpPrice,
          riskDist: plan.riskDist,
        },
        channel: {
          startTime: plan.fvgStartTime,
          endTime: latest.time,
          upper: plan.fvgTop,
          lower: plan.fvgBottom,
        },
        guideLines: [
          { price: plan.entry, title: 'ST 回踩進場', color: '#245bc0' },
          { price: plan.slPrice, title: 'ST(11,2) 停損', color: '#b53247' },
          { price: plan.tpPrice, title: '3R 停利目標', color: '#087a67' },
        ],
      },
    };
  }

  // Priority 2: T1 — Fresh Triple SuperTrend Resonance in last 3 closed candles
  for (let i = last; i >= Math.max(34, last - 2); i--) {
    if (latest.time - bars[i].time > 3 * stepSeconds) break;
    const raw = evaluateTripleStSetupAt(bars, i, ctx, dir, { pullbackOnly: true });
    if (!raw) continue;
    const plan = buildTripleStPlan(raw, { entryMode: 'retest', rr: 3.0 });
    if (!plan) continue;

    let broken = false;
    for (let m = i + 1; m <= last; m++) {
      if (dir === 1 ? bars[m].low <= plan.slPrice : bars[m].high >= plan.slPrice) { broken = true; break; }
    }
    if (broken) continue;

    const kzSuffix = plan.session.inKillzone ? ` · ${plan.session.shortZone}` : '';
    return {
      ready: true,
      match: {
        kind,
        stage: 'T1',
        stageLabel: `T1 共振待回踩${kzSuffix}`,
        upper: plan.fvgTop,
        lower: plan.fvgBottom,
        entry: plan.entry,
        sl: plan.slPrice,
        target: plan.tpPrice,
        adx: plan.adx,
        formedAt: bars[i].time + stepSeconds,
        smcPlan: {
          dir: dir === 1 ? 'buy' : 'sell',
          entry: plan.entry,
          sl: plan.slPrice,
          tp: plan.tpPrice,
          riskDist: plan.riskDist,
        },
        channel: {
          startTime: plan.fvgStartTime,
          endTime: latest.time,
          upper: plan.fvgTop,
          lower: plan.fvgBottom,
        },
        guideLines: [
          { price: plan.entry, title: 'ST 快線中軸掛單', color: '#245bc0' },
          { price: plan.slPrice, title: 'ST(11,2) 停損', color: '#b53247' },
          { price: plan.tpPrice, title: '3R 停利目標', color: '#087a67' },
        ],
      },
    };
  }

  return { match: null, ready: true };
}

function scanFreshTripleStBull(data, stepSeconds, nowSeconds, isClosedSlot) {
  return scanFreshTripleSt(data, stepSeconds, nowSeconds, isClosedSlot, 1);
}

function scanFreshTripleStBear(data, stepSeconds, nowSeconds, isClosedSlot) {
  return scanFreshTripleSt(data, stepSeconds, nowSeconds, isClosedSlot, -1);
}

function backtestTripleStStrategy(bars, {
  pipSize = 0.0001,
  spread = 0.0001,
  killzoneOnly = true,
  pullbackOnly = true,
  entryMode = 'retest',
  exitMode = 'fixed3r',
} = {}) {
  const n = bars.length;
  const latestSession = n ? getSmcSessionInfo(bars[n - 1].time) : { intraday: true, inKillzone: false, zone: '載入中…', shortZone: '—' };
  if (n < 40) {
    return {
      trades: [],
      markers: [],
      activePending: null,
      openPosition: null,
      ema200Points: [],
      stSlowPoints: [],
      stMidPoints: [],
      sessionInfo: latestSession,
      stats: { count: 0, wins: 0, losses: 0, winRate: 0, pf: null, netR: 0, netPips: 0, maxDdR: 0, avgWinR: null, avgLossR: null, simEquity100u: 100 },
    };
  }

  const { atr, adx } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);
  const stFast = computeSuperTrendBand(bars, 10, 1.0);
  const stMid = computeSuperTrendBand(bars, 11, 2.0);
  const stSlow = computeSuperTrendBand(bars, 12, 3.0);
  const ctx = { atr, adx, ema200, stFast, stMid, stSlow };

  const ema200Points = bars.map((b, idx) => ({ time: b.time, value: ema200[idx] }));
  const stSlowPoints = [];
  const stMidPoints = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(stSlow.line[i])) {
      stSlowPoints.push({ time: bars[i].time, value: stSlow.line[i], color: stSlow.dir[i] === 1 ? '#0d9488' : '#c54759' });
    }
    if (Number.isFinite(stMid.line[i])) {
      stMidPoints.push({ time: bars[i].time, value: stMid.line[i], color: stMid.dir[i] === 1 ? '#0ea5e9aa' : '#e11d48aa' });
    }
  }

  const trades = [];
  const markers = [];
  let pos = null;
  let pending = null;
  let cumR = 0;
  let cumPips = 0;
  let peakR = 0;
  let maxDdR = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let winCount = 0;
  let lossCount = 0;
  let simEquity100u = 100;

  function recordTrade(activePos, exitPrice, exitTime, totalR, reason) {
    const netPips = (totalR * activePos.riskDist) / pipSize;
    cumR += totalR;
    cumPips += netPips;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDdR) maxDdR = dd;
    if (totalR > 0) {
      winCount++;
      grossWinR += totalR;
    } else {
      lossCount++;
      grossLossR += Math.abs(totalR);
    }
    simEquity100u = Math.max(0, simEquity100u * (1 + 0.05 * totalR));

    trades.push({
      id: trades.length + 1,
      dir: activePos.dir,
      model: activePos.model,
      sessionZone: activePos.session.shortZone,
      formedTime: activePos.formedTime,
      fvgStartTime: activePos.fvgStartTime,
      fvgTop: activePos.fvgTop,
      fvgBottom: activePos.fvgBottom,
      entryTime: activePos.fillTime,
      entry: activePos.entry,
      slPrice: activePos.slPrice,
      tpPrice: activePos.tpPrice,
      riskDist: activePos.riskDist,
      exitTime,
      exit: exitPrice,
      reason,
      rMultiple: totalR,
      cumR,
      pips: netPips,
      cumPips,
      simEquity: simEquity100u,
    });

    markers.push({
      time: exitTime,
      position: activePos.dir === 1 ? 'aboveBar' : 'belowBar',
      color: totalR >= 0 ? '#087a67' : '#b53247',
      shape: 'square',
      text: `${totalR >= 0 ? '+' : ''}${totalR.toFixed(1)}R`,
    });
  }

  for (let t = 34; t < n; t++) {
    const bar = bars[t];

    // 1. Manage open trade
    if (pos) {
      if (exitMode === 'st_trail') {
        if (stSlow.dir[t] === pos.dir && Number.isFinite(stSlow.line[t])) {
          if ((stSlow.line[t] - pos.trailSl) * pos.dir > 0) pos.trailSl = stSlow.line[t];
        }
        const hitSl = pos.dir === 1 ? bar.low <= pos.trailSl : bar.high >= pos.trailSl;
        if (hitSl) {
          const remWeight = pos.trimmed ? 0.5 : 1.0;
          const legMove = (pos.trailSl - pos.entry) * pos.dir - spread;
          const totalR = pos.realizedR + remWeight * (legMove / pos.riskDist);
          const reason = (pos.trailSl - pos.entry) * pos.dir > 0 ? 'ST(12,3)移動停利' : (pos.trimmed ? '減半後回撤出場' : 'ST結構止損');
          recordTrade(pos, pos.trailSl, bar.time, totalR, reason);
          pos = null;
        } else if (stSlow.dir[t] === -pos.dir) {
          const remWeight = pos.trimmed ? 0.5 : 1.0;
          const legMove = (bar.close - pos.entry) * pos.dir - spread;
          const totalR = pos.realizedR + remWeight * (legMove / pos.riskDist);
          recordTrade(pos, bar.close, bar.time, totalR, '慢線ST翻向出場');
          pos = null;
        } else {
          if (!pos.trimmed && (pos.dir === 1 ? bar.high >= pos.tp2R : bar.low <= pos.tp2R)) {
            pos.trimmed = true;
            pos.realizedR += 0.5 * ((2.0 * pos.riskDist - spread) / pos.riskDist);
          }
          if (pos.dir === 1 ? bar.high >= pos.tp5R : bar.low <= pos.tp5R) {
            const remWeight = pos.trimmed ? 0.5 : 1.0;
            const totalR = pos.realizedR + remWeight * ((5.0 * pos.riskDist - spread) / pos.riskDist);
            recordTrade(pos, pos.tp5R, bar.time, totalR, '波段止盈 +5R');
            pos = null;
          }
        }
      } else {
        const hitSl = pos.dir === 1 ? bar.low <= pos.slPrice : bar.high >= pos.slPrice;
        const hitTp = pos.dir === 1 ? bar.high >= pos.tpPrice : bar.low <= pos.tpPrice;
        if (hitSl) {
          const rawMove = (pos.slPrice - pos.entry) * pos.dir - spread;
          recordTrade(pos, pos.slPrice, bar.time, rawMove / pos.riskDist, 'ST停損 -1R');
          pos = null;
        } else if (hitTp) {
          const rawMove = (pos.tpPrice - pos.entry) * pos.dir - spread;
          recordTrade(pos, pos.tpPrice, bar.time, rawMove / pos.riskDist, '止盈 +3R');
          pos = null;
        }
      }
    }

    // 2. Manage pending retest limit order (when entryMode === 'retest')
    if (!pos && pending) {
      const age = t - pending.formedIdx;
      const missedTarget = pending.entry + pending.dir * 2.0 * pending.riskDist;
      const ranAway = pending.dir === 1
        ? bar.high >= missedTarget && bar.low > pending.entry
        : bar.low <= missedTarget && bar.high < pending.entry;
      const closedInvalid = (pending.dir === 1 ? bar.close <= pending.slPrice : bar.close >= pending.slPrice)
        || stSlow.dir[t] === -pending.dir;

      if (age > 12 || ranAway) {
        pending = null;
      } else if (pending.dir === 1 ? bar.low <= pending.entry : bar.high >= pending.entry) {
        const filledPos = {
          ...pending,
          fillIdx: t,
          fillTime: bar.time,
          trailSl: pending.slPrice,
          trimmed: false,
          realizedR: 0,
        };
        markers.push({
          time: bar.time,
          position: pending.dir === 1 ? 'belowBar' : 'aboveBar',
          color: pending.dir === 1 ? '#2563eb' : '#e11d48',
          shape: pending.dir === 1 ? 'arrowUp' : 'arrowDown',
          text: pending.dir === 1 ? 'ST多' : 'ST空',
        });
        pending = null;
        const sameBarSl = filledPos.dir === 1 ? bar.low <= filledPos.slPrice : bar.high >= filledPos.slPrice;
        if (sameBarSl) {
          const rawMove = (filledPos.slPrice - filledPos.entry) * filledPos.dir - spread;
          recordTrade(filledPos, filledPos.slPrice, bar.time, rawMove / filledPos.riskDist, '當根穿透止損');
        } else {
          pos = filledPos;
        }
      } else if (closedInvalid) {
        pending = null;
      }
    }

    // 3. Scan for fresh Triple SuperTrend resonance on closed bar `t`
    if (!pos) {
      const bull = evaluateTripleStSetupAt(bars, t, ctx, 1, { pullbackOnly });
      const bear = evaluateTripleStSetupAt(bars, t, ctx, -1, { pullbackOnly });
      const cand = bull || bear;
      if (cand && (!killzoneOnly || !cand.session.intraday || cand.session.inKillzone)) {
        const built = buildTripleStPlan(cand, { entryMode, rr: 3.0, minSpread: spread });
        if (built) {
          if (entryMode === 'market') {
            pending = null;
            pos = {
              ...built,
              fillIdx: t,
              fillTime: bar.time,
              trailSl: built.slPrice,
              trimmed: false,
              realizedR: 0,
            };
            markers.push({
              time: bar.time,
              position: built.dir === 1 ? 'belowBar' : 'aboveBar',
              color: built.dir === 1 ? '#2563eb' : '#e11d48',
              shape: built.dir === 1 ? 'arrowUp' : 'arrowDown',
              text: built.dir === 1 ? 'ST多' : 'ST空',
            });
          } else {
            pending = built;
          }
        }
      }
    }
  }

  const totalCount = trades.length;
  const pf = grossLossR > 0 ? grossWinR / grossLossR : (grossWinR > 0 ? Infinity : null);
  return {
    trades,
    markers,
    activePending: !pos ? pending : null,
    openPosition: pos,
    ema200Points,
    stSlowPoints,
    stMidPoints,
    sessionInfo: latestSession,
    stats: {
      count: totalCount,
      wins: winCount,
      losses: lossCount,
      winRate: totalCount ? (winCount / totalCount) * 100 : 0,
      pf,
      netR: cumR,
      netPips: cumPips,
      maxDdR,
      avgWinR: winCount ? grossWinR / winCount : null,
      avgLossR: lossCount ? grossLossR / lossCount : null,
      simEquity100u,
    },
  };
}


