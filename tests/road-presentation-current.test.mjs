import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {parsePavement} from '../worker/observations.js';
const now='2027-01-02T07:30:00.000Z';
const at=ms=>new Date(Date.parse(now)+ms).toISOString();
const row={key:'rwis:CD043',name:'Riverton Barn',lat:38.7738,lon:-120.471,observedAt:at(-1000),conditions:['Wet'],surfaceF:[34.9],airF:33,stale:false,unavailable:false};
const data={retrievedAt:now,districts:[{district:3,count:1}],points:[row]};
async function harness(){const p=page({now});await p.settle();p.run('window.tahoePublicCopy=true;window.navigator={onLine:true};geoMap.pavement='+JSON.stringify(data)+';geoMap.pavementFailed=false;geoMap.pavementPending=false;geoMap.pavementNeedsRefresh=false');return p;}
function agree(p,current){p.run('renderPavementEvidence();renderSourceFreshness()');assert.match(p.elements.get('pavementEvidence').innerHTML,new RegExp(current+' of 1 known or listed'));assert.match(p.elements.get('sourceFreshness').innerHTML,new RegExp(current+'/1 pavement stations current'));assert.equal(p.run('buildGeoRecords().find(r=>r.kind==="pavement").known'),!!current);}
test('direct pavement map, detailed panel and source count agree on clocks, failed hardware, incomplete service and malformed status',async()=>{
 const p=await harness();agree(p,1);
 for(const invalid of [{observedAt:at(1)},{hardwareFault:true},{hardwareState:{status:'fault'}},{hardwareContinuityUnknown:true},{serviceState:'conflict'},{unavailable:true},{reason:'source disagreement'},{conditions:['Wet','Not reported']},{conditions:'Wet'},{conditions:[]}]){
  p.run('geoMap.pavement.points[0]='+JSON.stringify({...row,...invalid}));agree(p,0);
 }
 p.run('geoMap.pavement='+JSON.stringify({...data,retrievedAt:at(1)}));agree(p,0);
 p.run('geoMap.pavement='+JSON.stringify({...data,retrievedAt:at(-2000)}));agree(p,0);
 p.run('geoMap.pavement='+JSON.stringify(data)+';geoMap.pavementPending=true');agree(p,0);
 p.run('geoMap.pavementPending=false;geoMap.pavementFailed=true');agree(p,0);
 p.run('geoMap.pavementFailed=false;geoMap.pavementNeedsRefresh=true');agree(p,0);
 p.run('geoMap.pavementNeedsRefresh=false');agree(p,1);
 p.clock.now+=1800001;agree(p,0);
});
test('offline and reconnect suppress active pavement immediately; old in-flight reply is ignored and newer receipt restores coverage',async()=>{
 const p=await harness();p.run('state.view="sources"');agree(p,1);
 const pending=p.run('refreshPavement(()=>new Promise(resolve=>window.completeOld=resolve))');
 agree(p,0);p.run('window.navigator.onLine=false;noteOffline()');
 assert.match(p.elements.get('pavementEvidence').innerHTML,/Offline or reconnecting/);agree(p,0);
 p.run('window.navigator.onLine=true;window.completeOld(Response.json('+JSON.stringify(data)+'))');await pending;agree(p,0);
 assert.equal(p.run('geoMap.pavementNeedsRefresh'),true);
 await p.run('refreshPavement(async()=>Response.json('+JSON.stringify(data)+'))');agree(p,0);
 p.run('wasOffline=false');agree(p,1);
});
test('supplemental publisher measurements require own successful, non-future check clock and current parent receipt',async()=>{
 const p=await harness();const receipt={state:'report-read',checkedAt:now};
 const mirror={unavailable:false,checks:[receipt],rows:[{...row,reason:'quality flag unavailable',samples:[{surfaceF:35.1,condition:'Wet'}]}]};
 const madis={unavailable:false,checks:[receipt],rows:[{...row,reason:'temperature only; hardware status not confirmed',probes:[{sensor:1,surfaceF:38.7}]}]};
 const markup=d=>p.run('mirrorMarkup('+JSON.stringify(d)+',false)+madisPavementMarkup('+JSON.stringify(d)+',false)');
 const sample={...data,currentMirror:mirror,madis};assert.match(markup(sample),/35.1°F/);assert.match(markup(sample),/38.7°F/);
 for(const invalid of [{unavailable:true},{checks:[]},{checks:[{...receipt,checkedAt:at(1)}]},{checks:[{...receipt,checkedAt:at(-2000)}]},{checks:[{...receipt,state:'source-unavailable'}]}])assert.doesNotMatch(markup({...data,currentMirror:{...mirror,...invalid},madis:{...madis,...invalid}}),/35.1°F|38.7°F/);
 assert.doesNotMatch(markup({...sample,retrievedAt:at(1)}),/35.1°F|38.7°F/);p.run('window.navigator.onLine=false');assert.doesNotMatch(markup(sample),/35.1°F|38.7°F/);
});
test('all seven Nevada road groups including SR-88 road and roadside weather are not counted through outages, ambiguous groups or future data',async()=>{
 const p=await harness();const routes=plain(p.run('Object.keys(nvCorridors)'));const group=route=>({route,segments:[{id:route,status:'Dry',observedAt:now,stale:false}],incidents:[],incidentsAt:now,weatherCoverage:{unavailable:false},stations:[{name:route,observedAt:now,airF:30,stale:false}]});
 const nv={retrievedAt:now,groups:routes.map(group),approach88:group('SR-88'),coverage:{weather:{unavailable:false},incidents:{unavailable:false}}};
 const show=d=>{p.run('supplementalState.nevada={data:'+JSON.stringify(d)+'};renderSourceFreshness()');return p.elements.get('sourceFreshness').innerHTML.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')};
 assert.match(show(nv),/7\/7 roadside stations current/);assert.match(show(nv),/7\/7 latest-listed segment records recently updated/);
 const unavailable=structuredClone(nv);unavailable.groups[0].weatherCoverage.unavailable=true;assert.match(show(unavailable),/6\/7 roadside stations current/);
 assert.doesNotMatch(p.run('nvEvidenceMarkup(supplementalState.nevada.data.groups[0],false)'),/Air 30°F/);
 const duplicate=structuredClone(nv);duplicate.groups.push(duplicate.groups[0]);assert.match(show(duplicate),/6\/6 roadside stations current · Unknown for I-80/);assert.match(show(duplicate),/Traffic list unverified/);
 assert.match(show({...nv,retrievedAt:at(1)}),/Weather feed unverified/);p.run('window.navigator.onLine=false');assert.match(show(nv),/0\/7 latest-listed segment records recently updated/);assert.match(show(nv),/Weather feed unverified/);
});

test('worker withholds even a less-than-one-minute future direct pavement report',()=>{
 const station={rwis:{index:1,inService:'true',location:{locationName:'Riverton Barn',route:'US-50',latitude:'38.7738',longitude:'-120.471'},recordTimestamp:{recordDate:'2027-01-01',recordTime:'23:30:30'},rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essPavementSensorError:'2',essSurfaceStatus:'5'}}]}}}};
 const future=parsePavement({data:[station]},Date.parse(now))[0];assert.ok(future);assert.equal(future.unavailable,true);assert.equal(future.stale,true);assert.deepEqual(future.conditions,[]);
 const current=parsePavement({data:[station]},Date.parse(at(30000)))[0];assert.equal(current.unavailable,false);assert.deepEqual(current.conditions,['Wet']);
});

test('IEM browser denial survives a replacement snapshot and prevents a second endpoint read even during reconnect',async()=>{
 const p=await harness();p.run('window.tahoePublicCopy=false;window.alt='+JSON.stringify({...data,backup:{unavailable:true},currentMirror:{unavailable:true}})+';window.reads=0');
 const pending=p.run('recoverStationArchive(window.alt,()=>new Promise(resolve=>{window.reads++;window.iec=resolve}))');
 p.run('window.navigator.onLine=false;noteOffline();window.iec(new Response("",{status:403,headers:{"Retry-After":"3600"}}))');await pending;
 p.run('window.navigator.onLine=true;wasOffline=false;window.alt='+JSON.stringify({...data,backup:{unavailable:true},currentMirror:{unavailable:true}}));
 await p.run('recoverCurrentMirror(window.alt,async()=>{window.reads++;return new Response("",{status:503})})');assert.equal(p.run('window.reads'),1);
 assert.equal(p.run('browserIemPause.httpStatus'),403);assert.equal(p.run('browserIemPause.retryAt'),at(3600000));
 p.clock.now+=3600000;p.run('window.alt.retrievedAt=new Date(Date.now()).toISOString()');await p.run('recoverCurrentMirror(window.alt,async()=>{window.reads++;return new Response("",{status:503})})');assert.equal(p.run('window.reads'),2);
});
