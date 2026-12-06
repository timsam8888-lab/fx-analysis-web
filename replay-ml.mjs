import { DAY, ML_SYMBOLS, normalizeRows, runMlRegimePortfolio } from './replay-ml-engine.mjs?v=20261206ml1';
import { parseMt5 } from './replay-research-engine.mjs?v=20261206res1';
import { readRecentReplayIndex, readRecentReplayRange } from './replay-recent.mjs?v=1';

const LC = window.LightweightCharts;
const $ = id => document.getElementById(id);

const IDB_NAME = 'fx_audit_mt5_bars_v1';
const IDB_STORE = 'bars';

const ACCT_PRESETS = {
  '3000u-std': { capital: 3000, accountType: 'standard' },
  '500u-std':  { capital: 500,  accountType: 'standard' },
  '100u-cent': { capital: 100,  accountType: 'cent' },
};

const RISK_PROFILES = {
  safe:     { baseRiskPct: 0.6, maxDdCapPct: 8,  dailyLossPct: 1.5, minConfidence: 0.10, maxDailyArms: 2 },
  balanced: { baseRiskPct: 0.9, maxDdCapPct: 10, dailyLossPct: 2.0, minConfidence: 0.06, maxDailyArms: 2 },
  strict:   { baseRiskPct: 0.8, maxDdCapPct: 10, dailyLossPct: 2.0, minConfidence: 0.15, maxDailyArms: 2 },
};

const state = {
  theme: 'dark',
  acct: '3000u-std',
  archiveBarsBySym: new Map(),
  customBarsBySym: new Map(),
  barsBySym: new Map(),
  lastResult: null,
};

let equityChart = null;
let equitySeries = null;
let equityBaseline = null;

function setStatus(msg, mode = 'ok') {
  $('status-text').textContent = msg;
  $('status-dot').className = `status-dot ${mode}`;
}

const fmtMoney = v => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)} u` : '—');
const fmtR = v => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}R` : '—');
const fmtPrice = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : '—');

const twDateFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
});
const twTsFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const fmtDate = s => twDateFmt.format((s + 8 * 3600) * 1000);
const fmtTs = s => twTsFmt.format(s * 1000);

function openBarsDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadSavedCustomBars() {
  const map = new Map();
  try {
    const db = await openBarsDb();
    await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) {
          if (Array.isArray(cur.value) && cur.value.length) map.set(String(cur.key), cur.value);
          cur.continue();
        } else resolve();
      };
      req.onerror = () => resolve();
    });
  } catch {}
  return map;
}

async function saveCustomBarsSymbol(symbol, rows) {
  try {
    const db = await openBarsDb();
    await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(rows, symbol);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

async function clearSavedCustomBars() {
  try {
    const db = await openBarsDb();
    await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

function detectAndParseMt5(text, archBars) {
  let bestOffset = 2;
  let bestRows = parseMt5(text, 2);
  if (archBars && archBars.length > 20) {
    const archMap = new Map(archBars.map(b => [b[0], b[4]]));
    let bestErr = Infinity;
    for (const off of [0, 2, 3, -5, -4, 8]) {
      let rows;
      try { rows = parseMt5(text, off); } catch { continue; }
      let hits = 0, errSum = 0;
      for (let i = Math.max(0, rows.length - 1200); i < rows.length; i++) {
        const ref = archMap.get(rows[i][0]);
        if (ref != null) {
          hits++;
          errSum += Math.abs(rows[i][4] - ref) / ref;
        }
      }
      if (hits >= 10) {
        const avgErr = errSum / hits;
        if (avgErr < bestErr) {
          bestErr = avgErr;
          bestOffset = off;
          bestRows = rows;
        }
      }
    }
  }
  return { rows: bestRows.map(r => r.slice(0, 6)), offsetHours: bestOffset };
}

function chartThemeOpts(theme) {
  const dark = theme === 'dark';
  return {
    layout: { background: { color: dark ? '#0b1220' : '#ffffff' }, textColor: dark ? '#94a3b8' : '#475569' },
    grid: { vertLines: { color: dark ? '#1e293b' : '#e2e8f0' }, horzLines: { color: dark ? '#1e293b' : '#e2e8f0' } },
    timeScale: { borderColor: dark ? '#1e293b' : '#cbd5e1', timeVisible: true },
    rightPriceScale: { borderColor: dark ? '#1e293b' : '#cbd5e1' },
  };
}

function initChart() {
  const el = $('ml-equity-chart');
  equityChart = LC.createChart(el, {
    ...chartThemeOpts(state.theme),
    width: el.clientWidth || 800,
    height: 290,
    crosshair: { mode: LC.CrosshairMode.Normal },
  });
  equitySeries = equityChart.addSeries(LC.AreaSeries, {
    lineColor: '#0ea5e9',
    topColor: 'rgba(14, 165, 233, 0.28)',
    bottomColor: 'rgba(14, 165, 233, 0.02)',
    lineWidth: 2,
  });
  new ResizeObserver(() => {
    if (equityChart) equityChart.applyOptions({ width: el.clientWidth });
  }).observe(el);
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  $('theme-btn').textContent = theme === 'dark' ? '☀️ 淺色' : '🌙 深色';
  try { localStorage.setItem('fx_replay_theme_v1', theme); } catch {}
  if (equityChart) equityChart.applyOptions(chartThemeOpts(theme));
}

function rebuildMergedBars() {
  let hasAnyCustom = false;
  let maxSpan = 0;
  for (const meta of ML_SYMBOLS) {
    const arch = state.archiveBarsBySym.get(meta.symbol) ?? [];
    const custom = state.customBarsBySym.get(meta.symbol) ?? [];
    const merged = normalizeRows([...arch, ...custom]);
    state.barsBySym.set(meta.symbol, merged);
    const slotEl = $(`mslot-${meta.symbol}`);
    if (merged.length) {
      const span = Math.round((merged.at(-1)[0] - merged[0][0]) / DAY);
      if (span > maxSpan) maxSpan = span;
      const isCustom = custom.length > 0;
      if (isCustom) hasAnyCustom = true;
      if (slotEl) {
        slotEl.textContent = isCustom ? `✅ 已匯入 (${span}天)` : `(雲端 ${span}天)`;
        slotEl.className = isCustom ? 'pos' : 'muted';
      }
    } else if (slotEl) {
      slotEl.textContent = '(無資料)';
      slotEl.className = 'muted';
    }
  }
  const clr = $('btn-clear-ml-bars');
  if (clr) clr.hidden = !hasAnyCustom;
  // Auto-clamp testDays when only 25d cloud archive exists
  if (maxSpan > 0 && maxSpan < 45 && Number($('m-days').value) > 20) {
    $('m-days').value = '14';
  } else if (maxSpan >= 140 && Number($('m-days').value) < 60) {
    $('m-days').value = '150';
  }
}

function readConfig() {
  const acct = ACCT_PRESETS[state.acct] || ACCT_PRESETS['3000u-std'];
  const testDays = Math.max(7, Math.min(155, Math.round(Number($('m-days').value) || 150)));
  $('m-days').value = testDays;
  return {
    capital: acct.capital,
    accountType: acct.accountType,
    baseRiskPct: Math.max(0.1, Math.min(3.0, Number($('m-risk').value) || 0.6)),
    maxDdCapPct: Math.max(3, Math.min(25, Number($('m-ddcap').value) || 10)),
    dailyLossPct: Math.max(0.5, Math.min(10, Number($('m-dayloss').value) || 2.0)),
    minConfidence: Number($('m-conf').value) || 0.10,
    maxDailyArms: Number($('m-maxarms').value) || 2,
    maxOpenPos: Number($('m-maxarms').value) || 2,
    warmupDays: testDays >= 60 ? 35 : 10,
    testDays,
  };
}

function runSimulation() {
  setStatus('正在執行線上嶺迴歸 ML 訓練與 10% 控回檔逐根模擬…', 'busy');
  setTimeout(() => {
    const cfg = readConfig();
    const res = runMlRegimePortfolio(state.barsBySym, cfg);
    if (res.error) {
      setStatus(res.error, 'err');
      return;
    }
    state.lastResult = res;
    renderResult(res, cfg);
    setStatus(`ML 運算完成（候選臂 ${res.armCount} 組 · 樣本外 ${res.totalSimDays} 天 · 零未來函數重訓）`, 'ok');
  }, 15);
}

function renderResult(res, cfg) {
  // 1. Live Recommendation Banner
  const live = res.liveRecommendation;
  $('ml-live-regime').textContent = `偵測盤勢：${live.regimeSummary}`;
  if (live.picked.length) {
    $('ml-live-picks').innerHTML = live.picked.map(p => {
      const tagCls = p.arm.style === 'trend' ? 'ml-tag-trend' : 'ml-tag-revert';
      const tagTxt = p.arm.style === 'trend' ? '順勢' : '回歸';
      return `<span class="pos"><strong>${p.arm.pair}</strong></span> · ${p.arm.strategyName} <span class="ml-tag ${tagCls}">${tagTxt} 1:${p.arm.rr}</span> <span class="muted">(ML信心 +${p.mlScore.toFixed(2)})</span>`;
    }).join(' &nbsp;＋&nbsp; ');
  } else {
    $('ml-live-picks').innerHTML = `<span class="warn"><strong>⏸ 今日建議全場空手觀望（現金為王）</strong> — 目前無候選臂達到 ML 信心門檻 +${cfg.minConfidence.toFixed(2)}</span>`;
  }

  const ddOk = res.maxDdPct <= cfg.maxDdCapPct + 0.5;
  $('ml-dd-badge').innerHTML = ddOk
    ? `<span class="pill pill-tp">✅ 最大回檔 -${res.maxDdPct.toFixed(1)}%（控制在 ${cfg.maxDdCapPct}% 目標內）</span>`
    : `<span class="pill pill-sl">⚠️ 最大回檔 -${res.maxDdPct.toFixed(1)}%（超過 ${cfg.maxDdCapPct}%）</span>`;

  // 2. KPI Cards
  $('mk-equity').textContent = `${res.endEquity.toFixed(2)} u`;
  $('mk-equity').className = `kpi-val ${res.netUsd >= 0 ? 'pos' : 'neg'}`;
  $('mk-ret').textContent = `${fmtMoney(res.netUsd)} (${res.retPct >= 0 ? '+' : ''}${res.retPct.toFixed(1)}%)`;

  $('mk-dd').textContent = `-${res.maxDdPct.toFixed(1)}%`;
  $('mk-dd').className = `kpi-val ${ddOk ? 'pos' : 'neg'}`;
  $('mk-dd-sub').textContent = `最大回撤 -${res.maxDdUsd.toFixed(2)} u · 硬煞車攔截 ${res.skippedByDdBrake} 筆`;

  const pfTxt = res.pf === Infinity ? '∞' : res.pf.toFixed(2);
  $('mk-pf').textContent = `PF ${pfTxt} / Calmar ${res.calmar.toFixed(2)}`;
  $('mk-pf').className = `kpi-val ${res.pf >= 1.3 ? 'pos' : res.pf >= 1.0 ? '' : 'neg'}`;
  $('mk-calmar').textContent = res.pf >= 1.3 ? '風險報酬結構優良' : (res.pf >= 1.0 ? '微幅正期望' : '建議提高信心門檻');

  $('mk-wr').textContent = res.trades.length ? `${res.winRate.toFixed(1)}% (${res.wins}勝/${res.losses}負)` : '—';
  $('mk-netr').textContent = `累計淨 ${fmtR(res.netR)} · 共 ${res.trades.length} 筆平倉`;

  // 3. Rolling 7d / 30d / 90d & Style Strip
  const winCards = res.windows.map(w => {
    if (!w.total) {
      return `<div class="ml-win-card"><span class="kpi-label">滾動 ${w.days} 天驗證</span><strong class="muted">樣本不足</strong><span class="kpi-sub">需更長歷史天數</span></div>`;
    }
    const pos = w.total - w.negative;
    const rate = (pos / w.total) * 100;
    const cls = rate >= 70 ? 'pos' : rate >= 50 ? 'warn' : 'neg';
    return `
      <div class="ml-win-card">
        <span class="kpi-label">滾動 ${w.days} 天正報酬率</span>
        <strong class="${cls}" style="font-size:16px;">${rate.toFixed(1)}% (${pos}/${w.total})</strong>
        <span class="kpi-sub">最差單窗 ${w.worst >= 0 ? '+' : ''}${w.worst.toFixed(1)}%</span>
      </div>`;
  });

  const trSt = res.styleStats.trend;
  const rvSt = res.styleStats.revert;
  winCards.push(`
    <div class="ml-win-card">
      <span class="kpi-label">空手避險天數（現金為王）</span>
      <strong style="font-size:16px;">${res.cashDaysCount} / ${res.totalSimDays} 天</strong>
      <span class="kpi-sub">盤勢不明主動退場比例 ${((res.cashDaysCount / Math.max(1, res.totalSimDays)) * 100).toFixed(0)}%</span>
    </div>
    <div class="ml-win-card">
      <span class="kpi-label">順勢 vs 回歸 策略貢獻</span>
      <strong style="font-size:13.5px;">順勢 <span class="${trSt.netUsd >= 0 ? 'pos' : 'neg'}">${fmtMoney(trSt.netUsd)}</span> · 回歸 <span class="${rvSt.netUsd >= 0 ? 'pos' : 'neg'}">${fmtMoney(rvSt.netUsd)}</span></strong>
      <span class="kpi-sub">順勢 ${trSt.trades}筆 ｜ 回歸 ${rvSt.trades}筆</span>
    </div>
  `);
  $('ml-win-strip').innerHTML = winCards.join('');

  // 4. Chart
  $('ml-chart-sub').textContent = `起始 ${cfg.capital}u · 基礎風險 ${cfg.baseRiskPct}% · 門檻 +${cfg.minConfidence} · 同族群互斥(${cfg.maxDailyArms})`;
  equitySeries.setData(res.equityPoints);
  if (equityBaseline) {
    equitySeries.removePriceLine(equityBaseline);
    equityBaseline = null;
  }
  equityBaseline = equitySeries.createPriceLine({
    price: cfg.capital,
    color: '#64748b',
    lineWidth: 1,
    lineStyle: LC.LineStyle.Dashed,
    title: `起始 ${cfg.capital}u`,
  });
  equityChart.timeScale().fitContent();

  // 5. Daily Allocation Log Table
  $('cnt-ml-daily').textContent = res.dailyLog.length;
  const dtbody = $('ml-daily-tbody');
  dtbody.replaceChildren();
  for (const row of [...res.dailyLog].reverse()) {
    const tr = document.createElement('tr');
    const picksHtml = row.picked.length
      ? row.picked.map(p => {
          const tagCls = p.arm.style === 'trend' ? 'ml-tag-trend' : 'ml-tag-revert';
          return `<strong>${p.arm.pair}</strong>·${p.arm.strategyName} <span class="ml-tag ${tagCls}">1:${p.arm.rr}</span> <span class="muted">(+${p.mlScore.toFixed(2)})</span>`;
        }).join('<br>')
      : '<span class="warn">⏸ 全場空手觀望（信心不足）</span>';
    const scalePct = Math.round(row.riskScale * 100);
    const scaleHtml = scalePct === 0
      ? '<span class="pill pill-sl">🛑 硬煞車 0%</span>'
      : (scalePct < 100 ? `<span class="pill pill-time">🛡️ 減倉 ${scalePct}%</span>` : '<span class="pill pill-tp">正常 100%</span>');

    tr.innerHTML = `
      <td><strong>${fmtDate(row.dayStart)}</strong></td>
      <td style="font-size:11.5px;" class="muted">${row.regimeSummary}</td>
      <td style="font-size:11.5px;line-height:1.45;">${picksHtml}</td>
      <td>${scaleHtml}</td>
      <td>${row.trades} 筆 (${row.wins}勝)</td>
      <td class="${row.pnlUsd > 0 ? 'pos' : row.pnlUsd < 0 ? 'neg' : 'muted'}"><strong>${fmtMoney(row.pnlUsd)}</strong> <span class="muted">(${fmtR(row.pnlR)})</span></td>
    `;
    dtbody.append(tr);
  }

  // 6. Trades Table
  $('cnt-ml-trades').textContent = res.trades.length;
  const ttbody = $('ml-trades-tbody');
  ttbody.replaceChildren();
  if (!res.trades.length) {
    ttbody.innerHTML = '<tr><td colspan="10" class="empty-cell">此信心門檻下無成交紀錄 — 可稍微放寬 ML 信心門檻或切換 3000u / 100u 美分倉</td></tr>';
  } else {
    for (const t of [...res.trades].reverse()) {
      const tr = document.createElement('tr');
      const rc = t.reason.includes('止盈') ? 'pill-tp' : (t.reason.includes('停損') ? 'pill-sl' : 'pill-time');
      const stCls = t.style === 'trend' ? 'ml-tag-trend' : 'ml-tag-revert';
      tr.innerHTML = `
        <td>#${t.id}</td>
        <td><strong>${t.pair}</strong></td>
        <td>${t.strategyName} <span class="ml-tag ${stCls}">${t.style === 'trend' ? '順勢' : '回歸'} 1:${t.rr}</span></td>
        <td><span class="pill ${t.side > 0 ? 'pill-buy' : 'pill-sell'}">${t.side > 0 ? '做多' : '做空'}</span></td>
        <td>${t.lots.toFixed(t.volDecimals)} <span class="muted">(${Math.round(t.riskScale * 100)}%)</span></td>
        <td>${fmtTs(t.entryTime)} → ${fmtTs(t.exitTime)}</td>
        <td>${fmtPrice(t.entry, t.digits)} / ${fmtPrice(t.exit, t.digits)}</td>
        <td><span class="pill ${rc}">${t.reason}</span></td>
        <td class="${t.netUsd >= 0 ? 'pos' : 'neg'}"><strong>${fmtMoney(t.netUsd)}</strong> (${fmtR(t.rMult)})</td>
        <td>${t.balanceAfter.toFixed(2)} u</td>
      `;
      ttbody.append(tr);
    }
  }
}

async function runOptimizationMatrix() {
  const tbody = $('ml-matrix-tbody');
  const btn = $('btn-run-matrix');
  if (btn) btn.disabled = true;
  tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">正在掃描 12 組「信心門檻 × 族群數 × 基礎風險」的樣本外控回檔表現…</td></tr>';

  const baseCfg = readConfig();
  const grid = [
    { conf: 0.02, arms: 2, risk: 0.6 },
    { conf: 0.06, arms: 1, risk: 0.6 },
    { conf: 0.06, arms: 2, risk: 0.6 },
    { conf: 0.06, arms: 2, risk: 0.9 },
    { conf: 0.06, arms: 3, risk: 0.6 },
    { conf: 0.10, arms: 1, risk: 0.8 },
    { conf: 0.10, arms: 2, risk: 0.6 },
    { conf: 0.10, arms: 2, risk: 0.9 },
    { conf: 0.10, arms: 3, risk: 0.6 },
    { conf: 0.15, arms: 2, risk: 0.8 },
    { conf: 0.15, arms: 3, risk: 0.8 },
    { conf: 0.22, arms: 2, risk: 1.0 },
  ];

  const rows = [];
  for (const g of grid) {
    await new Promise(r => setTimeout(r, 10));
    const r = runMlRegimePortfolio(state.barsBySym, {
      ...baseCfg,
      minConfidence: g.conf,
      maxDailyArms: g.arms,
      maxOpenPos: g.arms,
      baseRiskPct: g.risk,
    });
    if (!r.error) rows.push({ g, r });
  }

  // Sort: prioritize DD <= maxDdCapPct, then Calmar & Net Return
  rows.sort((a, b) => {
    const aOk = a.r.maxDdPct <= baseCfg.maxDdCapPct + 0.5 ? 1 : 0;
    const bOk = b.r.maxDdPct <= baseCfg.maxDdCapPct + 0.5 ? 1 : 0;
    if (aOk !== bOk) return bOk - aOk;
    return b.r.retPct - a.r.retPct || a.r.maxDdPct - b.r.maxDdPct;
  });

  $('cnt-ml-matrix').textContent = rows.length;
  tbody.replaceChildren();
  for (let i = 0; i < rows.length; i++) {
    const { g, r } = rows[i];
    const w7 = r.windows[0];
    const w30 = r.windows[1];
    const w7Txt = w7.total ? `${(((w7.total - w7.negative) / w7.total) * 100).toFixed(0)}%` : '—';
    const w30Txt = w30.total ? `${(((w30.total - w30.negative) / w30.total) * 100).toFixed(0)}%` : '—';
    const ddOk = r.maxDdPct <= baseCfg.maxDdCapPct + 0.5;
    const tr = document.createElement('tr');
    tr.className = 'is-clickable';
    tr.title = '點擊立即套用此組 ML 抗回檔參數';
    tr.innerHTML = `
      <td><strong>#${i + 1}</strong> ${ddOk ? '<span class="pill pill-tp">DD達標</span>' : ''}</td>
      <td>門檻 <strong>+${g.conf.toFixed(2)}</strong> · ${g.arms} 族群 · 風險 ${g.risk}%</td>
      <td class="${r.netUsd >= 0 ? 'pos' : 'neg'}"><strong>${r.endEquity.toFixed(2)} u</strong> (${r.retPct >= 0 ? '+' : ''}${r.retPct.toFixed(1)}%)</td>
      <td class="${ddOk ? 'pos' : 'neg'}"><strong>-${r.maxDdPct.toFixed(1)}%</strong></td>
      <td>${r.pf === Infinity ? '∞' : r.pf.toFixed(2)}</td>
      <td>${w7Txt}</td>
      <td>${w30Txt}</td>
      <td>${r.cashDaysCount}/${r.totalSimDays} 天</td>
    `;
    tr.addEventListener('click', () => {
      $('m-conf').value = String(g.conf);
      $('m-maxarms').value = String(g.arms);
      $('m-risk').value = String(g.risk);
      runSimulation();
    });
    tbody.append(tr);
  }
  if (btn) btn.disabled = false;
}

function setTab(tab) {
  document.querySelectorAll('[data-ml-tab]').forEach(b => b.classList.toggle('is-active', b.dataset.mlTab === tab));
  $('ml-pane-daily').hidden = tab !== 'daily';
  $('ml-pane-matrix').hidden = tab !== 'matrix';
  $('ml-pane-trades').hidden = tab !== 'trades';
}

async function boot() {
  try {
    const saved = localStorage.getItem('fx_replay_theme_v1');
    if (saved === 'light' || saved === 'dark') state.theme = saved;
  } catch {}
  applyTheme(state.theme);
  initChart();

  $('theme-btn').addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));
  $('btn-run-ml').addEventListener('click', () => runSimulation());
  $('btn-run-matrix').addEventListener('click', () => void runOptimizationMatrix());

  for (const id of ['m-days', 'm-risk', 'm-ddcap', 'm-dayloss', 'm-conf', 'm-maxarms']) {
    $(id).addEventListener('change', () => runSimulation());
  }

  document.querySelectorAll('.btn-acct').forEach(btn => {
    btn.addEventListener('click', () => {
      state.acct = btn.dataset.acct;
      document.querySelectorAll('.btn-acct').forEach(b => b.classList.toggle('is-active', b === btn));
      runSimulation();
    });
  });

  document.querySelectorAll('.btn-profile').forEach(btn => {
    btn.addEventListener('click', () => {
      const prof = RISK_PROFILES[btn.dataset.profile];
      if (!prof) return;
      document.querySelectorAll('.btn-profile').forEach(b => b.classList.toggle('is-active', b === btn));
      $('m-risk').value = String(prof.baseRiskPct);
      $('m-ddcap').value = String(prof.maxDdCapPct);
      $('m-dayloss').value = String(prof.dailyLossPct);
      $('m-conf').value = String(prof.minConfidence);
      $('m-maxarms').value = String(prof.maxDailyArms);
      runSimulation();
    });
  });

  document.querySelectorAll('[data-ml-tab]').forEach(btn => {
    btn.addEventListener('click', () => setTab(btn.dataset.mlTab));
  });

  document.querySelectorAll('.ml-mt5-input').forEach(input => {
    input.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      const sym = input.dataset.symbol;
      if (!file || !sym) return;
      setStatus(`正在解析 ${sym}（${file.name}）…`, 'busy');
      try {
        const text = await file.text();
        const arch = state.archiveBarsBySym.get(sym) ?? [];
        const { rows, offsetHours } = detectAndParseMt5(text, arch);
        e.target.value = '';
        const mergedCustom = normalizeRows([...(state.customBarsBySym.get(sym) ?? []), ...rows]);
        state.customBarsBySym.set(sym, mergedCustom);
        await saveCustomBarsSymbol(sym, mergedCustom);
        rebuildMergedBars();
        runSimulation();
        setStatus(`已匯入 ${sym}（UTC${offsetHours >= 0 ? '+' : ''}${offsetHours}），已與檢視室同步！`, 'ok');
      } catch (err) {
        e.target.value = '';
        setStatus(`匯入 ${sym} 失敗：${err.message}`, 'err');
      }
    });
  });

  $('btn-clear-ml-bars')?.addEventListener('click', async () => {
    state.customBarsBySym.clear();
    await clearSavedCustomBars();
    rebuildMergedBars();
    runSimulation();
  });

  setStatus('正在讀取你瀏覽器已匯入的 187 天 MT5 歷史與雲端 K 線…', 'busy');
  try {
    const [savedCustom, index] = await Promise.all([
      loadSavedCustomBars(),
      readRecentReplayIndex().catch(() => null),
    ]);
    state.customBarsBySym = savedCustom;
    const ranges = index ? ML_SYMBOLS.map(s => index.coverage?.[s.symbol]?.[1]).filter(Number.isFinite) : [];
    const archEnd = ranges.length ? Math.min(...ranges) + 300 : 0;
    let blocks = [];
    if (archEnd > 0) {
      blocks = await readRecentReplayRange(archEnd - 40 * DAY, archEnd, { strict: false }).catch(() => []);
    }
    for (const meta of ML_SYMBOLS) {
      const arch = blocks.flatMap(b => b[meta.symbol] ?? []);
      state.archiveBarsBySym.set(meta.symbol, normalizeRows(arch));
    }
    rebuildMergedBars();
    runSimulation();
  } catch (err) {
    setStatus(`載入失敗：${err.message}`, 'err');
  }
}

void boot();
