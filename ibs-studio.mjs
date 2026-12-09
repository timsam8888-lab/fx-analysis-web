// Index IBS studio page script (previous version: ibs-studio-prev.mjs).
import {parseReplayCsv} from './replay-csv-history.mjs';
import {mergeRows, sessions, simulate, metrics, latestSignal, lotsFor, parseEaLog, reconcile, LOCKED_THRESHOLD} from './ibs-studio-core.mjs?v=20261209live1';

const $ = id => document.getElementById('ibs-' + id);
const symbols = ['NASUSD', 'SPXUSD'];
const names = {NASUSD: '那斯達克 100', SPXUSD: 'S&P 500'};
const rawRows = new Map(), history = new Map();
let db, specs, eaRows = [], lastCurve = [];
const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');
const money = v => (Number.isFinite(v) ? (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', {maximumFractionDigits: 0}) : '—');
const sum = (rows, key) => rows.reduce((a, r) => a + r[key], 0);
const win = rows => (rows.length ? fmt(100 * rows.filter(t => t.net > 0).length / rows.length, 1) : '—');
const avg = rows => (rows.length ? fmt(sum(rows, 'r') / rows.length, 3) : '—');
const date = d => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const row = cells => '<tr>' + cells.map(x => '<td>' + x + '</td>').join('') + '</tr>';
const empty = (n, msg) => '<tr class="ibs-empty"><td colspan="' + n + '">' + msg + '</td></tr>';
const card = (name, value, cls = '') => '<div class="kpi-card ' + cls + '"><div class="kpi-label">' + name + '</div><strong>' + value + '</strong></div>';
const pill = (cls, text) => '<span class="ibs-pill ' + cls + '">' + text + '</span>';

function nyToday() {
  const p = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short'}).formatToParts(new Date());
  const g = t => p.find(x => x.type === t).value;
  return {day: g('year') + g('month') + g('day'), weekday: g('weekday')};
}
function tradingDaysBetween(a, b) { // weekdays strictly after a up to and including b
  let n = 0;
  for (let d = Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6)) + 864e5; d <= Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6)); d += 864e5) {
    const w = new Date(d).getUTCDay(); if (w > 0 && w < 6) n++;
  }
  return n;
}

/* ---------------- Today's signal ---------------- */
function renderToday() {
  const threshold = Number($('threshold').value) || LOCKED_THRESHOLD;
  const equity = Number($('capital').value);
  const riskPct = Number($('risk-pct').value);
  const today = nyToday();
  const cards = symbols.map(sym => {
    const rows = rawRows.get(sym);
    if (!rows?.length) return '<div class="ibs-box ibs-today"><div class="ibs-today-head"><strong>' + sym + '</strong> · ' + names[sym] + '</div><div class="ibs-muted">尚未匯入 ' + sym + ' 的 M5 CSV。</div></div>';
    const s = latestSignal(rows, {threshold});
    if (!s || s.status === 'no_data') return '<div class="ibs-box ibs-today"><strong>' + sym + '</strong><div class="ibs-muted">最新一天沒有紐約正規盤的 K 線。</div></div>';
    const lag = tradingDaysBetween(s.day, today.day);
    const fresh = lag === 0 ? pill('ok', '資料是今天（紐約）') : pill('warn', '資料停在 ' + date(s.day) + '，落後 ' + lag + ' 個交易日');
    const status = s.status === 'signal' ? pill('ok', '✅ 有訊號：收盤做多') : s.status === 'none' ? pill('bad', '— 無訊號') : pill('warn', '⏳ 盤中暫定（截至紐約 ' + s.asOf + '）');
    const spec = specs?.[sym];
    const lots = spec ? lotsFor(equity, s.C, spec.contractSize, s.sig, riskPct) : NaN;
    const lotsText = !Number.isFinite(s.sig) ? '波動樣本不足 20 天' : lots >= 0.01 ? fmt(lots) + ' 手（名目約 ' + money(lots * spec.contractSize * s.C) + '）' : '不到 0.01 手：本金 ' + money(equity) + ' 不足，EA 會記錄 signal_no_size';
    const exitNote = s.prevSignal
      ? (s.status === 'signal' ? '前一交易日 ' + date(s.prevDay) + ' 有訊號、今天又觸發：EA 會<strong>續抱</strong>。' : '前一交易日 ' + date(s.prevDay) + ' 有訊號：<strong>今天收盤平倉</strong>。')
      : '前一交易日 ' + (s.prevDay ? date(s.prevDay) : '—') + ' 沒有訊號，今天收盤前無持倉。';
    const hint = s.status === 'provisional'
      ? '若 15:55 前價格收在 <strong>' + fmt(s.triggerPrice, 2) + '</strong> 以下（且日內高低不再擴大）就會觸發；目前價 ' + fmt(s.C, 2) + '。'
      : '觸發價（當日低點 + ' + threshold.toFixed(2) + ' × 日內振幅）為 ' + fmt(s.triggerPrice, 2) + '。';
    return '<div class="ibs-box ibs-today">' +
      '<div class="ibs-today-head"><strong>' + sym + '</strong> · ' + names[sym] + ' · 紐約 ' + date(s.day) + ' ' + status + '</div>' +
      '<div class="ibs-today-ibs">IBS <strong>' + fmt(s.ibs, 3) + '</strong><span class="ibs-muted"> / 門檻 ' + threshold.toFixed(2) + '</span></div>' +
      '<div class="ibs-bar"><span style="left:' + Math.max(0, Math.min(100, s.ibs * 100)) + '%"></span><i style="width:' + threshold * 100 + '%"></i></div>' +
      '<div class="ibs-muted" style="font-size:12px;">高 ' + fmt(s.H, 2) + ' · 低 ' + fmt(s.L, 2) + ' · 15:55 價 ' + fmt(s.C, 2) + ' · ' + s.bars + ' 根 M5</div>' +
      '<ul class="ibs-list"><li>' + hint + '</li><li>' + exitNote + '</li><li>建議手數（' + riskPct + '% 日波動、5 倍上限、按本金 ' + money(equity) + '）：' + lotsText + '</li></ul>' +
      '<div style="margin-top:6px;">' + fresh + '</div></div>';
  });
  $('today-grid').innerHTML = cards.join('');
  $('today-note').innerHTML = '這裡的「今天」是你最後匯入的 M5 資料那一天，網頁無法自己抓即時報價。要每天看，請在紐約 15:55 之後（台灣夏令 03:55／冬令 04:55）匯出當天 M5 再匯入，或直接看 EA 日誌。今天是紐約 ' + date(today.day) + '（' + today.weekday + '）。';
}

/* ---------------- Backtest ---------------- */
function draw(curve) {
  lastCurve = curve;
  const canvas = $('eq-canvas'), ctx = canvas.getContext('2d');
  const w = canvas.clientWidth || 720, h = 220, r = window.devicePixelRatio || 1;
  canvas.width = w * r; canvas.height = h * r; ctx.setTransform(r, 0, 0, r, 0, 0);
  const css = getComputedStyle(document.documentElement);
  ctx.fillStyle = css.getPropertyValue('--muted').trim() || '#94a3b8'; ctx.font = '12px sans-serif';
  if (!curve.length) { ctx.fillText('等待完整的紐約交易日資料', 10, 28); return; }
  const min = Math.min(...curve.map(p => p.equity)), max = Math.max(...curve.map(p => p.equity));
  ctx.fillText(money(max), 4, 16); ctx.fillText(money(min), 4, h - 26);
  ctx.strokeStyle = '#10b981'; ctx.lineWidth = 1.5; ctx.beginPath();
  curve.forEach((p, i) => {
    const x = 75 + i * (w - 85) / Math.max(1, curve.length - 1);
    const y = h - 32 - (p.equity - min) * (h - 54) / (max - min || 1);
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  });
  ctx.stroke();
  ctx.fillText(date(curve[0].day), 10, h - 5); ctx.fillText(date(curve.at(-1).day), w - 82, h - 5);
}

function runIbsBacktest() {
  const capital = Number($('capital').value), riskPct = Number($('risk-pct').value);
  const threshold = Number($('threshold').value), costMode = $('cost-mode').value;
  const grossCap = $('gross-cap').value === 'none' ? Infinity : Number($('gross-cap').value);
  const selected = symbols.filter(s => $(s === 'NASUSD' ? 'sym-nas' : 'sym-spx').checked && history.has(s));
  const locked = Math.abs(threshold - LOCKED_THRESHOLD) < 1e-9;
  $('threshold-warn').innerHTML = locked ? '' : pill('bad', '⚠ 探索模式：門檻 ' + threshold.toFixed(2) + ' 不是事前登記的 0.20，結果不能當作驗證');
  const capText = grossCap === Infinity ? '不設總曝險上限（與研究基準相同，兩個指數同時觸發時最高 10 倍）' : '同一天兩個指數合計曝險上限 ' + grossCap + ' 倍本金，超過就等比例縮小';
  $('capital-note').innerHTML = '0.01 手依進場價、合約大小、前 20 日日波動及當時權益向下取整；每筆上限 5 倍；' + capText + '。Pro 點差快照 NAS 1.5／SPX 0.5 指數點，佣金按來回 $6／手（單邊或來回仍待成交紀錄核對），週五融資 3 倍；壓測加倍點差。' +
    '0.01 手的名目約為 SPX ' + money(0.01 * (specs?.SPXUSD?.contractSize ?? 100) * 6800) + '、NAS ' + money(0.01 * (specs?.NASUSD?.contractSize ?? 10) * 25000) + '（以 SPX 6,800／NAS 25,000 估），本金低於此數時該商品大多會被跳過。' +
    '缺少 15:50 或 15:55 K 線（提早收盤、資料缺洞）的日子不交易；隔天是這種日子的訊號也略過；但不再因此清空前 20 天的波動樣本。';
  const valid = capital >= 500 && Number.isFinite(capital) && threshold >= 0.05 && threshold <= 0.5;
  const series = Object.fromEntries(selected.map(s => [s, history.get(s)]));
  const result = valid && specs ? simulate(series, {capital, riskPct, threshold, costMode, grossCap}, specs) : {fills: [], curve: [], skips: {}, capped: []};
  const {fills, curve, skips, capped} = result;
  const overall = metrics(curve, capital);
  const bad = Object.values(series).flat().filter(d => d.invalid);
  const badNoClose = bad.filter(d => d.reason === 'no_close').length;
  $('run-badge').className = 'ibs-pill ' + (curve.length ? (locked ? 'ok' : 'bad') : 'warn');
  $('run-badge').textContent = !valid ? '檢查本金與 IBS 門檻' : !specs ? '等待券商規格' : !selected.length ? '請匯入並勾選商品' :
    '本機 CSV · ' + selected.join('、') + ' · 有效交易日 ' + curve.length + ' · 排除 ' + bad.length + ' 個商品日（無 16:00 收盤 ' + badNoClose + '、缺棒過多 ' + (bad.length - badNoClose) + '）';
  const ddCls = overall.dd > 35 ? 'ibs-kpi-bad' : '';
  $('kpi-grid').innerHTML = curve.length ? [
    card('年化報酬（複利）', fmt(overall.ann) + '%'), card('收盤權益最大回撤', fmt(overall.dd) + '%', ddCls),
    card('日報酬夏普', fmt(overall.sharpe)), card('成交／勝率', fills.length + ' 筆／' + win(fills) + '%'),
    card('平均日波動 R', avg(fills)), card('期末權益', money(curve.at(-1).equity)),
    card('觸發總曝險上限', grossCap === Infinity ? '未設' : capped.length + ' 天'),
  ].join('') : '';
  draw(curve);
  $('sym-tbody').innerHTML = selected.map(s => {
    const ts = fills.filter(t => t.sym === s);
    return row([s, ts.length + '（跳過 ' + (skips[s] ?? 0) + '）', win(ts) + '%', avg(ts), money(sum(ts, 'fees')) + ' / ' + money(sum(ts, 'finance')), money(sum(ts, 'net'))]);
  }).join('') || empty(6, '等待選取商品及資料');
  let start = capital;
  const years = [...new Set(curve.map(p => +p.day.slice(0, 4)))].sort((a, b) => a - b);
  $('year-tbody').innerHTML = years.map(y => {
    const label = y + (y <= 2015 ? '（研究前）' : y <= 2026 ? '（研究期間）' : '');
    const points = curve.filter(p => +p.day.slice(0, 4) === y);
    const ts = fills.filter(t => +t.exitDay.slice(0, 4) === y), m = metrics(points, start);
    start = points.at(-1).equity;
    const cls = m.ret < 0 ? ' class="ibs-neg"' : '';
    return '<tr' + cls + '><td>' + label + '</td><td>' + ts.length + '</td><td>' + win(ts) + '%</td><td>' + avg(ts) + '</td><td>' + fmt(m.ret) + '%</td><td>' + fmt(m.dd) + '%</td></tr>';
  }).join('') || empty(6, '匯入資料後顯示逐年績效');
  $('trade-tbody').innerHTML = fills.slice().reverse().slice(0, 300).map((t, i) => row([fills.length - i, t.sym, date(t.day), date(t.exitDay), fmt(t.ibs, 3), fmt(t.lots), money(t.fees + t.finance), money(t.net) + '（' + fmt(t.r, 2) + ' R）'])).join('') || empty(8, '無已平倉交易');
  renderToday();
  renderRecon();
}

/* ---------------- EA log reconciliation ---------------- */
const RECON = {
  match: ['ok', '一致'], ibs_gap: ['warn', 'IBS 差 > 0.05'], signal_mismatch: ['bad', '訊號不一致'],
  no_page_data: ['warn', '網頁沒有這天的 M5'], page_invalid: ['warn', '網頁判定此日無效'], ea_invalid: ['warn', 'EA 判定此日無效'], both_invalid: ['ok', '雙方都略過'],
};
function renderRecon() {
  if (!eaRows.length) { $('recon-summary').innerHTML = '匯入 MT5 的 <code>MQL5/Files/IBS_EA_log.csv</code> 後，這裡逐日比對 EA 實際算出的 IBS 與決策，和網頁用同一天 M5 算出的結果。'; $('recon-tbody').innerHTML = empty(7, '尚未匯入 EA 日誌'); return; }
  const threshold = Number($('threshold').value) || LOCKED_THRESHOLD;
  const rec = reconcile(eaRows, Object.fromEntries(symbols.filter(s => history.has(s)).map(s => [s, history.get(s)])), threshold);
  const count = k => rec.filter(r => r.status === k).length;
  $('recon-summary').innerHTML = 'EA 日誌 ' + rec.length + ' 筆：' + pill('ok', '一致 ' + count('match')) + ' ' + pill('bad', '訊號不一致 ' + count('signal_mismatch')) + ' ' + pill('warn', 'IBS 差距大 ' + count('ibs_gap')) + ' ' + pill('warn', '無法比對 ' + (rec.length - count('match') - count('signal_mismatch') - count('ibs_gap') - count('both_invalid'))) +
    '<div class="ibs-muted" style="margin-top:4px;">EA 用 M1 算 09:30–15:54，網頁用 M5 算 09:30–15:55，同一券商資料下 IBS 應幾乎相同；手數差異來自 EA 用券商 D1 收盤算波動。</div>';
  $('recon-tbody').innerHTML = rec.slice().reverse().slice(0, 300).map(r => {
    const [cls, text] = RECON[r.status] || ['warn', r.status];
    return row([date(r.day), esc(r.rawSymbol), r.ibs >= 0 ? fmt(r.ibs, 3) : '—', esc(r.action) + (r.lots > 0 ? ' ' + fmt(r.lots) + ' 手' : ''), fmt(r.pageIbs, 3), r.pageSignal === undefined ? '—' : r.pageSignal ? '有訊號' : '無', pill(cls, text)]);
  }).join('');
}

/* ---------------- Storage / init ---------------- */
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('ibs-studio-m5', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('bars');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
// Read, merge and write in one transaction so overlapping uploads from two tabs cannot lose bars.
function storedRows(key, incoming) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('bars', incoming ? 'readwrite' : 'readonly');
    const store = tx.objectStore('bars'), req = store.get(key);
    let rows;
    req.onsuccess = () => { rows = req.result || []; if (incoming) { rows = mergeRows(rows, incoming); store.put(rows, key); } };
    tx.oncomplete = () => resolve(rows);
    tx.onabort = () => reject(tx.error || new Error('本機資料庫寫入失敗'));
  });
}
function putRaw(key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('bars', 'readwrite'); tx.objectStore('bars').put(value, key);
    tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
  });
}
function getRaw(key) {
  return new Promise(resolve => { const r = db.transaction('bars').objectStore('bars').get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(undefined); });
}
function setStatus(text, state) {
  $('status-text').textContent = text;
  $('status-dot').style.background = state === 'ok' ? '#10b981' : state === 'bad' ? '#ef4444' : '#f59e0b';
}
function theme() {
  const btn = document.getElementById('theme-btn');
  function apply(value) { document.documentElement.dataset.theme = value; btn.textContent = value === 'dark' ? '☀️ 淺色' : '🌙 深色'; }
  apply(localStorage.getItem('fx_audit_theme') || 'dark');
  btn.onclick = () => { const v = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; apply(v); localStorage.setItem('fx_audit_theme', v); draw(lastCurve); };
}
async function init() {
  theme();
  const input = $('file-input'), eaInput = $('ea-input');
  input.disabled = true;
  const response = await fetch('./broker-swap-pro.json');
  if (!response.ok) throw new Error('無法讀取 Pro 商品規格');
  specs = await response.json();
  db = await openDb();
  for (const sym of symbols) {
    const rows = await storedRows(sym);
    if (rows.length) { rawRows.set(sym, rows); history.set(sym, sessions(rows)); }
  }
  const savedEa = await getRaw('ea-log');
  if (savedEa) { try { eaRows = parseEaLog(savedEa); } catch { eaRows = []; } }
  setStatus(history.size ? '已還原本機 M5：' + [...history.keys()].join('、') + (eaRows.length ? '；EA 日誌 ' + eaRows.length + ' 筆' : '') : '等待匯入含商品代碼的 M5 CSV', history.size ? 'ok' : 'warn');
  input.disabled = false;
  input.onchange = async () => {
    input.disabled = true;
    const messages = []; let ok = true;
    const offset = $('offset').value;
    for (const file of input.files) {
      try {
        const matches = [/NASUSD|NSXUSD|US100|NAS100|USTEC/i, /SPXUSD|US500|SPX500/i].map(re => re.test(file.name));
        if (matches.filter(Boolean).length !== 1) throw new Error('檔名需含 NASUSD 或 SPXUSD');
        const sym = symbols[matches.indexOf(true)];
        const bytes = new Uint8Array(await file.arrayBuffer());
        const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
        const {rows} = parseReplayCsv(new TextDecoder(encoding).decode(bytes), {period: 'M5', strictGrid: true, offset: offset === 'us_dst' ? offset : Number(offset)});
        const merged = await storedRows(sym, rows);
        rawRows.set(sym, merged); history.set(sym, sessions(merged));
        messages.push(sym + ' ' + merged.length.toLocaleString() + ' 根');
      } catch (err) { ok = false; messages.push(file.name + '：' + err.message); }
    }
    setStatus(messages.join(' ｜ '), ok ? 'ok' : 'bad');
    input.value = ''; input.disabled = false; runIbsBacktest();
  };
  eaInput.onchange = async () => {
    const file = eaInput.files[0]; if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const text = new TextDecoder(bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : 'utf-8').decode(bytes);
      eaRows = parseEaLog(text); await putRaw('ea-log', text);
      setStatus('EA 日誌 ' + eaRows.length + ' 筆已匯入', 'ok');
    } catch (err) { setStatus('EA 日誌：' + err.message, 'bad'); }
    eaInput.value = ''; renderRecon();
  };
  for (const id of ['capital', 'threshold', 'risk-pct', 'cost-mode', 'gross-cap', 'sym-nas', 'sym-spx']) $(id).onchange = runIbsBacktest;
  for (const btn of document.querySelectorAll('[data-ibs-capital]')) btn.onclick = () => { $('capital').value = btn.dataset.ibsCapital; runIbsBacktest(); };
  $('run-btn').onclick = runIbsBacktest;
  let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => draw(lastCurve), 150); });
  runIbsBacktest();
}
init().catch(err => setStatus('初始化失敗：' + err.message, 'bad'));
