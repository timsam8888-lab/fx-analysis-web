/**
 * Index IBS Studio UI Controller (Scaffold & Layout State)
 *
 * Architecture handoff for Codex:
 *   - Wire `research/ibs/ibs_engine.mjs` + `broker-swap-pro.json` inside `runIbsBacktest()` below.
 *   - Parse uploaded M5 CSV files via `parseReplayCsv` from `./replay-csv-history.mjs`
 *     (or load pre-processed archive data) and populate `state.barsBySym`.
 *   - Keep UI rendering functions (`renderKpis`, `renderEquityChart`, `renderTables`) intact.
 */

const $ = id => document.getElementById(id);

// Locked pre-registration benchmark (2016-01 to 2026-11) displayed before local CSV is loaded
const BENCHMARK_SUMMARY = Object.freeze({
  trades: 956,
  tradesPerYear: 88,
  winRate: 57.6,
  avgVolR: 0.165,
  avgVolRPro: 0.10,
  randomVolR: 0.035,
  sharpe: 0.84,
  sharpe2x: 0.78,
  annPct: 12.5,
  maxDdPct: 22.9,
  perSym: [
    { label: 'NASUSD', trades: 478, skips: 0, winRate: 58.2, avgR: 0.192, costNote: '基準研究', netNote: '正期望值' },
    { label: 'SPXUSD', trades: 478, skips: 0, winRate: 57.0, avgR: 0.137, costNote: '基準研究', netNote: '正期望值' },
  ],
});

// Approximate 0.01-lot notional requirement for 1% daily-vol sizing (from research/ibs audit)
const MIN_CAPITAL_HINT = Object.freeze({
  NASUSD: 2800,
  SPXUSD: 7300,
});

const state = {
  capital: 5000,
  threshold: 0.20,
  riskPct: 1.0,
  costMode: 'pro',
  enableNas: true,
  enableSpx: true,
  barsBySym: new Map(), // TODO(codex): Map<'NASUSD'|'SPXUSD', M5 bars[]>
};

function initTheme() {
  const btn = $('theme-btn');
  const saved = localStorage.getItem('fx_audit_theme') || 'dark';
  document.documentElement.dataset.theme = saved;
  if (!btn) return;
  const syncLabel = () => {
    btn.textContent = document.documentElement.dataset.theme === 'dark' ? '☀️ 淺色' : '🌙 深色';
  };
  syncLabel();
  btn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('fx_audit_theme', next);
    syncLabel();
  });
}

function renderCapitalFeasibility() {
  const box = $('ibs-capital-note');
  if (!box) return;
  const cap = state.capital;
  const nasOk = cap >= MIN_CAPITAL_HINT.NASUSD;
  const spxOk = cap >= MIN_CAPITAL_HINT.SPXUSD;
  box.innerHTML = [
    `<strong>0.01 手資金門檻試算（目前本金 $${cap.toLocaleString()} · 單筆 ${state.riskPct.toFixed(1)}% 日波動風險）：</strong>`,
    `<span style="color:${nasOk ? '#10b981' : '#f59e0b'};font-weight:700;">NASUSD ${nasOk ? '✅ 可配置' : '⚠️ 偏緊（建議 ≥ $5,000）'}</span>`,
    ` · `,
    `<span style="color:${spxOk ? '#10b981' : '#f59e0b'};font-weight:700;">SPXUSD ${spxOk ? '✅ 可配置' : '⚠️ 0.01手約需 $7,300（建議 ≥ $8,000）'}</span>`,
    ` <span class="muted">｜ 實際跳單數將由引擎依當日真實波動與 Pro 點差／融資即時計算。</span>`,
  ].join('');
}

function renderKpis(summary, isLiveData = false) {
  const grid = $('ibs-kpi-grid');
  if (!grid) return;
  const card = (label, val, sub, color = '') =>
    `<div class="kpi-card"><div class="kpi-label">${label}</div><div class="kpi-value" style="${color}">${val}</div><div class="kpi-sub">${sub}</div></div>`;

  grid.innerHTML = [
    card('年化報酬 / 最大回撤', `+${summary.annPct.toFixed(1)}%`, `Max DD -${summary.maxDdPct.toFixed(1)}%（空頭年預期 25%+）`, 'color:#10b981'),
    card('夏普比率 (雙倍成本)', `${summary.sharpe.toFixed(2)}`, `2×成本夏普 ${summary.sharpe2x.toFixed(2)} · 90% CI 0.44–1.28`, 'color:#10b981'),
    card('平均日波動 R', `+${summary.avgVolR.toFixed(3)}`, `Pro 扣費後約 +${summary.avgVolRPro.toFixed(2)} · 隨機 +${summary.randomVolR.toFixed(3)}`, 'color:#10b981'),
    card('交易次數 / 勝率', `${summary.trades} 筆`, `年均 ${summary.tradesPerYear} 筆 · 勝率 ${summary.winRate.toFixed(1)}%`, ''),
    card('資料狀態', isLiveData ? '本機 CSV 即時回測' : '事前登記基準', isLiveData ? `IBS < ${state.threshold.toFixed(2)} · ${state.costMode}` : '2016–2026/11 鎖定研究結果', ''),
  ].join('');
}

function renderPlaceholderCanvas(msg) {
  const canvas = $('ibs-eq-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 220;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(148,163,184,0.85)';
  ctx.font = '12.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(msg, w / 2, h / 2);
  ctx.textAlign = 'start';
}

function renderBenchmarkTables() {
  const symBody = $('ibs-sym-tbody');
  const yearBody = $('ibs-year-tbody');
  const tradeBody = $('ibs-trade-tbody');

  if (symBody) {
    symBody.innerHTML = BENCHMARK_SUMMARY.perSym.map(s => `<tr>
      <td><strong>${s.label}</strong></td>
      <td>${s.trades} <span class="muted">(基準)</span></td>
      <td>${s.winRate.toFixed(1)}%</td>
      <td style="color:#10b981;font-weight:700;">+${s.avgR.toFixed(3)}</td>
      <td class="muted">${s.costNote}</td>
      <td style="color:#10b981;font-weight:700;">${s.netNote}</td>
    </tr>`).join('');
  }
  if (yearBody) {
    yearBody.innerHTML = `<tr class="ibs-empty"><td colspan="6">匯入 SPXUSD / NASUSD M5 CSV（或由 Codex 串接 research/ibs/ibs_engine.mjs）後顯示 2010–2026 逐年拆解</td></tr>`;
  }
  if (tradeBody) {
    tradeBody.innerHTML = `<tr class="ibs-empty"><td colspan="8">尚無逐筆交易明細（待接上 ibs_engine.mjs 執行引擎）</td></tr>`;
  }
}

/**
 * TODO(codex): Connect `research/ibs/ibs_engine.mjs` + `broker-swap-pro.json` here.
 * Expected flow:
 *   1. Filter `state.barsBySym` by `state.enableNas` / `state.enableSpx`
 *   2. Run NY 15:54 IBS < state.threshold -> 16:00 close Long -> next day 16:00 close Exit
 *   3. Apply `state.costMode` ('pro' | 'pro_2x' | 'research') and `state.capital` / `state.riskPct`
 *   4. Render live KPIs, equity curve, per-symbol, per-year, and trade log tables
 */
function runIbsBacktest() {
  renderCapitalFeasibility();
  if (state.barsBySym.size === 0) {
    renderKpis(BENCHMARK_SUMMARY, false);
    renderPlaceholderCanvas('匯入 SPXUSD / NASUSD M5 CSV 後，將在此繪製 2016–2026 權益曲線與 2010–2015 對照');
    renderBenchmarkTables();
    return;
  }
  // Placeholder when files are selected before Codex wires ibs_engine.mjs
  const badge = $('ibs-run-badge');
  if (badge) {
    badge.className = 'ibs-pill warn';
    badge.textContent = `已載入 ${state.barsBySym.size} 檔檔案（待串接 ibs_engine.mjs 計算）`;
  }
  renderPlaceholderCanvas('檔案已載入，請由 Codex 接上 research/ibs/ibs_engine.mjs 繪製實算曲線');
}

function bindControls() {
  const bind = (id, fn) => {
    const el = $(id);
    if (el) el.addEventListener('change', () => { fn(el); runIbsBacktest(); });
  };
  bind('ibs-capital', el => { state.capital = Math.max(500, Number(el.value) || 5000); });
  bind('ibs-threshold', el => { state.threshold = Math.min(0.5, Math.max(0.05, Number(el.value) || 0.2)); });
  bind('ibs-risk-pct', el => { state.riskPct = Number(el.value) || 1.0; });
  bind('ibs-cost-mode', el => { state.costMode = el.value; });
  bind('ibs-sym-nas', el => { state.enableNas = el.checked; });
  bind('ibs-sym-spx', el => { state.enableSpx = el.checked; });

  for (const btn of document.querySelectorAll('[data-ibs-capital]')) {
    btn.addEventListener('click', () => {
      state.capital = Number(btn.dataset.ibsCapital);
      const inp = $('ibs-capital');
      if (inp) inp.value = String(state.capital);
      runIbsBacktest();
    });
  }

  const runBtn = $('ibs-run-btn');
  if (runBtn) runBtn.addEventListener('click', runIbsBacktest);

  const fileInput = $('ibs-file-input');
  if (fileInput) {
    fileInput.addEventListener('change', async () => {
      const files = [...(fileInput.files || [])];
      if (!files.length) return;
      for (const f of files) {
        const name = f.name.toUpperCase();
        const sym = name.includes('NAS') || name.includes('US100') ? 'NASUSD'
          : (name.includes('SPX') || name.includes('US500') ? 'SPXUSD' : null);
        if (sym) state.barsBySym.set(sym, { fileName: f.name, size: f.size });
      }
      const status = $('ibs-status-text');
      if (status) status.textContent = `已選取 ${state.barsBySym.size} 檔 CSV：${[...state.barsBySym.keys()].join('、')}`;
      runIbsBacktest();
    });
  }
}

initTheme();
bindControls();
runIbsBacktest();
