'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const status = $('strategy-status');
  if (!status) return;
  const period = $('strategy-window');
  const categorySelect = $('strategy-category');
  const scope = $('strategy-scope');
  const rrSelect = $('strategy-rr');
  const sizingSelect = $('strategy-sizing');
  const refresh = $('strategy-refresh');
  const table = $('strategy-table');
  const tableHeadRow = $('strategy-table-head-row');
  const windowLegend = $('strategy-window-legend');
  const topTwo = $('strategy-top-two');
  const winners = $('strategy-winners');
  const listedPairs = new Set([...$('pair').options].map(option => option.value));
  const endpoint = 'https://raw.githubusercontent.com/timsam8888-lab/fx-analysis-web/strategy-data/strategy-performance.json';
  const apiEndpoint = 'https://api.github.com/repos/timsam8888-lab/fx-analysis-web/contents/strategy-performance.json';
  const labels = rotationStrategyLabels;
  const TARGET_SPREAD_PROFILE = 'pro-0.6pip-v2';
  const CATEGORY_KEY = 'fx_strategy_category_v1';
  const rotationIntervalSeconds = 180;
  const intervals = [24, 48, 72];
  const clock = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', hourCycle: 'h23',
  });
  const when = seconds => clock.format(seconds * 1000);
  const empty = () => ({ filled: 0, wins: 0, closed: 0, open: 0, net: 0, netR: 0 });
  const percent = row => row.closed ? (100 * row.wins / row.closed).toFixed(1) + '%' : '—';
  const netRText = row => row.closed && Number.isFinite(row.netR)
    ? `淨 ${row.netR > 0 ? '+' : ''}${row.netR.toFixed(2)}R` : '';
  const make = (type, text) => Object.assign(document.createElement(type), { textContent: text });
  let snapshot;
  let busy = false;
  let updateFailed = false;

  // Sync initial leaderboard RR & category with user's saved preferences
  try {
    const savedRr = localStorage.getItem('fx_target_rr_v1');
    if (savedRr && rrSelect && [...rrSelect.options].some(o => o.value === savedRr)) {
      rrSelect.value = savedRr;
    }
    const savedCat = localStorage.getItem(CATEGORY_KEY);
    if (savedCat && categorySelect && ['limit', 'market'].includes(savedCat)) {
      categorySelect.value = savedCat;
    }
  } catch {}

  function getLeaderboardIds() {
    return categorySelect?.value === 'market' ? strategyGroups.market : strategyGroups.limit;
  }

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
    const energy = Boolean(energyInstruments[pair]);
    if (scope.value === 'energy') return energy;
    if (scope.value === 'crypto') return Boolean(cryptoInstruments[pair]);
    if (scope.value === 'fx') return !metal && !specialInstruments[pair];
    if (scope.value === 'metal') return metal;
    if (scope.value === 'scanner') {
      if (strategy >= 7 || cryptoInstruments[pair]) return true;
      return !energy && (metal ? [1, 2, 4, 5, 6] : [1, 3, 6]).includes(strategy);
    }
    return true;
  }

  const rankByNet = (a, b) => b.displayNet - a.displayNet || b.closed - a.closed || a.id - b.id;

  function summarize(hours) {
    const activeWindows = getActiveWindows();
    const ids = getLeaderboardIds();
    const totals = Object.fromEntries(ids.map(id => [id, { ...empty(), displayNet: 0 }]));
    const pairs = [...listedPairs].filter(pair => include(pair, ids[0]))
      .map(pair => [pair, activeWindows?.[hours]?.[pair]]);
    const leaders = new Map();
    let bestTrade = null;
    for (const [pair, data] of pairs) {
      const eligible = [];
      for (const i of ids) {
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
    const ranks = ids.map(id => ({ ...totals[id], id })).filter(row => row.closed)
      .sort(rankByNet);
    return { ids, totals, pairs, leaders, best: ranks[0], bestTrade };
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
          if (netRText(entry)) item.append(make('span', netRText(entry)));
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
    if (netRText(row)) td.append(make('span', netRText(row)));
    if (row.open) td.append(make('span', `${row.open} 筆未平倉`));
  }

  function render() {
    if (!snapshot) return;
    const isMarket = categorySelect?.value === 'market';
    const ids = getLeaderboardIds();
    if (windowLegend) {
      windowLegend.textContent = isMarket ? '六套方案明細（⚡ 市價進出）' : '六套方案明細（📌 掛單進出）';
    }
    if (tableHeadRow) {
      tableHeadRow.replaceChildren(
        Object.assign(make('th', '商品'), { scope: 'col' }),
        ...ids.map(id => Object.assign(make('th', labels[id]), { scope: 'col' })),
      );
    }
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
      card.append(make('span', `${h} 小時 · ${isMarket ? '⚡市價' : '📌掛單'} · 1:${activeRr}`));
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
        td.colSpan = ids.length;
        td.textContent = '等待此商品的回測資料';
        continue;
      }
      const leader = leaders.get(pair)[0]?.id;
      for (const i of ids) {
        const cellRow = include(pair, i) ? rows[i] : null;
        drawCell(tr, cellRow, i === leader && calcDisplayNet(cellRow) > 0);
      }
    }
    table.tFoot.replaceChildren();
    const footer = table.tFoot.insertRow();
    const totalLabel = make('th', '合計');
    totalLabel.scope = 'row';
    footer.append(totalLabel);
    for (const i of ids) drawCell(footer, totals[i], best?.id === i && best.displayNet > 0);
    const { balance, margin, leverage, notional, spreadProfile } = snapshot.settings;
    const sizingDesc = riskU
      ? `固定每筆停損風險 ${riskU}u（按 R 倍數換算）`
      : `本金 ${balance}u · 每筆保證金 ${margin}u · ${leverage} 倍槓桿 · 固定名目部位 ${notional}u`;
    $('strategy-settings').textContent = `${sizingDesc} · 固定停利 1:${activeRr} · ${snapshot.provider} 五分 K`;
    const spreadList = $('strategy-spreads');
    spreadList.textContent = spreadProfile === TARGET_SPREAD_PROFILE
      ? 'Pro 帳號成本 · 零點差 · 外匯、金銀、能源來回 0.60 pip · BTC/USD 每 0.1 手來回 0.60 u'
      : '這份報表使用舊版設定，Pro 0.60 pip（12 套）報表更新中。';
    $('strategy-window-caption').textContent = `${when(snapshot.cutoff - hours * 3600)} 至 ${when(snapshot.cutoff)}（台灣時間）`;
    const age = Date.now() / 1000 - snapshot.generatedAt;
    const lastBar = Math.max(...[...listedPairs].map(pair => snapshot.latestBars[pair]).filter(Number.isFinite));
    const covered = coverage(snapshot);
    const notes = [];
    if (updateFailed) notes.push('暫時無法取得新結果，顯示上次資料');
    if (!hasSelectedRr && rrKey !== activeRr) notes.push(`排程更新中，暫顯示 1:${activeRr}`);
    if (age > rotationIntervalSeconds * 3) notes.push('更新延遲');
    if (covered < listedPairs.size) notes.push(`${covered}/${listedPairs.size} 個商品已有資料`);
    status.textContent = [...notes, `計算截止 ${when(snapshot.cutoff)}`, `最近行情 ${when(lastBar)}`, '約每 3 分鐘排程更新'].join(' · ');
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
    const candV2 = candidate.settings?.spreadProfile === TARGET_SPREAD_PROFILE;
    const curV2 = snapshot.settings?.spreadProfile === TARGET_SPREAD_PROFILE;
    if (candV2 !== curV2) {
      if (candV2) snapshot = candidate;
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

  const minWinRate = Number($('smart-rotation-panel')?.dataset.minWinRate ?? 70);
  const minWinRateLabel = `${minWinRate}%`;
  const rotWinRateEl = $('smart-rot-min-win-rate');
  if (rotWinRateEl) rotWinRateEl.textContent = minWinRateLabel;
  const rotCategorySelect = $('smart-rot-category');
  const rotStyleSelect = $('smart-rot-style');
  const rotSummaryEl = $('smart-rot-summary');
  const rotPrimaryEl = $('smart-rot-primary');
  const rotSubEl = $('smart-rot-sub');
  const rotSubSummaryEl = $('smart-rot-sub-summary');
  const rotWatchEl = $('smart-rot-watch');
  const rotAvoidEl = $('smart-rot-avoid');
  const ROT_STYLE_KEY = 'fx_rotation_style_v1';
  const ROT_CAT_KEY = document.body.classList.contains('phone-view')
    ? 'fx_phone_rotation_category_v1'
    : 'fx_rotation_category_v1';
  let latestRotationPlan = null;

  try {
    const savedStyle = localStorage.getItem(ROT_STYLE_KEY);
    if (savedStyle && rotStyleSelect && [...rotStyleSelect.options].some(o => o.value === savedStyle)) {
      rotStyleSelect.value = savedStyle;
    }
    const savedRotCat = localStorage.getItem(ROT_CAT_KEY);
    if (savedRotCat && rotCategorySelect && [...rotCategorySelect.options].some(o => o.value === savedRotCat)) {
      rotCategorySelect.value = savedRotCat;
    }
  } catch {}

  function jumpToChartPair(pair) {
    const pairEl = $('pair');
    if (pairEl && pairEl.value !== pair) {
      pairEl.value = pair;
      pairEl.dispatchEvent(new Event('change'));
    }
    ($('chart-stage') || $('chart'))?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function renderSmartRotation() {
    if (!snapshot || !rotPrimaryEl || !rotSummaryEl) return;
    const style = rotStyleSelect?.value || 'steady';
    const rotCat = rotCategorySelect?.value || 'limit';
    const strategyIds = strategyGroups[rotCat] || strategyGroups.limit;
    const plan = computeDailyRotation(snapshot, listedPairs, style, {
      maxPerPair: Infinity, minWinRate, rankByWinRate: true, rejectNegativeWindows: true, strategyIds,
    });
    latestRotationPlan = plan;
    window.dispatchEvent(new CustomEvent('fx-rotation-updated', { detail: plan }));

    const catName = rotCat === 'market' ? '⚡市價進出' : (rotCat === 'all' ? '🔀全部（掛單＋市價）' : '📌掛單進出');
    const styleName = style === 'steady' ? '高勝率穩健型' : (style === 'balanced' ? '平衡型' : '大波段進攻型');
    const rotationDelayed = Date.now() / 1000 - snapshot.generatedAt > rotationIntervalSeconds * 3;
    const dataStatus = plan.cutoff == null ? '等待輪動績效資料'
      : `數據截止 ${when(plan.cutoff)}（約每 3 分鐘自動輪動${rotationDelayed ? ' · 更新延遲' : ''}）`;
    rotSummaryEl.textContent = `${catName} · 同分偏好：${styleName} · 🟢 主力（≥${minWinRateLabel}）${plan.primary.length} 套 · 🟡 觀察 ${plan.watch.length} 套 · ⛔ 避開 ${plan.avoid.length} 個商品 · ${dataStatus}`;

    rotPrimaryEl.replaceChildren();
    const formatR = value => Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(2)}R` : '—';
    const displayed = plan.primary;
    if (!displayed.length) {
      const emptyMsg = make('p', `目前沒有符合 ≥${minWinRateLabel} 勝率與淨 R 門檻的方案。`);
      emptyMsg.className = 'range-scan-status';
      rotPrimaryEl.append(emptyMsg);
    } else {
      const byProduct = new Map();
      for (const item of displayed) {
        if (!byProduct.has(item.pair)) byProduct.set(item.pair, []);
        byProduct.get(item.pair).push(item);
      }
      for (const [pair, items] of byProduct) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `smart-rot-card${items[0].isMetal ? ' is-metal' : ''}`;
        card.title = `點擊切換主圖至 ${pair}`;
        const pairSpan = make('span', `${items[0].isMetal ? '🥇 ' : ''}${pair}`);
        pairSpan.className = 'smart-rot-pair';
        card.append(pairSpan);
        for (const item of items) {
          const block = make('span', '');
          block.className = 'smart-rot-strategy';
          const top = make('span', '');
          top.className = 'smart-rot-card-top';
          const prefix = item.orderType === 'market' ? '⚡' : '';
          const label = make('span', `${prefix}${item.stratLabel}`);
          label.className = 'smart-rot-strat';
          const rr = make('span', `停利 1:${item.rr}`);
          rr.className = 'smart-rot-rr';
          top.append(label, rr);
          const metrics = make('span', '');
          metrics.className = 'smart-rot-metrics';
          const r24Text = item.closed24 > 0 ? ` · 24h ${formatR(item.netR24)}` : '';
          if (Number.isFinite(item.wr72)) {
            metrics.append('72h ', make('b', `勝率 ${item.wr72.toFixed(1)}%`), `（${item.closed72} 筆 · `,
              make(item.netR72 > 0 ? 'b' : 'span', formatR(item.netR72)), `）${r24Text}`);
          } else {
            metrics.textContent = '72h 尚無已平倉樣本';
          }
          block.append(top, metrics);
          card.append(block);
        }
        card.addEventListener('click', () => jumpToChartPair(pair));
        rotPrimaryEl.append(card);
      }
    }

    if (rotSubEl && rotWatchEl && rotAvoidEl) {
      rotWatchEl.replaceChildren();
      rotAvoidEl.replaceChildren();
      const hasSub = plan.watch.length > 0 || plan.avoid.length > 0;
      rotSubEl.hidden = !hasSub;
      if (rotSubSummaryEl) {
        rotSubSummaryEl.textContent = `展開查看：🟡 輕倉觀察 ${plan.watch.length} 套 · ⛔ 避開 ${plan.avoid.length} 個商品`;
      }
      for (const item of plan.watch) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'smart-rot-chip is-watch';
        const prefix = item.orderType === 'market' ? '⚡' : '';
        chip.textContent = `🟡 ${item.pair} · ${prefix}${item.stratLabel} @ 1:${item.rr}（${item.closed72}筆 ${item.wr72.toFixed(0)}% · ${item.reason}）`;
        chip.addEventListener('click', () => jumpToChartPair(item.pair));
        rotWatchEl.append(chip);
      }
      for (const item of plan.avoid) {
        const chip = make('span', `⛔ ${item.pair}（今日觀望）`);
        chip.className = 'smart-rot-chip is-avoid';
        rotAvoidEl.append(chip);
      }
    }
  }

  window.SmartRotation = {
    getPlan: () => latestRotationPlan,
    getStyle: () => rotStyleSelect?.value || 'steady',
    getCategory: () => rotCategorySelect?.value || 'limit',
  };
  window.StrategyPerformance = {
    get72h(pair, method, rr) {
      const key = method?.replace(/-(bull|bear)$/, '');
      const id = Object.keys(stratKindsById).find(id => stratKindsById[id][0] === `${key}-bull`);
      const windows = snapshot?.byRr?.[String(rr)] ??
        (Number(snapshot?.settings?.rr) === Number(rr) ? snapshot?.windows : null);
      return id ? windows?.['72']?.[pair]?.[id] : null;
    },
  };
  renderSmartRotation();

  const origRender = render;
  function renderAll() {
    origRender();
    renderSmartRotation();
  }

  async function load(force = false) {
    if (busy) return;
    busy = true;
    refresh.disabled = true;
    try {
      const token = force ? Date.now() : Math.floor(Date.now() / 60_000);
      const raw = await readSnapshot(endpoint + '?v=' + token);
      useSnapshot(raw);
      renderAll();
      let alternate = null;
      if (!raw || !raw.byRr || raw.settings?.spreadProfile !== TARGET_SPREAD_PROFILE || coverage(raw) < listedPairs.size || (force && Date.now() / 1000 - raw.generatedAt > rotationIntervalSeconds * 3)) {
        alternate = await readSnapshot(apiEndpoint + '?ref=strategy-data&v=' + token,
          { Accept: 'application/vnd.github.raw+json' });
        useSnapshot(alternate);
      }
      updateFailed = !raw && !alternate;
      if (!snapshot || !snapshot.byRr || snapshot.settings?.spreadProfile !== TARGET_SPREAD_PROFILE || coverage(snapshot) < listedPairs.size) {
        useSnapshot(await readSnapshot('./strategy-performance-backup.json'));
      }
      if (!snapshot) status.textContent = '目前無法載入策略排行。可按「檢查更新」重試。';
    } finally {
      busy = false;
      refresh.disabled = false;
      renderAll();
    }
  }

  categorySelect?.addEventListener('change', () => {
    try { localStorage.setItem(CATEGORY_KEY, categorySelect.value); } catch {}
    if (rotCategorySelect && ['limit', 'market'].includes(categorySelect.value) && rotCategorySelect.value !== 'all') {
      rotCategorySelect.value = categorySelect.value;
      try { localStorage.setItem(ROT_CAT_KEY, rotCategorySelect.value); } catch {}
    }
    renderAll();
  });
  rotCategorySelect?.addEventListener('change', () => {
    try { localStorage.setItem(ROT_CAT_KEY, rotCategorySelect.value); } catch {}
    if (categorySelect && ['limit', 'market'].includes(rotCategorySelect.value)) {
      categorySelect.value = rotCategorySelect.value;
      try { localStorage.setItem(CATEGORY_KEY, categorySelect.value); } catch {}
    }
    renderAll();
  });
  scope.addEventListener('change', renderAll);
  rrSelect?.addEventListener('change', renderAll);
  sizingSelect?.addEventListener('change', renderAll);
  period.addEventListener('change', renderAll);
  rotStyleSelect?.addEventListener('change', () => {
    try { localStorage.setItem(ROT_STYLE_KEY, rotStyleSelect.value); } catch {}
    renderSmartRotation();
  });
  refresh.addEventListener('click', () => void load(true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void load(); });
  setInterval(() => { if (!document.hidden) void load(); }, 60000);
  void load();
})();
