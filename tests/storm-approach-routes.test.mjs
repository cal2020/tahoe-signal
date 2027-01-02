import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {database} from './database.mjs';
import {runMonitor,roadSnapshots} from '../worker/monitor.js';
import {nvClosureArchive} from '../worker/nevada-closure-receipt.js';
import {fetchReturnWeather} from '../worker/pass-weather.js';
import {stormPairRoute,stormEndpointNames,stormWatchRoute,stormApproach88Roads,stormRoadsVerified,stormClosureContext,stormCombinedClosureContext,stormClosureScreen,stormRouteScreen,stormTripSnapshot,stormTripChange,stormWindowEligible} from '../worker/storm-trip-monitor.js';
const now=Date.parse('2027-01-02T14:00:00Z'),minute=60000,hour=60*minute,iso=t=>new Date(t).toISOString();
const kings=['Kingsbury Grade (US-50)','Daggett Pass','SR-207 Kingsbury','Kingsbury Grade (SR-206)'];
const approach=['Meyers','Luther Pass','Picketts Junction','Woodfords','SR-88 state line','Minden (US-395)'];
const routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const ca={retrievedAt:iso(now),rows:[],districts:[3,10].map(district=>({district,current:true,issuedAt:iso(now),unknown:0}))};
const nv=(events=[])=>{const groups=routes.map(route=>({route,incidentsAt:iso(now),incidents:events.filter(i=>i.route===route),incidentInventoryRejected:0}));return nvClosureArchive({retrievedAt:iso(now),groups:groups.slice(0,-1),approach88:groups.at(-1),coverage:{incidents:{source:'https://www.nvroads.com/list/events/traffic',unavailable:false,unscopedRejected:0}}})};
const event=(route,direction)=>({id:'827',route,direction,location:route==='SR-88'?'US-395':'SR-206',fullClosure:true,observedAt:iso(now),starts:iso(now+30*minute),ends:iso(now+4*hour),scheduled:true,source:'https://www.nvroads.com/map#Closures-827'});
const point=name=>({name,issuedAt:iso(now),gridIssuedAt:iso(now),roadElevationFt:null,gridElevationDifferenceFt:null,elevationFt:4500,warnings:[],hours:Array.from({length:36},(_,i)=>({start:now-hour+i*hour,end:now+i*hour,forecast:'Cloudy',temperatureF:48,precipChance:5,gustMph:12,snowLevelFt:10000,daylight:true}))});
const receipt=(at=now)=>({checkedAt:iso(at),status:'report',restrictionsVerified:true,incidentsVerified:true,comparison:'unchanged',nvTripCheck:{directions:['north'],incidentsAt:iso(at),oldestPoint:iso(at)}});
test('W04: the two Nevada approach corridors use exact named reference endpoints and a direction for every state-specific leg; no local highway shortcut',()=>{
 const p=page({now:iso(now)});
 assert.equal(p.run('stormPairRoute.toString()'),stormPairRoute.toString());
 assert.deepEqual(plain(p.run('stormEndpointNames')),stormEndpointNames);
 assert.equal(stormEndpointNames.length,37);
 for(const [names,dirs,back,expected] of [[kings,['east'],['west'],['nv:SR-207']],[approach,['south','east','north'],['south','west','north'],['89','88','nv:SR-88']]]){
  const r=stormPairRoute(names[0],names.at(-1)).route,rev=stormPairRoute(names.at(-1),names[0]).route;
  assert.deepEqual(r.names,names);assert.deepEqual(rev.names,[...names].reverse());
  assert.deepEqual(r.legs.map(l=>l[2]),dirs);assert.deepEqual(rev.legs.map(l=>l[2]),back);
  assert.deepEqual(r.legs.map(l=>l[0]==='nv'?'nv:'+l[4].nv:l[0]),expected);
  assert.deepEqual(plain(p.run('stormPairRoute('+JSON.stringify(names[0])+','+JSON.stringify(names.at(-1))+').route')),JSON.parse(JSON.stringify(r)));
  assert.deepEqual(stormWatchRoute('pair:'+names[0]+'|'+names.at(-1),'east'),r);
 }
 const r=stormPairRoute(kings.at(-1),approach.at(-1)).route;
 assert.ok(r.names.includes(kings[0]));assert.ok(r.names.includes('Meyers'));assert.ok(r.names.includes('SR-88 state line'));
 assert.equal(r.legs.some(l=>l[1]==='SR-206'||l[1]==='US-395'),false);
});
test('W04: measured geometry fixes nine identical route and weather reference coordinates; no pass road elevation inferred',async()=>{
 const points=[["Kingsbury Grade (US-50)",38.967689,-119.936352,"kingsbury"],["Daggett Pass",38.976522,-119.888738,"kingsbury"],["SR-207 Kingsbury",38.9608,-119.846901,"kingsbury"],["Kingsbury Grade (SR-206)",38.928562,-119.839054,"kingsbury"],["Luther Pass",38.7871,-119.9428,"approach88"],["Picketts Junction",38.7794,-119.9191,"approach88"],["Woodfords",38.773676,-119.827173,"approach88"],["SR-88 state line",38.847162,-119.779019,"approach88"],["Minden (US-395)",38.961072,-119.778603,"approach88"]];
 const p=page({now:iso(now)});
 for(const group of ['kingsbury','approach88']){
  const raw=await fetchReturnWeather(async()=>null,group,now);
  assert.deepEqual(raw.points.map(x=>[x.name,x.lat,x.lon,group]),points.filter(x=>x[3]===group));
  for(const x of raw.points){assert.equal(x.roadElevationFt,undefined);assert.equal(x.unavailable,true);assert.deepEqual(plain(p.run('stormRouteLocations['+JSON.stringify(x.name)+'].coords')),[x.lat,x.lon]);}
 }
 for(const names of [kings,approach]){
  const r=stormPairRoute(names[0],names.at(-1)).route,ctx=stormCombinedClosureContext(r,'east',ca,nv(),now);
  const result=stormRouteScreen(r,r.names.map(point),now+hour,60,'east',now,ctx);
  assert.equal(result.passTiming.kind,'unknown');assert.equal(stormWindowEligible(result,6),false);
 }
});
test('W04/D08: independent California district coverage and directional Nevada full-closure screen gate the exact new corridor',()=>{
 const r=stormPairRoute(approach[0],approach.at(-1)).route;
 const reverse=stormPairRoute(approach.at(-1),approach[0]).route;
 assert.deepEqual(stormClosureContext(r,'east',ca,now).districts.map(x=>x.id),[3,10]);
 assert.equal(stormClosureContext(r,'east',{...ca,districts:ca.districts.slice(0,1)},now).complete,false);
 const one=stormPairRoute('Meyers','Picketts Junction').route;
 assert.deepEqual(stormClosureContext(one,'east',ca,now).districts.map(x=>x.id),[3,10]);
 for(const [forward,back,key,d] of [[r,reverse,'SR-88','north'],[stormPairRoute(kings[0],kings.at(-1)).route,stormPairRoute(kings.at(-1),kings[0]).route,'SR-207','east']]){
  const feed=nv([event(key,d)]);
  const screen=(route,nvFeed)=>stormClosureScreen(stormCombinedClosureContext(route,'east',ca,nvFeed,now),now+hour,120);
  assert.equal(screen(forward,feed).withhold,true);assert.equal(screen(back,feed).withhold,false);assert.equal(screen(forward,null).withhold,true);
 }
});
test('W08/W09: Nevada SR-88 has a separate foreground and background receipt; only a fresh compared direction can gate an alert',()=>{
 const p=page({now:iso(now)}),local=stormPairRoute('SR-88 state line','Minden (US-395)').route,rev=stormPairRoute('Minden (US-395)','SR-88 state line').route;
 assert.equal(p.run('stormApproach88Roads.toString()'),stormApproach88Roads.toString());
 assert.equal(stormRoadsVerified(local,'east',stormApproach88Roads([],receipt()),now),true);
 assert.equal(stormRoadsVerified(rev,'east',stormApproach88Roads([],receipt()),now),false);
 for(const invalid of [null,receipt(now-11*minute),{...receipt(),comparison:'conflict'},{...receipt(),restrictionsVerified:false},{...receipt(),incidentsVerified:false},{...receipt(),nvTripCheck:{...receipt().nvTripCheck,directions:[]}}])assert.equal(stormRoadsVerified(local,'east',stormApproach88Roads([],invalid),now),false);
 assert.equal(stormRoadsVerified(local,'east',stormApproach88Roads([{road:'nv:SR-88',status:'report',observed:iso(now),nvTripCheck:receipt().nvTripCheck}],receipt()),now),false);
 const w={route:'pair:SR-88 state line|Minden (US-395)',direction:'east',duration:60,horizon:6,expires:now+6*hour},rows=local.names.map(point);
 const snapshot=approach88=>stormTripSnapshot(w,{'storm-trip':{points:rows,nevadaClosures:nv(),approach88},roads:[]},now);
 const next=snapshot(receipt());assert.equal(next.eligible,true);assert.equal(next.roadsVerified,true);assert.ok(stormTripChange(w,{eligible:false},next,now));
 const missing=snapshot(null);assert.equal(missing.roadsVerified,false);assert.equal(stormTripChange(w,{eligible:false},missing,now),null);
});
test('Nevada SR-88 road details read the separate approach inventory and do not misassign the California SR-88 group',()=>{
 const p=page({now:iso(now)});
 const result=plain(p.run(`(()=>{
  const stamp=new Date(Date.now()).toISOString();
  const row={segment:'From California border to US-395',direction:'North',status:'Chains Required',observedAt:stamp,sourceStale:false};
  supplementalState.nevada={data:{retrievedAt:stamp,groups:[],approach88:{route:'SR-88',segments:[row],incidents:[],incidentsAt:stamp}}};
  const r=stormPairRoute('SR-88 state line','Minden (US-395)').route,back=stormPairRoute('Minden (US-395)','SR-88 state line').route;
  return {front:stormJourneyRoadMarkup(r,'east'),back:stormJourneyRoadMarkup(back,'east'),headline:stormJourneyHeadline(r,'east'),partial:stormNvTripScope({nv:'SR-207',from:'Daggett Pass',to:'Kingsbury Grade (SR-206)'},'From US-50 to Dagget Pass Chain-Up Area',true)};
 })()`));
 assert.match(result.front,/NV-88/);assert.match(result.front,/Chains Required/i);assert.doesNotMatch(result.back,/Chains Required/i);assert.match(result.headline,/NV-88/);assert.equal(result.partial,'unknown');
});
test('scheduled SR-88 archive preserves only a compared restriction receipt and replaces it when the expected source is missing',async t=>{
 t.mock.timers.enable({apis:['Date'],now});const DB=database();
 const read=()=>roadSnapshots({DB}),run=async at=>runMonitor({DB},async()=>({roads:[{id:'80',status:'clear',report:'No traffic restrictions',source:'https://roads.dot.ca.gov/',fetchedAt:iso(at)}],approach88Expected:true,coverage:{approach88:{...receipt(at),report:'No traffic restrictions',segments:[['one',iso(at),'North · From California border to US-395']],incidentsAt:iso(at),incidentTimes:{}}}}));
 await run(now);assert.equal((await read()).approach88.comparison,'unverified');
 t.mock.timers.setTime(now+minute);await run(now+minute);
 const second=(await read()).approach88;assert.equal(second.comparison,'unchanged');assert.deepEqual(second.nvTripCheck.directions,['north']);
 t.mock.timers.setTime(now+2*minute);await runMonitor({DB},async()=>({roads:[{id:'80',status:'clear',report:'No traffic restrictions',source:'https://roads.dot.ca.gov/',fetchedAt:iso(now+2*minute)}],approach88Expected:true,coverage:{}}));
 assert.equal((await read()).approach88,null);DB.sql.close();
});
