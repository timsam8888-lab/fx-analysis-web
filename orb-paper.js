'use strict';

function createOrbPaper({ spread, digits, distance, nominal = 50 }) {
  const deals = [];
  const log = [];
  const seen = new Set();
  const waiting = new Map();
  let pending = null;
  let position = null;
  let lastTime = -Infinity;
  const scale = 10 ** digits;

  function record(time, text) {
    log.unshift({ time, text });
    if (log.length > 100) log.pop();
  }

  function advance(bar, findSignals) {
    if (bar.time <= lastTime) return;
    lastTime = bar.time;
    const ask = spread / 2;
    const bid = -ask;
    for (const [key, expiresAt] of waiting) {
      if (bar.time + 300 < expiresAt) continue;
      record(expiresAt, '跳過訊號 · 到期前未達券商掛單距離');
      waiting.delete(key);
      seen.add(key);
    }
    if (pending && bar.time >= pending.expiresAt) {
      record(bar.time, '限價單到期撤銷');
      pending = null;
    }
    if (pending && (pending.buy ? bar.low + ask <= pending.entry : bar.high + bid >= pending.entry)) {
      position = { ...pending, filledAt: bar.time };
      pending = null;
      record(bar.time, `模擬成交 ${position.entry.toFixed(digits)}`);
    }
    if (position) {
      const { buy, sl, tp, entry, filledAt } = position;
      const offset = buy ? bid : ask;
      const hitStop = buy ? bar.low + offset <= sl : bar.high + offset >= sl;
      const hitTarget = buy ? bar.high + offset >= tp : bar.low + offset <= tp;
      if (hitStop || (hitTarget && filledAt < bar.time)) {
        const exit = hitStop
          ? (buy ? Math.min(sl, bar.open + offset) : Math.max(sl, bar.open + offset))
          : tp;
        const move = (exit - entry) * (buy ? 1 : -1);
        deals.push(nominal * move / entry);
        record(bar.time, `${hitStop ? '停損' : '停利'} ${exit.toFixed(digits)} · ${deals.at(-1).toFixed(2)}u`);
        position = null;
      }
    }
    if (pending || position) return;

    for (const signal of findSignals()) {
      const plan = signal.smcPlan;
      const asOf = bar.time + 300;
      if (!plan || signal.signalStatus !== 'pending' || signal.expiresAt <= asOf) continue;
      const key = `${signal.setupFormedAt}:${plan.dir}`;
      if (seen.has(key)) continue;
      const buy = plan.dir === 'buy';
      const base = Number(plan.entry.toFixed(digits));
      const sl = Number(plan.sl.toFixed(digits));
      const tp = Number(plan.tp.toFixed(digits));
      const band = calculateEntryBand(base, sl, tp, spread, buy, digits) ?? { low: base, high: base };
      const quote = (bar.close + (buy ? ask : bid) + (buy ? -distance : distance)) * scale;
      const boundary = (buy ? Math.floor(quote + 1e-7) : Math.ceil(quote - 1e-7)) / scale;
      const entry = buy ? Math.min(band.high, boundary) : Math.max(band.low, boundary);
      if (entry < band.low || entry > band.high) {
        if (!waiting.has(key)) record(asOf, `掛單距離受限 · 基準價 ${base.toFixed(digits)}`);
        waiting.set(key, signal.expiresAt);
        continue;
      }
      const direction = buy ? 1 : -1;
      if ((entry - sl) * direction <= 0 || (tp - entry) * direction <= spread) continue;
      seen.add(key);
      waiting.delete(key);
      pending = { buy, entry, sl, tp, expiresAt: signal.expiresAt };
      record(asOf, `${buy ? '做多' : '做空'}掛單 ${entry.toFixed(digits)} · SL ${sl.toFixed(digits)} · TP ${tp.toFixed(digits)}`);
      break;
    }
  }

  return { advance, log, deals, get status() { return position ? '持倉' : (pending ? '等待觸價' : '尋找訊號'); } };
}
