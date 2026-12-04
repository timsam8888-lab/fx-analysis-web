'use strict';

(function initMacroCalendarModule() {
  const CALENDAR_JSON_URL = './economic-calendar.json';
  const TAIPEI_TZ = 'Asia/Taipei';

  const FLAGS = {
    USD: '🇺🇸', EUR: '🇪🇺', GBP: '🇬🇧', JPY: '🇯🇵',
    AUD: '🇦🇺', CAD: '🇨🇦', CHF: '🇨🇭', NZD: '🇳🇿',
    SGD: '🇸🇬', HKD: '🇭🇰', MXN: '🇲🇽', SEK: '🇸🇪',
  };

  const CATEGORY_BADGES = {
    rate: { label: '🏦 央行利率決議', cls: 'cat-rate' },
    nfp: { label: '💥 非農就業', cls: 'cat-nfp' },
    cpi: { label: '🔥 通膨物價', cls: 'cat-cpi' },
    gdp: { label: '📈 GDP 成長', cls: 'cat-gdp' },
    pmi: { label: '🏭 景氣 PMI', cls: 'cat-pmi' },
    speech: { label: '🎙️ 央行談話', cls: 'cat-speech' },
    jobs: { label: '👷 就業數據', cls: 'cat-jobs' },
    macro: { label: '📊 總經數據', cls: 'cat-macro' },
  };

  const WEEKDAY_LABELS = [
    { iso: 1, short: '週一', en: 'Mon' },
    { iso: 2, short: '週二', en: 'Tue' },
    { iso: 3, short: '週三', en: 'Wed' },
    { iso: 4, short: '週四', en: 'Thu' },
    { iso: 5, short: '週五', en: 'Fri' },
    { iso: 6, short: '週六凌晨', en: 'Sat' },
    { iso: 7, short: '週日', en: 'Sun' },
  ];

  const state = {
    events: [],
    updatedAt: null,
    tab: 'this-week', // 'this-week' | 'next-week' | 'central-banks'
    filter: 'high',   // 'high' | 'pair' | 'all'
    collapsed: false,
    sopOpen: false,
    useTaipeiTz: true,
    currentPair: 'USD/JPY',
  };

  function getActiveTimeZone() {
    if (state.useTaipeiTz) return TAIPEI_TZ;
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || TAIPEI_TZ;
    } catch {
      return TAIPEI_TZ;
    }
  }

  function getZonedParts(ms, timeZone) {
    const dtf = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const map = {};
    for (const p of dtf.formatToParts(ms)) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    const wdMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      isoWeekday: wdMap[map.weekday] || 1,
      hour: map.hour || '00',
      minute: map.minute || '00',
      ymd: `${map.year}-${map.month}-${map.day}`,
      md: `${Number(map.month)}/${String(map.day).padStart(2, '0')}`,
      hm: `${map.hour}:${map.minute}`,
    };
  }

  function getMondayStartYmd(refMs, weekOffset, timeZone) {
    const parts = getZonedParts(refMs, timeZone);
    // Shift to Monday of that zoned week using noon UTC anchor to avoid DST edge jumps
    const anchorUtc = Date.UTC(parts.year, parts.month - 1, parts.day, 12, 0, 0);
    const mondayUtc = anchorUtc - (parts.isoWeekday - 1) * 86_400_000 + weekOffset * 7 * 86_400_000;
    const days = [];
    for (let i = 0; i < 7; i += 1) {
      const dUtc = new Date(mondayUtc + i * 86_400_000);
      const y = dUtc.getUTCFullYear();
      const m = String(dUtc.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dUtc.getUTCDate()).padStart(2, '0');
      days.push({
        iso: i + 1,
        ymd: `${y}-${m}-${d}`,
        md: `${Number(m)}/${d}`,
      });
    }
    return days;
  }

  // Fallback recurring generator if economic-calendar.json is ever unreachable or stale
  function generateFallbackEvents(nowMs) {
    const out = [];
    const baseDate = new Date(nowMs);
    for (let mOffset = 0; mOffset <= 1; mOffset += 1) {
      const year = baseDate.getUTCFullYear();
      const month0 = baseDate.getUTCMonth() + mOffset;
      const d1 = new Date(Date.UTC(year, month0, 1, 13, 30, 0));
      // Find first Friday (UTC day === 5) for US NFP
      const firstFridayDay = 1 + ((5 - d1.getUTCDay() + 7) % 7);
      const nfpTs = Math.floor(Date.UTC(year, month0, firstFridayDay, 13, 30, 0) / 1000);
      out.push({
        id: `fb-nfp-${nfpTs}`,
        timeUtc: new Date(nfpTs * 1000).toISOString(),
        timestamp: nfpTs,
        currency: 'USD',
        country: 'US',
        impact: 'high',
        category: 'nfp',
        titleEn: 'Non Farm Payrolls',
        titleZh: '美國非農就業人數變化 (NFP)',
        previous: null,
        forecast: null,
        actual: null,
        affectsMetals: true,
      });
    }
    return out;
  }

  function getPairCurrencies(pair) {
    const p = String(pair || 'USD/JPY').toUpperCase();
    if (p === 'XAU/USD' || p === 'XAG/USD') {
      return new Set(['USD']);
    }
    const [base, quote] = p.split('/');
    return new Set([base, quote].filter(Boolean));
  }

  function eventAffectsPair(ev, pair) {
    const p = String(pair || 'USD/JPY').toUpperCase();
    const isMetal = p === 'XAU/USD' || p === 'XAG/USD';
    if (isMetal) {
      return ev.currency === 'USD' || ev.category === 'rate';
    }
    const ccys = getPairCurrencies(p);
    return ccys.has(ev.currency);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDuration(sec) {
    const abs = Math.max(0, Math.floor(Math.abs(sec)));
    const d = Math.floor(abs / 86400);
    const h = Math.floor((abs % 86400) / 3600);
    const m = Math.floor((abs % 3600) / 60);
    const s = abs % 60;
    if (d > 0) return `${d}天 ${h}小時 ${m}分`;
    if (h > 0) return `${h}小時 ${String(m).padStart(2, '0')}分`;
    if (m > 0) return `${m}分 ${String(s).padStart(2, '0')}秒`;
    return `${s}秒`;
  }

  // Group events that share identical timestamp + currency for cleaner banner summaries
  function summarizeClusterTitle(cluster) {
    if (!cluster.length) return '';
    if (cluster.length === 1) return `${FLAGS[cluster[0].currency] || ''} ${cluster[0].titleZh}`;
    const first = cluster[0];
    const extra = cluster.slice(1).map((e) => e.titleZh.replace(/^(美國|歐元區|英國|日本|澳洲|加拿大|瑞士|紐西蘭)\s*/, '')).join('、');
    return `${FLAGS[first.currency] || ''} ${first.titleZh}（同場含：${extra}）`;
  }

  function evaluateLiveRadar(nowSec, pair) {
    const highEvents = state.events.filter((e) => e.impact === 'high');
    if (!highEvents.length) {
      return { level: 'calm', bannerHtml: '🛡️ 目前無迫近重大財經禁航事件', pairRisk: null };
    }

    // 1. Check active danger window: [T - 30m, T + 15m] -> delta = T - nowSec in [-900, +1800]
    const dangerEvents = highEvents.filter((e) => {
      const delta = e.timestamp - nowSec;
      return delta >= -900 && delta <= 1800;
    });

    // 2. Check post-news sniper window: (T + 15m, T + 45m] -> delta in [-2700, -900)
    const postEvents = highEvents.filter((e) => {
      const delta = e.timestamp - nowSec;
      return delta >= -2700 && delta < -900;
    });

    // 3. Pair-specific risk for #order-plan-bar
    let pairRisk = null;
    const pairDanger = dangerEvents.filter((e) => eventAffectsPair(e, pair));
    if (pairDanger.length) {
      const nearest = pairDanger[0];
      const delta = nearest.timestamp - nowSec;
      pairRisk = {
        level: 'danger',
        event: nearest,
        text: delta >= 0
          ? `🛑 [${nearest.currency} ${nearest.titleZh}] ${formatDuration(delta)}後公佈：建議先觀望並撤除掛單，勿只靠 5% 停損硬扛滑價！`
          : `🚨 [${nearest.currency} ${nearest.titleZh}] 剛公佈 ${Math.ceil(Math.abs(delta) / 60)} 分鐘：點差與滑價劇烈，靜待 15 分鐘洗盤結束再進場！`,
      };
    } else {
      const pairPost = postEvents.filter((e) => eventAffectsPair(e, pair));
      if (pairPost.length) {
        const nearest = pairPost[0];
        const minsAgo = Math.floor((nowSec - nearest.timestamp) / 60);
        pairRisk = {
          level: 'post',
          event: nearest,
          text: `🎯 [${nearest.currency} ${nearest.titleZh}] 已公佈 ${minsAgo} 分鐘：若點差已恢復正常，可留意方案一／四／五回踩掛單（此時設硬停損才有效）`,
        };
      } else {
        const pairSoon = highEvents.find((e) => eventAffectsPair(e, pair) && (e.timestamp - nowSec) > 1800 && (e.timestamp - nowSec) <= 7200);
        if (pairSoon) {
          const delta = pairSoon.timestamp - nowSec;
          pairRisk = {
            level: 'soon',
            event: pairSoon,
            text: `⚠️ [${pairSoon.currency} ${pairSoon.titleZh}] 將於 ${formatDuration(delta)}後公佈：記得提前 30 分鐘撤除未成交掛單或將浮盈推保本`,
          };
        }
      }
    }

    const tz = getActiveTimeZone();

    if (dangerEvents.length) {
      const firstTs = dangerEvents[0].timestamp;
      const cluster = dangerEvents.filter((e) => Math.abs(e.timestamp - firstTs) <= 300);
      const delta = firstTs - nowSec;
      const title = escapeHtml(summarizeClusterTitle(cluster));
      if (delta >= 0) {
        return {
          level: 'danger',
          bannerHtml: `<strong>🛑 重大數據禁航警戒（倒數 ${formatDuration(delta)}）</strong><span>${title} 即將公佈 — <b>請選擇「空手觀望／撤除掛單」</b>，已持倉浮盈請推保本，切勿只靠硬停損硬扛滑價跳空！</span>`,
          pairRisk,
        };
      }
      return {
        level: 'danger',
        bannerHtml: `<strong>🚨 數據剛公佈亂流區（已公佈 ${formatDuration(-delta)}）</strong><span>${title} 正在消化 — 點差暴增易上下雙巴掃損，<b>請再觀望 ${Math.max(1, Math.ceil((900 + delta) / 60))} 分鐘</b>等插針收完！</span>`,
        pairRisk,
      };
    }

    if (postEvents.length) {
      const firstTs = postEvents[0].timestamp;
      const cluster = postEvents.filter((e) => Math.abs(e.timestamp - firstTs) <= 300);
      const minsAgo = Math.floor((nowSec - firstTs) / 60);
      const title = escapeHtml(summarizeClusterTitle(cluster));
      return {
        level: 'post',
        bannerHtml: `<strong>🎯 數據洗盤後黃金狙擊窗（公佈後 ${minsAgo} 分鐘）</strong><span>${title} 第一波掃損已結束 — 點差恢復正常後，搭配<b>方案一 SMC／方案四 SMT／方案五 影線拒絕</b>掛單並設好硬停損最安全！</span>`,
        pairRisk,
      };
    }

    const nextHigh = highEvents.find((e) => e.timestamp > nowSec);
    if (nextHigh) {
      const cluster = highEvents.filter((e) => e.timestamp === nextHigh.timestamp);
      const delta = nextHigh.timestamp - nowSec;
      const zp = getZonedParts(nextHigh.timestamp * 1000, tz);
      const wd = WEEKDAY_LABELS.find((w) => w.iso === zp.isoWeekday)?.short || '';
      const title = escapeHtml(summarizeClusterTitle(cluster));
      if (delta <= 43_200) {
        return {
          level: 'upcoming',
          bannerHtml: `<strong>⚠️ 12 小時內核彈級大事預警（⏳ 倒數 ${formatDuration(delta)}）</strong><span>今日 <b>${zp.hm}</b> ${title} — 建議公佈前 30 分鐘<b>空手觀望／撤掛單</b>，公佈後 15 分鐘再抓反轉！</span>`,
          pairRisk,
        };
      }
      return {
        level: 'calm',
        bannerHtml: `<strong>🛡️ 目前盤面無迫近禁航數據</strong><span>下一場核彈級大事：<b>${wd} (${zp.md}) ${zp.hm}</b> ${title}（距離 ${formatDuration(delta)} · 公佈前 30 分鐘請觀望）</span>`,
        pairRisk,
      };
    }

    return { level: 'calm', bannerHtml: '🛡️ 本週重大數據皆已公佈完畢，可正常依技術結構與硬停損操作', pairRisk };
  }

  function renderCalendarGrid() {
    const gridEl = document.getElementById('macro-week-grid');
    const rangeLabelEl = document.getElementById('macro-range-label');
    const countBadgeEl = document.getElementById('macro-count-badge');
    if (!gridEl) return;

    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const tz = getActiveTimeZone();
    const todayParts = getZonedParts(nowMs, tz);

    const filterFn = (ev) => {
      if (state.filter === 'high') return ev.impact === 'high';
      if (state.filter === 'pair') return eventAffectsPair(ev, state.currentPair);
      return true;
    };

    if (state.tab === 'central-banks') {
      const cbEvents = state.events
        .filter((e) => e.timestamp >= nowSec - 86_400 && (e.category === 'rate' || e.category === 'nfp' || (e.currency === 'USD' && e.category === 'cpi' && e.impact === 'high')))
        .filter(filterFn);

      if (rangeLabelEl) rangeLabelEl.textContent = '未來 3 週全球央行升／降息決議 ＆ 美國非農／CPI 總覽';
      if (countBadgeEl) countBadgeEl.textContent = `共 ${cbEvents.length} 場超級大事`;

      if (!cbEvents.length) {
        gridEl.className = 'macro-cb-list';
        gridEl.innerHTML = '<p class="macro-empty">目前篩選條件下無即將到來的央行決議或非農事件。</p>';
        return;
      }

      gridEl.className = 'macro-cb-list';
      gridEl.innerHTML = cbEvents.map((ev) => {
        const zp = getZonedParts(ev.timestamp * 1000, tz);
        const wd = WEEKDAY_LABELS.find((w) => w.iso === zp.isoWeekday)?.short || '';
        const cat = CATEGORY_BADGES[ev.category] || CATEGORY_BADGES.macro;
        const delta = ev.timestamp - nowSec;
        const statusHtml = delta < -900
          ? `<span class="macro-ev-state done">${ev.actual ? `公佈值 ${escapeHtml(ev.actual)}` : '已結束'}</span>`
          : (delta <= 1800
            ? '<span class="macro-ev-state live">🛑 禁航警戒中</span>'
            : `<span class="macro-ev-state wait">倒數 ${formatDuration(delta)}</span>`);
        return `
          <div class="macro-cb-row ${ev.impact === 'high' ? 'is-high' : ''}">
            <div class="macro-cb-when">
              <span class="macro-cb-date">${zp.md} (${wd})</span>
              <strong class="macro-cb-time">${zp.hm}</strong>
            </div>
            <span class="macro-ccy-pill" data-ccy="${escapeHtml(ev.currency)}">${FLAGS[ev.currency] || ''} ${escapeHtml(ev.currency)}</span>
            <span class="macro-cat-tag ${cat.cls}">${cat.label}</span>
            <strong class="macro-cb-title">${escapeHtml(ev.titleZh)}</strong>
            ${ev.affectsMetals ? '<span class="macro-metal-tag" title="直擊黃金 XAU/USD、白銀 XAG/USD 與美元貨幣對">⚡金銀＆美元劇震</span>' : ''}
            <span class="macro-cb-nums">
              ${ev.previous ? `前值 <b>${escapeHtml(ev.previous)}</b>` : ''}
              ${ev.forecast ? `預測 <b>${escapeHtml(ev.forecast)}</b>` : ''}
            </span>
            ${statusHtml}
          </div>
        `;
      }).join('');
      return;
    }

    const weekOffset = state.tab === 'next-week' ? 1 : 0;
    const weekDays = getMondayStartYmd(nowMs, weekOffset, tz);
    const ymdSet = new Set(weekDays.map((d) => d.ymd));

    const weekEvents = state.events
      .map((ev) => ({ ev, zp: getZonedParts(ev.timestamp * 1000, tz) }))
      .filter(({ ev, zp }) => ymdSet.has(zp.ymd) && filterFn(ev));

    if (rangeLabelEl) {
      const tzLabel = state.useTaipeiTz ? '台灣時間 GMT+8' : `本地時區 (${tz})`;
      rangeLabelEl.textContent = `${weekDays[0].md}（週一）～ ${weekDays[4].md}（週五）· 依${tzLabel}`;
    }
    if (countBadgeEl) {
      const highCnt = weekEvents.filter((x) => x.ev.impact === 'high').length;
      countBadgeEl.textContent = `核彈級 ${highCnt} 場 ／ 共 ${weekEvents.length} 場`;
    }

    // Show Mon-Fri always; include Sat/Sun columns only if events fall on them in active timezone
    const activeDays = weekDays.filter((d) => d.iso <= 5 || weekEvents.some((x) => x.zp.ymd === d.ymd));
    gridEl.className = 'macro-week-grid';
    gridEl.style.setProperty('--macro-cols', String(activeDays.length));

    gridEl.innerHTML = activeDays.map((day) => {
      const wdInfo = WEEKDAY_LABELS.find((w) => w.iso === day.iso) || { short: '', en: '' };
      const isToday = day.ymd === todayParts.ymd;
      const dayItems = weekEvents.filter((x) => x.zp.ymd === day.ymd);
      const hasNuclear = dayItems.some(({ ev }) => ev.category === 'rate' || ev.category === 'nfp' || (ev.category === 'cpi' && ev.currency === 'USD'));

      const cardsHtml = dayItems.length
        ? dayItems.map(({ ev, zp }) => {
          const cat = CATEGORY_BADGES[ev.category] || CATEGORY_BADGES.macro;
          const delta = ev.timestamp - nowSec;
          const isPast = delta < -900;
          const isLiveDanger = delta >= -900 && delta <= 1800;
          const nums = [];
          if (ev.previous) nums.push(`前 ${escapeHtml(ev.previous)}`);
          if (ev.forecast) nums.push(`預 ${escapeHtml(ev.forecast)}`);
          if (ev.actual) nums.push(`<b class="act-val">實 ${escapeHtml(ev.actual)}</b>`);

          return `
            <article class="macro-ev-card ${ev.impact === 'high' ? 'impact-high' : 'impact-med'} ${isPast ? 'is-past' : ''} ${isLiveDanger ? 'is-danger' : ''}">
              <div class="macro-ev-top">
                <span class="macro-ev-time">${zp.hm}</span>
                <span class="macro-ccy-pill" data-ccy="${escapeHtml(ev.currency)}">${FLAGS[ev.currency] || ''} ${escapeHtml(ev.currency)}</span>
                <span class="macro-stars" title="${ev.impact === 'high' ? '核彈級高波動事件：公佈前30分務必觀望' : '中度波動數據'}">${ev.impact === 'high' ? '★★★' : '★★☆'}</span>
              </div>
              <div class="macro-ev-title">${escapeHtml(ev.titleZh)}</div>
              <div class="macro-ev-tags">
                <span class="macro-cat-tag ${cat.cls}">${cat.label}</span>
                ${ev.affectsMetals ? '<span class="macro-metal-tag">⚡金銀劇震</span>' : ''}
              </div>
              ${nums.length ? `<div class="macro-ev-nums">${nums.join(' · ')}</div>` : ''}
              <div class="macro-ev-advice">
                ${isLiveDanger
                  ? '🛑 禁航區：空手觀望／撤掛單'
                  : (isPast
                    ? '✅ 已公佈完畢'
                    : (ev.impact === 'high' ? '🛡️ 前30分觀望 · 後15分抓反轉' : '⚠️ 留意短線點差擴大'))}
              </div>
            </article>
          `;
        }).join('')
        : '<div class="macro-day-calm">🛡️ 無重大數據<br><span>適合純技術結構操作</span></div>';

      return `
        <div class="macro-day-col ${isToday ? 'is-today' : ''} ${hasNuclear ? 'has-nuclear' : ''}">
          <div class="macro-day-head">
            <div>
              <strong>${wdInfo.short}</strong>
              <span class="macro-day-date">${day.md}</span>
            </div>
            ${isToday ? '<span class="macro-today-pill">今天</span>' : (hasNuclear ? '<span class="macro-nuke-pill">🔥 重頭戲</span>' : '')}
          </div>
          <div class="macro-day-body">${cardsHtml}</div>
        </div>
      `;
    }).join('');
  }

  function updateLiveBannerAndShield() {
    const nowSec = Math.floor(Date.now() / 1000);
    const res = evaluateLiveRadar(nowSec, state.currentPair);

    const bannerEl = document.getElementById('macro-alert-banner');
    if (bannerEl) {
      bannerEl.dataset.level = res.level;
      if (bannerEl._lastHtml !== res.bannerHtml) {
        bannerEl.innerHTML = res.bannerHtml;
        bannerEl._lastHtml = res.bannerHtml;
      }
    }

    const planWarnEl = document.getElementById('plan-news-warn');
    if (planWarnEl) {
      if (res.pairRisk) {
        planWarnEl.hidden = false;
        planWarnEl.dataset.level = res.pairRisk.level;
        if (planWarnEl.textContent !== res.pairRisk.text) {
          planWarnEl.textContent = res.pairRisk.text;
        }
      } else {
        planWarnEl.hidden = true;
      }
    }
  }

  async function loadCalendarData() {
    try {
      const res = await fetch(`${CALENDAR_JSON_URL}?t=${Math.floor(Date.now() / 300_000)}`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (Array.isArray(json.events) && json.events.length) {
        state.events = json.events;
        state.updatedAt = json.updatedAt || null;
      } else {
        state.events = generateFallbackEvents(Date.now());
      }
    } catch {
      state.events = generateFallbackEvents(Date.now());
    }
    renderCalendarGrid();
    updateLiveBannerAndShield();
  }

  function bindUi() {
    const pairSelect = document.getElementById('pair');
    if (pairSelect) {
      state.currentPair = pairSelect.value || 'USD/JPY';
      pairSelect.addEventListener('change', () => {
        state.currentPair = pairSelect.value || 'USD/JPY';
        const pairFilterLabel = document.getElementById('macro-filter-pair-label');
        if (pairFilterLabel) pairFilterLabel.textContent = `🎯 僅看 ${state.currentPair} 相關`;
        if (state.filter === 'pair') renderCalendarGrid();
        updateLiveBannerAndShield();
      });
      const pairFilterLabel = document.getElementById('macro-filter-pair-label');
      if (pairFilterLabel) pairFilterLabel.textContent = `🎯 僅看 ${state.currentPair} 相關`;
    }

    document.querySelectorAll('[data-macro-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.macroTab;
        document.querySelectorAll('[data-macro-tab]').forEach((b) => {
          b.classList.toggle('is-active', b === btn);
          b.setAttribute('aria-selected', String(b === btn));
        });
        if (state.collapsed) {
          state.collapsed = false;
          syncCollapseState();
        }
        renderCalendarGrid();
      });
    });

    document.querySelectorAll('[name="macro-filter"]').forEach((input) => {
      input.addEventListener('change', () => {
        if (input.checked) {
          state.filter = input.value;
          renderCalendarGrid();
        }
      });
    });

    const tzBtn = document.getElementById('macro-tz-toggle');
    if (tzBtn) {
      tzBtn.addEventListener('click', () => {
        state.useTaipeiTz = !state.useTaipeiTz;
        tzBtn.textContent = state.useTaipeiTz ? '🕒 台灣時間 (GMT+8)' : '🕒 本地瀏覽器時區';
        renderCalendarGrid();
        updateLiveBannerAndShield();
      });
    }

    const collapseBtn = document.getElementById('macro-collapse-btn');
    if (collapseBtn) {
      collapseBtn.addEventListener('click', () => {
        state.collapsed = !state.collapsed;
        syncCollapseState();
      });
    }

    const sopBtn = document.getElementById('macro-sop-toggle');
    const sopBox = document.getElementById('macro-sop-box');
    if (sopBtn && sopBox) {
      sopBtn.addEventListener('click', () => {
        state.sopOpen = !state.sopOpen;
        sopBox.hidden = !state.sopOpen;
        sopBtn.setAttribute('aria-expanded', String(state.sopOpen));
        sopBtn.textContent = state.sopOpen
          ? '💡 收合「觀望 vs 設停損」風控鐵律 ▲'
          : '💡 發生大事該「觀望」還是「設好停損」？點看三階段鐵律 ▼';
      });
    }
  }

  function syncCollapseState() {
    const bodyEl = document.getElementById('macro-radar-body');
    const collapseBtn = document.getElementById('macro-collapse-btn');
    if (bodyEl) bodyEl.hidden = state.collapsed;
    if (collapseBtn) {
      collapseBtn.setAttribute('aria-expanded', String(!state.collapsed));
      collapseBtn.textContent = state.collapsed ? '展開週曆 ▼' : '收合週曆 ▲';
    }
  }

  window.MacroRadar = {
    getOrderPause(pair, nowSec = Math.floor(Date.now() / 1000)) {
      const halfHour = 30 * 60;
      const event = state.events.reduce((latest, candidate) => {
        if (candidate.impact !== 'high' || !eventAffectsPair(candidate, pair)) return latest;
        if (!(nowSec >= candidate.timestamp - halfHour && nowSec < candidate.timestamp + halfHour)) return latest;
        return !latest || candidate.timestamp > latest.timestamp ? candidate : latest;
      }, null);
      if (!event) return null;
      const resume = getZonedParts((event.timestamp + halfHour) * 1000, getActiveTimeZone());
      return `暫停新單 · ${event.currency} ${event.titleZh} · ${resume.hm} 恢復（公布前後各 30 分鐘）`;
    },
    getPairRisk(pair, nowSec = Math.floor(Date.now() / 1000)) {
      return evaluateLiveRadar(nowSec, pair || state.currentPair).pairRisk;
    },
    setPair(pair) {
      if (!pair || pair === state.currentPair) return;
      state.currentPair = pair;
      const pairFilterLabel = document.getElementById('macro-filter-pair-label');
      if (pairFilterLabel) pairFilterLabel.textContent = `🎯 僅看 ${state.currentPair} 相關`;
      if (state.filter === 'pair') renderCalendarGrid();
      updateLiveBannerAndShield();
    },
    refresh: loadCalendarData,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bindUi();
      loadCalendarData();
      setInterval(updateLiveBannerAndShield, 1_000);
      setInterval(renderCalendarGrid, 60_000);
    });
  } else {
    bindUi();
    loadCalendarData();
    setInterval(updateLiveBannerAndShield, 1_000);
    setInterval(renderCalendarGrid, 60_000);
  }
})();
