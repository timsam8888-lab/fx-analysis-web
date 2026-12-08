/**
 * Taiwan-Stock Structure & Floor-Reversion Lab UI Controller for replay.html (H1 / H4)
 * Uses already-loaded MT5 CSV history from replay-csv-history.mjs.
 */
import { getUsDstServerOffsetHours } from './replay-audit-engine.mjs?v=20261206eng6';
import { replayStrategyBars, CSV_PERIODS } from './replay-csv-history.mjs?v=2';
import {
  TW_FX_SYMBOLS,
  TW_SPECS,
  PA_SYMBOLS,
  FX_MAJOR_SYMBOLS,
  FX_CROSS_SYMBOLS,
  FX_EXOTIC_SYMBOLS,
  DEFAULT_TW_RULES,
  conversionSymbolFor,
  applyBrokerSwapOverrides,
  effectiveTotalRiskPct,
  exitPeriodBars,
  normalizeToOhlcTuples,
  runTwStructureEvaluation,
} from './tw-structure-core-test2.mjs?v=asia2';

let getRawBars = () => new Map();
let getHigherBars = () => new Map();

const twState = {
  tf: 'H4',
  capital: 3000,
  riskPct: 2.0,
  scaleMode: 'atr',
  enablePullbackLong: true,
  enableBounceShort: true,
  firstPullbackOnly: true,
  stress2x: false,
  maxOpenPos: 2,
  totalRiskCap: 4,
  exitSel: 'ma5',
  uncapped: false,
  swapNote: '隔夜費：載入中…',
  enabledSyms: new Set(['XAUUSD', 'AUDJPY', 'CHFJPY', 'EURJPY', 'EURNZD', 'CADJPY', 'NZDJPY']),
};

function getBarsForTf(rawMap, higherMap, sym, tfSec) {
  // FX M5 is used for execution only; leave the existing H1/H4 signal input intact.
  const m5 = TW_FX_SYMBOLS.includes(sym) ? [] : (rawMap.get(sym) || []);
  const imports = higherMap.get(sym);
  return normalizeToOhlcTuples(replayStrategyBars(m5, tfSec, imports));
}

const $ = id => document.getElementById(id);
const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtUsd = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}$${v.toFixed(2)}`);
const fmtAxis = (v) => `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(0)}`;
const fmtDate = (sec) => {
  const d = new Date((sec + 8 * 3600) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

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

function clearTwChart(canvas, msg) {
  if (!canvas) return;
  const { ctx, w, h } = prepCanvas(canvas);
  ctx.fillStyle = 'rgba(148,163,184,0.8)';
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(msg, w / 2, h / 2);
  ctx.textAlign = 'start';
}

function drawTwChart(canvas, ev) {
  if (!canvas) return;
  if (!ev?.full?.equityCurve?.length) {
    clearTwChart(canvas, '本次設定無成交，無權益曲線');
    return;
  }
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

  const xOf = t => 54 + ((t - minT) / Math.max(1, maxT - minT)) * (w - 70);
  const yOf = e => (h - 24) - ((e - minEq) / Math.max(1, maxEq - minEq)) * (h - 40);

  ctx.strokeStyle = 'rgba(148,163,184,0.35)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(54, yOf(ev.full.capital));
  ctx.lineTo(w - 16, yOf(ev.full.capital));
  ctx.stroke();

  const splitX = xOf(ev.splitTime);
  ctx.strokeStyle = 'rgba(245,158,11,0.75)';
  ctx.beginPath();
  ctx.moveTo(splitX, 14);
  ctx.lineTo(splitX, h - 24);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#f59e0b';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText('← 70% 訓練 | 30% 樣本外 →', Math.max(58, Math.min(w - 165, splitX - 72)), 13);

  ctx.strokeStyle = ev.full.returnPct >= 0 ? '#10b981' : '#ef4444';
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = xOf(p.time), y = yOf(p.equity);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.fillStyle = 'rgba(148,163,184,0.85)';
  ctx.font = '10.5px monospace';
  ctx.fillText(fmtAxis(maxEq), 4, 22);
  ctx.fillText(fmtAxis(ev.full.capital), 4, yOf(ev.full.capital) + 3);
  ctx.fillText(fmtAxis(minEq), 4, h - 24);
  if (minEq + padY <= 0) {
    ctx.fillStyle = '#ef4444';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('⚠ 帳戶權益曾跌破 0（爆倉）', 58, h - 8);
  }
}

function renderSkipNote(ev, usedCount) {
  const el = $('tw-skip-note');
  if (!el) return;
  const skipped = ev?.skipped || [];
  const parts = [twState.swapNote, '點差為暫定值（MT5 規格為浮動點差）'];
  if (usedCount != null) parts.push(`已納入 ${usedCount} 檔`);
  if (skipped.length) parts.push(`略過 ${skipped.length} 檔：${skipped.map(x => `${x.label}（${x.reason}）`).join('、')}`);
  el.textContent = parts.join(' ｜ ');
  el.hidden = false;
}

export function refreshTwStructureLab(runAsia = false) {
  const kpiGrid = $('tw-kpi-grid');
  const patBody = $('tw-pat-tbody');
  const symBody = $('tw-sym-tbody');
  const tradeBody = $('tw-trade-tbody');
  const badge = $('tw-overall-badge');
  if (!kpiGrid) return;
  const asiaOutput = $('tw-asia-result');
  if (!runAsia && asiaOutput) asiaOutput.textContent = '';
  if ($('tw-swap-diagnostic')) $('tw-swap-diagnostic').textContent = '';
  if (runAsia && twState.tf !== 'H4') {
    asiaOutput.textContent = '請切換 H4 再執行亞洲時段對照。';
    return;
  }

  const rawMap = getRawBars();
  const higherMap = getHigherBars();
  const tfSec = CSV_PERIODS[twState.tf] || CSV_PERIODS.H4;
  const slipBpsRT = twState.stress2x ? 4.0 : 2.0;
  const tfHours = tfSec / 3600;
  const exitBars = exitPeriodBars(twState.exitSel, tfHours);
  const exitLabel = twState.exitSel === 'ma5' ? 'MA5' : `SMA${exitBars}`;
  renderRiskWarn();

  const activeBars = new Map();
  const rateBars = new Map();
  for (const sym of twState.enabledSyms) {
    const bars = getBarsForTf(rawMap, higherMap, sym, tfSec);
    if (bars.length >= 70) activeBars.set(sym, bars);
    const conv = conversionSymbolFor(sym);
    if (conv && !rateBars.has(conv)) rateBars.set(conv, getBarsForTf(rawMap, higherMap, conv, tfSec));
  }

  const offset = runAsia ? $('tw-asia-offset').value : '';
  const asiaOptions = runAsia ? {
    bars: rawMap,
    signalSeconds: tfSec,
    serverOffset: offset === 'us_dst' ? getUsDstServerOffsetHours : () => Number(offset),
  } : undefined;
  const ev = runTwStructureEvaluation(
    activeBars,
    {
      capital: twState.capital,
      riskPct: twState.riskPct,
      slipBpsRT,
      maxOpenPos: twState.uncapped ? Infinity : twState.maxOpenPos,
      maxTotalRiskPct: twState.uncapped ? Infinity : effectiveTotalRiskPct(twState.riskPct, twState.maxOpenPos, twState.totalRiskCap),
      exitMaPeriod: exitBars,
      exitLabel,
      rateBars,
      asia: asiaOptions,
    },
    {
      ...DEFAULT_TW_RULES,
      scaleMode: twState.scaleMode,
      enablePullbackLong: twState.enablePullbackLong,
      enableBounceShort: twState.enableBounceShort,
      firstPullbackOnly: twState.firstPullbackOnly,
    }
  );

  renderSkipNote(ev, ev && !ev.empty ? ev.symbolsUsed.length : 0);
  if (!ev || ev.empty) {
    if (runAsia) asiaOutput.textContent = '沒有可比較的 H4 資料，請確認商品和換算匯率已匯入。';
    if (badge) {
      badge.textContent = '請先匯入 H1 / H4 CSV（至少 70 根）';
      badge.style.background = 'rgba(148,163,184,0.18)';
      badge.style.color = '#94a3b8';
    }
    kpiGrid.innerHTML = `<div class="muted" style="grid-column:1/-1;padding:8px 10px;border:1px dashed var(--border);border-radius:8px;">尚未載入足夠 H1 / H4 K 線資料</div>`;
    clearTwChart($('tw-eq-canvas'), '尚未載入足夠 H1 / H4 K 線資料');
    if (patBody) patBody.innerHTML = `<tr class="pa-empty"><td colspan="5">無資料</td></tr>`;
    if (symBody) symBody.innerHTML = `<tr class="pa-empty"><td colspan="6">無資料</td></tr>`;
    if (tradeBody) tradeBody.innerHTML = `<tr class="pa-empty"><td colspan="7">無成交紀錄</td></tr>`;
    return;
  }

  const oos = ev.outOfSample;
  const diagnostic = result => {
    const withoutSwap = result.returnPct - result.totalSwap / twState.capital * 100;
    return `淨報酬 ${fmtPct(result.returnPct)} · Swap ${fmtUsd(result.totalSwap)} · 同批成交扣除 Swap 影響後 ${fmtPct(withoutSwap)}`;
  };
  const swapDiagnostic = $('tw-swap-diagnostic');
  if (swapDiagnostic) {
    swapDiagnostic.textContent = `原版 OOS（沿用原本 21:00 UTC 日切）｜正常／雙倍滑價（固定交易明細的成本拆帳）｜${diagnostic(oos)} ／ ${diagnostic(ev.oosStress2x)}`;
  }
  if (runAsia) {
    const a = ev.asia;
    if (!a.session) {
      const missing = a.missing.length ? `缺少 M5：${a.missing.join('、')}。` : '';
      const unavailable = a.unavailable.length ? `缺少換算資料：${a.unavailable.map(row => row.label).join('、')}。` : '';
      asiaOutput.textContent = `${missing}${unavailable}${a.noOverlap ? '後 30% 樣本外沒有重疊的 M5 資料期間。' : ''}`;
    } else {
      const line = (label, result) => `${label}｜${fmtPct(result.returnPct)} · 已平倉 ${result.tradesCount} 筆 · Swap ${fmtUsd(result.totalSwap)} · 回撤 ${result.maxDdPct.toFixed(2)}%`;
      asiaOutput.textContent = [
        `共同樣本外區間（台北） ${fmtDate(a.start)} ～ ${fmtDate(a.end)}`,
        line('原策略／2 bps', a.baseline), line('原策略／4 bps', a.baselineStress),
        line('亞洲時段／2 bps', a.session), line('亞洲時段／4 bps', a.sessionStress),
        `07:00 後才有報價的清倉｜正常 ${a.session.delayedSessionExits} 筆 · 雙倍滑價 ${a.sessionStress.delayedSessionExits} 筆`,
      ].join('\n');
    }
  }
  const oosPass = oos.tradesCount > 0 && oos.returnPct > 0 && oos.maxDdPct <= 20 && ev.oosStress2x.returnPct > 0;
  if (badge) {
    badge.textContent = oosPass
      ? `✅ ${twState.tf} 後30%樣本外通過（含雙倍滑點）`
      : `⚠️ ${twState.tf} 後30%樣本外 ${fmtPct(oos.returnPct)}（DD -${oos.maxDdPct.toFixed(1)}% · ${oos.tradesCount}筆）`;
    badge.style.background = oosPass ? 'rgba(16,185,129,0.18)' : 'rgba(245,158,11,0.18)';
    badge.style.color = oosPass ? '#10b981' : '#f59e0b';
  }

  const card = (title, val, sub, color = '') =>
    `<div class="kpi-card"><div class="kpi-label">${title}</div><div class="kpi-value" style="${color}">${val}</div><div class="kpi-sub">${sub}</div></div>`;

  kpiGrid.innerHTML = [
    card('全段淨報酬 / 年化', fmtPct(ev.full.returnPct), `年化 ${fmtPct(ev.full.annPct, 1)} · ${ev.full.days.toFixed(0)} 天`, ev.full.returnPct >= 0 ? 'color:#10b981' : 'color:#ef4444'),
    card('後30% 樣本外報酬', fmtPct(oos.returnPct), `雙倍滑點：${fmtPct(ev.oosStress2x.returnPct)} · ${oos.tradesCount} 筆`, oos.returnPct >= 0 ? 'color:#10b981' : 'color:#ef4444'),
    card('最大回撤 (門檻≤20%)', `-${ev.full.maxDdPct.toFixed(2)}%`, `樣本外 DD -${oos.maxDdPct.toFixed(2)}% · Calmar ${ev.full.calmar.toFixed(2)}`, ev.full.maxDdPct <= 20 ? 'color:#10b981' : 'color:#ef4444'),
    card('成交筆數 / 月均頻率', `${ev.full.tradesCount} 筆`, `月均 ${ev.full.monthlyTrades.toFixed(1)} 筆 · 0.01手跳單 ${ev.full.minLotSkips}`, ''),
    card('勝率 / PF / 平均 R', `${ev.full.winRate.toFixed(1)}%`, `PF ${ev.full.profitFactor.toFixed(2)} · 均 ${ev.full.avgR >= 0 ? '+' : ''}${ev.full.avgR.toFixed(2)}R`, ''),
    card(`平均持倉 · 出場 ${exitLabel}`, `${ev.full.avgHoldHours.toFixed(1)} 小時`, `≈ ${(ev.full.avgHoldHours / 24).toFixed(1)} 天 · 時框 ${twState.tf}`, ''),
    card('隔夜費 / 點差佣金滑價', fmtUsd(ev.full.totalSwap), `每筆隔夜費 ${fmtUsd(ev.full.avgSwapPerTrade)} · 成本 -$${ev.full.totalSpreadComm.toFixed(2)}`, ev.full.totalSwap >= 0 ? 'color:#10b981' : 'color:#ef4444'),
    card('被上限擋掉的訊號', twState.uncapped ? '不限（對照）' : `${ev.full.capBlocks} 筆`, twState.uncapped ? '同一批交易比較出場' : `持倉上限 ${twState.maxOpenPos} 檔 · 總風險 ${effectiveTotalRiskPct(twState.riskPct, twState.maxOpenPos, twState.totalRiskCap)}%`, ''),
  ].join('');

  drawTwChart($('tw-eq-canvas'), ev);

  if (patBody) {
    patBody.innerHTML = ev.full.perPattern.map(p => {
      const wr = p.trades ? `${((p.wins / p.trades) * 100).toFixed(1)}%` : '—';
      const avgR = p.trades ? `${p.sumR / p.trades >= 0 ? '+' : ''}${(p.sumR / p.trades).toFixed(2)}R` : '—';
      return `<tr>
        <td><strong>${p.label}</strong></td>
        <td>${p.trades}</td>
        <td>${wr}</td>
        <td>${avgR}</td>
        <td style="font-weight:700;color:${p.net >= 0 ? '#10b981' : '#ef4444'}">${fmtUsd(p.net)}</td>
      </tr>`;
    }).join('');
  }

  if (symBody) {
    symBody.innerHTML = ev.full.perSym.map(s => {
      const wr = s.trades ? `${((s.wins / s.trades) * 100).toFixed(1)}%` : '—';
      return `<tr>
        <td><strong>${s.label}</strong></td>
        <td>${s.trades} <span class="muted">(跳${s.minLotSkips})</span></td>
        <td>${wr}</td>
        <td>${fmtUsd(s.gross)}</td>
        <td class="muted">-${(s.spread + s.comm + s.slip).toFixed(2)} / ${fmtUsd(s.swap)}</td>
        <td style="font-weight:700;color:${s.net >= 0 ? '#10b981' : '#ef4444'}">${fmtUsd(s.net)}</td>
      </tr>`;
    }).join('') || `<tr class="pa-empty"><td colspan="6">無資料</td></tr>`;
  }

  if (tradeBody) {
    const recent = ev.full.trades.slice(-60).reverse();
    tradeBody.innerHTML = recent.map(t => `<tr>
      <td>${t.id}</td>
      <td class="pa-l">${t.label}</td>
      <td class="pa-l">${t.patternLabel} ${t.side > 0 ? '🟢多' : '🔴空'}</td>
      <td class="pa-l">${fmtDate(t.entryTime)}</td>
      <td>${t.lots.toFixed(2)}</td>
      <td class="pa-l">${t.reason}</td>
      <td style="font-weight:700;color:${t.netUsd >= 0 ? '#10b981' : '#ef4444'}">${fmtUsd(t.netUsd)} (${t.rMult >= 0 ? '+' : ''}${t.rMult.toFixed(2)}R)</td>
    </tr>`).join('') || `<tr class="pa-empty"><td colspan="7">本次設定無成交紀錄</td></tr>`;
  }
}

function renderRiskWarn() {
  const el = $('tw-risk-warn');
  if (!el) return;
  const eff = effectiveTotalRiskPct(twState.riskPct, twState.maxOpenPos, twState.totalRiskCap);
  const full = Math.floor(eff / twState.riskPct + 1e-9);
  const msgs = [];
  if (twState.uncapped) {
    msgs.push('⚠️ 對照模式：不限持倉與總風險，只用來比較出場長度，不代表可實盤的風險。');
  } else {
    if (full < twState.maxOpenPos) {
      msgs.push(`目前總風險 ${eff}% ÷ 單筆 ${twState.riskPct}% = 最多 ${full} 筆滿風險單；第 ${full + 1} 筆起會縮小手數或被擋。想要 ${twState.maxOpenPos} 筆滿風險：總風險設 ${twState.riskPct * twState.maxOpenPos}%，或把單筆降到 ${(eff / twState.maxOpenPos).toFixed(1)}%。`);
    }
    if (eff > 8) msgs.push(`⚠️ 總風險 ${eff}% 偏高：美元相關貨幣對常同向，${full} 筆同時停損約等於帳戶 -${eff}%。`);
  }
  el.hidden = msgs.length === 0;
  el.innerHTML = msgs.join('<br>');
}

export function initTwStructureLab(rawGetter, higherGetter) {
  getRawBars = rawGetter;
  getHigherBars = higherGetter;

  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('change', () => { fn(el); refreshTwStructureLab(); }); };
  bind('tw-sel-tf', el => { twState.tf = el.value; });
  bind('tw-sel-scale', el => { twState.scaleMode = el.value; });
  bind('tw-sel-risk', el => { twState.riskPct = Number(el.value) || 2.0; });
  bind('tw-capital', el => { twState.capital = Math.max(100, Number(el.value) || 3000); });
  bind('tw-chk-pb', el => { twState.enablePullbackLong = el.checked; });
  bind('tw-chk-bs', el => { twState.enableBounceShort = el.checked; });
  bind('tw-sel-riskcap', el => { twState.totalRiskCap = Math.max(1, Number(el.value) || 4); });
  bind('tw-sel-maxopen', el => { twState.maxOpenPos = Math.max(1, Number(el.value) || 2); });
  bind('tw-sel-exit', el => { twState.exitSel = el.value || 'ma5'; });
  bind('tw-chk-uncapped', el => { twState.uncapped = !!el.checked; });
  bind('tw-chk-first', el => { twState.firstPullbackOnly = el.checked; });
  bind('tw-chk-stress', el => { twState.stress2x = el.checked; });

  for (const btn of document.querySelectorAll('[data-tw-capital]')) {
    btn.addEventListener('click', () => {
      twState.capital = Number(btn.dataset.twCapital);
      const inp = $('tw-capital');
      if (inp) inp.value = String(twState.capital);
      refreshTwStructureLab();
    });
  }
  $('tw-asia-offset')?.addEventListener('change', () => { $('tw-asia-result').textContent = ''; });
  $('tw-asia-run')?.addEventListener('click', event => {
    const button = event.currentTarget;
    const output = $('tw-asia-result');
    button.disabled = true;
    output.textContent = '正在比較…';
    setTimeout(() => {
      try { refreshTwStructureLab(true); }
      catch (error) { output.textContent = `比較失敗：${error.message}`; }
      finally { button.disabled = false; }
    }, 0);
  });
  buildSymbolPicker();
  loadBrokerSwap();
}

// Verified broker-swap-pro.json takes priority; the other FX pairs keep the built-in screenshot table.
function loadBrokerSwap() {
  fetch('./broker-swap-pro.json')
    .then(r => (r.ok ? r.json() : null))
    .then(json => {
      const applied = applyBrokerSwapOverrides(json);
      const fxApplied = applied.filter(sym => !PA_SYMBOLS.includes(sym));
      twState.swapNote = applied.length
        ? `隔夜費：${fxApplied.length ? fxApplied.length + ' 檔外匯 + ' : ''}${applied.length - fxApplied.length} 檔商品取自 broker-swap-pro.json，其餘外匯取自 MT5 規格截圖（2026-12-08）`
        : '隔夜費：使用內建 MT5 規格截圖數值（2026-12-08）';
      refreshTwStructureLab();
    })
    .catch(() => {
      twState.swapNote = '隔夜費：無法讀取 broker-swap-pro.json，改用內建 MT5 規格截圖數值（2026-12-08）';
      refreshTwStructureLab();
    });
}

const SYMBOL_GROUPS = [
  { title: '原商品', syms: PA_SYMBOLS },
  { title: '美元主要貨幣對', syms: FX_MAJOR_SYMBOLS },
  { title: '外匯交叉盤', syms: FX_CROSS_SYMBOLS },
  { title: '美元異國貨幣對', syms: FX_EXOTIC_SYMBOLS },
];

function buildSymbolPicker() {
  const host = $('tw-sym-picker');
  if (!host) return;
  host.innerHTML = SYMBOL_GROUPS.map((g, gi) => `
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;">
      <strong style="min-width:118px;">${g.title}</strong>
      <button type="button" class="btn btn-sm" data-tw-grp="${gi}" data-on="1">全選</button>
      <button type="button" class="btn btn-sm" data-tw-grp="${gi}" data-on="0">全不選</button>
      ${g.syms.map(sym => `<label style="display:inline-flex;align-items:center;gap:3px;cursor:pointer;">
        <input class="tw-sym-chk" data-sym="${sym}" type="checkbox" ${twState.enabledSyms.has(sym) ? 'checked' : ''}> ${TW_SPECS[sym].label}</label>`).join('')}
    </div>`).join('');
  host.addEventListener('change', ev => {
    const chk = ev.target.closest('.tw-sym-chk');
    if (!chk) return;
    if (chk.checked) twState.enabledSyms.add(chk.dataset.sym);
    else twState.enabledSyms.delete(chk.dataset.sym);
    refreshTwStructureLab();
  });
  host.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-tw-grp]');
    if (!btn) return;
    const on = btn.dataset.on === '1';
    for (const sym of SYMBOL_GROUPS[Number(btn.dataset.twGrp)].syms) {
      if (on) twState.enabledSyms.add(sym); else twState.enabledSyms.delete(sym);
    }
    host.querySelectorAll('.tw-sym-chk').forEach(c => { c.checked = twState.enabledSyms.has(c.dataset.sym); });
    refreshTwStructureLab();
  });
}
