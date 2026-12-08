/**
 * Browser runner for the whitelist research lab. On replay-test.html (data imported):
 *   const R = await import('./research-wl-runner.mjs?v=1'); const res = await R.runWl();
 * Reads this browser's IndexedDB only; nothing leaves the browser.
 */
import * as W from './research-wl-lab.mjs?v=1';
import * as G from './research-tw-grid-lab.mjs?v=1';
import { loadEngine } from './research-tw-grid-runner.mjs?v=1';
import { replayStrategyBars, CSV_PERIODS } from './replay-csv-history.mjs?v=2';

const SPLIT_TS = Date.UTC(2024, 0, 1) / 1000;   // selection window 2020-2023, holdout 2024-01 .. end
const IS_START = Date.UTC(2020, 0, 1) / 1000;

async function loadSaved() {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('fx_audit_mt5_bars_v1', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    return await new Promise((res, rej) => { const out = new Map(); const q = db.transaction('bars', 'readonly').objectStore('bars').openCursor();
      q.onsuccess = () => { const c = q.result; if (!c) return res(out); if (Array.isArray(c.value) && c.value.length) out.set(c.key, c.value); c.continue(); }; q.onerror = () => rej(q.error); });
  } finally { db.close(); }
}

export async function runWl(opts = {}) {
  const st = (globalThis.__wl = { phase: 'loading', done: 0, total: 0, startedAt: Date.now() });
  try {
    const eng = await loadEngine(); G.applyProSpreads(eng);
    const saved = await loadSaved(); const fx = new Set(eng.TW_FX_SYMBOLS);
    const bars = new Map(); const h4Tuples = new Map(); const raw = new Map(); const higher = new Map();
    for (const sym of eng.TW_SYMBOLS) {
      const pre = fx.has(sym) ? 'tw:' : ''; const imports = new Map();
      for (const p of ['M15', 'H1', 'H4']) { const rows = saved.get(`${pre}${sym}:${p}`); if (rows?.length) imports.set(CSV_PERIODS[p], rows); }
      const m5 = fx.has(sym) ? [] : (saved.get(sym) || []);
      if (!fx.has(sym)) { raw.set(sym, m5); higher.set(sym, imports); }
      const tfs = {};
      for (const p of ['H4', 'H1', 'M15']) { if (p === 'M15' && !imports.has(CSV_PERIODS.M15)) continue; const b = replayStrategyBars(m5, CSV_PERIODS[p], imports); if (b.length >= 60) tfs[p] = b; }
      if (Object.keys(tfs).length) { bars.set(sym, tfs); if (tfs.H4) h4Tuples.set(sym, eng.normalizeToOhlcTuples(tfs.H4)); }
    }
    const { rateFn, hasRate } = eng.makeUsdPerQuote(h4Tuples, h4Tuples);
    const skipped = [];
    for (const sym of [...bars.keys()]) { const q = eng.TW_SPECS[sym]?.quote; if (q && q !== 'USD' && !hasRate(q)) { bars.delete(sym); skipped.push(sym); } }
    st.phase = 'grid';
    const res = await W.runWlCore({ bars, cm: W.proCostModel(eng, rateFn, 0), splitTs: SPLIT_TS, isStart: IS_START, onProgress: (d, t) => { st.done = d; st.total = t; }, yieldFn: () => new Promise(r => setTimeout(r, 0)) });

    // cross-check: the page's own v1.2 portfolio engine (commodity cost model) for the current whitelist at each capital
    st.phase = 'page-crosscheck';
    const page = [];
    try {
      const v1 = await import('./replay-v1-dualtrack.mjs?v=20261207capital1');
      for (const capital of [1000, 2000, 3000, 4000, 5000]) {
        const r = v1.simulateV1Portfolio(raw, { capital, higherBars: higher, enabled: new Set(W.CURRENT_WHITELIST.map(c => c.id)) });
        const oos = r.exec.filter(t => t.entryTs >= SPLIT_TS).reduce((s, t) => s + t.net, 0);
        page.push({ capital, net: r.net, retPct: r.net / capital * 100, maxDd: r.maxDd, trades: r.exec.length, oosNetSince2024: oos, skipped: r.processed.length - r.exec.length });
      }
    } catch (e) { page.push({ error: String(e) }); }
    st.result = { ...res, page, skipped, splitTs: SPLIT_TS, symbols: [...bars.keys()], tfs: Object.fromEntries([...bars].map(([s, v]) => [s, Object.keys(v)])) };
    st.phase = 'done'; st.secs = (Date.now() - st.startedAt) / 1000;
    return st.result;
  } catch (e) { st.phase = 'error'; st.error = String(e && e.stack || e); throw e; }
}

const f3 = v => (Number.isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(3) : '—');
const pc = v => (Number.isFinite(v) ? (v * 100).toFixed(0) + '%' : '—');
const rowLine = (r, i) => `${i}. ${r.symbol} ${r.family} ${r.tf} [${W.paramKey(r.g)}] n${r.n} IS ${f3(r.isAvgR)}(${r.isN}) OOS ${f3(r.oosAvgR)}(${r.oosN}) str ${f3(r.oosStressAvgR)} gross ${f3(r.grossR)} t${r.t.toFixed(2)} DSR ${f3(r.dsr)} nb+ ${pc(r.nbShare)} :: ${r.verdict}`;

export function report(res, section = 'summary', from = 0, count = 25) {
  const L = [];
  if (section === 'summary') {
    L.push(`RANGE ${new Date(res.t0 * 1000).toISOString().slice(0, 10)}..${new Date(res.t1 * 1000).toISOString().slice(0, 10)} split 2024-01-01 plans ${res.nPlans} syms ${res.symbols.length} skipped ${res.skipped.join(',') || '-'}`);
    for (const [k, s] of Object.entries(res.summary)) L.push(`FAM ${k}: valid ${s.nValid} IS+ ${pc(s.isPos)} OOS+ ${pc(s.oosPos)} PBO ${pc(s.pbo.pbo)} IS-best SR ${f3(s.pbo.meanIsBestSR)} -> OOS ${f3(s.pbo.meanOosOfBestSR)} P(OOS<0) ${pc(s.pbo.probOosLoss)} spearman avgR ${f3(s.spearmanAvgR)} SR ${f3(s.spearmanSR)} Holm ${s.holm}`);
    const cnt = {}; res.rows.forEach(r => { cnt[r.verdict] = (cnt[r.verdict] || 0) + 1; }); L.push('VERDICTS ' + JSON.stringify(cnt));
    for (const [k, w] of Object.entries(res.wf)) L.push(`WF ${k} ${w.name}: k=${w.rows.length} OOS n${w.oos.n} avgR ${f3(w.oos.avgR)} sumR ${w.oos.sumR.toFixed(1)}${w.bench ? ` | random same-size p=${f3(w.bench.p)} median ${f3(w.bench.median)} p90 ${f3(w.bench.p90)}` : ''} :: ${w.rows.map(r => `${r.symbol}/${r.family}${r.family === 'H4_Donchian' || r.family === 'H4_EmaTrail' ? '' : ''}`).join(' ')}`);
    for (const [k, rows] of Object.entries(res.sizing)) rows.forEach(r => L.push(`SIZE ${k} $${r.capital}: full ${r.fullRet.toFixed(1)}% DD ${r.fullDD.toFixed(1)}% | since2024 ${r.oosRet.toFixed(1)}% DD ${r.oosDD.toFixed(1)}% | taken ${r.taken} capSkip ${r.skipped} minLotSkip ${r.minLotSkips}${r.halted ? ' HALT' : ''}`));
    res.page.forEach(p => L.push(p.error ? `PAGE error ${p.error}` : `PAGE v1.2 $${p.capital}: net ${p.net.toFixed(0)} (${p.retPct.toFixed(1)}%) DD ${p.maxDd}% trades ${p.trades} skipped ${p.skipped} since2024 ${p.oosNetSince2024.toFixed(0)}`));
  } else if (section.startsWith('top:')) {
    const [, metric, fam] = section.split(':');
    const rows = res.rows.filter(r => r.n >= 30 && (!fam || r.family === fam)).sort((a, b) => (b[metric] ?? -9) - (a[metric] ?? -9));
    rows.slice(from, from + count).forEach((r, i) => L.push(rowLine(r, from + i + 1)));
  } else if (section.startsWith('fam:')) {
    const fam = section.slice(4);
    const by = {}; res.rows.filter(r => r.family === fam && r.n >= 30).forEach(r => (by[r.symbol] ||= []).push(r));
    for (const [s, rs] of Object.entries(by)) { const o = rs.map(r => r.oosAvgR).sort((a, b) => a - b); L.push(`${fam} ${s}: cfg ${rs.length} OOS+ ${pc(rs.filter(r => r.oosAvgR > 0).length / rs.length)} medOOS ${f3(o[Math.floor(o.length / 2)])} medIS ${f3(rs.map(r => r.isAvgR).sort((a, b) => a - b)[Math.floor(rs.length / 2)])} medGross ${f3(rs.map(r => r.grossR).sort((a, b) => a - b)[Math.floor(rs.length / 2)])}`); }
  } else if (section.startsWith('wf:')) {
    const w = res.wf[section.slice(3)]; w.rows.forEach((r, i) => L.push(rowLine(r, i + 1)));
  } else if (section === 'verdictGood') {
    res.rows.filter(r => r.verdict.startsWith('可能') || r.verdict.startsWith('有希望')).sort((a, b) => b.oosAvgR - a.oosAvgR).slice(from, from + count).forEach((r, i) => L.push(rowLine(r, from + i + 1)));
  }
  return L.join('\n');
}
export function show(text) { document.body.innerHTML = '<main><pre id="wl-report" style="white-space:pre-wrap;font-size:11px"></pre></main>'; document.getElementById('wl-report').textContent = text; return text.length; }
