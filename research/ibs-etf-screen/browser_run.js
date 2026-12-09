// Executed inside the Chrome tab (query1.finance.yahoo.com origin) via javascript_tool.
// Mirrors etf_engine.mjs formulas verbatim (ibsOf/sigma20/trades/nullMeans/portfolio) plus
// sharpe/maxDD/bootCI/rng/holm ported from research/pattern-mtf/runner.mjs & pattern_engine.mjs.
// Computes everything in-page and returns only the compact summary JSON (raw per-symbol
// daily bars are too large to round-trip through the tool result for 113 tickers).
// Logged as a deviation in PREREG.md: computed here rather than in Node, for the same
// practicality reason as research/intraday-momentum (moving ~113 tickers x ~27y of daily
// data out of the browser is unnecessary when the formulas are identical and verifiable).

const UNIVERSE = ["SPY","QQQ","DIA","IWM","MDY","IVV","VTI","VOO",
"XLK","XLF","XLE","XLV","XLY","XLP","XLI","XLB","XLU","XLRE","XLC",
"VGT","VFH","VDE","VHT","VDC","VIS","VAW","VPU","VOX","VNQ",
"SOXX","SMH","XBI","IBB","KRE","XRT","XHB","ITB","JETS","XOP","XME","ITA","IGV","SKYY","HACK","ARKK","ARKG","ARKW","FINX","TAN","ICLN","LIT",
"GLD","SLV","GDX","GDXJ","USO","UNG",
"TLT","IEF","SHY","HYG","LQD","AGG",
"IYR","SCHH",
"EFA","EWJ","EWG","EWU","EWC","EWA",
"EEM","FXI","EWZ","INDA","EWT","EWY",
"KWEB","ASHR","EWH",
"VUG","VTV","IWF","IWD","MTUM","USMV",
"SCHD","VYM","DVY","SDY",
"IJR","IJH","VB",
"COPX","CARZ","MJ","BOTZ","QTUM","PBW","REMX","EPOL","EWS","EWW"];

const BROAD = new Set(["SPY","QQQ","DIA","IWM","MDY","IVV","VTI","VOO"]);

function ibsOf(b){return (b.C-b.L)/(b.H-b.L);}
function sigma20(rets,i){const w=rets.slice(i-20,i);const mu=w.reduce((a,b)=>a+b,0)/20;return Math.sqrt(w.reduce((a,b)=>a+(b-mu)**2,0)/19);}
function daysBetween(a,b){const p=s=>Date.UTC(+s.slice(0,4),+s.slice(4,6)-1,+s.slice(6));return (p(b)-p(a))/864e5;}
function trades(bars,sym,cost_bps,lo=0.2){
  const out=[]; const ret=bars.map((b,i)=>i?b.C/bars[i-1].C-1:NaN);
  for(let i=21;i<bars.length-1;i++){
    const d=bars[i],nx=bars[i+1];
    if(daysBetween(d.day,nx.day)>4) continue;
    const sig=sigma20(ret,i); if(!(sig>0)) continue;
    const ibs=ibsOf(d); const side=ibs<lo?1:0;
    const raw=nx.C/d.C-1; const costU=(cost_bps/10000)/sig;
    out.push({sym,day:d.day,year:+d.day.slice(0,4),ibs,side,sig,raw,costU,u:side===0?0:side*raw/sig-costU,exitDay:nx.day});
  }
  return out;
}
function rng(seed){let s=seed>>>0;return ()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};}
function mean(a){return a.reduce((s,v)=>s+v,0)/(a.length||1);}
function sd(a){const m=mean(a);return Math.sqrt(mean(a.map(v=>(v-m)**2)));}
function sharpe(x){const s=sd(x);return s>0?mean(x)/s*Math.sqrt(252):NaN;}
function maxDD(x){let eq=0,pk=0,dd=0;for(const v of x){eq+=v;pk=Math.max(pk,eq);dd=Math.min(dd,eq-pk);}return dd;}
function bootCI(x,rand,n=4000,block=10){
  const T=x.length,out=new Float64Array(n);
  for(let b=0;b<n;b++){let i=Math.floor(rand()*T),s=0,s2=0;
    for(let t=0;t<T;t++){if(t>0) i=rand()<1/block?Math.floor(rand()*T):(i+1)%T; s+=x[i]; s2+=x[i]*x[i];}
    const m=s/T; out[b]=m/Math.sqrt(Math.max(1e-18,(s2-T*m*m)/(T-1)))*Math.sqrt(252);}
  out.sort(); return [out[Math.floor(0.05*n)], out[Math.floor(0.95*n)]];
}
function holm(pvals){const keys=Object.keys(pvals).sort((a,b)=>pvals[a]-pvals[b]),m=keys.length,out={};let run=0;
  keys.forEach((k,i)=>{run=Math.max(run,Math.min(1,(m-i)*pvals[k]));out[k]=run;}); return out;}
function nullMeans(set,allDays,n,rand){
  const groups=new Map(); for(const t of set){const k=t.sym+'|'+t.year+'|'+t.side; groups.set(k,(groups.get(k)||0)+1);}
  const pools=new Map(); for(const d of allDays){const k=d.sym+'|'+d.year; if(!pools.has(k)) pools.set(k,[]); pools.get(k).push(d);}
  const res=new Float64Array(n);
  for(let r=0;r<n;r++){let s=0,c=0;
    for(const [k,cnt] of groups){const [sym,year,sideStr]=k.split('|'); const side=+sideStr; const p=pools.get(sym+'|'+year); if(!p||!p.length) continue;
      for(let j=0;j<cnt;j++){const pick=p[Math.floor(rand()*p.length)]; s+=side*pick.raw/pick.sig-pick.costU; c++;}}
    res[r]=s/(c||1);}
  return res;
}
function portfolio(set,allDayKeys,cm=1){
  const m=new Map();
  for(const t of set){const w=Math.min(0.01/t.sig,5); const r=w*(t.side*t.raw-cm*t.costU*t.sig); m.set(t.exitDay,(m.get(t.exitDay)||0)+r);}
  return allDayKeys.map(k=>m.get(k)||0);
}

async function fetchBars(sym){
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=915148800&period2=1800000000&interval=1d`;
  const r = await fetch(url);
  if (!r.ok) return {sym, error: `http ${r.status}`};
  const d = await r.json();
  if (d.chart.error) return {sym, error: JSON.stringify(d.chart.error)};
  const res = d.chart.result && d.chart.result[0];
  if (!res) return {sym, error: 'no result'};
  const ts = res.timestamp, q = res.indicators.quote[0];
  if (!ts) return {sym, error: 'no timestamps'};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const H = q.high[i], L = q.low[i], C = q.close[i];
    if (!(Number.isFinite(H) && Number.isFinite(L) && Number.isFinite(C)) || H <= L) continue;
    const day = new Date(ts[i] * 1000).toISOString().slice(0, 10).replace(/-/g, '');
    bars.push({day, H, L, C});
  }
  return {sym, bars};
}

const deviations = [];
const allTrades = [];
const allDaysForNull = [];
let fetched = 0, kept = 0;

for (const sym of UNIVERSE) {
  let res;
  try { res = await fetchBars(sym); } catch (e) { res = {sym, error: String(e)}; }
  fetched++;
  if (res.error || !res.bars || res.bars.length < 252) {
    deviations.push({sym, reason: res.error || `only ${res.bars ? res.bars.length : 0} bars`});
    continue;
  }
  kept++;
  const tr = trades(res.bars, sym, 3);
  allTrades.push(...tr);
  allDaysForNull.push(...tr);
  await new Promise(r => setTimeout(r, 15)); // be polite to the endpoint
}

const C0 = '20160101', C1 = '20261130';
const conf = allTrades.filter(t => t.day >= C0 && t.day <= C1);
const dayKeys = [...new Set(conf.map(t => t.exitDay))].sort();

function runFamily(set, seed) {
  const rand = rng(seed);
  const obs = mean(set.filter(t => t.side !== 0).map(t => t.u)) || 0;
  const tradeSet = set.filter(t => t.side !== 0);
  const nm = nullMeans(tradeSet, conf, 5000, rand);
  const daily = portfolio(tradeSet, dayKeys), daily2 = portfolio(tradeSet, dayKeys, 2);
  const half = (a, b) => mean(set.filter(t => t.side !== 0 && t.day >= a && t.day <= b).map(t => t.u));
  const bySym = {};
  for (const s of [...new Set(tradeSet.map(t => t.sym))]) {
    const ss = tradeSet.filter(t => t.sym === s);
    bySym[s] = {n: ss.length, meanU: +mean(ss.map(t => t.u)).toFixed(4), hit: +(ss.filter(t => t.raw > 0).length / ss.length).toFixed(3)};
  }
  return {
    n: tradeSet.length, hitRate: +(tradeSet.filter(t => t.raw > 0).length / (tradeSet.length || 1)).toFixed(3),
    meanU: +obs.toFixed(4), nullMeanU: +mean(Array.from(nm)).toFixed(4),
    p: (1 + Array.from(nm).filter(v => v >= obs).length) / (1 + nm.length),
    SR: +sharpe(daily).toFixed(3), CI90: bootCI(daily, rand).map(v => +v.toFixed(3)),
    annRetPct: +(mean(daily) * 252 * 100).toFixed(2), maxDDpct: +(maxDD(daily) * 100).toFixed(1),
    SR2xCost: +sharpe(daily2).toFixed(3),
    half1MeanU: +half('20160101', '20201231').toFixed(4), half2MeanU: +half('20210101', C1).toFixed(4),
    bySym
  };
}

const H1_pooled = runFamily(conf, 20261209);
const H2_pooled_excl_broad = runFamily(conf.filter(t => !BROAD.has(t.sym)), 20261210);
const h = holm({H1_pooled: H1_pooled.p, H2_pooled_excl_broad: H2_pooled_excl_broad.p});
H1_pooled.p = +H1_pooled.p.toFixed(4); H1_pooled.holm = +h.H1_pooled.toFixed(4);
H2_pooled_excl_broad.p = +H2_pooled_excl_broad.p.toFixed(4); H2_pooled_excl_broad.holm = +h.H2_pooled_excl_broad.toFixed(4);

({fetched, kept, dropped: deviations, H1_pooled, H2_pooled_excl_broad});
