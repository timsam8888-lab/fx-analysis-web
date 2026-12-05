'use strict';

const rotationStrategyLabels = [
  '',
  '一 · SMC', '二 · 亞盤 ORB', '三 · 三重 ST', '四 · SMT', '五 · 長影線', '六 · 唐奇安',
  '七 · 回踩突破', '八 · EMA21 回踩', '九 · 三均線交叉', '十 · RSI2 回歸', '十一 · 反轉 RSI', '十二 · 布林盤整',
];
const strategyGroups = Object.freeze({
  limit: [1, 2, 3, 4, 5, 6],
  market: [7, 8, 9, 10, 11, 12],
  all: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
});
const stratKindsById = {
  1: ['smc-bull', 'smc-bear'],
  2: ['orb-bull', 'orb-bear'],
  3: ['st3-bull', 'st3-bear'],
  4: ['smt-bull', 'smt-bear'],
  5: ['zwr-bull', 'zwr-bear'],
  6: ['don-bull', 'don-bear'],
  7: ['mpb-bull', 'mpb-bear'],
  8: ['mtp-bull', 'mtp-bear'],
  9: ['mec-bull', 'mec-bear'],
  10: ['mr2-bull', 'mr2-bear'],
  11: ['mrr-bull', 'mrr-bear'],
  12: ['mbb-bull', 'mbb-bear'],
};
function computeDailyRotation(snap, listedPairs, style = 'steady', {
  maxPerPair = 1, minWinRate = 0, rankByWinRate = false, rejectNegativeWindows = false,
  strategyIds = strategyGroups.limit,
} = {}) {
  if (!snap) return null;
  const activeStrategyIds = Array.isArray(strategyIds) && strategyIds.length ? strategyIds : strategyGroups.limit;
  const primary = [];
  const watch = [];
  const avoid = [];
  const byPair = new Map();
  const plan = { cutoff: snap.cutoff, style, primary, watch, avoid, byPair };
  const pairs = new Set(listedPairs);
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
    const isStrongPrimary = !isFallbackRr && w72.closed >= 3 && weightedR > 0;
    return {
      pair,
      isMetal: pair.startsWith('XA'),
      orderType: stratId >= 7 ? 'market' : 'limit',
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
        : (isFallbackRr ? '高盈虧比備選' : (w72.closed < 3 ? `樣本僅${w72.closed}筆` : '動能偏平')),
    };
  };

  for (const pair of pairs) {
    const regular = [];
    const fallback = [];

    for (const stratId of activeStrategyIds) {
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

    if (!usedStrategies.size) {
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
