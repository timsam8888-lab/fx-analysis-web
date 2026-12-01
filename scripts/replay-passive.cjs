// node scripts/replay-passive.cjs XAUUSD.csv XAGUSD.csv > passive-results.json
// UTC five-minute BID bars, headerless: unix seconds,open,high,low,close,volume.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname,'..');
const context = vm.createContext({});
for (const file of ['range-scan.js','passive-orb.js']) vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context);
function stats(values) {
  const closed=values.filter(Number.isFinite);
  return {count:closed.length, avgR:closed.length ? closed.reduce((a,b)=>a+b,0)/closed.length : null};
}
const result={};
for(const [idx,pair] of ['XAU/USD','XAG/USD'].entries()){
  const bars=fs.readFileSync(process.argv[idx+2],'utf8').trim().split(/\r?\n/).map(line=>{
    const [time,open,high,low,close,volume]=line.split(',').map(Number);
    return {time,open,high,low,close,volume};
  });
  if(bars.some((b,i)=>!Number.isFinite(b.time+b.open+b.high+b.low+b.close)||b.low>b.high||(i&&b.time<=bars[i-1].time))) throw Error('Invalid candle input');
  const rows=context.passiveReplay(bars,pair).filter(r=>r.time>=Date.UTC(2024,0,1)/1000);
  result[pair]={signals:rows.length,reference:stats(rows.map(r=>r.reference)),next:stats(rows.map(r=>r.next)),
    pairedReference:stats(rows.filter(r=>r.eligible && Number.isFinite(r.next)).map(r=>r.reference)),
    eligible:rows.filter(r=>r.eligible).length, recent:stats(rows.filter(r=>r.time>=Date.UTC(2026,0,1)/1000).map(r=>r.next)),
    through:bars.at(-1).time+300};
}
console.log(JSON.stringify(result,null,2));
