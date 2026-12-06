import { CANDIDATES, DAY, cleanRows, parseMt5, replayResearch } from './replay-research-engine.mjs?v=20261206res1';
import { readRecentReplayIndex, readRecentReplayRange } from './replay-recent.mjs?v=1';

const LC = window.LightweightCharts;
const $ = id => document.getElementById(id);

const IDB_NAME = 'fx_audit_mt5_bars_v1';
const IDB_STORE = 'bars';

const SYMBOLS = [
  { symbol: 'XAUUSD', pair: 'XAU/USD', digits: 2, spreadBps: 2.5, swap: 1.5 },
  { symbol: 'XAGUSD', pair: 'XAG/USD', digits: 3, spreadBps: 4.5, swap: 1.5 },
  { symbol: 'BRUSD',  pair: 'XBR/USD', digits: 3, spreadBps: 4.0, swap: 1.2 },
  { symbol: 'XTIUSD', pair: 'XTI/USD', digits: 3, spreadBps: 4.0, swap: 1.2 },
  { symbol: 'XNGUSD', pair: 'XNG/USD', digits: 4, spreadBps: 8.0, swap: 1.0 },
  { symbol: 'BTCUSD', pair: 'BTC/USD', digits: 2, spreadBps: 6.0, swap: 2.5 },
];

const PRESETS = {
  '500u-demo':    { capital: 500,  risk: 0.02, accountType: 'standard', fee: 0.60, slippage: 1.0 },
  '3000u-strict': { capital: 3000, risk: 0.01, accountType: 'standard', fee: 0.60, slippage: 1.0 },
  '100u-cent':    { capital: 100,  risk: 0.01, accountType: 'cent',     fee: 0.60, slippage: 1.0 },
};

const state = {
  theme: 'dark',
  preset: '500u-demo',
  selectedSymbol: 'XAUUSD',
  archiveBarsBySym: new Map(),
  customBarsBySym: new Map(),
  barsBySym: new Map(),
  sourceBySym: new Map(),
  results: new Map(),
  latestEnd: 0,
};

let equityChart = null;
let equitySeries = null;
let equityBaseline = null;

function setStatus(msg, mode = 'ok') {
  $('status-text').textContent = msg;
  $('status-dot').className = `status-dot ${mode}`;
}

function fmtMoney(v) {
  if (!Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)} u`;
}

function fmtPrice(v, digits) {
  return Number.isFinite(v) ? v.toFixed(digits) : '—';
}

const twFmt = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const fmtTs = s => twFmt.format(s * 1000);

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
      const store = tx.objectStore(IDB_STORE);
      const req = store.openCursor();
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
  return { rows: bestRows, offsetHours: bestOffset };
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
  const el = $('res-equity-chart');
  equityChart = LC.createChart(el, {
    ...chartThemeOpts(state.theme),
    width: el.clientWidth || 800,
    height: 300,
    crosshair: { mode: LC.CrosshairMode.Normal },
  });
  equitySeries = equityChart.addSeries(LC.AreaSeries, {
    lineColor: '#14b8a6',
    topColor: 'rgba(20, 184, 166, 0.28)',
    bottomColor: 'rgba(20, 184, 166, 0.02)',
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

function runAllResearch() {
  if (!state.latestEnd) return;
  const days = Math.max(7, Math.min(187, Math.round(Number($('r-days').value) || 180)));
  $('r-days').value = days;
  const preset = PRESETS[state.preset] || PRESETS['500u-demo'];
  const end = state.latestEnd;
  const start = end - days * DAY;

  state.results.clear();
  for (const meta of SYMBOLS) {
    const bars = state.barsBySym.get(meta.symbol) || [];
    const res = replayResearch(meta.symbol, bars, {
      capital: preset.capital,
      risk: preset.risk,
      accountType: preset.accountType,
      fee: preset.fee,
      slippage: preset.slippage,
      spread: meta.spreadBps,
      swap: meta.swap,
      start,
      end,
    });
    state.results.set(meta.symbol, { meta, res });
  }

  renderCards();
  renderSelectedDetail();

  const importedCnt = [...state.sourceBySym.values()].filter(v => v.startsWith('MT5')).length;
  setStatus(`驗收完成（近 ${days} 天 · ${preset.capital}u ${preset.accountType === 'cent' ? '美分倉' : '標準倉'} · 已自動載入 ${importedCnt}/6 個 MT5 匯入歷史）`, 'ok');
}

function renderCards() {
  const host = $('res-cards');
  host.replaceChildren();
  const preset = PRESETS[state.preset] || PRESETS['500u-demo'];

  for (const meta of SYMBOLS) {
    const { res } = state.results.get(meta.symbol);
    const [title, desc, , , ghUrl] = CANDIDATES[meta.symbol];
    const net = res.net ?? 0;
    const retPct = preset.capital > 0 ? (net / preset.capital) * 100 : 0;
    const wr = res.trades ? ((res.wins / res.trades) * 100).toFixed(1) + '%' : '—';
    const srcTag = state.sourceBySym.get(meta.symbol) || '雲端';

    const allZeroNeg = res.windows.every(w => w.total > 0 && w.negative === 0);
    const badge = allZeroNeg
      ? '<span class="pill pill-tp">✅ 全期達標</span>'
      : (net > 0 ? '<span class="pill pill-time">⚠️ 正報酬但有回檔</span>' : '<span class="pill pill-sl">❌ 未達標</span>');

    const winHtml = res.windows.map(w => {
      if (!w.total) {
        return `<div class="res-win-pill"><span class="muted">滾動 ${w.days} 天</span><strong class="muted">樣本不足</strong></div>`;
      }
      const pos = w.total - w.negative;
      const cls = w.negative === 0 ? 'pos' : (pos / w.total >= 0.7 ? 'warn' : 'neg');
      return `
        <div class="res-win-pill">
          <span class="muted">滾動 ${w.days} 天</span>
          <strong class="${cls}">${pos}/${w.total} 正</strong>
          <span class="muted">最差 ${w.worst >= 0 ? '+' : ''}${w.worst.toFixed(1)}%</span>
        </div>`;
    }).join('');

    const card = document.createElement('div');
    card.className = 'res-card' + (state.selectedSymbol === meta.symbol ? ' is-selected' : '');
    card.innerHTML = `
      <div class="res-card-head">
        <div>
          <div class="res-card-title">
            <span>${meta.pair} · ${title}</span>
            ${badge}
          </div>
          <div style="margin-top:3px;display:flex;gap:8px;align-items:center;">
            <span class="muted" style="font-size:11px;">資料源：${srcTag}</span>
            <a class="res-gh-link" href="${ghUrl}" target="_blank" rel="noopener" onclick="event.stopPropagation()">GitHub 原始碼 ↗</a>
          </div>
        </div>
        <div style="text-align:right;">
          <div class="${net >= 0 ? 'pos' : 'neg'}" style="font-size:16px;font-weight:700;">${fmtMoney(net)}</div>
          <div class="muted" style="font-size:11px;">${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}% · ${res.trades}筆 · 勝率 ${wr}</div>
        </div>
      </div>
      <div class="res-card-desc">${desc}</div>
      <div class="res-win-row">${winHtml}</div>
    `;
    card.addEventListener('click', () => {
      state.selectedSymbol = meta.symbol;
      renderCards();
      renderSelectedDetail();
    });
    host.append(card);
  }
}

function renderSelectedDetail() {
  const entry = state.results.get(state.selectedSymbol);
  if (!entry) return;
  const { meta, res } = entry;
  const [title] = CANDIDATES[meta.symbol];
  const preset = PRESETS[state.preset] || PRESETS['500u-demo'];
  const net = res.net ?? 0;
  const retPct = preset.capital > 0 ? (net / preset.capital) * 100 : 0;
  const wr = res.trades ? ((res.wins / res.trades) * 100).toFixed(1) + '%' : '—';
  const pf = res.profitFactor === Infinity ? '∞' : res.profitFactor.toFixed(2);

  $('rk-name').textContent = `${meta.pair} · ${title}`;
  $('rk-sub').textContent = `資料源：${state.sourceBySym.get(meta.symbol) || '雲端'} · 風控跳過 ${res.blocked} 筆`;

  $('rk-equity').textContent = `${res.endEquity.toFixed(2)} u`;
  $('rk-equity').className = `kpi-val ${net >= 0 ? 'pos' : 'neg'}`;
  $('rk-ret').textContent = `淨損益 ${fmtMoney(net)} (${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}%)`;

  $('rk-wr').textContent = `${wr} / PF ${pf}`;
  $('rk-wr').className = `kpi-val ${res.profitFactor >= 1.2 ? 'pos' : res.profitFactor >= 1 ? '' : 'neg'}`;
  $('rk-pf').textContent = `${res.wins} 勝 / ${res.trades - res.wins} 負`;

  $('rk-dd').textContent = `-${(res.maxDrawdown * 100).toFixed(1)}%`;
  $('rk-dd').className = `kpi-val ${res.maxDrawdown <= 0.10 ? '' : 'neg'}`;
  $('rk-trades').textContent = `共 ${res.trades} 筆平倉${res.open ? '（含 1 筆未平倉）' : ''}`;

  $('chart-title').textContent = `📈 ${meta.pair} · ${title} 資金曲線`;

  // Update Chart
  equitySeries.setData(res.equityPoints);
  if (equityBaseline) {
    equitySeries.removePriceLine(equityBaseline);
    equityBaseline = null;
  }
  equityBaseline = equitySeries.createPriceLine({
    price: preset.capital,
    color: '#64748b',
    lineWidth: 1,
    lineStyle: LC.LineStyle.Dashed,
    title: `起始 ${preset.capital}u`,
  });
  equityChart.timeScale().fitContent();

  // Update Trade Table
  $('cnt-res-trades').textContent = res.tradeLog.length;
  const tbody = $('res-trades-tbody');
  tbody.replaceChildren();
  if (!res.tradeLog.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="empty-cell">此區間內無符合條件之平倉紀錄（可能因最小手數或停損寬度被風控跳過）</td></tr>';
    return;
  }

  for (const t of [...res.tradeLog].reverse()) {
    const tr = document.createElement('tr');
    const rc = t.reason.includes('止盈') ? 'pill-tp' : (t.reason.includes('停損') ? 'pill-sl' : 'pill-time');
    const dec = preset.accountType === 'cent' ? 4 : 2;
    tr.innerHTML = `
      <td>#${t.id}</td>
      <td><span class="pill ${t.side > 0 ? 'pill-buy' : 'pill-sell'}">${t.side > 0 ? '做多' : '做空'}</span></td>
      <td>${t.lots.toFixed(dec)}</td>
      <td>${fmtTs(t.entryTime)} → ${fmtTs(t.exitTime)}</td>
      <td>${fmtPrice(t.entry, meta.digits)}</td>
      <td>${fmtPrice(t.stop, meta.digits)} / ${t.target != null ? fmtPrice(t.target, meta.digits) : '—'}</td>
      <td>${fmtPrice(t.exit, meta.digits)}</td>
      <td><span class="pill ${rc}">${t.reason}</span></td>
      <td class="${t.profit >= 0 ? 'pos' : 'neg'}"><strong>${fmtMoney(t.profit)}</strong></td>
      <td>${t.balanceAfter.toFixed(2)} u</td>
    `;
    tbody.append(tr);
  }
}

function rebuildMergedBars() {
  let latestEnd = 0;
  let hasAnyCustom = false;
  for (const meta of SYMBOLS) {
    const arch = state.archiveBarsBySym.get(meta.symbol) ?? [];
    const custom = state.customBarsBySym.get(meta.symbol) ?? [];
    const merged = cleanRows([...arch, ...custom]);
    state.barsBySym.set(meta.symbol, merged);
    const slotEl = $(`rslot-${meta.symbol}`);
    if (merged.length) {
      const span = Math.round((merged.at(-1)[0] - merged[0][0]) / DAY);
      const isCustom = custom.length > 0;
      if (isCustom) hasAnyCustom = true;
      state.sourceBySym.set(meta.symbol, isCustom ? `MT5 匯入 (${span}天)` : `雲端 (${span}天)`);
      if (slotEl) {
        slotEl.textContent = isCustom ? `✅ 已匯入 (${span}天)` : `(雲端 ${span}天)`;
        slotEl.className = isCustom ? 'pos' : 'muted';
      }
      if (merged.at(-1)[0] + 300 > latestEnd) latestEnd = merged.at(-1)[0] + 300;
    } else {
      state.sourceBySym.set(meta.symbol, '無資料');
      if (slotEl) {
        slotEl.textContent = '(無資料)';
        slotEl.className = 'muted';
      }
    }
  }
  state.latestEnd = latestEnd;
  const clr = $('btn-clear-res-bars');
  if (clr) clr.hidden = !hasAnyCustom;
}

async function boot() {
  try {
    const saved = localStorage.getItem('fx_replay_theme_v1');
    if (saved === 'light' || saved === 'dark') state.theme = saved;
  } catch {}
  applyTheme(state.theme);
  initChart();

  $('theme-btn').addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));
  $('btn-run-res').addEventListener('click', () => runAllResearch());
  $('r-days').addEventListener('change', () => runAllResearch());
  document.querySelectorAll('.btn-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      state.preset = btn.dataset.preset;
      document.querySelectorAll('.btn-preset').forEach(b => b.classList.toggle('is-active', b === btn));
      runAllResearch();
    });
  });

  document.querySelectorAll('.res-mt5-input').forEach(input => {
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
        const mergedCustom = cleanRows([...(state.customBarsBySym.get(sym) ?? []), ...rows]);
        state.customBarsBySym.set(sym, mergedCustom);
        await saveCustomBarsSymbol(sym, mergedCustom);
        rebuildMergedBars();
        runAllResearch();
        setStatus(`已匯入 ${sym}：共 ${mergedCustom.length} 根 5 分 K（自動修正時差 UTC${offsetHours >= 0 ? '+' : ''}${offsetHours}，已與檢視室同步保存）`, 'ok');
      } catch (err) {
        e.target.value = '';
        setStatus(`匯入 ${sym} 失敗：${err.message}`, 'err');
      }
    });
  });

  $('btn-clear-res-bars')?.addEventListener('click', async () => {
    state.customBarsBySym.clear();
    await clearSavedCustomBars();
    rebuildMergedBars();
    runAllResearch();
  });

  setStatus('正在讀取你瀏覽器已匯入的 MT5 歷史與雲端 K 線…', 'busy');
  try {
    const [savedCustom, index] = await Promise.all([
      loadSavedCustomBars(),
      readRecentReplayIndex().catch(() => null),
    ]);
    state.customBarsBySym = savedCustom;

    const ranges = index ? SYMBOLS.map(s => index.coverage?.[s.symbol]?.[1]).filter(Number.isFinite) : [];
    const archEnd = ranges.length ? Math.min(...ranges) + 300 : 0;
    let blocks = [];
    if (archEnd > 0) {
      blocks = await readRecentReplayRange(archEnd - 40 * DAY, archEnd, { strict: false }).catch(() => []);
    }

    for (const meta of SYMBOLS) {
      const arch = blocks.flatMap(b => b[meta.symbol] ?? []);
      state.archiveBarsBySym.set(meta.symbol, cleanRows(arch));
    }
    rebuildMergedBars();
    runAllResearch();
  } catch (err) {
    setStatus(`讀取失敗：${err.message}`, 'err');
  }
}

void boot();
