'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const status = $('strategy-status');
  if (!status) return;
  const period = $('strategy-window');
  const scope = $('strategy-scope');
  const refresh = $('strategy-refresh');
  const table = $('strategy-table');
  const winners = $('strategy-winners');
  const endpoint = 'https://raw.githubusercontent.com/timsam8888-lab/fx-analysis-web/strategy-data/strategy-performance.json';
  const labels = ['', '一 · SMC', '二 · 亞盤 ORB', '三 · 三重 ST', '四 · SMT', '五 · 長影線', '六 · 唐奇安'];
  const intervals = [24, 48, 72];
  const clock = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', hourCycle: 'h23',
  });
  const when = seconds => clock.format(seconds * 1000);
  const empty = () => ({ filled: 0, wins: 0, closed: 0, open: 0, net: 0 });
  const percent = row => row.closed ? (100 * row.wins / row.closed).toFixed(1) + '%' : '—';
  const profit = value => Math.abs(value) < 0.00005 ? '0.0000u' : (value < 0 ? '−' : '+') + Math.abs(value).toFixed(4) + 'u';
  const make = (type, text) => Object.assign(document.createElement(type), { textContent: text });
  let snapshot;
  let busy = false;
  let updateFailed = false;

  function include(pair, strategy) {
    const metal = pair.startsWith('XA');
    if (scope.value === 'fx') return !metal;
    if (scope.value === 'metal') return metal;
    if (scope.value === 'scanner') return (metal ? [1, 2, 4, 5, 6] : [1, 3, 6]).includes(strategy);
    return true;
  }

  function summarize(hours) {
    const totals = Array.from({ length: 7 }, () => empty());
    const pairs = Object.entries(snapshot.windows[hours]).filter(([pair]) => include(pair, 1));
    let bestTrade = null;
    for (const [pair, data] of pairs) {
      for (let i = 1; i <= 6; i++) {
        const row = data[i];
        if (!row || !include(pair, i)) continue;
        for (const key of Object.keys(totals[i])) totals[i][key] += row[key];
        if (row.closed && (!bestTrade || row.net > bestTrade.net)) bestTrade = { ...row, pair, id: i };
      }
    }
    const ranks = totals.map((row, id) => ({ ...row, id })).filter(row => row.closed)
      .sort((a, b) => b.net - a.net || b.closed - a.closed || a.id - b.id);
    return { totals, pairs, best: ranks[0], bestTrade };
  }

  function drawCell(tr, row, best = false) {
    const td = tr.insertCell();
    if (!row) {
      td.textContent = '—';
      return;
    }
    if (best) td.dataset.best = 'true';
    const value = make('strong', row.closed ? profit(row.net) : '—');
    value.dataset.profit = row.net > 0 ? 'positive' : row.net < 0 ? 'negative' : 'flat';
    td.append(value, make('span', `${row.filled} 筆 · 勝率 ${percent(row)}`));
    if (row.open) td.append(make('span', `${row.open} 筆未平倉`));
  }

  function render() {
    if (!snapshot) return;
    const hours = Number(period.querySelector(':checked').value);
    const summaries = Object.fromEntries(intervals.map(h => [h, summarize(h)]));
    winners.replaceChildren(...intervals.map(h => {
      const card = make('div', '');
      card.className = 'strategy-winner';
      const { best, bestTrade } = summaries[h];
      card.append(make('span', h + ' 小時'));
      if (best) {
        card.append(make('strong', `${labels[best.id]} · ${profit(best.net)}`),
          make('span', `${best.filled} 筆成交 · ${best.closed} 筆已平倉 · 勝率 ${percent(best)}`),
          make('span', `商品最高 ${bestTrade.pair}／方案${bestTrade.id}（${profit(bestTrade.net)}）`));
      } else card.append(make('strong', '沒有已平倉交易'));
      return card;
    }));
    const { totals, pairs, best } = summaries[hours];
    const body = table.tBodies[0];
    body.replaceChildren();
    for (const [pair, rows] of pairs) {
      const tr = body.insertRow();
      const name = make('th', pair);
      name.scope = 'row';
      tr.append(name);
      let leader = 0;
      for (let i = 1; i <= 6; i++) {
        if (include(pair, i) && rows[i]?.closed && (!leader || rows[i].net > rows[leader].net)) leader = i;
      }
      for (let i = 1; i <= 6; i++) drawCell(tr, include(pair, i) ? rows[i] : null, i === leader && rows[i].net > 0);
    }
    table.tFoot.replaceChildren();
    const footer = table.tFoot.insertRow();
    const totalLabel = make('th', '合計');
    totalLabel.scope = 'row';
    footer.append(totalLabel);
    for (let i = 1; i <= 6; i++) drawCell(footer, totals[i], best?.id === i && best.net > 0);
    const { balance, margin, leverage, notional, rr } = snapshot.settings;
    $('strategy-settings').textContent = `本金 ${balance}u · 每筆保證金 ${margin}u · ${leverage} 倍槓桿 · 固定名目部位 ${notional}u · 固定停利 ${rr}R · ${snapshot.provider} 五分 K`;
    $('strategy-window-caption').textContent = `${when(snapshot.cutoff - hours * 3600)} 至 ${when(snapshot.cutoff)}（台灣時間）`;
    const age = Date.now() / 1000 - snapshot.generatedAt;
    const lastBar = Math.max(...Object.values(snapshot.latestBars));
    const notes = [];
    if (updateFailed) notes.push('暫時無法取得新結果，顯示上次資料');
    else if (age > 50 * 60) notes.push('更新延遲');
    status.textContent = [...notes, `計算截止 ${when(snapshot.cutoff)}`, `最近行情 ${when(lastBar)}`, '每 30 分鐘排程更新'].join(' · ');
  }

  async function load() {
    if (busy) return;
    busy = true;
    refresh.disabled = true;
    try {
      const response = await fetch(endpoint + '?minute=' + Math.floor(Date.now() / 60_000), {
        cache: 'no-store', signal: AbortSignal.timeout(9000),
      });
      if (!response.ok) throw Error('Snapshot not available');
      const data = await response.json();
      if (data.version !== 1 || !Number.isFinite(data.cutoff) || !Number.isFinite(data.generatedAt) ||
        !intervals.every(h => Object.keys(data.windows?.[h] ?? {}).length === 14)) throw Error('Invalid snapshot');
      if (!snapshot || snapshot.generatedAt <= data.generatedAt) snapshot = data;
      updateFailed = false;
    } catch {
      updateFailed = true;
      if (!snapshot) status.textContent = '目前無法載入策略排行。可按「檢查更新」重試。';
    } finally {
      busy = false;
      refresh.disabled = false;
      render();
    }
  }

  scope.addEventListener('change', render);
  period.addEventListener('change', render);
  refresh.addEventListener('click', load);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void load(); });
  setInterval(() => { if (!document.hidden) void load(); }, 60000);
  void load();
})();
