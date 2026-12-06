import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('app.html','utf8'),markup=html.slice(0,html.indexOf('<script type="module">'));
const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const ids=[...markup.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
const roadIds=['80','50','88','89','267'];
function fullDashboard(storageEntries={},roadResponses=[]){
 const storage=new Map(Object.entries(storageEntries)),elements=new Map(),requests=[],timers=[],intervals=[];let context;
 const document={hidden:false,activeElement:null,addEventListener(){},querySelector(selector){if(selector==='[data-action="refresh"]')return elements.get('refresh-button');if(selector.startsWith('#'))return elements.get(selector.slice(1))||null;return null},querySelectorAll(selector){return selector==='.road-line'?roadIds.map(road=>({dataset:{road},setAttribute(){}})):[]},createElement(){return makeElement('created')}};
 function makeElement(id){const classes=new Set();return {id,textContent:'',innerHTML:'',value:({archiveRange:'night',eventKindFilter:'all',alertRoad:'80',alertKind:'any'})[id]||'',hidden:false,checked:false,disabled:false,style:{},dataset:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),toggle(x,on){if(on)classes.add(x);else classes.delete(x)}},setAttribute(){},addEventListener(){},scrollIntoView(){},focus(){document.activeElement=this},closest(){return null}}}
 for(const id of ids)elements.set(id,makeElement(id));elements.set('refresh-button',makeElement('refresh-button'));
 const roads=roadIds.map(id=>({id,status:'clear',report:'Official highway report for '+id,source:'https://roads.dot.ca.gov/?roadnumber='+id,fetchedAt:new Date().toISOString(),sourceTime:'Official source'}));
 const weather={periods:[{name:'Tonight',temperature:27,shortForecast:'Clear',windSpeed:'5 mph'}]};
 const cameras=Array.from({length:50},(_,i)=>({location:{route:'I-80',locationName:'Source camera '+i},imageData:{static:{currentImageURL:'https://example.test/camera-'+i+'.jpg'}}}));
 const lift={id:'heavenly',name:'Heavenly',lifts:{open:1,total:1,holds:0,lifts:[{id:'1',name:'Official lift',status:'Open'}]},posts:[],liftObservedAt:new Date().toISOString()};
 context=vm.createContext({document,window:{history:{replaceState(){}},scrollTo(){},addEventListener(){}},location:{hash:'#overview'},localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
  fetch:async url=>{requests.push(String(url));if(url==='/api/roads'){const next=roadResponses.shift();if(next instanceof Error)throw next;if(typeof next==='function')return next(roads);return Response.json({roads,retrievedAt:new Date().toISOString(),archiveAvailable:false})}if(url==='/api/weather')return Response.json(weather);if(url==='/api/cameras')return Response.json({cameras});if(url==='/api/subscription')return Response.json({signedIn:false});if(url==='/api/monitor/resorts')return Response.json({resorts:[lift],archiveAvailable:false});if(url==='/api/monitor/status')return Response.json({code:'STORAGE_LIMIT',error:'Unavailable'},{status:503});throw Error('Unexpected request '+url)},
  setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length},clearTimeout(){},setInterval:(fn,ms)=>{intervals.push({fn,ms});return intervals.length},Response,AbortSignal,URL,Blob,Intl,Date,JSON,Object,Array,Set,Number,String,Math,encodeURIComponent});
 vm.runInContext(source,context);
 return {context,elements,requests,storage,intervals,timers,roadResponses,async settled(){for(let n=0;n<4;n++)await new Promise(resolve=>setImmediate(resolve))},snapshot:()=>JSON.parse(vm.runInContext('JSON.stringify(state)',context))};
}
test('full dashboard renders five real highway reports while independent history is unavailable',async()=>{
 const app=fullDashboard();await app.settled();assert.equal(app.elements.get('roadStat').textContent,'5/5');assert.equal(app.elements.get('snowStat').textContent,27);assert.equal(app.elements.get('camStat').textContent,50);assert.equal(app.snapshot().roads.filter(r=>r.fetchedAt).length,5);assert.equal(app.requests.filter(p=>p==='/api/roads').length,1);assert.match(app.elements.get('monitorHealth').textContent,/unavailable/);assert.match(app.elements.get('statusBanner').innerHTML,/History and email alerts are temporarily unavailable/);assert.equal(app.elements.get('activityLabel').textContent,'ARCHIVE UNAVAILABLE');assert.match(app.elements.get('latestEvents').innerHTML,/Change history is temporarily unavailable/);assert.doesNotMatch(app.elements.get('historyDescription').textContent,/Background checks run/);
});
test('known storage exhaustion blocks email signup while Follow offers device-only choices',async()=>{const app=fullDashboard();await app.settled();assert.equal(app.elements.get('personalSignIn').hidden,true);assert.match(app.elements.get('personalAlertStatus').textContent,/storage allowance has been reached/);assert.doesNotMatch(vm.runInContext("followControl('road','80','','I-80')",app.context),/disabled/);assert.match(vm.runInContext("followControl('road','80','','I-80')",app.context),/Select on this device/);assert.equal(vm.runInContext('personalSettingsUnavailable()',app.context),true)});
for(const [label,entries] of [
 ['legacy snapshot object',{'ts-snapshot':'{}'}],
 ['legacy null snapshot entry',{'ts-snapshot':'[null]'}],
 ['legacy scalar snapshot',{'ts-snapshot':'"old-value"'}],
 ['legacy history object',{'ts-history':'{}'}],
 ['legacy scalar history',{'ts-history':'42'}],
 ['legacy non-array watch rules',{'ts-rules':'{}'}],
 ['legacy invalid watch rule entries',{'ts-rules':'[null,{"road":"unknown","kind":"any"}]'}],
])test('fresh highway data survives '+label,async()=>{
 const app=fullDashboard(entries);await app.settled();assert.equal(app.elements.get('snowStat').textContent,27);assert.equal(app.elements.get('camStat').textContent,50);assert.equal(app.elements.get('roadStat').textContent,'5/5','Malformed device storage must not relabel successfully fetched official reports as unavailable');assert.ok(app.snapshot().roads.every(r=>r.fetchedAt));
});

test('an optional history renderer exception cannot erase fresh highway reports',async()=>{
 const app=fullDashboard();await app.settled();vm.runInContext("renderHistory=()=>{throw Error('Simulated history render failure')}",app.context);await vm.runInContext('refresh()',app.context);assert.equal(app.elements.get('roadStat').textContent,'5/5');assert.ok(app.snapshot().roads.every(r=>r.fetchedAt&&r.status==='clear'));
});
test('initial network failure is explicit and recovers through the scheduled road retry',async()=>{
 const app=fullDashboard({},[new TypeError('Network failure')]);assert.equal(app.elements.get('roadStat').textContent,'Loading');await app.settled();assert.equal(app.elements.get('roadStat').textContent,'Unavailable');assert.ok(app.snapshot().roads.every(r=>r.status==='unavailable'&&!r.fetchedAt));const retry=app.timers.find(t=>t.ms===3000);assert.ok(retry);retry.fn();await app.settled();assert.equal(app.elements.get('roadStat').textContent,'5/5');assert.equal(app.requests.filter(p=>p==='/api/roads').length,2);
});
test('failed refresh marks previous road observations unavailable instead of displaying clear',async()=>{
 const app=fullDashboard();await app.settled();app.roadResponses.push(new TypeError('Network failure'));await vm.runInContext('refresh()',app.context);assert.equal(app.elements.get('roadStat').textContent,'Unavailable');assert.ok(app.snapshot().roads.every(r=>r.status==='unavailable'&&!r.fetchedAt));assert.match(app.snapshot().roads[0].report,/Last retrieved report/);
});
test('unverified or empty source results never count as current clear roads',async()=>{
 const app=fullDashboard({},[roads=>Response.json({roads:roads.map(r=>({...r,fetchedAt:undefined})),retrievedAt:new Date().toISOString()})]);await app.settled();assert.equal(app.elements.get('roadStat').textContent,'Unavailable');assert.ok(app.snapshot().roads.every(r=>r.status==='unavailable'&&!r.fetchedAt));assert.ok(app.timers.some(t=>t.ms===3000));
});
