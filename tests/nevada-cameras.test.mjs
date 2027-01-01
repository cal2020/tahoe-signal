import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';
import {normalizeNevadaCameras,fetchNevadaCameras,NV_CAMERA_ROUTES} from '../worker/nevada-cameras.js';
import worker from '../dist/server/index.js';
const now=Date.parse('2026-12-31T20:00:00Z');
const row=(id,roadway,lat,lon,overrides={})=>({id,DT_RowId:String(id),region:'Reno',state:'Nevada',roadway,visible:true,lastUpdated:'2026-12-31T19:59:00Z',latLng:{geography:{coordinateSystemId:4326,wellKnownText:`POINT (${lon} ${lat})`}},images:[{id,imageUrl:'/map/Cctv/'+id,disabled:false,blocked:false}],...overrides});
const rows=[row(1,'I80 @ Verdi',39.51,-119.95),row(2,'US50 @ Spooner',39.104,-119.896),row(3,'SR431 Mt Rose Summit',39.31,-119.9),row(4,'SR-207 Kingsbury RWIS',38.96,-119.85),row(5,'SR-28 @ Sand Harbor',39.19,-119.92),row(6,'I580 @ SR431',39.40,-119.75),row(7,'SR88 @ SR756',38.91,-119.78),row(8,'I-80 @ Lovelock',40.18,-118.47),row(9,'US50A @ Nevada Pacific',39.60,-119.20),row(10,'I-580 Duck Hill Test Video',39.20,-119.79),row(11,'US395 @ Oddie',39.55,-119.79),row(12,'SR-431 @ Other',39.30,-119.9,{region:'Las Vegas'}),row(13,'I80 @ Kietzke',39.53,-119.77,{visible:false}),row(14,'I80 @ Rock Blvd',39.53,-119.76,{images:[{id:14,imageUrl:'https://evil.test/image',disabled:false,blocked:false}]})];
const fixtures=[...rows,...Array.from({length:200},(_,n)=>row(100+n,'unrelated',39,-119,{region:'Elko'}))];
const fixtureFetch=(items=fixtures,mutate=(p)=>p)=>async url=>{const u=new URL(url);assert.equal(u.origin,'https://www.nvroads.com');assert.equal(u.pathname,'/List/GetData/Cameras');assert.equal(u.searchParams.has('key'),false);const q=JSON.parse(u.searchParams.get('query'));assert.equal(q.length,100);assert.equal(q.search.value,'');return mutate({recordsFiltered:items.length,recordsTotal:items.length,data:items.slice(q.start,q.start+100)},q)};
test('all six required groups plus SR-88; exact primary roads, bounds, aliases, no test or out-of-scope cameras, timestamps withheld',()=>{
 const d=normalizeNevadaCameras(rows,new Date(now).toISOString());assert.equal(d.directoryComplete,true);assert.deepEqual(d.groups.map(g=>g.route),NV_CAMERA_ROUTES);assert.deepEqual(d.groups.map(g=>g.count),[3,1,1,1,1,1,1]);assert.equal(d.cameras.length,9);
 assert.equal(d.cameras.find(c=>c.id==='13').sourceStatus,'disabled');assert.equal(d.cameras.find(c=>c.id==='13').imageURL,null);assert.equal(d.cameras.find(c=>c.id==='14').sourceStatus,'unknown');assert.equal(d.cameras.find(c=>c.id==='14').imageURL,null);
 for(const c of d.cameras){assert.equal(c.observedAt,null);assert.equal(c.imageFreshness,'unknown');assert.equal(c.sourceURL,'https://www.nvroads.com/map#camera-'+c.id)}
});
test('all pages are required; zero group distinct from source outage',async()=>{
 const d=await fetchNevadaCameras(fixtureFetch(),()=>now);assert.equal(d.statewideCount,214);assert.equal(d.cameras.length,9);assert.equal(d.retrievedAt,new Date(now).toISOString());assert.equal(d.unavailable,false);
 const noSR88=await fetchNevadaCameras(fixtureFetch(fixtures.filter(r=>r.id!==7)),()=>now);assert.equal(noSR88.groups.at(-1).count,0);assert.equal(noSR88.unavailable,false);
 for(const bad of [fixtureFetch(fixtures,(p,q)=>q.start===100?{...p,data:p.data.slice(1)}:p),fixtureFetch(fixtures,(p,q)=>q.start===100?{...p,recordsFiltered:215}:p),fixtureFetch(fixtures,(p,q)=>q.start===100?{...p,data:[fixtures[0],...p.data.slice(1)]}:p),fixtureFetch(fixtures,(p,q)=>{if(q.start===100)throw Error('timeout');return p}),fixtureFetch([])]){
  const failed=await fetchNevadaCameras(bad,()=>now);assert.equal(failed.unavailable,true);assert.equal(failed.directoryComplete,false);assert.equal(failed.retrievedAt,null);assert.deepEqual(failed.cameras,[]);assert.ok(failed.groups.every(g=>g.count===null));
 }
});
test('public API returns only Nevada camera metadata and fixed source links',async()=>{
 const prev=globalThis.fetch;globalThis.fetch=async url=>Response.json(await fixtureFetch()(url));try{const r=await worker.fetch(new Request('https://ridgepop.com/api/nevada-cameras'));assert.equal(r.status,200);const d=await r.json();assert.equal(d.statewideCount,214);assert.equal(d.cameras.length,9);assert.equal(d.cameras.find(c=>c.id==='2').imageURL,'https://www.nvroads.com/map/Cctv/2');assert.equal(d.cameras[0].lastUpdated,undefined)}finally{globalThis.fetch=prev}
});
test('Nevada camera view is independent, selectable and image retrieval is opt-in',async()=>{
 const html=readFileSync('app.html','utf8'),script=html.slice(html.indexOf('const nvCameraRoutes='),html.indexOf('function wxCloseRadar()'));
 const nodes=new Map(),gets=[];let response=normalizeNevadaCameras(rows,new Date().toISOString());const node=s=>{if(!nodes.has(s))nodes.set(s,{hidden:false,innerHTML:'',textContent:'',replaceChildren(e){this.child=e}});return nodes.get(s)};
 const c=vm.createContext({Date,AbortSignal,tsq:node,tsqa:()=>[],dateTime:()=> '7:00 PM PT',esc:s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;'),fetch:async url=>{gets.push(url);return Response.json(response)},document:{createElement:()=>({style:{},remove(){this.removed=true}})}});vm.runInContext(html.slice(html.indexOf('function mapFresh(at,max)'),html.indexOf('// Approximate town and resort base reference points'))+script,c);
 await vm.runInContext('loadNevadaCameras()',c);assert.deepEqual(gets,['/api/nevada-cameras']);assert.match(node('#nvCameraStatus').textContent,/9 camera listings across 7 of 7/);assert.match(node('#nvCameraRoute').innerHTML,/SR-88 · 1/);assert.match(node('#nvCameraSelect').innerHTML,/Spooner/);assert.equal(node('#nvCameraImage').child,undefined);
 vm.runInContext("nvCameraView.selected='2';renderNvCameraDetail()",c);assert.match(node('#nvCameraDetail').innerHTML,/Load source image/);assert.equal(node('#nvCameraImage').child,undefined);node('#nvCameraImageButton').onclick();assert.equal(node('#nvCameraImage').child.src,'https://www.nvroads.com/map/Cctv/2');node('#nvCameraImage').child.onload();assert.match(node('#nvCameraImageStatus').textContent,/Capture time and current road surface are unverified/);
 node('#nvCameraImage').child.onerror();assert.match(node('#nvCameraImageStatus').textContent,/Image unavailable/);
 response={...response,retrievedAt:new Date(Date.now()-6*60000).toISOString()};await vm.runInContext('loadNevadaCameras(true)',c);assert.equal(node('#nvCameraControls').hidden,true);assert.match(node('#nvCameraStatus').textContent,/unavailable or incomplete/);
 response={...response,unavailable:true,directoryComplete:false};await vm.runInContext('loadNevadaCameras(true)',c);assert.equal(node('#nvCameraControls').hidden,true);assert.match(node('#nvCameraStatus').textContent,/unavailable or incomplete/);
 assert.match(html,/data-nv-camera-route=/);
});
test('Nevada camera API rejects modifying methods and nested routes; source failures are not cached',async()=>{
 const prev=globalThis.fetch;globalThis.fetch=async()=>{throw Error('source timeout')};try{
  assert.equal((await worker.fetch(new Request('https://ridgepop.com/api/nevada-cameras',{method:'POST'}))).status,405);
  assert.equal((await worker.fetch(new Request('https://ridgepop.com/api/nevada-cameras/invalid'))).status,404);
  const failed=await worker.fetch(new Request('https://ridgepop.com/api/nevada-cameras'));assert.equal(failed.headers.get('Cache-Control'),'no-store');assert.equal((await failed.json()).unavailable,true);
 }finally{globalThis.fetch=prev}
});
