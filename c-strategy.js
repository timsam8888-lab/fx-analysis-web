'use strict';

const cWaitBars = 12;

function collectCSignals(data, stepSeconds, nowSeconds, isClosedSlot) {
  const signals = [];
  let setup;
  let lastFormation = -Infinity;

  for (let i = 11; i < data.length; i++) {
    const bar = data[i];
    const closedAt = bar.time + stepSeconds;
    if (!Number.isFinite(bar.time) || closedAt > nowSeconds) break;

    if (setup) {
      const { upper, lower, breakoutAt } = setup;
      const deadline = (breakoutAt ?? setup.formedAt) + cWaitBars * stepSeconds;
      if (closedAt > deadline || bar.close < lower) {
        setup = undefined;
      } else if (breakoutAt == null) {
        if (bar.close > upper && bar.close > bar.open) setup.breakoutAt = closedAt;
      } else if (bar.close <= upper) {
        setup = undefined;
      } else {
        const tolerance = (upper - lower) * 0.15;
        if (bar.low >= upper - tolerance && bar.low <= upper + tolerance) {
          signals.push({ upper, lower, retestLow: bar.low, confirmedAt: closedAt, index: i });
          setup = undefined;
        }
      }
    }

    if (!setup) {
      const recent = data.slice(Math.max(0, i - 35), i + 1);
      const { match } = scanFreshConsolidation(recent, stepSeconds, closedAt, isClosedSlot);
      if (match && match.formedAt > lastFormation) {
        lastFormation = match.formedAt;
        setup = { ...match };
      }
    }
  }
  return signals;
}

function cStopPrice(signal, pipSize) {
  return Math.min(signal.retestLow, signal.upper) - pipSize;
}

function cBreakoutPrice(high, quotePrecision) {
  const scale = 10 ** quotePrecision;
  const nearest = Math.round(high * scale);
  return nearest / scale > high ? nearest / scale : (nearest + 1) / scale;
}

function scanFreshCConfirmation(data, stepSeconds, nowSeconds, isClosedSlot) {
  const { ready } = scanFreshConsolidation(data, stepSeconds, nowSeconds, isClosedSlot);
  if (!ready) return { match: null, ready };

  const latest = data.filter(({ time }) => time + stepSeconds <= nowSeconds).at(-1);
  const signal = collectCSignals(data, stepSeconds, nowSeconds, isClosedSlot).at(-1);
  const match = signal?.confirmedAt === latest.time + stepSeconds ? signal : null;
  return { match, ready };
}
