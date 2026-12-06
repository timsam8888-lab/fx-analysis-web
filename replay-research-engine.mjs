export const DAY = 86400;
const STEP = 300;
export const CANDIDATES = {
  XAUUSD: ['黃金 POC 收復', 'M5 研究版 · 以前一完成時段的 tick volume 估算成交密集價，固定 2R。', 100, .01, 'https://github.com/sonu71072/XAUUSD-Volume-Profile-Backtest'],
  XAGUSD: ['白銀一目趨勢', 'H1 訊號／D1 濾網 · 用 M5 合成；3 ATR 停損／5 ATR 停利。', 5000, .001, 'https://github.com/behrouzjt/Ichimoku_Silver_EA'],
  BRUSD: ['布蘭特掃箱反轉', 'M5 改版 · 完整 H1 確認掃價，M5 吞噬，目標為兩倍箱寬。', 1000, .001, 'https://github.com/SubashMourougayane/hand-of-midas'],
  XTIUSD: ['WTI VWAP 耗竭', 'M5 簡化版 · VWAP 偏離、量能與反向收盤；量能取自 MT5 tick volume。', 1000, .001, 'https://github.com/squesalman/meanreversion'],
  XNGUSD: ['天然氣高波動突破', 'M5 改版 · 紐約 09–10 時首小時箱，波動須高於過去 60 個有效時段中位數。', 10000, .0001, 'https://github.com/LinusWeigand/ttf-natural-gas-intraday-breakout-strategy'],
  BTCUSD: ['BTC 逆向均線對照', 'M5 SMA7／10 偏離 1% 時反向持有。NostalgiaForInfinity 原版尚待獨立驗證。', 1, .01, 'https://github.com/octopus444/technical-trading-rules-based-strategies-btc'],
};

export function cleanRows(rows) {
  const map = new Map();
  for (const row of rows) {
    const [t,o,h,l,c] = row;
    if (Number.isInteger(t) && t % STEP === 0 && [o,h,l,c].every(x => x > 0 && Number.isFinite(x)) &&
        h >= Math.max(o,c) && l <= Math.min(o,c)) map.set(t,row);
  }
  return [...map.values()].sort((a,b)=>a[0]-b[0]);
}

export function parseMt5(text, offset) {
  const rows = [];
  const lines = text.trim().split(/\r?\n/);
  const separator = lines[0]?.includes('\t') ? '\t' : lines[0]?.includes(';') ? ';' : ',';
  if (!/<DATE>|^date/i.test(lines[0])) throw new Error('需要含 DATE、TIME、OHLC 欄位的 MT5 M5 CSV');
  for (const line of lines.slice(1)) {
    const [date,time,o,h,l,c,tick,vol,spread] = line.split(separator);
    const stamp = Date.parse(date?.replace(/\./g,'-') + 'T' + time + 'Z')/1000 - offset*3600;
    const q = spread?.trim() ? Number(spread) : NaN;
    rows.push([stamp,Number(o),Number(h),Number(l),Number(c),Number(vol)||Number(tick)||0,Number.isFinite(q)&&q>=0?q:null]);
  }
  const clean = cleanRows(rows);
  if (!clean.length) throw new Error('CSV 沒有有效的五分鐘 K 棒');
  return clean;
}

const average = a => a.reduce((s,x)=>s+x,0)/a.length;
const middle = a => ([...a].sort((x,y)=>x-y))[Math.floor(a.length/2)];
const range = rows => [Math.min(...rows.map(b=>b[3])),Math.max(...rows.map(b=>b[2]))];
const sign = (x,y) => x > y ? 1 : x < y ? -1 : 0;
const ny = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hourCycle:'h23', hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit',year:'numeric'});
const hr = t => Math.floor(t/3600)%24;
function nySlot(t) {
  const a = Object.fromEntries(ny.formatToParts(t*1000).map(p=>[p.type,p.value]));
  return [a.year+a.month+a.day,Number(a.hour)*60+Number(a.minute)];
}

function aggregate(rows, seconds, completeCount = 0) {
  const out = [];
  let start, bucket;
  function flush() {
    if (!bucket || completeCount && bucket.length !== completeCount) return;
    const [l,h] = range(bucket);
    out.push([start+seconds,bucket[0][1],h,l,bucket.at(-1)[4]]);
  }
  for (const row of rows) {
    const key = Math.floor(row[0]/seconds)*seconds;
    if (key !== start) { flush(); start=key; bucket=[]; }
    bucket.push(row);
  }
  flush();
  return out;
}

function silver(rows) {
  const signals = new Map();
  const hourly = aggregate(rows,3600,12);
  const daily = aggregate(rows,DAY);
  const lines = [];
  let ema, j=0, atr;
  const mid = (i,n) => {
    const [l,h]=range(hourly.slice(i-n+1,i+1));
    return (l+h)/2;
  };
  for(let i=0;i<hourly.length;i++) {
    const [t,,h,l,c]=hourly[i];
    while(j<daily.length && daily[j][0]<=t) {
      const close=daily[j++][4];
      ema=ema==null?close:ema+(close-ema)*2/21;
    }
    const prev=hourly[i-1]?.[4]??c;
    const tr=Math.max(h-l,Math.abs(h-prev),Math.abs(l-prev));
    atr=atr==null?tr:(13*atr+tr)/14;
    const ten=mid(i,Math.min(9,i+1)), kij=mid(i,Math.min(26,i+1));
    lines.push([ten,kij,(ten+kij)/2,mid(i,Math.min(52,i+1))]);
    if(i<103||j<20)continue;
    const [pt,pk]=lines[i-1];
    const [,,a,b]=lines[i-26];
    const [,,oldA,oldB]=lines[i-52];
    const old=hourly[i-26][4];
    const side = c>Math.max(a,b,ema,oldA,oldB,old)&&a>b&&pt<=pk&&ten>kij&&ten>pt&&kij>pk?1:
      c<Math.min(a,b,ema,oldA,oldB,old)&&a<b&&pt>=pk&&ten<kij&&ten<pt&&kij<pk?-1:0;
    if(side&&atr>0)signals.set(t,{side,distance:3*atr,reward:5*atr,duration:120*3600});
  }
  return signals;
}

export function makeSignals(symbol, rows) {
  if(symbol==='XAGUSD')return silver(rows);
  const signals=new Map();
  const hours=symbol==='BRUSD'?new Map(aggregate(rows,3600,12).map(row=>[row[0],row])):null;
  const profiles=new Map();
  let slot='', active=false, traded=false, previous=null, profile, samples=[];
  let day, dOpen, dClose, priorBias=0, box=[], sweep, dayVol=0, dayValue=0;
  let gasSamples=[], gasResult, gasHistory=[], gasTried=false, gasPrevious=null;
  for(let i=0;i<rows.length;i++) {
    const row=rows[i];
    const [t,o,h,l,c,v]=row;
    const minute=(t%DAY)/60;
    const key=Math.floor(t/DAY);
    if(day!==key) {
      if(day!=null)priorBias=sign(dClose,dOpen);
      day=key; dOpen=o; box=[]; sweep=null; dayVol=dayValue=0;
    }
    dClose=c;
    const prec=rows[i-1];
    const due=t+STEP;
    if(symbol==='XAUUSD') {
      const local=(minute+330)%1440;
      const name=local>=210&&local<360?'morning':local>=1135&&local<1195?'us':'';
      const session=name?Math.floor((t+19800)/DAY)+name:'';
      if(slot!==session) {
        if(active&&samples.length>=6) {
          const byPrice=new Map();
          for (const b of samples) {
            const p=Math.round(((b[2]+b[3]+b[4])/3)/.5)*.5;
            byPrice.set(p,(byPrice.get(p)??0)+Math.max(0,b[5]??0));
          }
          const best=[...byPrice].sort((a,b)=>b[1]-a[1])[0];
          if(best?.[1]>0)profiles.set(previous,best[0]);
        }
        slot=session; active=Boolean(name); previous=name; profile=profiles.get(name); samples=[]; traded=false;
      }
      if(active)samples.push(row);
      if(!active||traded||i<3||profile==null||!(h>l)||Math.abs(c-o)<.7*(h-l))continue;
      const side=prec[4]<=profile&&l<=profile+.5&&c>profile?1:prec[4]>=profile&&h>=profile-.5&&c<profile?-1:0;
      if(side) {
        const [lo,hi]=range(rows.slice(i-3,i+1));
        signals.set(due,{side,stop:side>0?lo:hi,rr:2,duration:300*STEP,reference:profile});
        traded=true;
      }
    } else if(symbol==='BRUSD') {
      if(minute<480)box.push(row);
      if(minute>=480&&minute<1200&&box.length>=36) {
        const [lo,hi]=range(box);
        const hour=hours.get(t);
        if(hour&&hr(t)>=9&&hi-lo>=.5) {
          const side=hour[3]<=lo-.2&&hour[4]>lo?1:hour[2]>=hi+.2&&hour[4]<hi?-1:0;
          if(side&&(!priorBias||priorBias===side))sweep={side,start:t,stop:side>0?hour[3]-.03:hour[2]+.03};
        }
        if(sweep&&prec&&due>sweep.start&&due<=sweep.start+7200&&
          Math.min(o,c)<=Math.min(prec[1],prec[4])&&Math.max(o,c)>=Math.max(prec[1],prec[4])&&sign(c,o)===sweep.side) {
          signals.set(due,{side:sweep.side,stop:sweep.stop,min:.1,max:.8*(hi-lo),reward:2*(hi-lo),duration:14400});
          sweep=null;
        }
      }
    } else if(symbol==='XTIUSD') {
      dayVol+=v||0; dayValue+=((h+l+c)/3)*(v||0);
      if(i<48||!dayVol||!prec)continue;
      const recent=rows.slice(i-48,i);
      const vols=recent.map(b=>b[5]||0);
      const mean=average(vols);
      const dev=Math.sqrt(average(vols.map(x=>(x-mean)**2)));
      const prices=recent.concat([row]);
      const deltas=prices.slice(1).map((b,n)=>b[4]/prices[n][4]-1);
      const deltaMean=average(deltas);
      const vol=Math.sqrt(average(deltas.map(x=>(x-deltaMean)**2)));
      const vw=dayValue/dayVol;
      const side=c<vw*(1-1.5*vol)&&c>o?1:c>vw*(1+1.5*vol)&&c<o?-1:0;
      if(side&&dev>0&&v>mean+1.5*dev)signals.set(due,{side,distance:.12,reward:.4,duration:14400,dayExit:true});
    } else if(symbol==='XNGUSD') {
      const [local,mins]=nySlot(t);
      if(local!==gasPrevious){gasPrevious=local; gasSamples=[]; gasResult=null;gasTried=false;}
      if(mins>=540&&mins<600)gasSamples.push(row);
      if(mins>=600&&!gasResult&&gasSamples.length===12) {
        const sigma=Math.sqrt(gasSamples.reduce((s,b,j)=>s+(b[4]-(gasSamples[j-1]?.[4]??b[1]))**2,0));
        const prior=gasHistory.slice(-60);
        gasResult={sigma,limits:range(gasSamples),eligible:prior.length===60&&sigma>middle(prior)};
        if(sigma>0)gasHistory.push(sigma);
      }
      if(mins>=600&&mins<850&&gasResult?.eligible&&!gasTried&&prec) {
        const [lo,hi]=gasResult.limits;
        const side=prec[4]<=hi&&c>hi?1:prec[4]>=lo&&c<lo?-1:0;
        if(side) {
          signals.set(due,{side,distance:1.25*gasResult.sigma,gas:{day:local,boundary:side>0?hi:lo,sigma:gasResult.sigma}});
          gasTried=true;
        }
      }
    } else if(symbol==='BTCUSD'&&i>=9) {
      const cs=rows.slice(i-9,i+1).map(b=>b[4]);
      const x=average(cs.slice(3))/average(cs)-1;
      const side=x>0.01?-1:x<-.01?1:0;
      if(side)signals.set(due,{side,flip:true});
    }
  }
  return signals;
}

export function rollingWindows(points, days) {
  const byTime=new Map(points);
  let total=0, negative=0, worst=null;
  for(const [time,value] of points) {
    const start=byTime.get(time-days*DAY);
    if(start==null||start<=0)continue;
    let complete=true;
    for(let d=1;d<days;d++)if(!byTime.has(time-d*DAY)){complete=false;break;}
    if(!complete)continue;
    const change=(value/start-1)*100;
    total++;
    if(change < -1e-8)negative++;
    worst=worst==null?change:Math.min(worst,change);
  }
  return {days,total,negative,worst};
}

export function replayResearch(symbol, rows, settings) {
  const signals=makeSignals(symbol,rows);
  const [, , units, point]=CANDIDATES[symbol];
  const { capital, risk, fee, slippage, spread, swap, start, end, accountType='standard' }=settings;
  const minLot = accountType === 'cent' ? 0.0001 : 0.01;
  const lotScale = accountType === 'cent' ? 10000 : 100;
  const costs = bar => (bar[6]==null ? bar[1]*spread/1e4 : bar[6]*point)/2 + bar[1]*slippage/2e4;
  const perSideFee=fee*5;
  const daily=[];
  const tradeLog=[];
  let equity=capital, position=null, previous, seenDay, trades=0, wins=0, blocked=0, peak=capital, maxDrawdown=0;
  let grossWin=0, grossLoss=0;
  let missingSpread=0;
  const dayKey=t=>Math.floor((t+28800)/DAY);
  const close=(bar, price, reason)=>{
    const p=position;
    const exit=price-p.side*costs(bar);
    const profit=(exit-p.entry)*p.side*units*p.lots-2*perSideFee*p.lots-p.swapCost;
    trades++;
    if(profit>0){ wins++; grossWin+=profit; } else { grossLoss+=Math.abs(profit); }
    equity+=profit;
    tradeLog.push({
      id: trades,
      side: p.side,
      lots: p.lots,
      entryTime: p.time,
      exitTime: bar[0]+STEP,
      entry: p.entry,
      exit,
      stop: p.stop,
      target: p.target,
      reason,
      profit,
      balanceAfter: equity,
    });
    position=null;
  };
  const marked=(bar, price)=>position ? equity+(price-position.side*costs(bar)-position.entry)*position.side*units*position.lots-2*perSideFee*position.lots-position.swapCost : equity;
  for(const row of rows) {
    const [t,o,h,l,c]=row;
    if(t<start||t+STEP>end)continue;
    if(row[6]==null)missingSpread++;
    const day=dayKey(t);
    if(seenDay!==day) {
      const current=previous?marked(previous,previous[4]):capital;
      if(seenDay==null) {
        if(t%DAY===DAY-28800) daily.push([day*DAY-28800,current]);
      } else if(t-previous[0]<4*DAY) {
        for(let d=seenDay+1;d<=day;d++) daily.push([d*DAY-28800,current]);
      }
      if(position&&seenDay!=null)position.swapCost+=(day-seenDay)*swap*position.lots;
      seenDay=day;
    }
    const signal=previous&&previous[0]+STEP===t?signals.get(t):null;
    if(position) {
      const p=position;
      if(p.side>0?o<=p.stop:o>=p.stop)close(row,o,'開盤跳空停損');
      else if(p.target!=null&&(p.side>0?o>=p.target:o<=p.target))close(row,p.target,'開盤跳空止盈');
      else if(t>=p.until||p.dayExit&&Math.floor(t/DAY)!==Math.floor(p.time/DAY))close(row,o,'逾時/日結平倉');
      else if(p.gas){
        const [local,minute]=nySlot(t);
        if(local!==p.gas.day||minute>=865||p.gasFailed)close(row,o,p.gasFailed?'假突破退場':'收盤平倉');
      } else if(signal?.flip&&p.side!==signal.side)close(row,o,'反向訊號平倉');
    }
    if(!position&&signal&&equity>0) {
      const {side,reference}=signal;
      const entry=o+side*costs(row);
      const stop=signal.stop??entry-side*(signal.distance??entry*.01);
      const distance=(entry-stop)*side;
      const grossRisk=distance*units;
      if(distance<=0||symbol==='XAUUSD'&&(distance<.30||distance>15||Math.abs(entry-reference)>.20*distance)||
        symbol==='BRUSD'&&(distance<signal.min||distance>signal.max))blocked++;
      else {
        const lotRisk=grossRisk+perSideFee*2+costs(row)*units;
        const lots=Math.min(.10,Math.floor(equity*risk/lotRisk*lotScale+1e-9)/lotScale);
        if(lots<minLot)blocked++;
        else position={side,entry,stop,target:signal.rr||signal.reward?entry+side*(signal.reward??distance*signal.rr):null,
          time:t,lots,until:t+(signal.duration??Infinity),gas:signal.gas,dayExit:signal.dayExit,swapCost:0};
      }
    }
    if(position){
      const p=position;
      if(p.side>0?l<=p.stop:h>=p.stop)close(row,p.stop,'觸發停損 SL');
      else if(p.target!=null&&(p.side>0?h>=p.target:l<=p.target))close(row,p.target,'觸發止盈 TP');
      else if(p.gas&&t+STEP-p.time<=1800&&(c-p.gas.boundary)*p.side<=-.1*p.gas.sigma)p.gasFailed=true;
    }
    const value=marked(row,c);
    peak=Math.max(peak,value);
    maxDrawdown=Math.max(maxDrawdown,peak>0?(peak-value)/peak:0);
    previous=row;
  }
  if(previous&&(previous[0]+STEP+28800)%DAY===0)daily.push([previous[0]+STEP,marked(previous,previous[4])]);
  const endEquity = previous ? marked(previous, previous[4]) : capital;
  const equityPoints = daily.map(([time, value]) => ({ time, value: Number(value.toFixed(2)) }));
  if (previous && (!equityPoints.length || equityPoints.at(-1).time < previous[0])) {
    equityPoints.push({ time: previous[0], value: Number(endEquity.toFixed(2)) });
  }
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
  return {trades,wins,blocked,missingSpread,maxDrawdown,profitFactor,endEquity,equityPoints,tradeLog,open:Boolean(position),
    from:daily[0]?.[0],through:previous?.[0]+STEP,net:previous?endEquity-capital:null,
    windows:[7,30,90].map(n=>rollingWindows(daily,n))};
}
