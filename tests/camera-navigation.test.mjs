import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import worker from '../dist/server/index.js';

const html=readFileSync('app.html','utf8');
const line=prefix=>html.split('\n').find(value=>value.startsWith(prefix));
const cameraController=html.slice(html.indexOf('let cameraLoadPromise='),html.indexOf('\nfunction roadDetail'));
const camera=(name='Donner',route='I-80',url='https://cwwp2.dot.ca.gov/camera.jpg')=>({location:{locationName:name,route},inService:'true',imageData:{static:{currentImageURL:url}}});

test('public clean routes and aliases redirect into the requested dashboard view',async()=>{
 for(const [path,view] of [['cameras','cameras'],['live-cameras','cameras'],['weather','weather'],['roads','roads'],['road-conditions','roads'],['mountains','mountains'],['activity-log','history'],['my-alerts','alerts']]){
  for(const method of ['GET','HEAD']){
   const response=await worker.fetch(new Request('https://tahoe.test/'+path+'/?shared=1',{method}));
   assert.equal(response.status,302,path+' '+method);
   assert.equal(response.headers.get('Location'),'https://tahoe.test/?shared=1#'+view);
  }
 }
 assert.equal((await worker.fetch(new Request('https://tahoe.test/api/not-a-view'))).status,404,'API endpoints must not be redirected into a public view');
});

test('inherited object keys are not treated as public dashboard routes',async()=>{
 for(const path of ['constructor','toString','__proto__','hasOwnProperty']){const response=await worker.fetch(new Request('https://tahoe.test/'+path));assert.equal(response.status,200,path+' must keep the normal page fallback');assert.equal(response.headers.get('Location'),null)}
});

test('overview summary cards are real buttons whose clicks open cameras and the forecast',()=>{
 const cards=[...html.matchAll(/<button[^>]*class="stat"[^>]*>[\s\S]*?<\/button>/g)].map(match=>match[0]);
 assert.equal(cards.length,4);
 for(const [id,target] of [['roadStat','roads'],['snowStat','weather'],['camStat','cameras'],['watchStat','alerts']]){const card=cards.find(value=>value.includes('id="'+id+'"'));assert.ok(card,id+' must appear in a summary button');assert.match(card,new RegExp('<button[^>]*type="button"[^>]*data-go="'+target+'"'))}
 const views=['overview','roads','mountains','cameras','history','alerts','sources'].map(id=>({id:'view-'+id,classList:{toggle(name,on){this[name]=on}}}));
 let cameraLoads=0,forecastScrolls=0;const location={hash:'#overview'},state={view:'overview',cameras:[]};
 const context=vm.createContext({state,location,tsq:selector=>selector==='#mountainForecast'?{scrollIntoView(){forecastScrolls++}}:views.find(view=>'#'+view.id===selector),tsqa:selector=>selector==='.view'?views:[],loadCameras:()=>cameraLoads++,window:{scrollTo(){},history:{replaceState(a,b,hash){location.hash=hash}}},document:{addEventListener(event,handler){assert.equal(event,'click');this.click=handler}}});
 const clickController=html.slice(html.indexOf("document.addEventListener('click',"),html.indexOf("\ntsq('#savedRules').onchange"));
 vm.runInContext(line('function navigate(')+'\n'+line('function historyReplace(')+'\n'+clickController,context);
 for(const destination of ['cameras','weather'])vm.runInContext("document.click({target:{closest:()=>({dataset:{go:'"+destination+"'}})}})",context);
 assert.equal(cameraLoads,1);assert.equal(forecastScrolls,1);assert.equal(state.view,'overview');assert.equal(location.hash,'#weather');assert.equal(views.find(view=>view.id==='view-overview').classList.active,true);
});

function cameraHarness(responses=[]){
 const nodes=new Map(),signals=[],requests=[],imageHandlers=[],replacements=[];const state={cameras:[],camFilter:'all'};
 const node=selector=>{if(!nodes.has(selector))nodes.set(selector,{innerHTML:'',textContent:''});return nodes.get(selector)};
 const context=vm.createContext({state,URL,Date,Array,String,Error,Response,
  tsq:node,tsqa:selector=>selector==='.camera img'?[{addEventListener(event,handler){imageHandlers.push({event,handler})},replaceWith(value){replacements.push(value)}}]:[],time:()=> '9:00 PM',
  document:{createElement:()=>({className:'',textContent:''})},
  AbortSignal:{timeout(ms){const controller=new AbortController();signals.push({ms,controller});return controller.signal}},
  fetch:async(url,options)=>{requests.push({url,options});const next=responses.shift();if(next instanceof Error)throw next;return typeof next==='function'?next(url,options):Response.json(next?.body??next,{status:next?.status||200})}});
 vm.runInContext(line('const esc=')+'\n'+line('function setFeedBusy(')+'\n'+cameraController,context);
 return {context,state,node,requests,signals,imageHandlers,replacements,run:code=>vm.runInContext(code,context),load:()=>vm.runInContext('loadCameras()',context)};
}

test('camera URLs reject unsafe schemes, credentials and malformed sources and preserve valid query parameters',()=>{
 const h=cameraHarness();
 for(const value of ['javascript:alert(1)','http://example.test/camera.jpg','data:image/png,x','//example.test/a.jpg','not a URL','https://user:secret@example.test/a.jpg']){h.context.fixture=camera('Invalid','I-80',value);assert.equal(h.run('cameraSourceURL(fixture)'),'');assert.equal(h.run('cameraFrameURL(fixture)'),'')}
 h.state.cameraFrame=12345;h.context.fixture=camera('Valid','I-80','https://cwwp2.dot.ca.gov/camera.jpg?quality=high&ts_frame=old');
 const source=h.run('cameraSourceURL(fixture)'),frame=new URL(h.run('cameraFrameURL(fixture)'));
 assert.equal(source,'https://cwwp2.dot.ca.gov/camera.jpg?quality=high&ts_frame=old');assert.equal(frame.searchParams.get('quality'),'high');assert.deepEqual(frame.searchParams.getAll('ts_frame'),['12345']);
 h.context.fixture={imageData:{static:{currentImageUrl:'https://cwwp2.dot.ca.gov/alternate.jpg'}}};assert.equal(h.run('cameraSourceURL(fixture)'),'https://cwwp2.dot.ca.gov/alternate.jpg');
});

test('camera requests are single-flight with a 15 second abort signal and recover after a timeout',async()=>{
 let release;const pending=new Promise(resolve=>release=resolve);
 const h=cameraHarness([()=>pending,(_url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason))),{cameras:[camera()]}]);
 const first=h.load(),second=h.load();assert.equal(h.requests.length,1);assert.equal(h.signals[0].ms,15000);assert.equal(h.requests[0].url,'/api/cameras');assert.equal(h.requests[0].options.signal,h.signals[0].controller.signal);
 release(Response.json({cameras:[camera()],retrievedAt:'2026-12-06T05:00:00Z'}));await Promise.all([first,second]);assert.equal(h.state.cameras.length,1);assert.equal(h.node('#camStat').textContent,1);
 const failed=h.load();h.signals[1].controller.abort(new Error('Timed out'));await failed;assert.equal(h.node('#camStat').textContent,'—');assert.equal(h.state.cameras.length,0);assert.match(h.node('#cameraGrid').innerHTML,/feed is unavailable/);
 await h.load();assert.equal(h.requests.length,3);assert.equal(h.state.cameras.length,1);assert.equal(h.node('#camStat').textContent,1);
});

test('camera payload validation counts only usable URLs and rejects a malformed directory',async()=>{
 const h=cameraHarness([{cameras:[null,camera(),camera('Unsafe','I-80','http://example.test/a.jpg')],retrievedAt:'2026-12-06T05:00:00Z'},{cameras:{invalid:true}}]);
 await h.load();assert.equal(h.state.cameras.length,1);assert.equal(h.node('#camStat').textContent,1);assert.equal(h.state.cameraRetrievedAt,'2026-12-06T05:00:00Z');
 await h.load();assert.equal(h.state.cameras.length,0);assert.match(h.node('#cameraFreshness').textContent,/directory unavailable/i);
});

test('camera rendering filters highways, refreshes image URLs and labels offline source entries honestly',async()=>{
 const offline={...camera('Meyers & Echo','US-50','https://cwwp2.dot.ca.gov/meyers.jpg?size=large&angle=west'),inService:'false'};
 const h=cameraHarness([{cameras:[camera(),offline]}]);await h.load();h.state.camFilter='50';h.state.cameraFrame=4242;h.run('renderCameras()');
 const rendered=h.node('#cameraGrid').innerHTML;
 assert.match(rendered,/Meyers &amp; Echo/);assert.doesNotMatch(rendered,/Donner/);assert.match(rendered,/Marked offline by Caltrans/);assert.match(rendered,/href="https:\/\/cwwp2\.dot\.ca\.gov\/meyers\.jpg\?size=large&amp;angle=west"/);assert.match(rendered,/src="https:\/\/cwwp2\.dot\.ca\.gov\/meyers\.jpg\?size=large&amp;angle=west&amp;ts_frame=4242"/);assert.match(h.node('#cameraFreshness').textContent,/Directory retrieved.*Images refresh each minute.*offline image/);
 assert.equal(h.imageHandlers.at(-1).event,'error');h.imageHandlers.at(-1).handler();assert.match(h.replacements.at(-1).textContent,/Camera image unavailable.*QuickMap/);
 h.state.camFilter='88';h.run('renderCameras()');assert.match(h.node('#cameraGrid').innerHTML,/No matching camera images/);
});

test('public archive export cannot claim success or create a download during an outage',()=>{
 for(const state of [{},{historyAvailable:false},{historyAvailable:true,roadArchiveAvailable:false}]){
  const notices=[],dialogs=[];const context=vm.createContext({state,toast:value=>notices.push(value),modal:(title,body)=>dialogs.push({title,body}),document:{createElement(){throw Error('No download may be created')}}});vm.runInContext(line('function exportCSV('),context);vm.runInContext('exportCSV()',context);assert.deepEqual(notices,[]);assert.equal(dialogs.length,1);assert.equal(dialogs[0].title,'History export unavailable');assert.match(dialogs[0].body,/No file was downloaded/);
 }
});
