import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('app.html','utf8'),markup=html.slice(0,html.indexOf('<script type="module">'));
const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const ids=[...markup.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
const roadIds=['80','50','88','89','267','28'];
function fullDashboard(storageEntries={},roadResponses=[],options={}){
 const storage=new Map(Object.entries(storageEntries)),elements=new Map(),requests=[],timers=[],intervals=[];let context;
 const document={hidden:false,activeElement:null,addEventListener(){},querySelector(selector){if(selector==='[data-action="refresh"]')return elements.get('refresh-button');if(selector.startsWith('#'))return elements.get(selector.slice(1))||null;return null},querySelectorAll(selector){return selector==='.road-line'?roadIds.map(road=>({dataset:{road},setAttribute(){}})):[]},createElement(){return makeElement('created')}};
 function makeElement(id){const classes=new Set();return {id,textContent:'',innerHTML:'',value:({archiveRange:'night',eventKindFilter:'all',alertRoad:'80',alertKind:'any'})[id]||'',hidden:false,checked:false,disabled:false,style:{},dataset:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),toggle(x,on){if(on)classes.add(x);else classes.delete(x)}},setAttribute(){},addEventListener(){},scrollIntoView(){},focus(){document.activeElement=this},closest(){return null}}}
 for(const id of ids)elements.set(id,makeElement(id));elements.set('refresh-button',makeElement('refresh-button'));
 const roads=roadIds.map(id=>({id,status:'clear',report:'Official highway report for '+id,source:'https://roads.dot.ca.gov/?roadnumber='+id,fetchedAt:new Date().toISOString(),sourceTime:'Official source'}));
 const weatherNow=Date.now(),weather={updated:new Date(weatherNow-600000).toISOString(),retrievedAt:new Date(weatherNow).toISOString(),periods:[{name:'Tonight',startTime:new Date(weatherNow-60000).toISOString(),endTime:new Date(weatherNow+3600000).toISOString(),temperature:27,temperatureUnit:'F',shortForecast:'Clear',windSpeed:'5 mph'}]};
 const cameras=Array.from({length:50},(_,i)=>({location:{route:'I-80',locationName:'Source camera '+i},imageData:{static:{currentImageURL:'https://example.test/camera-'+i+'.jpg'}}}));
 const lift={id:'heavenly',name:'Heavenly',lifts:{open:1,total:1,holds:0,lifts:[{id:'1',name:'Official lift',status:'Open'}]},posts:[],liftObservedAt:new Date().toISOString()};
 context=vm.createContext({document,window:{history:{replaceState(){}},scrollTo(){},addEventListener(){}},location:{hash:'#overview'},localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
  fetch:async url=>{requests.push(String(url));if(url==='/api/roads'){const next=roadResponses.shift();if(next instanceof Error)throw next;if(typeof next==='function')return next(roads);return Response.json({roads,retrievedAt:new Date().toISOString(),archiveAvailable:false})}if(url==='/api/weather')return Response.json(weather);if(url==='/api/cameras')return Response.json({cameras});if(url==='/api/subscription')return Response.json({signedIn:false});if(url==='/api/monitor/resorts')return Response.json({resorts:[lift],archiveAvailable:false});if(url==='/api/monitor/status')return options.monitor?Response.json(options.monitor):Response.json({code:'STORAGE_LIMIT',error:'Unavailable'},{status:503});if(String(url).startsWith('/api/monitor/history?')){if(options.history)return options.history(url);const u=new URL('https://test'+url);return Response.json({events:[],latest:[],runs:[],baseline:[],since:u.searchParams.get('since'),until:u.searchParams.get('until')})}throw Error('Unexpected request '+url)},
  setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length},clearTimeout(){},setInterval:(fn,ms)=>{intervals.push({fn,ms});return intervals.length},Response,AbortSignal,URL,Blob,Intl,Date,JSON,Object,Array,Set,Number,String,Math,encodeURIComponent});
 vm.runInContext(source,context);
 return {context,elements,requests,storage,intervals,timers,roadResponses,async settled(){for(let n=0;n<4;n++)await new Promise(resolve=>setImmediate(resolve))},snapshot:()=>JSON.parse(vm.runInContext('JSON.stringify(state)',context))};
}
test('full dashboard renders six real highway reports while independent history is unavailable',async()=>{
 const app=fullDashboard();await app.settled();assert.equal(app.elements.get('roadStat').textContent,'0');assert.equal(app.elements.get('snowStat').textContent,27);assert.equal(app.elements.get('camStat').textContent,50);assert.equal(app.snapshot().roads.filter(r=>r.fetchedAt).length,6);assert.equal(app.requests.filter(p=>p==='/api/roads').length,1);assert.equal(app.requests.filter(path=>path==='/api/monitor/status').length,0,'Overview does not read history status');assert.match(app.elements.get('statusBanner').innerHTML,/History and email alerts are temporarily unavailable/);assert.equal(app.elements.get('activityLabel').textContent,'ARCHIVE UNAVAILABLE');assert.match(app.elements.get('latestEvents').innerHTML,/Change history is temporarily unavailable/);assert.doesNotMatch(app.elements.get('historyDescription').textContent,/Background checks run/);
});
test('known storage exhaustion blocks email signup while Follow offers device-only choices',async()=>{const app=fullDashboard();await app.settled();vm.runInContext("navigate('alerts')",app.context);await app.settled();assert.equal(app.elements.get('personalSignIn').hidden,true);assert.match(app.elements.get('personalAlertStatus').textContent,/storage allowance has been reached/);assert.doesNotMatch(vm.runInContext("followControl('road','80','','I-80')",app.context),/disabled/);assert.match(vm.runInContext("followControl('road','80','','I-80')",app.context),/Select on this device/);assert.equal(vm.runInContext('personalSettingsUnavailable()',app.context),true)});
for(const [label,entries] of [
 ['legacy snapshot object',{'ts-snapshot':'{}'}],
 ['legacy null snapshot entry',{'ts-snapshot':'[null]'}],
 ['legacy scalar snapshot',{'ts-snapshot':'"old-value"'}],
 ['legacy history object',{'ts-history':'{}'}],
 ['legacy scalar history',{'ts-history':'42'}],
 ['legacy non-array watch rules',{'ts-rules':'{}'}],
 ['legacy invalid watch rule entries',{'ts-rules':'[null,{"road":"unknown","kind":"any"}]'}],
])test('fresh highway data survives '+label,async()=>{
 const app=fullDashboard(entries);await app.settled();assert.equal(app.elements.get('snowStat').textContent,27);assert.equal(app.elements.get('camStat').textContent,50);assert.equal(app.elements.get('roadStat').textContent,'0','Malformed device storage must not relabel successfully fetched official reports as unavailable');assert.ok(app.snapshot().roads.every(r=>r.fetchedAt));
});

test('an optional history renderer exception cannot erase fresh highway reports',async()=>{
 const app=fullDashboard();await app.settled();vm.runInContext("renderHistory=()=>{throw Error('Simulated history render failure')}",app.context);await vm.runInContext('refresh()',app.context);assert.equal(app.elements.get('roadStat').textContent,'0');assert.ok(app.snapshot().roads.every(r=>r.fetchedAt&&r.status==='clear'));
});
test('initial network failure is explicit and recovers through the scheduled road retry',async()=>{
 const app=fullDashboard({},[new TypeError('Network failure')]);assert.equal(app.elements.get('roadStat').textContent,'Loading');await app.settled();assert.equal(app.elements.get('roadStat').textContent,'Unavailable');assert.ok(app.snapshot().roads.every(r=>r.status==='unavailable'&&!r.fetchedAt));const retry=app.timers.find(t=>t.ms===3000);assert.ok(retry);retry.fn();await app.settled();assert.equal(app.elements.get('roadStat').textContent,'0');assert.equal(app.requests.filter(p=>p==='/api/roads').length,2);
});
test('failed refresh marks previous road observations unavailable instead of displaying clear',async()=>{
 const app=fullDashboard();await app.settled();app.roadResponses.push(new TypeError('Network failure'));await vm.runInContext('refresh()',app.context);assert.equal(app.elements.get('roadStat').textContent,'Unavailable');assert.ok(app.snapshot().roads.every(r=>r.status==='unavailable'&&!r.fetchedAt));assert.match(app.snapshot().roads[0].report,/Last retrieved report/);
});
test('unverified or empty source results never count as current clear roads',async()=>{
 const app=fullDashboard({},[roads=>Response.json({roads:roads.map(r=>({...r,fetchedAt:undefined})),retrievedAt:new Date().toISOString()})]);await app.settled();assert.equal(app.elements.get('roadStat').textContent,'Unavailable');assert.ok(app.snapshot().roads.every(r=>r.status==='unavailable'&&!r.fetchedAt));assert.ok(app.timers.some(t=>t.ms===3000));
});

const healthyMonitor={canManage:false,settings:{enabled:true,emailEnabled:true,roads:['80'],resorts:[],resortKinds:[]},email:{configured:true,counts:[]},lastRun:null};
test('status and history are lazy to visible history or alert views and hidden tabs perform no interval reads',async()=>{
 const app=fullDashboard({},[],{monitor:healthyMonitor});await app.settled();assert.equal(app.requests.filter(path=>path.includes('/api/monitor/status')||path.includes('/api/monitor/history')).length,0);
 app.context.document.hidden=true;const before=app.requests.length;for(const interval of app.intervals)interval.fn();await app.settled();assert.equal(app.requests.length,before);
 app.context.document.hidden=false;vm.runInContext("navigate('history')",app.context);await app.settled();assert.equal(app.requests.filter(path=>path==='/api/monitor/status').length,1);assert.equal(app.requests.filter(path=>path.startsWith('/api/monitor/history?')).length,1);
 vm.runInContext("navigate('roads')",app.context);for(const interval of app.intervals)interval.fn();await app.settled();assert.equal(app.requests.filter(path=>path==='/api/monitor/status').length,1);assert.equal(app.requests.filter(path=>path.startsWith('/api/monitor/history?')).length,1);
 vm.runInContext("navigate('alerts')",app.context);await app.settled();assert.equal(app.requests.filter(path=>path==='/api/monitor/status').length,2);assert.equal(app.requests.filter(path=>path.startsWith('/api/monitor/history?')).length,1,'Alert settings do not need an archive scan');
});
test('an explicit public refresh on Activity log reloads the selected history window',async()=>{
 const app=fullDashboard({},[],{monitor:healthyMonitor});await app.settled();vm.runInContext("navigate('history')",app.context);await app.settled();await vm.runInContext('refreshPublicFeeds()',app.context);await app.settled();assert.equal(app.requests.filter(path=>path.startsWith('/api/monitor/history?')).length,2);
});
test('automatic visible archive polling waits five minutes while explicit filters and windows refresh immediately',async()=>{
 const app=fullDashboard({},[],{monitor:healthyMonitor});await app.settled();vm.runInContext("navigate('history')",app.context);await app.settled();const count=()=>app.requests.filter(path=>path.startsWith('/api/monitor/history?')).length,minute=app.intervals.find(interval=>interval.ms===60000);
 assert.equal(count(),1);minute.fn();await app.settled();assert.equal(count(),1,'A one-minute status refresh must not scan the archive again');
 vm.runInContext('state.archiveLoadedAt=Date.now()-300001',app.context);minute.fn();await app.settled();assert.equal(count(),2);
 app.elements.get('eventKindFilter').value='roads';app.elements.get('eventKindFilter').onchange();await app.settled();assert.equal(count(),3,'An explicit filter is a fresh history request');
 app.elements.get('archiveRange').value='day';app.elements.get('archiveRange').onchange();await app.settled();assert.equal(count(),4,'An explicit range change is immediate');
});
test('a slow older history response cannot overwrite a newer selected time window',async()=>{
 let finishFirst,calls=0;const response=url=>{const u=new URL('https://test'+url);return Response.json({events:[],latest:[],runs:[],baseline:[],since:u.searchParams.get('since'),until:u.searchParams.get('until')})};
 const app=fullDashboard({},[],{monitor:healthyMonitor,history:url=>++calls===1?new Promise(resolve=>finishFirst=()=>resolve(response(url))):response(url)});await app.settled();vm.runInContext("navigate('history')",app.context);await app.settled();assert.equal(calls,1);
 app.elements.get('archiveRange').value='day';app.elements.get('archiveRange').onchange();await app.settled();assert.equal(calls,2);const selected=app.snapshot().archive;assert.equal(Date.parse(selected.until)-Date.parse(selected.since),86400000);
 finishFirst();await app.settled();assert.deepEqual(app.snapshot().archive,selected);assert.equal(app.elements.get('archiveRange').value,'day');
});
for(const flag of ['eventsTruncated','baselineTruncated'])test(flag+' makes closure estimates unknown instead of inventing complete hours',async()=>{
 const app=fullDashboard({},[],{monitor:healthyMonitor,history:url=>{const u=new URL('https://test'+url);return Response.json({events:[],latest:[],runs:[],baseline:[{road:'80',new_status:'closure'}],since:u.searchParams.get('since'),until:u.searchParams.get('until'),eventsTruncated:false,runsTruncated:false,baselineTruncated:false,[flag]:true,truncated:true})}});await app.settled();vm.runInContext("navigate('history')",app.context);await app.settled();const summary=app.elements.get('overnightSummary').innerHTML;assert.match(summary,/Estimate unknown/);assert.match(summary,/<b>—<\/b>/);assert.doesNotMatch(summary,/<b>\d+(?:\.\d+)?h<\/b>/);assert.match(app.elements.get('coverageHealth').textContent,/truncated; narrow the selected time window/);assert.match(app.elements.get('coverageHealth').textContent,/Closure estimates are unknown/);
});
test('missing coverage proof cannot turn truncated run receipts into a full-window closure estimate',async()=>{
 const app=fullDashboard({},[],{monitor:healthyMonitor,history:url=>{const u=new URL('https://test'+url);return Response.json({events:[],latest:[],runs:[],baseline:[{road:'80',new_status:'closure'}],since:u.searchParams.get('since'),until:u.searchParams.get('until'),eventsTruncated:false,runsTruncated:true,baselineTruncated:false,truncated:true})}});await app.settled();vm.runInContext("navigate('history')",app.context);await app.settled();assert.match(app.elements.get('coverageHealth').textContent,/run receipts truncated; narrow/);assert.match(app.elements.get('overnightSummary').innerHTML,/<b>—<\/b>/);assert.match(app.elements.get('overnightSummary').innerHTML,/Estimate unknown/);assert.match(app.elements.get('overnightSummary').innerHTML,/unknown coverage/);
});
test('Activity log renders only monitored closure hours and explicitly labels the uncovered duration',async()=>{
 const app=fullDashboard({},[],{monitor:healthyMonitor,history:url=>{const u=new URL('https://test'+url);return Response.json({events:[],latest:[],runs:[],baseline:[{road:'89',new_status:'closure'}],since:u.searchParams.get('since'),until:u.searchParams.get('until'),coverage:{roads:[{road:'89',closureMs:55*60000,coveredMs:55*60000,unknownMs:665*60000}]}})}});await app.settled();vm.runInContext("navigate('history')",app.context);await app.settled();const html=app.elements.get('overnightSummary').innerHTML;assert.match(html,/0.9h<\/b>/);assert.match(html,/11.1h unknown coverage/);assert.match(html,/monitored intervals only/);assert.doesNotMatch(html,/<b>12.0h<\/b>/);
});

test('generic direct-feed fallback keeps Follow drafts local without inventing a storage-quota diagnosis',async()=>{
 const app=fullDashboard();await app.settled();assert.equal(app.snapshot().backgroundUnavailable,true);assert.match(vm.runInContext("followControl('road','80','','I-80')",app.context),/Select on this device/);assert.doesNotMatch(app.elements.get('personalAlertStatus').textContent,/storage allowance|quota/);assert.equal(app.requests.filter(path=>path==='/api/monitor/status').length,0);
});
test('an optional Follow renderer error cannot erase newly retrieved highway reports',async()=>{
 const app=fullDashboard();await app.settled();vm.runInContext("refreshFollowControls=()=>{throw Error('Optional Follow UI failed')}",app.context);await vm.runInContext('refresh()',app.context);assert.equal(app.elements.get('roadStat').textContent,'0');assert.ok(app.snapshot().roads.every(road=>road.fetchedAt));
});

test('overview shows restrictions rather than an uninformative retrieval count',async()=>{const app=fullDashboard({},[roads=>Response.json({roads:roads.map(r=>r.id==='88'?{...r,status:'chains',report:'Chains are required from 5 mi east of Peddler Hill to Kirkwood'}:r),retrievedAt:new Date().toISOString()})]);await app.settled();assert.equal(app.elements.get('roadStat').textContent,'1');assert.match(app.elements.get('roadStatNote').textContent,/Chains: SR-88/);assert.match(app.elements.get('routeCards').innerHTML,/Chains are required from 5 mi east of Peddler Hill to Kirkwood/);});
test('archived update content is visible without opening a comparison',async()=>{const app=fullDashboard();await app.settled();const rendered=vm.runInContext(`eventMarkup(normaliseEvent({road:'resort:heavenly',kind:'lift-change',id:'event',report:JSON.stringify({lifts:[{id:'1',name:'Gunbarrel',status:'Open'}]}),old_report:JSON.stringify({lifts:[{id:'1',name:'Gunbarrel',status:'Hold'}]}),time:new Date().toISOString()}))`,app.context);assert.match(rendered,/Gunbarrel: Hold → Open/);assert.match(rendered,/Full comparison/);});
test('restricted corridors lead the overview and road cards never open with a contradictory all-clear',async()=>{
 const report='No traffic restrictions are reported for this area.\nChains are required from Bliss State Park (El Dorado Co) to Truckee (Nevada Co)';
 const app=fullDashboard({},[roads=>Response.json({roads:roads.map(r=>['89','267'].includes(r.id)?{...r,status:'chains',report}:r),retrievedAt:new Date().toISOString()})]);await app.settled();
 const tiles=[...app.elements.get('routeCards').innerHTML.matchAll(/data-road="(\d+)"/g)].map(m=>m[1]);assert.deepEqual(tiles.slice(0,2),['89','267']);
 const card=app.elements.get('allRoads').innerHTML.split('<article').find(x=>x.includes('SR-89'));assert.match(card,/Bliss State Park/);assert.doesNotMatch(card,/No traffic restrictions/);
});
test('active NWS storm alerts surface on the overview, warnings first, and ended alerts do not',async()=>{
 const app=fullDashboard();await app.settled();const at=h=>new Date(Date.now()+h*3600000).toISOString(),alert=(id,event,onset,ends)=>({id,event,onset:at(onset),ends:at(ends),sent:at(-1),description:'x'});
 const show=alerts=>{app.context.__warnings={retrievedAt:at(0),warnings:{groups:[{office:'REV',label:'Greater Lake Tahoe',alerts}]}};vm.runInContext('renderStormAlerts(__warnings)',app.context);return app.elements.get('overviewStormAlerts')};
 let el=show([alert('a','Winter Weather Advisory',4,22),alert('w','Winter Storm Warning',40,58),alert('old','High Wind Warning',-9,-1)]);
 assert.equal(el.hidden,false);assert.ok(el.innerHTML.indexOf('Winter Storm Warning')<el.innerHTML.indexOf('Winter Weather Advisory'));assert.doesNotMatch(el.innerHTML,/High Wind/);
 assert.equal(show([]).hidden,true);
});
test('regional overview groups equivalent warning headings but preserves each bulletin and distinct scopes and times',async()=>{
 const app=fullDashboard();await app.settled();
 const at=h=>new Date(Date.now()+h*3600000).toISOString();
 const first={id:'cap-one',event:'Avalanche Warning',onset:at(-1),sent:at(-2),expires:at(18),ends:null,area:'Tahoe zone A',description:'First bulletin narrative',source:'https://api.weather.gov/alerts/one'};
 const second={...first,id:'cap-two',area:'Tahoe zone B',description:'Second bulletin narrative',source:'https://api.weather.gov/alerts/two'};
 const disputed={...first,id:'cap-disputed',scopeConflict:{metadataZones:['CAZ072'],narrativeZones:['CAZ073']}};
 const later={...first,id:'cap-later',onset:at(2)};
 const differentExpiry={...first,id:'cap-later-expiration',expires:at(24)};
 const knownEnd={...first,id:'cap-known-end',ends:at(18)};
 const otherOffice={...first,id:'cap-other-office'};
 app.context.__warnings={warnings:{groups:[{office:'REV',label:'Greater Lake Tahoe',alerts:[first,second,disputed,later,differentExpiry,knownEnd]},{office:'STO',label:'Western Sierra mountain zones',alerts:[otherOffice]}]}};
 vm.runInContext('renderStormAlerts(__warnings,true)',app.context);
 const html=app.elements.get('overviewStormAlerts').innerHTML;
 assert.equal((html.match(/2 NWS bulletins/g)||[]).length,1);
 // Each independently scoped/timed heading is now an expandable card.
 assert.equal((html.match(/<summary>Avalanche Warning(?: · scope disputed)?<span>/g)||[]).length,6);
 assert.equal((html.match(/class="wx-warning-record"/g)||[]).length,7);
 for(const a of [first,second]){assert.ok(html.includes(a.area));assert.ok(html.includes(a.description));assert.ok(html.includes(a.source))}
 assert.match(html,/scope disputed/);assert.match(html,/Until /);assert.match(html,/Western Sierra mountain zones/);assert.match(html,/Alert refresh failed/);
});
