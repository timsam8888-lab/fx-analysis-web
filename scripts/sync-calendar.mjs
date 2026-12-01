#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, '..', 'economic-calendar.json');

const COUNTRIES = ['US', 'EU', 'GB', 'JP', 'AU', 'CA', 'CH', 'NZ', 'SG', 'HK', 'MX', 'SE'];

const COUNTRY_FROM_CCY = {
  USD: 'US', EUR: 'EU', GBP: 'GB', JPY: 'JP',
  AUD: 'AU', CAD: 'CA', CHF: 'CH', NZD: 'NZ',
  SGD: 'SG', HKD: 'HK', MXN: 'MX', SEK: 'SE',
};

const CCY_NAME_ZH = {
  USD: '美國', EUR: '歐元區', GBP: '英國', JPY: '日本',
  AUD: '澳洲', CAD: '加拿大', CHF: '瑞士', NZD: '紐西蘭',
  SGD: '新加坡', HKD: '香港', MXN: '墨西哥', SEK: '瑞典',
};

const CENTRAL_BANK_ZH = {
  USD: '聯準會 FOMC',
  EUR: '歐洲央行 ECB',
  GBP: '英國央行 BoE',
  JPY: '日本央行 BoJ',
  AUD: '澳洲央行 RBA',
  CAD: '加拿大央行 BoC',
  CHF: '瑞士央行 SNB',
  NZD: '紐西蘭央行 RBNZ',
  MXN: '墨西哥央行 Banxico',
  SEK: '瑞典央行 Riksbank',
};

const SKIP_EXACT_TITLES = new Set([
  'Interest Rate on Reserve Balances',
  'Interest Rate Projection - 1st Yr',
  'Interest Rate Projection - 2nd Yr',
  'Interest Rate Projection - 3rd Yr',
  'Interest Rate Projection - Longer',
  'Ivey PMI',
  'Deposit Facility Rate',
  'Marginal Lending Rate',
  'CPI-W',
  'CPI seasonally adjusted',
  'ADP Employment Change Weekly',
]);

function classifyAndTranslate(title, currency) {
  const t = String(title || '').trim();
  const region = CCY_NAME_ZH[currency] || currency;
  const bank = CENTRAL_BANK_ZH[currency] || `${region}央行`;

  if (/Interest Rate Decision|Interest Rate$|Official Bank Rate|Cash Rate|Federal Funds Rate/i.test(t)) {
    return { category: 'rate', titleZh: `${bank} 利率決議（升／降息）`, forceHigh: true };
  }
  if (/Press Conference|Monetary Policy Statement|FOMC Statement|FOMC Minutes|Meeting Minutes/i.test(t)) {
    const isMinutes = /Minutes/i.test(t);
    return {
      category: 'speech',
      titleZh: isMinutes ? `${bank} 貨幣政策會議紀要` : `${bank} 貨幣政策聲明／記者會`,
      forceHigh: true,
    };
  }
  if (/Powell|Lagarde|Ueda|Bailey|Bullock|Macklem|Gov .* Speaks|Chair .* Speaks|President .* Speaks/i.test(t)) {
    if (/Powell/i.test(t)) return { category: 'speech', titleZh: '聯準會主席鮑爾 (Powell) 談話', forceHigh: true };
    if (/Lagarde/i.test(t)) return { category: 'speech', titleZh: '歐洲央行總裁拉加德 (Lagarde) 談話', forceHigh: true };
    if (/Ueda/i.test(t)) return { category: 'speech', titleZh: '日本央行總裁植田和男 (Ueda) 談話', forceHigh: true };
    if (/Bailey/i.test(t)) return { category: 'speech', titleZh: '英國央行總裁貝利 (Bailey) 談話', forceHigh: true };
    if (/Bullock/i.test(t)) return { category: 'speech', titleZh: '澳洲央行總裁布洛克 (Bullock) 談話', forceHigh: true };
    if (/Macklem/i.test(t)) return { category: 'speech', titleZh: '加拿大央行總裁麥克勒姆 (Macklem) 談話', forceHigh: true };
    return { category: 'speech', titleZh: `${bank} 總裁官員重要談話`, forceHigh: true };
  }
  if (/Non[- ]?Farm Payrolls|Non-Farm Employment Change/i.test(t)) {
    return { category: 'nfp', titleZh: `${region}非農就業人數變化 (NFP)`, forceHigh: true };
  }
  if (/^ADP Employment Change$|^ADP Non-Farm/i.test(t)) {
    return { category: 'jobs', titleZh: `${region} ADP 小非農就業人數`, forceHigh: false };
  }
  if (/Average Hourly Earnings/i.test(t)) {
    const period = /YoY|y\/y/i.test(t) ? '年增率' : '月增率';
    return { category: 'jobs', titleZh: `${region}平均每小時薪資${period}`, forceHigh: true };
  }
  if (/Unemployment Rate/i.test(t)) {
    return { category: 'jobs', titleZh: `${region}失業率`, forceHigh: currency === 'USD' || currency === 'CAD' || currency === 'GBP' };
  }
  if (/Employment Change/i.test(t)) {
    return { category: 'jobs', titleZh: `${region}就業人數變化`, forceHigh: true };
  }
  if (/JOLTs Job Openings/i.test(t)) {
    return { category: 'jobs', titleZh: `${region} JOLTs 職位空缺數`, forceHigh: true };
  }
  if (/Initial Jobless Claims|Unemployment Claims/i.test(t)) {
    return { category: 'jobs', titleZh: `${region}初領失業救濟金人數`, forceHigh: false };
  }
  if (/Core PCE Price Index/i.test(t)) {
    const period = /YoY|y\/y/i.test(t) ? '年增率' : '月增率';
    return { category: 'cpi', titleZh: `${region}核心 PCE 物價指數${period}`, forceHigh: true };
  }
  if (/PCE Price Index/i.test(t)) {
    const period = /YoY|y\/y/i.test(t) ? '年增率' : '月增率';
    return { category: 'cpi', titleZh: `${region} PCE 物價指數${period}`, forceHigh: false };
  }
  if (/Core Inflation Rate|Core CPI/i.test(t)) {
    const period = /YoY|y\/y/i.test(t) ? '年增率' : '月增率';
    return { category: 'cpi', titleZh: `${region}核心 CPI 通膨${period}`, forceHigh: true };
  }
  if (/Inflation Rate|CPI/i.test(t)) {
    const isFlash = /Flash|Prel/i.test(t) ? '初值' : '';
    const period = /YoY|y\/y/i.test(t) ? '年增率' : (/MoM|m\/m/i.test(t) ? '月增率' : '');
    return { category: 'cpi', titleZh: `${region} CPI 通膨${period}${isFlash}`, forceHigh: currency === 'USD' || currency === 'EUR' || currency === 'GBP' || currency === 'CHF' };
  }
  if (/Core PPI/i.test(t)) {
    const period = /YoY|y\/y/i.test(t) ? '年增率' : '月增率';
    return { category: 'cpi', titleZh: `${region}核心 PPI 生產者物價${period}`, forceHigh: false };
  }
  if (/^PPI|PPI MoM|PPI YoY|PPI m\/m/i.test(t)) {
    const period = /YoY|y\/y/i.test(t) ? '年增率' : '月增率';
    return { category: 'cpi', titleZh: `${region} PPI 生產者物價${period}`, forceHigh: currency === 'USD' };
  }
  if (/GDP Growth Rate|GDP/i.test(t)) {
    const sub = /Annualized/i.test(t) ? '年化季增率' : (/QoQ|q\/q/i.test(t) ? '季增率' : (/MoM|m\/m/i.test(t) ? '月增率' : '成長率'));
    return { category: 'gdp', titleZh: `${region} GDP ${sub}`, forceHigh: true };
  }
  if (/ISM Manufacturing PMI/i.test(t)) {
    return { category: 'pmi', titleZh: `${region} ISM 製造業 PMI`, forceHigh: true };
  }
  if (/ISM Services PMI|ISM Non-Manufacturing/i.test(t)) {
    return { category: 'pmi', titleZh: `${region} ISM 服務業 PMI`, forceHigh: true };
  }
  if (/Manufacturing PMI/i.test(t)) {
    return { category: 'pmi', titleZh: `${region}製造業 PMI 初值`, forceHigh: false };
  }
  if (/Services PMI/i.test(t)) {
    return { category: 'pmi', titleZh: `${region}服務業 PMI 初值`, forceHigh: false };
  }
  if (/Ivey PMI/i.test(t)) {
    return { category: 'pmi', titleZh: `${region} Ivey 採購經理人指數`, forceHigh: false };
  }
  if (/Tankan Large Manufacturers/i.test(t)) {
    return { category: 'pmi', titleZh: `${region}短觀大型製造業景氣指數`, forceHigh: true };
  }
  if (/Core Retail Sales|Retail Sales Ex Autos/i.test(t)) {
    return { category: 'macro', titleZh: `${region}核心零售銷售月增率`, forceHigh: false };
  }
  if (/Retail Sales/i.test(t)) {
    const period = /YoY|y\/y/i.test(t) ? '年增率' : '月增率';
    return { category: 'macro', titleZh: `${region}零售銷售${period}`, forceHigh: currency === 'USD' || currency === 'GBP' };
  }
  if (/Michigan Consumer Sentiment/i.test(t)) {
    return { category: 'macro', titleZh: `${region}密西根消費者信心指數`, forceHigh: false };
  }
  if (/Consumer Confidence/i.test(t)) {
    return { category: 'macro', titleZh: `${region}消費者信心指數`, forceHigh: false };
  }
  if (/NAB Business Confidence/i.test(t)) {
    return { category: 'macro', titleZh: `${region} NAB 商業信心指數`, forceHigh: false };
  }
  if (/Balance of Trade|Trade Balance/i.test(t)) {
    return { category: 'macro', titleZh: `${region}貿易收支帳`, forceHigh: false };
  }
  if (/Durable Goods Orders/i.test(t)) {
    return { category: 'macro', titleZh: `${region}耐久財訂單月增率`, forceHigh: false };
  }
  if (/Personal Spending/i.test(t)) {
    return { category: 'macro', titleZh: `${region}個人支出月增率`, forceHigh: false };
  }
  if (/Personal Income/i.test(t)) {
    return { category: 'macro', titleZh: `${region}個人所得月增率`, forceHigh: false };
  }
  if (/Existing Home Sales/i.test(t)) {
    return { category: 'macro', titleZh: `${region}成屋銷售總數`, forceHigh: false };
  }
  if (/Housing Starts/i.test(t)) {
    return { category: 'macro', titleZh: `${region}新屋開工數`, forceHigh: false };
  }
  if (/Building Permits/i.test(t)) {
    return { category: 'macro', titleZh: `${region}營建許可數`, forceHigh: false };
  }
  return { category: 'macro', titleZh: `${region} ${t}`, forceHigh: false };
}

function formatTvValue(val, unit, scale) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val);
  const s = scale ? String(scale) : '';
  const u = unit ? String(unit) : '';
  if (u === '%') return `${num}%`;
  if (u && u !== '%') return `${u}${num}${s}`;
  return `${num}${s}`;
}

async function fetchTradingViewEvents(fromIso, toIso) {
  const url = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&countries=${COUNTRIES.join(',')}`;
  const res = await fetch(url, {
    headers: {
      Origin: 'https://www.tradingview.com',
      Referer: 'https://www.tradingview.com/',
      'User-Agent': 'Mozilla/5.0 (compatible; FXAnalysisCalendarBot/1.0)',
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`TradingView HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data.result) ? data.result : [];
}

async function fetchForexFactoryFeed(feedUrl) {
  try {
    const res = await fetch(feedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FXAnalysisCalendarBot/1.0)' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const text = await res.text();
    if (!text.trim().startsWith('[')) return [];
    return JSON.parse(text);
  } catch {
    return [];
  }
}

async function main() {
  const now = new Date();
  const from = new Date(now.getTime() - 7 * 86_400_000);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(now.getTime() + 25 * 86_400_000);
  to.setUTCHours(23, 59, 59, 999);

  const tvRaw = await fetchTradingViewEvents(from.toISOString(), to.toISOString());
  const ffThisWeek = await fetchForexFactoryFeed('https://nfs.faireconomy.media/ff_calendar_thisweek.json');

  const events = [];
  const seenKeys = new Set();

  const DOWNGRADE_TO_MEDIUM = /Consumer Confidence|Michigan Consumer Sentiment|NAB Business Confidence|Balance of Trade|Trade Balance|Ivey PMI|Existing Home Sales|Housing Starts|Building Permits|Durable Goods|Personal Income|Personal Spending/i;

  for (const item of tvRaw) {
    const title = String(item.title || '').trim();
    if (!title || SKIP_EXACT_TITLES.has(title)) continue;
    const currency = String(item.currency || '').trim().toUpperCase();
    if (!COUNTRY_FROM_CCY[currency]) continue;

    const keepMedium = item.importance === 0 && (
      /Interest Rate|Non[- ]?Farm|^ADP Employment Change$|Initial Jobless Claims|Core PCE|PCE Price Index|Retail Sales MoM|Retail Sales Ex Autos|Core PPI MoM|^PPI MoM$|FOMC|Press Conference|Powell|Lagarde|Ueda|Bailey|Bullock|Macklem/i.test(title)
    );
    if (item.importance < 1 && !keepMedium) continue;

    const ts = Math.floor(Date.parse(item.date) / 1000);
    if (!Number.isFinite(ts)) continue;

    const info = classifyAndTranslate(title, currency);
    const isDowngraded = DOWNGRADE_TO_MEDIUM.test(title) && !info.forceHigh;
    const impact = (!isDowngraded && (item.importance >= 1 || info.forceHigh)) ? 'high' : 'medium';
    const dedupeKey = `${ts}|${currency}|${info.titleZh}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    events.push({
      id: `tv-${item.id || `${ts}-${currency}`}`,
      timeUtc: new Date(ts * 1000).toISOString(),
      timestamp: ts,
      currency,
      country: item.country || COUNTRY_FROM_CCY[currency],
      impact,
      category: info.category,
      titleEn: title,
      titleZh: info.titleZh,
      previous: formatTvValue(item.previous, item.unit, item.scale),
      forecast: formatTvValue(item.forecast, item.unit, item.scale),
      actual: formatTvValue(item.actual, item.unit, item.scale),
      affectsMetals: currency === 'USD' && impact === 'high' || info.category === 'rate',
    });
  }

  // Enrich with ForexFactory High-Impact speeches / central bank events not in TV
  for (const ff of ffThisWeek) {
    if (ff.impact !== 'High') continue;
    const currency = String(ff.country || '').trim().toUpperCase();
    if (!COUNTRY_FROM_CCY[currency]) continue;
    const ts = Math.floor(Date.parse(ff.date) / 1000);
    if (!Number.isFinite(ts)) continue;
    const title = String(ff.title || '').trim();
    const info = classifyAndTranslate(title, currency);

    // Avoid duplicating an already-present same-timestamp, same-currency, same-category event
    const duplicate = events.some((e) => (
      e.currency === currency &&
      Math.abs(e.timestamp - ts) <= 900 &&
      (e.category === info.category || e.titleZh === info.titleZh)
    ));
    if (duplicate) continue;

    events.push({
      id: `ff-${ts}-${currency}-${title.replace(/\W+/g, '').slice(0, 16)}`,
      timeUtc: new Date(ts * 1000).toISOString(),
      timestamp: ts,
      currency,
      country: COUNTRY_FROM_CCY[currency],
      impact: 'high',
      category: info.category,
      titleEn: title,
      titleZh: info.titleZh,
      previous: ff.previous || null,
      forecast: ff.forecast || null,
      actual: ff.actual || null,
      affectsMetals: currency === 'USD' || info.category === 'rate',
    });
  }

  events.sort((a, b) => a.timestamp - b.timestamp || (a.impact === 'high' ? -1 : 1));

  const payload = {
    updatedAt: new Date().toISOString(),
    rangeFrom: from.toISOString(),
    rangeTo: to.toISOString(),
    count: events.length,
    events,
  };

  await fs.writeFile(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`Wrote ${events.length} macro events to ${OUT_FILE}`);
}

main().catch((err) => {
  console.error('Failed to sync economic calendar:', err);
  process.exit(1);
});
