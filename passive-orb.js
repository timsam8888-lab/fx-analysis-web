// Shared by the five-minute scanner and the paired historical replay.
const passiveMetals = {
  'XAU/USD': { spread: 0.50, units: 100, digits: 2 },
  'XAG/USD': { spread: 0.040, units: 5000, digits: 3 },
};

function passiveBounds(plan, fee = 0) {
  // Entry and exits are executable prices. Fee is additional round-trip cost per ounce.
  return (plan.tpPrice + 2 * plan.slPrice) / 3 - plan.dir * fee;
}

function passiveTerms(plan, entry, fee = 0) {
  const risk = (entry - plan.slPrice) * plan.dir + fee;
  const gain = (plan.tpPrice - entry) * plan.dir - fee;
  return { risk, rr: gain / risk, valid: Number.isFinite(entry) && entry > 0 &&
    (entry - plan.slPrice) * plan.dir > 0 && risk > 0 && gain >= 2 * risk - 1e-10 };
}

function passiveSignals(bars, pair) {
  const spec = passiveMetals[pair];
  const ctx = { ...computeSmcAtrAndAdx(bars), ema200: computeSmcEma(bars, 200),
    stMid: computeSuperTrendBand(bars, 11, 2), asianMeta: buildAsianSessionBoxMap(bars, 300) };
  const usedKeys = new Set();
  const signals = [];
  let pending = null;
  for (let i = 200; i < bars.length; i++) {
    const b = bars[i];
    if (pending) {
      const {dir, entry, slPrice, tpPrice, riskDist} = pending;
      const side = dir === 1 ? spec.spread : 0;
      const touched = dir === 1 ? b.low + side <= entry : b.high >= entry;
      const exitOffset = dir === -1 ? spec.spread : 0;
      const stopped = dir === 1 ? b.low <= slPrice : b.high + exitOffset >= slPrice;
      const ranAway = dir === 1 ? b.high >= entry + 2.2*riskDist : b.low <= entry - 2.2*riskDist;
      if (i - pending.formedIdx > 16 || (!touched && (stopped || ranAway))) pending = null;
      else if (touched) {
        const targetSeen = dir === 1 ? b.high >= tpPrice : b.low + exitOffset <= tpPrice;
        signals.push({...pending, pair, index:i, confirmation:b.time + 300,
          invalid: stopped || targetSeen, stopped});
        pending = null;
      }
    }
    if (!pending) {
      for (const dir of [1,-1]) {
        const raw = evaluateAsianOrbSetupAt(bars, i, ctx, dir, {isMetal:true, usedKeys});
        if (!raw) continue;
        pending = buildAsianOrbPlan(raw, {isMetal:true, rr:2.5, minSpread:spec.spread});
        if (pending) { usedKeys.add(pending.setupKey); break; }
      }
    }
  }
  return signals;
}

function passiveReplay(bars, pair) {
  const spread = passiveMetals[pair].spread;
  function exitR(plan, start, entry) {
    const risk = (entry-plan.slPrice)*plan.dir;
    for (let i=start; i<bars.length; i++) {
      const b=bars[i];
      const long=plan.dir===1;
      const offset=long ? 0 : spread;
      if (long ? b.low<=plan.slPrice : b.high+offset>=plan.slPrice) {
        const fill=long ? Math.min(plan.slPrice,b.open) : Math.max(plan.slPrice,b.open+offset);
        return (fill-entry)*plan.dir/risk;
      }
      if (long ? b.high>=plan.tpPrice : b.low+offset<=plan.tpPrice) return (plan.tpPrice-entry)*plan.dir/risk;
    }
    return null;
  }
  return passiveSignals(bars,pair).map(p=>{
    const j=p.index+1, bar=bars[j];
    // Intrabar sequence is unknown. Count an immediate stop, never a same-bar target.
    const reference=p.stopped ? -1 : exitR(p,j,p.entry);
    const next=bar ? bar.open+(p.dir===1 ? spread : 0) : NaN;
    const eligible=!p.invalid && bar?.time===p.confirmation && passiveTerms(p,next).valid;
    return {time:p.confirmation,reference,next:eligible ? exitR(p,j,next) : null,eligible};
  });
}
