'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const intervals = { '5m': [300, '5 分'], '30m': [1800, '30 分'], '1h': [3600, '1 小時'], '4h': [14400, '4 小時'] };
  let step = 300;
  const taipei = 8 * 3600;
  const day = 86400;
  const pageSize = 40;
  const pairs = instrumentGroups.flatMap(([, rows]) => rows.map(([pair]) => pair));
  const clock = time => new Date((time + taipei) * 1000).toISOString().slice(0, 16);
  const stamp = time => Number.isFinite(time) ? clock(time).replace('T', ' ') : '—';
  const pct = value => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
  const ratio = (wins, closed) => closed ? `${(100 * wins / closed).toFixed(1)}%` : '—';
  const num = (value, pair) => Number.isFinite(value)
    ? value.toFixed(specialInstruments[pair]?.digits ?? (pair === 'XAU/USD' ? 2 : pair === 'XAG/USD' || pair.endsWith('/JPY') ? 3 : 5)) : '—';
  const title = id => `方案${rotationStrategyLabels[id]}`;
  let worker;
  let start;
  let end;
  let cursor;
  let trades = [];
  let page = 0;
  let timer;
  let seekId = 0;
  let scheduledSeek;

  function fillTable(id, rows, empty, columns) {
    const body = $(id);
    const frag = document.createDocumentFragment();
    if (!rows.length) {
      const row = document.createElement('tr');
      const cell = row.insertCell();
      cell.colSpan = columns;
      cell.textContent = empty;
      frag.append(row);
    }
    for (const values of rows) {
      const row = document.createElement('tr');
      for (const value of values) row.insertCell().textContent = value;
      frag.append(row);
    }
    body.replaceChildren(frag);
  }

  function paintTrades() {
    // A market fill is known at the open, while a limit touch needs the bar to close.
    const all = trades.filter(trade => trade.entryTime + (trade.strategy >= 7 ? 0 : step) <= cursor).reverse();
    const settled = trade => Number.isFinite(trade.rMultiple) && trade.exitTime + step <= cursor;
    const closed = all.filter(settled);
    const wins = closed.filter(trade => trade.rMultiple > 1e-12).length;
    $('closed').textContent = closed.length;
    $('winrate').textContent = ratio(wins, closed.length);
    $('return').textContent = closed.length ? pct(closed.reduce((sum, trade) => sum + trade.rMultiple, 0)) : '—';
    $('open').textContent = all.length - closed.length;

    const pages = Math.ceil(all.length / pageSize);
    page = Math.max(0, Math.min(page, pages - 1));
    fillTable('trades', all.slice(page * pageSize, (page + 1) * pageSize).map(trade => [
      stamp(trade.entryTime), trade.pair,
      `${title(trade.strategy)} · 1:${trade.rr} · ${trade.dir === 1 || trade.dir === 'buy' ? '多' : '空'}`,
      num(trade.entry, trade.pair), num(trade.sl, trade.pair), num(trade.tp, trade.pair),
      settled(trade) ? `${stamp(trade.exitTime + step)} · ${trade.reason || '已平倉'}` : '持倉中',
      settled(trade) ? pct(trade.rMultiple) : '—',
    ]), '截至此時間尚無模擬成交。', 8);
    $('paging').hidden = pages < 2;
    $('page-number').textContent = `${page + 1}／${pages}`;
    $('previous-page').disabled = page === 0;
    $('next-page').disabled = page + 1 >= pages;

    const hours = Array.from({ length: 24 }, () => ({ wins: 0, closed: 0, net: 0 }));
    for (const trade of closed) {
      const bucket = hours[Math.floor(((trade.entryTime + taipei) % day) / 3600)];
      bucket.closed += 1;
      bucket.wins += Number(trade.rMultiple > 1e-12);
      bucket.net += trade.rMultiple;
    }
    fillTable('hours', hours.map((bucket, hour) => [
      `${String(hour).padStart(2, '0')}:00`, `${bucket.wins}／${bucket.closed}`,
      ratio(bucket.wins, bucket.closed), bucket.closed ? pct(bucket.net) : '—',
    ]), '', 4);
  }

  function paintPicks(picks, covered) {
    const byPair = new Map();
    for (const pick of picks) {
      if (!byPair.has(pick.pair)) byPair.set(pick.pair, []);
      byPair.get(pick.pair).push(pick);
    }
    $('pick-status').textContent = `主力（≥75%）${picks.length} 套 · ${byPair.size} 個商品 · 當時可評估 ${covered}／${pairs.length} · 未達標 ${Math.max(0, covered - byPair.size)} · 資料不足 ${pairs.length - covered}`;

    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text });
    const fmtR = value => `${value > 0 ? '+' : ''}${value.toFixed(2)}R`;
    const makeCards = showPeriod => {
      const cards = [];
      for (const [pair, items] of byPair) {
        const isMetal = pair === 'XAU/USD' || pair === 'XAG/USD';
        const card = make('article', `smart-rot-card${isMetal ? ' is-metal' : ''}`, '');
        card.append(make('h3', 'smart-rot-pair', `${isMetal ? '🥇 ' : ''}${pair}`));
        for (const pick of items) {
          const strategy = make('div', 'smart-rot-strategy', '');
          const heading = make('div', 'smart-rot-card-top', '');
          heading.append(make('span', 'smart-rot-strat', `${pick.id >= 7 ? '⚡ ' : ''}${title(pick.id)}`),
            make('span', 'smart-rot-rr', `停利 1:${pick.rr}`));
          const metrics = make('div', 'smart-rot-metrics', '72h ');
          metrics.append(make('b', '', `勝率 ${ratio(pick.stats.wins, pick.stats.closed)}`),
            `（${pick.stats.closed} 筆 · `, make('b', '', fmtR(pick.stats.netR)), '）');
          if (pick.stats.closed24 > 0) metrics.append(` · 24h ${fmtR(pick.stats.netR24)}`);
          strategy.append(heading, metrics);
          if (showPeriod) {
            const period = pick.period;
            strategy.append(make('div', 'smart-rot-metrics smart-rot-period', period?.closed
              ? `區間勝率 ${ratio(period.wins, period.closed)}（${period.wins} 勝／${period.closed} 筆） · 淨損益 ${fmtR(period.netR)}（${pct(period.netR)}）`
              : '區間尚無已平倉成交'));
          }
          for (const signal of showPeriod ? [] : pick.signals) {
            const type = signal.type === 'market' ? '市價' : '掛單';
            const dir = signal.dir === 'buy' ? '多' : '空';
            strategy.append(make('div', 'smart-rot-signal',
              `${type}${dir} ${num(signal.entry, pair)} · 停損 ${num(signal.sl, pair)} · 停利 ${num(signal.tp, pair)}`));
          }
          card.append(strategy);
        }
        cards.push(card);
      }
      return cards;
    };
    $('picks').replaceChildren(...makeCards(false));
    $('period-picks').replaceChildren(...makeCards(true));
    $('period-status').textContent = picks.length
      ? `${stamp(start)} ～ ${stamp(cursor)}（台灣時間）`
      : '目前沒有達標方案可列出區間統計。';
  }

  function setCursor(time) {
    cursor = Math.max(start, Math.min(end, start + Math.floor((time - start) / step) * step));
    $('clock').textContent = stamp(cursor);
    $('jump').value = clock(cursor);
    $('slider').value = (cursor - start) / step;
    $('back').disabled = cursor <= start;
    $('next').disabled = cursor >= end;
    $('play').disabled = cursor >= end;
    if (cursor >= end) pause();
    page = 0;
    paintTrades();
    $('pick-status').textContent = '正在重建當時的智慧輪動…';
    $('picks').replaceChildren();
    $('period-picks').replaceChildren();
    $('period-status').textContent = '正在更新區間統計…';
    const id = ++seekId;
    clearTimeout(scheduledSeek);
    scheduledSeek = setTimeout(() => worker?.postMessage({ id, seek: true, cutoff: cursor }), 85);
  }

  function pause() {
    clearInterval(timer);
    timer = null;
    $('play').textContent = '播放';
  }

  $('range-form').addEventListener('submit', event => {
    event.preventDefault();
    const rangeStart = Date.parse(`${$('start').value}T00:00:00+08:00`) / 1000;
    const rangeEnd = Date.parse(`${$('end').value}T00:00:00+08:00`) / 1000 + day;
    if (!(rangeEnd > rangeStart && rangeEnd - rangeStart <= 90 * day)) {
      $('load-status').textContent = '請選擇 1 到 90 天的日期區間。';
      return;
    }
    const selectedRatios = new FormData(event.currentTarget).getAll('rr').map(Number);
    if (!selectedRatios.length) {
      $('load-status').textContent = '請至少勾選一種停損停利比。';
      return;
    }
    const group = $('strategy-group');
    const strategyGroup = group.value;
    const groupLabel = group.selectedOptions[0].textContent;
    const interval = $('interval').value;
    const [periodSeconds, periodLabel] = intervals[interval];
    step = periodSeconds;
    for (const option of $('speed').options) option.disabled = Number(option.value) * 60 < step;
    if (Number($('speed').value) * 60 < step) $('speed').value = String(step / 60);
    for (const [id, direction, arrow] of [['back', '往回', '←'], ['next', '往前', '→']]) {
      $(id).textContent = id === 'back' ? `${arrow} ${periodLabel}` : `${periodLabel} ${arrow}`;
      $(id).setAttribute('aria-label', `${direction}${periodLabel}`);
    }
    $('jump').step = step;
    start = rangeStart;
    end = rangeEnd;
    pause();
    clearTimeout(scheduledSeek);
    worker?.terminate();
    $('report').hidden = $('clock-controls').hidden = true;
    $('load-status').textContent = `正在載入 ${pairs.length} 個商品…`;
    $('run').textContent = '重新載入';
    let style = 'steady', token, live;
    try {
      style = localStorage.getItem('fx_rotation_style_v1') || style;
      token = localStorage.getItem('fx_oanda_token')?.trim();
      live = localStorage.getItem('fx_oanda_env') === 'live';
    } catch { /* Optional browser settings may be unavailable. */ }
    worker = new Worker('./replay-rotation-worker.js?v=20261205groups');
    worker.onmessage = ({ data }) => {
      if (data.progress) {
        $('load-status').textContent = `已處理 ${data.progress.done}／${data.progress.total} 個商品…`;
      } else if (data.result) {
        trades = data.result.trades;
        $('active-strategy-group').textContent = groupLabel;
        const products = data.result.products;
        const available = products.filter(product => !product.reason).length;
        $('load-status').textContent = `已納入 ${available}／${products.length} 個商品 · ${periodLabel}盤 · ${groupLabel} · 本次倍率 ${selectedRatios.map(rr => `1:${rr}`).join('、')}。`;
        $('coverage-title').textContent = `商品資料涵蓋範圍（${available}／${products.length}）`;
        fillTable('coverage', products.map(product => [
          product.pair, product.source || '—', stamp(product.first), stamp(product.last),
          product.reason || '已納入',
        ]), '', 5);
        $('slider').max = (end - start) / step;
        $('jump').min = clock(start);
        $('jump').max = clock(end);
        $('report').hidden = $('clock-controls').hidden = false;
        setCursor(start);
      } else if (data.id === seekId && data.cutoff === cursor) {
        paintPicks(data.picks, data.covered);
      } else if (data.error) {
        const status = data.id === 'load' ? $('load-status') : data.id === seekId ? $('pick-status') : null;
        if (status) status.textContent = data.error;
        if (status === $('pick-status')) $('period-status').textContent = '區間統計暫時無法更新。';
      }
    };
    worker.onerror = () => { $('load-status').textContent = '計算中斷，請重新載入覆盤。'; pause(); };
    worker.postMessage({ id: 'load', review: { pairs, start, end, style, token, live, timeline: true, interval, strategyGroup, selectedRatios, archivePairs: replayArchivePairs } });
  });

  $('slider').addEventListener('input', () => { pause(); setCursor(start + Number($('slider').value) * step); });
  $('jump').addEventListener('change', () => {
    const time = Date.parse(`${$('jump').value}+08:00`) / 1000;
    if (Number.isFinite(time)) { pause(); setCursor(time); }
  });
  $('back').addEventListener('click', () => { pause(); setCursor(cursor - step); });
  $('next').addEventListener('click', () => { pause(); setCursor(cursor + step); });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || $('clock-controls').hidden || event.target.isContentEditable || event.target.closest?.('input, select, textarea')) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    $(event.key === 'ArrowLeft' ? 'back' : 'next').click();
  });
  $('play').addEventListener('click', () => {
    if (timer) { pause(); return; }
    $('play').textContent = '暫停';
    timer = setInterval(() => setCursor(cursor + Math.max(1, Math.round(Number($('speed').value) * 60 / step)) * step), 700);
  });
  $('previous-page').addEventListener('click', () => { pause(); page -= 1; paintTrades(); });
  $('next-page').addEventListener('click', () => { pause(); page += 1; paintTrades(); });

  function defaultDates(endDate) {
    if ($('start').value || $('end').value) return;
    $('end').value = endDate;
    $('start').value = new Date(Date.parse(endDate) - 6 * day * 1000).toISOString().slice(0, 10);
  }
  function showArchiveCoverage(coverage) {
    const names = { 外匯: '外匯', 貴金屬: '貴金屬', 能源: '能源', 加密貨幣: 'BTC' };
    const readyDates = [];
    const groups = Object.entries(names).map(([label, name]) => {
      const rows = instrumentGroups.find(([group]) => group === label)?.[1] ?? [];
      const ranges = rows.map(([pair]) => coverage?.[pair.replace('/', '')]);
      if (!ranges.length || !ranges.every(range => Array.isArray(range) && range.length === 2 && range.every(Number.isFinite))) {
        return `${name} 資料不足`;
      }
      const from = Math.max(...ranges.map(range => range[0]));
      const to = Math.min(...ranges.map(range => range[1]));
      if (from + 3 * day <= to) readyDates.push(`${name} ${stamp(from + 3 * day)}`);
      return from <= to ? `${name} ${clock(from).slice(0, 10)}～${clock(to).slice(0, 10)}` : `${name} 無共同區間`;
    });
    $('archive-coverage').textContent = `近期五分 K 各類商品共同涵蓋日期（台灣時間）｜${groups.join(' · ')}`;
    $('archive-warmup').textContent = `以近期資料庫計算，智慧輪動需要前 72 小時行情。各類共同可評估起點約為：${readyDates.join(' · ')}。實際仍依商品交易時段和行情完整度而定。`;
    $('archive-warmup').hidden = !readyDates.length;
  }

  async function fillDefaultRange() {
    try {
      const { readRecentReplayIndex } = await import('./replay-recent.mjs?v=20261205coverage');
      const { latest, coverage } = await readRecentReplayIndex();
      showArchiveCoverage(coverage);
      if (Number.isFinite(latest) && latest > 0) {
        defaultDates(clock(latest).slice(0, 10));
        return;
      }
      const { readReplayArchive } = await import('./replay-archive.mjs?v=20261203');
      const bars = await readReplayArchive('USD/JPY', '1d', new AbortController().signal);
      if (bars.length) {
        defaultDates(bars.at(-1).time);
        return;
      }
    } catch {
      if ($('archive-coverage').textContent.endsWith('載入中…')) {
        $('archive-coverage').textContent = '近期五分 K 日期範圍暫時無法取得。';
      }
    }
    defaultDates(clock(Date.now() / 1000).slice(0, 10));
  }
  void fillDefaultRange();
})();
