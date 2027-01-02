import {datedBulletin} from './caltrans-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import worker from '../dist/server/index.js';

const html=readFileSync('app.html','utf8'),line=prefix=>html.split('\n').find(value=>value.startsWith(prefix));
const roadIds=['80','50','88','89','267','28'];
const resortIds=['heavenly','kirkwood','palisades','northstar'];
const liftReports=()=>[...resortIds,'alpine','rose'].map(id=>({id,lifts:[{id:'1',name:'Lift',status:'Open'}],issuedAt:new Date().toISOString(),observedAt:new Date().toISOString()}));
const roads=()=>roadIds.map(id=>({id,status:'clear',report:'Verified '+id,source:'https://roads.dot.ca.gov/?roadnumber='+id,fetchedAt:new Date().toISOString()}));
const resort=id=>({id,name:id,lifts:{open:1,total:1,holds:0,lifts:[{id:'1',name:'Lift',status:'Open'}]},liftStale:false,liftObservedAt:new Date().toISOString(),posts:[]});
const weatherFixture=()=>{const now=Date.now(),iso=t=>new Date(t).toISOString();return {updated:iso(now-600000),retrievedAt:iso(now),periods:[{name:'Tonight',startTime:iso(now-60000),endTime:iso(now+3600000),temperature:27,temperatureUnit:'F',shortForecast:'Clear'}]}};
const camera={location:{route:'I-80',locationName:'Donner'},imageData:{static:{currentImageURL:'https://cwwp2.dot.ca.gov/donner.jpg'}}};
function deferred(){let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve}}
function controller(overrides={}){
 const nodes=new Map(),requests=[],signals=[],notices=[],buttons={refresh:[makeNode('Refresh feeds'),makeNode('Refresh live reports')],cameras:[makeNode('Refresh cameras')],resorts:[makeNode('Refresh mountain reports')]};
 const state={roads:[],liveRoads:[],history:[],rules:[],resortFeeds:[],resortLoadState:'loading',cameras:[],camFilter:'all'};
 function makeNode(textContent=''){return {textContent,innerHTML:'',disabled:false,dataset:{},attributes:{},setAttribute(key,value){this.attributes[key]=value}}}
 const node=id=>{if(!nodes.has(id))nodes.set(id,makeNode());return nodes.get(id)};
 const defaults={ '/api/monitor/latest':()=>({latest:[],lastRun:{finished:new Date().toISOString(),status:'ok'}}),'/api/lift-terrain':()=>({reports:liftReports()}),'/api/incidents':()=>({incidents:[],coverage:['TKCC','SACC','GGCC','STCC'].map(center=>({center,status:'ok'})),retrievedAt:new Date().toISOString()}),'/api/roads':()=>({roads:roads(),retrievedAt:new Date().toISOString()}),'/api/weather':weatherFixture,'/api/cameras':()=>({cameras:[camera]}),'/api/monitor/resorts':()=>({resorts:resortIds.map(resort),archiveAvailable:false})};
 const context=vm.createContext({state,ids:roadIds,labels:{clear:'Clear',closure:'Closure',chains:'Chains',advisory:'Advisory',report:'Report',unavailable:'Unavailable'},info:Object.fromEntries(roadIds.map(id=>[id,{label:id}])),document:{hidden:false,createElement:()=>makeNode()},window:{navigator:{onLine:true}},
  tsq:node,tsqa:selector=>buttons[selector.match(/^\[data-action="([^"]+)"\]$/)?.[1]]||[],
  renderLiftTerrain(){},trackAccess(){},renderMountainOperations(){},processLiftWatches(){},toast:value=>notices.push(value),loadMonitor:async()=>{},renderRoads(){node('#road-count').textContent=state.roads.filter(r=>r.fetchedAt).length},renderHistory(){},wxSkiRetainConflicts(){},normaliseEvent:e=>e,savedList:()=>[],save(){},
  mountainArt:()=>'<svg></svg>',followControl:()=>'',liftRows:()=>'',categoryReport:()=>'',time:()=> '9:00 PM',dateTime:value=>value||'Not supplied',icon:()=>'',
  setTimeout:()=>1,clearTimeout(){},URL,Response,Date,Array,Number,Object,String,Error,JSON,Math,
  AbortSignal:{timeout(ms){const controller=new AbortController();signals.push({ms,controller});return controller.signal}},
  fetch:async(url,options)=>{requests.push({url,options});const read=overrides[url]||defaults[url];if(!read)throw Error('Unexpected fetch '+url);const result=await read(options);if(result instanceof Error)throw result;return result instanceof Response?result:Response.json(result)}});
 const lifts=[line('const liftAreas='),line('const liftSources='),html.slice(html.indexOf('function operationRepairNote('),html.indexOf('function liftStamp(')),line('function liftStamp('),line('const liftView='),html.slice(html.indexOf('function kirkwoodRelayLiftConflicts('),html.indexOf('const liftClass=')),line('function liftOlder('),line('const liftUnknownCount='),html.slice(html.indexOf('async function loadLiftTerrain(){'),html.indexOf('function openLiftView('))].join('\n');
 vm.runInContext(lifts,context);
 const config=html.slice(html.indexOf('const resorts='),html.indexOf('\nlet state='));
 const resorts=html.slice(html.indexOf('function renderResorts(){'),html.indexOf('\nfunction normaliseEvent'));
 const refresh=html.slice(html.indexOf('let roadRetryTimer='),html.indexOf('\nfunction maybeRefreshRoads'));
 const latest=html.slice(html.indexOf('let latestRead=null;'),html.indexOf('// Device watches sample Nevada reports'));
 const feeds=html.slice(html.indexOf('function bulletinMissing('),html.indexOf('function roadDisplay('))+html.slice(html.indexOf('let weatherLoadPromise='),html.indexOf('\nfunction roadDetail'));
 vm.runInContext('let wasOffline=false;\n'+line('function stormTripConnectionReady(')+'\n'+line('function mapFresh(')+'\n'+['chpTypeLabel','chpDirectionLabel','chpPlaceLabel'].map(k=>line('const '+k+'=')).join('\n')+'\n'+line('const esc=')+'\n'+line('const wxLink=')+'\n'+config+'\n'+resorts+'\n'+latest+'\n'+refresh+'\n'+line('function forecastPeriodLabel(')+'\n'+html.slice(html.indexOf('function currentWeatherPeriods('),html.indexOf('function renderWeather('))+'\n'+line('function renderWeather(')+'\n'+feeds,context);
 return {context,state,node,requests,signals,notices,buttons,run:value=>vm.runInContext(value,context),async settled(){for(let n=0;n<3;n++)await new Promise(done=>setImmediate(done))}};
}

test('public refresh stays busy until an already-running highway read completes and performs only reads',async()=>{
 const wait=deferred(),h=controller({'/api/roads':()=>wait.promise});
 const initial=h.run('refresh()'),publicRead=h.run('refreshPublicFeeds()');let finished=false;publicRead.then(()=>finished=true);await h.settled();
 assert.equal(h.requests.filter(r=>r.url==='/api/roads').length,1);assert.equal(h.requests.filter(r=>r.url==='/api/incidents').length,1);assert.equal(h.requests.filter(r=>r.url==='/api/monitor/latest').length,1);assert.equal(finished,false);assert.ok(h.buttons.refresh.every(b=>b.disabled&&b.attributes['aria-busy']==='true'));assert.match(h.buttons.refresh[0].textContent,/Checking/);assert.match(h.notices[0],/Checking highway/);
 wait.resolve({roads:roads()});await Promise.all([initial,publicRead]);assert.ok(h.buttons.refresh.every(b=>!b.disabled&&b.attributes['aria-busy']==='false'));assert.match(h.notices.at(-1),/6\/6 highways; 6\/6 complete current lift reports; weather available; 1 camera entries/);assert.ok(h.requests.every(r=>!r.options?.method||r.options.method==='GET'));
});

test('CHP trip reports include incidents in both directions when no approach is selected',async()=>{
 const reportedAt=new Date().toISOString();
 const h=controller({'/api/incidents':()=>({retrievedAt:reportedAt,coverage:[{name:'Stockton',status:'unknown'}],incidents:[
  {id:'261228TK0049',road:'50',type:'SLIDE-Mud/Dirt/Rock',direction:'unknown',location:'Us50 / Johnson Pass Rd',scope:'mountain',reportedAt},
  {id:'261228GG0746',road:'80',type:'1183-Trfc Collision-Unkn Inj',direction:'WB',location:'I80 W / Cordelia Cvef Ofr',scope:'return',reportedAt},
  {id:'261228TK0003',road:'80',type:'1125-Traffic Hazard',direction:'EB',location:'I80 E / Blue Canyon',scope:'mountain',reportedAt}
 ]})});
 await h.run('refresh()');await h.settled();
 const mountain=h.node('#mountainIncidents').innerHTML,trip=h.node('#returnIncidents').innerHTML;
 assert.match(mountain,/Johnson Pass/);assert.match(mountain,/Blue Canyon/);assert.doesNotMatch(mountain,/Cordelia/);
 assert.match(trip,/Johnson Pass/);assert.match(trip,/Direction unknown/);assert.match(trip,/Cordelia/);assert.match(trip,/Blue Canyon/);assert.match(trip,/Both directions/);
 assert.match(mountain,/Incomplete coverage for Stockton/);
 assert.match(trip,/https:\/\/m\.chp\.ca\.gov\/incident\.aspx\?id=261228GG0746/);
});

test('public refresh completion reports partial and failed sources without claiming they updated',async()=>{
 const h=controller({'/api/roads':()=>({roads:roads().map((r,i)=>i?{...r,fetchedAt:undefined,status:'unavailable'}:r)}),'/api/weather':()=>new Error('NWS unavailable'),'/api/cameras':()=>({cameras:[]}),'/api/monitor/resorts':()=>new Error('Resorts unavailable'),'/api/lift-terrain':()=>new Error('Offline')});
 await h.run('refreshPublicFeeds()');const result=h.notices.at(-1);assert.match(result,/1\/6 highways; 0\/6 complete current lift reports; weather unavailable; camera directory unavailable/);assert.doesNotMatch(result,/updated|success/i);assert.equal(h.state.weather,null);assert.equal(h.state.cameraLoadState,'error');assert.ok(h.buttons.refresh.every(b=>!b.disabled));
});

test('a later highway retry remains part of the public refresh until it settles',async()=>{
 const weather=deferred(),retry=deferred();let reads=0;
 const h=controller({'/api/roads':()=>++reads===1?{roads:roads().map((r,i)=>i?{...r,fetchedAt:undefined,status:'unavailable'}:r)}:retry.promise,'/api/weather':()=>weather.promise});
 const group=h.run('refreshPublicFeeds()');let finished=false;group.then(()=>finished=true);await h.settled();
 const later=h.run('refresh()');await h.settled();weather.resolve(weatherFixture());await h.settled();
 assert.equal(h.state.busy,true);assert.equal(finished,false);assert.ok(h.buttons.refresh.every(button=>button.disabled));assert.ok(!h.notices.some(message=>message.startsWith('Source check:')));
 retry.resolve({roads:roads()});await Promise.all([later,group]);assert.ok(h.buttons.refresh.every(button=>!button.disabled));assert.match(h.notices.at(-1),/6\/6 highways/);
});

test('weather checks coalesce, have a bounded abort and retain only a dated prior reference when the next read fails',async()=>{
 const wait=deferred();let calls=0;const h=controller({'/api/weather':options=>++calls===1?wait.promise:new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('timeout'))))});
 const first=h.run('loadWeather()'),second=h.run('loadWeather()');assert.equal(calls,1);assert.equal(h.signals[0].ms,15000);assert.match(h.node('#weatherSource').textContent,/Checking/);wait.resolve(weatherFixture());await Promise.all([first,second]);assert.equal(h.state.weatherReadState,'ready');const {updated,retrievedAt}=h.state.weather;
 const failed=h.run('loadWeather()');h.signals.at(-1).controller.abort();await failed;assert.equal(h.state.weatherReadState,'error');assert.equal(h.state.weather.unavailable,true);assert.equal(h.state.weather.updated,updated);assert.equal(h.state.weather.retrievedAt,retrievedAt);assert.equal(h.run('currentWeatherPeriods(state.weather).length'),0);assert.match(h.node('#weatherDescription').innerHTML,/Current forecast unavailable/);
});

test('camera and resort refreshes expose pending state immediately and finish with truthful failure feedback',async()=>{
 const cameraWait=deferred(),resortWait=deferred(),h=controller({'/api/cameras':()=>cameraWait.promise,'/api/monitor/resorts':()=>resortWait.promise,'/api/lift-terrain':()=>new Error('Offline')});h.state.resortFeeds=resortIds.map(resort);h.state.resortArchiveAvailable=false;
 const cameras=h.run('refreshCameraReports()'),mountains=h.run('refreshMountainReports()');assert.ok(h.buttons.cameras[0].disabled);assert.ok(h.buttons.resorts[0].disabled);assert.match(h.node('#cameraFreshness').textContent,/Checking/);assert.match(h.node('#resortNotice').textContent,/Refreshing official resort reports/);
 cameraWait.resolve(new Error('Offline'));resortWait.resolve(new Error('Offline'));await Promise.all([cameras,mountains]);assert.ok(!h.buttons.cameras[0].disabled&&!h.buttons.resorts[0].disabled);assert.ok(h.state.resortFeeds.every(r=>r.liftStale));assert.match(h.node('#resortNotice').textContent,/older observations/);assert.ok(h.notices.some(n=>/Camera directory could not be refreshed/.test(n)));assert.ok(h.notices.some(n=>/0\/6 complete current lift reports/.test(n)));assert.ok(h.signals.every(s=>s.ms===15000||s.ms===25000));
});

const originalFetch=globalThis.fetch;
const snapshot=stale=>({roads:roadIds.map(id=>({road:id,status:id==='80'?'chains':'clear',report:'Archived '+id,source:'https://archive.example/'+id,observed:stale.includes(id)?'2020-01-01T00:00:00Z':new Date().toISOString()}))});
const sourceReport='<p>[IN THE NORTHERN CALIFORNIA AREA &amp; SIERRA NEVADA]</p><p>No traffic restrictions are reported for this area.</p>';
test('a healthy archive response with stale rows directly refreshes only those roads without inventing a storage outage',async()=>{
 const reads=[];globalThis.fetch=async(url)=>{url=String(url);reads.push(url);if(url.startsWith('https://refresh-one.backend.test'))return Response.json(snapshot(['50']));return url.includes('roadscell.php')?new Response(datedBulletin(sourceReport)):new Response('Unavailable',{status:503})};
 try{const response=await worker.fetch(new Request('https://tahoe.test/api/roads'),{BACKGROUND_MONITOR_URL:'https://refresh-one.backend.test',MONITOR_SERVICE_TOKEN:'test'});const body=await response.json();assert.equal(response.status,200);assert.equal(body.liveSourceFallback,true);assert.equal(body.archiveAvailable,undefined);assert.equal(body.code,undefined);assert.equal(body.roads[0].report,'Archived 80');assert.equal(body.roads[0].status,'chains');assert.ok(body.roads[1].fetchedAt);assert.equal(body.roads[1].liveSourceFallback,true);assert.equal(body.roads[1].status,'report');assert.match(body.roads[1].report,/checkpoint data is missing/);assert.deepEqual(reads.filter(u=>u.includes('roadscell.php')).map(u=>new URL(u).searchParams.get('roadnumber')),['50'])}finally{globalThis.fetch=originalFetch}
});

test('failed bounded direct reads retain fresh archive rows and mark stale rows unavailable',async()=>{
 const reads=[];globalThis.fetch=async(url,options)=>{url=String(url);reads.push({url,options});if(url.startsWith('https://refresh-failure.backend.test'))return Response.json(snapshot(['89','267']));if(url.includes('roadnumber=89'))throw Error('Caltrans unavailable');return url.includes('roadscell.php')?new Response(datedBulletin(sourceReport)):new Response('Offline',{status:503})};
 try{const body=await (await worker.fetch(new Request('https://tahoe.test/api/roads'),{BACKGROUND_MONITOR_URL:'https://refresh-failure.backend.test',MONITOR_SERVICE_TOKEN:'test'})).json();const good=body.roads.find(r=>r.id==='80'),failed=body.roads.find(r=>r.id==='89'),recovered=body.roads.find(r=>r.id==='267');assert.equal(good.report,'Archived 80');assert.ok(good.fetchedAt);assert.equal(failed.status,'unavailable');assert.equal(failed.fetchedAt,undefined);assert.match(failed.report,/Archived report is over 10 minutes old/);assert.ok(recovered.fetchedAt);assert.equal(recovered.status,'report');assert.equal(reads.filter(r=>r.url.includes('roadnumber=89')).length,2);assert.ok(reads.filter(r=>r.url.includes('roadscell.php')).every(r=>r.options.signal));assert.equal(body.archiveAvailable,undefined)}finally{globalThis.fetch=originalFetch}
});

test('public and mountain refresh wait for the same live lift read and count only current reports',async()=>{
 const wait=deferred(),h=controller({'/api/lift-terrain':()=>wait.promise});
 const current=h.run('loadLiftTerrain()'),all=h.run('refreshPublicFeeds()'),mountains=h.run('refreshMountainReports()');
 await h.settled();
 assert.equal(h.requests.filter(r=>r.url==='/api/lift-terrain').length,1);
 assert.ok(h.buttons.refresh.every(b=>b.disabled));
 assert.ok(!h.notices.some(n=>n.includes('complete current lift reports')));
 const reports=liftReports();
 reports[0].issuedAt=new Date(Date.now()-3*3600000).toISOString();
 reports[1].observedAt=new Date(Date.now()-11*60000).toISOString();
 reports[2].failedRefresh=true;
 reports[3].observedAt=new Date(Date.now()+10*60000).toISOString();
 wait.resolve({reports});
 await Promise.all([current,all,mountains]);
 assert.equal(h.notices.filter(n=>n.includes('2/6 complete current lift reports')).length,2);
 assert.ok(h.buttons.refresh.every(b=>!b.disabled));
});
test('a failed six-resort refresh cannot report cached lifts or substitute the four archive feeds',async()=>{
 let reads=0;
 const h=controller({'/api/lift-terrain':()=>++reads===1?{reports:liftReports()}:new Error('Offline')});
 await h.run('refreshMountainReports()');assert.match(h.notices.at(-1),/6\/6 complete current lift reports/);
 await h.run('refreshMountainReports()');assert.match(h.notices.at(-1),/0\/6 complete current lift reports/);
 assert.ok(h.run('Object.values(liftView.reports).every(r=>r.failedRefresh)'));
});

test('public and mountain refresh both await snow, forecast grids, operations and station sources even without a map',async()=>{
 for(const action of ['refreshPublicFeeds','refreshMountainReports']){
  const h=controller(),calls=[],wait=deferred();
  for(const name of ['loadSnowReports','loadOperationsNews','loadStormBrief','loadSupplemental'])h.context[name]=(...args)=>{calls.push([name,...args]);if(name==='loadStormBrief')return wait.promise};
  let done=false;const p=h.run(action+'()').then(()=>done=true);await h.settled();
  assert.deepEqual(calls,[['loadStormBrief',true],['loadOperationsNews',true],['loadSnowReports',true],['loadSupplemental','stations',true],['loadSupplemental','forecast',true]]);
  assert.equal(done,false);wait.resolve();await p;assert.equal(done,true);
 }
});

test('Caltrans template divider preserves westbound truck restriction and chain segment',async()=>{
 const save=globalThis.fetch;
 const html='[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA]<br>Is closed (direction) to all tractor-semitrailers at (location) (county) ----------<br>Is closed westbound to all tractor-semitrailer combinations at Truckee<br>Chains are required from Truckee to Baxter<br>Back to Top<br>Is closed at Reno';
 globalThis.fetch=async url=>String(url).startsWith('https://divider.backend.test')?Response.json(snapshot(['80'])):String(url).includes('roadscell.php')?new Response(datedBulletin(html)):new Response('Offline',{status:503});
 try{
  const response=await worker.fetch(new Request('https://tahoe.test/api/roads'),{BACKGROUND_MONITOR_URL:'https://divider.backend.test',MONITOR_SERVICE_TOKEN:'test'});
  const row=(await response.json()).roads.find(r=>r.id==='80');
  assert.match(row.report,/westbound.*Truckee/);
  assert.match(row.report,/Truckee to Baxter/);
  assert.doesNotMatch(row.report,/\(direction\)|Reno/);
  assert.equal(row.status,'chains');
 }finally{globalThis.fetch=save}
});

test('a fresh but partial inventory does not count as a complete current lift report',async()=>{
 const reports=liftReports();reports.find(r=>r.id==='rose').lifts.push({id:'2',name:'Unknown chair',status:'Unknown'});
 const h=controller({'/api/lift-terrain':()=>({reports})});
 await h.run('refreshMountainReports()');
 assert.match(h.notices.at(-1),/5\/6 complete current lift reports/);
});

test('an older publication keeps the device prior, records the actual failed source clock and does not compare different sources',async()=>{
 const now=Date.now(),stamp=t=>new Date(t).toISOString(),newer=stamp(now-60000),older=stamp(now-120000),checked=stamp(now),source='https://example.org/lifts';
 let reads=0;
 const r=(issuedAt,status,url=source)=>({id:'northstar',source:url,issuedAt,observedAt:checked,lifts:[{id:'1',name:'Lift',status}]});
 const h=controller({'/api/lift-terrain':()=>({reports:[++reads===1?r(newer,'Open'):reads===2?{...r(older,'Closed'),stale:true,olderResponseAt:older,newerIssuedAt:newer,newerRecordedOperations:{source,issuedAt:newer,observedAt:checked,lifts:{open:1,total:1}}}:r(older,'Closed','https://example.org/alternate')]})});
 await h.run('loadLiftTerrain()');await h.run('loadLiftTerrain()');
 const retained=h.run('liftView.reports.northstar');
 assert.equal(retained.issuedAt,newer);assert.equal(retained.lifts[0].status,'Open');assert.equal(retained.olderResponseAt,older);assert.equal(retained.olderResponseCheckedAt,checked);assert.equal(retained.newerIssuedAt,newer);assert.equal(retained.stale,true);assert.equal(retained.failedRefresh,true);assert.equal(retained.newerRecordedOperations.lifts.open,1);
 await h.run('loadLiftTerrain()');
 const alternate=h.run('liftView.reports.northstar');assert.equal(alternate.source,'https://example.org/alternate');assert.equal(alternate.olderResponseAt,undefined);assert.equal(alternate.lifts[0].status,'Closed');
});

test('CHP cached incidents become last known during offline and deferred reconnect',async()=>{
 const reportedAt=new Date().toISOString(),incident={id:'270101TK0099',road:'80',type:'1125-Traffic Hazard',direction:'EB',location:'I80 E / Colfax',scope:'mountain',reportedAt};
 const h=controller({'/api/incidents':()=>({retrievedAt:reportedAt,coverage:['TKCC','SACC','GGCC','STCC'].map(center=>({center,status:'ok'})),incidents:[incident]})});
 await h.run('refresh()');await h.settled();
 assert.match(h.node('#mountainIncidents').innerHTML,/data-route-cameras=/);
 h.run('window.navigator.onLine=false;wasOffline=true;renderChpPanels(state.chp)');
 for(const phase of ['offline','reconnecting']){
  const markup=h.node('#mountainIncidents').innerHTML;
  assert.match(markup,/Last known CHP reports · Current status unverified/,phase);
  assert.match(markup,/1 previously reported incident · status unknown/,phase);
  assert.match(markup,/Colfax/,phase);
  assert.match(markup,/Check CHP/,phase);
  assert.doesNotMatch(markup,/data-route-cameras=|No matching incidents/,phase);
  h.run('window.navigator.onLine=true;renderChpPanels(state.chp)');
 }
 h.run('wasOffline=false;renderChpPanels(state.chp)');
 assert.match(h.node('#mountainIncidents').innerHTML,/data-route-cameras=/);
});

test('explicit public refresh from Lifts waits for the read-only background receipt before completing',async()=>{
 const wait=deferred(),h=controller({'/api/monitor/latest':()=>wait.promise});
 h.state.view='lifts';h.state.latestObserved='2026-12-31T00:00:00Z';
 let finished=false;const read=h.run('refreshPublicFeeds()');read.then(()=>finished=true);await h.settled();
 assert.equal(h.requests.filter(r=>r.url==='/api/monitor/latest').length,1);
 assert.equal(finished,false);assert.ok(h.buttons.refresh.every(b=>b.disabled));
 const now=new Date().toISOString();wait.resolve({latest:[],lastRun:{finished:now,status:'partial',comparisonComplete:false}});
 await read;assert.equal(h.state.latestObserved,now);assert.equal(h.state.latestStatus,'partial');assert.equal(h.state.latestComparisonComplete,false);
 assert.ok(h.requests.every(r=>!r.options?.method||r.options.method==='GET'));assert.ok(h.buttons.refresh.every(b=>!b.disabled));
});
