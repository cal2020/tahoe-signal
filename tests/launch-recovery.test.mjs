import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise the dashboard's actual subscription controller, with transport/DOM
// boundaries stubbed so outage recovery cannot consume email or database quota.
const html=readFileSync('app.html','utf8');
const controller=html.slice(html.indexOf('function emailDefaults()'),html.indexOf("document.addEventListener('click',async e=>{",html.indexOf('function emailDefaults()')));
const preferences=()=>({roads:['80'],resorts:{},cadenceMinutes:30,urgentRoads:true,quietResorts:true,hours:{start:'06:00',end:'16:00'}});
const signedIn=()=>({signedIn:true,email:'person@example.test',accountEmail:'person@example.test',version:1,existing:true,saved:true,subscribed:true,deliveryReady:true,serviceEmailEnabled:true,preferences:preferences()});
function harness(responses){
 const nodes=new Map(),timers=[],toasts=[],saved=new Map(),listeners={},selectorNodes={};let requests=0;
 function node(id){if(!nodes.has(id))nodes.set(id,{hidden:false,disabled:false,textContent:'',value:'',checked:false,dataset:{},setAttribute(){}});return nodes.get(id)}
 const controls=[node('#savePersonalAlerts'),node('#pausePersonalAlerts'),node('#roadInput')];
 const context=vm.createContext({fetch:async(...args)=>{requests++;const next=responses.shift();if(next instanceof Error)throw next;return typeof next==='function'?next(...args):Response.json(next?.body??next,{status:next?.status||200})},Response,AbortSignal,Intl,Date,JSON,Set,Object,Array,Number,String,Math,
  extraRoadNames:{},tsq:node,tsqa:selector=>selectorNodes[selector]||(selector.includes('#personalAlertForm ')?controls:[]),ids:['80'],info:{80:{label:'I-80'}},resorts:[],state:{demo:false,rules:[],resortFeeds:[]},esc:String,
  load:(k,fallback)=>saved.has(k)?saved.get(k):fallback,save:(k,v)=>saved.set(k,v),toast:m=>toasts.push(m),navigate(){},
  setTimeout:(fn,delay)=>{const timer={fn,delay,cleared:false};timers.push(timer);return timer},clearTimeout:t=>{if(t)t.cleared=true},
  document:{hidden:false,addEventListener:(name,fn)=>listeners[name]=fn},window:{addEventListener:(name,fn)=>listeners[name]=fn}});
 vm.runInContext(controller,context);
 // The public monitor now shares the real Pacific archive date/time formatter.
 vm.runInContext(html.match(/function archiveClock\(value\)\{[\s\S]*?\n\}/)[0],context);
 const api=vm.runInContext('({loadPersonalSubscription,savePersonalSubscription,maybeReloadPersonalSubscription,renderPersonalPreferences,syncLiftCategoryControls,edit:(road)=>{personalChoiceEdits=true;emailPreferences.roads=[road]},snapshot:()=>JSON.parse(JSON.stringify({personalSubscription,emailPreferences,personalLoadStatus,personalChoiceEdits,personalPending}))})',context);
 return {api,node,controls,timers,toasts,context,listeners,selectorNodes,get requests(){return requests}};
}
test('a first-load outage exposes Retry and automatically recovers without signing the visitor out',async()=>{
 const h=harness([{status:503,body:{error:'Unavailable'}},signedIn()]);
 await h.api.loadPersonalSubscription();assert.equal(h.node('#retryPersonalAlerts').hidden,false);assert.equal(h.node('#personalSignIn').hidden,true);assert.match(h.node('#personalAlertStatus').textContent,/does not mean your subscription is paused/);assert.equal(h.timers[0].delay,3000);
 await h.timers[0].fn();assert.equal(h.requests,2);assert.equal(h.api.snapshot().personalLoadStatus,'ready');assert.equal(h.node('#personalAlertForm').hidden,false);assert.equal(h.node('#retryPersonalAlerts').hidden,true);
});
test('transient failures preserve last-good personal choices and disable unsafe writes until recovery',async()=>{
 const h=harness([signedIn(),new TypeError('Network error'),signedIn()]);await h.api.loadPersonalSubscription();h.api.edit('50');await h.api.loadPersonalSubscription();
 assert.equal(h.api.snapshot().personalSubscription.email,'person@example.test');assert.deepEqual(h.api.snapshot().emailPreferences.roads,['50']);assert.match(h.node('#personalAlertStatus').textContent,/last loaded choices/);assert.ok(h.controls.every(n=>n.disabled));await h.api.savePersonalSubscription(true,true);assert.equal(h.requests,2);
 await h.node('#retryPersonalAlerts').onclick();assert.equal(h.api.snapshot().personalLoadStatus,'ready');assert.deepEqual(h.api.snapshot().emailPreferences.roads,['50']);assert.ok(h.controls.every(n=>!n.disabled));assert.deepEqual(h.api.snapshot().personalSubscription.preferences.roads,['80']);
});
test('subscription requests are deduplicated while in flight',async()=>{
 let resolve;const promise=new Promise(r=>resolve=r);const h=harness([()=>promise]);const first=h.api.loadPersonalSubscription(),second=h.api.loadPersonalSubscription();assert.equal(h.requests,1);resolve(Response.json(signedIn()));await Promise.all([first,second]);assert.equal(h.api.snapshot().personalLoadStatus,'ready');
});
test('invalid responses cannot erase known identity or become a false successful save',async()=>{
 const h=harness([signedIn(),{unexpected:true},signedIn(),{unexpected:true}]);await h.api.loadPersonalSubscription();await h.api.loadPersonalSubscription();assert.equal(h.api.snapshot().personalLoadStatus,'error');assert.equal(h.api.snapshot().personalSubscription.email,'person@example.test');await h.api.loadPersonalSubscription();h.api.edit('50');await h.api.savePersonalSubscription(true,true);assert.equal(h.api.snapshot().personalLoadStatus,'error');assert.deepEqual(h.api.snapshot().emailPreferences.roads,['50']);assert.equal(h.toasts.includes('Email choices saved'),false);
});
test('failed saves retain edits and retry without displaying a delivery success',async()=>{
 const h=harness([signedIn(),{status:503,body:{error:'Temporarily unavailable'}},signedIn()]);await h.api.loadPersonalSubscription();h.api.edit('50');await h.api.savePersonalSubscription(true,true);assert.equal(h.api.snapshot().personalPending,false);assert.equal(h.api.snapshot().personalLoadStatus,'error');assert.deepEqual(h.api.snapshot().emailPreferences.roads,['50']);assert.equal(h.toasts.includes('Email choices saved'),false);await h.timers.at(-1).fn();assert.deepEqual(h.api.snapshot().emailPreferences.roads,['50']);
});
test('a genuinely signed-out response clears private display, while unavailable delivery is stated explicitly',async()=>{
 const unavailable=signedIn();unavailable.deliveryReady=false;unavailable.serviceEmailEnabled=false;const h=harness([unavailable,{signedIn:false}]);await h.api.loadPersonalSubscription();assert.match(h.node('#personalAlertStatus').textContent,/delivery is paused for the service/);assert.doesNotMatch(h.node('#personalAlertStatus').textContent,/alerts are on/);await h.api.loadPersonalSubscription();assert.equal(h.node('#personalAlertForm').hidden,false);assert.equal(h.node('#personalSignIn').hidden,false);assert.equal(h.node('#personalEmail').textContent,'');assert.deepEqual(h.api.snapshot().emailPreferences.roads,[]);
});
test('hidden tabs stop retry timers and resume recovery when visible',async()=>{
 const h=harness([{status:503,body:{}},signedIn()]);await h.api.loadPersonalSubscription();h.context.document.hidden=true;h.listeners.visibilitychange();assert.equal(h.timers[0].cleared,true);h.context.document.hidden=false;h.api.snapshot();vm.runInContext('personalNextRetryAt=0',h.context);h.listeners.visibilitychange();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.api.snapshot().personalLoadStatus,'ready');
});

test('storage-limit responses explain the service problem without exposing internal details',async()=>{
 const h=harness([{status:503,body:{error:'private raw exception must not render',code:'STORAGE_LIMIT'}}]);await h.api.loadPersonalSubscription();assert.match(h.node('#personalAlertStatus').textContent,/storage allowance has been reached/);assert.doesNotMatch(h.node('#personalAlertStatus').textContent,/private raw/);assert.equal(h.node('#retryPersonalAlerts').hidden,false);
});
test('subset lift choices render a mixed category instead of implying all lifts',()=>{
 const h=harness([]),checkbox=h.node('#mixedLift');checkbox.dataset.personalId='heavenly';h.selectorNodes['[data-personal-kind=lifts]']=[checkbox];vm.runInContext("emailPreferences.resorts.heavenly={lifts:['1'],access:false,parking:false,operations:false}",h.context);h.api.syncLiftCategoryControls();assert.equal(checkbox.checked,false);assert.equal(checkbox.indeterminate,true);vm.runInContext("emailPreferences.resorts.heavenly.lifts='all'",h.context);h.api.syncLiftCategoryControls();assert.equal(checkbox.checked,true);assert.equal(checkbox.indeterminate,false);
});
test('monitor refresh is single-flight and automatic archive windows share minute boundaries',async()=>{
 let resolve;const pending=new Promise(r=>resolve=r);const h=harness([()=>pending]);let archives=0,resorts=0;h.context.loadArchive=async()=>{archives++};h.context.loadResorts=async()=>{resorts++};h.context.time=()=>'';
 const monitor=html.slice(html.indexOf('let monitorLoadPromise='),html.indexOf('async function loadArchive()'));h.context.state.view='history';vm.runInContext(monitor,h.context);const first=vm.runInContext('loadMonitor()',h.context),second=vm.runInContext('loadMonitor()',h.context);assert.equal(h.requests,1);resolve(Response.json({settings:{enabled:true,emailEnabled:true,roads:[],resorts:[],resortKinds:[]},email:{counts:[],configured:true},lastRun:null}));await Promise.all([first,second]);assert.equal(archives,1);assert.equal(resorts,0,'Resort reads run independently of monitor status');
 const windowFunction=html.slice(html.indexOf('function archiveWindow()'),html.indexOf('let monitorLoadPromise='));vm.runInContext(windowFunction,h.context);h.node('#archiveRange').value='day';const w=vm.runInContext('archiveWindow()',h.context);assert.equal(Date.parse(w.until)%60000,0);assert.equal(Date.parse(w.until)-Date.parse(w.since),86400000);assert.ok(Date.now()-Date.parse(w.until)<60000);
});

test('provider diagnostics remain owner-only while public report freshness stays visible',async()=>{
 const status=canManage=>({canManage,settings:{enabled:true,emailEnabled:true,roads:[],resorts:[],resortKinds:[]},email:{counts:[{state:'accepted',count:5}],configured:true},lastRun:null});const h=harness([status(false),status(true)]);h.context.loadArchive=async()=>{};h.context.time=()=>'';const monitor=html.slice(html.indexOf('let monitorLoadPromise='),html.indexOf('async function loadArchive()'));h.context.state.view='history';vm.runInContext(monitor,h.context);await vm.runInContext('loadMonitor()',h.context);assert.equal(h.node('#operatorEmailDiagnostics').hidden,true);assert.equal(h.node('#monitorAdmin').hidden,true);assert.match(h.node('#monitorHealth').textContent,/source observation/);await vm.runInContext('loadMonitor()',h.context);assert.equal(h.node('#operatorEmailDiagnostics').hidden,false);assert.equal(h.node('#monitorAdmin').hidden,false);assert.match(html,/<div class="card" id="operatorEmailDiagnostics" hidden>/);
});

test('public report freshness does not expose operator email delivery diagnostics',async()=>{
 const response=canManage=>({canManage,settings:{enabled:true,emailEnabled:true,roads:[],resorts:[],resortKinds:[]},email:{counts:[{state:'accepted',count:42}],configured:true},lastRun:{started:'2026-12-06T01:59:00Z',finished:'2026-12-06T02:00:00Z',status:'ok'}});
 const h=harness([response(false),response(true)]);h.context.Date=class extends Date{static now(){return Date.parse('2026-12-06T02:01:00Z')}};h.context.loadArchive=async()=>{};h.context.time=()=> '6:00 PM';const monitor=html.slice(html.indexOf('let monitorLoadPromise='),html.indexOf('async function loadArchive()'));h.context.state.view='history';vm.runInContext(monitor,h.context);await vm.runInContext('loadMonitor()',h.context);assert.equal(h.node('#operatorEmailDiagnostics').hidden,true);assert.match(h.node('#monitorHealth').textContent,/Last completed check Dec 5, 2026, 6:00 PM PT · Source check completed/);assert.doesNotMatch(h.node('#monitorHealth').textContent,/Background|monitor/i);await vm.runInContext('loadMonitor()',h.context);assert.equal(h.node('#operatorEmailDiagnostics').hidden,false);assert.match(html,/<div class="card" id="operatorEmailDiagnostics" hidden>/);assert.match(html,/<b>Report freshness<\/b>/);
});
test('unknown materialized email usage is shown as unavailable rather than zero',async()=>{
 const h=harness([{canManage:true,settings:{enabled:true,emailEnabled:true,roads:[],resorts:[],resortKinds:[]},email:{configured:true,counts:[],countsAvailable:false,policy:{routineMinutes:30,dailyLimit:80,monthlyLimit:2400,usedLast24Hours:null,usedLast31Days:null}},lastRun:null}]);h.context.state.view='alerts';h.context.loadArchive=async()=>{throw Error('Alerts must not load history')};h.context.time=()=>'';const monitor=html.slice(html.indexOf('let monitorLoadPromise='),html.indexOf('async function loadArchive()'));vm.runInContext(monitor,h.context);await vm.runInContext('loadMonitor()',h.context);assert.match(h.node('#emailHealth').textContent,/totals unavailable/);assert.match(h.node('#emailQueueSummary').textContent,/Usage was not measured/);assert.doesNotMatch(h.node('#emailQueueSummary').textContent,/null|0 provider-accepted|0\/80/);
});
