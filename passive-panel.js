(() => {
  const el = id => document.getElementById(id);
  const pairs = Object.keys(passiveMetals);
  const ledgerKey = 'fx.passive.orb.journal.v1';
  const specKey = 'fx.passive.orb.spec.v1';
  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch { el('passive-status').textContent = '瀏覽器無法保存紀錄，請檢查儲存空間。'; }
  }
  let journal = read(ledgerKey, {});
  const prefs = read(specKey, {});
  let results = {}, active = false, busy = false, timer = null;
  const fmt = t => new Date(t*1000).toLocaleString('zh-TW', {hour12:false});
  const now = () => Math.floor(Date.now()/1000);
  function gate(pair) {
    const r = results[pair];
    return r?.next.avgR > 0 && r?.recent.avgR > 0;
  }
  function writeRecord(id, changes) {
    journal = {...read(ledgerKey, journal)};
    journal[id] = {...journal[id], ...changes};
    save(ledgerKey,journal);
  }
  function tag(name, text) {
    const e=document.createElement(name); e.textContent=text; return e;
  }
  function input(label, value, onInput) {
    const wrapper=tag('label',label), field=document.createElement('input');
    field.type='number'; field.step='any'; field.min='0'; field.value=value;
    if (onInput) field.addEventListener('input',()=>onInput(field.value));
    wrapper.append(field);
    return {wrapper,field};
  }
  function button(text, action) {
    const b=tag('button',text); b.type='button'; b.className='button'; b.onclick=action; return b;
  }
  for (const pair of pairs) {
    const fs=document.createElement('fieldset'); fs.append(tag('legend',pair));
    prefs[pair] ??= {budget:1, units:passiveMetals[pair].units, min:0.01, step:0.01, fee:0};
    for (const [key,label] of Object.entries({budget:'單筆風險（美元）',units:'每手盎司',min:'最低手數',step:'手數步進',fee:'每盎司來回手續費'})) {
      fs.append(input(label,prefs[pair][key],v=>{
        prefs[pair][key]=v; save(specKey,prefs); renderJournal();
      }).wrapper);
    }
    el('passive-specs').append(fs);
  }
  async function loadReport() {
    const host=el('passive-performance');
    try {
      const resp=await fetch('./passive-results.json?v=1');
      if (!resp.ok) throw Error();
      results=await resp.json();
      const table=document.createElement('table'), head=table.createTHead().insertRow();
      for(const title of ['品種','回踩原價 · 筆數／平均淨 R','合格訊號原價 · 筆數／平均淨 R','下一根 · 筆數／平均淨 R','進場提醒']) head.append(tag('th',title));
      const body=table.createTBody();
      for(const pair of pairs){
        const r=results[pair], row=body.insertRow();
        for(const text of [pair,...[r.reference,r.pairedReference,r.next].map(v=>v.count+' 筆／'+(v.avgR?.toFixed(3)??'—')+'R'),gate(pair)?'模擬提醒':'只觀察']) row.insertCell().textContent=text;
      }
      host.replaceChildren(table,tag('p','2024/01/01–2026/05/28 · 同一批回踩訊號。估計點差每盎司金 0.50、銀 0.040 美元。下一根只計入符合門檻且已平倉的交易。'));
    } catch { host.textContent='無法讀取驗證資料，目前只觀察。'; }
  }
  async function snapshot(pair) {
    const symbol=pair.replace('/','');
    const response=await fetch('https://biquote.io/api/'+symbol,{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error('報價載入失敗');
    const q=await response.json(), at=Date.parse(q.lastQuoteAt ?? q.timestamp)/1000;
    if(q.symbol!==symbol || q.stale || !(q.bid>0 && q.ask>=q.bid) ||
      !Number.isFinite(at) || Math.abs(now()-at)>30 || (q.marketState && q.marketState!=='open')) throw Error('報價已過期');
    return {bid:q.bid,ask:q.ask,quotedAt:at};
  }
  function sizing(plan,entry,spec) {
    const fee=Number(spec.fee), terms=passiveTerms(plan,entry,fee);
    const units=Number(spec.units), budget=Number(spec.budget), min=Number(spec.min), step=Number(spec.step);
    if(![units,budget,min,step].every(x=>Number.isFinite(x)&&x>0)||spec.fee===''||!(fee>=0))
      return {reason:'請檢查券商規格'};
    if(!terms.valid)return {reason:'價格超過可接受範圍'};
    const max=budget/(terms.risk*units);
    if(max<min)return {reason:'低於最低手數'};
    const lots=Number((min+Math.floor((max-min)/step)*step).toFixed(10));
    return {lots,terms,reason:''};
  }
  function renderJournal(){
    const host=el('passive-journal'); host.replaceChildren();
    const entries=Object.entries(journal).sort((a,b)=>b[1].confirmation-a[1].confirmation);
    if(!entries.length) host.append(tag('p','尚無觀察紀錄。'));
    for(const [id,r] of entries){
      const fs=document.createElement('fieldset');
      const spec=prefs[r.pair], digits=passiveMetals[r.pair].digits;
      const fee=Number(spec.fee), limit=passiveBounds(r,fee);
      fs.append(tag('legend',r.pair+' · '+(r.dir===1?'多':'空')+' · '+fmt(r.confirmation)));
      fs.append(tag('p','觀察時間 '+fmt(r.observed)+' · '+(r.notified?'已提示 '+fmt(r.notified):'僅記錄')+
        ' · SL '+r.slPrice.toFixed(digits)+' · TP '+r.tpPrice.toFixed(digits)+' · '+(r.dir===1?'最高買價 ':'最低賣價 ')+limit.toFixed(digits+1)));
      host.append(fs);
      if(r.quotedAt) fs.append(tag('p','偵測報價（biquote） Bid '+r.bid+'／Ask '+r.ask+' · '+fmt(r.quotedAt)));
      else fs.append(tag('p','偵測時無新鮮雙邊報價'));
      if(r.quoteAt) fs.append(tag('p','券商報價 '+r.quote+' · '+fmt(r.quoteAt)));
      if(r.fill) fs.append(tag('p','模擬成交 '+r.fill+' · '+r.lots+' 手 · '+fmt(r.fillAt)));
      if(r.exit) { fs.append(tag('p','平倉 '+r.exit+' · '+fmt(r.exitAt)+' · '+r.realized.toFixed(2)+'R')); continue; }
      if(r.skip) {fs.append(tag('p','略過 · '+r.skip)); continue;}
      if(r.fill){
        const exit=input('實際平倉價','');
        fs.append(exit.wrapper,button('記錄平倉',()=>{
          const price=Number(exit.field.value); if(!(price>0))return;
          writeRecord(id,{exit:price,exitAt:now(),realized:((price-r.fill)*r.dir-r.fee)/r.risk});renderJournal();
        }));continue;
      }
      if(now()>=r.confirmation+300){fs.append(tag('p','略過 · 下一根五分 K 已結束'));continue;}
      const quote=input(r.dir===1?'券商賣價 Ask':'券商買價 Bid',r.quote??'');
      const message=tag('p','輸入券商當下可成交價，檢查模擬條件。');
      const decide=()=>{
        const entry=Number(quote.field.value), ts=now(), t=passiveTerms(r,entry,fee);
        const size=sizing(r,entry,spec), lots=size.lots;
        let reason=size.reason;
        if(ts>=r.confirmation+300) reason='訊號已逾期';
        else if(!quote.field.value || !(entry>0)) reason='請輸入有效報價';
        message.textContent=reason||('符合模擬條件 · '+t.rr.toFixed(2)+'R · '+Number(lots.toFixed(8))+' 手');
        return {entry,ts,t,lots,reason};
      };
      quote.field.oninput=decide;
      fs.append(quote.wrapper,button('記錄模擬成交',()=>{
        const v=decide(); if(v.reason)return;
        writeRecord(id,{quote:v.entry,quoteAt:v.ts,fill:v.entry,fillAt:v.ts,lots:v.lots,risk:v.t.risk,fee});renderJournal();
      }),button('記錄略過',()=>{
        const v=decide(); writeRecord(id,{quote:v.entry||null,quoteAt:v.entry?v.ts:null,skip:v.reason||'手動略過'});renderJournal();
      }),message);
    }
  }
  async function scan(){
    if(busy)return;busy=true;clearTimeout(timer);
    el('passive-run').disabled=true;
    const status=[];
    await Promise.all(pairs.map(async pair=>{
      try{
        const {candles}=await fetchBiquote(pair,'5m',AbortSignal.timeout(12000),{limitOverride:'650',closedOnly:true});
        const ts=now(), closed=candles.filter(b=>b.time+300<=ts);
        if(closed.length<220||ts-closed.at(-1).time>=600)throw Error('資料不足或已過期');
        const fresh=passiveSignals(closed,pair).filter(s=>s.confirmation<=ts&&ts<s.confirmation+300);
        for(const s of fresh){
          const id=pair+'|'+s.formedTime+'|'+s.dir;
          if(read(ledgerKey,journal)[id])continue;
          const q=await snapshot(pair).catch(()=>null);
          const record=()=>{
            if(read(ledgerKey,journal)[id])return;
            const detected=now(), executable=s.dir===1?q?.ask:q?.bid;
            const invalid=s.invalid || detected>=s.confirmation+300 ||
              (q && (s.dir===1 ? q.bid<=s.slPrice||q.bid>=s.tpPrice : q.ask>=s.slPrice||q.ask<=s.tpPrice));
            const notify=!invalid && gate(pair) && q && !sizing(s,executable,prefs[pair]).reason;
            writeRecord(id,{pair,dir:s.dir,confirmation:s.confirmation,observed:detected,notified:notify?detected:null,
              ...q,slPrice:s.slPrice,tpPrice:s.tpPrice,skip:invalid?'原計畫已失效或逾期':''});
            if(notify)playScanAlert({checked:true});
          };
          if(navigator.locks)await navigator.locks.request(ledgerKey,record);else record();
        }
        status.push(pair+' 已判讀');
      }catch(e){status.push(pair+' '+(e.message||'行情載入失敗'));}
    }));
    const editing=el('passive-journal').contains(document.activeElement)&&document.activeElement.tagName==='INPUT';
    if(!editing)renderJournal();
    el('passive-status').textContent=fmt(now())+' · '+status.join('／')+(active?' · 30 秒後再掃描':'');
    busy=false;el('passive-run').disabled=false;
    if(active)timer=setTimeout(scan,30000);
  }
  el('passive-run').onclick=scan;
  el('passive-auto').onclick=()=>{
    active=!active;clearTimeout(timer);
    el('passive-auto').textContent=active?'停止持續觀察':'開始持續觀察';
    el('passive-auto').setAttribute('aria-pressed',String(active));
    if(active){unlockScanAudio();void scan();}
  };
  window.addEventListener('storage',e=>{if(e.key===ledgerKey){journal=read(ledgerKey,{});renderJournal();}});
  renderJournal();void loadReport();
})();
