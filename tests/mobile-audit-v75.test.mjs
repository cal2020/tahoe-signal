import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {parseNevadaRoads,nevadaObservation} from '../worker/observations.js';

const now='2026-12-30T23:05:00Z',old='2026-12-30T20:18:00Z';
test('Nevada public listing freshness does not masquerade as recent verification',async()=>{
 const raw={id:1,area:'Reno',roadway:'SR-431',description:'From A to B',primaryCondition:'Chains Required',lastUpdated:'12/30/26, 12:18 PM',stale:false};
 const [r]=parseNevadaRoads('SR-431',{data:[raw],recordsFiltered:1},Date.parse(now));
 assert.equal(r.sourceStale,false);assert.equal(r.stale,true);assert.equal(Date.parse(r.observedAt),Date.parse(old));
 assert.equal(nevadaObservation(r,Date.parse(now)).sourceStale,false);
 const a=page({now});await a.settle();const g=JSON.stringify({segments:[r,{status:'No Report',observedAt:old,sourceStale:false,stale:true}]});
 assert.match(a.run('nvDisplayLabel('+g+',false)'),/511 lists Chains Required.*1 of 2 segments.*Last changed.*Not recently confirmed.*1 no report/);
 assert.match(a.run('nvCoverageText('+g+',false)'),/1 of 2 segments with 511 notices.*1 unreported.*No updates in the last 30 minutes/);
 assert.equal(a.run('nvHeadline('+g+',false).tone'),'unavailable');
 assert.match(a.run('nvDisplayLabel('+g+',true)'),/Unknown.*Last reported/);
 assert.doesNotMatch(a.run('nvDisplayLabel('+g+',true)'),/511 lists Chains Required/);
 assert.match(a.run('nvRowText('+JSON.stringify(r)+',false)'),/511 lists: Chains Required.*Not recently confirmed/);
});
test('address matching switches approaches and never inherits a stale route for an unknown city',async()=>{
 const a=page({now});await a.settle();
 a.run("useTripOrigin('100 Example St, Reno, NV 89501')");assert.equal(a.run('tripChoices.approach'),'east');
 assert.deepEqual(plain(a.run("tripCorridors('heavenly','stage',tripChoices.approach)")),['I-580','US-50','SR-207']);
 a.run("useTripOrigin('100 Example St, Sacramento, CA 95814')");assert.equal(a.run('tripChoices.approach'),'west');
 assert.deepEqual(plain(a.run("tripCorridors('heavenly','stage',tripChoices.approach)")),['50','US-50','SR-207']);
 a.run("useTripOrigin('100 Example St, Springfield, OR')");assert.equal(a.run('tripChoices.approach'),'');assert.deepEqual(plain(a.run("tripCorridors('heavenly','stage',tripChoices.approach)")),[]);
 assert.match(a.run('tripOriginExplanation()'),/City not recognized/);
 a.run("tripWorkspaceChange('approach','east')");assert.match(a.run('tripOriginExplanation()'),/Selected approach/);
 a.run("useTripOrigin('100 Example St, Springfield, OR')");assert.equal(a.run('tripChoices.approach'),'east');
 a.run("useTripOrigin('Carson City, NV')");assert.deepEqual(plain(a.run("tripCorridors('northstar','village',tripChoices.approach)")),['I-580','I-80','80','267']);
 assert.equal(a.run("tripOriginArea('Reno, CA')"),undefined);
});
test('trip gate warns about unverified roads even when arrival and drive estimates are blank',async()=>{
 const a=page({now});await a.settle();a.run("useTripOrigin('Reno')");
 a.run("supplementalState.nevada={data:{retrievedAt:'"+now+"',groups:[{route:'US-50',segments:[{status:'Chains Required',sourceStale:false,stale:true,observedAt:'"+old+"'}]}]}}");
 assert.match(a.run("tripRoadGate(['US-50','I-580'],'heavenly')"),/Unverified coverage: US-50 NV \(Chains listed by 511\), I-580 NV/);
 assert.match(a.run("tripRoadGate([],'heavenly')"),/Choose an approach/);
 const h=a.run("tripPlannerFields('heavenly','stage',dayPlanDay())");assert.equal((h.match(/data-trip-input="drive"/g)||[]).length,1);assert.equal((h.match(/data-trip-input="delay"/g)||[]).length,1);
 a.run("tripWorkspaceChange('arrival','09:00');tripWorkspaceChange('drive','180');tripWorkspaceChange('delay','30')");
 assert.match(a.run("skiBudget(dayPlanDay(),[])"),/Leave by .*5:30 AM PT/);
});
test('CHP incident identity does not change when report section or prior status changes',async()=>{
 const a=page({now});await a.settle();
 const line='CHP 261230GG0746 · Dec 30, 7:00 AM PT · WB · I80 W / Vista · 1125-Traffic Hazard · https://m.chp.ca.gov/incident.aspx?id=261230GG0746';
 const old='**For Westbound traffic:\nPrior incident unverified · '+line,after='**For Eastbound traffic:\n'+line;
 const changes=a.run('eventChangeLines('+JSON.stringify({road:'80',old_report:old,report:after,old_status:'advisory',new_status:'advisory'})+')');
 assert.doesNotMatch(changes.join(' '),/No longer listed/);
 assert.match(changes.join(' '),/CHP 261230GG0746/);
});

test('a recent I-80 incident keeps older 511 chain requirements visible in Plan and Today',async()=>{
 const a=page({now});await a.settle();
 const r={status:'Chains or Snow Tires Required',segment:'Boomtown to Mogul',sourceStale:false,stale:true,observedAt:old};
 const group={route:'I-80',segments:[r,{status:'No Report'}],incidentsAt:now,incidents:[{id:'1',direction:'West',location:'Robb Drive',lanes:'2 Left Lanes Blocked',observedAt:now}]};
 a.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:now,groups:[group]})+'}');
 for(const line of ["tripRoadMarkup('I-80').split('</summary>')[0]",'nvBrief(supplementalState.nevada.data.groups[0],false)']){
  const s=a.run(line);assert.doesNotMatch(s,/2 unknown/);assert.match(s,/2 Left Lanes Blocked/);assert.match(s,/Chains or Snow Tires/i);assert.match(s,/unverified|Not recently confirmed/);
 }
 for(const flag of [{missingFromLatest:true},{supersededBy:now},{sourceConflict:['Dry','Closed']},{sourceStale:true}]){
  assert.equal(a.run('nvListingSummary({segments:['+JSON.stringify({...r,...flag})+']},false)'),'');
 }
 const exception={...r,status:'Chains Required, All Vehicles except 4-wheel drive with Snow tires'};
 assert.match(a.run('nvListingSummary({segments:['+JSON.stringify(exception)+']},false)'),/except 4WD with snow tires/);
});

test('an older pavement mirror shows saved evidence separately from current coverage',async()=>{
 const a=page({now});await a.settle();
 const previous={conditions:['Trace moisture'],surfaceF:[36],observedAt:old};
 a.run("geoMap.pavement="+JSON.stringify({retrievedAt:now,points:[{name:'Riverton Barn',stale:true,unavailable:true,previous}]})+";renderPavementEvidence()");
 const s=a.elements.get('pavementEvidence').innerHTML.split('<details')[0];
 assert.match(s,/<strong>0 \/ 1<\/strong><span>Stations with current usable pavement readings/);
 assert.match(s,/0 of 1.*historical only.*Riverton Barn.*36°F surface.*Dec 30.*Current surface unknown/);
 assert.doesNotMatch(s,/Current readings at reported locations/);
});

test('Nevada shows change times by stretch without counting every notice as a closure',async()=>{
 const a=page({now});await a.settle();
 const r={status:'Chains Required',sourceStale:false,stale:true,observedAt:old};
 const later={...r,observedAt:'2026-12-30T22:20:00Z'};
 const label=rows=>a.run('nvListingSummary('+JSON.stringify({segments:rows})+',false)');
 assert.match(label([later,r]),/12:18 PM.*2:20 PM PT.*Not recently confirmed/);
 const mixed=label([r,later,{...later,status:'Closed'},{status:'No Report'}]);
 assert.match(mixed,/Closed.*1 of 4 segments/);
 assert.match(mixed,/Chains Required.*2 of 4 segments/);
 assert.doesNotMatch(mixed,/3 of 4 segments/);
 assert.match(mixed,/1 no report/);
 assert.match(label([r,{...r,observedAt:'2026-12-30T06:20:00Z'}]),/Dec 29.*Dec 30/);
});
