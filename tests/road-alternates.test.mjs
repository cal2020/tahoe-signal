import test from 'node:test';
import assert from 'node:assert/strict';
import {nvSigns,signEvidence,currentProbes} from '../worker/road-evidence.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T18:20:00Z');
const sign={DT_RowId:'70303',area:'Douglas',status:'Ok',direction:'Unknown',name:'US-50 EB near Stateline',message:'CHAINS OR<br/>4WD WITH<br/>SNOW TIRES',message2:'REQUIRED<br/>ON US-50<br/>AND SR-207',lastUpdated:'12/31/26, 10:17 AM'};
const list=(...data)=>({data,recordsFiltered:data.length});
test('signs preserve both phases and posting location for each named road',async()=>{
 for(const route of ['US-50','SR-207']){
  const r=await signEvidence(route,async url=>{assert.equal(JSON.parse(new URL(url).searchParams.get('query')).search.value,route);return list(sign)},now);
  assert.deepEqual(r.rows[0].phases,['CHAINS OR 4WD WITH SNOW TIRES','REQUIRED ON US-50 AND SR-207']);
  assert.equal(r.rows[0].place,sign.name);
 }
 for(const route of ['I-80','I-580','SR-28','SR-431'])assert.deepEqual(nvSigns(route,list(sign),now),[]);
});
test('stale, future, unrelated, disabled, partial or duplicate signs never establish a restriction',async()=>{
 for(const fields of [{status:'off'},{area:'Clark'},{lastUpdated:'12/31/26, 10:04 AM'},{lastUpdated:'12/31/26, 10:21 AM'},{message:'US-500 CLOSED',message2:'',name:'US-500'}])assert.equal(nvSigns('US-50',list({...sign,...fields}),now).length,0);
 for(const body of [list(sign,sign),{...list(sign),recordsFiltered:2}])assert.equal((await signEvidence('US-50',async()=>body,now)).unavailable,true);
});
const obs={station:'CD043',network:'CA_RWIS',state:'CA',lat:38.7738,lon:-120.471,utc_valid:'2026-12-31T18:15:00Z',tmpf:20,rwis_subf:50,tsf0:35.06,scond0:'Wet'};
const probe=(fields={},points=[])=>currentProbes({data:[{...obs,...fields}]},points,now);
test('IEM station identity, actual surface field, condition, freshness and primary hardware status are required',()=>{
 assert.deepEqual(probe()[0].samples,[{surfaceF:35.1,condition:'Wet'}]);
 for(const f of [{lat:0},{network:'wrong'},{utc_valid:'2026-12-31T18:21:00Z'}])assert.deepEqual(probe(f),[]);
 for(const f of [{tsf0:32},{tsf0:null},{scond0:'unknown'}])assert.deepEqual(probe(f)[0].samples,[]);
 for(const f of [{reason:'sensor error'},{hardwareContinuityUnknown:true},{observedAt:obs.utc_valid}])assert.deepEqual(probe({},[{key:'rwis:CD043',name:'Riverton Barn',...f}])[0].samples,[]);
});
test('alternate evidence ages off screen without promoting a sign or probe to verified coverage',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const render=()=>p.run('signMarkup('+JSON.stringify({signs:{rows:nvSigns('US-50',list(sign),now)}})+',false)+mirrorMarkup('+JSON.stringify({currentMirror:{rows:probe()}})+',false)');
 assert.match(render(),/CHAINS OR.*SR-207/);assert.match(render(),/35.1°F/);
 p.clock.now+=31*60000;assert.doesNotMatch(render(),/CHAINS OR|35.1°F/);
});
