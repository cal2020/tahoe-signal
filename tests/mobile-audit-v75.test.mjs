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
 assert.match(a.run('nvDisplayLabel('+g+',false)'),/Chains listed by 511.*Last changed.*Not recently confirmed.*1 no report/);
 assert.match(a.run('nvCoverageText('+g+',false)'),/0\/2 recently updated.*1 listed by 511.*1 unreported/);
 assert.equal(a.run('nvHeadline('+g+',false).tone'),'unavailable');
 assert.match(a.run('nvDisplayLabel('+g+',true)'),/Unknown.*Last reported/);
 assert.doesNotMatch(a.run('nvDisplayLabel('+g+',true)'),/Chains listed by 511/);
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
