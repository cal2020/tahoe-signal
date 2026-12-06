import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('app.html','utf8');
const resortConfig=html.slice(html.indexOf('const resorts='),html.indexOf('\nlet state='));
const resortController=html.slice(html.indexOf('function renderResorts(){'),html.indexOf('\nfunction normaliseEvent'));
function harness(responses){
 const nodes=new Map();let calls=0;const state={resortLoadState:'loading',resortFeeds:[],resortArchiveAvailable:null};
 const node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',innerHTML:''});return nodes.get(id)};
 const context=vm.createContext({state,fetch:async(url,options)=>{calls++;assert.equal(url,'/api/monitor/resorts');assert.ok(options.signal);let next=responses.shift();if(next instanceof Error)throw next;return typeof next==='function'?next():Response.json(next?.body??next,{status:next?.status||200})},AbortSignal,Response,Array,Error,
  tsq:node,tsqa:()=>[],mountainArt:()=>'<svg></svg>',esc:String,followControl:()=>'',time:()=> '5:00 PM',dateTime:v=>v||'Not supplied',liftRows:l=>l.map(l=>l.name).join(', '),categoryReport:()=>'<p>Access and parking source report</p>'});
 vm.runInContext(resortConfig+'\n'+resortController,context);return {state,node,context,load:()=>vm.runInContext('loadResorts()',context),get calls(){return calls}};
}
const feed=(id='heavenly')=>({id,name:'Heavenly',lifts:{open:1,total:2,holds:0,issuedAt:'2026-12-06T02:00:00Z',lifts:[{id:'1',name:'Actual source lift',status:'Open'}]},liftObservedAt:'2026-12-06T02:01:00Z',liftStale:false,posts:[],liftSource:'https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx'});
test('public application has no simulation control, payload or persisted-mode activation',()=>{
 assert.doesNotMatch(html,/state\.demo|toggleDemo|sampleHistory|SAMPLE REPORT|DEMO MODE|Explore demo|data-action="demo"|id="modeButton"/);
 const context=vm.createContext({load:(key,fallback)=>key==='demo'?true:fallback,ids:['80']});const declaration=html.slice(html.indexOf('let state='),html.indexOf('\nconst labels='));const storageHelper=html.slice(html.indexOf('function savedList('),html.indexOf('\nconst resorts='));vm.runInContext(storageHelper+'\n'+declaration,context);const state=vm.runInContext('state',context);assert.equal(state.demo,undefined);assert.equal(state.roads[0].status,'loading');assert.equal(state.roads[0].fetchedAt,undefined);
 assert.match(html,/<a class="mode"[^>]*data-go="sources"[^>]*>Official reports<\/a>/);
});
test('failed initial resort reads finish with explicit unavailable state and official links',async()=>{
 const h=harness([{status:503,body:{error:'Unavailable'}}]);await h.load();assert.equal(h.state.resortLoadState,'error');assert.match(h.node('#resortNotice').textContent,/unavailable right now/);assert.match(h.node('#mountainDetails').innerHTML,/https:\/\/www.skiheavenly.com/);assert.match(h.node('#mountainDetails').innerHTML,/palisadestahoe.com/);assert.doesNotMatch(h.node('#mountainDetails').innerHTML,/Connecting|Loading/);assert.doesNotMatch(h.node('#resortCards').innerHTML,/Connecting|CHECKING OPERATIONS/);
});
test('real fallback reports show available data separately from unavailable history and alerts',async()=>{
 const h=harness([{archiveAvailable:false,resorts:[feed()]}]);await h.load();assert.equal(h.state.resortLoadState,'ready');assert.equal(h.node('#resortNotice').textContent,'Live reports are available; change history and email alerts are temporarily unavailable.');assert.match(h.node('#mountainDetails').innerHTML,/Actual source lift/);assert.match(h.node('#resortCards').innerHTML,/1<\/b> \/ 2 reported lifts/);
});
test('empty or all-source-failed reads preserve last reports only as stale observations',async()=>{
 const h=harness([{archiveAvailable:false,resorts:[feed()]},{resorts:[]},{archiveAvailable:false,resorts:['heavenly','kirkwood','palisades','northstar'].map(id=>({id,lifts:null,liftStale:true,posts:[],relay:null}))}]);await h.load();await h.load();assert.equal(h.state.resortFeeds[0].lifts.open,1);assert.equal(h.state.resortFeeds[0].liftStale,true);assert.equal(h.state.resortLoadState,'error');assert.match(h.node('#resortNotice').textContent,/older observations/);assert.match(h.node('#mountainDetails').innerHTML,/STALE OBSERVATION/);await h.load();assert.equal(h.state.resortLoadState,'error');assert.doesNotMatch(h.node('#resortNotice').textContent,/Live reports are available/);assert.match(h.node('#mountainDetails').innerHTML,/Actual source lift/);
});
test('resort fetches are single-flight, recover after failure, and never wait for monitor status',async()=>{
 let resolve;const pending=new Promise(r=>resolve=r);const h=harness([()=>pending,new TypeError('Network failure'),{archiveAvailable:false,resorts:[feed()]}]);const first=h.load(),second=h.load();assert.equal(h.calls,1);assert.equal(h.state.resortLoadState,'loading');resolve(Response.json({resorts:[feed()]}));await Promise.all([first,second]);assert.equal(h.state.resortLoadState,'ready');await h.load();assert.equal(h.state.resortLoadState,'error');await h.load();assert.equal(h.state.resortLoadState,'ready');assert.equal(h.calls,3);
});
