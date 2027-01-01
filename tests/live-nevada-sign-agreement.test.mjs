import test from 'node:test';
import assert from 'node:assert/strict';
import {compareNevadaSigns} from '../scripts/live-nevada-sign-agreement.mjs';
const now=Date.parse('2026-12-31T22:40:00Z'),at='2026-12-31T22:38:00.000Z';
const routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580'];
const fernley={DT_RowId:70560,area:'Lyon',status:'Ok',name:'I-80 WB MM0.7 (near Fernley)',direction:'Westbound',lastUpdated:'12/31/26, 2:38 PM',message:'I-80 CLOSED TO ALL TRAFFIC AT STATE LINE EXIT 1'};
const kingsbury={DT_RowId:70567,area:'Douglas',status:'Ok',name:'SR-207 (Kingsbury Grade) WB DO11.0 (near Mottsville)',direction:'Northbound',lastUpdated:fernley.lastUpdated,message:'CHAINS OR 4WD W/ SNOW TIRES REQ',message2:'LARGE TRUCKS NOT ADVISED'};
const source=()=>Object.assign(Object.fromEntries(routes.map(r=>[r,{rows:r==='I-80'?[fernley,{...fernley,DT_RowId:70557,name:'I-80 EB MM21.0 (near Lockwood)',direction:'Eastbound',message:'WINTER DRIVING CONDITIONS REDUCE SPEED'}]:r==='SR-207'?[kingsbury]:[]}])) ,{'SR-88':{rows:[],queries:['SR-88','NV-88','88'].map(query=>({query,listed:0}))}});
const app=()=>({retrievedAt:new Date(now).toISOString(),approach88:{route:'SR-88',signs:{unavailable:false,sourceHost:'www.nvroads.com',attempts:1,recovered:false,rows:[],queries:['SR-88','NV-88','88'].map(query=>({query,listed:0}))}},groups:routes.map(route=>({route,signs:{unavailable:false,sourceHost:'www.nvroads.com',attempts:1,recovered:false,rows:route==='I-80'?[{id:'70560',place:fernley.name,direction:fernley.direction,observedAt:at,phases:[fernley.message]}]:route==='SR-207'?[{id:'70567',place:kingsbury.name,direction:kingsbury.direction,observedAt:at,phases:[kingsbury.message,kingsbury.message2],directionConflict:true,postedDirection:'Westbound'}]:[]}}))});
test('independent sign inventory detects precise westward warning, scope, conflict and verified empty list',()=>{
 const result=compareNevadaSigns(source(),app(),now);assert.equal(result.status,'nevada-sign-listing-agreement-verified');assert.equal(result.matched,2);assert.equal(result.groups['SR-28'].listed,0);assert.equal(result.groups['SR-207'].directionConflicts,1);
});
test('independent source fails omitted signs, inaccurate directions, phases or clocks independently',()=>{
 for(const mutation of [a=>a.groups[0].signs.rows=[],a=>delete a.groups[3].signs.rows[0].directionConflict,a=>a.groups[3].signs.rows[0].phases.reverse(),a=>a.groups[0].signs.rows[0].observedAt='2026-12-31T22:37:00.000Z',a=>a.groups[4].signs.unavailable=true]){
  const a=app();mutation(a);assert.equal(compareNevadaSigns(source(),a,now).status,'nevada-sign-listing-incomplete');
 }
});

test('independent comparison catches the omitted Clearview cross-posted westbound closure message',()=>{
 const r={DT_RowId:70544,area:'Carson City',status:'Ok',name:'I-580 SB MM1.7 (N of Clearview)',direction:'Southbound',lastUpdated:fernley.lastUpdated,message:'US-50 WB CLOSED USE ALT ROUTE'};
 const s=source(),a=app();s['US-50'].rows.push(r);
 assert.equal(compareNevadaSigns(s,a,now).status,'nevada-sign-listing-incomplete');
 a.groups[1].signs.rows.push({id:'70544',place:r.name,direction:r.direction,observedAt:at,phases:[r.message]});
 assert.equal(compareNevadaSigns(s,a,now).status,'nevada-sign-listing-agreement-verified');
});

test('the independent statewide directory catches NV-88 messages absent from alias query results and never certifies an omitted list',()=>{
 const s=source(),a=app();
 assert.equal(compareNevadaSigns(s,a,now).groups['SR-88'].qualifying,0);
 const road88={...fernley,DT_RowId:8801,area:'Douglas',name:'US-395 NB near Minden',direction:'Northbound',message:'NV-88 CLOSED AT STATE LINE'};
 s['SR-88'].rows.push(road88,{...road88,DT_RowId:8802,name:'I-80 EB MM88',message:'WINTER DRIVING CONDITIONS'});
 const first=compareNevadaSigns(s,a,now);assert.equal(first.status,'nevada-sign-listing-incomplete');assert.equal(first.groups['SR-88'].qualifying,1);
 s['SR-88'].queries[1].listed=1;a.approach88.signs.queries[1].listed=1;
 a.approach88.signs.rows.push({id:'8801',place:road88.name,direction:road88.direction,observedAt:at,phases:[road88.message]});
 assert.equal(compareNevadaSigns(s,a,now).status,'nevada-sign-listing-agreement-verified');
 a.approach88.signs.queries[1].listed=null;
 assert.equal(compareNevadaSigns(s,a,now).status,'nevada-sign-listing-incomplete');
 delete a.approach88;
 assert.equal(compareNevadaSigns(s,a,now).status,'nevada-sign-listing-incomplete');
});

test('a denied sign directory does not trigger another full audit or a same-provider mirror, and counts remain unknown',async()=>{
 const {checkLiveNevadaSignAgreement}=await import('../scripts/live-nevada-sign-agreement.mjs');
 for(const status of [403,429]){
  const calls=[];
  const r=await checkLiveNevadaSignAgreement({clock:()=>now,fetcher:async url=>{const u=new URL(url);calls.push(u);return u.hostname==='ridgepop.com'?{ok:true,json:async()=>app()}:{ok:false,status}}});
  assert.equal(r.status,'nevada-sign-listing-incomplete');assert.equal(r.accessBlocked.httpStatus,status);
  assert.equal(r.total,null);assert.equal(r.groups['SR-88'].qualifying,null);
  assert.equal(r.firstAttempt,undefined);
  assert.equal(calls.filter(u=>u.hostname==='ridgepop.com').length,1);
  assert.equal(calls.filter(u=>u.hostname==='www.nvroads.com').length,3);assert.equal(r.publicListRequests,3);assert.equal(r.matched,null);
  assert.ok(calls.every(u=>u.hostname!=='prod-nv.ibi511.com'));
 }
});

test('independent audit retains exact cross-posted message evidence without certifying unresolved geography',()=>{
 const r={...fernley,DT_RowId:99001,area:'Washoe',name:'I-580 NB MM20.3 (S of Neil)',direction:'Northbound',message:'I-80 CLOSED'};
 const s=source(),a=app();s['I-80'].rows.push(r);a.groups[0].signs.rows.push({id:'99001',place:r.name,direction:r.direction,observedAt:at,phases:[r.message]});
 const old=compareNevadaSigns(s,a,now);assert.equal(old.status,'nevada-sign-listing-incomplete');assert.ok(old.results.find(v=>v.id==='99001').mismatch.includes('geographic scope disposition'));
 a.groups[0].signs.rows.at(-1).scopeUnverified=true;
 const next=compareNevadaSigns(s,a,now);assert.equal(next.status,'nevada-sign-listing-incomplete');assert.equal(next.groups['I-80'].scopeUnverified,1);assert.equal(next.matched,3);
 const evidence=next.results.find(v=>v.id==='99001');assert.equal(evidence.state,'matched-message-scope-unverified');assert.deepEqual(evidence.sourcePhases,[r.message]);assert.deepEqual(evidence.appPhases,[r.message]);
});

test('separate generic warning and travel-time phases do not leak the warning to the other highway; real cross-posted warnings still require evidence',async()=>{
 const {nvSigns}=await import('../worker/road-evidence.js');
 const r={...fernley,DT_RowId:70541,area:'Washoe',name:'I-580 NB MM20.3 (S of Neil)',direction:'Northbound',message:'WINTER DRIVING CONDITIONS REDUCE SPEED',message2:'TRAVEL TIME I-80 7 N MCCARRAN 9'};
 const body={data:[r],recordsFiltered:1};
 assert.deepEqual(nvSigns('I-80',body,now),[]);
 const parsed=nvSigns('I-580',body,now);
 assert.equal(parsed.length,1);assert.equal(parsed[0].scopeUnverified,undefined);
 assert.deepEqual(parsed[0].phases,[r.message,r.message2]);assert.equal(parsed[0].place,r.name);
 const s=source(),a=app();s['I-80'].rows.push(r);s['I-580'].rows.push(r);
 a.groups.find(g=>g.route==='I-580').signs.rows.push({id:'70541',place:r.name,direction:r.direction,observedAt:at,phases:[r.message,r.message2]});
 const result=compareNevadaSigns(s,a,now);
 assert.equal(result.status,'nevada-sign-listing-agreement-verified');assert.equal(result.matched,3);assert.equal(result.groups['I-80'].qualifying,1);assert.equal(result.groups['I-580'].qualifying,1);
 // The independent checker detects the pre-patch misclassification.
 const old=app();old.groups[0].signs.rows.push({...parsed[0],scopeUnverified:true});assert.equal(compareNevadaSigns(s,old,now).status,'nevada-sign-listing-incomplete');
 for(const phases of [['I-80 CLOSED','TRAVEL TIME I-80 7 N MCCARRAN 9'],['CHAINS REQUIRED','I-80 WEST OF RENO'],['WINTER DRIVING CONDITIONS','TRAVEL TIME I-80 DELAY DUE TO CRASH']]){
  const v={...r,message:phases[0],message2:phases[1]},got=nvSigns('I-80',{data:[v],recordsFiltered:1},now);
  assert.equal(got.length,1);assert.deepEqual(got[0].phases,phases);
  if(phases[0]==='I-80 CLOSED')assert.equal(got[0].scopeUnverified,true);
  if(phases[1]==='I-80 WEST OF RENO')assert.equal(got[0].scopeUnverified,undefined);
 }
});
