'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const status = $('strategy-status');
  if (!status) return;
  const period = $('strategy-window');
  const scope = $('strategy-scope');
  const rrSelect = $('strategy-rr');
  const sizingSelect = $('strategy-sizing');
  const refresh = $('strategy-refresh');
  const table = $('strategy-table');
  const topTwo = $('strategy-top-two');
  const winners = $('strategy-winners');
  const listedPairs = new Set([...$('pair').options].map(option => option.value));
  const endpoint = 'https://raw.githubusercontent.com/timsam8888-lab/fx-analysis-web/strategy-data/strategy-performance.json';
  const apiEndpoint = 'https://api.github.com/repos/timsam8888-lab/fx-analysis-web/contents/strategy-performance.json';
  const labels = ['', '一 · SMC', '二 · 亞盤 ORB', '三 · 三重 ST', '四 · SMT', '五 · 長影線', '六 · 唐奇安'];
  const intervals = [24, 48, 72];
  const clock = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', hourCycle: 'h23',
  });
  const when = seconds => clock.format(seconds * 1000);
  const empty = () => ({ filled: 0, wins: 0, closed: 0, open: 0, net: 0, netR: 0 });
  const percent = row => row.closed ? (100 * row.wins / row.closed).toFixed(1) + '%' : '—';
  const make = (type, text) => Object.assign(document.createElement(type), { textContent: text });
  let snapshot;
  let busy = false;
  let updateFailed = false;

  // Sync initial leaderboard RR with user's saved target RR if available
  try {
    const savedRr = localStorage.getItem('fx_target_rr_v1');
    if (savedRr && rrSelect && [...rrSelect.options].some(o => o.value === savedRr)) {
      rrSelect.value = savedRr;
    }
  } catch {}

  function getRiskUnit() {
    const val = sizingSelect?.value || 'notional';
    if (val.startsWith('risk-')) {
      const n = Number(val.slice(5));
      if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
  }

  function profit(value) {
    const riskU = getRiskUnit();
    const digits = riskU ? 2 : 4;
    const eps = riskU ? 0.005 : 0.00005;
    return Math.abs(value) < eps ? (0).toFixed(digits) + 'u' : (value < 0 ? '−' : '+') + Math.abs(value).toFixed(digits) + 'u';
  }

  function getActiveWindows() {
    if (!snapshot) return null;
    const rrKey = rrSelect?.value || '1.5';
    return snapshot.byRr?.[rrKey] || snapshot.windows;
  }

  function calcDisplayNet(row) {
    if (!row) return 0;
    const riskU = getRiskUnit();
    if (riskU !== null && Number.isFinite(row.netR)) return row.netR * riskU;
    return row.net ?? 0;
  }

  function include(pair, strategy) {
    const metal = pair.startsWith('XA');
    if (scope.value === 'fx') return !metal;
    if (scope.value === 'metal') return metal;
    if (scope.value === 'scanner') return (metal ? [1, 2, 4, 5, 6] : [1, 3, 6]).includes(strategy);
    return true;
  }

  const rankByNet = (a, b) => b.displayNet - a.displayNet || b.closed - a.closed || a.id - b.id;

  function summarize(hours) {
    const activeWindows = getActiveWindows();
    const totals = Array.from({ length: 7 }, () => ({ ...empty(), displayNet: 0 }));
    const pairs = [...listedPairs].filter(pair => include(pair, 1))
      .map(pair => [pair, activeWindows?.[hours]?.[pair]]);
    const leaders = new Map();
    let bestTrade = null;
    for (const [pair, data] of pairs) {
      const eligible = [];
      for (let i = 1; i <= 6; i++) {
        const row = data?.[i];
        if (!row || !include(pair, i)) continue;
        const displayNet = calcDisplayNet(row);
        totals[i].filled += row.filled;
        totals[i].wins += row.wins;
        totals[i].closed += row.closed;
        totals[i].open += row.open;
        totals[i].net += row.net;
        totals[i].netR += (row.netR ?? 0);
        totals[i].displayNet += displayNet;
        if (row.closed) eligible.push({ ...row, displayNet, id: i, pair });
      }
      const ranks = eligible.sort(rankByNet).slice(0, 2);
      leaders.set(pair, ranks);
      if (ranks.length && (!bestTrade || rankByNet(ranks[0], bestTrade) < 0)) bestTrade = ranks[0];
    }
    const ranks = totals.map((row, id) => ({ ...row, id })).filter(row => row.closed)
      .sort(rankByNet);
    return { totals, pairs, leaders, best: ranks[0], bestTrade };
  }

  function productHeading(tr, pair) {
    const name = make('th', pair);
    name.scope = 'row';
    tr.append(name);
  }

  function drawTopTwo(summaries) {
    const activeWindows = getActiveWindows();
    const body = topTwo.tBodies[0];
    body.replaceChildren();
    for (const [pair] of summaries[24].pairs) {
      const tr = body.insertRow();
      productHeading(tr, pair);
      for (const hours of intervals) {
        const td = tr.insertCell();
        if (!activeWindows?.[hours]?.[pair]) {
          td.textContent = '等待更新';
          continue;
        }
        const ranked = summaries[hours].leaders.get(pair);
        if (!ranked.length) {
          td.textContent = '無已平倉交易';
          continue;
        }
        const list = document.createElement('ol');
        for (const entry of ranked) {
          const item = document.createElement('li');
          const result = make('b', profit(entry.displayNet));
          result.dataset.profit = entry.displayNet > 0 ? 'positive' : entry.displayNet < 0 ? 'negative' : 'flat';
          item.append(make('b', '方案' + labels[entry.id]), ' ', result,
            make('span', `${entry.closed} 筆已平倉 · 勝率 ${percent(entry)}`));
          list.append(item);
        }
        td.append(list);
        if (ranked.length < 2) td.append(make('span', '僅一套方案有平倉'));
        if (ranked[0].displayNet <= 0) td.append(make('span', '本區間無獲利方案'));
      }
    }
  }

  function drawCell(tr, row, best = false) {
    const td = tr.insertCell();
    if (!row) {
      td.textContent = '—';
      return;
    }
    if (best) td.dataset.best = 'true';
    const netVal = row.displayNet ?? calcDisplayNet(row);
    const value = make('strong', row.closed ? profit(netVal) : '—');
    value.dataset.profit = netVal > 0 ? 'positive' : netVal < 0 ? 'negative' : 'flat';
    td.append(value, make('span', `${row.filled} 筆 · 勝率 ${percent(row)}`));
    if (row.open) td.append(make('span', `${row.open} 筆未平倉`));
  }

  function render() {
    if (!snapshot) return;
    const hours = Number(period.querySelector(':checked').value);
    const rrKey = rrSelect?.value || '1.5';
    const hasSelectedRr = Boolean(snapshot.byRr?.[rrKey]);
    const activeRr = hasSelectedRr ? rrKey : String(snapshot.settings?.rr ?? 1.5);
    const riskU = getRiskUnit();
    const summaries = Object.fromEntries(intervals.map(h => [h, summarize(h)]));
    drawTopTwo(summaries);
    winners.replaceChildren(...intervals.map(h => {
      const card = make('div', '');
      card.className = 'strategy-winner';
      const { best, bestTrade } = summaries[h];
      card.append(make('span', `${h} 小時 · 1:${activeRr}`));
      if (best) {
        card.append(make('strong', `${labels[best.id]} · ${profit(best.displayNet)}`),
          make('span', `${best.filled} 筆成交 · ${best.closed} 筆已平倉 · 勝率 ${percent(best)}`),
          make('span', `商品最高 ${bestTrade.pair}／方案${bestTrade.id}（${profit(bestTrade.displayNet)}）`));
      } else card.append(make('strong', '沒有已平倉交易'));
      return card;
    }));
    const { totals, pairs, leaders, best } = summaries[hours];
    const body = table.tBodies[0];
    body.replaceChildren();
    for (const [pair, rows] of pairs) {
      const tr = body.insertRow();
      productHeading(tr, pair);
      if (!rows) {
        const td = tr.insertCell();
        td.colSpan = 6;
        td.textContent = '等待此商品的回測資料';
        continue;
      }
      const leader = leaders.get(pair)[0]?.id;
      for (let i = 1; i <= 6; i++) {
        const cellRow = include(pair, i) ? rows[i] : null;
        drawCell(tr, cellRow, i === leader && calcDisplayNet(cellRow) > 0);
      }
    }
    table.tFoot.replaceChildren();
    const footer = table.tFoot.insertRow();
    const totalLabel = make('th', '合計');
    totalLabel.scope = 'row';
    footer.append(totalLabel);
    for (let i = 1; i <= 6; i++) drawCell(footer, totals[i], best?.id === i && best.displayNet > 0);
    const { balance, margin, leverage, notional } = snapshot.settings;
    const sizingDesc = riskU
      ? `固定每筆停損風險 ${riskU}u（按 R 倍數換算）`
      : `本金 ${balance}u · 每筆保證金 ${margin}u · ${leverage} 倍槓桿 · 固定名目部位 ${notional}u`;
    $('strategy-settings').textContent = `${sizingDesc} · 固定停利 1:${activeRr} · ${snapshot.provider} 五分 K`;
    $('strategy-window-caption').textContent = `${when(snapshot.cutoff - hours * 3600)} 至 ${when(snapshot.cutoff)}（台灣時間）`;
    const age = Date.now() / 1000 - snapshot.generatedAt;
    const lastBar = Math.max(...[...listedPairs].map(pair => snapshot.latestBars[pair]).filter(Number.isFinite));
    const covered = coverage(snapshot);
    const notes = [];
    if (updateFailed) notes.push('暫時無法取得新結果，顯示上次資料');
    if (!hasSelectedRr && rrKey !== activeRr) notes.push(`排程更新中，暫顯示 1:${activeRr}`);
    if (age > 50 * 60) notes.push('更新延遲');
    if (covered < listedPairs.size) notes.push(`${covered}/${listedPairs.size} 個商品已有資料`);
    status.textContent = [...notes, `計算截止 ${when(snapshot.cutoff)}`, `最近行情 ${when(lastBar)}`, '每 30 分鐘排程更新'].join(' · ');
  }

  function coverage(data) {
    return [...listedPairs].filter(pair => Number.isFinite(data?.latestBars?.[pair]) &&
      intervals.every(h => data.windows?.[h]?.[pair])).length;
  }

  async function readSnapshot(url, headers) {
    try {
      const response = await fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(6500) });
      if (!response.ok) return null;
      const data = await response.json();
      if (data.version === 1 && Number.isFinite(data.cutoff) && Number.isFinite(data.generatedAt) &&
        intervals.every(h => data.windows?.[h]) && data.settings && coverage(data)) return data;
    } catch { /* Try another source. */ }
    return null;
  }

  function useSnapshot(candidate) {
    if (!candidate) return;
    if (!snapshot) {
      snapshot = candidate;
      return;
    }
    const candHasMulti = Boolean(candidate.byRr);
    const curHasMulti = Boolean(snapshot.byRr);
    if (candHasMulti && !curHasMulti) {
      snapshot = candidate;
      return;
    }
    if (!candHasMulti && curHasMulti) return;
    if (candidate.generatedAt > snapshot.generatedAt
      || (candidate.generatedAt === snapshot.generatedAt && coverage(candidate) > coverage(snapshot))) {
      snapshot = candidate;
    }
  }

  async function load(force = false) {
    if (busy) return;
    busy = true;
    refresh.disabled = true;
    try {
      const token = force ? Date.now() : Math.floor(Date.now() / 60_000);
      const raw = await readSnapshot(endpoint + '?v=' + token);
      useSnapshot(raw);
      render();
      let alternate = null;
      if (!raw || !raw.byRr || coverage(raw) < listedPairs.size || (force && Date.now() / 1000 - raw.generatedAt > 35 * 60)) {
        alternate = await readSnapshot(apiEndpoint + '?ref=strategy-data&v=' + token,
          { Accept: 'application/vnd.github.raw+json' });
        useSnapshot(alternate);
      }
      updateFailed = !raw && !alternate;
      if (!snapshot || !snapshot.byRr || coverage(snapshot) < listedPairs.size) {
        useSnapshot(await readSnapshot('./strategy-performance-backup.json'));
      }
      if (!snapshot) status.textContent = '目前無法載入策略排行。可按「檢查更新」重試。';
    } finally {
      busy = false;
      refresh.disabled = false;
      render();
    }
  }

  scope.addEventListener('change', render);
  rrSelect?.addEventListener('change', render);
  sizingSelect?.addEventListener('change', render);
  period.addEventListener('change', render);
  refresh.addEventListener('click', () => void load(true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void load(); });
  setInterval(() => { if (!document.hidden) void load(); }, 60000);
  void load();
})();
