// Pro account cost model: zero spread + fixed 0.60 pip round-trip commission for FX, metals and energy.
const PRO_COMMISSION_PIPS = 0.6;
function proTradeCost(pipSize, pair) {
  // BTC/USD: the modeled lot contains 1 BTC, and commission is 0.60 USD per 0.1 lot.
  if (pair === 'BTC/USD') return 6;
  return Number((PRO_COMMISSION_PIPS * pipSize).toPrecision(6));
}
const backtestSpreads = Object.freeze({
  'USD/JPY': 0.006, 'GBP/USD': 0.00006, 'USD/CAD': 0.00006, 'AUD/USD': 0.00006,
  'USD/CHF': 0.00006, 'USD/HKD': 0.00006, 'USD/SGD': 0.00006, 'AUD/JPY': 0.006,
  'GBP/AUD': 0.00006, 'EUR/GBP': 0.00006, 'USD/MXN': 0.00006, 'NZD/USD': 0.00006,
  'USD/SEK': 0.00006, 'XAU/USD': 0.006, 'XAG/USD': 0.0006,
});

// Chart and replay order previews use indicative FX conversion for these crosses.
const indicativeCrossBaseUsd = Object.freeze({
  'AUD/CAD': 0.66,
  'AUD/CHF': 0.66,
  'AUD/JPY': 0.66,
  'AUD/NZD': 0.66,
  'CAD/CHF': 0.73,
  'CAD/JPY': 0.73,
  'CHF/JPY': 1.17,
  'EUR/CAD': 1.08,
  'EUR/GBP': 1.08,
  'EUR/JPY': 1.08,
  'EUR/NZD': 1.08,
  'GBP/AUD': 1.3,
  'GBP/CAD': 1.3,
  'GBP/CHF': 1.3,
  'GBP/JPY': 1.3,
  'GBP/NZD': 1.3,
  'NZD/CAD': 0.59,
  'NZD/CHF': 0.59,
  'NZD/JPY': 0.59,
});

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

function computePendingExpiresAt(setupBarTime, expireBars, stepSeconds, isClosedSlot) {
  if (!Number.isFinite(setupBarTime) || !Number.isFinite(stepSeconds) || stepSeconds <= 0) return null;
  if (typeof isClosedSlot !== 'function') {
    return setupBarTime + (expireBars + 1) * stepSeconds;
  }
  let cursor = setupBarTime;
  let counted = 0;
  let guard = 0;
  while (counted < expireBars && guard < 2_500) {
    cursor += stepSeconds;
    guard++;
    if (!isClosedSlot(cursor)) counted++;
  }
  return cursor + stepSeconds;
}

function extractOpenBarsAfter(data, lastClosedTime) {
  if (!Array.isArray(data) || !Number.isFinite(lastClosedTime)) return [];
  return data.filter((b) => b && Number.isFinite(b.time) && b.time > lastClosedTime
    && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close));
}

function evaluateStrategySignalLifecycle(bars, openBars, setupIdx, {
  dir,
  entry,
  slPrice,
  tpPrice,
  riskDist,
  expireBars = 12,
  ranAwayMult = 2.2,
  stepSeconds,
  nowSeconds,
  isClosedSlot,
  extraInvalidBeforeFill = null,
}) {
  const setupBar = bars[setupIdx];
  const setupFormedAt = setupBar.time + stepSeconds;
  const expiresAt = computePendingExpiresAt(setupBar.time, expireBars, stepSeconds, isClosedSlot);

  let fillTime = null;
  let maxFavorableR = 0;
  let maxAdverseR = 0;
  let invalidReason = '';
  let shortReason = '';
  let invalidAt = null;

  const trackExcursion = (bar) => {
    if (!(riskDist > 0) || !bar) return;
    const fav = dir === 1 ? (bar.high - entry) / riskDist : (entry - bar.low) / riskDist;
    const adv = dir === 1 ? (entry - bar.low) / riskDist : (bar.high - entry) / riskDist;
    if (fav > maxFavorableR) maxFavorableR = fav;
    if (adv > maxAdverseR) maxAdverseR = adv;
  };

  for (let m = setupIdx + 1; m < bars.length; m++) {
    const b = bars[m];
    const barEnd = b.time + stepSeconds;
    const hitSl = dir === 1 ? b.low <= slPrice : b.high >= slPrice;
    const hitTp = dir === 1 ? b.high >= tpPrice : b.low <= tpPrice;
    const touched = dir === 1 ? b.low <= entry : b.high >= entry;

    if (fillTime === null) {
      if (m - setupIdx > expireBars) {
        invalidReason = `逾時未回踩（超過 ${expireBars} 根 K 到期失效）`;
        shortReason = '逾時未觸價';
        invalidAt = expiresAt ?? barEnd;
        break;
      }
      if (extraInvalidBeforeFill && extraInvalidBeforeFill(m, b)) {
        invalidReason = '未觸價前趨勢結構翻轉失效';
        shortReason = '結構翻轉失效';
        invalidAt = barEnd;
        break;
      }
      const ranAway = !touched && (dir === 1
        ? b.high >= entry + ranAwayMult * riskDist
        : b.low <= entry - ranAwayMult * riskDist);
      if (ranAway) {
        invalidReason = `未回踩先衝出 ${ranAwayMult}R（行情已走開，勿追掛）`;
        shortReason = `先衝出${ranAwayMult}R失效`;
        invalidAt = barEnd;
        break;
      }
      if (hitSl && !touched) {
        invalidReason = '未觸價已掃破停損位（結構失效）';
        shortReason = '破停損失效';
        invalidAt = barEnd;
        break;
      }
      if (touched) {
        fillTime = barEnd;
        trackExcursion(b);
        if (hitSl) {
          invalidReason = '回踩觸價當根即掃破停損（已結案）';
          shortReason = '觸價已停損';
          invalidAt = barEnd;
          break;
        }
      }
    } else if (hitSl) {
      invalidReason = '觸價後已觸及停損結案（勿重掛）';
      shortReason = '觸價已停損';
      invalidAt = barEnd;
      break;
    } else if (hitTp) {
      invalidReason = '觸價後已達標停利結案（勿重掛）';
      shortReason = '已達標停利';
      invalidAt = barEnd;
      break;
    } else {
      trackExcursion(b);
    }
  }

  if (!invalidReason) {
    if (fillTime === null && expiresAt != null && nowSeconds >= expiresAt) {
      invalidReason = `逾時未回踩（已過到期時間）`;
      shortReason = '逾時已過期';
      invalidAt = expiresAt;
    } else if (Array.isArray(openBars) && openBars.length) {
      for (const ob of openBars) {
        const hitSl = dir === 1 ? ob.low <= slPrice : ob.high >= slPrice;
        const hitTp = dir === 1 ? ob.high >= tpPrice : ob.low <= tpPrice;
        const touched = dir === 1 ? ob.low <= entry : ob.high >= entry;
        if (fillTime === null) {
          const ranAway = !touched && (dir === 1
            ? ob.high >= entry + ranAwayMult * riskDist
            : ob.low <= entry - ranAwayMult * riskDist);
          if (ranAway) {
            invalidReason = `即時 K 未回踩已衝出 ${ranAwayMult}R（勿追掛）`;
            shortReason = `先衝出${ranAwayMult}R失效`;
            invalidAt = nowSeconds;
            break;
          }
          if (hitSl && !touched) {
            invalidReason = '即時 K 已掃破停損位（結構失效）';
            shortReason = '破停損失效';
            invalidAt = nowSeconds;
            break;
          }
          if (touched) {
            fillTime = nowSeconds;
            trackExcursion(ob);
            if (hitSl) {
              invalidReason = '即時 K 觸價後已掃破停損（已結案）';
              shortReason = '觸價已停損';
              invalidAt = nowSeconds;
              break;
            }
          }
        } else if (hitSl) {
          invalidReason = '即時 K 已觸及停損結案（勿重掛）';
          shortReason = '觸價已停損';
          invalidAt = nowSeconds;
          break;
        } else if (hitTp) {
          invalidReason = '即時 K 已達標停利結案（勿重掛）';
          shortReason = '已達標停利';
          invalidAt = nowSeconds;
          break;
        } else {
          trackExcursion(ob);
        }
      }
    }
  }

  const lastPrice = (Array.isArray(openBars) && openBars.length ? openBars.at(-1).close : null)
    ?? bars.at(-1)?.close
    ?? entry;

  if (invalidReason) {
    return {
      status: 'expired',
      setupFormedAt,
      expiresAt,
      expireBars,
      touchedAt: fillTime,
      invalidAt: invalidAt ?? nowSeconds,
      invalidReason,
      shortReason: shortReason || '已失效',
      lastPrice,
    };
  }

  if (fillTime !== null) {
    const currentR = riskDist > 0 ? ((lastPrice - entry) * dir) / riskDist : 0;
    const barsSinceTouch = stepSeconds > 0 ? Math.max(0, (nowSeconds - fillTime) / stepSeconds) : 0;
    const notExpired = expiresAt == null || nowSeconds < expiresAt;
    // Recently touched & still right inside entry zone (not bounced out and fallen back)
    const isFreshEntry = notExpired
      && barsSinceTouch <= 3
      && maxFavorableR < 0.45
      && maxAdverseR < 0.55
      && currentR >= -0.35
      && currentR <= 0.35;
    return {
      status: isFreshEntry ? 'fresh-entry' : 'tracking',
      setupFormedAt,
      expiresAt,
      expireBars,
      touchedAt: fillTime,
      invalidAt: null,
      invalidReason: '',
      shortReason: '',
      lastPrice,
      currentR,
      maxFavorableR,
    };
  }

  return {
    status: 'pending',
    setupFormedAt,
    expiresAt,
    expireBars,
    touchedAt: null,
    invalidAt: null,
    invalidReason: '',
    shortReason: '',
    lastPrice,
  };
}

function scanFreshSmcFvg(data, stepSeconds, nowSeconds, isClosedSlot, dir = 1, { includeArchive = false, rr = 1.5 } = {}) {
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

  const openBars = extractOpenBarsAfter(data, latest.time);
  const { atr, adx } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);
  const indicators = { atr, adx, ema200 };
  const last = bars.length - 1;
  const kind = dir === 1 ? 'smc-bull' : 'smc-bear';
  const sweepTitle = dir === 1 ? '獵殺低點' : '獵殺高點';
  const expireBars = 24;
  const ranAwayMult = Math.min(2.2, Math.max(0.95, Number((rr * 0.85).toFixed(2))));

  let bestTracking = null;
  let bestExpired = null;

  for (let i = last; i >= Math.max(34, last - (expireBars + 6)); i--) {
    const raw = evaluateSmcSetupAt(bars, i, indicators, dir, { trendGuard: true });
    if (!raw) continue;
    const plan = buildSmcPlanFromSetup(raw, { entryMode: 'mid', rr });
    if (!plan) continue;
    if ((bars[i].close - plan.entry) * dir <= 0) continue;

    const life = evaluateStrategySignalLifecycle(bars, openBars, i, {
      dir,
      entry: plan.entry,
      slPrice: plan.slPrice,
      tpPrice: plan.tpPrice,
      riskDist: plan.riskDist,
      expireBars,
      ranAwayMult,
      stepSeconds,
      nowSeconds,
      isClosedSlot,
    });

    const kzSuffix = plan.session.inKillzone ? ` · ${plan.session.shortZone}` : '';
    const isPending = life.status === 'pending';
    const isFreshEntry = life.status === 'fresh-entry';
    const isActionable = isPending || isFreshEntry;
    const isTracking = life.status === 'tracking';
    const stage = isPending ? 'S1' : (isFreshEntry ? 'S1+' : (isTracking ? 'S2' : 'S1X'));
    const stageLabel = isPending
      ? `S1 待回踩掛單${kzSuffix}`
      : (isFreshEntry ? `S1+ 剛觸價·仍在進場區${kzSuffix}` : (isTracking ? `S2 已觸價追蹤${kzSuffix}` : `已失效 · ${life.shortReason}`));
    const candidate = {
      kind,
      stage,
      stageLabel,
      signalStatus: life.status,
      setupFormedAt: life.setupFormedAt,
      expiresAt: life.expiresAt,
      expireBars: life.expireBars,
      touchedAt: life.touchedAt,
      invalidAt: life.invalidAt,
      invalidReason: life.invalidReason,
      lastPrice: life.lastPrice,
      upper: plan.fvgTop,
      lower: plan.fvgBottom,
      entry: plan.entry,
      sl: plan.slPrice,
      target: plan.tpPrice,
      rr,
      extreme: plan.sweepExtreme,
      formedAt: isActionable ? life.setupFormedAt : (life.touchedAt ?? life.invalidAt ?? life.setupFormedAt),
      smcPlan: {
        dir: dir === 1 ? 'buy' : 'sell',
        entry: plan.entry,
        sl: plan.slPrice,
        tp: plan.tpPrice,
        riskDist: plan.riskDist,
        rr,
      },
      channel: {
        startTime: plan.fvgStartTime,
        endTime: openBars.at(-1)?.time ?? latest.time,
        upper: plan.fvgTop,
        lower: plan.fvgBottom,
      },
      guideLines: [
        { price: plan.entry, title: isPending ? 'FVG 50% 掛單' : (isFreshEntry ? 'FVG 剛觸價·仍在進場區' : 'FVG 原進場位（勿重掛）'), color: '#245bc0' },
        { price: plan.slPrice, title: `SMC 停損 (${sweepTitle})`, color: '#b53247' },
        { price: plan.tpPrice, title: `${rr}R 停利目標`, color: '#087a67' },
      ],
    };

    if (isActionable) {
      return { ready: true, match: candidate };
    }
    if (includeArchive) {
      if (isTracking && !bestTracking && nowSeconds - life.touchedAt <= 18 * stepSeconds) {
        bestTracking = candidate;
      } else if (life.status === 'expired' && !bestExpired && nowSeconds - life.invalidAt <= 6 * stepSeconds) {
        bestExpired = candidate;
      }
    }
  }

  return { match: bestTracking ?? bestExpired ?? null, ready: true };
}

function scanFreshSmcBull(data, stepSeconds, nowSeconds, isClosedSlot, opts) {
  return scanFreshSmcFvg(data, stepSeconds, nowSeconds, isClosedSlot, 1, opts);
}

function scanFreshSmcBear(data, stepSeconds, nowSeconds, isClosedSlot, opts) {
  return scanFreshSmcFvg(data, stepSeconds, nowSeconds, isClosedSlot, -1, opts);
}

function backtestSmcStrategy(bars, {
  pipSize = 0.0001,
  spread = 0.0001,
  killzoneOnly = true,
  trendGuard = true,
  entryMode = 'mid',
  exitMode = 'fixed3r',
  rr = 1.5,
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
          recordTrade(pos, pos.tpPrice, bar.time, rawMove / pos.riskDist, `止盈 +${rr}R`);
          pos = null;
        }
      }
    }

    // 2. Manage pending FVG limit order
    if (!pos && pending) {
      const age = t - pending.formedIdx;
      const ranAwayMult = Math.min(2.2, Math.max(0.95, rr * 0.85));
      const missedTarget = pending.entry + pending.dir * ranAwayMult * pending.riskDist;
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
          entryTime: bar.time,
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
        const built = buildSmcPlanFromSetup(cand, { entryMode, rr, minSpread: spread });
        if (built) pending = { ...built, rr };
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

function scanFreshTripleSt(data, stepSeconds, nowSeconds, isClosedSlot, dir = 1, { includeArchive = false, rr = 1.5 } = {}) {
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

  const openBars = extractOpenBarsAfter(data, latest.time);
  const { atr, adx } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);
  const stFast = computeSuperTrendBand(bars, 10, 1.0);
  const stMid = computeSuperTrendBand(bars, 11, 2.0);
  const stSlow = computeSuperTrendBand(bars, 12, 3.0);
  const ctx = { atr, adx, ema200, stFast, stMid, stSlow };
  const last = bars.length - 1;
  const kind = dir === 1 ? 'st3-bull' : 'st3-bear';
  const expireBars = 12;
  const ranAwayMult = Math.min(2.0, Math.max(0.95, Number((rr * 0.85).toFixed(2))));

  let bestTracking = null;
  let bestExpired = null;

  for (let i = last; i >= Math.max(34, last - (expireBars + 6)); i--) {
    const raw = evaluateTripleStSetupAt(bars, i, ctx, dir, { pullbackOnly: true });
    if (!raw) continue;
    const plan = buildTripleStPlan(raw, { entryMode: 'retest', rr });
    if (!plan) continue;
    if ((bars[i].close - plan.entry) * dir <= 0) continue;

    const life = evaluateStrategySignalLifecycle(bars, openBars, i, {
      dir,
      entry: plan.entry,
      slPrice: plan.slPrice,
      tpPrice: plan.tpPrice,
      riskDist: plan.riskDist,
      expireBars,
      ranAwayMult,
      stepSeconds,
      nowSeconds,
      isClosedSlot,
      extraInvalidBeforeFill: (m) => stSlow.dir[m] === -dir,
    });

    const kzSuffix = plan.session.inKillzone ? ` · ${plan.session.shortZone}` : '';
    const isPending = life.status === 'pending';
    const isFreshEntry = life.status === 'fresh-entry';
    const isActionable = isPending || isFreshEntry;
    const isTracking = life.status === 'tracking';
    const stage = isPending ? 'T1' : (isFreshEntry ? 'T1+' : (isTracking ? 'T2' : 'T1X'));
    const stageLabel = isPending
      ? `T1 共振待回踩${kzSuffix}`
      : (isFreshEntry ? `T1+ 剛觸價·仍在進場區${kzSuffix}` : (isTracking ? `T2 已觸價追蹤${kzSuffix}` : `已失效 · ${life.shortReason}`));
    const candidate = {
      kind,
      stage,
      stageLabel,
      signalStatus: life.status,
      setupFormedAt: life.setupFormedAt,
      expiresAt: life.expiresAt,
      expireBars: life.expireBars,
      touchedAt: life.touchedAt,
      invalidAt: life.invalidAt,
      invalidReason: life.invalidReason,
      lastPrice: life.lastPrice,
      upper: plan.fvgTop,
      lower: plan.fvgBottom,
      entry: plan.entry,
      sl: plan.slPrice,
      target: plan.tpPrice,
      rr,
      adx: plan.adx,
      formedAt: isActionable ? life.setupFormedAt : (life.touchedAt ?? life.invalidAt ?? life.setupFormedAt),
      smcPlan: {
        dir: dir === 1 ? 'buy' : 'sell',
        entry: plan.entry,
        sl: plan.slPrice,
        tp: plan.tpPrice,
        riskDist: plan.riskDist,
        rr,
      },
      channel: {
        startTime: plan.fvgStartTime,
        endTime: openBars.at(-1)?.time ?? latest.time,
        upper: plan.fvgTop,
        lower: plan.fvgBottom,
      },
      guideLines: [
        { price: plan.entry, title: isPending ? 'ST 快線中軸掛單' : (isFreshEntry ? 'ST 剛觸價·仍在進場區' : 'ST 原進場位（勿重掛）'), color: '#245bc0' },
        { price: plan.slPrice, title: 'ST(11,2) 停損', color: '#b53247' },
        { price: plan.tpPrice, title: `${rr}R 停利目標`, color: '#087a67' },
      ],
    };

    if (isActionable) {
      return { ready: true, match: candidate };
    }
    if (includeArchive) {
      if (isTracking && !bestTracking && nowSeconds - life.touchedAt <= 16 * stepSeconds) {
        bestTracking = candidate;
      } else if (life.status === 'expired' && !bestExpired && nowSeconds - life.invalidAt <= 6 * stepSeconds) {
        bestExpired = candidate;
      }
    }
  }

  return { match: bestTracking ?? bestExpired ?? null, ready: true };
}

function scanFreshTripleStBull(data, stepSeconds, nowSeconds, isClosedSlot, opts) {
  return scanFreshTripleSt(data, stepSeconds, nowSeconds, isClosedSlot, 1, opts);
}

function scanFreshTripleStBear(data, stepSeconds, nowSeconds, isClosedSlot, opts) {
  return scanFreshTripleSt(data, stepSeconds, nowSeconds, isClosedSlot, -1, opts);
}

function backtestTripleStStrategy(bars, {
  pipSize = 0.0001,
  spread = 0.0001,
  killzoneOnly = true,
  pullbackOnly = true,
  entryMode = 'retest',
  exitMode = 'fixed3r',
  rr = 1.5,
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
          recordTrade(pos, pos.tpPrice, bar.time, rawMove / pos.riskDist, `止盈 +${rr}R`);
          pos = null;
        }
      }
    }

    // 2. Manage pending retest limit order (when entryMode === 'retest')
    if (!pos && pending) {
      const age = t - pending.formedIdx;
      const ranAwayMult = Math.min(2.0, Math.max(0.95, rr * 0.85));
      const missedTarget = pending.entry + pending.dir * ranAwayMult * pending.riskDist;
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
          entryTime: bar.time,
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
        const built = buildTripleStPlan(cand, { entryMode, rr, minSpread: spread });
        if (built) {
          const builtWithRr = { ...built, rr };
          if (entryMode === 'market') {
            pending = null;
            pos = {
              ...builtWithRr,
              fillIdx: t,
              fillTime: bar.time,
              entryTime: bar.time,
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
            pending = builtWithRr;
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

// ============================================================================
// Option 2: Asian Session Box (00:00–06:00 UTC) ORB Breakout & Judas Retest
// Dedicated Precious Metals (XAU/USD, XAG/USD) & London/NY Momentum Engine
// ============================================================================

function cmpStrategyTime(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

function detectMedianStepSec(bars) {
  if (!bars.length || typeof bars[0].time !== 'number') return 86_400;
  const diffs = [];
  for (let i = 1; i < Math.min(bars.length, 35); i++) {
    const d = bars[i].time - bars[i - 1].time;
    if (d > 0 && d <= 14_400) diffs.push(d);
  }
  if (!diffs.length) return 300;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

function buildAsianSessionBoxMap(bars, stepSec) {
  const intraday = bars.length > 0 && typeof bars[0].time === 'number' && stepSec <= 3_600;
  const minAsianBars = stepSec <= 300 ? 12 : (stepSec <= 900 ? 6 : (stepSec <= 1_800 ? 4 : 2));
  const map = new Map();
  if (!intraday) return { intraday: false, minAsianBars: 0, map };

  for (const b of bars) {
    const dt = new Date(b.time * 1_000);
    const hr = dt.getUTCHours();
    if (hr >= 0 && hr < 6) {
      const key = dt.toISOString().slice(0, 10);
      const cur = map.get(key);
      if (cur) {
        if (b.high > cur.high) cur.high = b.high;
        if (b.low < cur.low) cur.low = b.low;
        cur.endTime = b.time;
        cur.count++;
      } else {
        map.set(key, { high: b.high, low: b.low, startTime: b.time, endTime: b.time, count: 1 });
      }
    }
  }
  return { intraday: true, minAsianBars, map };
}

function evaluateAsianOrbSetupAt(bars, index, ctx, dir, {
  isMetal = false,
  modelMode = 'breakout',
  killzoneOnly = true,
  usedKeys = null,
} = {}) {
  if (index < 24 || index >= bars.length) return null;
  const curAtr = ctx.atr[index];
  const curAdx = ctx.adx[index];
  const curEma = ctx.ema200[index];
  if (!Number.isFinite(curAtr) || curAtr <= 0 || !Number.isFinite(curEma)) return null;

  const bar = bars[index];
  const prev = bars[index - 1];
  let boxHigh = -Infinity;
  let boxLow = Infinity;
  let boxStartTime = bars[Math.max(0, index - 18)].time;
  let dayKey = '';

  if (ctx.asianMeta.intraday) {
    const dt = new Date(bar.time * 1_000);
    const hr = dt.getUTCHours();
    if (killzoneOnly ? (hr < 6 || hr >= 17) : (hr < 6 || hr >= 21)) return null;
    dayKey = dt.toISOString().slice(0, 10);
    const ar = ctx.asianMeta.map.get(dayKey);
    if (!ar || ar.count < ctx.asianMeta.minAsianBars) return null;
    boxHigh = ar.high;
    boxLow = ar.low;
    boxStartTime = ar.startTime;
  } else {
    for (let k = index - 17; k <= index - 2; k++) {
      if (bars[k].high > boxHigh) boxHigh = bars[k].high;
      if (bars[k].low < boxLow) boxLow = bars[k].low;
    }
    dayKey = `sq:${Math.floor(index / 10)}`;
  }

  const boxWidth = boxHigh - boxLow;
  const maxBoxAtr = isMetal ? 12.0 : 8.5;
  if (boxWidth < 1.0 * curAtr || boxWidth > maxBoxAtr * curAtr) return null;

  // Priority 1: Momentum Breakout + Box Edge Retest
  if (modelMode !== 'judas') {
    const bKey = `${dayKey}:B:${dir}`;
    const stAligned = ctx.stMid.dir[index] === dir;
    const emaAligned = dir === 1
      ? bar.close > curEma - 0.35 * curAtr
      : bar.close < curEma + 0.35 * curAtr;
    if ((!usedKeys || !usedKeys.has(bKey)) && stAligned && emaAligned) {
      const broke = dir === 1
        ? (prev.close <= boxHigh + 0.08 * curAtr && bar.close > boxHigh + 0.10 * curAtr && (bar.close - bar.open) > 0.35 * curAtr)
        : (prev.close >= boxLow - 0.08 * curAtr && bar.close < boxLow - 0.10 * curAtr && (bar.open - bar.close) > 0.35 * curAtr);
      if (broke) {
        const edge = dir === 1 ? boxHigh : boxLow;
        const structDist = Math.min(boxWidth * 0.55, (isMetal ? 2.6 : 2.2) * curAtr);
        return {
          dir,
          setupKey: bKey,
          model: isMetal ? '金銀亞盤突破' : '亞盤箱型突破',
          formedIdx: index,
          formedTime: bar.time,
          fvgStartTime: boxStartTime,
          fvgTop: boxHigh,
          fvgBottom: boxLow,
          retestEntry: edge,
          marketEntry: bar.close,
          rawSl: edge - dir * structDist,
          atr: curAtr,
          adx: curAdx,
          session: getSmcSessionInfo(bar.time),
        };
      }
    }
  }

  // Priority 2: Asian High/Low Judas Sweep + Reclaim
  if (modelMode !== 'breakout') {
    const jKey = `${dayKey}:J:${dir}`;
    const emaAligned = dir === 1
      ? bar.close > curEma - 0.25 * curAtr
      : bar.close < curEma + 0.25 * curAtr;
    if ((!usedKeys || !usedKeys.has(jKey)) && emaAligned) {
      const swept = dir === 1
        ? (Math.min(prev.low, bar.low) < boxLow - 0.12 * curAtr && prev.close >= boxLow - 0.35 * curAtr && bar.close > boxLow + 0.12 * curAtr && (bar.close - bar.open) > 0.40 * curAtr)
        : (Math.max(prev.high, bar.high) > boxHigh + 0.12 * curAtr && prev.close <= boxHigh + 0.35 * curAtr && bar.close < boxHigh - 0.12 * curAtr && (bar.open - bar.close) > 0.40 * curAtr);
      if (swept) {
        const extreme = dir === 1 ? Math.min(prev.low, bar.low) : Math.max(prev.high, bar.high);
        const retestEntry = dir === 1 ? boxLow + 0.08 * boxWidth : boxHigh - 0.08 * boxWidth;
        const slBuf = (isMetal ? 0.25 : 0.15) * curAtr;
        return {
          dir,
          setupKey: jKey,
          model: isMetal ? '金銀亞盤獵殺' : '亞盤假突破反手',
          formedIdx: index,
          formedTime: bar.time,
          fvgStartTime: boxStartTime,
          fvgTop: boxHigh,
          fvgBottom: boxLow,
          retestEntry,
          marketEntry: bar.close,
          rawSl: extreme - dir * slBuf,
          atr: curAtr,
          adx: curAdx,
          session: getSmcSessionInfo(bar.time),
        };
      }
    }
  }

  return null;
}

function buildAsianOrbPlan(setup, { isMetal = false, entryMode = 'retest', rr = 3.0, minSpread = 0 } = {}) {
  const entry = entryMode === 'market' ? setup.marketEntry : setup.retestEntry;
  const rawRisk = Math.abs(entry - setup.rawSl);
  const minAtrMult = isMetal ? 1.0 : 0.85;
  const minRisk = Math.max(minAtrMult * setup.atr, minSpread * 5);
  const maxRisk = (isMetal ? 3.6 : 3.2) * setup.atr;
  if (!Number.isFinite(rawRisk) || rawRisk > maxRisk) return null;
  const riskDist = Math.max(rawRisk, minRisk);
  const slPrice = entry - setup.dir * riskDist;
  const tp2R = entry + setup.dir * 2.0 * riskDist;
  const tpPrice = entry + setup.dir * rr * riskDist;
  const tp45R = entry + setup.dir * 4.5 * riskDist;
  return {
    ...setup,
    entry,
    riskDist,
    slPrice,
    tp2R,
    tpPrice,
    tp45R,
  };
}

function scanFreshAsianOrb(data, stepSeconds, nowSeconds, isClosedSlot, dir = 1, { isMetal = false, includeArchive = false, rr = 1.5 } = {}) {
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-220);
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

  const openBars = extractOpenBarsAfter(data, latest.time);
  const { atr, adx } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);
  const stMid = computeSuperTrendBand(bars, 11, 2.0);
  const asianMeta = buildAsianSessionBoxMap(bars, stepSeconds);
  const ctx = { atr, adx, ema200, stMid, asianMeta };
  const last = bars.length - 1;
  const kind = dir === 1 ? 'orb-bull' : 'orb-bear';
  const expireBars = 16;
  const ranAwayMult = Math.min(2.2, Math.max(0.95, Number((rr * 0.85).toFixed(2))));

  let bestTracking = null;
  let bestExpired = null;

  for (let i = last; i >= Math.max(26, last - (expireBars + 6)); i--) {
    const raw = evaluateAsianOrbSetupAt(bars, i, ctx, dir, { isMetal, modelMode: 'both', killzoneOnly: true });
    if (!raw) continue;
    const plan = buildAsianOrbPlan(raw, { isMetal, entryMode: 'retest', rr });
    if (!plan) continue;
    if ((bars[i].close - plan.entry) * dir <= 0) continue;

    const life = evaluateStrategySignalLifecycle(bars, openBars, i, {
      dir,
      entry: plan.entry,
      slPrice: plan.slPrice,
      tpPrice: plan.tpPrice,
      riskDist: plan.riskDist,
      expireBars,
      ranAwayMult,
      stepSeconds,
      nowSeconds,
      isClosedSlot,
    });

    const kzSuffix = plan.session.inKillzone ? ` · ${plan.session.shortZone}` : '';
    const isPending = life.status === 'pending';
    const isFreshEntry = life.status === 'fresh-entry';
    const isActionable = isPending || isFreshEntry;
    const isTracking = life.status === 'tracking';
    const stage = isPending ? 'O1' : (isFreshEntry ? 'O1+' : (isTracking ? 'O2' : 'O1X'));
    const stageLabel = isPending
      ? `O1 突破亞盤待回踩${kzSuffix}`
      : (isFreshEntry ? `O1+ 剛觸價·仍在進場區${kzSuffix}` : (isTracking ? `O2 已觸價追蹤${kzSuffix}` : `已失效 · ${life.shortReason}`));
    const candidate = {
      kind,
      stage,
      stageLabel,
      signalStatus: life.status,
      setupFormedAt: life.setupFormedAt,
      expiresAt: life.expiresAt,
      expireBars: life.expireBars,
      touchedAt: life.touchedAt,
      invalidAt: life.invalidAt,
      invalidReason: life.invalidReason,
      lastPrice: life.lastPrice,
      upper: plan.fvgTop,
      lower: plan.fvgBottom,
      entry: plan.entry,
      sl: plan.slPrice,
      target: plan.tpPrice,
      rr,
      formedAt: isActionable ? life.setupFormedAt : (life.touchedAt ?? life.invalidAt ?? life.setupFormedAt),
      smcPlan: {
        dir: dir === 1 ? 'buy' : 'sell',
        entry: plan.entry,
        sl: plan.slPrice,
        tp: plan.tpPrice,
        riskDist: plan.riskDist,
        rr,
      },
      channel: {
        startTime: plan.fvgStartTime,
        endTime: openBars.at(-1)?.time ?? latest.time,
        upper: plan.fvgTop,
        lower: plan.fvgBottom,
      },
      guideLines: [
        { price: plan.entry, title: isPending ? '亞盤箱緣掛單' : (isFreshEntry ? '亞盤箱緣剛觸價·仍在進場區' : '亞盤原進場位（勿重掛）'), color: '#245bc0' },
        { price: plan.slPrice, title: 'ORB 結構停損', color: '#b53247' },
        { price: plan.tpPrice, title: `${rr}R 停利目標`, color: '#087a67' },
      ],
    };

    if (isActionable) {
      return { ready: true, match: candidate };
    }
    if (includeArchive) {
      if (isTracking && !bestTracking && nowSeconds - life.touchedAt <= 18 * stepSeconds) {
        bestTracking = candidate;
      } else if (life.status === 'expired' && !bestExpired && nowSeconds - life.invalidAt <= 6 * stepSeconds) {
        bestExpired = candidate;
      }
    }
  }

  return { match: bestTracking ?? bestExpired ?? null, ready: true };
}

function scanFreshAsianOrbBull(data, stepSeconds, nowSeconds, isClosedSlot, opts) {
  return scanFreshAsianOrb(data, stepSeconds, nowSeconds, isClosedSlot, 1, opts);
}

function scanFreshAsianOrbBear(data, stepSeconds, nowSeconds, isClosedSlot, opts) {
  return scanFreshAsianOrb(data, stepSeconds, nowSeconds, isClosedSlot, -1, opts);
}

function backtestAsianOrbStrategy(bars, {
  isMetal = false,
  pipSize = 0.0001,
  spread = 0.0001,
  killzoneOnly = true,
  modelMode = 'breakout',
  entryMode = 'retest',
  exitMode = 'fixed3r',
  rr = 1.5,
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
      stats: { count: 0, wins: 0, losses: 0, winRate: 0, pf: null, netR: 0, netPips: 0, maxDdR: 0, avgWinR: null, avgLossR: null, simEquity100u: 100 },
    };
  }

  const stepSec = detectMedianStepSec(bars);
  const { atr, adx } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);
  const stMid = computeSuperTrendBand(bars, 11, 2.0);
  const asianMeta = buildAsianSessionBoxMap(bars, stepSec);
  const ctx = { atr, adx, ema200, stMid, asianMeta };
  const ema200Points = bars.map((b, idx) => ({ time: b.time, value: ema200[idx] }));

  const trades = [];
  const markers = [];
  const usedKeys = new Set();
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
    if (totalR >= 0) {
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
      entryTime: activePos.entryTime,
      exitTime,
      entry: activePos.entry,
      slPrice: activePos.initialSl,
      tpPrice: activePos.tpPrice,
      exit: exitPrice,
      rMultiple: totalR,
      pips: netPips,
      cumR,
      cumPips,
      simEquity: simEquity100u,
      reason,
      fvgTop: activePos.fvgTop,
      fvgBottom: activePos.fvgBottom,
      fvgStartTime: activePos.fvgStartTime,
      riskDist: activePos.riskDist,
    });
    markers.push({
      time: exitTime,
      position: activePos.dir === 1 ? 'aboveBar' : 'belowBar',
      color: totalR >= 0 ? '#087a67' : '#b53247',
      shape: 'circle',
      text: `${totalR >= 0 ? '+' : ''}${totalR.toFixed(1)}R`,
    });
  }

  for (let i = 26; i < n; i++) {
    const bar = bars[i];
    const spreadR = pos ? spread / pos.riskDist : 0;

    if (pos) {
      if (exitMode === 'orb_trail' && pos.tookHalf && Number.isFinite(stMid.line[i - 1]) && stMid.dir[i - 1] === pos.dir) {
        pos.trailSl = pos.dir === 1
          ? Math.max(pos.trailSl, stMid.line[i - 1])
          : Math.min(pos.trailSl, stMid.line[i - 1]);
      }
      const activeSl = exitMode === 'orb_trail' ? pos.trailSl : pos.slPrice;
      const hitSl = pos.dir === 1 ? bar.low <= activeSl : bar.high >= activeSl;

      if (exitMode === 'fixed3r') {
        const hitTp = pos.dir === 1 ? bar.high >= pos.tpPrice : bar.low <= pos.tpPrice;
        if (hitSl) {
          recordTrade(pos, activeSl, bar.time, -1.0 - spreadR, '結構停損');
          pos = null;
          continue;
        }
        if (hitTp) {
          recordTrade(pos, pos.tpPrice, bar.time, rr - spreadR, `${rr}R 達標`);
          pos = null;
          continue;
        }
      } else {
        if (hitSl) {
          const remR = ((activeSl - pos.entry) * pos.dir) / pos.riskDist;
          const totalR = (pos.tookHalf ? 0.5 * 2.0 + 0.5 * remR : remR) - spreadR;
          recordTrade(pos, activeSl, bar.time, totalR, pos.tookHalf ? '2R減半+ST移動' : '結構停損');
          pos = null;
          continue;
        }
        if (!pos.tookHalf && (pos.dir === 1 ? bar.high >= pos.tp2R : bar.low <= pos.tp2R)) {
          pos.tookHalf = true;
        }
        if (pos.dir === 1 ? bar.high >= pos.tp45R : bar.low <= pos.tp45R) {
          recordTrade(pos, pos.tp45R, bar.time, 0.5 * 2.0 + 0.5 * 4.5 - spreadR, '4.5R 滿盈');
          pos = null;
          continue;
        }
      }

      if (i - pos.entryIdx >= 72) {
        const rawR = ((bar.close - pos.entry) * pos.dir) / pos.riskDist;
        const totalR = (exitMode === 'orb_trail' && pos.tookHalf ? 0.5 * 2.0 + 0.5 * rawR : rawR) - spreadR;
        recordTrade(pos, bar.close, bar.time, totalR, '時限出場');
        pos = null;
        continue;
      }
    }

    if (!pos && pending) {
      const hitInvalid = pending.dir === 1 ? bar.low <= pending.slPrice : bar.high >= pending.slPrice;
      const orbRanAway = Math.min(2.2, Math.max(0.95, rr * 0.85));
      const ranAway = pending.dir === 1
        ? bar.high >= pending.entry + orbRanAway * pending.riskDist && bar.low > pending.entry
        : bar.low <= pending.entry - orbRanAway * pending.riskDist && bar.high < pending.entry;
      if (i > pending.expireIdx || hitInvalid || ranAway) {
        pending = null;
      } else if (pending.dir === 1 ? bar.low <= pending.entry : bar.high >= pending.entry) {
        pos = {
          ...pending,
          initialSl: pending.slPrice,
          trailSl: pending.slPrice,
          tookHalf: false,
          entryIdx: i,
          entryTime: bar.time,
        };
        pending = null;
        markers.push({
          time: bar.time,
          position: pos.dir === 1 ? 'belowBar' : 'aboveBar',
          color: pos.dir === 1 ? '#d97706' : '#9333ea',
          shape: pos.dir === 1 ? 'arrowUp' : 'arrowDown',
          text: pos.dir === 1 ? 'ORB多' : 'ORB空',
        });

        const entrySpreadR = spread / pos.riskDist;
        const sameBarSl = pos.dir === 1 ? bar.low <= pos.slPrice : bar.high >= pos.slPrice;
        const sameBarTp = pos.dir === 1 ? bar.high >= pos.tpPrice : bar.low <= pos.tpPrice;
        if (sameBarSl) {
          recordTrade(pos, pos.slPrice, bar.time, -1.0 - entrySpreadR, '進場同根停損');
          pos = null;
          continue;
        }
        if (exitMode === 'fixed3r' && sameBarTp) {
          recordTrade(pos, pos.tpPrice, bar.time, rr - entrySpreadR, `${rr}R 達標`);
          pos = null;
          continue;
        }
      }
    }

    if (!pos && !pending) {
      let chosen = null;
      for (const d of [1, -1]) {
        const raw = evaluateAsianOrbSetupAt(bars, i, ctx, d, {
          isMetal,
          modelMode,
          killzoneOnly,
          usedKeys,
        });
        if (!raw) continue;
        const plan = buildAsianOrbPlan(raw, { isMetal, entryMode, rr, minSpread: spread });
        if (plan) {
          chosen = { ...plan, rr };
          break;
        }
      }
      if (chosen) {
        usedKeys.add(chosen.setupKey);
        if (entryMode === 'market') {
          pos = {
            ...chosen,
            initialSl: chosen.slPrice,
            trailSl: chosen.slPrice,
            tookHalf: false,
            entryIdx: i,
            entryTime: bar.time,
          };
          markers.push({
            time: bar.time,
            position: pos.dir === 1 ? 'belowBar' : 'aboveBar',
            color: pos.dir === 1 ? '#d97706' : '#9333ea',
            shape: pos.dir === 1 ? 'arrowUp' : 'arrowDown',
            text: pos.dir === 1 ? 'ORB多' : 'ORB空',
          });
        } else {
          pending = { ...chosen, expireIdx: i + 16 };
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

// ============================================================================
// Shared Zero-Lookahead Limit-Retest Execution & Fresh Scanner Engine (3.5R)
// Used by Option 4 (SMT + CISD), Option 5 (Zone Wick Rejection), Option 6 (Donchian Compression)
// ============================================================================

function runLimitRetestBacktest(bars, evaluateAt, {
  pipSize = 0.0001,
  spread = 0.0001,
  killzoneOnly = true,
  rr = 3.5,
  markerTag = 'STRAT',
  bullColor = '#0d9488',
  bearColor = '#be123c',
  maxHoldBars = 84,
} = {}) {
  const n = bars.length;
  const latestSession = n
    ? getSmcSessionInfo(bars[n - 1].time)
    : { intraday: true, inKillzone: false, zone: '載入中…', shortZone: '—' };
  if (n < 45) {
    return {
      trades: [],
      markers: [],
      activePending: null,
      openPosition: null,
      ema200Points: [],
      sessionInfo: latestSession,
      stats: { count: 0, wins: 0, losses: 0, winRate: 0, pf: null, netR: 0, netPips: 0, maxDdR: 0, avgWinR: null, avgLossR: null, simEquity100u: 100 },
    };
  }

  const ema200 = computeSmcEma(bars, 200);
  const ema200Points = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(ema200[i])) ema200Points.push({ time: bars[i].time, value: ema200[i] });
  }

  const trades = [];
  const markers = [];
  let pending = null;
  let pos = null;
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
    if (totalR >= 0) {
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
      fvgStartTime: activePos.fvgStartTime,
      fvgTop: activePos.fvgTop,
      fvgBottom: activePos.fvgBottom,
      formedTime: bars[activePos.formedIdx]?.time,
      entryTime: activePos.entryTime ?? activePos.fillTime,
      entry: activePos.entry,
      slPrice: activePos.slPrice,
      tpPrice: activePos.tpPrice,
      rr: activePos.rr ?? rr,
      exitTime,
      exit: exitPrice,
      reason,
      riskDist: activePos.riskDist,
      rMultiple: totalR,
      pips: netPips,
      cumR,
      cumPips,
      simEquity: simEquity100u,
    });
    markers.push({
      time: exitTime,
      position: activePos.dir === 1 ? 'aboveBar' : 'belowBar',
      color: totalR >= 0 ? '#087a67' : '#b53247',
      shape: 'circle',
      text: `${totalR >= 0 ? '+' : ''}${totalR.toFixed(1)}R`,
    });
  }

  for (let i = 25; i < n; i++) {
    const bar = bars[i];

    if (pos) {
      const spreadR = spread / pos.riskDist;
      const hitSl = pos.dir === 1 ? bar.low <= pos.slPrice : bar.high >= pos.slPrice;
      const hitTp = pos.dir === 1 ? bar.high >= pos.tpPrice : bar.low <= pos.tpPrice;
      if (hitSl) {
        recordTrade(pos, pos.slPrice, bar.time, -1.0 - spreadR, '硬停損觸發');
        pos = null;
      } else if (hitTp) {
        recordTrade(pos, pos.tpPrice, bar.time, rr - spreadR, `${rr}R 達標`);
        pos = null;
      } else if (i - pos.fillIdx >= maxHoldBars) {
        const move = (bar.close - pos.entry) * pos.dir - spread;
        recordTrade(pos, bar.close, bar.time, move / pos.riskDist, '超時收盤結算');
        pos = null;
      }
    }

    if (!pos && pending) {
      const age = i - pending.formedIdx;
      const uniRanAway = Math.min(2.4, Math.max(0.95, rr * 0.85));
      const missedTarget = pending.entry + pending.dir * uniRanAway * pending.riskDist;
      const ranAway = pending.dir === 1
        ? bar.high >= missedTarget && bar.low > pending.entry
        : bar.low <= missedTarget && bar.high < pending.entry;
      const closedInvalid = pending.dir === 1 ? bar.close <= pending.slPrice : bar.close >= pending.slPrice;

      if (age > pending.expireBars || ranAway) {
        pending = null;
      } else if (pending.dir === 1 ? bar.low <= pending.entry : bar.high >= pending.entry) {
        const filledPos = {
          ...pending,
          fillIdx: i,
          fillTime: bar.time,
          entryTime: bar.time,
        };
        markers.push({
          time: bar.time,
          position: pending.dir === 1 ? 'belowBar' : 'aboveBar',
          color: pending.dir === 1 ? bullColor : bearColor,
          shape: pending.dir === 1 ? 'arrowUp' : 'arrowDown',
          text: `${markerTag}${pending.dir === 1 ? '多' : '空'}`,
        });
        pending = null;
        const sameBarSl = filledPos.dir === 1 ? bar.low <= filledPos.slPrice : bar.high >= filledPos.slPrice;
        if (sameBarSl) {
          const spreadR = spread / filledPos.riskDist;
          recordTrade(filledPos, filledPos.slPrice, bar.time, -1.0 - spreadR, '當根穿透止損');
        } else {
          pos = filledPos;
        }
      } else if (closedInvalid) {
        pending = null;
      }
    }

    if (!pos) {
      const bull = evaluateAt(i, 1);
      const bear = !bull ? evaluateAt(i, -1) : null;
      const cand = bull || bear;
      if (cand && (!killzoneOnly || !cand.session.intraday || cand.session.inKillzone)) {
        if (cand.riskDist > spread * 1.6) {
          pending = cand;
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

function scanFreshLimitSetup(data, stepSeconds, nowSeconds, isClosedSlot, dir, createEvaluator, {
  kind,
  rr = 3.5,
  stage1Code,
  stage1Label,
  stage2Code,
  stage2Label,
  entryTitlePending,
  entryTitleFilled,
  slTitle,
  includeArchive = false,
}) {
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds);
  if (closed.length < 45) return { match: null, ready: false };

  const bars = closed.slice(-260);
  const latest = bars.at(-1);
  const maxFreshLag = (stepSeconds >= 3_600 ? 2 : 3) * stepSeconds;
  if (nowSeconds - (latest.time + stepSeconds) > maxFreshLag) {
    return { match: null, ready: false };
  }

  const openBars = extractOpenBarsAfter(data, latest.time);
  const evaluateAt = createEvaluator(bars);
  if (!evaluateAt) return { match: null, ready: true };
  const last = bars.length - 1;

  let bestTracking = null;
  let bestExpired = null;

  for (let i = last; i >= Math.max(25, last - 16); i--) {
    const plan = evaluateAt(i, dir);
    if (!plan) continue;
    if (plan.session.intraday && !plan.session.inKillzone) continue;
    if ((bars[i].close - plan.entry) * dir <= 0) continue;

    const expireBars = plan.expireBars ?? 10;
    const ranAwayMult = Math.min(2.4, Math.max(0.95, Number((rr * 0.85).toFixed(2))));
    const life = evaluateStrategySignalLifecycle(bars, openBars, i, {
      dir,
      entry: plan.entry,
      slPrice: plan.slPrice,
      tpPrice: plan.tpPrice,
      riskDist: plan.riskDist,
      expireBars,
      ranAwayMult,
      stepSeconds,
      nowSeconds,
      isClosedSlot,
    });

    const kzSuffix = plan.session.inKillzone ? ` · ${plan.session.shortZone}` : '';
    const isPending = life.status === 'pending';
    const isFreshEntry = life.status === 'fresh-entry';
    const isActionable = isPending || isFreshEntry;
    const isTracking = life.status === 'tracking';
    const stage = isPending ? stage1Code : (isFreshEntry ? `${stage1Code}+` : (isTracking ? stage2Code : `${stage1Code}X`));
    const stageLabel = isPending
      ? `${stage1Label}${kzSuffix}`
      : (isFreshEntry ? `${stage1Code}+ 剛觸價·仍在進場區${kzSuffix}` : (isTracking ? `${stage2Label}${kzSuffix}` : `已失效 · ${life.shortReason}`));
    const candidate = {
      kind,
      stage,
      stageLabel,
      signalStatus: life.status,
      setupFormedAt: life.setupFormedAt,
      expiresAt: life.expiresAt,
      expireBars: life.expireBars,
      touchedAt: life.touchedAt,
      invalidAt: life.invalidAt,
      invalidReason: life.invalidReason,
      lastPrice: life.lastPrice,
      upper: plan.fvgTop,
      lower: plan.fvgBottom,
      entry: plan.entry,
      sl: plan.slPrice,
      target: plan.tpPrice,
      rr,
      formedAt: isActionable ? life.setupFormedAt : (life.touchedAt ?? life.invalidAt ?? life.setupFormedAt),
      smcPlan: {
        dir: dir === 1 ? 'buy' : 'sell',
        entry: plan.entry,
        sl: plan.slPrice,
        tp: plan.tpPrice,
        riskDist: plan.riskDist,
        rr,
      },
      channel: {
        startTime: plan.fvgStartTime,
        endTime: openBars.at(-1)?.time ?? latest.time,
        upper: plan.fvgTop,
        lower: plan.fvgBottom,
      },
      guideLines: [
        { price: plan.entry, title: isPending ? entryTitlePending : (isFreshEntry ? `${entryTitlePending}（剛觸價·可進場）` : `${entryTitleFilled}（勿重掛）`), color: '#245bc0' },
        { price: plan.slPrice, title: slTitle, color: '#b53247' },
        { price: plan.tpPrice, title: `${rr}R 停利 TP`, color: '#087a67' },
      ],
    };

    if (isActionable) {
      return { ready: true, match: candidate };
    }
    if (includeArchive) {
      if (isTracking && !bestTracking && nowSeconds - life.touchedAt <= 14 * stepSeconds) {
        bestTracking = candidate;
      } else if (life.status === 'expired' && !bestExpired && nowSeconds - life.invalidAt <= 6 * stepSeconds) {
        bestExpired = candidate;
      }
    }
  }

  return { match: bestTracking ?? bestExpired ?? null, ready: true };
}

// ============================================================================
// Option 4 (Precious Metals Specialist): Gold-Silver Intermarket SMT Divergence
// + CISD Delivery Shift (Swept-Trap 1:3.5 R:R)
// Ref: AlphaCoreICT/Fractal-ultra-pro- & thomas-quant/SMT
// ============================================================================

function createSmtEvaluator(bars, peerBars, { isMetal = true, rr = 3.5, lookback = 18 } = {}) {
  if (!Array.isArray(peerBars) || peerBars.length < 30) return null;
  const peerMap = new Map();
  for (const b of peerBars) peerMap.set(b.time, b);
  const { atr } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);

  return function evaluateSmtAt(i, dir) {
    if (i < lookback + 4) return null;
    const curAtr = atr[i];
    if (!Number.isFinite(curAtr) || curAtr <= 0) return null;
    const bA = bars[i];
    if (!peerMap.has(bA.time)) return null;

    let prevLoA = Infinity;
    let prevHiA = -Infinity;
    let prevLoB = Infinity;
    let prevHiB = -Infinity;
    let validPairs = 0;
    for (let j = i - lookback - 2; j <= i - 3; j++) {
      const pA = bars[j];
      const pB = peerMap.get(pA.time);
      if (!pB) continue;
      validPairs++;
      if (pA.low < prevLoA) prevLoA = pA.low;
      if (pA.high > prevHiA) prevHiA = pA.high;
      if (pB.low < prevLoB) prevLoB = pB.low;
      if (pB.high > prevHiB) prevHiB = pB.high;
    }
    if (validPairs < 10) return null;

    let recLoA = Infinity;
    let recHiA = -Infinity;
    let recLoB = Infinity;
    let recHiB = -Infinity;
    for (let j = i - 2; j <= i; j++) {
      const rA = bars[j];
      const rB = peerMap.get(rA.time);
      if (!rB) continue;
      if (rA.low < recLoA) recLoA = rA.low;
      if (rA.high > recHiA) recHiA = rA.high;
      if (rB.low < recLoB) recLoB = rB.low;
      if (rB.high > recHiB) recHiB = rB.high;
    }

    const session = getSmcSessionInfo(bA.time);
    const e200 = ema200[i];

    if (dir === 1) {
      const bullSmt = recLoA < prevLoA && bA.close > prevLoA && recLoB > prevLoB;
      if (!bullSmt) return null;
      const prevBearOpen = bars[i - 1].close < bars[i - 1].open ? bars[i - 1].open : bars[i - 2].open;
      if (!(bA.close > bA.open && bA.close > prevBearOpen)) return null;
      if (Number.isFinite(e200) && bA.close < e200 - 1.5 * curAtr) return null;

      const entry = (bA.close + bA.open) / 2;
      const minStop = (isMetal ? 0.95 : 0.65) * curAtr;
      const slPrice = Math.min(recLoA - 0.15 * curAtr, entry - minStop);
      const riskDist = entry - slPrice;
      if (riskDist <= 0 || riskDist > 3.0 * curAtr) return null;
      return {
        dir: 1,
        model: '金銀SMT誘空＋CISD',
        session,
        formedIdx: i,
        fvgStartTime: bars[Math.max(0, i - lookback)].time,
        fvgTop: Math.max(prevLoA, entry),
        fvgBottom: recLoA,
        entry,
        slPrice,
        riskDist,
        tpPrice: entry + rr * riskDist,
        rr,
        expireBars: 10,
      };
    }

    const bearSmt = recHiA > prevHiA && bA.close < prevHiA && recHiB < prevHiB;
    if (!bearSmt) return null;
    const prevBullOpen = bars[i - 1].close > bars[i - 1].open ? bars[i - 1].open : bars[i - 2].open;
    if (!(bA.close < bA.open && bA.close < prevBullOpen)) return null;
    if (Number.isFinite(e200) && bA.close > e200 + 1.5 * curAtr) return null;

    const entry = (bA.close + bA.open) / 2;
    const minStop = (isMetal ? 0.95 : 0.65) * curAtr;
    const slPrice = Math.max(recHiA + 0.15 * curAtr, entry + minStop);
    const riskDist = slPrice - entry;
    if (riskDist <= 0 || riskDist > 3.0 * curAtr) return null;
    return {
      dir: -1,
      model: '金銀SMT誘多＋CISD',
      session,
      formedIdx: i,
      fvgStartTime: bars[Math.max(0, i - lookback)].time,
      fvgTop: recHiA,
      fvgBottom: Math.min(prevHiA, entry),
      entry,
      slPrice,
      riskDist,
      tpPrice: entry - rr * riskDist,
      rr,
      expireBars: 10,
    };
  };
}

function backtestSmtDivergenceStrategy(bars, peerBars, {
  isMetal = true,
  pipSize = 0.01,
  spread = 0.20,
  killzoneOnly = true,
  rr = 1.5,
} = {}) {
  const evaluateAt = createSmtEvaluator(bars, peerBars, { isMetal, rr });
  if (!evaluateAt) {
    const latestSession = bars.length
      ? getSmcSessionInfo(bars[bars.length - 1].time)
      : { intraday: true, inKillzone: false, zone: '載入中…', shortZone: '—' };
    return {
      trades: [],
      markers: [],
      activePending: null,
      openPosition: null,
      ema200Points: [],
      sessionInfo: latestSession,
      stats: { count: 0, wins: 0, losses: 0, winRate: 0, pf: null, netR: 0, netPips: 0, maxDdR: 0, avgWinR: null, avgLossR: null, simEquity100u: 100 },
    };
  }
  return runLimitRetestBacktest(bars, evaluateAt, {
    pipSize,
    spread,
    killzoneOnly,
    rr,
    markerTag: 'SMT',
    bullColor: '#b45309',
    bearColor: '#9333ea',
  });
}

function scanFreshSmtBull(data, stepSeconds, nowSeconds, isClosedSlot, { peerData, isMetal = true, includeArchive = false, rr = 1.5 } = {}) {
  const peerClosed = Array.isArray(peerData)
    ? peerData.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-260)
    : [];
  return scanFreshLimitSetup(
    data,
    stepSeconds,
    nowSeconds,
    isClosedSlot,
    1,
    (bars) => createSmtEvaluator(bars, peerClosed, { isMetal, rr }),
    {
      kind: 'smt-bull',
      rr,
      stage1Code: 'D1',
      stage1Label: 'D1 金銀SMT背離待回踩',
      stage2Code: 'D2',
      stage2Label: 'D2 已觸價追蹤',
      entryTitlePending: 'SMT CISD 50%掛單',
      entryTitleFilled: 'SMT 原進場位',
      slTitle: 'SMT 誘空極值停損 SL',
      includeArchive,
    },
  );
}

function scanFreshSmtBear(data, stepSeconds, nowSeconds, isClosedSlot, { peerData, isMetal = true, includeArchive = false, rr = 1.5 } = {}) {
  const peerClosed = Array.isArray(peerData)
    ? peerData.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds).slice(-260)
    : [];
  return scanFreshLimitSetup(
    data,
    stepSeconds,
    nowSeconds,
    isClosedSlot,
    -1,
    (bars) => createSmtEvaluator(bars, peerClosed, { isMetal, rr }),
    {
      kind: 'smt-bear',
      rr,
      stage1Code: 'D1',
      stage1Label: 'D1 金銀SMT背離待回踩',
      stage2Code: 'D2',
      stage2Label: 'D2 已觸價追蹤',
      entryTitlePending: 'SMT CISD 50%掛單',
      entryTitleFilled: 'SMT 原進場位',
      slTitle: 'SMT 誘多極值停損 SL',
      includeArchive,
    },
  );
}

// ============================================================================
// Option 5 (Precious Metals Specialist): Multi-Touch Key Zone Wick Rejection (001B)
// Ref: anirudhatalmale6-alt/xauusd-strategy-backtest (5-yr Dukascopy XAU/USD +0.447R OOS)
// ============================================================================

function createZoneRejectionEvaluator(bars, { isMetal = true, rr = 3.5 } = {}) {
  const n = bars.length;
  if (n < 45) return null;
  const { atr } = computeSmcAtrAndAdx(bars);
  const ema50 = computeSmcEma(bars, 50);
  const ema200 = computeSmcEma(bars, 200);

  // Confirmed 5-left / 5-right swing pivots (confirmed strictly at p + 5 -> zero lookahead!)
  const bullPivots = [];
  const bearPivots = [];
  for (let i = 12; i < n; i++) {
    const p = i - 5;
    if (p < 5) continue;
    let isHi = true;
    let isLo = true;
    for (let j = p - 5; j <= p + 5; j++) {
      if (bars[j].high > bars[p].high) isHi = false;
      if (bars[j].low < bars[p].low) isLo = false;
    }
    if (isLo) bullPivots.push({ price: bars[p].low, time: bars[p].time, born: i });
    if (isHi) bearPivots.push({ price: bars[p].high, time: bars[p].time, born: i });
  }

  return function evaluateZoneRejAt(i, dir) {
    if (i < 45) return null;
    const curAtr = atr[i];
    if (!Number.isFinite(curAtr) || curAtr <= 0) return null;
    const b = bars[i];
    const rng = b.high - b.low;
    if (rng < 0.8 * curAtr) return null;
    const session = getSmcSessionInfo(b.time);
    const tol = 0.45 * curAtr;

    if (dir === 1) {
      if (!(ema50[i] > ema200[i] && b.close > ema200[i])) return null;
      const touches = bullPivots.filter((z) => z.born < i - 6 && z.born > i - 240 && Math.abs(z.price - b.low) <= tol);
      if (touches.length < 2) return null;
      const lowerWick = Math.min(b.open, b.close) - b.low;
      if (!(b.close > b.open && lowerWick >= 0.40 * rng && b.close >= b.low + 0.65 * rng)) return null;

      const entry = (b.close + b.open) / 2;
      const minStop = (isMetal ? 0.95 : 0.65) * curAtr;
      const slPrice = Math.min(b.low - 0.25 * curAtr, entry - minStop);
      const riskDist = entry - slPrice;
      if (riskDist <= 0 || riskDist > 2.8 * curAtr) return null;
      const zoneTop = Math.max(...touches.map((z) => z.price)) + 0.15 * curAtr;
      const zoneBot = Math.min(b.low, ...touches.map((z) => z.price));
      return {
        dir: 1,
        model: `關鍵支撐${touches.length}觸影線拒絕`,
        session,
        formedIdx: i,
        fvgStartTime: touches[0].time,
        fvgTop: zoneTop,
        fvgBottom: zoneBot,
        entry,
        slPrice,
        riskDist,
        tpPrice: entry + rr * riskDist,
        rr,
        expireBars: 6,
      };
    }

    if (!(ema50[i] < ema200[i] && b.close < ema200[i])) return null;
    const touches = bearPivots.filter((z) => z.born < i - 6 && z.born > i - 240 && Math.abs(z.price - b.high) <= tol);
    if (touches.length < 2) return null;
    const upperWick = b.high - Math.max(b.open, b.close);
    if (!(b.close < b.open && upperWick >= 0.40 * rng && b.close <= b.high - 0.65 * rng)) return null;

    const entry = (b.close + b.open) / 2;
    const minStop = (isMetal ? 0.95 : 0.65) * curAtr;
    const slPrice = Math.max(b.high + 0.25 * curAtr, entry + minStop);
    const riskDist = slPrice - entry;
    if (riskDist <= 0 || riskDist > 2.8 * curAtr) return null;
    const zoneTop = Math.max(b.high, ...touches.map((z) => z.price));
    const zoneBot = Math.min(...touches.map((z) => z.price)) - 0.15 * curAtr;
    return {
      dir: -1,
      model: `關鍵壓力${touches.length}觸影線拒絕`,
      session,
      formedIdx: i,
      fvgStartTime: touches[0].time,
      fvgTop: zoneTop,
      fvgBottom: zoneBot,
      entry,
      slPrice,
      riskDist,
      tpPrice: entry - rr * riskDist,
      rr,
      expireBars: 6,
    };
  };
}

function backtestZoneRejectionStrategy(bars, {
  isMetal = true,
  pipSize = 0.01,
  spread = 0.20,
  killzoneOnly = true,
  rr = 1.5,
} = {}) {
  const evaluateAt = createZoneRejectionEvaluator(bars, { isMetal, rr }) || (() => null);
  return runLimitRetestBacktest(bars, evaluateAt, {
    pipSize,
    spread,
    killzoneOnly,
    rr,
    markerTag: '影線',
    bullColor: '#059669',
    bearColor: '#e11d48',
  });
}

function scanFreshZoneRejectBull(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal = true, includeArchive = false, rr = 1.5 } = {}) {
  return scanFreshLimitSetup(
    data,
    stepSeconds,
    nowSeconds,
    isClosedSlot,
    1,
    (bars) => createZoneRejectionEvaluator(bars, { isMetal, rr }),
    {
      kind: 'zwr-bull',
      rr,
      stage1Code: 'Z1',
      stage1Label: 'Z1 關鍵支撐長影線待回踩',
      stage2Code: 'Z2',
      stage2Label: 'Z2 已觸價追蹤',
      entryTitlePending: '關鍵區回踩掛單',
      entryTitleFilled: '關鍵區原進場位',
      slTitle: '影線尖端停損 SL',
      includeArchive,
    },
  );
}

function scanFreshZoneRejectBear(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal = true, includeArchive = false, rr = 1.5 } = {}) {
  return scanFreshLimitSetup(
    data,
    stepSeconds,
    nowSeconds,
    isClosedSlot,
    -1,
    (bars) => createZoneRejectionEvaluator(bars, { isMetal, rr }),
    {
      kind: 'zwr-bear',
      rr,
      stage1Code: 'Z1',
      stage1Label: 'Z1 關鍵壓力長影線待回踩',
      stage2Code: 'Z2',
      stage2Label: 'Z2 已觸價追蹤',
      entryTitlePending: '關鍵區回踩掛單',
      entryTitleFilled: '關鍵區原進場位',
      slTitle: '影線尖端停損 SL',
      includeArchive,
    },
  );
}

// ============================================================================
// Option 6 (FX Specialist): 3-Hour Tight Donchian Compression Breakout + Retest (1:3.5 R:R)
// Ref: je-suis-tm/quant-trading & Ahmed-GoCode/Quant-Edge-Indicators
// ============================================================================

function createDonchianCompressionEvaluator(bars, { isMetal = false, rr = 3.5, channelBars = 36 } = {}) {
  const n = bars.length;
  if (n < channelBars + 8) return null;
  const { atr } = computeSmcAtrAndAdx(bars);
  const ema200 = computeSmcEma(bars, 200);

  return function evaluateDonchianAt(i, dir) {
    if (i < channelBars + 4) return null;
    const curAtr = atr[i];
    if (!Number.isFinite(curAtr) || curAtr <= 0) return null;

    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - channelBars; j <= i - 1; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    const width = hi - lo;
    if (width < 1.2 * curAtr || width > 4.2 * curAtr) return null;

    const b = bars[i];
    const body = Math.abs(b.close - b.open);
    const rng = Math.max(1e-9, b.high - b.low);
    if (body < 0.85 * curAtr || body < 0.65 * rng) return null;
    const session = getSmcSessionInfo(b.time);
    const midBox = (hi + lo) / 2;

    if (dir === 1) {
      if (!(b.close > hi && b.close > b.open && (!Number.isFinite(ema200[i]) || b.close > ema200[i]))) return null;
      const entry = hi;
      const minStop = (isMetal ? 1.0 : 0.70) * curAtr;
      const slPrice = Math.min(midBox, entry - minStop);
      const riskDist = entry - slPrice;
      if (riskDist <= 0 || riskDist > 2.8 * curAtr) return null;
      return {
        dir: 1,
        model: '唐奇安窄箱突破回踩',
        session,
        formedIdx: i,
        fvgStartTime: bars[i - channelBars].time,
        fvgTop: hi,
        fvgBottom: lo,
        entry,
        slPrice,
        riskDist,
        tpPrice: entry + rr * riskDist,
        rr,
        expireBars: 10,
      };
    }

    if (!(b.close < lo && b.close < b.open && (!Number.isFinite(ema200[i]) || b.close < ema200[i]))) return null;
    const entry = lo;
    const minStop = (isMetal ? 1.0 : 0.70) * curAtr;
    const slPrice = Math.max(midBox, entry + minStop);
    const riskDist = slPrice - entry;
    if (riskDist <= 0 || riskDist > 2.8 * curAtr) return null;
    return {
      dir: -1,
      model: '唐奇安窄箱跌破回踩',
      session,
      formedIdx: i,
      fvgStartTime: bars[i - channelBars].time,
      fvgTop: hi,
      fvgBottom: lo,
      entry,
      slPrice,
      riskDist,
      tpPrice: entry - rr * riskDist,
      rr,
      expireBars: 10,
    };
  };
}

function backtestDonchianCompressionStrategy(bars, {
  isMetal = false,
  pipSize = 0.0001,
  spread = 0.0001,
  killzoneOnly = true,
  rr = 1.5,
} = {}) {
  const evaluateAt = createDonchianCompressionEvaluator(bars, { isMetal, rr }) || (() => null);
  return runLimitRetestBacktest(bars, evaluateAt, {
    pipSize,
    spread,
    killzoneOnly,
    rr,
    markerTag: '唐奇安',
    bullColor: '#4f46e5',
    bearColor: '#db2777',
  });
}

function scanFreshDonchianBull(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal = false, includeArchive = false, rr = 1.5 } = {}) {
  return scanFreshLimitSetup(
    data,
    stepSeconds,
    nowSeconds,
    isClosedSlot,
    1,
    (bars) => createDonchianCompressionEvaluator(bars, { isMetal, rr }),
    {
      kind: 'don-bull',
      rr,
      stage1Code: 'C1',
      stage1Label: 'C1 唐奇安壓縮突破待回踩',
      stage2Code: 'C2',
      stage2Label: 'C2 已觸價追蹤',
      entryTitlePending: '唐奇安箱頂掛單',
      entryTitleFilled: '唐奇安原進場位',
      slTitle: '壓縮箱中軸停損 SL',
      includeArchive,
    },
  );
}

function scanFreshDonchianBear(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal = false, includeArchive = false, rr = 1.5 } = {}) {
  return scanFreshLimitSetup(
    data,
    stepSeconds,
    nowSeconds,
    isClosedSlot,
    -1,
    (bars) => createDonchianCompressionEvaluator(bars, { isMetal, rr }),
    {
      kind: 'don-bear',
      rr,
      stage1Code: 'C1',
      stage1Label: 'C1 唐奇安壓縮跌破待回踩',
      stage2Code: 'C2',
      stage2Label: 'C2 已觸價追蹤',
      entryTitlePending: '唐奇安箱底掛單',
      entryTitleFilled: '唐奇安原進場位',
      slTitle: '壓縮箱中軸停損 SL',
      includeArchive,
    },
  );
}

// ============================================================================
// Asset-Separated Zero-Lookahead Smart Routers + Cold-Market Circuit Breaker:
//   - FX Smart Router (12 Currency Pairs): Option 1 (SMC) ⇄ Option 3 (ST3) ⇄ Option 6 (Donchian)
//   - Metals Smart Router (Gold & Silver): Option 2 (ORB) ⇄ Option 4 (SMT) ⇄ Option 5 (Zone Reject)
// ============================================================================

const adaptiveEngineMeta = {
  smc: { key: 'smc', short: 'SMC', label: '方案一 SMC 獵殺 (3R)' },
  orb: { key: 'orb', short: 'ORB', label: '方案二 亞盤 ORB (3R)' },
  st3: { key: 'st3', short: 'ST3', label: '方案三 三重 ST (3R)' },
  smt: { key: 'smt', short: 'SMT', label: '方案四 金銀雙生 SMT (3.5R)' },
  zwr: { key: 'zwr', short: '影線拒絕', label: '方案五 關鍵區影線拒絕 (3.5R)' },
  don: { key: 'don', short: '唐奇安', label: '方案六 唐奇安壓縮 (3.5R)' },
};

function evaluateAdaptiveRoutingAt(asOfTime, {
  isMetal = false,
  isSilver = false,
  hasPeer = false,
  lookbackTrades = 4,
  circuitBreaker = true,
  adxHint = 20,
  smcTrades = [],
  orbTrades = [],
  st3Trades = [],
  smtTrades = [],
  zwrTrades = [],
  donTrades = [],
} = {}) {
  const recent = (arr) => arr.filter((t) => cmpStrategyTime(t.exitTime, asOfTime) <= 0).slice(-lookbackTrades);
  const sumR = (arr) => arr.reduce((acc, t) => acc + t.rMultiple, 0);

  if (isMetal) {
    // Precious Metals Dedicated Pool: Option 2 (ORB) + Option 4 (Gold-Silver SMT) + Option 5 (Zone Wick Rejection)
    const pastOrb = recent(orbTrades);
    const pastSmt = recent(smtTrades);
    const pastZwr = recent(zwrTrades);
    const rawScores = {
      orb: sumR(pastOrb),
      smt: sumR(pastSmt),
      zwr: sumR(pastZwr),
    };
    const counts = {
      orb: pastOrb.length,
      smt: pastSmt.length,
      zwr: pastZwr.length,
    };
    const keys = hasPeer ? ['smt', 'zwr', 'orb'] : ['zwr', 'orb'];
    const maxCount = Math.max(...keys.map((k) => counts[k]));

    let chosenKey;
    if (maxCount < 2) {
      chosenKey = isSilver ? 'zwr' : (hasPeer ? 'smt' : 'orb');
    } else {
      chosenKey = keys.reduce((best, k) => (rawScores[k] > rawScores[best] ? k : best), keys[0]);
    }

    const chosenCount = counts[chosenKey];
    const chosenRawR = rawScores[chosenKey];
    const bestRawR = Math.max(...keys.map((k) => rawScores[k]));
    const circuitBroken = Boolean(circuitBreaker && maxCount >= 3 && (chosenCount >= 2 ? chosenRawR <= -2.2 : bestRawR <= -2.5));

    return {
      chosenKey,
      chosenLabel: adaptiveEngineMeta[chosenKey].label,
      chosenShort: adaptiveEngineMeta[chosenKey].short,
      circuitBroken,
      rawScores,
      counts,
      poolKeys: ['orb', 'smt', 'zwr'],
    };
  }

  // FX Dedicated Pool (12 Currency Pairs): Option 1 (SMC) + Option 3 (Triple ST) + Option 6 (Donchian Compression)
  const pastSmc = recent(smcTrades);
  const pastSt3 = recent(st3Trades);
  const pastDon = recent(donTrades);
  const rawScores = {
    smc: sumR(pastSmc),
    st3: sumR(pastSt3),
    don: sumR(pastDon),
  };
  const counts = {
    smc: pastSmc.length,
    st3: pastSt3.length,
    don: pastDon.length,
  };
  const keys = ['smc', 'st3', 'don'];
  const maxCount = Math.max(counts.smc, counts.st3, counts.don);

  let chosenKey;
  if (maxCount < 2) {
    if (Number.isFinite(adxHint) && adxHint >= 24) chosenKey = 'st3';
    else if (Number.isFinite(adxHint) && adxHint <= 18) chosenKey = 'don';
    else chosenKey = 'smc';
  } else {
    chosenKey = keys.reduce((best, k) => (rawScores[k] > rawScores[best] ? k : best), keys[0]);
  }

  const chosenCount = counts[chosenKey];
  const chosenRawR = rawScores[chosenKey];
  const bestRawR = Math.max(rawScores.smc, rawScores.st3, rawScores.don);
  const circuitBroken = Boolean(circuitBreaker && maxCount >= 3 && (chosenCount >= 2 ? chosenRawR <= -2.2 : bestRawR <= -2.5));

  return {
    chosenKey,
    chosenLabel: adaptiveEngineMeta[chosenKey].label,
    chosenShort: adaptiveEngineMeta[chosenKey].short,
    circuitBroken,
    rawScores,
    counts,
    poolKeys: keys,
  };
}

function backtestAdaptiveStrategy(bars, {
  isMetal = false,
  isSilver = false,
  hasPeer = false,
  pipSize = 0.0001,
  spread = 0.0001,
  lookbackTrades = 4,
  circuitBreaker = true,
  adxAtEnd = 20,
  smcResult,
  orbResult,
  st3Result,
  smtResult,
  zwrResult,
  donResult,
} = {}) {
  const n = bars.length;
  const latestSession = n ? getSmcSessionInfo(bars[n - 1].time) : { intraday: true, inKillzone: false, zone: '載入中…', shortZone: '—' };
  if (n < 40) {
    return {
      trades: [],
      markers: [],
      activePending: null,
      openPosition: null,
      ema200Points: smcResult?.ema200Points ?? orbResult?.ema200Points ?? [],
      sessionInfo: latestSession,
      metaInfo: null,
      stats: { count: 0, wins: 0, losses: 0, winRate: 0, pf: null, netR: 0, netPips: 0, maxDdR: 0, avgWinR: null, avgLossR: null, simEquity100u: 100 },
    };
  }

  const smcTrades = smcResult?.trades ?? [];
  const orbTrades = orbResult?.trades ?? [];
  const st3Trades = st3Result?.trades ?? [];
  const smtTrades = smtResult?.trades ?? [];
  const zwrTrades = zwrResult?.trades ?? [];
  const donTrades = donResult?.trades ?? [];

  const allCandidates = (isMetal
    ? [
        ...orbTrades.map((t) => ({ ...t, engineKey: 'orb' })),
        ...smtTrades.map((t) => ({ ...t, engineKey: 'smt' })),
        ...zwrTrades.map((t) => ({ ...t, engineKey: 'zwr' })),
      ]
    : [
        ...smcTrades.map((t) => ({ ...t, engineKey: 'smc' })),
        ...st3Trades.map((t) => ({ ...t, engineKey: 'st3' })),
        ...donTrades.map((t) => ({ ...t, engineKey: 'don' })),
      ]
  ).sort((a, b) => cmpStrategyTime(a.entryTime, b.entryTime));

  const trades = [];
  const markers = [];
  let busyUntil = null;
  let cumR = 0;
  let cumPips = 0;
  let peakR = 0;
  let maxDdR = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let winCount = 0;
  let lossCount = 0;
  let simEquity100u = 100;

  for (const cand of allCandidates) {
    if (busyUntil != null && cmpStrategyTime(cand.entryTime, busyUntil) <= 0) continue;

    const route = evaluateAdaptiveRoutingAt(cand.entryTime, {
      isMetal,
      isSilver,
      hasPeer,
      lookbackTrades,
      circuitBreaker,
      adxHint: 20,
      smcTrades,
      orbTrades,
      st3Trades,
      smtTrades,
      zwrTrades,
      donTrades,
    });
    if (route.circuitBroken || route.chosenKey !== cand.engineKey) continue;

    busyUntil = cand.exitTime;
    const totalR = cand.rMultiple;
    const netPips = (totalR * cand.riskDist) / pipSize;
    cumR += totalR;
    cumPips += netPips;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDdR) maxDdR = dd;
    if (totalR >= 0) {
      winCount++;
      grossWinR += totalR;
    } else {
      lossCount++;
      grossLossR += Math.abs(totalR);
    }
    simEquity100u = Math.max(0, simEquity100u * (1 + 0.05 * totalR));

    const tag = adaptiveEngineMeta[cand.engineKey].short;
    trades.push({
      ...cand,
      id: trades.length + 1,
      model: `[${tag}] ${cand.model}`,
      pips: netPips,
      cumR,
      cumPips,
      simEquity: simEquity100u,
    });
    markers.push({
      time: cand.entryTime,
      position: cand.dir === 1 ? 'belowBar' : 'aboveBar',
      color: cand.dir === 1 ? '#0f766e' : '#be123c',
      shape: cand.dir === 1 ? 'arrowUp' : 'arrowDown',
      text: `${tag}${cand.dir === 1 ? '多' : '空'}`,
    });
    markers.push({
      time: cand.exitTime,
      position: cand.dir === 1 ? 'aboveBar' : 'belowBar',
      color: totalR >= 0 ? '#087a67' : '#b53247',
      shape: 'circle',
      text: `${totalR >= 0 ? '+' : ''}${totalR.toFixed(1)}R`,
    });
  }

  markers.sort((a, b) => cmpStrategyTime(a.time, b.time));

  const liveRoute = evaluateAdaptiveRoutingAt(bars[n - 1].time, {
    isMetal,
    isSilver,
    hasPeer,
    lookbackTrades,
    circuitBreaker,
    adxHint: adxAtEnd,
    smcTrades,
    orbTrades,
    st3Trades,
    smtTrades,
    zwrTrades,
    donTrades,
  });

  const engineMap = {
    smc: smcResult,
    orb: orbResult,
    st3: st3Result,
    smt: smtResult,
    zwr: zwrResult,
    don: donResult,
  };
  const activeEngineRes = engineMap[liveRoute.chosenKey];
  const openPosition = !liveRoute.circuitBroken ? (activeEngineRes?.openPosition ?? null) : null;
  const activePending = !liveRoute.circuitBroken && !openPosition ? (activeEngineRes?.activePending ?? null) : null;

  const openEntryTime = openPosition ? (openPosition.entryTime ?? openPosition.fillTime) : null;
  if (openPosition && openEntryTime != null) {
    markers.push({
      time: openEntryTime,
      position: openPosition.dir === 1 ? 'belowBar' : 'aboveBar',
      color: openPosition.dir === 1 ? '#0f766e' : '#be123c',
      shape: openPosition.dir === 1 ? 'arrowUp' : 'arrowDown',
      text: `${liveRoute.chosenShort}${openPosition.dir === 1 ? '多' : '空'}`,
    });
    markers.sort((a, b) => cmpStrategyTime(a.time, b.time));
  }

  const totalCount = trades.length;
  const pf = grossLossR > 0 ? grossWinR / grossLossR : (grossWinR > 0 ? Infinity : null);

  return {
    trades,
    markers,
    activePending,
    openPosition,
    ema200Points: smcResult?.ema200Points ?? orbResult?.ema200Points ?? [],
    sessionInfo: latestSession,
    metaInfo: {
      ...liveRoute,
      isMetal,
      lookbackTrades,
    },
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

function pickPreferredAdaptiveSubMatch(bullRes, bearRes) {
  const rank = (m) => {
    if (!m) return 0;
    if (m.signalStatus === 'pending') return 4;
    if (m.signalStatus === 'fresh-entry') return 3;
    if (m.signalStatus === 'tracking') return 2;
    return 1;
  };
  const rA = rank(bullRes?.match);
  const rB = rank(bearRes?.match);
  if (rA !== rB) return rA > rB ? bullRes : bearRes;
  if (!rA) return { match: null, ready: Boolean(bullRes?.ready || bearRes?.ready) };
  const tA = bullRes.match.setupFormedAt ?? bullRes.match.formedAt ?? 0;
  const tB = bearRes.match.setupFormedAt ?? bearRes.match.formedAt ?? 0;
  return tA >= tB ? bullRes : bearRes;
}

function scanFreshAdaptiveSignal(data, stepSeconds, nowSeconds, isClosedSlot, {
  pair = '',
  isMetal = false,
  peerData = null,
  pipSize = 0.0001,
  spread = 0.0001,
  includeArchive = false,
  rr = 1.5,
} = {}) {
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds);
  if (closed.length < 45) return { match: null, ready: false };

  const isSilver = pair === 'XAG/USD';
  const peerClosed = Array.isArray(peerData)
    ? peerData.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds)
    : [];
  const hasPeer = peerClosed.length >= 35;
  const { adx } = computeSmcAtrAndAdx(closed);

  let route;
  if (isMetal) {
    const orbRes = backtestAsianOrbStrategy(closed, { isMetal: true, pipSize, spread, killzoneOnly: true, rr });
    const smtRes = hasPeer ? backtestSmtDivergenceStrategy(closed, peerClosed, { isMetal: true, pipSize, spread, killzoneOnly: true, rr }) : { trades: [] };
    const zwrRes = backtestZoneRejectionStrategy(closed, { isMetal: true, pipSize, spread, killzoneOnly: true, rr });
    route = evaluateAdaptiveRoutingAt(closed.at(-1).time, {
      isMetal: true,
      isSilver,
      hasPeer,
      lookbackTrades: 4,
      circuitBreaker: true,
      adxHint: adx[closed.length - 1],
      orbTrades: orbRes.trades,
      smtTrades: smtRes.trades,
      zwrTrades: zwrRes.trades,
    });
  } else {
    const smcRes = backtestSmcStrategy(closed, { pipSize, spread, killzoneOnly: true, rr });
    const st3Res = backtestTripleStStrategy(closed, { pipSize, spread, killzoneOnly: true, rr });
    const donRes = backtestDonchianCompressionStrategy(closed, { isMetal: false, pipSize, spread, killzoneOnly: true, rr });
    route = evaluateAdaptiveRoutingAt(closed.at(-1).time, {
      isMetal: false,
      lookbackTrades: 4,
      circuitBreaker: true,
      adxHint: adx[closed.length - 1],
      smcTrades: smcRes.trades,
      st3Trades: st3Res.trades,
      donTrades: donRes.trades,
    });
  }

  if (route.circuitBroken) return { match: null, ready: true };

  let chosenKey = route.chosenKey;
  let chosenShort = route.chosenShort;
  let sub;
  if (chosenKey === 'orb') {
    sub = pickPreferredAdaptiveSubMatch(
      scanFreshAsianOrbBull(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal: true, includeArchive, rr }),
      scanFreshAsianOrbBear(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal: true, includeArchive, rr }),
    );
  } else if (chosenKey === 'smt') {
    sub = pickPreferredAdaptiveSubMatch(
      scanFreshSmtBull(data, stepSeconds, nowSeconds, isClosedSlot, { peerData, isMetal: true, includeArchive, rr }),
      scanFreshSmtBear(data, stepSeconds, nowSeconds, isClosedSlot, { peerData, isMetal: true, includeArchive, rr }),
    );
  } else if (chosenKey === 'zwr') {
    sub = pickPreferredAdaptiveSubMatch(
      scanFreshZoneRejectBull(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal: true, includeArchive, rr }),
      scanFreshZoneRejectBear(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal: true, includeArchive, rr }),
    );
  } else if (chosenKey === 'don') {
    sub = pickPreferredAdaptiveSubMatch(
      scanFreshDonchianBull(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal, includeArchive, rr }),
      scanFreshDonchianBear(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal, includeArchive, rr }),
    );
  } else if (chosenKey === 'st3') {
    sub = pickPreferredAdaptiveSubMatch(
      scanFreshTripleStBull(data, stepSeconds, nowSeconds, isClosedSlot, { includeArchive, rr }),
      scanFreshTripleStBear(data, stepSeconds, nowSeconds, isClosedSlot, { includeArchive, rr }),
    );
  } else {
    sub = pickPreferredAdaptiveSubMatch(
      scanFreshSmcBull(data, stepSeconds, nowSeconds, isClosedSlot, { includeArchive, rr }),
      scanFreshSmcBear(data, stepSeconds, nowSeconds, isClosedSlot, { includeArchive, rr }),
    );
  }

  // For precious metals, also check Option 1 (SMC) & Option 6 (Donchian) when primary metal route has no actionable setup
  const isSubActionable = sub?.match && (sub.match.signalStatus === 'pending' || sub.match.signalStatus === 'fresh-entry');
  if (isMetal && !isSubActionable) {
    const smcSub = pickPreferredAdaptiveSubMatch(
      scanFreshSmcBull(data, stepSeconds, nowSeconds, isClosedSlot, { includeArchive, rr }),
      scanFreshSmcBear(data, stepSeconds, nowSeconds, isClosedSlot, { includeArchive, rr }),
    );
    const donSub = pickPreferredAdaptiveSubMatch(
      scanFreshDonchianBull(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal: true, includeArchive, rr }),
      scanFreshDonchianBear(data, stepSeconds, nowSeconds, isClosedSlot, { isMetal: true, includeArchive, rr }),
    );
    const metalExtra = pickPreferredAdaptiveSubMatch(smcSub, donSub);
    if (metalExtra?.match && (metalExtra.match.signalStatus === 'pending' || metalExtra.match.signalStatus === 'fresh-entry')) {
      sub = metalExtra;
      chosenKey = metalExtra.match.kind.startsWith('don-') ? 'don' : 'smc';
      chosenShort = chosenKey === 'don' ? '唐奇安' : 'SMC';
    }
  }

  if (!sub.match) return { match: null, ready: sub.ready };
  const dirWord = sub.match.smcPlan?.dir === 'sell' ? '做空' : '做多';
  return {
    ready: true,
    match: {
      ...sub.match,
      routedKey: chosenKey,
      stageLabel: `${chosenShort}${dirWord} · ${sub.match.stageLabel}`,
    },
  };
}





// ============================================================================
// 市價進出策略群（方案七～十二，來自 GitHub 開源 5 分盤市價策略）
// ============================================================================

function mktCalcEma(src, period) {
  const k = 2 / (period + 1);
  const out = new Array(src.length);
  let v = src[0];
  for (let i = 0; i < src.length; i++) {
    v = i ? src[i] * k + v * (1 - k) : src[i];
    out[i] = v;
  }
  return out;
}

function mktCalcSma(src, period) {
  const out = new Array(src.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < src.length; i++) {
    sum += src[i];
    if (i >= period) sum -= src[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function mktCalcStdev(src, period, mean) {
  const out = new Array(src.length).fill(NaN);
  for (let i = period - 1; i < src.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = src[j] - mean[i];
      sum += d * d;
    }
    out[i] = Math.sqrt(sum / period);
  }
  return out;
}

function mktCalcAtr(bars, period = 14) {
  const out = new Array(bars.length);
  let v = bars[0].high - bars[0].low;
  out[0] = v;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
    v = (v * (period - 1) + tr) / period;
    out[i] = v;
  }
  return out;
}

function mktCalcRsi(closes, period) {
  const out = new Array(closes.length).fill(50);
  let g = 0;
  let l = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const up = Math.max(d, 0);
    const dn = Math.max(-d, 0);
    if (i <= period) {
      g += up / period;
      l += dn / period;
    } else {
      g = (g * (period - 1) + up) / period;
      l = (l * (period - 1) + dn) / period;
    }
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

function mktCalcAdx(bars, period = 14) {
  const out = new Array(bars.length).fill(0);
  let trS = 0;
  let pS = 0;
  let mS = 0;
  let adxV = 0;
  for (let i = 1; i < bars.length; i++) {
    const up = bars[i].high - bars[i - 1].high;
    const dn = bars[i - 1].low - bars[i].low;
    const pDM = up > dn && up > 0 ? up : 0;
    const mDM = dn > up && dn > 0 ? dn : 0;
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
    if (i <= period) {
      trS += tr;
      pS += pDM;
      mS += mDM;
    } else {
      trS = trS - trS / period + tr;
      pS = pS - pS / period + pDM;
      mS = mS - mS / period + mDM;
    }
    if (i >= period && trS > 0) {
      const pDI = (100 * pS) / trS;
      const mDI = (100 * mS) / trS;
      const dx = pDI + mDI > 0 ? (100 * Math.abs(pDI - mDI)) / (pDI + mDI) : 0;
      adxV = i === period ? dx : (adxV * (period - 1) + dx) / period;
      out[i] = adxV;
    }
  }
  return out;
}

function buildMarketIndicators(bars) {
  const c = bars.map((b) => b.close);
  const rsi20 = mktCalcRsi(c, 20);
  const bbm = mktCalcSma(c, 20);
  return {
    c,
    atr: mktCalcAtr(bars, 14),
    adx: mktCalcAdx(bars, 14),
    e4: mktCalcEma(c, 4),
    e8: mktCalcEma(c, 8),
    e10: mktCalcEma(c, 10),
    e14: mktCalcEma(c, 14),
    e15: mktCalcEma(c, 15),
    e18: mktCalcEma(c, 18),
    e19: mktCalcEma(c, 19),
    e20: mktCalcEma(c, 20),
    e21: mktCalcEma(c, 21),
    e24: mktCalcEma(c, 24),
    e25: mktCalcEma(c, 25),
    e50: mktCalcEma(c, 50),
    e60: mktCalcEma(c, 60),
    e100: mktCalcEma(c, 100),
    e200: mktCalcEma(c, 200),
    rsi2: mktCalcRsi(c, 2),
    rsi20ma: mktCalcSma(rsi20, 5),
    bbm,
    bbs: mktCalcStdev(c, 20, bbm),
  };
}

function mktIsLiquidHour(timeSec) {
  const h = new Date(timeSec * 1000).getUTCHours();
  return h >= 7 && h < 21;
}

const marketSignalRules = {
  // 方案七：Pullback Window Breakout (ilahuerta-IA)
  pullbackWindow: {
    liquidOnly: true,
    eval(bars, I, i) {
      if (i < 25 || I.adx[i] < 18 || !(I.atr[i] > 0)) return null;
      const bull = I.e8[i] > I.e14[i] && I.e14[i] > I.e18[i] && I.e18[i] > I.e24[i];
      const bear = I.e8[i] < I.e14[i] && I.e14[i] < I.e18[i] && I.e18[i] < I.e24[i];
      if (bull && bars[i - 1].close < bars[i - 1].open && bars[i].close > bars[i - 1].high && bars[i].close > bars[i].open) {
        return { dir: 1, riskDist: 2.0 * I.atr[i] };
      }
      if (bear && bars[i - 1].close > bars[i - 1].open && bars[i].close < bars[i - 1].low && bars[i].close < bars[i].open) {
        return { dir: -1, riskDist: 2.0 * I.atr[i] };
      }
      return null;
    },
  },
  // 方案八：TrendPull EMA21 回踩破前K (FX-Signal-Desk)
  trendPull: {
    liquidOnly: true,
    eval(bars, I, i) {
      if (i < 200 || !(I.atr[i] > 0)) return null;
      const up = I.e50[i] > I.e200[i] && I.c[i] > I.e50[i];
      const dn = I.e50[i] < I.e200[i] && I.c[i] < I.e50[i];
      if (up && bars[i - 1].low <= I.e21[i - 1] * 1.0005 && bars[i].close > bars[i - 1].high) {
        return { dir: 1, riskDist: 1.5 * I.atr[i] };
      }
      if (dn && bars[i - 1].high >= I.e21[i - 1] * 0.9995 && bars[i].close < bars[i - 1].low) {
        return { dir: -1, riskDist: 1.5 * I.atr[i] };
      }
      return null;
    },
  },
  // 方案九：EMA 20/60/100 趨勢交叉＋ADX (FX-Signal-Desk)
  emaCross: {
    liquidOnly: true,
    eval(bars, I, i) {
      if (i < 100 || I.adx[i] < 20 || !(I.atr[i] > 0)) return null;
      const up = I.e20[i] > I.e60[i] && I.e20[i - 1] <= I.e60[i - 1] && I.c[i] > I.e100[i];
      const dn = I.e20[i] < I.e60[i] && I.e20[i - 1] >= I.e60[i - 1] && I.c[i] < I.e100[i];
      if (up) return { dir: 1, riskDist: 1.8 * I.atr[i] };
      if (dn) return { dir: -1, riskDist: 1.8 * I.atr[i] };
      return null;
    },
  },
  // 方案十：Connors RSI(2) 順勢回歸 (FX-Signal-Desk)
  rsi2: {
    liquidOnly: true,
    eval(bars, I, i) {
      if (i < 200 || !(I.atr[i] > 0)) return null;
      if (I.c[i] > I.e200[i] && I.rsi2[i] < 10) return { dir: 1, riskDist: 1.5 * I.atr[i] };
      if (I.c[i] < I.e200[i] && I.rsi2[i] > 90) return { dir: -1, riskDist: 1.5 * I.atr[i] };
      return null;
    },
  },
  // 方案十一：Reverse RSI＋EMA 彩帶 (handiko)
  reverseRsi: {
    liquidOnly: false,
    eval(bars, I, i) {
      if (i < 30 || !Number.isFinite(I.rsi20ma[i - 1]) || !Number.isFinite(I.rsi20ma[i]) || !(I.atr[i] > 0)) return null;
      const crossDn = I.rsi20ma[i] < 49 && I.rsi20ma[i - 1] >= 49;
      const crossUp = I.rsi20ma[i] > 55 && I.rsi20ma[i - 1] <= 55;
      const ribBear = I.c[i] < I.e4[i] && I.e4[i] < I.e10[i] && I.e10[i] < I.e15[i] && I.e15[i] < I.e19[i] && I.e19[i] < I.e25[i];
      const ribBull = I.c[i] > I.e4[i] && I.e4[i] > I.e10[i] && I.e10[i] > I.e15[i] && I.e15[i] > I.e19[i] && I.e19[i] > I.e25[i];
      if (crossDn && ribBear) return { dir: 1, riskDist: 2.0 * I.atr[i] };
      if (crossUp && ribBull) return { dir: -1, riskDist: 2.0 * I.atr[i] };
      return null;
    },
  },
  // 方案十二：布林(20,2) 盤整回歸＋ADX<20 (FX-Signal-Desk)
  bbReversion: {
    liquidOnly: true,
    eval(bars, I, i) {
      if (i < 25 || I.adx[i] >= 20 || !Number.isFinite(I.bbm[i]) || !Number.isFinite(I.bbs[i - 1]) || !(I.atr[i] > 0)) return null;
      const lo1 = I.bbm[i - 1] - 2 * I.bbs[i - 1];
      const hi1 = I.bbm[i - 1] + 2 * I.bbs[i - 1];
      const lo2 = I.bbm[i] - 2 * I.bbs[i];
      const hi2 = I.bbm[i] + 2 * I.bbs[i];
      if (bars[i - 1].low < lo1 && bars[i].close > lo2 && bars[i].close < I.bbm[i]) {
        return { dir: 1, riskDist: 1.5 * I.atr[i] };
      }
      if (bars[i - 1].high > hi1 && bars[i].close < hi2 && bars[i].close > I.bbm[i]) {
        return { dir: -1, riskDist: 1.5 * I.atr[i] };
      }
      return null;
    },
  },
};

function backtestMarketRuleStrategy(data, ruleKey, {
  rr = 1.5,
  pipSize = 0.0001,
  spread = proTradeCost(pipSize),
  killzoneOnly = true,
  maxHoldBars = 72,
  barStepSeconds = 300,
} = {}) {
  const bars = Array.isArray(data) ? data : [];
  if (bars.length < 220) return { trades: [], openPosition: null };
  const rule = marketSignalRules[ruleKey];
  if (!rule) return { trades: [], openPosition: null };
  const maxGap = Math.max(1800, barStepSeconds);
  const I = buildMarketIndicators(bars);
  const trades = [];
  let openPosition = null;
  let i = 205;

  while (i < bars.length - 1) {
    if (killzoneOnly && rule.liquidOnly && !mktIsLiquidHour(bars[i].time)) {
      i++;
      continue;
    }
    const sig = rule.eval(bars, I, i);
    if (!sig || !(sig.riskDist > spread * 1.5)) {
      i++;
      continue;
    }
    const e = i + 1;
    if (bars[e].time - bars[i].time > maxGap) {
      i++;
      continue;
    }
    const entry = bars[e].open;
    const dir = sig.dir;
    const riskDist = sig.riskDist;
    const sl = entry - dir * riskDist;
    const tp = entry + dir * riskDist * rr;
    let exitPrice = null;
    let exitBarIdx = null;
    const endIdx = Math.min(bars.length - 1, e + maxHoldBars);

    for (let j = e; j <= endIdx; j++) {
      const b = bars[j];
      if (j > e && b.time - bars[j - 1].time > maxGap) {
        exitPrice = bars[j - 1].close;
        exitBarIdx = j - 1;
        break;
      }
      const hitSl = dir > 0 ? b.low <= sl : b.high >= sl;
      const hitTp = dir > 0 ? b.high >= tp : b.low <= tp;
      if (hitSl) {
        exitPrice = dir > 0 ? Math.min(sl, b.open) : Math.max(sl, b.open);
        exitBarIdx = j;
        break;
      }
      if (hitTp) {
        exitPrice = tp;
        exitBarIdx = j;
        break;
      }
    }

    if (exitPrice === null) {
      if (e + maxHoldBars < bars.length) {
        exitBarIdx = endIdx;
        exitPrice = bars[endIdx].close;
      } else {
        openPosition = {
          dir: dir > 0 ? 'buy' : 'sell',
          entry,
          sl,
          tp,
          riskDist,
          formedTime: bars[i].time,
          entryTime: bars[e].time,
          fillTime: bars[e].time,
        };
        break;
      }
    }

    const netMove = dir * (exitPrice - entry) - spread;
    trades.push({
      dir: dir > 0 ? 'buy' : 'sell',
      entry,
      exit: exitPrice,
      sl,
      tp,
      riskDist,
      rMultiple: netMove / riskDist,
      formedTime: bars[i].time,
      entryTime: bars[e].time,
      exitTime: bars[exitBarIdx].time,
    });
    i = exitBarIdx + 1;
  }

  return { trades, openPosition };
}

function backtestMarketPullbackWindowStrategy(data, opts) { return backtestMarketRuleStrategy(data, 'pullbackWindow', opts); }
function backtestMarketTrendPullStrategy(data, opts) { return backtestMarketRuleStrategy(data, 'trendPull', opts); }
function backtestMarketEmaCrossStrategy(data, opts) { return backtestMarketRuleStrategy(data, 'emaCross', opts); }
function backtestMarketRsi2Strategy(data, opts) { return backtestMarketRuleStrategy(data, 'rsi2', opts); }
function backtestMarketReverseRsiStrategy(data, opts) { return backtestMarketRuleStrategy(data, 'reverseRsi', opts); }
function backtestMarketBbReversionStrategy(data, opts) { return backtestMarketRuleStrategy(data, 'bbReversion', opts); }

function scanFreshMarketSetup(data, stepSeconds, nowSeconds, isClosedSlot, dir, ruleKey, {
  kind,
  rr = 1.5,
  label,
  includeArchive = false,
} = {}) {
  const closed = data.filter(({ time }) => Number.isFinite(time) && time + stepSeconds <= nowSeconds);
  if (closed.length < 210) return { match: null, ready: false };
  const bars = closed.slice(-260);
  const latest = bars.at(-1);
  const maxFreshLag = (stepSeconds >= 3_600 ? 2 : 3) * stepSeconds;
  if (nowSeconds - (latest.time + stepSeconds) > maxFreshLag) {
    return { match: null, ready: false };
  }
  const rule = marketSignalRules[ruleKey];
  if (!rule) return { match: null, ready: true };
  const openBars = extractOpenBarsAfter(data, latest.time);
  const I = buildMarketIndicators(bars);
  const last = bars.length - 1;
  let bestTracking = null;
  let bestExpired = null;

  for (let i = last; i >= Math.max(205, last - 8); i--) {
    if (stepSeconds <= 900 && rule.liquidOnly && !mktIsLiquidHour(bars[i].time)) continue;
    const sig = rule.eval(bars, I, i);
    if (!sig || sig.dir !== dir) continue;
    const entry = bars[i].close;
    const riskDist = sig.riskDist;
    const slPrice = entry - dir * riskDist;
    const tpPrice = entry + dir * riskDist * rr;
    const formedAt = bars[i].time + stepSeconds;
    const expiresAt = formedAt + 2 * stepSeconds;
    const subsequent = [...bars.slice(i + 1), ...openBars];
    let hitSl = false;
    let hitTp = false;
    let invalidAt = null;
    for (const b of subsequent) {
      if (dir > 0 ? b.low <= slPrice : b.high >= slPrice) { hitSl = true; invalidAt = b.time; break; }
      if (dir > 0 ? b.high >= tpPrice : b.low <= tpPrice) { hitTp = true; invalidAt = b.time; break; }
    }
    const lastBar = openBars.at(-1) ?? latest;
    const lastPrice = lastBar.close;
    const barsAgo = last - i;
    const ranAway = (lastPrice - entry) * dir > riskDist * 0.55;
    let status = 'fresh-entry';
    let invalidReason = '';
    if (hitSl) { status = 'expired'; invalidReason = '已觸及停損 SL'; }
    else if (hitTp) { status = 'expired'; invalidReason = '已達停利 TP'; }
    else if (barsAgo > 1 || ranAway) { status = 'tracking'; }

    const isActionable = status === 'fresh-entry';
    const stageLabel = isActionable
      ? `⚡市價進場 · ${label}`
      : (status === 'tracking' ? `⚡市價追蹤中 · ${label}` : `已結束 · ${invalidReason}`);
    const candidate = {
      kind,
      stage: isActionable ? 'M1' : (status === 'tracking' ? 'M2' : 'MX'),
      stageLabel,
      signalStatus: status,
      setupFormedAt: formedAt,
      expiresAt,
      expireBars: 2,
      touchedAt: formedAt,
      invalidAt,
      invalidReason,
      lastPrice,
      upper: Math.max(entry, tpPrice),
      lower: Math.min(entry, slPrice),
      entry,
      sl: slPrice,
      target: tpPrice,
      rr,
      formedAt,
      smcPlan: {
        dir: dir === 1 ? 'buy' : 'sell',
        entry,
        sl: slPrice,
        tp: tpPrice,
        riskDist,
        rr,
        orderType: 'market',
      },
      channel: {
        startTime: bars[Math.max(0, i - 3)].time,
        endTime: lastBar.time,
        upper: Math.max(bars[i].high, entry),
        lower: Math.min(bars[i].low, entry),
      },
      guideLines: [
        { price: entry, title: isActionable ? '⚡市價進場參考' : '市價原進場位', color: '#245bc0' },
        { price: slPrice, title: 'ATR 保護停損 SL', color: '#b53247' },
        { price: tpPrice, title: `${rr}R 停利 TP`, color: '#087a67' },
      ],
    };
    if (isActionable) return { ready: true, match: candidate };
    if (includeArchive) {
      if (status === 'tracking' && !bestTracking) bestTracking = candidate;
      else if (status === 'expired' && !bestExpired) bestExpired = candidate;
    }
  }
  return { ready: true, match: bestTracking ?? bestExpired ?? null };
}

function scanFreshMarketPullbackBull(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, 1, 'pullbackWindow', { kind: 'mpb-bull', label: '回踩突破做多', ...o }); }
function scanFreshMarketPullbackBear(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, -1, 'pullbackWindow', { kind: 'mpb-bear', label: '回踩突破做空', ...o }); }
function scanFreshMarketTrendPullBull(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, 1, 'trendPull', { kind: 'mtp-bull', label: 'EMA21 回踩做多', ...o }); }
function scanFreshMarketTrendPullBear(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, -1, 'trendPull', { kind: 'mtp-bear', label: 'EMA21 回踩做空', ...o }); }
function scanFreshMarketEmaCrossBull(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, 1, 'emaCross', { kind: 'mec-bull', label: '三均線交叉做多', ...o }); }
function scanFreshMarketEmaCrossBear(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, -1, 'emaCross', { kind: 'mec-bear', label: '三均線交叉做空', ...o }); }
function scanFreshMarketRsi2Bull(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, 1, 'rsi2', { kind: 'mr2-bull', label: 'RSI2 回歸做多', ...o }); }
function scanFreshMarketRsi2Bear(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, -1, 'rsi2', { kind: 'mr2-bear', label: 'RSI2 回歸做空', ...o }); }
function scanFreshMarketReverseRsiBull(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, 1, 'reverseRsi', { kind: 'mrr-bull', label: '反轉 RSI 做多', ...o }); }
function scanFreshMarketReverseRsiBear(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, -1, 'reverseRsi', { kind: 'mrr-bear', label: '反轉 RSI 做空', ...o }); }
function scanFreshMarketBbReversionBull(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, 1, 'bbReversion', { kind: 'mbb-bull', label: '布林盤整做多', ...o }); }
function scanFreshMarketBbReversionBear(d, s, n, c, o = {}) { return scanFreshMarketSetup(d, s, n, c, -1, 'bbReversion', { kind: 'mbb-bear', label: '布林盤整做空', ...o }); }
