import { CANDIDATES, DAY, parseMt5, cleanRows, replayResearch } from './replay-research-engine.mjs';
import { readRecentReplayIndex, readRecentReplayRange } from './replay-recent.mjs';
const $=id=>document.getElementById(id);
const pct=n=>(n>0?'+':'')+n.toFixed(2)+'%';
const time=t=>Number.isFinite(t)?new Date((t+28800)*1e3).toISOString().slice(0,10):'—';
const display=s=>s==='BRUSD'?'XBR/USD':s.slice(0,-3)+'/USD';
const opts=s=>$(s).valueAsNumber;
for(const [symbol,[name,detail,,,source]] of Object.entries(CANDIDATES)){
  const card=document.createElement('article');
  const toggle=document.createElement('input');
  toggle.type='checkbox';toggle.id=symbol;toggle.checked=symbol==='XAUUSD';
  const label=document.createElement('label');label.htmlFor=symbol;label.textContent=display(symbol)+' · '+name;
  const hint=document.createElement('small');hint.textContent=detail;
  const link=document.createElement('a');link.href=source;link.textContent='GitHub 來源';
  const file=document.createElement('input');file.id=symbol+'-csv';file.type='file';file.accept='.csv,.txt';
  file.setAttribute('aria-label',display(symbol)+' MT5 M5 CSV');
  card.append(toggle,label,hint,link,file);$('candidates').append(card);
}

$('research-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const selected=Object.keys(CANDIDATES).filter(symbol=>$(symbol).checked);
  if(!selected.length){$('status').textContent='請先勾選商品。';return;}
  $('run').disabled=true;$('results').hidden=true;$('rows').replaceChildren();
  try {
    const needsArchive=selected.some(s=>!$(s+'-csv').files[0]);
    let blocks=[];
    if(needsArchive){
      $('status').textContent='讀取歷史庫…';
      const index=await readRecentReplayIndex();
      if(index.latest) blocks=await readRecentReplayRange(index.latest-200*DAY,index.latest+300,{strict:true});
    }
    for(const symbol of selected) {
      $('status').textContent='計算 '+display(symbol)+'…';
      await new Promise(resolve=>setTimeout(resolve,0));
      const file=$(symbol+'-csv').files[0];
      const bars=file?parseMt5(await file.text(),opts('offset')):cleanRows(blocks.flatMap(block=>block[symbol]??[]));
      const tr=$('rows').insertRow();
      if(!bars.length){
        tr.insertCell().textContent=display(symbol); const cell=tr.insertCell();cell.colSpan=9;cell.textContent='無五分 K 資料';continue;
      }
      const start=bars[0][0], end=bars.at(-1)[0]+300;
      const r=replayResearch(symbol,bars,{start,end,capital:opts('capital'),risk:opts('risk')/100,
        fee:opts('fee'),spread:opts('spread'),slippage:opts('slippage'),swap:opts('swap')});
      const detail=r.windows.map(w=>w.total?w.negative+'/'+w.total+' · '+pct(w.worst):'資料不足');
      const verdict=r.windows.some(w=>w.negative)?'有負報酬窗口':r.windows.some(w=>!w.total)?'資料不足':
        !r.trades||r.net<=0?'缺正收益或成交樣本':'窗口皆非負，待樣本外驗證';
      for(const s of [display(symbol),time(r.from)+' ～ '+time(r.through),r.net.toFixed(2)+' u',
        r.trades+'／'+(r.trades?(r.wins/r.trades*100).toFixed(1)+'%':'—'),
        r.blocked,pct(-100*r.maxDrawdown),...detail,verdict])tr.insertCell().textContent=s;
    }
    $('results').hidden=false;$('status').textContent='試算完成。歷史庫缺點差欄位時採估算值。';
  }catch(e){$('status').textContent='試算失敗：'+e.message;}
  finally{$('run').disabled=false;}
});
