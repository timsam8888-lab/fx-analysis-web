'use strict';

const rotationStrategyLabels = ['', '一 · SMC', '二 · 亞盤 ORB', '三 · 三重 ST', '四 · SMT', '五 · 長影線', '六 · 唐奇安'];
const stratKindsById = {
  1: ['smc-bull', 'smc-bear'],
  2: ['orb-bull', 'orb-bear'],
  3: ['st3-bull', 'st3-bear'],
  4: ['smt-bull', 'smt-bear'],
  5: ['zwr-bull', 'zwr-bear'],
  6: ['don-bull', 'don-bear'],
};
function computeDailyRotation(snap, listedPairs, style = 'steady', {
  maxPerPair = 1, minWinRate = 0, rankByWinRate = false, rejectNegativeWindows = false, pinMetalOrb = false,
} = {}) {
  if (!snap && !pinMetalOrb) return null;
  const primary = [];
  const watch = [];
  const avoid = [];
  const required = [];
  const byPair = new Map();
  const plan = { cutoff: snap?.cutoff ?? null, style, primary, watch, avoid, required, byPair };
  const pairs = new Set(listedPairs);
  if (pinMetalOrb) {
    const windows = snap?.byRr?.['1.5'] ?? (snap?.settings?.rr === 1.5 ? snap.windows : null);
    for (const pair of ['XAU/USD', 'XAG/USD']) {
      if (!pairs.has(pair)) continue;
      const w72 = windows?.['72']?.[pair]?.[2];
      const w24 = windows?.['24']?.[pair]?.[2];
      const job = {
        pair, isMetal: true, stratId: 2, stratLabel: '方案' + rotationStrategyLabels[2],
        bullKind: stratKindsById[2][0], bearKind: stratKindsById[2][1],
        rr: 1.5, tier: 'required',
        closed72: w72?.closed ?? 0,
        wr72: w72?.closed ? (100 * w72.wins) / w72.closed : null,
        netR72: w72?.netR,
        closed24: w24?.closed ?? 0, netR24: w24?.netR,
      };
      required.push(job);
      byPair.set(pair, job);
    }
  }
  if (!snap) return plan;
  const requiredPairs = new Set(required.map(job => job.pair));
  const styleConfig = {
    steady: {
      primaryRrs: ['1', '1.3', '1.5'],
      fallbackRrs: ['2'],
      minWr: { 1: 55, 1.3: 50, 1.5: 45, 2: 50, 3: 40 },
      wrWeight: 0.04,
    },
    balanced: {
      primaryRrs: ['1', '1.3', '1.5', '1.7', '2', '3'],
      fallbackRrs: [],
      minWr: { 1: 55, 1.3: 50, 1.5: 45, 2: 38, 3: 30 },
      wrWeight: 0.02,
    },
    aggressive: {
      primaryRrs: ['2', '3'],
      fallbackRrs: ['1.3', '1.5'],
      minWr: { 1: 55, 1.3: 50, 1.5: 45, 2: 35, 3: 28 },
      wrWeight: 0.005,
    },
  };
  const cfg = styleConfig[style] || styleConfig.steady;
  const availableRrs = snap.byRr ? Object.keys(snap.byRr) : [String(snap.settings?.rr ?? 1.5)];
  const primaryPool = rankByWinRate ? availableRrs : cfg.primaryRrs.filter(r => availableRrs.includes(r));
  const fallbackPool = rankByWinRate ? [] : cfg.fallbackRrs.filter(r => availableRrs.includes(r));
  const preferredRatio = candidate => Number(cfg.primaryRrs.includes(String(candidate.rr)));
  const byWinRate = (a, b) => b.wr72 - a.wr72 || b.netR72 - a.netR72 || b.closed72 - a.closed72
    || preferredRatio(b) - preferredRatio(a) || b.score - a.score;

  const evalCandidate = (pair, stratId, rrKey, isFallbackRr) => {
    const winMap = snap.byRr?.[rrKey] || (rrKey === String(snap.settings?.rr ?? 1.5) ? snap.windows : null);
    const w72 = winMap?.['72']?.[pair]?.[stratId];
    if (!w72 || !w72.closed) return null;
    const w48 = winMap?.['48']?.[pair]?.[stratId];
    const w24 = winMap?.['24']?.[pair]?.[stratId];
    const wr72 = (100 * w72.wins) / w72.closed;
    const netR72 = Number.isFinite(w72.netR) ? w72.netR : (w72.net > 0 ? 1 : -1);
    const netR48 = Number.isFinite(w48?.netR) ? w48.netR : 0;
    const netR24 = Number.isFinite(w24?.netR) ? w24.netR : 0;
    const minWr = Math.max(minWinRate, cfg.minWr[rrKey] ?? 40);
    if (netR72 <= 0 || !Number.isFinite(wr72) || wr72 < minWr || netR24 < -0.5) return null;
    if (rejectNegativeWindows && (
      !Number.isFinite(w72.netR) || netR24 < 0 || netR48 < 0
      || (w24?.closed && !Number.isFinite(w24.netR))
      || (w48?.closed && !Number.isFinite(w48.netR))
    )) return null;
    const weightedR = 0.50 * netR24 + 0.30 * netR48 + 0.20 * netR72;
    const score = weightedR + (wr72 - 48) * cfg.wrWeight + Math.min(w72.closed, 5) * 0.12 - (isFallbackRr ? 0.4 : 0);
    const isStrongPrimary = !isFallbackRr && w72.closed >= 2 && weightedR > 0;
    return {
      pair,
      isMetal: pair.startsWith('XA'),
      stratId,
      stratLabel: '方案' + rotationStrategyLabels[stratId],
      bullKind: stratKindsById[stratId][0],
      bearKind: stratKindsById[stratId][1],
      rr: Number(rrKey),
      closed72: w72.closed,
      wins72: w72.wins,
      wr72,
      net72: w72.net,
      netR72,
      closed24: w24?.closed ?? 0,
      netR24,
      weightedR,
      score,
      tier: isStrongPrimary ? 'primary' : 'watch',
      reason: isStrongPrimary
        ? '72h正期望＋近期延續'
        : (isFallbackRr ? '高盈虧比備選' : (w72.closed < 2 ? '樣本僅1筆' : '動能偏平')),
    };
  };

  for (const pair of pairs) {
    const regular = [];
    const fallback = [];

    for (let stratId = 1; stratId <= 6; stratId++) {
      if (stratId === 2 && requiredPairs.has(pair)) continue;
      for (const rrKey of primaryPool) {
        const cand = evalCandidate(pair, stratId, rrKey, false);
        if (cand) regular.push(cand);
      }
      for (const rrKey of fallbackPool) {
        const cand = evalCandidate(pair, stratId, rrKey, true);
        if (cand) fallback.push(cand);
      }
    }
    const byScore = (a, b) => b.score - a.score;
    regular.sort(rankByWinRate ? byWinRate : (a, b) => Number(b.tier === 'primary') - Number(a.tier === 'primary') || byScore(a, b));
    fallback.sort(byScore);
    const usedStrategies = new Set();
    for (const candidate of [...regular, ...fallback]) {
      if (usedStrategies.size >= maxPerPair) break;
      if (usedStrategies.has(candidate.stratId)) continue;
      if (!usedStrategies.size) byPair.set(pair, candidate);
      usedStrategies.add(candidate.stratId);
      (candidate.tier === 'primary' ? primary : watch).push(candidate);
    }

    if (!usedStrategies.size && !requiredPairs.has(pair)) {
      const avoidItem = { pair, tier: 'avoid', reason: '沒有達到勝率與淨 R 門檻的方案' };
      byPair.set(pair, avoidItem);
      avoid.push(avoidItem);
    }
  }

  const rank = rankByWinRate ? byWinRate : (a, b) => b.score - a.score || b.wr72 - a.wr72;
  primary.sort(rank);
  watch.sort(rank);
  return plan;
}
