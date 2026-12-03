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
    const { balance, margin, leverage, notional, spreadProfile, spreads } = snapshot.settings;
    const sizingDesc = riskU
      ? `固定每筆停損風險 ${riskU}u（按 R 倍數換算）`
      : `本金 ${balance}u · 每筆保證金 ${margin}u · ${leverage} 倍槓桿 · 固定名目部位 ${notional}u`;
    $('strategy-settings').textContent = `${sizingDesc} · 固定停利 1:${activeRr} · ${snapshot.provider} 五分 K`;
    const spreadList = $('strategy-spreads');
    spreadList.textContent = spreadProfile === 'std-2026-12-03'
      ? 'STD 點差（Ask − Bid，價格單位） · ' + [...listedPairs].map(pair => pair + ' ' + spreads[pair]).join('／')
      : '這份備援報表使用舊點差，STD 報表更新中。';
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
    const candStd = Boolean(candidate.settings?.spreadProfile);
    const curStd = Boolean(snapshot.settings?.spreadProfile);
    if (candStd !== curStd) {
      if (candStd) snapshot = candidate;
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

  const rotStyleSelect = $('smart-rot-style');
  const rotSummaryEl = $('smart-rot-summary');
  const rotPrimaryEl = $('smart-rot-primary');
  const rotSubEl = $('smart-rot-sub');
  const rotSubSummaryEl = $('smart-rot-sub-summary');
  const rotWatchEl = $('smart-rot-watch');
  const rotAvoidEl = $('smart-rot-avoid');
  const ROT_STYLE_KEY = 'fx_rotation_style_v1';
  const stratKindsById = {
    1: ['smc-bull', 'smc-bear'],
    2: ['orb-bull', 'orb-bear'],
    3: ['st3-bull', 'st3-bear'],
    4: ['smt-bull', 'smt-bear'],
    5: ['zwr-bull', 'zwr-bear'],
    6: ['don-bull', 'don-bear'],
  };
  let latestRotationPlan = null;

  try {
    const savedStyle = localStorage.getItem(ROT_STYLE_KEY);
    if (savedStyle && rotStyleSelect && [...rotStyleSelect.options].some(o => o.value === savedStyle)) {
      rotStyleSelect.value = savedStyle;
    }
  } catch {}

  function computeDailyRotation(snap, style = 'steady') {
    if (!snap) return null;
    const styleConfig = {
      steady: {
        primaryRrs: ['1', '1.5'],
        fallbackRrs: ['2'],
        minWr: { 1: 55, 1.5: 45, 2: 50, 3: 40 },
        wrWeight: 0.04,
      },
      balanced: {
        primaryRrs: ['1', '1.5', '2', '3'],
        fallbackRrs: [],
        minWr: { 1: 55, 1.5: 45, 2: 38, 3: 30 },
        wrWeight: 0.02,
      },
      aggressive: {
        primaryRrs: ['2', '3'],
        fallbackRrs: ['1.5'],
        minWr: { 1: 55, 1.5: 45, 2: 35, 3: 28 },
        wrWeight: 0.005,
      },
    };
    const cfg = styleConfig[style] || styleConfig.steady;
    const availableRrs = snap.byRr ? Object.keys(snap.byRr) : [String(snap.settings?.rr ?? 1.5)];

    const primary = [];
    const watch = [];
    const avoid = [];
    const byPair = new Map();

    const evalCandidate = (pair, stratId, rrKey, isFallbackRr) => {
      const winMap = snap.byRr?.[rrKey] || (rrKey === String(snap.settings?.rr ?? 1.5) ? snap.windows : null);
      const w72 = winMap?.['72']?.[pair]?.[stratId];
      if (!w72 || !w72.closed) return null;
      const w48 = winMap?.['48']?.[pair]?.[stratId];
      const w24 = winMap?.['24']?.[pair]?.[stratId];
      const wr72 = (100 * w72.wins) / w72.closed;
      const netR72 = Number.isFinite(w72.netR) ? w72.netR : (w72.net > 0 ? 1 : -1);
      const netR48 = Number.isFinite(w48?.netR) ? w48.netR : 0;
      const netR24 = Number.isFinite(w24?.netR) ? w24.netR : 0;
      const minWr = cfg.minWr[rrKey] ?? 40;
      if (netR72 <= 0 || wr72 < minWr || netR24 < -0.5) return null;
      const weightedR = 0.50 * netR24 + 0.30 * netR48 + 0.20 * netR72;
      const score = weightedR + (wr72 - 48) * cfg.wrWeight + Math.min(w72.closed, 5) * 0.12 - (isFallbackRr ? 0.4 : 0);
      const isStrongPrimary = !isFallbackRr && w72.closed >= 2 && weightedR > 0;
      return {
        pair,
        isMetal: pair.startsWith('XA'),
        stratId,
        stratLabel: '方案' + labels[stratId],
        bullKind: stratKindsById[stratId][0],
        bearKind: stratKindsById[stratId][1],
        rr: Number(rrKey),
        closed72: w72.closed,
        wins72: w72.wins,
        wr72,
        net72: w72.net,
        netR72,
        closed24: w24?.closed ?? 0,
        netR24,
        weightedR,
        score,
        tier: isStrongPrimary ? 'primary' : 'watch',
        reason: isStrongPrimary
          ? '72h正期望＋近期延續'
          : (isFallbackRr ? '高盈虧比備選' : (w72.closed < 2 ? '樣本僅1筆' : '動能偏平')),
      };
    };

    for (const pair of listedPairs) {
      let bestPrimary = null;
      let bestWatch = null;
      const primaryPool = cfg.primaryRrs.filter(r => availableRrs.includes(r));
      const fallbackPool = cfg.fallbackRrs.filter(r => availableRrs.includes(r));

      for (let stratId = 1; stratId <= 6; stratId++) {
        for (const rrKey of primaryPool) {
          const cand = evalCandidate(pair, stratId, rrKey, false);
          if (!cand) continue;
          if (cand.tier === 'primary') {
            if (!bestPrimary || cand.score > bestPrimary.score) bestPrimary = cand;
          } else if (!bestWatch || cand.score > bestWatch.score) {
            bestWatch = cand;
          }
        }
      }
      if (!bestPrimary && !bestWatch && fallbackPool.length) {
        for (let stratId = 1; stratId <= 6; stratId++) {
          for (const rrKey of fallbackPool) {
            const cand = evalCandidate(pair, stratId, rrKey, true);
            if (cand && (!bestWatch || cand.score > bestWatch.score)) bestWatch = cand;
          }
        }
      }

      const chosen = bestPrimary || bestWatch;
      if (chosen) {
        byPair.set(pair, chosen);
        if (chosen.tier === 'primary') primary.push(chosen);
        else watch.push(chosen);
      } else {
        const avoidItem = { pair, tier: 'avoid', reason: '72h無達標高勝率組合或24h轉弱' };
        byPair.set(pair, avoidItem);
        avoid.push(avoidItem);
      }
    }

    primary.sort((a, b) => b.score - a.score || b.wr72 - a.wr72);
    watch.sort((a, b) => b.score - a.score || b.wr72 - a.wr72);
    return { cutoff: snap.cutoff, style, primary, watch, avoid, byPair };
  }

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
    const plan = computeDailyRotation(snapshot, style);
    latestRotationPlan = plan;
    window.dispatchEvent(new CustomEvent('fx-rotation-updated', { detail: plan }));

    const styleName = style === 'steady' ? '高勝率穩健型' : (style === 'balanced' ? '平衡型' : '大波段進攻型');
    rotSummaryEl.textContent = `風格：${styleName} · 🟢 今日主力 ${plan.primary.length} 組 · 🟡 輕倉觀察 ${plan.watch.length} 組 · ⛔ 避開熔斷 ${plan.avoid.length} 組 · 數據截止 ${when(plan.cutoff)}（每 30 分鐘自動輪動）`;

    rotPrimaryEl.replaceChildren();
    if (!plan.primary.length) {
      const emptyMsg = make('p', '目前盤面偏震盪，無同時滿足 72h 多筆正期望與高勝率門檻的主力配對，建議先看下方輕倉觀察組或等待下個時段。');
      emptyMsg.className = 'range-scan-status';
      rotPrimaryEl.append(emptyMsg);
    } else {
      for (const item of plan.primary) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `smart-rot-card${item.isMetal ? ' is-metal' : ''}`;
        card.title = `點擊切換主圖至 ${item.pair}`;
        const top = document.createElement('div');
        top.className = 'smart-rot-card-top';
        const pairSpan = make('span', `${item.isMetal ? '🥇 ' : ''}${item.pair}`);
        pairSpan.className = 'smart-rot-pair';
        const rrSpan = make('span', `停利 1:${item.rr}`);
        rrSpan.className = 'smart-rot-rr';
        top.append(pairSpan, rrSpan);

        const stratDiv = make('div', item.stratLabel);
        stratDiv.className = 'smart-rot-strat';

        const metrics = document.createElement('div');
        metrics.className = 'smart-rot-metrics';
        const r72Text = `${item.netR72 >= 0 ? '+' : ''}${item.netR72.toFixed(2)}R`;
        const r24Text = item.closed24 > 0 ? ` · 24h ${item.netR24 >= 0 ? '+' : ''}${item.netR24.toFixed(2)}R` : '';
        metrics.innerHTML = `72h <b>勝率 ${item.wr72.toFixed(1)}%</b>（${item.closed72}筆 · <b>${r72Text}</b>）${r24Text}`;

        card.append(top, stratDiv, metrics);
        card.addEventListener('click', () => jumpToChartPair(item.pair));
        rotPrimaryEl.append(card);
      }
    }

    if (rotSubEl && rotWatchEl && rotAvoidEl) {
      rotWatchEl.replaceChildren();
      rotAvoidEl.replaceChildren();
      const hasSub = plan.watch.length > 0 || plan.avoid.length > 0;
      rotSubEl.hidden = !hasSub;
      if (rotSubSummaryEl) {
        rotSubSummaryEl.textContent = `展開查看：🟡 輕倉觀察 ${plan.watch.length} 組 · ⛔ 今日避開（熔斷）${plan.avoid.length} 組`;
      }
      for (const item of plan.watch) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'smart-rot-chip is-watch';
        chip.textContent = `🟡 ${item.pair} · ${item.stratLabel} @ 1:${item.rr}（${item.closed72}筆 ${item.wr72.toFixed(0)}% · ${item.reason}）`;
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
  };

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
      if (!raw || !raw.byRr || !raw.settings?.spreadProfile || coverage(raw) < listedPairs.size || (force && Date.now() / 1000 - raw.generatedAt > 35 * 60)) {
        alternate = await readSnapshot(apiEndpoint + '?ref=strategy-data&v=' + token,
          { Accept: 'application/vnd.github.raw+json' });
        useSnapshot(alternate);
      }
      updateFailed = !raw && !alternate;
      if (!snapshot || !snapshot.byRr || !snapshot.settings?.spreadProfile || coverage(snapshot) < listedPairs.size) {
        useSnapshot(await readSnapshot('./strategy-performance-backup.json'));
      }
      if (!snapshot) status.textContent = '目前無法載入策略排行。可按「檢查更新」重試。';
    } finally {
      busy = false;
      refresh.disabled = false;
      renderAll();
    }
  }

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
