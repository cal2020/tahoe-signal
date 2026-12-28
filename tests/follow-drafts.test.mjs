import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('app.html','utf8'),start=html.indexOf('function emailDefaults()'),controller=html.slice(start,html.indexOf('\nrender();clock();',start));
const roadIds=['80','50','88','89','267'];
const resortIds=['heavenly','kirkwood','palisades','northstar'];
const defaults=()=>({roads:[],resorts:{},cadenceMinutes:30,urgentRoads:true,quietResorts:true,hours:{start:'06:00',end:'16:00'}});
const person=(preferences={...defaults(),roads:['50']},extra={})=>({signedIn:true,email:'private@example.test',accountEmail:'private@example.test',version:1,existing:true,saved:true,subscribed:true,deliveryReady:true,serviceEmailEnabled:true,preferences,...extra});
const outage={status:503,body:{code:'STORAGE_LIMIT',error:'Private raw error must not render'}};
const clone=x=>JSON.parse(JSON.stringify(x));
function harness(responses=[],storage=new Map()){
 const nodes=new Map(),listeners={},controls=[],requests=[],toasts=[],navigation=[],timers=[];
 const node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,disabled:false,textContent:'',innerHTML:'',value:'',checked:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v},scrollIntoView(){},focus(){}});return nodes.get(id)};
 const context=vm.createContext({Response,AbortSignal,Intl,Date,JSON,Set,Map,Object,Array,Number,String,Math,
  fetch:async(url,options={})=>{requests.push({url:String(url),options});const next=responses.shift();if(next instanceof Error)throw next;if(typeof next==='function')return next(url,options);if(next===undefined)throw Error('No fixture response');return Response.json(next?.body??next,{status:next?.status||200})},
  extraRoadNames:{},tsq:node,tsqa:selector=>selector==='[data-email-follow]'?controls:[],ids:roadIds,info:Object.fromEntries(roadIds.map(id=>[id,{label:id==='80'?'I-80':'SR-'+id}])),resorts:resortIds.map(id=>({id,name:id})),state:{rules:[],resortFeeds:resortIds.map(id=>({id,lifts:{lifts:Array.from({length:80},(_,n)=>({id:String(n),name:'Lift '+n}))}}))},esc:s=>String(s).replaceAll('<','&lt;'),
  load:(key,fallback)=>storage.has(key)?clone(storage.get(key)):fallback,save:(key,value)=>storage.set(key,clone(value)),toast:m=>toasts.push(m),navigate:v=>navigation.push(v),closeModal:()=>navigation.push('closed-modal'),
  document:{hidden:false,addEventListener:(name,fn)=>(listeners[name]??=[]).push(fn)},window:{addEventListener(){}},setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length},clearTimeout(){}});
 vm.runInContext(controller,context);
 const api=vm.runInContext('({loadPersonalSubscription,savePersonalSubscription,renderPersonalPreferences,clearEmailLifts,followControl,reviewLocalDraft,clearLocalDraft,cleanFollowDraft,snapshot:()=>JSON.parse(JSON.stringify({personalSubscription,emailPreferences,localFollowDraft,localDraftReviewed,personalLoadStatus,personalChoiceEdits}))})',context);
 async function click(kind,id,point=''){
  const button={...node('follow-'+kind+'-'+id+'-'+point),dataset:{emailFollow:kind,emailId:id,emailPoint:point,emailName:kind+' '+id+' '+point}};controls.push(button);
  const event={preventDefault(){},target:{closest:selector=>selector==='[data-email-follow]'?button:null}};for(const fn of listeners.click||[])await fn(event);return button;
 }
 async function remove(index){for(const fn of listeners.click||[])await fn({preventDefault(){},target:{closest:selector=>selector==='[data-draft-remove]'?{dataset:{draftRemove:String(index)}}:null}})}
 return {api,context,node,requests,toasts,navigation,timers,storage,responses,click,remove,async change(value){for(const fn of listeners.change||[])await fn({target:{closest:()=>true,...value}})},posts:()=>requests.filter(r=>r.options.method==='POST'),submit:()=>node('#personalAlertForm').onsubmit({preventDefault(){}}),async settled(){for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve))}};
}

test('outage Follow toggles a device-only draft without POST or leaving the current report',async()=>{
 const h=harness([outage]);await h.api.loadPersonalSubscription();const button=await h.click('road','80');
 assert.equal(h.posts().length,0);assert.deepEqual(h.navigation,[]);assert.equal(button.disabled,false);assert.equal(button.textContent,'Selected on this device');assert.deepEqual(h.api.snapshot().emailPreferences.roads,['80']);assert.equal(h.storage.get('emailDraft').requiresReview,true);assert.equal(h.node('#localFollowDraft').hidden,false);assert.match(h.toasts.at(-1),/Email is unavailable/);assert.match(h.node('#localFollowDraftMessage').textContent,/do not activate or resume/);
 await h.click('road','80');assert.deepEqual(h.api.snapshot().emailPreferences.roads,[]);assert.equal(h.storage.get('emailDraft'),null);assert.equal(h.posts().length,0);
});

test('resort, lift and category local actions replay correctly before source and identity reads finish',async()=>{
 const storage=new Map(),h=harness([outage],storage);await h.api.loadPersonalSubscription();await h.click('resort','heavenly');await h.click('lift','heavenly','1');await h.click('category','heavenly','parking');
 const first=h.api.snapshot().emailPreferences.resorts.heavenly;assert.equal(first.parking,false);assert.equal(first.lifts.length,79);assert.equal(first.lifts.includes('1'),false);
 const reloaded=harness([outage],storage);assert.deepEqual(reloaded.api.snapshot().emailPreferences.resorts.heavenly,first);await reloaded.api.loadPersonalSubscription();assert.deepEqual(reloaded.api.snapshot().emailPreferences.resorts.heavenly,first);assert.equal(reloaded.posts().length,0);
});

test('a signed-out 200 response preserves public local drafts and still requires review on recovery',async()=>{
 const storage=new Map(),h=harness([outage],storage);await h.api.loadPersonalSubscription();await h.click('road','80');
 const reloaded=harness([{signedIn:false}],storage);await reloaded.api.loadPersonalSubscription();assert.deepEqual(reloaded.api.snapshot().emailPreferences.roads,['80']);assert.equal(reloaded.api.snapshot().localFollowDraft.requiresReview,true);assert.match(reloaded.api.followControl('road','80','','I-80'),/Selected on this device/);assert.equal(reloaded.posts().length,0);assert.equal(reloaded.node('#personalEmail').textContent,'');
});

test('healthy identity recovery never posts an outage draft until explicit Review and Save',async()=>{
 const h=harness([outage,person(),person({...defaults(),roads:['50','80']},{version:2})]);await h.api.loadPersonalSubscription();await h.click('road','80');await h.api.loadPersonalSubscription();assert.equal(h.posts().length,0);assert.deepEqual(h.api.snapshot().emailPreferences.roads,['50','80']);assert.equal(h.node('#savePersonalAlerts').disabled,true);
 await h.api.savePersonalSubscription(true,true);assert.equal(h.posts().length,0);h.api.reviewLocalDraft();assert.equal(h.node('#savePersonalAlerts').disabled,false);h.submit();await h.settled();assert.equal(h.posts().length,1);assert.deepEqual(JSON.parse(h.posts()[0].options.body).preferences.roads,['50','80']);assert.equal(h.storage.get('emailDraft'),null);assert.equal(h.api.snapshot().localFollowDraft.requiresReview,false);assert.ok(h.toasts.includes('Email choices saved'));
});

test('a new subscriber must still provide consent after reviewing local draft choices',async()=>{
 const h=harness([outage,person(defaults(),{existing:false,saved:false,subscribed:false,version:0}),person({...defaults(),roads:['80']})]);await h.api.loadPersonalSubscription();await h.click('road','80');await h.api.loadPersonalSubscription();h.api.reviewLocalDraft();h.node('#emailConsent').checked=false;h.submit();await h.settled();assert.equal(h.posts().length,0);assert.match(h.toasts.at(-1),/Confirm you want email/);h.node('#emailConsent').checked=true;h.submit();await h.settled();assert.equal(h.posts().length,1);assert.equal(JSON.parse(h.posts()[0].options.body).consent,true);
});

test('healthy signed-in inline changes retain immediate server save behavior',async()=>{
 const h=harness([person({...defaults(),roads:['80']}),person({...defaults(),roads:['80','50']},{version:2})]);await h.api.loadPersonalSubscription();await h.click('road','50');assert.equal(h.posts().length,1);assert.deepEqual(JSON.parse(h.posts()[0].options.body).preferences.roads,['80','50']);assert.deepEqual(h.navigation,[]);assert.equal(h.storage.get('emailDraft'),null);
});

test('local draft Undo and Clear change only local state, including pending unfollows',async()=>{
 const h=harness([person({...defaults(),roads:['80']}),outage]);await h.api.loadPersonalSubscription();await h.api.loadPersonalSubscription();await h.click('road','80');assert.deepEqual(h.api.snapshot().emailPreferences.roads,[]);assert.equal(h.api.snapshot().localFollowDraft.actions[0].selected,false);await h.remove(0);assert.deepEqual(h.api.snapshot().emailPreferences.roads,['80']);await h.click('road','50');h.api.clearLocalDraft();assert.deepEqual(h.api.snapshot().emailPreferences.roads,['80']);assert.equal(h.storage.get('emailDraft'),null);assert.equal(h.posts().length,0);
});

test('real sign-out removes private account choices and display but keeps explicit device choices',async()=>{
 const h=harness([person({...defaults(),roads:['80']}),outage,{signedIn:false}]);await h.api.loadPersonalSubscription();await h.api.loadPersonalSubscription();await h.click('road','50');await h.api.loadPersonalSubscription();assert.equal(h.node('#personalEmail').textContent,'');assert.equal(h.node('#personalAlertForm').hidden,false);assert.deepEqual(h.api.snapshot().emailPreferences.roads,['50']);assert.doesNotMatch(JSON.stringify(h.storage.get('emailDraft')),/private@example|accountEmail|preferences/);assert.doesNotMatch(h.node('#localFollowDraftItems').innerHTML,/private@example/);assert.equal(h.posts().length,0);
});

test('draft validation rejects malformed legacy storage and deduplicates bounded public actions',()=>{
 for(const raw of [null,'old',{},[],{actions:{}},{actions:[null,{kind:'bad',id:'80',selected:true},{kind:'resort',id:'constructor',selected:true},{kind:'lift',id:'heavenly',point:'<script>',selected:true}]}]){const h=harness([],new Map([['emailDraft',raw]]));assert.equal(h.api.snapshot().localFollowDraft.actions.length,0)}
 const actions=Array.from({length:300},(_,i)=>({kind:'lift',id:resortIds[i%4],point:String(i),selected:true}));actions.push({kind:'road',id:'80',point:'',selected:true},{kind:'road',id:'80',point:'',selected:false});const h=harness([],new Map([['emailDraft',{actions,requiresReview:false,email:'must-not-persist@example.test'}]]));assert.equal(h.api.snapshot().localFollowDraft.actions.length,256);assert.equal(h.api.snapshot().localFollowDraft.requiresReview,true);const roads=h.api.snapshot().localFollowDraft.actions.filter(a=>a.kind==='road');assert.equal(roads.length,1);assert.equal(roads[0].selected,false);assert.doesNotMatch(JSON.stringify(h.storage.get('emailDraft')),/must-not-persist/);
});

test('more than fifty distinct lift choices persist and reload without truncating at fifty',async()=>{
 const h=harness([outage]);await h.api.loadPersonalSubscription();for(let i=0;i<70;i++)await h.click('lift','heavenly',String(i));assert.equal(h.api.snapshot().localFollowDraft.actions.length,70);assert.equal(h.api.snapshot().emailPreferences.resorts.heavenly.lifts.length,70);await h.click('lift','heavenly','1');assert.equal(h.api.snapshot().localFollowDraft.actions.length,69);const reload=harness([{signedIn:false}],h.storage);await reload.api.loadPersonalSubscription();assert.equal(reload.api.snapshot().emailPreferences.resorts.heavenly.lifts.length,69);assert.equal(reload.api.snapshot().emailPreferences.resorts.heavenly.lifts.includes('1'),false);assert.equal(reload.posts().length,0);
});

test('failed explicit Save retains review-required draft and later GET retry cannot resend it',async()=>{
 const h=harness([outage,person(),outage,person()]);await h.api.loadPersonalSubscription();await h.click('road','80');await h.api.loadPersonalSubscription();h.api.reviewLocalDraft();h.submit();await h.settled();assert.equal(h.posts().length,1);assert.equal(h.storage.get('emailDraft').requiresReview,true);await h.api.loadPersonalSubscription();assert.equal(h.posts().length,1);assert.equal(h.api.snapshot().localFollowDraft.requiresReview,true);assert.equal(h.toasts.includes('Email choices saved'),false);
});


test('the first failed healthy inline save becomes a persisted review-required local choice',async()=>{
 const h=harness([person(),outage,person()]);await h.api.loadPersonalSubscription();await h.click('road','80');assert.equal(h.posts().length,1);assert.equal(h.storage.get('emailDraft').requiresReview,true);assert.deepEqual(h.api.snapshot().emailPreferences.roads,['50','80']);await h.api.loadPersonalSubscription();assert.equal(h.posts().length,1);assert.equal(h.api.snapshot().localFollowDraft.requiresReview,true);const reload=harness([{signedIn:false}],h.storage);await reload.api.loadPersonalSubscription();assert.deepEqual(reload.api.snapshot().emailPreferences.roads,['80']);assert.equal(reload.posts().length,0);
});


test('review approval is reset across sign-out and a different signed-in account',async()=>{
 const first=person(),second=person({...defaults(),roads:['88']},{email:'other@example.test',accountEmail:'other@example.test'}),h=harness([outage,first,{signedIn:false},second]);await h.api.loadPersonalSubscription();await h.click('road','80');await h.api.loadPersonalSubscription();h.api.reviewLocalDraft();assert.equal(h.api.snapshot().localDraftReviewed,true);await h.api.loadPersonalSubscription();assert.equal(h.api.snapshot().localDraftReviewed,false);assert.equal(h.node('#personalEmail').textContent,'');await h.api.loadPersonalSubscription();assert.equal(h.api.snapshot().localDraftReviewed,false);assert.equal(h.node('#savePersonalAlerts').disabled,true);assert.deepEqual(h.api.snapshot().emailPreferences.roads,['88','80']);await h.api.savePersonalSubscription(true,true);assert.equal(h.posts().length,0);
});

test('whole-resort choices prune superseded lift and category draft changes',async()=>{
 const h=harness([outage]);await h.api.loadPersonalSubscription();await h.click('lift','heavenly','1');await h.click('category','heavenly','access');assert.equal(h.api.snapshot().localFollowDraft.actions.length,2);await h.click('resort','heavenly');assert.equal(h.api.snapshot().localFollowDraft.actions.length,0);assert.equal(h.api.snapshot().emailPreferences.resorts.heavenly,undefined);await h.click('resort','heavenly');assert.equal(h.api.snapshot().localFollowDraft.actions.length,1);await h.click('lift','heavenly','1');assert.equal(h.api.snapshot().localFollowDraft.actions.length,2);await h.click('resort','heavenly');assert.equal(h.api.snapshot().localFollowDraft.actions.length,0);
});

test('all-lifts category replaces individual draft choices and promotes a saved partial selection',async()=>{
 const p={...defaults(),resorts:{heavenly:{lifts:['2'],access:false,parking:false,operations:false}}},h=harness([person(p),outage,person(p)]);await h.api.loadPersonalSubscription();await h.api.loadPersonalSubscription();await h.click('lift','heavenly','3');await h.api.loadPersonalSubscription();h.api.reviewLocalDraft();await h.change({dataset:{personalKind:'lifts',personalId:'heavenly'},checked:true});assert.equal(h.api.snapshot().emailPreferences.resorts.heavenly.lifts,'all');assert.deepEqual(h.api.snapshot().localFollowDraft.actions.map(a=>[a.kind,a.point]),[['category','lifts']]);await h.change({dataset:{personalKind:'lifts',personalId:'heavenly'},checked:false});assert.deepEqual(h.api.snapshot().emailPreferences.resorts.heavenly.lifts,[]);assert.deepEqual(h.api.snapshot().localFollowDraft.actions.map(a=>[a.kind,a.point,a.selected]),[['category','lifts',false]]);assert.equal(h.posts().length,0);
});

test('unsupported report identifiers produce feedback rather than a silent Follow failure',async()=>{
 const h=harness([outage]);await h.api.loadPersonalSubscription();await h.click('lift','heavenly','bad/id');assert.equal(h.api.snapshot().localFollowDraft.actions.length,0);assert.match(h.toasts.at(-1),/could not be selected/);assert.equal(h.posts().length,0);
});

test('opening an email management link never silently applies existing device drafts',async()=>{
 const storage=new Map([['emailDraft',{version:1,actions:[{kind:'road',id:'80',point:'',selected:true}],requiresReview:false}]]),h=harness([person()],storage);h.context.window.tahoeEmailToken='private-email-link-fixture';await h.api.loadPersonalSubscription();assert.equal(h.posts().length,0);assert.equal(h.api.snapshot().localFollowDraft.requiresReview,true);assert.equal(h.api.snapshot().localDraftReviewed,false);assert.equal(h.node('#savePersonalAlerts').disabled,true);assert.deepEqual(h.api.snapshot().personalSubscription.preferences.roads,['50']);
});

test('Clear lift selections supports one resort or all while preserving other preferences and requiring an explicit save',async()=>{
 const choice={...defaults(),roads:['50'],resorts:{heavenly:{lifts:'all',access:true,parking:true,operations:false},kirkwood:{lifts:['1','3'],access:false,parking:false,operations:true}}};
 const h=harness([person(choice)]);await h.api.loadPersonalSubscription();
 h.api.clearEmailLifts('heavenly');let p=h.api.snapshot().emailPreferences;
 assert.deepEqual(p.resorts.heavenly,{lifts:[],access:true,parking:true,operations:false});
 assert.deepEqual(p.resorts.kirkwood.lifts,['1','3']);
 h.api.clearEmailLifts('all');p=h.api.snapshot().emailPreferences;
 assert.deepEqual(p.resorts.kirkwood,{lifts:[],access:false,parking:false,operations:true});
 assert.deepEqual(p.roads,['50']);assert.equal(h.posts().length,0);assert.equal(h.api.snapshot().personalChoiceEdits,true);
 assert.match(h.node('#personalResorts').innerHTML,/data-clear-email-lifts/);
});
test('Bulk clearing review-required lift choices retains the non-lift draft',async()=>{
 const h=harness([outage,person()]);await h.api.loadPersonalSubscription();await h.click('resort','heavenly');await h.api.loadPersonalSubscription();h.api.reviewLocalDraft();
 h.api.clearEmailLifts('all');const s=h.api.snapshot();
 assert.deepEqual(s.emailPreferences.resorts.heavenly,{lifts:[],access:true,parking:true,operations:false});
 assert.equal(s.localDraftReviewed,true);assert.equal(h.posts().length,0);
});
