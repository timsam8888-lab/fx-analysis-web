import {dailyBars, toET, trades} from './research/ibs/ibs_engine.mjs';
import {sharpe} from './research/pattern-mtf/runner.mjs';

export function mergeRows(previous, incoming) {
  const bars = new Map(previous.map(row => [row[0], row]));
  for (const row of incoming) bars.set(row[0], row);
  return [...bars.values()].sort((a,b) => a[0]-b[0]);
}

// The M5 bar labelled 15:50 closes at 15:55. The 15:55 bar supplies only the trade price.
export function sessions(rows) {
  const result = [];
  let key, bars;
  function finish() {
    if (!bars) return;
    const day = new Date(key*86400000).toISOString().slice(0,10).replaceAll('-','');
    const daily = bars.t.length === 78 && dailyBars(bars,'index')[0];
    result.push(daily || {day, invalid:true});
  }
  for (const [seconds,,high,low,close] of rows) {
    const minute = seconds/60-300;
    const et = toET(minute), local = et%1440;
    if (local<570 || local>=960) continue;
    const next = Math.floor(et/1440);
    if (key !== next) {
      finish();
      key = next;
      bars = {t:[], h:[], l:[], c:[]};
    }
    bars.t.push(minute); bars.h.push(high); bars.l.push(low); bars.c.push(close);
  }
  finish();
  return result;
}

const spreads = {NASUSD:1.5, SPXUSD:0.5}; // Pro audit spread snapshot, index points
const researchSpread = {NASUSD:1, SPXUSD:0.35};
function dateOf(day) {
  return Date.UTC(+day.slice(0,4), +day.slice(4,6)-1, +day.slice(6));
}
export function charges(t, lots, mode, specs) {
  const spec = specs[t.sym], units = lots*spec.contractSize;
  if (mode === 'research') return {fees:units*researchSpread[t.sym], finance:units*t.P*t.finU*t.sig};
  let nights = 0;
  for (let d=dateOf(t.day); d<dateOf(t.exitDay); d+=86400000) {
    const weekday = new Date(d).getUTCDay();
    if (weekday>0 && weekday<6) nights += weekday===spec.tripleSwapUtcDay ? 3 : 1;
  }
  const friction = spreads[t.sym]*(mode==='pro_2x' ? 2 : 1);
  return {fees:units*friction+lots*spec.commissionUsdPerLot, finance:-lots*spec.longUsdPerLotDay*nights};
}

export function simulate(series, params, specs) {
  const entries = new Map(), exits = new Map(), dates = new Set();
  const fills = [], curve = [], skips = {};
  for (const [sym, days] of Object.entries(series)) {
    skips[sym]=0;
    let block=[];
    function register() {
      const prices=new Map(block.map(d=>[d.day,d.P]));
      for (const t of trades(block,sym,'index',0,params.threshold,Infinity)) {
        if (t.side!==1) continue;
        if (!entries.has(t.day)) entries.set(t.day,[]);
        entries.get(t.day).push({...t,P:prices.get(t.day)});
      }
      block=[];
    }
    for (const d of days) {
      if (d.invalid) { register(); continue; }
      block.push(d);
      dates.add(d.day);
    }
    register();
  }
  let equity=params.capital;
  for (const day of [...dates].sort()) {
    for (const t of exits.get(day) || []) { equity+=t.net; fills.push(t); }
    curve.push({day,equity});
    for (const t of entries.get(day) || []) {
      const contract=specs[t.sym].contractSize;
      const weight=Math.min(5,params.riskPct/100/t.sig);
      const lots=Math.floor(equity*weight/(t.P*contract)*100)/100;
      if (lots<0.01) { skips[t.sym]++; continue; }
      const {fees,finance}=charges(t,lots,params.costMode,specs);
      const notional=lots*contract*t.P;
      const net=notional*t.raw-fees-finance;
      if (!exits.has(t.exitDay)) exits.set(t.exitDay,[]);
      exits.get(t.exitDay).push({...t,lots,fees,finance,net,r:net/(notional*t.sig)});
    }
  }
  return {fills,curve,skips};
}

export function metrics(curve, starting) {
  let peak=starting, dd=0, prev=starting;
  const returns=[];
  for (const {equity} of curve) {
    if (prev>0) returns.push(equity/prev-1);
    peak=Math.max(peak,equity);
    dd=Math.max(dd,1-equity/peak);
    prev=equity;
  }
  const years=curve.length>1 ? (dateOf(curve.at(-1).day)-dateOf(curve[0].day))/86400000/365.25 : 0;
  return {dd:100*dd,ret:100*(prev/starting-1),ann:years>0 && prev>0 ? 100*((prev/starting)**(1/years)-1) : NaN,sharpe:returns.length>1 ? sharpe(returns) : NaN};
}
