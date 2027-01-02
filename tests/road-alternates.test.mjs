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
 const render=()=>p.run('signMarkup('+JSON.stringify({signs:{rows:nvSigns('US-50',list(sign),now)}})+',false)+mirrorMarkup('+JSON.stringify({retrievedAt:new Date(now).toISOString(),currentMirror:{unavailable:false,checks:[{state:'report-read',checkedAt:new Date(now).toISOString()}],rows:probe()}})+',false)');
 assert.match(render(),/CHAINS OR.*SR-207/);assert.match(render(),/35.1°F/);
 p.clock.now+=31*60000;assert.doesNotMatch(render(),/CHAINS OR|35.1°F/);
});
test('crossroad mentions in the posting location do not assign a sign to the wrong road',()=>{
 const crossed={...sign,name:'SR-431 (Mt. Rose) SB WA24.0 (E of I-580)',message:'TRUCKS PROHIBITED OVER SUMMIT',message2:''};
 assert.equal(nvSigns('I-580',list(crossed),now).length,0);
 assert.equal(nvSigns('SR-431',list(crossed),now).length,1);
 const elsewhere={...sign,name:'I-580 SB MM17.4 (N of Damonte Ranch)',message:'SR-431 MT ROSE TRUCKS PROHIBITED',message2:''};
 assert.equal(nvSigns('I-580',list(elsewhere),now).length,0);
 assert.equal(nvSigns('SR-431',list(elsewhere),now).length,1);
});
test('fresh official truck-closure signs surface in summaries and trip planning without claiming a passenger closure',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const truck={id:'70259',place:'I-80 WB MM11.6 (E of McCarran)',direction:'Westbound',phases:['I-80 CLOSED TO ALL TRUCKS AT GOLD RANCH EXIT 1'],observedAt:new Date(now-60000).toISOString()};
 const group={route:'I-80',segments:[{status:'No Report',segment:'State line'}],signs:{unavailable:false,rows:[truck]}};
 const get=(g=group,failed=false)=>p.run('nvForegroundHeadline('+JSON.stringify(g)+','+failed+')');
 const h=get();assert.equal(h.tone,'advisory');assert.equal(h.passageUnverified,false);assert.match(h.label,/511 sign: I-80 CLOSED TO ALL TRUCKS AT GOLD RANCH EXIT 1.*posted I-80 WB MM11.6.*10:19 AM/i);
 assert.match(p.run('nvBriefRoad('+JSON.stringify(group)+',false)'),/CLOSED TO ALL TRUCKS/);
 p.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:new Date(now).toISOString(),groups:[group]})+'}');
 p.run('renderTodayRoads([])');
 assert.match(p.run("tsq('#roadStatNote').textContent"),/Posted Nevada truck notice: I-80 · NV · verify limits/);
 assert.doesNotMatch(p.run("tsq('#roadStatNote').textContent"),/GOLD RANCH EXIT 1/);
 assert.match(p.run("tsq('#statusBanner').innerHTML"),/I-80 CLOSED TO ALL TRUCKS AT GOLD RANCH EXIT 1/);
 assert.match(p.run("tsq('#statusBanner').innerHTML"),/unverified/);
 const gate=p.run("tripRoadGate(['I-80'],'northstar')");
 assert.match(gate,/Restrictions or advisories: I-80 NV .*CLOSED TO ALL TRUCKS.*Unverified coverage/s);assert.doesNotMatch(gate,/Closure or hold reported|No closure flagged/);
 const broad={...group,signs:{rows:[{...truck,phases:['I-80 CLOSED AT GOLD RANCH EXIT 1']}]}};
 assert.equal(get(broad).passageUnverified,true);assert.notEqual(get(broad).tone,'closure');assert.match(get(broad).label,/^Possible closure · 511 sign:/);
 p.run('supplementalState.nevada.data.groups='+JSON.stringify([broad]));
 assert.match(p.run("tripRoadGate(['I-80'],'northstar')"),/^Passage unverified on I-80 NV/);
 assert.equal(get({...group,segments:[{status:'Road Closed',observedAt:truck.observedAt,segment:'Reno',sourceStale:false}]}).tone,'closure');
 const old={...group,segments:[{status:'Road Closed',observedAt:new Date(now-48*3600000).toISOString(),segment:'Reno'}]};
 assert.match(p.run('nvBriefRoad('+JSON.stringify(old)+',false)'),/Earlier closure · current unknown/);
 assert.equal(get({...group,signs:{rows:[{...truck,phases:['I-80 ALL LANES CLOSED','TRUCKS PROHIBITED']}]}}).passageUnverified,true);
 assert.equal(get(group,true).signNotice,undefined);
 assert.equal(get({...group,signs:{rows:[{...truck,observedAt:new Date(now+60000).toISOString()}]}}).signNotice,undefined);
 assert.equal(get({...group,route:'I-580'}).signNotice,undefined);
 assert.equal(get({...group,signs:{unavailable:true,rows:[truck]}}).signNotice,undefined);
 p.clock.now+=16*60000;assert.equal(get().signNotice,undefined);
});

import {fetchHourlyRoadSigns,hourlyRoadSigns,compareHourlyRoadSigns} from '../worker/road-evidence.js';
import {captureResortHour,latestResortHour} from '../worker/ski-day.js';
import {database} from './database.mjs';
test('hourly sign lists are bounded, independently checked, deduplicated in the UI and never establish clearance',async()=>{
 const db=database(),clock=()=>now;let reads=0;
 const load=()=>fetchHourlyRoadSigns(async url=>{
  reads++;const route=JSON.parse(new URL(url).searchParams.get('query')).search.value;
  if(route==='I-580')throw Error('unavailable');
  return ['US-50','SR-207'].includes(route)?list(sign):list();
 },clock);
 const snapshot=await captureResortHour(db,()=>null,()=>null,now,clock,null,null,null,null,null,null,null,load);
 assert.equal(reads,10);assert.equal(snapshot.roadSigns.filter(g=>!g.unavailable).length,6);
 assert.equal(snapshot.roadSignComparison.filter(g=>g.state==='compared').length,0);
 assert.equal(snapshot.roadSigns.find(g=>g.route==='US-50').checkedAt,new Date(now).toISOString());
 assert.equal((await captureResortHour(db,()=>null,()=>null,now,clock,null,null,null,null,null,null,null,load)).state,'already-recorded');
 assert.equal(reads,10);
 assert.deepEqual((await latestResortHour(db)).roadSigns,snapshot.roadSigns);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const first=p.run('wxHourlyRoadSigns('+JSON.stringify(snapshot)+',true)');
 assert.match(first,/6\/7 lists checked · 0\/7 compared/);assert.match(first,/1 distinct qualifying messages at capture/);
 assert.match(first,/US-50 \/ SR-207/);assert.match(first,/list unavailable/);assert.match(first,/empty list or disappearance does not establish reopening/);
 const later=now+3600000,latest=await captureResortHour(db,()=>null,()=>null,later,()=>later,null,null,null,null,null,null,null,()=>fetchHourlyRoadSigns(async url=>{
  const route=JSON.parse(new URL(url).searchParams.get('query')).search.value;
  if(route==='SR-207')throw Error('unavailable');
  if(route==='SR-431')return list({...sign,name:'SR-431 (Mt. Rose) SB',message:'TRUCKS PROHIBITED OVER SUMMIT',message2:'',lastUpdated:'12/31/26, 11:18 AM'});
  return list();
 },()=>later));
 assert.equal(latest.roadSignComparison.find(g=>g.route==='US-50').changes[0].kind,'no-longer-listed');
 assert.equal(latest.roadSignComparison.find(g=>g.route==='SR-207').state,'unverified');
 assert.equal(latest.roadSignComparison.find(g=>g.route==='SR-431').changes[0].kind,'new-listing');
 const html=p.run('wxHourlyRoadSigns('+JSON.stringify(latest)+',true)');
 assert.match(html,/No longer in checked message list · clearance unverified/);assert.match(html,/Newly listed message/);
 p.clock.now+=180*60000;const archived=p.run('wxHourlyRoadSigns('+JSON.stringify(latest)+',false)');
 assert.match(archived,/Previous check · 6\/7 lists checked/);assert.match(archived,/TRUCKS PROHIBITED OVER SUMMIT/);assert.doesNotMatch(archived,/Newly listed message|Changes since preceding hour/);
});
test('hourly sign comparisons respect actual check clocks and never compare malformed or incomplete lists',async()=>{
 const checkedAt=new Date(now).toISOString(),rows=nvSigns('US-50',list(sign),now);
 const g={source:'https://www.nvroads.com/messagesigns',route:'US-50',rows,checkedAt,unavailable:false};
 const valid=hourlyRoadSigns([g],checkedAt);assert.equal(valid[1].unavailable,false);
 for(const bad of [{...g,source:'wrong'},{...g,checkedAt:new Date(now+1).toISOString()},{...g,rows:[...rows,...rows]},{...g,rows:[{...rows[0],observedAt:new Date(now-16*60000).toISOString()}]}])assert.equal(hourlyRoadSigns([bad],checkedAt)[1].unavailable,true);
 const nextAt=new Date(now+60000).toISOString(),disputed={...g,checkedAt:nextAt,rows:[{...rows[0],phases:['CLOSED']}]};
 const c=compareHourlyRoadSigns([disputed],[g],nextAt,checkedAt)[1];assert.equal(c.state,'disputed');assert.equal(c.changes[0].kind,'disputed');
 assert.equal(compareHourlyRoadSigns([g],[g],checkedAt,checkedAt)[1].state,'unverified');
 const repeated={...g,checkedAt:nextAt,rows:[{...rows[0],observedAt:nextAt}]};
 assert.equal(compareHourlyRoadSigns([repeated],[g],nextAt,checkedAt)[1].changes.length,0);
});

test('shared physical signs disagreeing at the same observed time remain disputed across route lists',()=>{
 const checkedAt=new Date(now).toISOString(),rows=nvSigns('US-50',list(sign),now);
 const g={source:'https://www.nvroads.com/messagesigns',route:'US-50',rows,checkedAt,unavailable:false};
 const other={...g,route:'SR-207',rows:[{...rows[0],phases:['US-50 AND SR-207 CLOSED']}]};
 const result=hourlyRoadSigns([g,other],checkedAt);assert.deepEqual(result[1].sameClockConflictIds,[sign.DT_RowId]);assert.deepEqual(result[3].sameClockConflictIds,[sign.DT_RowId]);
});

test('generic eastern Nevada signs stay outside the return corridor while explicit western restrictions are preserved',()=>{
 const east={...sign,name:'I-80 EB MM21.0 (near Lockwood)',message:'WINTER DRIVING CONDITIONS REDUCE SPEED',message2:''};
 assert.deepEqual(nvSigns('I-80',list(east),now),[]);
 const rock={...east,name:'I-80 EB MM16 (W of Rock)'};
 assert.deepEqual(nvSigns('I-80',list(rock),now),[]);
 const fernley={...east,name:'I-80 WB MM0.7 (near Fernley)',message:'I-80 CLOSED TO ALL TRUCKS AT CA/NV STATE LINE'};
 assert.equal(nvSigns('I-80',list(fernley),now).length,1);
 assert.equal(nvSigns('I-80',list({...east,name:'I-80 WB MM11.6 (E of McCarran)'}),now).length,1);
 const dayton={...sign,name:'US-50 EB near Dayton',message:'WINTER DRIVING CONDITIONS REDUCE SPEED',message2:''};
 assert.deepEqual(nvSigns('US-50',list(dayton),now),[]);
 assert.equal(nvSigns('US-50',list({...dayton,message:'CHAINS REQUIRED US-50 OVER ECHO SUMMIT'}),now).length,1);
});
test('alternate archive rejects invalid calendar timestamps and does not bind another station’s hardware fault by similar name',async()=>{
 const {parseArchive}=await import('../worker/road-evidence.js');
 const header='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
 const current='CD043,2026-12-31 18:15:00,20,35.1,Wet,,,,,,';
 const bad='CD043,2026-11-31 18:15:00,20,35.1,Wet,,,,,,';
 const points=[{key:'rwis:CD041',stationId:'CD041',name:'Riverton Barn mislabeled',reason:'sensor error'},{key:'rwis:CD043',stationId:'CD043',name:'Renamed station',hardwareState:{status:'fault',observedAt:obs.utc_valid}}];
 const rows=parseArchive(header+'\n'+current,points,now);
 assert.equal(rows[0].reason,'Caltrans fault');assert.deepEqual(rows[0].samples,[]);
 assert.deepEqual(parseArchive(header+'\n'+bad,[],Date.parse('2026-12-01T18:20:00Z')),[]);
 const wrong=points.slice(0,1);
 assert.deepEqual(parseArchive(header+'\n'+current,wrong,now)[0].samples,[{surfaceF:35.1,condition:'Wet'}]);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 assert.equal(JSON.stringify(p.run('parseArchive('+JSON.stringify(header+'\n'+current)+','+JSON.stringify(points)+','+now+')')),JSON.stringify(rows));
});
test('browser recovers a failed IEM current check without credentials or promoting independent temperature to direct coverage',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const data={retrievedAt:new Date(now).toISOString(),coverage:{current:0},currentMirror:{unavailable:true},points:[{stationId:'CD043',key:'rwis:CD043',name:'Riverton Barn',reason:'no surface status',observedAt:'2026-12-31T18:10:00Z'}]};
 p.run('window.altPavement='+JSON.stringify(data));
 await p.run('recoverCurrentMirror(window.altPavement,async(url,opts)=>{window.altRead=[url,opts.credentials,opts.redirect,opts.referrerPolicy];return new Response('+JSON.stringify(JSON.stringify({data:[obs]}))+')},'+now+')');
 assert.equal(JSON.stringify(p.run('window.altRead')),JSON.stringify(['https://mesonet.agron.iastate.edu/api/1/currents.json?network=CA_RWIS','omit','error','no-referrer']));
 assert.match(p.run('mirrorMarkup(window.altPavement,false)'),/browser fallback.*35.1°F/s);
 assert.equal(p.run('window.altPavement.coverage.current'),0);
 assert.equal(p.run('browserCurrentProbes('+JSON.stringify({data:[obs]})+',[],'+now+')[0].samples.length'),0);
 assert.equal(p.run('browserCurrentProbes('+JSON.stringify({data:[obs]})+','+JSON.stringify([{key:'rwis:CD043',name:'Riverton Barn',hardwareState:{status:'fault'}}])+','+now+')[0].samples.length'),0);
});

test('keyless sign fallback keeps the official timestamp and never retries a complete empty list',async()=>{
 const seen=[];
 const report=await signEvidence('US-50',async url=>{
  seen.push(new URL(url).host);
  if(seen.length===1)throw Error('outage');
  return list(sign);
 },now);
 assert.deepEqual(seen,['www.nvroads.com','prod-nv.ibi511.com']);
 assert.equal(report.rows[0].observedAt,'2026-12-31T18:17:00.000Z');
 assert.equal(report.mirrorHost,seen[1]);
 let count=0;
 await signEvidence('US-50',async()=>{count++;return list()},now);
 assert.equal(count,1);
});

test('explicit westbound state-line Exit 1 closure survives an eastern posting, without broadening other signs',()=>{
 const fernley={...sign,DT_RowId:'70560',area:'Lyon',name:'I-80 WB MM0.7 (near Fernley)',direction:'Westbound',message:'I-80 CLOSED TO ALL TRAFFIC AT STATE LINE EXIT 1',message2:''};
 assert.equal(nvSigns('I-80',list(fernley),now)[0].id,'70560');
 for(const fields of [{direction:'Unknown'},{direction:'Eastbound'},{name:'I-80 EB MM0.7 (near Fernley)'},{message:'I-80 CLOSED TO ALL TRAFFIC AT STATE LINE EXIT 10'}])assert.deepEqual(nvSigns('I-80',list({...fernley,...fields}),now),[]);
});
test('a contradictory publisher direction is shown as disputed, not silently corrected',async()=>{
 const raw={...sign,DT_RowId:'70567',name:'SR-207 (Kingsbury Grade) WB DO11.0 (near Mottsville)',direction:'Northbound',message:'CHAINS OR 4WD W/ SNOW TIRES REQ',message2:'LARGE TRUCKS NOT ADVISED'};
 const rows=nvSigns('SR-207',list(raw),now);
 assert.equal(rows[0].direction,'Northbound');assert.equal(rows[0].postedDirection,'Westbound');assert.equal(rows[0].directionConflict,true);
 assert.equal(nvSigns('SR-207',list({...raw,direction:'Unknown'}),now)[0].directionConflict,undefined);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 assert.match(p.run('signMarkup('+JSON.stringify({signs:{rows}})+',false)'),/Direction disputed.*Westbound.*Northbound/i);
});
test('sign lists are paginated, retry only invalid primary lists and never turn a valid empty list into a failure',async()=>{
 let calls=[];
 const a=await signEvidence('US-50',async url=>{const u=new URL(url);calls.push(u.hostname);if(u.hostname==='www.nvroads.com')throw Error('transport');const q=JSON.parse(u.searchParams.get('query'));return {recordsFiltered:2,data:[{...sign,DT_RowId:String(70303+q.start)}]}},now);
 assert.deepEqual(calls,['www.nvroads.com','prod-nv.ibi511.com','prod-nv.ibi511.com']);assert.equal(a.rows.length,2);assert.equal(a.recovered,true);assert.equal(a.attempts,2);assert.equal(a.sourceHost,'prod-nv.ibi511.com');
 calls=[];const b=await signEvidence('SR-28',async u=>{calls.push(u);return list()},now);assert.equal(b.unavailable,false);assert.equal(b.rows.length,0);assert.equal(calls.length,1);
});

test('Carson City Clearview cross-post preserves explicit US-50 westbound closure warning without claiming segment status',()=>{
 const r={...sign,DT_RowId:'70544',area:'Carson City',direction:'Southbound',name:'I-580 SB MM1.7 (N of Clearview)',message:'US-50 WB<br/>CLOSED<br/>USE ALT ROUTE',message2:''};
 const rows=nvSigns('US-50',list(r),now);
 assert.equal(rows.length,1);assert.equal(rows[0].place,r.name);assert.equal(rows[0].direction,'Southbound');assert.deepEqual(rows[0].phases,['US-50 WB CLOSED USE ALT ROUTE']);
 assert.equal(nvSigns('I-580',list(r),now).length,0);
 for(const fields of [{direction:'Northbound'},{message:'US-50 EB CLOSED'},{name:'I-580 SB MM17.7 (N of Clearview)'},{message:'US-50 WB WINTER DRIVING CONDITIONS'}])assert.equal(nvSigns('US-50',list({...r,...fields}),now)[0].scopeUnverified,true);
});

test('Today separates fresh signs, disputed incidents, plans and incomplete segment coverage from current restrictions',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const clock=new Date(now).toISOString(),recent=new Date(now-60000).toISOString(),old=new Date(now-7200000).toISOString();
 const sign={id:'s1',place:'I-80 WB MM11.6',direction:'Westbound',phases:['I-80 CLOSED AT GOLD RANCH EXIT 1'],observedAt:recent};
 const event={id:'e1',observedAt:recent,location:'State line',direction:'Westbound',lanes:'All lanes blocked',fullClosure:true};
 const row=(route,status,at=recent,extra={})=>({route,segments:[{status,observedAt:at,segment:route+' segment',...extra}],incidentsAt:clock,incidents:[]});
 const groups=[{...row('I-80','Chains Required',old),signs:{rows:[sign]}},row('US-50','Chains Required'),{...row('SR-431','No Report'),incidents:[{...event,laneConflict:true,passageUnverified:true}]},{...row('SR-207','No Report'),incidents:[{...event,scheduled:true,starts:new Date(now+3600000).toISOString()}]},row('SR-28','Road Closed'),{...row('I-580','No Report'),incidents:[event]}];
 const approach88=row('SR-88','Chains Required',old);
 p.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:clock,groups,approach88})+'};renderTodayRoads([])');
 const banner=p.elements.get('statusBanner').innerHTML;
 assert.match(banner,/3 of 6 core routes with recent restriction or incident reports/);
 assert.match(banner,/2 reported closures · 1 with chain reports/);
 assert.match(banner,/3 Nevada routes have separate caution notices \(1 with posted 511 signs\)/);
 assert.match(banner,/4 of 6 routes have incomplete current coverage/);
 assert.match(banner,/These categories can overlap/);
 assert.match(banner,/Unrestricted passage remains unverified/);
 assert.match(banner,/Additional Nevada coverage · NV-88 Kirkwood approach · .*unverified|Additional Nevada coverage · NV-88 Kirkwood approach · Earlier chain requirement · current unknown/);
 assert.doesNotMatch(banner,/verified recent restrictions/);
 assert.equal(p.elements.get('roadStat').textContent,'3');
 // Expiring only the sign/incident clocks must not turn old chains into a verified restriction.
 p.clock.now+=31*60000;
 p.run('renderTodayRoads([])');
 assert.notEqual(p.elements.get('roadStat').textContent,'3');
 assert.doesNotMatch(p.elements.get('statusBanner').innerHTML,/3 of 6 core routes/);
});

test('NV-88 sign collection requires three complete alias queries, deduplicates overlapping inventory, and never clears passage',async()=>{
 const posted={...sign,DT_RowId:'8801',name:'US-395 NB near Minden',direction:'Northbound',message:'NV-88 CLOSED AT STATE LINE',message2:''};
 const other={...sign,DT_RowId:'8802',name:'SR-88 WB at California border',direction:'Westbound',message:'CHAINS REQUIRED',message2:''};
 const decoy={...sign,DT_RowId:'8803',name:'I-80 EB MM88',message:'WINTER DRIVING',message2:''};
 const irrelevant={...other,DT_RowId:'8804',message:'US-395 CLOSED',message2:''};
 const queries=[];
 const read=async url=>{
  const q=JSON.parse(new URL(url).searchParams.get('query')).search.value;queries.push(q);
  return q==='SR-88'?list(other,irrelevant):q==='NV-88'?list(posted):list(posted,other,decoy);
 };
 const receipt=await signEvidence('SR-88',read,now);
 assert.equal(receipt.unavailable,false);assert.deepEqual(queries.sort(),['88','NV-88','SR-88']);
 assert.deepEqual(new Set(receipt.rows.map(r=>r.id)),new Set(['8801','8802']));
 assert.equal(receipt.checkedAt,new Date(now).toISOString());
 assert.deepEqual(receipt.queries.map(q=>q.listed),[2,1,3]);
 assert.equal(nvSigns('SR-88',list({...posted,message:'HIGHWAY 88 CLOSED'}),now).length,1);
 assert.equal(nvSigns('SR-88',list({...posted,message:'NV-880 CLOSED'}),now).length,0);
 const sourceRoadway={...other,name:'Near Minden',roadwayName:'SR-88',message:'CHAINS REQUIRED'};
 assert.equal(nvSigns('SR-88',list(sourceRoadway),now)[0].roadway,'SR-88');
 const empty=await signEvidence('SR-88',async()=>list(),now);
 assert.equal(empty.unavailable,false);assert.deepEqual(empty.queries.map(q=>q.listed),[0,0,0]);
 const unavailable=await signEvidence('SR-88',async url=>{if(JSON.parse(new URL(url).searchParams.get('query')).search.value==='NV-88')throw Error('transport');return list()},now);
 assert.equal(unavailable.unavailable,true);assert.ok(unavailable.queries.every(q=>q.listed===null));
 const sameClock=await signEvidence('SR-88',async url=>JSON.parse(new URL(url).searchParams.get('query')).search.value==='NV-88'?list({...posted,message:'NV-88 CHAINS REQUIRED'}):list(posted),now);
 assert.equal(sameClock.unavailable,true);
 const mirror=await signEvidence('SR-88',async url=>{if(new URL(url).hostname==='www.nvroads.com'&&JSON.parse(new URL(url).searchParams.get('query')).search.value==='88')throw Error('transport');return list()},now);
 assert.equal(mirror.recovered,true);assert.equal(mirror.unavailable,false);assert.equal(mirror.sourceHost,'prod-nv.ibi511.com');
 const group={route:'SR-88',segments:[{status:'No Report',segment:'CA border–US-395'}],signs:receipt},p=page({now:new Date(now).toISOString()});await p.settle();
 p.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:new Date(now).toISOString(),groups:[],approach88:group})+'};renderRoads()');
 assert.match(p.elements.get('statusBanner').innerHTML,/Additional Nevada coverage · NV-88 Kirkwood approach · Possible closure/);
 assert.match(p.elements.get('nevadaRoads').innerHTML,/NV-88 · Kirkwood approach.*NV-88 CLOSED AT STATE LINE/s);
 assert.match(p.elements.get('roadScopeGrid').innerHTML,/data-nv-detail="SR-88"/);
 assert.doesNotMatch(p.elements.get('nevadaRoads').innerHTML,/data-nv-watch="SR-88"/);
 assert.match(p.run("tripRoadGate(['SR-88'],'kirkwood')"),/Passage unverified.*SR-88 NV|Passage unverified.*NV-88/i);
 assert.match(p.run('signMarkup('+JSON.stringify({...group,signs:empty})+',false)'),/Checked.*No recent matching sign messages.*Restrictions may still apply/);
 assert.match(p.run('signMarkup('+JSON.stringify({...group,signs:unavailable})+',false)'),/Sign check unavailable/);
 assert.equal(hourlyRoadSigns([{route:'SR-88',...empty}],empty.checkedAt).at(-1).unavailable,false);
 assert.equal(hourlyRoadSigns([{route:'SR-88',...empty,queries:[]}],empty.checkedAt).at(-1).unavailable,true);
 assert.equal(hourlyRoadSigns([],empty.checkedAt).at(-1).unavailable,true);
});

// Controlled example using the independently observed posting location; the
// illustrative message is not a reconstruction of the live source wording.
test('I-580 posting without western I-80 geography remains visible only as an unverified scope',async()=>{
 const raw={...sign,DT_RowId:'99001',area:'Washoe',name:'I-580 NB MM20.3 (S of Neil)',direction:'Northbound',message:'I-80 CLOSED',message2:''};
 const rows=nvSigns('I-80',list(raw),now);assert.equal(rows.length,1);assert.equal(rows[0].scopeUnverified,true);assert.equal(nvSigns('I-580',list(raw),now).length,0);
 assert.equal(nvSigns('I-80',list({...raw,message:'I-80 CLOSED AT VERDI'}),now)[0].scopeUnverified,undefined);
 const g={route:'I-80',source:'https://www.nvroads.com/messagesigns',unavailable:false,checkedAt:new Date(now).toISOString(),rows};
 const nextAt=new Date(now+60000).toISOString(),comparison=compareHourlyRoadSigns([{...g,checkedAt:nextAt}],[g],nextAt,g.checkedAt);
 assert.equal(comparison[0].state,'unverified');
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const group={route:'I-80',segments:[{status:'No Report'}],signs:g};
 const h=p.run('nvForegroundHeadline('+JSON.stringify(group)+',false)');assert.equal(h.passageUnverified,true);assert.notEqual(h.tone,'closure');assert.match(h.label,/geographic scope unverified/i);assert.doesNotMatch(h.label,/^Possible closure/);
 assert.match(p.run('signMarkup('+JSON.stringify(group)+',false)'),/Geographic scope unverified/);
 p.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:g.checkedAt,groups:[group]})+'}');assert.match(p.run("tripRoadGate(['I-80'],'northstar')"),/Passage unverified on I-80 NV/);
 const hour={checkedAt:g.checkedAt,roadSigns:[g],roadSignComparison:comparison};assert.match(p.run('wxHourlyRoadSigns('+JSON.stringify(hour)+',true)'),/Geographic scope unverified for I-80/);
});
