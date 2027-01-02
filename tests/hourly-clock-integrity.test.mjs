import test from 'node:test';
import assert from 'node:assert/strict';
import {captureResortHour,compareResortHours,latestResortHour} from '../worker/ski-day.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
const start=Date.parse('2027-01-02T15:08:00Z'),stamp=t=>new Date(t).toISOString(),source='https://example.test/official';
const snow=(id,t,patch={})=>({id,source,issuedAt:stamp(t),observedAt:stamp(t),stations:[{name:'Summit',last24:'4'}],...patch});
const lift=(id,t,patch={})=>({id,source,issuedAt:stamp(t),observedAt:stamp(t),lifts:[{id:'l',name:'Chair',status:'Open'}],terrain:{open:1,total:1,unknown:0,trails:[{id:'t',name:'Run',status:'Open'}]},...patch});
test('hourly source read never substitutes a batch clock or accepts a slightly future publication/read',async()=>{
 const db=database(),bad=[{observedAt:null},{observedAt:undefined},{issuedAt:stamp(start+1)},{observedAt:stamp(start+1)},{}];
 const rows=f=>ids.map((id,i)=>f(id,start,bad[i]||{}));
 const result=await captureResortHour(db,()=>({retrievedAt:stamp(start),reports:rows(snow)}),()=>({retrievedAt:stamp(start),reports:rows(lift)}),start,()=>start);
 assert.deepEqual(result.snow.map(r=>r.state),['time-unverified','time-unverified','time-unverified','time-unverified','reported','reported']);
 assert.deepEqual(result.lifts.map(r=>r.state),['time-unverified','time-unverified','time-unverified','time-unverified','reported','reported']);
 assert.equal(result.snow[0].observedAt,null);assert.equal(result.lifts[1].observedAt,null);
 const h=await latestResortHour(db,true),ui=page({now:h.checkedAt});await ui.settle();
 ui.run('state.latestError=false;state.latestHourly='+JSON.stringify(h));
 const html=ui.run('wxHourlyReceipt()');assert.match(html,/snow 2\/6 · lifts 2\/6 · terrain 2\/6/);assert.match(html,/Kirkwood · snow time unverified/);assert.match(html,/Lifts · time unverified/);
});
test('duplicate or impossible prior-hour source clocks cannot produce a material transition or certify unchanged coverage',()=>{
 const now=start+3600000,receipt=(t,rows)=>({slot:stamp(t),checkedAt:stamp(t),lifts:rows});
 const old=lift('heavenly',start),current=lift('heavenly',now);
 const prior={...old,state:'reported',inventory:old.lifts,trails:{open:1,total:1},trailInventory:[['t','Open','Run']]};
 const next={...current,state:'reported',inventory:[{...current.lifts[0],status:'Hold'}],trails:{open:0,total:1},trailInventory:[['t','Closed','Run']]};
 const before={...snow('heavenly',start),state:'reported'},after={...snow('heavenly',now,{stations:[{name:'Summit',last24:'5'}]}),state:'reported'};
 const compare=(p,b)=>compareResortHours(receipt(now,[next]),[after],receipt(start,p),b).rows.find(r=>r.id==='heavenly');
 let valid=compare([prior],[before]);assert.equal(valid.liftChanges.length,1);assert.equal(valid.snowChanges.length,1);
 for(const invalid of [[prior,prior],[{...prior,issuedAt:stamp(start+1)}],[{...prior,observedAt:stamp(start+1)}],[{...prior,observedAt:null}]]){
  const r=compare(invalid,[before,before]);assert.equal(r.liftComplete,false);assert.equal(r.terrainComplete,false);assert.equal(r.snowComplete,false);assert.equal(r.liftChanges.length,0);assert.equal(r.snowChanges.length,0);
 }
});
test('older stored hourly receipts cannot certify no change with invalid source clocks or a future capture',async()=>{
 const rows=ids.map(id=>({id,state:'reported',issuedAt:stamp(start),observedAt:stamp(start),trails:{open:1,total:1}}));
 const cmp={state:'compared',previousSlot:stamp(start-3600000),changes:0,rows:ids.map(id=>({id,snowComplete:true,liftComplete:true,terrainComplete:true}))};
 const ui=page({now:stamp(start)});await ui.settle();
 const data={checkedAt:stamp(start),slot:stamp(start),snow:rows,lifts:rows,comparison:cmp};
 const render=h=>ui.run('state.latestError=false;state.latestHourly='+JSON.stringify(h)+';wxHourlyReceipt()');
 assert.match(render(data),/No changes in compared snow, lift and terrain fields/);
 const bad={...data,snow:rows.map((r,i)=>i===0?{...r,issuedAt:stamp(start+1)}:r)};
 const html=render(bad);assert.match(html,/snow 5\/6/);assert.match(html,/comparison incomplete/);assert.doesNotMatch(html,/No changes in compared/);
 assert.match(render({...data,checkedAt:stamp(start+1)}),/Previous hourly source check/);
});
