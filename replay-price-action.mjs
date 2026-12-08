/**
 * Pure Technical Price-Action Lab UI Controller for replay.html
 * Uses the user's already-loaded M5 / M15 / H1 / H4 MT5 CSV history from replay-csv-history.mjs.
 */
import { replayStrategyBars, CSV_PERIODS } from './replay-csv-history.mjs?v=2';
import {
  PA_SYMBOLS,
  PA_SPECS,
  DEFAULT_PA_RULES,
  evaluateAtrCostGate,
  normalizeToOhlcTuples,
  runPriceActionEvaluation,
} from './price-action-core.mjs?v=20261207pa2';

let getRawBars = () => new Map();
let getHigherBars = () => new Map();

const paState = {
  tf: 'H1',
  capital: 3000,
  riskPct: 1.0,
  enableSqueeze: true,
  enableSpring: true,
  stress2x: false,
  enforceGate: false,
  enabledSyms: new Set(PA_SYMBOLS),
};

function getOhlcBarsForTf(rawMap, higherMap, sym, tfSec) {
  const m5 = rawMap.get(sym) || [];
  if (tfSec === CSV_PERIODS.M5) return normalizeToOhlcTuples(m5);
  const imports = higherMap.get(sym);
  return normalizeToOhlcTuples(replayStrategyBars(m5, tfSec, imports));
}

const $ = id => document.getElementById(id);
const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtUsd = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}$${v.toFixed(2)}`);
const fmtDate = (sec) => {
  const d = new Date((sec + 8 * 3600) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

const fmtAxis = (v) => `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(0)}`;

function prepCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 200;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function clearPaEquityChart(canvas, msg) {
  if (!canvas) return;
  const { ctx, w, h } = prepCanvas(canvas);
  ctx.fillStyle = 'rgba(148,163,184,0.8)';
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(msg, w / 2, h / 2);
  ctx.textAlign = 'start';
}

function drawPaEquityChart(canvas, ev) {
  if (!canvas) return;
  if (!ev?.full?.equityCurve?.length) { clearPaEquityChart(canvas, '本次設定無成交，無權益曲線'); return; }
  const { ctx, w, h } = prepCanvas(canvas);

  const pts = ev.full.equityCurve;
  const minT = pts[0].time;
  const maxT = pts.at(-1).time || minT + 1;
  let minEq = Infinity, maxEq = -Infinity;
  for (const p of pts) {
    if (p.equity < minEq) minEq = p.equity;
    if (p.equity > maxEq) maxEq = p.equity;
  }
  const padY = Math.max(10, (maxEq - minEq) * 0.12);
  minEq -= padY;
  maxEq += padY;

  const xOf = t => 48 + ((t - minT) / Math.max(1, maxT - minT)) * (w - 64);
  const yOf = e => (h - 24) - ((e - minEq) / Math.max(1, maxEq - minEq)) * (h - 40);

  // Baseline capital line
  ctx.strokeStyle = 'rgba(148,163,184,0.35)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(48, yOf(ev.full.capital));
  ctx.lineTo(w - 16, yOf(ev.full.capital));
  ctx.stroke();

  // 70/30 OOS split line
  const splitX = xOf(ev.splitTime);
  ctx.strokeStyle = 'rgba(245,158,11,0.75)';
  ctx.beginPath();
  ctx.moveTo(splitX, 14);
  ctx.lineTo(splitX, h - 24);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#f59e0b';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText('← 70% 訓練 | 30% 樣本外 →', Math.max(52, Math.min(w - 165, splitX - 72)), 13);

  // Equity curve
  ctx.strokeStyle = ev.full.returnPct >= 0 ? '#10b981' : '#ef4444';
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = xOf(p.time), y = yOf(p.equity);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Y labels
  ctx.fillStyle = 'rgba(148,163,184,0.85)';
  ctx.font = '10.5px monospace';
  ctx.fillText(fmtAxis(maxEq), 4, 22);
  ctx.fillText(fmtAxis(ev.full.capital), 4, yOf(ev.full.capital) + 3);
  ctx.fillText(fmtAxis(minEq), 4, h - 24);
  if (minEq + padY <= 0) {
    ctx.fillStyle = '#ef4444';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('⚠ 帳戶權益曾跌破 0（爆倉）', 52, h - 8);
  }
}

export function refreshPriceActionLab() {
  const gateBody = $('pa-gate-tbody');
  const kpiGrid = $('pa-kpi-grid');
  const symBody = $('pa-sym-tbody');
  const tradeBody = $('pa-trade-tbody');
  const badge = $('pa-overall-badge');
  if (!gateBody || !kpiGrid) return;

  const rawMap = getRawBars();
  const higherMap = getHigherBars();
  const slipBpsRT = paState.stress2x ? 4.0 : 2.0;

  // 1. Render ATR(14) / Total Cost Gate Matrix (4 symbols x M5/M15/H1)
  const tfs = [
    { id: 'M5', sec: CSV_PERIODS.M5 },
    { id: 'M15', sec: CSV_PERIODS.M15 },
    { id: 'H1', sec: CSV_PERIODS.H1 },
  ];
  const gateRows = [];
  for (const sym of PA_SYMBOLS) {
    const cells = tfs.map(tf => {
      const bars = getOhlcBarsForTf(rawMap, higherMap, sym, tf.sec);
      const g = evaluateAtrCostGate(bars, sym, tf.id, { slipBpsRT });
      if (g.status === 'nodata') return `<td class="muted">—</td>`;
      const cls = g.status === 'pass' ? 'color:#10b981;font-weight:700;' : (g.status === 'tight' ? 'color:#f59e0b;font-weight:700;' : 'color:#ef4444;font-weight:700;');
      const tag = g.status === 'pass' ? '✅' : (g.status === 'tight' ? '⚠️' : '❌');
      return `<td style="${cls}">${tag} ${g.ratio.toFixed(1)}× <span class="muted" style="font-weight:400;font-size:10.5px;">(${g.days.toFixed(0)}天)</span></td>`;
    }).join('');
    gateRows.push(`<tr><td><strong>${PA_SPECS[sym].label}</strong></td>${cells}</tr>`);
  }
  gateBody.innerHTML = gateRows.join('');

  // 2. Build selected timeframe bars & run 70/30 evaluation
  const tfSec = CSV_PERIODS[paState.tf] || CSV_PERIODS.H1;
  const activeBars = new Map();
  for (const sym of paState.enabledSyms) {
    const bars = getOhlcBarsForTf(rawMap, higherMap, sym, tfSec);
    if (bars.length >= 30) activeBars.set(sym, bars);
  }

  const ev = runPriceActionEvaluation(
    activeBars,
    {
      capital: paState.capital,
      riskPct: paState.riskPct,
      slipBpsRT,
      maxOpenPos: 2,
      maxTotalRiskPct: 2.0,
      minAtrCostRatio: paState.enforceGate ? 15 : 0,
      tfLabel: paState.tf,
    },
    { ...DEFAULT_PA_RULES, enableSqueeze: paState.enableSqueeze, enableSpring: paState.enableSpring }
  );

  if (!ev || ev.empty) {
    const excl = ev?.excludedByCostGate?.map(e => `${e.sym}(${e.ratio.toFixed(1)}×)`).join('、') || '';
    if (badge) {
      badge.textContent = excl ? `❌ ${paState.tf} 無商品通過 ≥15× 門檻` : '請先匯入 M5/M15/H1 CSV';
      badge.style.background = 'rgba(239,68,68,0.18)';
      badge.style.color = '#ef4444';
    }
    kpiGrid.innerHTML = `<div class="muted" style="grid-column:1/-1;padding:8px 10px;border:1px dashed var(--border);border-radius:8px;line-height:1.6;">${excl ? `已依前 70% 訓練段成本門檻（≥15×）剔除：${excl}。請切換至 H1 或取消勾選成本過濾。` : '尚未載入足夠 K 線資料'}</div>`;
    clearPaEquityChart($('pa-eq-canvas'), excl ? '所有商品已被成本門檻剔除，未執行回測' : '尚未載入 K 線');
    if (symBody) symBody.innerHTML = `<tr class="pa-empty"><td colspan="6">無可回測商品</td></tr>`;
    if (tradeBody) tradeBody.innerHTML = `<tr class="pa-empty"><td colspan="7">無成交紀錄</td></tr>`;
    return;
  }

  const oos = ev.outOfSample;
  const oosPass = oos.returnPct > 0 && oos.maxDdPct <= 20 && ev.oosStress2x.returnPct > 0;
  if (badge) {
    const exclNote = ev.excludedByCostGate?.length ? ` · 已剔除 ${ev.excludedByCostGate.length} 檔<15×` : '';
    badge.textContent = (oosPass
      ? `✅ ${paState.tf} 後30%樣本外通過（含雙倍滑點）`
      : `⚠️ ${paState.tf} 樣本外 ${fmtPct(oos.returnPct)}（DD -${oos.maxDdPct.toFixed(1)}%）`) + exclNote;
    badge.style.background = oosPass ? 'rgba(16,185,129,0.18)' : 'rgba(245,158,11,0.18)';
    badge.style.color = oosPass ? '#10b981' : '#f59e0b';
  }

  const card = (title, val, sub, color = '') =>
    `<div class="kpi-card"><div class="kpi-label">${title}</div><div class="kpi-value" style="${color}">${val}</div><div class="kpi-sub">${sub}</div></div>`;

  kpiGrid.innerHTML = [
    card('全段淨報酬 / 年化', `${fmtPct(ev.full.returnPct)}`, `年化 ${fmtPct(ev.full.annPct, 1)} · ${ev.full.days.toFixed(0)} 天`, ev.full.returnPct >= 0 ? 'color:#10b981' : 'color:#ef4444'),
    card('後30% 樣本外報酬', `${fmtPct(oos.returnPct)}`, `雙倍滑點：${fmtPct(ev.oosStress2x.returnPct)}`, oos.returnPct >= 0 ? 'color:#10b981' : 'color:#ef4444'),
    card('最大回撤 (門檻≤20%)', `-${ev.full.maxDdPct.toFixed(2)}%`, `樣本外 DD -${oos.maxDdPct.toFixed(2)}% · Calmar ${ev.full.calmar.toFixed(2)}`, ev.full.maxDdPct <= 20 ? 'color:#10b981' : 'color:#ef4444'),
    card('成交筆數 / 月均頻率', `${ev.full.tradesCount} 筆`, `月均 ${ev.full.monthlyTrades.toFixed(1)} 筆 · 0.01手跳單 ${ev.full.minLotSkips}`, ''),
    card('勝率 / PF / 平均 R', `${ev.full.winRate.toFixed(1)}%`, `PF ${ev.full.profitFactor.toFixed(2)} · 均 ${ev.full.avgR >= 0 ? '+' : ''}${ev.full.avgR.toFixed(2)}R`, ''),
  ].join('');

  drawPaEquityChart($('pa-eq-canvas'), ev);

  if (symBody) {
    symBody.innerHTML = ev.full.perSym.map(s => {
      const wr = s.trades ? ((s.wins / s.trades) * 100).toFixed(1) + '%' : '—';
      return `<tr>
        <td><strong>${s.label}</strong></td>
        <td>${s.trades} <span class="muted">(跳${s.minLotSkips})</span></td>
        <td>${wr}</td>
        <td>${fmtUsd(s.gross)}</td>
        <td class="muted">-${(s.spread + s.comm + s.slip).toFixed(2)} / ${fmtUsd(s.swap)}</td>
        <td style="font-weight:700;color:${s.net >= 0 ? '#10b981' : '#ef4444'}">${fmtUsd(s.net)}</td>
      </tr>`;
    }).join('') || `<tr class="pa-empty"><td colspan="6">無可回測商品</td></tr>`;
  }

  if (tradeBody) {
    const recentTrades = ev.full.trades.slice(-60).reverse();
    tradeBody.innerHTML = recentTrades.map(t => `<tr>
      <td>${t.id}</td>
      <td class="pa-l">${t.label}</td>
      <td class="pa-l">${t.patternLabel} ${t.side > 0 ? '🟢多' : '🔴空'}</td>
      <td class="pa-l">${fmtDate(t.entryTime)}</td>
      <td>${t.lots.toFixed(2)}</td>
      <td class="pa-l">${t.reason}</td>
      <td style="font-weight:700;color:${t.netUsd >= 0 ? '#10b981' : '#ef4444'}">${fmtUsd(t.netUsd)} (${t.rMult >= 0 ? '+' : ''}${t.rMult.toFixed(2)}R)</td>
    </tr>`).join('') || `<tr class="pa-empty"><td colspan="7">無成交紀錄（可能全數因 0.01 手風險超標跳單，請提高本金或切換週期）</td></tr>`;
  }
}

export function initPriceActionLab(rawGetter, higherGetter) {
  getRawBars = rawGetter;
  getHigherBars = higherGetter;

  const tfSel = $('pa-sel-tf');
  if (tfSel) tfSel.addEventListener('change', () => { paState.tf = tfSel.value; refreshPriceActionLab(); });

  const capInput = $('pa-capital');
  if (capInput) {
    capInput.addEventListener('change', () => {
      paState.capital = Math.max(100, Number(capInput.value) || 3000);
      refreshPriceActionLab();
    });
  }
  for (const btn of document.querySelectorAll('[data-pa-capital]')) {
    btn.addEventListener('click', () => {
      paState.capital = Number(btn.dataset.paCapital);
      if (capInput) capInput.value = String(paState.capital);
      refreshPriceActionLab();
    });
  }

  const chkSq = $('pa-chk-squeeze');
  const chkSp = $('pa-chk-spring');
  const chkSt = $('pa-chk-stress');
  const chkGt = $('pa-chk-gate');
  if (chkSq) chkSq.addEventListener('change', () => { paState.enableSqueeze = chkSq.checked; refreshPriceActionLab(); });
  if (chkSp) chkSp.addEventListener('change', () => { paState.enableSpring = chkSp.checked; refreshPriceActionLab(); });
  if (chkSt) chkSt.addEventListener('change', () => { paState.stress2x = chkSt.checked; refreshPriceActionLab(); });
  if (chkGt) chkGt.addEventListener('change', () => { paState.enforceGate = chkGt.checked; refreshPriceActionLab(); });

  for (const chk of document.querySelectorAll('.pa-sym-chk')) {
    chk.addEventListener('change', () => {
      const sym = chk.dataset.sym;
      if (chk.checked) paState.enabledSyms.add(sym);
      else paState.enabledSyms.delete(sym);
      refreshPriceActionLab();
    });
  }
}
