import { DAY, STEP, normalizeRows } from './replay-audit-engine.mjs?v=20261206eng6';
import { readRecentReplayIndex, readRecentReplayRange } from './replay-recent.mjs?v=1';
import { initV1DualTrack, refreshV1DualTrack, V1_ENGINES } from './replay-v1-dualtrack.mjs?v=20261207capital1';
import { initFxV1, refreshFxV1, FX_SYMBOLS } from './replay-fx-v1.mjs?v=20261207capital1';
import { initPriceActionLab, refreshPriceActionLab } from './replay-price-action.mjs?v=20261208ui1';
import { initTwStructureLab, refreshTwStructureLab } from './replay-tw-structure.mjs?v=20261208tw1';
import { CSV_PERIODS, parseReplayCsv, replayHistoryLabel } from './replay-csv-history.mjs?v=2';

const $ = id => document.getElementById(id);
const archiveBars = new Map();
const whitelist = {
  id: 'v1-csv-import', symbols: [...new Set(V1_ENGINES.map(engine => engine.symbol))],
  slotPrefix: 'slot-status-', raw: new Map(), higher: new Map(),
  refresh: () => { refreshTwStructureLab(); refreshPriceActionLab(); refreshV1DualTrack(); },
};
const fx = {
  id: 'fx-csv-import', symbols: FX_SYMBOLS,
  slotPrefix: 'fx-slot-', raw: new Map(), higher: new Map(), refresh: refreshFxV1,
};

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

// The existing M5 keys still work. Each other resolution has its own key.
function storageKey(symbol, period) {
  return period === 'M5' ? symbol : `${symbol}:${period}`;
}

async function loadSavedBars() {
  try {
    const db = await openBarsDb();
    return await new Promise((resolve, reject) => {
      const store = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE);
      const bars = new Map();
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return resolve(bars);
        if (Array.isArray(cursor.value) && cursor.value.length) bars.set(cursor.key, cursor.value);
        cursor.continue();
      };
      request.onerror = () => reject(request.error);
    }).finally(() => db.close());
  } catch {
    return new Map();
  }
}

async function updateSavedBars(update) {
  const db = await openBarsDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      update(tx.objectStore(IDB_STORE));
    });
  } finally {
    db.close();
  }
}

let importedBars = new Map();

function setStatus(group, text, mode = 'ok') {
  const panel = $(group.id);
  panel.querySelector('.csv-status').textContent = text;
  const dot = panel.querySelector('.status-dot');
  if (dot) dot.className = mode === 'ok' ? 'status-dot' : `status-dot ${mode}`;
}

function refreshHistory(group) {
  let hasImports = false;
  for (const symbol of group.symbols) {
    const localM5 = importedBars.get(symbol) || [];
    const cloudM5 = archiveBars.get(symbol) || [];
    // Cloud candles remain authoritative at overlapping M5 timestamps.
    const m5 = group === whitelist ? normalizeRows([...localM5, ...cloudM5]) : localM5;
    const higher = new Map();
    for (const [period, seconds] of Object.entries(CSV_PERIODS)) {
      if (seconds === STEP) continue;
      const rows = importedBars.get(storageKey(symbol, period));
      if (rows?.length) higher.set(seconds, rows);
    }
    group.raw.set(symbol, m5);
    if (higher.size) group.higher.set(symbol, higher);
    else group.higher.delete(symbol);

    const hasLocal = localM5.length > 0 || higher.size > 0;
    hasImports ||= hasLocal;
    const slot = $(group.slotPrefix + symbol);
    const localLabel = replayHistoryLabel(localM5, higher);
    const cloudLabel = group === whitelist && !localM5.length ? replayHistoryLabel(cloudM5) : '';
    slot.textContent = localLabel || cloudLabel
      ? `(${[localLabel, cloudLabel && `雲端 ${cloudLabel}`].filter(Boolean).join(' · ')})`
      : '(未匯入)';
    slot.className = hasLocal ? 'pos' : 'muted';
  }
  $(group.id).querySelector('.csv-clear').hidden = !hasImports;
  group.refresh();
}

async function loadArchive() {
  try {
    const index = await readRecentReplayIndex();
    const ends = whitelist.symbols.map(symbol => index.coverage?.[symbol]?.[1]).filter(Number.isFinite);
    if (!ends.length) throw new Error('找不到 5 分 K 歷史存檔索引');

    const latestCommon = Math.min(...ends) + STEP;
    const blocks = await readRecentReplayRange(latestCommon - 122 * DAY, latestCommon, { strict: false });
    for (const symbol of whitelist.symbols) {
      const rows = blocks.flatMap(block => block[symbol] ?? []);
      archiveBars.set(symbol, normalizeRows(rows, latestCommon));
    }
    if (![...archiveBars.values()].some(rows => rows.length)) throw new Error('雲端存檔沒有可用的 5 分 K');
    if ($(whitelist.id).querySelector('.csv-status').textContent.startsWith('正在讀取')) {
      setStatus(whitelist, '雲端 M5 歷史資料已載入');
    }
  } catch (err) {
    if ($(whitelist.id).querySelector('.csv-status').textContent.startsWith('正在讀取')) {
      setStatus(whitelist, `雲端資料載入失敗：${err.message}，可上傳 MT5 CSV。`, 'err');
    }
  }
  refreshHistory(whitelist);
}

function wireImports(group) {
  const panel = $(group.id);
  const periodSelect = panel.querySelector('.csv-period');
  const timezoneSelect = panel.querySelector('.csv-offset');
  let pending = Promise.resolve();

  panel.querySelectorAll('input[type="file"][data-symbol]').forEach(input => {
    input.addEventListener('change', () => {
      const files = [...(input.files || [])];
      input.value = '';
      if (!files.length) return;
      const { symbol } = input.dataset;
      const selectedPeriod = periodSelect.value;
      const zone = timezoneSelect.value;
      const offset = zone === 'default'
        ? (group === whitelist ? 'default' : 2)
        : zone === 'us_dst' ? zone : Number(zone);

      pending = pending.then(async () => {
        const importedSummary = [];
        const errors = [];
        let persistedAll = true;
        for (let idx = 0; idx < files.length; idx++) {
          const file = files[idx];
          setStatus(group, `正在解析 ${symbol} (${idx + 1}/${files.length})：${file.name}…`, 'busy');
          try {
            const { rows, period } = parseReplayCsv(await file.text(), {
              period: selectedPeriod,
              offset,
              archive: group === whitelist ? (archiveBars.get(symbol) || []) : [],
            });
            const key = storageKey(symbol, period);
            const merged = normalizeRows([...(importedBars.get(key) || []), ...rows]);
            try {
              await updateSavedBars(store => store.put(merged, key));
            } catch {
              persistedAll = false;
            }
            importedBars.set(key, merged);
            importedSummary.push(`${period} (${merged.length}根)`);
          } catch (err) {
            errors.push(`${file.name}: ${err.message}`);
          }
        }
        if (importedSummary.length) refreshHistory(group);
        if (errors.length && !importedSummary.length) {
          setStatus(group, `匯入失敗：${errors.join('；')}`, 'err');
        } else if (errors.length) {
          setStatus(group, `部分匯入 ${symbol}：${importedSummary.join('、')} ｜ 失敗：${errors.join('；')}`, 'err');
        } else {
          const detail = persistedAll ? '' : '（瀏覽器未儲存，本次可用）';
          setStatus(group, `已匯入 ${symbol}：${importedSummary.join('、')}${detail}`);
        }
      });
    });
  });

  panel.querySelector('.csv-clear').addEventListener('click', () => {
    pending = pending.then(async () => {
      const keys = group.symbols.flatMap(symbol => Object.keys(CSV_PERIODS).map(period => storageKey(symbol, period)));
      try {
        await updateSavedBars(store => keys.forEach(key => store.delete(key)));
        keys.forEach(key => importedBars.delete(key));
        refreshHistory(group);
        setStatus(group, '已清除本區匯入的 K 線');
      } catch {
        setStatus(group, '清除失敗：瀏覽器無法更新已儲存的 K 線', 'err');
      }
    });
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

function wireCapitalPresets(id, limitDescription) {
  const input = $(`${id}-capital`);
  const buttons = input.closest('.capital-presets').querySelectorAll('[data-capital]');
  const budget = $(`${id}-capital-budget`);
  let capital = Number(input.value);
  const dollars = amount => `$${amount.toFixed(2)}`;

  function render() {
    for (const button of buttons) {
      const active = Number(button.dataset.capital) === capital;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    budget.textContent = `單筆目標 ${dollars(capital * 0.005)} · ${limitDescription(capital, dollars)}`;
  }

  input.addEventListener('change', () => {
    const next = Number(input.value);
    if (Number.isFinite(next) && next >= 100) capital = next;
    input.value = capital;
    render();
  });

  for (const button of buttons) {
    button.addEventListener('click', () => {
      input.value = button.dataset.capital;
      input.dispatchEvent(new Event('change'));
    });
  }
  render();
}

initTwStructureLab(() => whitelist.raw, () => whitelist.higher);
initPriceActionLab(() => whitelist.raw, () => whitelist.higher);
initV1DualTrack(() => whitelist.raw, () => whitelist.higher);
initFxV1(fx.raw, fx.higher);
wireCapitalPresets('v1', (capital, dollars) =>
  `起始 Brent 上限 ${dollars(capital * 0.01)} · 起始總上限 ${dollars(capital * 0.02)}（啟用時）`);
wireCapitalPresets('fx', (capital, dollars) =>
  `起始美元桶／交叉盤桶各 ${dollars(capital * 0.01)}（啟用時）`);
importedBars = await loadSavedBars();
for (const group of [whitelist, fx]) {
  refreshHistory(group);
  wireImports(group);
}
void loadArchive();
