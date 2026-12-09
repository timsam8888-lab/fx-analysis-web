// Exploratory long-run split of the locked IBS H1 rule on HistData M1 (SPXUSD, NSXUSD). Usage: IBS_M1_DIR=<dir with SPXUSD.csv/NSXUSD.csv: minute-since-epoch(EST clock),o,h,l,c> node analyze.mjs
import fs from 'node:fs';
import {dailyBars, trades, nullMeans} from '../ibs/ibs_engine.mjs';
import {rng} from '../pattern-mtf/runner.mjs';
const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
function load(sym){ const L=fs.readFileSync(`${process.env.IBS_M1_DIR||'.'}/${sym}.csv`,'utf8').split('\n'); const n=L.length-1;
  const m={t:new Float64Array(n),o:new Float64Array(n),h:new Float64Array(n),l:new Float64Array(n),c:new Float64Array(n)}; let k=0;
  for(const ln of L){ if(!ln) continue; const p=ln.split(','); m.t[k]=+p[0]; m.o[k]=+p[1]; m.h[k]=+p[2]; m.l[k]=+p[3]; m.c[k]=+p[4]; k++; }
  return m; }
const COSTS={locked:{SPXUSD:0.35,NSXUSD:1.0}, mt5:{SPXUSD:0.5,NSXUSD:1.5}};
const out={};
for(const sym of ['SPXUSD','NSXUSD']){
  const m=load(sym); const days=dailyBars(m,'index'); out[sym]={bars:m.t.length,days:days.length,first:days[0].day,last:days.at(-1).day};
  for(const [cn,cs] of Object.entries(COSTS)){
    out[sym][cn]=trades(days,sym,'index',cs[sym],0.2,0.8);
  }
}
const win=(t,a,b)=>t.day>=a&&t.day<=b;
const PER={'2010-2015':['20100101','20151231'],'2011-2015':['20110101','20151231'],'2016-2025.07.10':['20160101','20250710'],'2025.07.11-2026.11':['20250711','20261130'],'2016-2026.11':['20160101','20261130']};
function stat(all,a,b,rand){ const rows=all.filter(t=>win(t,a,b)); const set=rows.filter(t=>t.side===1); if(!set.length) return null;
  const nm=nullMeans(set,rows,2000,rand); const obs=mean(set.map(t=>t.u));
  return {n:set.length,hit:+(set.filter(t=>t.raw>0).length/set.length).toFixed(3),meanU:+obs.toFixed(4),null:+mean(Array.from(nm)).toFixed(4),p:+((1+Array.from(nm).filter(v=>v>=obs).length)/(1+nm.length)).toFixed(4)}; }
const rand=rng(20261210); const res={};
for(const cn of Object.keys(COSTS)){ res[cn]={};
  for(const [pn,[a,b]] of Object.entries(PER)){ res[cn][pn]={};
    for(const sym of ['SPXUSD','NSXUSD']) res[cn][pn][sym]=stat(out[sym][cn],a,b,rand);
    res[cn][pn].both=stat([...out.SPXUSD[cn],...out.NSXUSD[cn]],a,b,rand); } }
// per-year (locked costs), long only
const yr={}; for(const sym of ['SPXUSD','NSXUSD']){ for(const t of out[sym].locked.filter(t=>t.side===1)){ const k=t.year; yr[k]=yr[k]||{SPXUSD:[],NSXUSD:[]}; yr[k][sym].push(t.u); } }
const years=Object.fromEntries(Object.entries(yr).map(([y,v])=>[y,{SPX:[v.SPXUSD.length,+mean(v.SPXUSD).toFixed(3)],NAS:[v.NSXUSD.length,+mean(v.NSXUSD).toFixed(3)]}]));
// valid-day counts per year (data completeness)
const cnt={}; for(const sym of ['SPXUSD','NSXUSD']) for(const t of out[sym].locked){ const k=sym+t.year; cnt[k]=(cnt[k]||0)+1; }
fs.writeFileSync('analysis.json',JSON.stringify({meta:Object.fromEntries(Object.entries(out).map(([s,v])=>[s,{bars:v.bars,days:v.days,first:v.first,last:v.last}])),res,years,cnt},null,1));
console.log(JSON.stringify({meta:Object.fromEntries(Object.entries(out).map(([s,v])=>[s,{bars:v.bars,days:v.days,first:v.first,last:v.last}])),res:res.locked,years,cnt},null,0));
