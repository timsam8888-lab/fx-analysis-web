import { DAY, STEP, PRODUCTS, STRATEGIES, normalizeRows } from './replay-combo-engine.mjs?v=2';
import { parseBookCsv } from './replay-advanced.mjs?v=2';
import { readRecentReplayIndex, readRecentReplayRange } from './replay-recent.mjs?v=1';

const $ = id => document.getElementById(id);
const groups = { metals: '貴金屬', energy: '能源', btc: '比特幣', pairs: '雙腿套利', advanced: '機器學習' };
const resultMap = new Map();
const pageSize = 25;
let page = 0;
const taipeiOffset = 8 * 3600;
const inTaipei = timestamp => new Date((timestamp + taipeiOffset) * 1000).toISOString();
const shortTime = timestamp => Number.isFinite(timestamp) ? inTaipei(timestamp).slice(0, 16).replace('T', ' ') : '—';
const money = value => (value > 0 ? '+' : '') + value.toFixed(2) + 'R';
const percent = row => (100 * row.wins / row.trades).toFixed(1) + '%';

function addCheckbox(container, name, value, title, strategy) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.name = name;
  input.value = value;
  input.checked = true;
  label.append(input);
  if (strategy) {
    const info = document.createElement('span');
    const source = document.createElement('a');
    source.href = strategy.url;
    source.target = '_blank';
    source.rel = 'noopener';
    source.textContent = '原始專案';
    const detail = document.createElement('small');
    detail.append(strategy.detail, ' ', source);
    info.append(title, detail);
    label.append(info);
  } else label.append(title);
  container.append(label);
}
for (const [id, product] of Object.entries(PRODUCTS)) addCheckbox($('products'), 'product', id, product.label);
for (const [group, name] of Object.entries(groups)) {
  const box = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = name;
  const grid = document.createElement('div');
  grid.className = 'strategy-grid';
  for (const [id, rule] of Object.entries(STRATEGIES)) {
    if (id === 'walkMl' ? group === 'advanced' : rule.groups.includes(group)) addCheckbox(grid, 'strategy', id, rule.name, rule);
  }
  box.append(legend, grid);
  $('strategies').append(box);
}
for (const rr of [1, 1.3, 1.5, 1.7, 2, 3]) addCheckbox($('ratios'), 'ratio', rr, '1:' + rr);
for (let days = 1; days <= 20; days++) $('view-period').add(new Option(days + ' 天', days));

function table(id, columns, rows) {
  const node = $(id);
  node.replaceChildren();
  const row = node.createTHead().insertRow();
  for (const label of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    row.append(th);
  }
  const body = node.createTBody();
  for (const fields of rows) {
    const tr = body.insertRow();
    for (const field of fields) {
      const td = tr.insertCell();
      if (field?.nodeType) td.append(field);
      else if (typeof field === 'object' && field) {
        td.textContent = field.text;
        td.className = field.className;
      } else td.textContent = field ?? '—';
    }
  }
}

const rCell = value => ({ text: money(value), className: value > 0 ? 'pos' : value < 0 ? 'neg' : '' });
function comboCell(result, row) {
  const names = result.ids.filter((_, n) => row.mask & (1 << n)).map(id => STRATEGIES[id].name);
  return { text: names.join(' ＋ '), className: 'combo' };
}

function showSummary() {
  const options = [...resultMap.values()];
  const previous = $('view-product').value;
  $('view-product').replaceChildren(...options.map(result => new Option(PRODUCTS[result.symbol].label, result.symbol)));
  if (resultMap.has(previous)) $('view-product').value = previous;
  const summaries = options.map(result => {
    const link = document.createElement('button');
    link.type = 'button';
    link.textContent = PRODUCTS[result.symbol].label;
    link.addEventListener('click', () => {
      $('view-product').value = result.symbol;
      page = 0;
      showDetails();
      $('detail').scrollIntoView({ block: 'start' });
    });
    const best = result.combined[0];
    const coverage = shortTime(result.first) + ' ～ ' + shortTime(result.last) +
      (result.bookDays != null ? ' · 委託簿 ' + result.bookDays + ' 個連續完整日' : '');
    const twenty = best && result.periods[19]?.find(row => row.mask === best.mask && row.rr === best.rr);
    return best ? [link, comboCell(result, best), '1:' + best.rr, best.score.toFixed(1), best.good + '/' + result.periods.filter(x => x !== null).length, rCell(best.meanNet), twenty ? rCell(twenty.net) : '—', coverage]
      : [link, result.periods.some(x => x !== null) ? '未達最少平倉筆數' : '資料覆蓋不足', '—', '—', '—', '—', '—', coverage];
  });
  table('summary', ['商品', '綜合第一名', '停損：停利', '綜合分', '淨正 R 天數', '平均淨 R', '此組合的 20 天淨 R', '資料範圍（台灣）'], summaries);
  $('leaders').hidden = !options.length;
  showDetails();
}

function showDetails() {
  const result = resultMap.get($('view-product').value);
  $('detail').hidden = !result;
  if (!result) return;
  table('daily', ['期間', '第一名', '停損：停利', '淨 R', '勝率', '已平倉', '回撤'], result.periods.map((period, i) => {
    const row = period?.[0];
    return row
      ? [i + 1 + ' 天', comboCell(result, row), '1:' + row.rr, rCell(row.net), percent(row), row.trades, money(-row.dd)]
      : [i + 1 + ' 天', period === null ? '資料覆蓋不足' : '未達最少平倉筆數', '—', '—', '—', '—', '—'];
  }));
  const days = Number($('view-period').value);
  const rows = (days ? result.periods[days - 1] : result.combined) ?? [];
  $('ranking-title').textContent = PRODUCTS[result.symbol].label + ' · ' + (days ? days + ' 天排名' : '綜合排名');
  const offset = page * pageSize;
  const visible = rows.slice(offset, offset + pageSize);
  const columns = days ? ['名次', '策略組合', '停損：停利', '淨 R', '勝率', '已平倉', '持倉中', '最大回撤']
    : ['名次', '策略組合', '停損：停利', '綜合分', '有排名天數', '淨正 R 天數', '平均淨 R', '最高回撤'];
  table('rankings', columns, visible.map((row, i) => {
    const fixed = [offset + i + 1, comboCell(result, row), '1:' + row.rr];
    return fixed.concat(days ? [rCell(row.net), percent(row), row.trades, row.active, money(-row.dd)]
      : [row.score.toFixed(1), row.ranked, row.good, rCell(row.meanNet), money(-row.maxDD)]);
  }));
  $('page').textContent = rows.length ? (offset + 1) + '–' + Math.min(offset + pageSize, rows.length) + ' / ' + rows.length + ' 組' : '目前沒有符合條件的排名';
  $('prev').disabled = page === 0;
  $('next').disabled = offset + pageSize >= rows.length;
}
for (const control of ['view-product', 'view-period']) $(control).addEventListener('change', () => {
  page = 0;
  showDetails();
});
$('prev').addEventListener('click', () => { page--; showDetails(); });
$('next').addEventListener('click', () => { page++; showDetails(); });

function runWorker(products, options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('./replay-combo-worker.mjs?v=2', { type: 'module' });
    const finish = error => {
      worker.terminate();
      if (error) reject(error);
      else resolve();
    };
    worker.onerror = event => finish(new Error(event.message || '計算無法啟動'));
    worker.onmessage = ({ data }) => {
      if (data.error) finish(new Error(data.error));
      else if (data.done) finish();
      else if (data.result) {
        resultMap.set(data.result.symbol, data.result);
        $('progress').textContent = '正在計算 · 已完成 ' + resultMap.size + ' / ' + Object.keys(products).length + ' 個商品';
      }
    };
    worker.postMessage({ products, options });
  });
}

async function initialCoverage() {
  $('run').disabled = true;
  try {
    const index = await readRecentReplayIndex();
    const ranges = Object.keys(PRODUCTS).map(symbol => index.coverage?.[symbol]?.[1]).filter(Number.isFinite);
    if (!ranges.length) throw new Error('目前沒有歷史資料索引');
    const latestCommon = Math.min(...ranges) + STEP;
    $('end').value = inTaipei(latestCommon).slice(0, 16);
    $('end').max = inTaipei(Math.max(...ranges) + STEP).slice(0, 16);
    $('coverage').textContent = '共同的最近截止時間為 ' + shortTime(latestCommon) + '（台灣）。';
  } catch (error) {
    $('coverage').textContent = '讀取資料索引失敗，可輸入截止時間後重試。' + error.message;
  } finally {
    $('run').disabled = false;
  }
}

$('settings').addEventListener('submit', async event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const selected = form.getAll('strategy');
  const ratios = form.getAll('ratio').map(Number);
  const symbols = form.getAll('product').filter(symbol =>
    selected.some(id => STRATEGIES[id].groups.includes(PRODUCTS[symbol].group)));
  const end = Date.parse($('end').value + ':00+08:00') / 1000;
  if (!Number.isFinite(end) || end % STEP || !symbols.length || !ratios.length) {
    $('progress').textContent = '請勾選商品、對應策略、至少一種停利倍率，並輸入對齊五分 K 的截止時間。';
    return;
  }
  $('run').disabled = true;
  $('leaders').hidden = true;
  $('detail').hidden = true;
  $('progress').textContent = '正在讀取歷史五分 K…';
  resultMap.clear();
  page = 0;
  try {
    const blocks = await readRecentReplayRange(end - 25 * DAY, end, { strict: true });
    const needed = [...new Set(symbols.flatMap(symbol => PRODUCTS[symbol].legs ?? [symbol]))];
    const market = Object.fromEntries(needed.map(symbol => [
      symbol, normalizeRows(blocks.flatMap(block => block[symbol] ?? []), end),
    ]));
    if (!Object.values(market).some(rows => rows.length)) throw new Error('找不到該區間的五分 K');
    const products = Object.fromEntries(symbols.map(symbol => [
      symbol, PRODUCTS[symbol].legs?.map(leg => market[leg]) ?? market[symbol],
    ]));
    const file = $('book-file').files[0];
    if (file?.size > 30 * 1024 * 1024) throw new Error('BTC 委託簿 CSV 請縮小至 30 MB 以內');
    const book = selected.includes('bookImbalance') && symbols.includes('BTCUSD') && file
      ? parseBookCsv(await file.text(), end - 22 * DAY, end) : {};
    const bookNote = selected.includes('bookImbalance') && symbols.includes('BTCUSD') && !file
      ? ' · 等待匯入歷史委託簿，失衡策略未排名' : '';
    await runWorker(products, {
      selected, ratios, end, book, minTrades: Number($('min-trades').value),
      commission: Number($('fee').value) * 10, slippage: Number($('slippage').value),
    });
    showSummary();
    $('progress').textContent = '已完成 ' + resultMap.size + ' 個商品 · 截止 ' + shortTime(end) + '（台灣）' + bookNote;
  } catch (error) {
    $('progress').textContent = '回測未完成。' + error.message;
  } finally {
    $('run').disabled = false;
  }
});

void initialCoverage();
