import { DAY, STEP, normalizeRows } from './replay-audit-engine.mjs?v=20261206eng6';
import { readRecentReplayIndex, readRecentReplayRange } from './replay-recent.mjs?v=1';
import { initV1DualTrack, refreshV1DualTrack, V1_ENGINES } from './replay-v1-dualtrack.mjs?v=20261206v3';
import { initFxV1 } from './replay-fx-v1.mjs?v=20261206fx1';

const $ = id => document.getElementById(id);
const whitelistSymbols = [...new Set(V1_ENGINES.map(engine => engine.symbol))];
const archiveBars = new Map();
const rawBars = new Map();
let importedBars = new Map();

function setStatus(text, mode = 'ok') {
  $('status-text').textContent = text;
  $('status-dot').className = mode === 'ok' ? 'status-dot' : `status-dot ${mode}`;
}

// Keep the existing database and keys so prior CSV uploads are still available.
const IDB_NAME = 'fx_audit_mt5_bars_v1';
const IDB_STORE = 'bars';

function openBarsDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadSavedCustomBars() {
  try {
    const db = await openBarsDb();
    return await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const out = new Map();
      const req = store.openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) {
          if (Array.isArray(cur.value) && cur.value.length) out.set(String(cur.key), cur.value);
          cur.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => resolve(out);
    });
  } catch {
    return new Map();
  }
}

async function saveCustomBarsSymbol(symbol, rows) {
  try {
    const db = await openBarsDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(rows, symbol);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

async function clearSavedCustomBars() {
  try {
    const db = await openBarsDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      for (const symbol of whitelistSymbols) tx.objectStore(IDB_STORE).delete(symbol);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

function parseMt5BarsCsv(text, archiveUtcBars = []) {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (lines.length < 2) return { rows: [], offsetHours: 0 };

  const headerLine = lines[0];
  const sep = headerLine.includes('\t') ? '\t' : (headerLine.includes(';') ? ';' : ',');
  const headers = headerLine.split(sep).map(s => s.trim().replace(/[<>"']/g, '').toLowerCase());

  const findCol = (...keys) => headers.findIndex(h => keys.some(k => h === k || h.includes(k)));
  const iDate = findCol('date', '日期');
  const iTime = findCol('time', '時間');
  const iOpen = findCol('open', '開');
  const iHigh = findCol('high', '高');
  const iLow = findCol('low', '低');
  const iClose = findCol('close', '收');
  const iTick = findCol('tickvol', 'tick_volume', 'tick');
  const iVol = headers.findIndex(h => h === 'vol' || h === 'volume' || h === '成交量');

  const rawParsed = [];
  const startLine = iOpen >= 0 ? 1 : 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(sep).map(s => s.trim().replace(/^"|"$/g, ''));

    let t = NaN;
    if (iDate >= 0 && iTime >= 0 && iDate !== iTime) {
      const d = (cols[iDate] || '').replace(/\./g, '-').replace(/\//g, '-');
      const tm = cols[iTime] || '00:00:00';
      t = Math.floor(Date.parse(`${d}T${tm.length === 5 ? tm + ':00' : tm}Z`) / 1000);
    } else {
      const stamp = (cols[iDate >= 0 ? iDate : (iTime >= 0 ? iTime : 0)] || '').replace(/\./g, '-').replace(/\//g, '-');
      if (/^\d{10,13}$/.test(stamp)) {
        const n = Number(stamp);
        t = Math.floor(n > 1e12 ? n / 1000 : n);
      } else {
        t = Math.floor(Date.parse(stamp.includes('T') ? (stamp.endsWith('Z') ? stamp : stamp + 'Z') : stamp.replace(' ', 'T') + 'Z') / 1000);
      }
    }

    const o = Number(cols[iOpen >= 0 ? iOpen : 1]);
    const h = Number(cols[iHigh >= 0 ? iHigh : 2]);
    const l = Number(cols[iLow >= 0 ? iLow : 3]);
    const c = Number(cols[iClose >= 0 ? iClose : 4]);
    const v1 = iVol >= 0 ? Number(cols[iVol]) : 0;
    const v2 = iTick >= 0 ? Number(cols[iTick]) : 0;
    const vol = (Number.isFinite(v1) && v1 > 0) ? v1 : ((Number.isFinite(v2) && v2 > 0) ? v2 : 0);

    if (Number.isInteger(t) && t % STEP === 0 && [o, h, l, c].every(n => Number.isFinite(n) && n > 0) &&
        h >= Math.max(o, c) && l <= Math.min(o, c)) {
      rawParsed.push([t, o, h, l, c, vol]);
    }
  }

  if (!rawParsed.length) return { rows: [], offsetHours: 0 };

  // Auto-detect broker server UTC offset by comparing overlapping close prices with archiveUtcBars
  let bestOffsetHours = 0;
  if (archiveUtcBars.length) {
    const archiveMap = new Map(archiveUtcBars.map(b => [b[0], b[4]]));
    let bestScore = Infinity;
    for (const offsetH of [0, 2, 3, 1, -2, -3, -4, -5, 8]) {
      const shift = offsetH * 3600;
      let matched = 0;
      let errSum = 0;
      const step = Math.max(1, Math.floor(rawParsed.length / 400));
      for (let i = 0; i < rawParsed.length; i += step) {
        const [t, , , , c] = rawParsed[i];
        const ref = archiveMap.get(t - shift);
        if (ref != null) {
          matched++;
          errSum += Math.abs(c - ref) / ref;
        }
      }
      if (matched >= 10) {
        const avgErr = errSum / matched;
        if (avgErr < bestScore) {
          bestScore = avgErr;
          bestOffsetHours = offsetH;
        }
      }
    }
  }

  const shiftSec = bestOffsetHours * 3600;
  const aligned = shiftSec === 0
    ? rawParsed
    : rawParsed.map(([t, o, h, l, c, v]) => [t - shiftSec, o, h, l, c, v]);

  return { rows: aligned, offsetHours: bestOffsetHours };
}

function refreshWhitelist() {
  for (const symbol of whitelistSymbols) {
    const imported = importedBars.get(symbol) ?? [];
    const archived = archiveBars.get(symbol) ?? [];
    // The cloud archive remains authoritative where candle timestamps overlap.
    const byTime = new Map([...imported, ...archived].map(row => [row[0], row]));
    const rows = normalizeRows([...byTime.values()]);
    rawBars.set(symbol, rows);

    const slot = $(`slot-status-${symbol}`);
    const days = rows.length ? Math.round((rows.at(-1)[0] - rows[0][0]) / DAY) : 0;
    slot.textContent = imported.length ? `✅ 已匯入 (${days}天)` : rows.length ? `(雲端 ${days}天)` : '(無資料)';
    slot.className = imported.length ? 'pos' : 'muted';
  }
  const importedCount = whitelistSymbols.filter(symbol => importedBars.get(symbol)?.length).length;
  const clearButton = $('btn-clear-mt5-bars');
  clearButton.hidden = importedCount === 0;
  clearButton.textContent = `清除匯入 K 線 (${importedCount})`;
  refreshV1DualTrack();
}

async function loadArchive() {
  try {
    const index = await readRecentReplayIndex();
    const ends = whitelistSymbols.map(symbol => index.coverage?.[symbol]?.[1]).filter(Number.isFinite);
    if (!ends.length) throw new Error('找不到 5 分 K 歷史存檔索引');

    const latestCommon = Math.min(...ends) + STEP;
    const blocks = await readRecentReplayRange(latestCommon - 122 * DAY, latestCommon, { strict: false });
    for (const symbol of whitelistSymbols) {
      const rows = blocks.flatMap(block => block[symbol] ?? []);
      archiveBars.set(symbol, normalizeRows(rows, latestCommon));
    }
    if (![...archiveBars.values()].some(rows => rows.length)) throw new Error('雲端存檔沒有可用的 5 分 K');
    setStatus('5 分 K 歷史資料已載入');
  } catch (err) {
    setStatus(`雲端資料載入失敗：${err.message}，可上傳 MT5 CSV。`, 'err');
  }
  refreshWhitelist();
}

function wireWhitelistImports() {
  document.querySelectorAll('.mt5-slot-input').forEach(input => {
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      const symbol = input.dataset.symbol;
      if (!file) return;

      setStatus(`正在解析 ${symbol}（${file.name}）…`, 'busy');
      try {
        const { rows, offsetHours } = parseMt5BarsCsv(await file.text(), archiveBars.get(symbol));
        if (!rows.length) throw new Error('找不到有效的 5 分 K 資料');

        const merged = normalizeRows([...(importedBars.get(symbol) ?? []), ...rows]);
        importedBars.set(symbol, merged);
        await saveCustomBarsSymbol(symbol, merged);
        refreshWhitelist();
        setStatus(`已匯入 ${symbol}：${merged.length} 根 5 分 K（修正時差 UTC${offsetHours >= 0 ? '+' : ''}${offsetHours}）`);
      } catch (err) {
        setStatus(`匯入失敗：${file.name} · ${err.message}`, 'err');
      } finally {
        input.value = '';
      }
    });
  });

  $('btn-clear-mt5-bars').addEventListener('click', async () => {
    for (const symbol of whitelistSymbols) importedBars.delete(symbol);
    await clearSavedCustomBars();
    refreshWhitelist();
    setStatus('已清除白名單匯入的 5 分 K');
  });
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('theme-btn').textContent = theme === 'dark' ? '☀️ 淺色' : '🌙 深色';
}

let theme = 'dark';
try {
  if (localStorage.getItem('fx_replay_theme_v1') === 'light') theme = 'light';
} catch {}
applyTheme(theme);
$('theme-btn').addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  applyTheme(theme);
  try { localStorage.setItem('fx_replay_theme_v1', theme); } catch {}
  window.dispatchEvent(new Event('resize'));
});

initV1DualTrack(() => rawBars);
initFxV1();
importedBars = await loadSavedCustomBars();
if (importedBars.size) refreshWhitelist();
wireWhitelistImports();
void loadArchive();
