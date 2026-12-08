/**
 * Browser orchestrator for the TW structure grid lab.
 * Usage on replay-test.html (data already imported):  const R = await import('./research-tw-grid-runner.mjs'); await R.runLab();
 * Reads the bars from this browser's IndexedDB only; nothing is uploaded anywhere.
 */
import * as L from './research-tw-grid-lab.mjs?v=1';
import { replayStrategyBars, CSV_PERIODS } from './replay-csv-history.mjs?v=2';

const IDB_NAME = 'fx_audit_mt5_bars_v1';
const IDB_STORE = 'bars';

async function loadAllSaved() {
  const db = await new Promise((res, rej) => { const r = indexedDB.open(IDB_NAME, 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    return await new Promise((res, rej) => {
      const out = new Map(); const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).openCursor();
      req.onsuccess = () => { const c = req.result; if (!c) return res(out); if (Array.isArray(c.value) && c.value.length) out.set(c.key, c.value); c.continue(); };
      req.onerror = () => rej(req.error);
    });
  } finally { db.close(); }
}

export async function loadEngine() {
  const base = new URL('./', import.meta.url);
  const src = await (await fetch(new URL('tw-structure-core-test2.mjs?v=t2a', base))).text();
  const patched = src.replace(/from '\.\/price-action-core\.mjs[^']*'/, `from '${new URL('price-action-core.mjs?v=20261207pa2', base).href}'`)
    + '\nexport { runTwSegment, calcSma as calcSmaExport };\n';
  const url = URL.createObjectURL(new Blob([patched], { type: 'text/javascript' }));
  const eng = await import(url);
  try { eng.applyBrokerSwapOverrides(await (await fetch(new URL('broker-swap-pro.json', base))).json()); } catch { /* keep screenshot swaps */ }
  return eng;
}

export function barsFromSaved(eng, saved) {
  const res = { H4: new Map(), H1: new Map() };
  const fx = new Set(eng.TW_FX_SYMBOLS);
  for (const sym of eng.TW_SYMBOLS) {
    const pre = fx.has(sym) ? 'tw:' : '';
    const imports = new Map();
    for (const p of ['H1', 'H4']) { const rows = saved.get(`${pre}${sym}:${p}`); if (rows?.length) imports.set(CSV_PERIODS[p], rows); }
    const m5 = fx.has(sym) ? [] : (saved.get(sym) || []);
    for (const p of ['H4', 'H1']) {
      const b = replayStrategyBars(m5, CSV_PERIODS[p], imports);
      if (b.length >= 70) res[p].set(sym, eng.normalizeToOhlcTuples(b));
    }
  }
  return res;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function runLab(opts = {}) {
  const st = (globalThis.__gridLab = { phase: 'loading', done: 0, total: 0, startedAt: Date.now(), error: null });
  try {
    const eng = await loadEngine();
    const spreads = L.applyProSpreads(eng, opts.spreadScale ?? L.PRO_SCALE_UNOBSERVED);
    const saved = await loadAllSaved();
    const bars = barsFromSaved(eng, saved);
    const tfs = (opts.tfs || ['H4', 'H1']).filter(tf => bars[tf].size);
    const ctxs = {}; for (const tf of tfs) ctxs[tf] = L.prepareTf(eng, bars[tf], tf === 'H4' ? 4 : 1);

    // 1. clusters from daily returns (H4 preferred)
    st.phase = 'clustering';
    const base = ctxs.H4 || ctxs[tfs[0]];
    const ret = new Map([...base.bars].map(([s, b]) => [s, L.dailyReturns(b)]));
    const { syms, C } = L.corrMatrix(ret);
    const clusters = L.clusterSymbols(syms, C, opts.cut ?? 0.5);
    const groups = [{ name: 'ALL', members: syms }];
    clusters.filter(c => c.members.length >= 2).forEach((c, i) => groups.push({ name: `G${i + 1}`, members: c.members, avgAbsCorr: c.avgAbsCorr }));

    // 2. edge grid
    const cfgs = [...L.gridConfigs()];
    st.phase = 'edge-grid'; st.total = tfs.length * groups.length * cfgs.length;
    const edge = {}; const summary = {};
    for (const tf of tfs) {
      const ctx = ctxs[tf]; edge[tf] = [];
      for (const g of groups) {
        const gs = g.members.filter(s => ctx.bars.has(s)); if (!gs.length) { st.done += cfgs.length; continue; }
        for (const c of cfgs) {
          const r = L.evalEdge(eng, ctx, gs, c); r.group = g.name; r.tf = tf; edge[tf].push(r); st.done++;
          if (st.done % 4 === 0) await sleep(0);
        }
      }
      summary[tf] = L.summariseFamily(edge[tf]);
      for (const r of edge[tf]) r.verdict = L.verdict(r);
    }

    // 3. portfolio grid on the optimizer's pick (best in-sample SR) and the most robust pick per timeframe
    st.phase = 'portfolio-grid';
    const pgrid = [];
    for (const riskPct of [1, 2, 5]) for (const capital of [1000, 3000, 5000]) for (const maxOpen of [2, 4, 6, 8]) for (const cap of [4, 6, 8, 12, 16]) pgrid.push({ riskPct, capital, maxOpen, cap });
    for (const riskPct of [1, 2, 5]) for (const capital of [1000, 3000, 5000]) pgrid.push({ riskPct, capital, maxOpen: 0, cap: 0, uncapped: true });
    const portfolio = {};
    const picks = [];
    for (const tf of tfs) {
      const v = edge[tf].filter(r => r.n >= 30 && r.oosN >= 10);
      const byIs = [...v].sort((a, b) => b.isSR - a.isSR)[0];
      const score = r => (r.oosStressAvgR > 0 ? 1 : 0) + r.nbPositiveShare + (r.dsr || 0) + Math.min(1, Math.max(-1, r.isAvgR * 5));
      const byRobust = [...v].sort((a, b) => score(b) - score(a))[0];
      if (byIs) picks.push({ tf, why: 'in-sample best', row: byIs });
      if (byRobust && byRobust !== byIs) picks.push({ tf, why: 'robust score', row: byRobust });
    }
    st.total += picks.length * pgrid.length;
    for (const pk of picks) {
      const ctx = ctxs[pk.tf]; const g = groups.find(x => x.name === pk.row.group); const gs = g.members.filter(s => ctx.bars.has(s));
      const rows = [];
      for (const p of pgrid) { rows.push(L.evalPortfolio(eng, ctx, gs, pk.row.cfg, p)); st.done++; if (st.done % 3 === 0) await sleep(0); }
      portfolio[`${pk.tf}|${pk.row.group}|${pk.row.key}`] = { why: pk.why, rows };
    }

    st.result = { spreads, clusters, groups, corr: { syms, C }, edge, summary, portfolio, picks: picks.map(p => ({ tf: p.tf, why: p.why, group: p.row.group, key: p.row.key })),
      ranges: Object.fromEntries(tfs.map(tf => [tf, { minT: ctxs[tf].minT, maxT: ctxs[tf].maxT, splitTime: ctxs[tf].splitTime, nSyms: ctxs[tf].bars.size, skipped: ctxs[tf].skipped }])) };
    st.phase = 'done'; st.secs = (Date.now() - st.startedAt) / 1000;
    return st.result;
  } catch (e) { st.error = String(e && e.stack || e); st.phase = 'error'; throw e; }
}

// ---------- compact text report (read back via the page) ----------
const f2 = v => (Number.isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(3) : '—');
const pct = v => (Number.isFinite(v) ? (v * 100).toFixed(0) + '%' : '—');
export function reportText(res, section = 'summary', from = 0, count = 40) {
  const L1 = [];
  if (section === 'summary') {
    for (const [tf, r] of Object.entries(res.ranges)) L1.push(`RANGE ${tf} ${new Date(r.minT * 1000).toISOString().slice(0, 10)}..${new Date(r.maxT * 1000).toISOString().slice(0, 10)} split ${new Date(r.splitTime * 1000).toISOString().slice(0, 10)} syms ${r.nSyms} skipped ${r.skipped.join(',') || '-'}`);
    res.groups.forEach(g => L1.push(`GROUP ${g.name} (${g.members.length}) corr ${g.avgAbsCorr ? g.avgAbsCorr.toFixed(2) : '-'}: ${g.members.join(',')}`));
    for (const [tf, s] of Object.entries(res.summary)) L1.push(`FAMILY ${tf} configs ${s.nConfigs} valid ${s.nValid} PBO ${pct(s.pbo.pbo)} probOosLoss ${pct(s.pbo.probOosLoss)} IS-bestSR ${f2(s.pbo.meanIsBestSR)} ->OOS ${f2(s.pbo.meanOosOfBestSR)} spearmanIS/OOS avgR ${f2(s.spearmanIsOosAvgR)} SR ${f2(s.spearmanIsOosSR)} IS+ ${pct(s.shareIsPositive)} OOS+ ${pct(s.shareOosPositive)} Holm ${s.holmSurvivors}`);
    for (const [tf, rows] of Object.entries(res.edge)) { const cnt = {}; rows.forEach(r => { cnt[r.verdict] = (cnt[r.verdict] || 0) + 1; }); L1.push(`VERDICTS ${tf} ${JSON.stringify(cnt)}`); }
  } else if (section.startsWith('rank:')) {
    // rank:<tf>:<metric>
    const [, tf, metric] = section.split(':');
    const rows = [...res.edge[tf]].filter(r => r.n >= 30).sort((a, b) => (b[metric] ?? -9) - (a[metric] ?? -9));
    rows.slice(from, from + count).forEach((r, i) => L1.push(`${from + i + 1}. ${r.group} ${r.key} n${r.n} avgR ${f2(r.avgR)} IS ${f2(r.isAvgR)}(${r.isN}) OOS ${f2(r.oosAvgR)}(${r.oosN}) str ${f2(r.oosStressAvgR)} gross ${f2(r.grossR)} cost ${f2(r.costR)} SR ${f2(r.srMonthly)} isSR ${f2(r.isSR)} oosSR ${f2(r.oosSR)} DSR ${f2(r.dsr)} nb+ ${pct(r.nbPositiveShare)} holm ${r.holm ? 'Y' : 'n'} hold ${r.avgHoldH.toFixed(0)}h :: ${r.verdict}`));
  } else if (section.startsWith('group:')) {
    // group-level aggregation per tf: best/median OOS
    const [, tf] = section.split(':');
    const by = {}; res.edge[tf].forEach(r => { (by[r.group] ||= []).push(r); });
    for (const [g, rows] of Object.entries(by)) { const v = rows.filter(r => r.n >= 30); const oos = v.map(r => r.oosAvgR).sort((a, b) => a - b); const gr = v.map(r => r.grossR).sort((a, b) => a - b);
      L1.push(`${tf} ${g}: valid ${v.length} OOS+ ${pct(v.filter(r => r.oosAvgR > 0).length / Math.max(1, v.length))} medOOS ${f2(oos[Math.floor(oos.length / 2)])} maxOOS ${f2(oos.at(-1))} medGross ${f2(gr[Math.floor(gr.length / 2)])} medCost ${f2(v.map(r => r.costR).sort((a, b) => a - b)[Math.floor(v.length / 2)])}`); }
  } else if (section.startsWith('dim:')) {
    // marginal effect of each dimension value (median OOS avgR across all other settings)
    const [, tf] = section.split(':');
    const rows = res.edge[tf].filter(r => r.n >= 30);
    for (const dim of ['scaleMode', 'pattern', 'firstOnly', 'exitSel']) for (const v of L.GRID_DIMS[dim]) {
      const s = rows.filter(r => r.cfg[dim] === v); const o = s.map(r => r.oosAvgR).sort((a, b) => a - b); const i = s.map(r => r.isAvgR).sort((a, b) => a - b);
      L1.push(`${tf} ${dim}=${v}: n${s.length} medIS ${f2(i[Math.floor(i.length / 2)])} medOOS ${f2(o[Math.floor(o.length / 2)])} OOS+ ${pct(s.filter(r => r.oosAvgR > 0).length / Math.max(1, s.length))}`);
    }
  } else if (section.startsWith('port:')) {
    const k = section.slice(5); const P = res.portfolio[k]; if (!P) return 'no such pick';
    const rows = [...P.rows].sort((a, b) => b.calmar - a.calmar);
    L1.push(`PICK ${k} (${P.why}) spearman IS-calmar-proxy vs OOS ret: ${f2(L.spearman(P.rows.map(r => r.fullRet), P.rows.map(r => r.oosRet)))}`);
    rows.slice(from, from + count).forEach((r, i) => L1.push(`${from + i + 1}. risk${r.riskPct}% $${r.capital} ${r.uncapped ? 'uncapped' : `max${r.maxOpen} cap${r.cap}%`} full ${r.fullRet.toFixed(1)}% DD ${r.fullDD.toFixed(1)}% OOS ${r.oosRet.toFixed(1)}% oosDD ${r.oosDD.toFixed(1)}% trades ${r.trades} skip ${r.minLotSkips} blk ${r.capBlocks}`));
  } else if (section === 'corr') {
    const { syms, C } = res.corr; syms.forEach((s, i) => L1.push(`${s}: ` + syms.map((t, j) => (j === i ? '' : `${t}${(C[i][j] * 100).toFixed(0)}`)).filter(Boolean).filter((x, j) => Math.abs(C[i][syms.indexOf(x.replace(/-?\d+$/, ''))] || 0) >= 0.5).join(' ')));
  }
  return L1.join('\n');
}

export function showReport(text) {
  let el = document.getElementById('grid-lab-report');
  if (!el) { el = document.createElement('pre'); el.id = 'grid-lab-report'; el.style.cssText = 'white-space:pre-wrap;font-size:11px;padding:10px;'; document.body.prepend(el); }
  el.textContent = text;
  return text.length;
}
