import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTravelTimes,fetchTravelTimes,compareTravelTimes,reconcileTravelTimes,fetchReconciledTravelTimes} from '../worker/travel-times.js';
import {captureResortHour,latestResortHour} from '../worker/ski-day.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T17:10:00Z');
const time=t=>new Date(t).toISOString();
function record({id='62-313344-313000-WATT',at=now,recorded=at,issued=at,direction='West',minutes='12',alias,route='US-50',endRoute=route,endCounty='Sacramento',endLat='38.55',endLon='-121.40',endDistrict='3',endDirection=direction}={}){
 const endpoint=(p,n,lat,lon,rd,county,district,dir)=>({[p+'District']:district,[p+'LocationName']:n,[p+'Latitude']:lat,[p+'Longitude']:lon,[p+'Direction']:dir,[p+'County']:county,[p+'Route']:rd});
 return {tt:{index:id,recordTimestamp:{recordEpoch:String(recorded/1000)},location:{trafficFlowDirection:direction,begin:endpoint('begin','SB Prairie City','38.65','-121.15',route,'Sacramento','3',direction),end:endpoint('end','NB Watt Ave.',endLat,endLon,endRoute,endCounty,endDistrict,endDirection)},traveltime:{traveltimeTimestamp:{traveltimeEpoch:String(issued/1000)},calculatedTraveltime:minutes,...(alias===undefined?{}:{routeTravelTime:alias})}}};
}
const parse=(...data)=>parseTravelTimes({data},now);
test('only exact geographically scoped directed official durations are reported; separate clocks',()=>{
 const d=parse(record(),record({id:'outside',endCounty:'Contra Costa'}),record({id:'cross',endRoute:'I-80'}),record({id:'wrong district',endDistrict:'4'}),record({id:'wrong direction',endDirection:'East'}),record({id:'bad location',endLat:'37.477783'}));
 assert.equal(d.rows.length,1);assert.equal(d.rows[0].minutes,12);assert.equal(d.rows[0].scope,'return');assert.equal(d.rows[0].direction,'West');assert.equal(d.rows[0].issuedAt,time(now));assert.equal(d.state,'partial');
});
test('old source records, contradictory aliases, inconsistent clocks and same-issue conflicting values cannot supply an ETA',()=>{
 const d=parse(record({id:'old',at:Date.parse('2019-12-16T18:32:42Z')}),record({id:'alias',alias:'22'}),record({id:'future',at:now+600000}),record({id:'stale record',recorded:now-3600000}),record({id:'dup'}),record({id:'dup',minutes:'35'}),record({id:'dup'}));
 assert.equal(d.currentRows,0);assert.equal(d.rows[0].state,'stale');assert.equal(d.rows[4].state,'disputed');assert.ok(d.rows.every(r=>r.minutes===null));
 assert.equal(parse(record({minutes:'Not Reported',alias:'14'})).rows[0].minutes,14);
});
test('only identical segments and fresh reported issues at their respective checks compare',()=>{
 const earlier=parseTravelTimes({data:[record({at:now-3600000})]},now-3600000);
 const current=parse(record({minutes:'20'}));
 const cmp=compareTravelTimes(current,earlier);assert.equal(cmp.state,'compared');assert.equal(cmp.rows[0].state,'material');assert.equal(cmp.rows[0].delta,8);
 assert.equal(compareTravelTimes(parse(record({id:'different'})),earlier).state,'unverified');
 const dispute=compareTravelTimes(current,parse(record()));assert.equal(dispute.rows[0].state,'disputed');assert.equal(reconcileTravelTimes(current,dispute).rows[0].minutes,null);
 assert.equal(compareTravelTimes(parse(record()),parseTravelTimes({data:[record({at:now+60000})]},now+60000)).rows[0].state,'older-issue');
});
test('upstream failure remains unavailable and hourly archive checks one source without changing subscriber reports',async()=>{
 const failed=await fetchTravelTimes(async()=>{throw Error('unavailable')},now,()=>now);
 assert.equal(failed.state,'unavailable');
 const db=database();let reads=0;const load=()=>({reports:[]});
 const result=await captureResortHour(db,load,load,now,()=>now,null,null,null,null,null,()=>{reads++;return parse(record())});
 assert.equal(reads,1);assert.equal(result.travelTimes.currentRows,1);
 assert.equal(result.travelTimeComparison.state,'unverified');
 assert.equal((await latestResortHour(db)).travelTimes.rows[0].minutes,12);
 assert.equal((await captureResortHour(db,load,load,now,()=>now,null,null,null,null,null,()=>{reads++})).state,'already-recorded');assert.equal(reads,1);
});
test('skier UI displays current segment only; stale publication includes year with no stale time or blanket clearance',async()=>{
 const p=page({now:time(now)});await p.settle();
 const stale=parse(record({at:Date.parse('2019-12-16T18:32:42Z'),minutes:'72'}));
 const render=(d,scope='return',at=now)=>p.run('travelTimeMarkup('+JSON.stringify(d)+','+JSON.stringify(scope)+','+at+')');
 assert.match(render(stale),/No current travel duration verified/);
 assert.match(render(stale),/Dec 16, 2019/);assert.doesNotMatch(render(stale),/72 min/);
 const d=parse(record());assert.match(render(d),/US-50 West · 12 min/);assert.match(render(d),/not a full-route ETA/);
 assert.doesNotMatch(render(d,'mountain'),/12 min/);assert.doesNotMatch(render(d,'return',now+16*60000),/12 min/);
});
test('built worker keeps separate official duration coverage when all lane closure sources fail',async()=>{
 const {execFileSync}=await import('node:child_process');
 execFileSync(process.execPath,['build.mjs']);
 const {default:worker}=await import('../dist/server/index.js?travel-times-bundle');
 const before=globalThis.fetch;let reads=0;
 try{
  globalThis.fetch=async url=>{
   if(String(url).includes('/tt/ttStatusD03.json')){reads++;return Response.json({data:[record({at:Math.floor(Date.now()/1000)*1000})]})}
   if(String(url).includes('/lcs/'))return new Response('Service unavailable',{status:503});
   throw Error('Unexpected source');
  };
  const response=await worker.fetch(new Request('https://site.test/api/lane-closures'),{});
  assert.equal(response.status,200);const d=await response.json();
  assert.equal(reads,1);assert.equal(d.travelTimes.rows[0].minutes,12);assert.ok(d.districts.every(v=>!v.current));
 }finally{globalThis.fetch=before}
});

test('shared foreground and unattended travel-time loader quarantines adjacent same-issue disputes and rollbacks',async()=>{
 const prior=parse(record()),read=async()=>({data:[record({minutes:'20'})]});let reads=0,archives=0;
 const fetch=()=>fetchReconciledTravelTimes(async()=>{reads++;return read()},async()=>{archives++;return prior},now,()=>now);
 const foreground=await fetch(),background=await fetch();
 assert.equal(reads,2);assert.equal(archives,2);assert.deepEqual(background,foreground);assert.equal(background.currentRows,0);assert.equal(background.rows[0].state,'disputed');assert.equal(background.rows[0].minutes,null);
 const rollback=await fetchReconciledTravelTimes(async()=>({data:[record({at:now-60000})]}),async()=>prior,now,()=>now);
 assert.equal(rollback.rows[0].state,'older-issue');assert.equal(rollback.rows[0].minutes,null);
 const recovery=await fetchReconciledTravelTimes(async()=>({data:[record({at:now+60000,minutes:'20'})]}),async()=>background,now+60000,()=>now+60000);
 assert.equal(recovery.rows[0].state,'reported');assert.equal(recovery.rows[0].minutes,20);
});

test('travel-time details preserve stale segment identities and both clocks, without showing their duration as current',async()=>{
 const p=page({now:time(now)});await p.settle();
 const old=Date.parse('2019-12-16T18:32:42Z');
 const d=parse(record(),record({id:'old-east',direction:'East',at:old,minutes:'72'}),record({id:'dispute-east',direction:'East',minutes:'18'}),record({id:'dispute-east',direction:'East',minutes:'25'}));
 const render=(feed=d,comparison=null,current=true)=>p.run('travelTimeMarkup('+JSON.stringify(feed)+',"return",'+now+','+JSON.stringify(comparison)+','+current+')');
 const html=render();
 assert.match(html,/1\/3 current selected segments/);
 assert.match(html,/US-50 West · 12 min/);
 assert.match(html,/Issued Dec 31, 2026.*record Dec 31, 2026/);
 assert.match(html,/2 scoped segments stale or unverified/);
 assert.match(html,/US-50 East<\/strong>.*SB Prairie City.*NB Watt Ave\..*Stale or unverified publication\/record clock.*Dec 16, 2019/);
 assert.match(html,/Conflicting same-issue durations/);
 assert.doesNotMatch(html,/72 min|18 min|25 min/);
 const prior=render(d,null,false);
 assert.match(prior,/No current travel duration verified.*Previous check/);
 assert.match(prior,/US-50 West<\/strong>.*Previous source check · current duration unknown/);
 assert.doesNotMatch(prior,/12 min|72 min|18 min|25 min/);
 const fresh=parse(record()),conflicted=compareTravelTimes(fresh,parse(record({minutes:'20'})));
 assert.match(render(fresh,conflicted),/Conflicting same-issue durations/);
 assert.doesNotMatch(render(fresh,conflicted),/12 min/);
 const bad={...fresh,rows:[{...fresh.rows[0],issuedAt:time(now+60000),recordedAt:time(now-120000)}]};
 assert.match(render(bad),/Publication\/record clocks inconsistent/);
 assert.doesNotMatch(render(bad),/12 min/);
 assert.match(render({state:'unavailable',rows:[]}),/No scoped segment records returned · coverage unknown/);
});
