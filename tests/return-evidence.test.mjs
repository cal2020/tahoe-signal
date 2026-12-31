import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {score} from '../scripts/forecast-skill.mjs';
import {routeStatus,scopedRoadReport} from '../worker/road-scope.js';
test('distinguish roadside facilities and classes from general bans with exceptions',()=>{
 for(const line of ['The turnout is closed near Truckee','The chain installation area is closed at Baxter','Closed to high-profile vehicles at Donner Summit','Vehicles towing trailers are prohibited at Echo Summit','No trucks at Colfax'])assert.equal(routeStatus('No traffic restrictions\n'+line),'advisory',line);
 for(const line of ['No through traffic at Echo Summit','Open to residents only','Closed between Truckee and Reno','Road closed until Tuesday','Is closed to all traffic except trucks','The highway is closed near the weigh station','All lanes are closed except for emergency vehicles'])assert.equal(routeStatus(line),'closure',line);
 assert.equal(scopedRoadReport('80','[IN THE NORTHERN CALIFORNIA AREA]\nIs closed from Sacramento to Truckee').status,'closure');
});
test('unconfirmed ski return keeps the parked lodge and alternate pickup separate',async()=>{
 const p=page({now:'2026-12-30T18:00:00Z'});await p.settle();
 const ret=(area,base)=>p.run("parkedReturn('"+area+"','"+base+"',dayPlanToday(),{mode:'shut'})");
 assert.match(ret('heavenly','stage'),/Stagecoach Lodge.*Return unverified.*Kingsbury route.*seats unconfirmed/);
 assert.match(ret('heavenly','ca'),/California route/);
 assert.match(ret('palisades','alpine'),/Alpine Lodge.*Coffeebar.*breezeway.*heavy traffic/);
});
test('historical score excludes revisions first captured after decision time',()=>{
 const start='2026-12-28T12:00:00Z',end='2026-12-29T12:00:00Z';
 const id='rose',band='upper',key='REV/1/2/9000';
 const entry=(issue,capturedAt,inches)=>({id,band,key,issue,capturedAt,source:'NWS',windows:[{start,end,inches}]});
 const reports=[{id,band,office:'REV',x:1,y:2,gridElevationFt:9000,history:[
 entry('2026-12-24T00:00Z','2026-12-24T01:00Z',4),entry('2026-12-27T00:00Z','2026-12-27T01:00Z',7),
 entry('2026-12-28T00:00Z','2026-12-28T08:00Z',15)]}];
 const observations=[{id,band,key,start,end,elevationFt:9000,station:'A',metric:'newSnowInches',inches:8,source:'test'}];
 const result=score({reports,observations},Date.parse(end));
 assert.deepEqual(result.groups.map(g=>g.bias),[-1,-1,-4]);assert.equal(result.groups[0].priorMAEOnPairs,4);
});
test('outbound and return directions reverse the exact same lot and origin, with no route clearance',async()=>{
 const p=page({now:'2026-12-30T18:00:00Z'});await p.settle();
 const outbound=new URL(p.run("tripDirections('heavenly','stage','Vallejo, CA')"));
 const inbound=new URL(p.run("tripDirections('heavenly','stage','Vallejo, CA',true)"));
 assert.equal(inbound.searchParams.get('origin'),outbound.searchParams.get('destination'));
 assert.equal(inbound.searchParams.get('destination'),outbound.searchParams.get('origin'));
 assert.match(p.run("parkedReturn('heavenly','stage',dayPlanToday(),{mode:'shut'})"),/Ski access is closed; do not rely on a ski return or shuttle/);
});

test('published base addresses and an entered exact lot stay paired for directions without implying parking confirmation',async()=>{
 const p=page({now:'2026-12-30T18:00:00Z'});await p.settle();
 const dest=(a,b)=>JSON.parse(p.run('JSON.stringify(tripParkingDestination('+JSON.stringify(a)+','+JSON.stringify(b)+'))'));
 assert.equal(dest('heavenly','stage').target,'Stagecoach Lodge, 375 Quaking Aspen Lane, Stateline, NV 89449');
 assert.match(dest('alpine','alpine').target,/2600 Alpine Meadows Rd/);
 assert.match(dest('rose','winters').target,/21333 NV-878/);
 assert.equal(dest('kirkwood','timber').kind,'search');
 assert.equal(dest('northstar','village').kind,'search');
 p.run("tripChoices.area='heavenly';tripChoices.base='stage';tripWorkspaceChange('parkingTarget','Lot A, 39.1,-119.8')");
 assert.equal(dest('heavenly','stage').kind,'custom');
 const out=new URL(p.run("tripDirections('heavenly','stage','Vallejo, CA')")),back=new URL(p.run("tripDirections('heavenly','stage','Vallejo, CA',true)"));
 assert.equal(out.searchParams.get('destination'),'Lot A, 39.1,-119.8');
 assert.equal(back.searchParams.get('origin'),out.searchParams.get('destination'));
 assert.match(p.run("tripParkingDestinationMarkup('heavenly','stage')"),/not a reservation or your parked-car position/);
 p.run("tripWorkspaceChange('base','boulder')");
 assert.equal(dest('heavenly','boulder').kind,'official');
 assert.equal(p.run('tripChoices.parkingTarget'),'');
});
test('Vehicle weight and towing exceptions stay distinct from directional and access closures',()=>{
 for(const s of ['Closed to vehicles over 10,000 pounds','Closed to all vehicles towing trailers','No traffic restrictions. No vehicles over 26,000 pounds','Right lane closed due to snow','WB off-ramp closed'])assert.equal(routeStatus(s),'advisory',s);
 for(const s of ['Open only to residents','Travel restricted to emergency vehicles only','I-80 westbound closed due to snow','WB I-80 closed','Both lanes closed','Closed to all vehicles except trucks','Closed to trucks; eastbound closed due to snow'])assert.equal(routeStatus(s),'closure',s);
});
