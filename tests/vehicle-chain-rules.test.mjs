import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain,checkpoints} from './page-harness.mjs';
import {reconcileCheckpointStatus,checkpointReceipts} from '../worker/road-policy.js';
const now='2027-01-01T09:05:00Z';
const base={vehicle:'passenger',weight:4800,combined:null,drive:'awd',tires:'all',tow:'none',brakes:'unknown'};
const fn=(p,state,code,patch={})=>plain(p.run('stormVehicleRule('+JSON.stringify(state)+','+JSON.stringify(code)+','+JSON.stringify({...base,...patch})+')'));
const record=(status,direction='East',name='Donner Summit',x={})=>({route:'I-80',name,direction,status,...x});
const chp={id:'270101TK0001',road:'80',area:'Truckee',direction:'WB',scope:'mountain',location:'Donner Summit',type:'1183-Trfc Collision',sourceUrl:'https://m.chp.ca.gov/incident.aspx?id=270101TK0001',reportedAt:now};
test('original D02: eastbound independent truck screening and passenger chain point, opposite-direction CHP crash; profiles update separately and direction swap retains CHP source',async()=>{
 const p=page({now});await p.settle();
 p.run(`state.roads=[{id:'80',status:'chains',report:'**For Eastbound Traffic:\\nChains are required at Donner Summit\\nTS · East · Donner Summit',fetchedAt:${JSON.stringify(now)},evidence:{bulletinPublishedAt:${JSON.stringify(now)},pointsVerified:true}}];
 supplementalState.chains={data:${JSON.stringify(checkpoints(now,[record('TS'),record('R-2'),record('R-1','West'),record('MIN',''),record('TH','East','Gold Run',{recordTime:{recordDate:'2026-12-31',recordTime:'23:00:00'}})]))}};state.chp={retrievedAt:${JSON.stringify(now)},incidents:[${JSON.stringify(chp)}]};laneView.data={retrievedAt:${JSON.stringify(now)},districts:[{current:true,issuedAt:${JSON.stringify(now)}}],rows:[]};
 const d02route=()=>stormPairRoute(tsq('#stormOrigin').value,tsq('#stormDestination').value);tsq('#stormRouteCard').open=true;tsq('#stormOrigin').value='Colfax';tsq('#stormDestination').value='Truckee';stormPairMode=true;
 const d02set=(x)=>{for(const [k,v] of Object.entries(x))tsq('#'+stormVehicleIds[k]).value=String(v??'')};d02set(${JSON.stringify(base)});drawStormDirectionRoads()`);
 const east=p.elements.get('stormDirectionRoads').innerHTML;
 assert.match(east,/data-vehicle-rule="TS" data-rule-scope="matched" data-rule-result="other"/);
 assert.match(east,/data-vehicle-rule="R-2" data-rule-scope="matched" data-rule-result="carry"/);
 assert.match(east,/data-vehicle-rule="MIN" data-rule-scope="context"/);
 assert.match(east,/data-vehicle-rule="TH" data-rule-scope="prior"/);
 assert.match(east,/Truck-specific notice · passenger controls separate/);
 assert.doesNotMatch(east,/270101TK0001|Closure \/ hold checkpoint listed/);
 assert.match(east,/cwwp2\.dot\.ca\.gov\/documentation\/cc\/cc-chart\.html/);
 assert.match(east,/dot\.ca\.gov\/travel\/winter-driving-tips\/chain-requirements/);
 // Actual form event; no change to timing, watch or road evidence.
 p.run("stormTripState.watch=true;stormTripState.results={known:7};d02set({vehicle:'truck'});");
 p.elements.get('stormVehicleClass').handlers.change[0]();
 assert.match(p.elements.get('stormDirectionRoads').innerHTML,/data-vehicle-rule="TS" data-rule-scope="matched" data-rule-result="screen"/);
 assert.match(p.elements.get('stormDirectionRoads').innerHTML,/data-vehicle-rule="R-2" data-rule-scope="matched" data-rule-result="uncertain"/);
 assert.equal(p.run('stormTripState.results.known'),7);assert.equal(p.run('stormTripState.watch'),true);
 p.run("d02set({vehicle:'passenger',drive:'two'})");p.elements.get('stormVehicleDrive').handlers.change[0]();
 assert.match(p.elements.get('stormDirectionRoads').innerHTML,/data-vehicle-rule="R-2" data-rule-scope="matched" data-rule-result="install"/);
 p.run("d02set({drive:'awd',tires:'drive'})");p.elements.get('stormVehicleTires').handlers.change[0]();
 assert.match(p.elements.get('stormDirectionRoads').innerHTML,/data-vehicle-rule="R-2" data-rule-scope="matched" data-rule-result="install"/);
 p.run("d02set({tires:'all',tow:'one',brakes:'yes'})");p.elements.get('stormVehicleTow').handlers.change[0]();
 assert.match(p.elements.get('stormDirectionRoads').innerHTML,/Towing: install chains on a drive axle, even with AWD\/4WD.*chain at least one trailer axle with brakes/);
 p.run("d02set({tow:'none'});tsq('#stormOrigin').value='Truckee';tsq('#stormDestination').value='Colfax';drawStormDirectionRoads()");
 const west=p.elements.get('stormDirectionRoads').innerHTML;
 assert.match(west,/270101TK0001/);assert.match(west,/Westbound/);
 assert.match(west,/data-vehicle-rule="R-1" data-rule-scope="matched" data-rule-result="carry"/);
 assert.doesNotMatch(west,/data-vehicle-rule="TS"|data-vehicle-rule="R-2"/);
 assert.doesNotMatch(west,/safe (?:to drive|to travel)|road is open|permission to proceed/i);
});
test('California R1/R2/R3 exact boundaries, drive wheels, towing, unknown eligibility, carrying versus installing',async()=>{
 const p=page({now});await p.settle();
 const r=(c,x)=>fn(p,'CA',c,x);
 assert.equal(r('R-1',{weight:5999,drive:'two',tires:'drive'}).kind,'carry');
 assert.equal(r('R-1',{weight:6000}).kind,'install');
 assert.equal(r('R-1',{weight:null}).kind,'uncertain');
 assert.equal(r('R-1',{vehicle:'truck'}).kind,'install');
 assert.equal(r('R-1',{tow:'unknown'}).kind,'uncertain');
 assert.equal(r('R-2',{weight:6499}).kind,'carry');
 assert.match(r('R-2',{weight:6500}).text,/under 6,500/);
 assert.equal(r('R-2',{weight:6500}).kind,'uncertain');
 assert.equal(r('R-2',{drive:'two'}).kind,'install');
 assert.equal(r('R-2',{tires:'drive'}).kind,'install');
 assert.equal(r('R-2',{tires:'unknown'}).kind,'uncertain');
 assert.equal(r('R-2',{tow:'one'}).kind,'install');
 assert.match(r('R-2',{tow:'one',brakes:'unknown'}).text,/brake status unknown/);
 assert.equal(r('R-3',{}).kind,'install');
 assert.match(r('R-3',{}).text,/no vehicle exemption/);
 assert.equal(r('R-1M',{}).kind,'uncertain');
 assert.match(r('R-1M',{}).text,/distinct posted rule/);
});
test('California truck-only codes match truck and towing configuration, never classify TH as HT or TS as closure',async()=>{
 const p=page({now});await p.settle();
 const r=(c,x)=>fn(p,'CA',c,x);
 assert.equal(r('TS',{}).kind,'other');assert.equal(r('TS',{vehicle:'light'}).kind,'uncertain');
 assert.equal(r('TS',{vehicle:'truck'}).kind,'screen');
 assert.match(r('TS',{vehicle:'truck'}).text,/chains in possession.*turned back/);
 assert.equal(r('TH',{vehicle:'truck',tow:'none'}).kind,'other');
 assert.equal(r('TH',{vehicle:'truck',tow:'one'}).kind,'truck-block');
 assert.equal(r('TTA',{vehicle:'truck',tow:'one'}).kind,'truck-block');
 assert.equal(r('TTS',{vehicle:'truck',tow:'one'}).kind,'uncertain');
 assert.equal(r('TTS',{vehicle:'single',tow:'one'}).kind,'truck-block');
 assert.equal(r('TTSD',{vehicle:'single',tow:'one'}).kind,'other');
 assert.equal(r('TTSD',{vehicle:'single',tow:'double'}).kind,'truck-block');
 assert.equal(r('MIN',{vehicle:'truck'}).kind,'truck-rule');assert.equal(r('MAX',{}).kind,'other');
 const timestamp=new Date().toISOString(),feed={data:checkpoints(timestamp,[record('TH'),record('TS'),record('R-1 MODIFIED')])};
 const road={id:'80',status:'clear',fetchedAt:timestamp,report:'No traffic restrictions are reported'};
 const result=reconcileCheckpointStatus(road,feed,'I-80',()=>'',t=>t);
 assert.equal(result.status,'advisory');assert.match(result.displayLabel,/Truck restrictions/);
 assert.deepEqual(checkpointReceipts(feed.data.points,'I-80').map(r=>r.line.split(' · ')[0]),['TH','TS','R-1M']);
});
test('Nevada direct statutory gross or combined weight boundary, 4WD exemption, towing and snow tires remain state-specific',async()=>{
 const p=page({now});await p.settle();
 const r=(c,x)=>fn(p,'NV',c,x);
 for(const weight of [6000,6500,9999,10000])assert.equal(r('NV-SNOW-OR-CHAINS',{weight,drive:'two',tires:'drive'}).kind,'tires');
 assert.equal(r('NV-SNOW-OR-CHAINS',{weight:10001}).kind,'install');
 assert.equal(r('NV-SNOW-OR-CHAINS',{weight:null}).kind,'uncertain');
 assert.equal(r('NV-SNOW-OR-CHAINS',{tires:'none'}).kind,'install');
 assert.equal(r('NV-SNOW-OR-CHAINS',{tow:'one',combined:null}).kind,'uncertain');
 assert.equal(r('NV-SNOW-OR-CHAINS',{tow:'one',combined:4700}).kind,'uncertain');
 assert.equal(r('NV-SNOW-OR-CHAINS',{tow:'one',combined:10000,brakes:'yes'}).kind,'tires');
 assert.match(r('NV-SNOW-OR-CHAINS',{tow:'one',combined:10001,brakes:'yes'}).text,/tire chains required.*two braking trailer wheels/);
 assert.equal(r('NV-4WD-EXCEPTION',{}).kind,'tires');
 assert.equal(r('NV-4WD-EXCEPTION',{drive:'two'}).kind,'install');
 assert.equal(r('NV-4WD-EXCEPTION',{tires:'drive'}).kind,'install');
 assert.equal(r('NV-4WD-EXCEPTION',{tow:'one'}).kind,'uncertain');
 assert.equal(r('NV-4WD-EXCEPTION',{drive:'two',tow:'one'}).kind,'install');
 assert.equal(r('NV-UNKNOWN',{}).kind,'uncertain');
 assert.equal(r('R-2',{}),null);assert.match(r('NV-4WD-EXCEPTION',{}).text,/recommends carrying chains/);
});
test('Nevada per-leg exact terminology, separately dated signs, disputed and stale conditions never match a current direction',async()=>{
 const p=page({now});await p.settle();
 const out=plain(p.run(`(()=>{
 const t=${JSON.stringify(now)};const profile=${JSON.stringify(base)};for(const [k,v] of Object.entries(profile))tsq('#'+stormVehicleIds[k]).value=String(v??'');
 const row=(segment,direction,status,x={})=>({segment,direction,status,observedAt:t,...x});
 const rows=[
 row('From California border to Glenbrook, Nevada','Eastbound','Chains Required, All Vehicles except 4-wheel drive with Snow tires'),
 row('From Glenbrook, Nevada to SR-28','Westbound','Chains or Snow Tires Required'),
 row('From California border to Glenbrook, Nevada','','Chains or Snow Tires Required'),
 row('From Glenbrook, Nevada to SR-28','Eastbound','Chains or Snow Tires Required',{stale:true}),
 row('From Glenbrook, Nevada to SR-28','Eastbound','Chains or Snow Tires Required',{sourceConflict:['dry','chains'],constraintReports:['Chains or Snow Tires Required']})
 ];
 supplementalState.nevada={data:{retrievedAt:t,groups:[{route:'US-50',segments:rows,incidentsAt:t,incidents:[],signs:{rows:[{id:'1',place:'US-50 EB DO0.6 (near Stateline)',direction:'Eastbound',phases:['CHAINS OR 4WD WITH SNOW TIRES','REQUIRED ON US-50 AND SR-207'],observedAt:t}]}}]}};
 const render=(a,b)=>{const x=stormPairRoute(a,b);return stormJourneyRoadMarkup(x.route,x.direction)};
 return {east:render('South Lake Tahoe','Spooner Junction'),west:render('Spooner Junction','South Lake Tahoe'),codes:['Chains or Snow Tires Required','Chains Required, All Vehicles except 4-wheel drive with Snow tires','CHAINS OR 4WD W/ SNOW TIRES REQ','Chains Required','No chains required'].map(stormNvVehicleCode)};
 })()`));
 assert.deepEqual(out.codes,['NV-SNOW-OR-CHAINS','NV-4WD-EXCEPTION','NV-4WD-EXCEPTION','NV-UNKNOWN',null]);
 assert.match(out.east,/data-vehicle-rule="NV-4WD-EXCEPTION" data-rule-scope="matched" data-rule-result="tires"/);
 assert.match(out.east,/data-vehicle-rule="NV-SNOW-OR-CHAINS" data-rule-scope="context"/);
 assert.match(out.east,/data-vehicle-rule="NV-SNOW-OR-CHAINS" data-rule-scope="prior"/);
 assert.match(out.east,/data-vehicle-rule="NV-4WD-EXCEPTION" data-rule-scope="sign"/);
 assert.doesNotMatch(out.east,/data-vehicle-rule="NV-SNOW-OR-CHAINS" data-rule-scope="matched"/);
 assert.match(out.west,/data-vehicle-rule="NV-SNOW-OR-CHAINS" data-rule-scope="matched"/);
 assert.doesNotMatch(out.west,/data-vehicle-rule="NV-4WD-EXCEPTION" data-rule-scope="matched"/);
 assert.match(out.west,/NRS484DSec520/);assert.match(out.west,/Passage unverified/);
});
test('US-50 east-shore reference excludes actual western checkpoints and duplicate truck code lines while retaining unresolved locations',async()=>{
 const p=page({now});await p.settle();
 const r=plain(p.run(`(()=>{const t=${JSON.stringify(now)};const route=stormPairRoute('South Lake Tahoe','Spooner Junction').route;
 const names=['Sand Flat',"Fred's Place","Wright's Lake",'Strawberry','Twin Bridges','Unknown obstruction'];supplementalState.chains={data:{retrievedAt:t,points:names.map(name=>({route:'US-50',name,status:'R-2',direction:'East',recordTime:{recordDate:'2027-01-01',recordTime:'01:05:00'}}))}};
 state.roads=[{id:'50',status:'chains',report:'MIN · East · Sand Flat\\nR-2 · East · Strawberry',fetchedAt:t,evidence:{bulletinPublishedAt:t,pointsVerified:true}}];return {e:stormJourneyEvidence(route.legs[0],'east'),html:stormJourneyRoadMarkup(route,'east')};})()`));
 assert.equal(r.e.notices.length,0);assert.equal(r.e.unlocated.length,1);assert.match(r.html,/Unknown obstruction/);
 for(const name of ['Sand Flat',"Fred's Place","Wright's Lake",'Strawberry','Twin Bridges'])assert.ok(!r.html.includes(name),name);
});
test('one truck-only bulletin is not a full closure in either selected direction',async()=>{
 const p=page({now});await p.settle();
 const o=plain(p.run(`(()=>{const t=${JSON.stringify(now)};state.roads=[{id:'80',status:'closure',report:'**For Eastbound Traffic:\\nIs closed to trucks at Donner Summit',fetchedAt:t,evidence:{bulletinPublishedAt:t,pointsVerified:true}}];const r=stormPairRoute('Colfax','Truckee');return {a:stormJourneyHeadline(r.route,r.direction),h:stormJourneyRoadMarkup(r.route,r.direction)};})()`));
 assert.doesNotMatch(o.a,/Closure \/ hold notice/);assert.doesNotMatch(o.h,/Reported blockage on this reference leg/);
 assert.match(o.h,/Truck-specific notice/);
});
