import {parseReplayCsv} from './replay-csv-history.mjs';
import {mergeRows, sessions, simulate, metrics} from './ibs-studio-core-prev.mjs';

const $ = id => document.getElementById('ibs-'+id);
const symbols=['NASUSD','SPXUSD'];
const history=new Map();
let db, specs;
const fmt=(v,n=2)=>Number.isFinite(v)?v.toFixed(n):'—';
const sum=(rows,key)=>rows.reduce((a,r)=>a+r[key],0);
const win=rows=>fmt(100*rows.filter(t=>t.net>0).length/rows.length,1);
const avg=rows=>fmt(sum(rows,'r')/rows.length,3);
const date=d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);
const row=cells=>'<tr>'+cells.map(x=>'<td>'+x+'</td>').join('')+'</tr>';
const empty=(n,msg)=>'<tr><td colspan="'+n+'">'+msg+'</td></tr>';
const card=(name,value)=>'<div class="kpi-card"><div class="kpi-label">'+name+'</div><strong>'+value+'</strong></div>';

function draw(curve) {
  const canvas=$('eq-canvas'), ctx=canvas.getContext('2d');
  const w=canvas.clientWidth||720,h=220,r=window.devicePixelRatio||1;
  canvas.width=w*r; canvas.height=h*r; ctx.scale(r,r);
  ctx.fillStyle='#94a3b8'; ctx.font='12px sans-serif';
  if (!curve.length) {ctx.fillText('等待完整的紐約交易日資料',10,28); return;}
  const min=curve.reduce((v,p)=>Math.min(v,p.equity),Infinity);
  const max=curve.reduce((v,p)=>Math.max(v,p.equity),-Infinity);
  ctx.fillText('$'+fmt(max),4,16);
  ctx.fillText('$'+fmt(min),4,h-26);
  ctx.strokeStyle='#10b981'; ctx.beginPath();
  curve.forEach((p,i)=>{
    const x=75+i*(w-85)/Math.max(1,curve.length-1);
    const y=h-32-(p.equity-min)*(h-54)/(max-min||1);
    if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
  });
  ctx.stroke();
  ctx.fillText(date(curve[0].day),10,h-5);
  ctx.fillText(date(curve.at(-1).day),w-82,h-5);
}

function runIbsBacktest() {
  const capital=Number($('capital').value),riskPct=Number($('risk-pct').value);
  const threshold=Number($('threshold').value),costMode=$('cost-mode').value;
  const selected=symbols.filter(s=>$(s==='NASUSD'?'sym-nas':'sym-spx').checked && history.has(s));
  $('capital-note').textContent='0.01 手按進場價、合約大小、前 20 日日波動及當時權益向下取整。每筆名目曝險上限 5 倍。Pro 點差快照 NAS 1.5／SPX 0.5 指數點，佣金暫按來回 $6／手，週五融資 3 倍。壓測加倍點差摩擦，其他費率相同。';
  const hints=symbols.map((s,i)=>s+' 約 $'+Math.round([2800,7300][i]/(riskPct||1)).toLocaleString());
  $('capital-note').textContent+=' 依 1% 研究估值換算的本金粗估（受 5 倍上限影響）：'+hints.join('／')+'。缺棒或提早收盤日排除，之後重新累積波動樣本。';
  const valid=capital>=500 && Number.isFinite(capital) && threshold>=0.05 && threshold<=0.5;
  const series=Object.fromEntries(selected.map(s=>[s,history.get(s)]));
  const result=valid && specs ? simulate(series,{capital,riskPct,threshold,costMode},specs) : {fills:[],curve:[],skips:{}};
  const {fills,curve,skips}=result;
  const overall=metrics(curve,capital);
  const incomplete=Object.values(series).flat().filter(d=>d.invalid).length;
  $('run-badge').textContent=!valid?'檢查本金與 IBS 門檻':!specs?'等待券商規格':!selected.length?'請匯入並勾選商品':'本機 CSV · '+selected.join('、')+' · 完整交易日 '+curve.length+' · 不完整商品日 '+incomplete;
  $('kpi-grid').innerHTML=curve.length ? [
    card('年化報酬',fmt(overall.ann)+'%'),card('收盤權益最大回撤',fmt(overall.dd)+'%'),
    card('日報酬夏普',fmt(overall.sharpe)),card('成交／勝率',fills.length+' 筆／'+win(fills)+'%'),
    card('平均日波動 R',avg(fills)),card('期末權益','$'+fmt(curve.at(-1).equity))
  ].join('') : '';
  draw(curve);
  $('sym-tbody').innerHTML=selected.map(s=>{
    const ts=fills.filter(t=>t.sym===s);
    return row([s,ts.length+'（跳過 '+(skips[s]??0)+'）',win(ts)+'%',avg(ts),fmt(sum(ts,'fees'))+' / '+fmt(sum(ts,'finance')),fmt(sum(ts,'net'))]);
  }).join('') || empty(6,'等待選取商品及資料');
  let start=capital;
  const years=new Set(Array.from({length:17},(_,i)=>2010+i));
  for(const p of curve) years.add(+p.day.slice(0,4));
  $('year-tbody').innerHTML=[...years].sort((a,b)=>a-b).map(y=>{
    const label=y+(y<=2015 && y>=2010?'（早期）':y>=2016 && y<=2026?'（研究期間）':'');
    const points=curve.filter(p=>+p.day.slice(0,4)===y);
    if(!points.length) return row([label,'無資料','—','—','—','—']);
    const ts=fills.filter(t=>+t.exitDay.slice(0,4)===y), m=metrics(points,start);
    start=points.at(-1).equity;
    return row([label,ts.length,win(ts)+'%',avg(ts),fmt(m.ret)+'%',fmt(m.dd)+'%']);
  }).join('');
  $('trade-tbody').innerHTML=fills.slice().reverse().map((t,i)=>row([fills.length-i,t.sym,date(t.day),date(t.exitDay),fmt(t.ibs,3),fmt(t.lots),fmt(t.fees+t.finance),fmt(t.net)+' USD ('+fmt(t.r,3)+' R)'])).join('')||empty(8,'無已平倉交易');
}

function openDb() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('ibs-studio-m5',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('bars');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
// Read, merge and write in one transaction so overlapping uploads from two tabs cannot lose bars.
function storedRows(sym,incoming) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('bars',incoming?'readwrite':'readonly');
    const store=tx.objectStore('bars'), req=store.get(sym);
    let rows;
    req.onsuccess=()=>{
      rows=req.result||[];
      if(incoming) {rows=mergeRows(rows,incoming); store.put(rows,sym);}
    };
    tx.oncomplete=()=>resolve(rows);
    tx.onabort=()=>reject(tx.error||new Error('本機資料庫寫入失敗'));
  });
}
function theme() {
  const btn=document.getElementById('theme-btn');
  function apply(value) {
    document.documentElement.dataset.theme=value;
    btn.textContent=value==='dark'?'☀️ 淺色':'🌙 深色';
  }
  apply(localStorage.getItem('fx_audit_theme')||'dark');
  btn.onclick=()=>{
    const value=document.documentElement.dataset.theme==='dark'?'light':'dark';
    apply(value); localStorage.setItem('fx_audit_theme',value);
  };
}
async function init() {
  theme();
  const input=$('file-input');
  input.disabled=true;
  const response=await fetch('./broker-swap-pro.json');
  if (!response.ok) throw new Error('無法讀取 Pro 商品規格');
  specs=await response.json();
  db=await openDb();
  for(const sym of symbols) {
    const rows=await storedRows(sym);
    if(rows.length) history.set(sym,sessions(rows));
  }
  $('status-text').textContent=history.size?'已還原本機 M5：'+[...history.keys()].join('、'):'等待匯入含商品代碼的 M5 CSV';
  input.disabled=false;
  input.onchange=async()=>{
    input.disabled=true;
    const messages=[];
    const offset=$('offset').value;
    for(const file of input.files) {
      try {
        const matches=[/NASUSD|NSXUSD|US100|NAS100/i,/SPXUSD|US500|SPX500/i].map(re=>re.test(file.name));
        if(matches.filter(Boolean).length!==1) throw new Error('無法辨識單一指數代碼');
        const sym=symbols[matches.indexOf(true)];
        const bytes=new Uint8Array(await file.arrayBuffer());
        const encoding=bytes[0]===255 && bytes[1]===254?'utf-16le':
          bytes[0]===254 && bytes[1]===255?'utf-16be':'utf-8';
        const {rows}=parseReplayCsv(new TextDecoder(encoding).decode(bytes),{period:'M5',strictGrid:true,offset:offset==='us_dst'?offset:Number(offset)});
        const merged=await storedRows(sym,rows);
        history.set(sym,sessions(merged)); messages.push(sym+' '+merged.length+' 根');
      } catch(err) { messages.push(file.name+'：'+err.message); }
    }
    $('status-text').textContent=messages.join(' ｜ ');
    input.value=''; input.disabled=false; runIbsBacktest();
  };
  for(const id of ['capital','threshold','risk-pct','cost-mode','sym-nas','sym-spx']) $(id).onchange=runIbsBacktest;
  for(const btn of document.querySelectorAll('[data-ibs-capital]')) btn.onclick=()=>{
    $('capital').value=btn.dataset.ibsCapital; runIbsBacktest();
  };
  $('run-btn').onclick=runIbsBacktest;
  runIbsBacktest();
}
init().catch(err=>{$('status-text').textContent='初始化失敗：'+err.message;});
