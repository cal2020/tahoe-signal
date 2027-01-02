import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {database} from './database.mjs';
import {runMonitor,roadSnapshots} from '../worker/monitor.js';
import {nvClosureArchive} from '../worker/nevada-closure-receipt.js';
import {stormPairRoute,stormRoutes,stormClosureScreen,stormCombinedClosureContext,stormNevadaRouteLegs,stormRouteScreen,stormTripSnapshot,stormTripChange,stormWindowEligible} from '../worker/storm-trip-monitor.js';
const minute=60000,hour=60*minute,now=Date.parse('2027-01-02T14:00:00Z'),iso=t=>new Date(t).toISOString();
const roads=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const source='https://www.nvroads.com/list/events/traffic';
const event=(overrides={})=>({id:'17',route:'I-580',location:'Washoe Valley',direction:'Southbound',fullClosure:true,observedAt:iso(now),starts:iso(now+2*hour),ends:iso(now+4*hour),scheduled:true,source:'https://www.nvroads.com/map#Closures-17',...overrides});
function raw(events=[],overrides={}){
 const groups=roads.map(route=>({route,incidentsAt:iso(now),incidentInventoryRejected:0,incidents:events.filter(i=>i.route===route),...overrides[route]}));
 return {retrievedAt:iso(now),groups:groups.slice(0,-1),approach88:groups.at(-1),coverage:{incidents:{source,unavailable:false,unscopedRejected:0}}};
}
const ca={retrievedAt:iso(now),rows:[],districts:[3,4,10].map(district=>({district,current:true,issuedAt:iso(now),unknown:0}))};
const sel=stormPairRoute('Reno','Carson City');
const south=sel.route, north=stormPairRoute('Carson City','Reno').route;
const screen=(r,feed,at=now+90*minute)=>stormClosureScreen(stormCombinedClosureContext(r,'east',ca,feed,now),at,60);
const point=name=>({name,issuedAt:iso(now),gridIssuedAt:iso(now),gridElevationDifferenceFt:0,roadElevationFt:null,elevationFt:4500,warnings:[],hours:Array.from({length:36},(_,i)=>({start:now-hour+i*hour,end:now+i*hour,forecast:'Cloudy',temperatureF:48,precipChance:5,gustMph:12,snowLevelFt:10000,daylight:true}))});
test('W04/W08/W09/D08: Nevada planned full closure independently screens the selected modeled road interval, including reverse direction; browser and worker agree',()=>{
 const feed=nvClosureArchive(raw([event()]));
 const ctx=stormCombinedClosureContext(south,'east',null,feed,now);
 assert.deepEqual(ctx.districts,[]);assert.deepEqual(ctx.nevada,[{road:'I-580',current:true,checkedAt:iso(now)}]);
 assert.equal(ctx.complete,true);assert.deepEqual(ctx.matches[0].range,[0,1]);assert.equal(ctx.matches[0].mapped,false);
 assert.equal(screen(south,feed,now).items[0].state,'before');
 const conflict=screen(south,feed);assert.equal(conflict.state,'conflict');assert.equal(conflict.items[0].state,'intersects');assert.equal(conflict.withhold,true);
 assert.equal(screen(south,feed,now+5*hour).items[0].state,'after-estimated-end');
 assert.equal(screen(south,feed,now+5*hour).withhold,true);
 assert.equal(screen(north,feed).items.length,0);assert.equal(screen(north,feed).withhold,false);
 const p=page({now:iso(now)});
 assert.equal(p.run('stormCombinedClosureContext.toString()'),stormCombinedClosureContext.toString());
 assert.equal(p.run('stormNevadaRouteLegs.toString()'),stormNevadaRouteLegs.toString());
 const front=plain(p.run('stormCombinedClosureContext('+JSON.stringify(south)+',"east",null,'+JSON.stringify(feed)+',Date.now())'));
 assert.deepEqual(front,plain(ctx));
 const result=stormRouteScreen(south,south.names.map(point),now+90*minute,60,'east',now,ctx);
 assert.equal(stormWindowEligible(result,6),false);
 p.run("stormPairMode=true;tsq('#stormOrigin').value='Reno';tsq('#stormDestination').value='Carson City';stormTripState.selected=0;stormTripOutput('',["+JSON.stringify(result)+"])");
 const html=p.elements.get('stormRouteResult').innerHTML;
 assert.match(html,/1\/1 selected Nevada road-event listings current/);
 assert.match(html,/Official Nevada 511 event/);
 assert.match(html,/Possible overlap with scheduled closure/);
 assert.match(html,/modeled highway interval only/);
 assert.doesNotMatch(html,/Lowest modeled precipitation exposure/);
});
test('R10/O08/I02: all seven Nevada groups retain independent receipts; rejected, duplicate, missing or stale coverage cannot certify an empty inventory',()=>{
 const feed=nvClosureArchive(raw());
 assert.deepEqual(feed.groups.map(g=>g.route),roads);
 assert.equal(feed.groups.every(g=>g.complete),true);
 for(const fixture of [null,{...feed,retrievedAt:iso(now-16*minute)},nvClosureArchive(raw([] ,{'I-580':{incidentInventoryRejected:1}})),nvClosureArchive(raw([] ,{'I-580':{incidentsAt:null}})),nvClosureArchive({...raw(),coverage:{incidents:{source,unavailable:true,unscopedRejected:0}}}),{...feed,groups:[...feed.groups,feed.groups.find(g=>g.route==='I-580')]}]){
  const got=screen(south,fixture);assert.equal(got.state,'unverified');assert.equal(got.withhold,true);
 }
 const wrong=nvClosureArchive(raw([event({source:'https://example.com/wrong'})]));
 assert.equal(screen(south,wrong).withhold,true);
 const other=nvClosureArchive(raw([event({route:'SR-207'})]));
 assert.equal(screen(south,other).withhold,false);
 const ramp=nvClosureArchive(raw([event({ramp:true}),event({id:'18',source:'https://www.nvroads.com/map#Closures-18',vehicleOnly:true})]));
 assert.equal(screen(south,ramp).items.length,0);
});
test('stale prior, conflicting or malformed closure timing and unknown directions stay uncertain; no implied reopening',()=>{
 for(const overrides of [{stale:true},{passageUnverified:true},{direction:'Unknown'},{direction:'Westbound'},{observedAt:'invalid'},{starts:'invalid'},{starts:iso(now-hour),scheduled:true},{ends:iso(now-hour)}]){
  const result=screen(south,nvClosureArchive(raw([event(overrides)])));
  assert.equal(result.items[0].state,'unverified',JSON.stringify(overrides));assert.equal(result.withhold,true);
 }
 const changed=event({fullClosure:false,issueConflict:{prior:{fullClosure:false,direction:'Northbound'},conflicting:{...event(),direction:'Southbound'}}});
 const sameIssue=screen(south,nvClosureArchive(raw([changed])));
 assert.equal(sameIssue.items[0].state,'unverified');assert.equal(sameIssue.withhold,true);
 const duplicates=screen(south,nvClosureArchive(raw([event(),event({starts:iso(now+3*hour)})])));
 assert.ok(duplicates.items.every(i=>i.state==='unverified'));assert.equal(duplicates.withhold,true);
 const prior=screen(south,nvClosureArchive(raw([] ,{'I-580':{previousIncidents:[event()]}})));
 assert.equal(prior.items[0].state,'unverified');assert.equal(prior.withhold,true);
 const active=screen(south,nvClosureArchive(raw([event({starts:iso(now-hour),ends:null,scheduled:false})])));
 assert.equal(active.items[0].state,'active');assert.equal(active.withhold,true);
});
test('border-crossing and mixed-state routes require their actual Nevada road group as well as California district scope',()=>{
 for(const [route,group] of [[stormRoutes['80'],'I-80'],[stormRoutes['50'],'US-50'],[stormPairRoute('Kings Beach','Crystal Bay').route,'SR-28'],[stormPairRoute('Crystal Bay','Kings Beach').route,'SR-28']]){
  const ctx=stormCombinedClosureContext(route,'east',ca,null,now);
  assert.ok(ctx.nevada.some(g=>g.road===group));assert.equal(ctx.complete,false);
  const good=stormCombinedClosureContext(route,'east',ca,nvClosureArchive(raw()),now);
  assert.equal(good.complete,true);assert.equal(stormCombinedClosureContext(route,'east',null,nvClosureArchive(raw()),now).complete,false);
 }
});
test('a verified weather comparison and current road restrictions cannot override a missing or overlapping Nevada closure-list receipt for background alerts',()=>{
 const w={route:'pair:Reno|Carson City',direction:'east',duration:60,horizon:6,expires:now+6*hour};
 const pts=south.names.map(point),rows=[{road:'nv:I-580',status:'report',observed:iso(now),nvTripCheck:{incidentsAt:iso(now),oldestPoint:iso(now),directions:['south']}}];
 const read=nevadaClosures=>stormTripSnapshot(w,{'storm-trip':{points:pts,nevadaClosures},roads:rows},now);
 const next=read(nvClosureArchive(raw()));assert.equal(next.eligible,true);assert.equal(next.roadsVerified,true);assert.ok(stormTripChange(w,{eligible:false},next,now));
 for(const feed of [null,nvClosureArchive(raw([event({starts:iso(now+minute),ends:iso(now+12*hour)})]))]){
  const got=read(feed);assert.equal(got.eligible,false);assert.equal(got.roadsVerified,true);assert.equal(stormTripChange(w,{eligible:false},got,now),null);
 }
});
test('the scheduled archive preserves the event-list receipt separately from unavailable Nevada restrictions; failed new receipt cannot inherit old coverage',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const DB=database(),receipt=nvClosureArchive(raw([event()]));
 const report=nevadaClosures=>({roads:[{id:'80',status:'clear',report:'No traffic restrictions',source:'https://roads.dot.ca.gov/',fetchedAt:iso(now)},{id:'nv:I-580',status:'unavailable'}],nevadaClosures});
 await runMonitor({DB},async()=>report(receipt));
 const first=await roadSnapshots({DB});assert.deepEqual(first.nevadaClosures,receipt);assert.equal(screen(south,first.nevadaClosures).withhold,true);
 DB.sql.exec("UPDATE monitor_runs SET started='2026-01-01T00:00:00Z'");
 await runMonitor({DB},async()=>report(null));
 const second=await roadSnapshots({DB});assert.equal(second.nevadaClosures,null);assert.equal(screen(south,second.nevadaClosures).state,'unverified');
});
