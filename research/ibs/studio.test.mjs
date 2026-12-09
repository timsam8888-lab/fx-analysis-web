import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sessions, charges, simulate, mergeRows} from '../../ibs-studio-core.mjs';
const specs = JSON.parse(readFileSync(new URL('../../broker-swap-pro.json',import.meta.url)));
for (const start of ['2024-01-05T14:30Z','2024-07-05T13:30Z']) {
  test('NY session ' + start, () => {
    const rows = Array.from({length:78}, (_,i) => [Date.parse(start)/1000+i*300,100,i===77?200:110,90,i===76?91:100]);
    assert.deepEqual(sessions(rows)[0], {day:start.slice(0,10).replaceAll('-',''),H:110,L:90,Csig:91,P:100});
    assert.equal(sessions(rows.slice(0,-1))[0].invalid,true);
    assert.equal(mergeRows(rows,[rows[0]]).length,78);
  });
}
test('Friday financing and doubled spread friction',()=>{
  const trade={sym:'NASUSD',day:'20240105',exitDay:'20240108',sig:0.01,finU:0.1,P:100};
  const normal=charges(trade,1,'pro',specs);
  assert.equal(normal.fees,21);
  assert.equal(normal.finance,48.756*3);
  assert.equal(charges(trade,1,'pro_2x',specs).fees,36);
  assert.equal(charges(trade,1,'research',specs).fees,10);
});
test('daily ledger reconciles net and skips unaffordable lots',()=>{
  const ds=Array.from({length:50},(_,i)=>({day:new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10).replaceAll('-',''),H:110,L:90,Csig:91,P:100+i%3}));
  const args={capital:5000,threshold:.2,riskPct:1,costMode:'pro'};
  const sim=simulate({NASUSD:ds},args,specs);
  assert.equal(sim.fills.length,28);
  assert.ok(Math.abs(sim.curve.at(-1).equity-5000-sim.fills.reduce((s,t)=>s+t.net,0))<1e-8);
  const small=simulate({NASUSD:ds},{...args,capital:0.01},specs);
  assert.equal(small.fills.length,0);
  assert.equal(small.skips.NASUSD,28);
});

test('M1 upload is rejected before off-grid rows can be discarded', async()=>{
  const {parseReplayCsv}=await import('../../replay-csv-history.mjs');
  const lines=Array.from({length:15},(_,i)=>[1704465000+i*60,100,110,90,95].join(','));
  assert.throws(()=>parseReplayCsv(lines.join('\n'),{period:'M5',strictGrid:true}),/M5/);
});

test('cash-flow metrics include initial equity and annual drawdown', async()=>{
  const {metrics}=await import('../../ibs-studio-core.mjs');
  const stats=metrics([{day:'20240102',equity:90},{day:'20240103',equity:108}],100);
  assert.ok(Math.abs(stats.dd-10)<1e-8);
  assert.ok(Math.abs(stats.ret-8)<1e-8);
});
