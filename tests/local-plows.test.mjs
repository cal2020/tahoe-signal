import test from 'node:test';
import assert from 'node:assert/strict';
import {parseLocalPlows,fetchLocalPlows,LOCAL_PLOW_QUERY,LOCAL_PLOW_STATS_QUERY,LOCAL_PLOW_EXTENT,readLocalPlowJSON} from '../worker/local-plows.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T01:50:50Z');
const fields=[{name:'OBJECTID',type:'esriFieldTypeOID'},{name:'LastLocationTime',type:'esriFieldTypeDate'}];
const row=(OBJECTID,LastLocationTime)=>({attributes:{OBJECTID,LastLocationTime,VehicleType:'not exposed',private:'not exposed'},geometry:{x:1,y:2}});
const body=features=>({fields,features});
const stats=(count,latest)=>({fields:[{name:'equipment_count',type:'esriFieldTypeInteger'},{name:'latest_gps',type:'esriFieldTypeDate'}],features:[{attributes:{equipment_count:count,latest_gps:latest}}]});
const reconciled=async (rows,summary,clock=()=>now)=>fetchLocalPlows(async url=>url===LOCAL_PLOW_STATS_QUERY?summary:rows,clock);
test('Public county map query scopes the published Incline extent and returns only aggregate GPS timestamps',async()=>{
 const u=new URL(LOCAL_PLOW_QUERY);assert.equal(u.searchParams.get('geometry'),LOCAL_PLOW_EXTENT);assert.equal(u.searchParams.get('returnGeometry'),'false');assert.equal(u.searchParams.get('outFields'),'OBJECTID,LastLocationTime');
 const calls=[];const result=await fetchLocalPlows(async url=>{calls.push(url);if(url===LOCAL_PLOW_QUERY)return body([row(1,now-30000),row(2,now-1600000)]);assert.equal(url,LOCAL_PLOW_STATS_QUERY);return stats(2,now-30000)},()=>now);assert.deepEqual(calls,[LOCAL_PLOW_QUERY,LOCAL_PLOW_STATS_QUERY]);assert.equal(result.agreement.state,'matched');
 assert.equal(result.status,'listed');assert.equal(result.listed,2);assert.deepEqual(result.observations,[new Date(now-30000).toISOString(),new Date(now-1600000).toISOString()]);assert.doesNotMatch(JSON.stringify(result),/OBJECTID|geometry|private|VehicleType/);
});
test('Bad, truncated, duplicate, missing identity or schema-changed source responses are not reported as zero equipment',()=>{
 for(const x of [{error:{code:403}},{...body([]),exceededTransferLimit:true},{features:[]},body([row(1,now),row(1,now)]),body([row(null,now)])]){
  const r=parseLocalPlows(x,now);assert.equal(r.status,'unavailable');assert.equal(r.listed,null);
 }
 const partial=parseLocalPlows(body([row(1,now-1),row(2,now+1),row(3,null)]),now);assert.equal(partial.status,'partial');assert.equal(partial.invalid,2);assert.equal(partial.observations.length,1);
 const empty=parseLocalPlows(body([]),now);assert.equal(empty.status,'listed');assert.equal(empty.listed,0);
});
test('Routes offer relevant municipality sources without treating the maps as highway or resort road coverage',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const all=app.run('localPlowMarkup()');assert.match(all,/geotab\.com\/#\/truckee/);assert.match(all,/geotab\.com\/#\/southlaketahoe/);assert.match(all,/washoe\.gov|washoecounty\.gov/);assert.match(all,/do not verify a clear, treated or passable road/);
 const north=app.run("localPlowMarkup('northstar','village',['80','267'])");assert.match(north,/Truckee, CA/);assert.doesNotMatch(north,/South Lake Tahoe, CA/);
 const south=app.run("localPlowMarkup('heavenly','ca',['50'])");assert.match(south,/South Lake Tahoe, CA/);assert.doesNotMatch(south,/Truckee, CA/);
 const stage=app.run("localPlowMarkup('heavenly','stage',['US-50','SR-207'])");assert.equal(stage,'');
 assert.match(app.run("localPlowMarkup('rose','main',['SR-431'])"),/Incline Village/);
 app.run("navigate('roads')");await app.settle();assert.match(app.elements.get('localPlows').innerHTML,/Local snow removal/);
});
test('Foreground receipt labels fresh GPS reports, not snow clearance, and expires both read and observation times',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const data=await reconciled(body([row(1,now-60000),row(2,now-16*60000),row(3,null)]),stats(3,now-60000));
 const markup=(d,f=false,t=now)=>app.run('localPlowReceiptMarkup('+JSON.stringify(d)+','+f+','+t+')');
 assert.match(markup(data),/1 recent GPS report<\/strong> of 3 listed.*incomplete timestamps/);
 assert.match(markup(data,false,now+5*60000+1),/not verified/);
 assert.match(markup(data,true),/not verified/);assert.match(markup({...data,observations:[new Date(now+1).toISOString()]}),/not verified/);
 assert.match(markup(await reconciled(body([row(1,now-16*60000)]),stats(1,now-16*60000))),/0 recent GPS reports.*No recent position verified/);
 assert.match(markup(await reconciled(body([]),stats(0,null))),/0 recent GPS reports.*No recent position verified/);
});

test('A matching row count and newest timestamp are both required, including empty results',async()=>{
 const raw=body([row(1,now-120000)]);
 assert.equal((await reconciled(raw,stats(1,now-120000))).agreement.state,'matched');
 for(const [rows,summary] of [[body([]),stats(1,now-120000)],[raw,stats(0,null)],[raw,stats(1,now-60000)],[raw,stats(1,null)],[body([row(1,undefined)]),stats(1,null)]]){
  const r=await reconciled(rows,summary);assert.equal(r.status,'disputed');assert.equal(r.listed,null);assert.deepEqual(r.observations,[]);assert.equal(r.agreement.state,'disputed');
 }
 const empty=await reconciled(body([]),stats(0,null));assert.equal(empty.status,'listed');assert.equal(empty.listed,0);assert.equal(empty.agreement.state,'matched');
 const invalid=await reconciled(body([row(1,now+1)]),stats(1,now+1));assert.equal(invalid.status,'partial');assert.deepEqual(invalid.observations,[]);
 for(const summary of [null,{error:{code:403}},stats(101,null),stats(0,now),stats(1,'bad'),{...stats(1,now),exceededTransferLimit:true}]){
  const r=await reconciled(raw,summary);assert.equal(r.status,'unavailable');assert.equal(r.agreement.state,'unavailable');assert.equal(r.listed,null);
 }
});
test('Count and newest time query has the exact same scope; no geometry or equipment identities returned',()=>{
 const u=new URL(LOCAL_PLOW_QUERY),s=new URL(LOCAL_PLOW_STATS_QUERY);
 for(const k of ['where','geometry','geometryType','inSR','spatialRel','returnGeometry','cacheHint'])assert.equal(u.searchParams.get(k),s.searchParams.get(k));
 assert.equal(s.searchParams.get('returnGeometry'),'false');assert.equal(s.searchParams.has('outFields'),false);
 assert.deepEqual(JSON.parse(s.searchParams.get('outStatistics')).map(x=>[x.statisticType,x.onStatisticField]),[['count','OBJECTID'],['max','LastLocationTime']]);
});
test('Disputed sources and pre-upgrade cached receipts cannot appear as zero equipment',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const r=await reconciled(body([]),stats(1,now-1000));
 assert.match(app.run('localPlowReceiptMarkup('+JSON.stringify(r)+',false,'+now+')'),/counts or GPS times disagree.*not verified/);
 assert.match(app.run('localPlowReceiptMarkup('+JSON.stringify(parseLocalPlows(body([]),now))+',false,'+now+')'),/not verified/);
 const empty=await reconciled(body([]),stats(0,null));
 assert.match(app.run('localPlowReceiptMarkup('+JSON.stringify(empty)+',false,'+now+')'),/empty map result does not establish that no equipment is operating/);
});
test('Public endpoint bypasses existing Worker cache, requests fresh rows and statistics, and emits no-store',async()=>{
 const {default:worker}=await import('../dist/server/index.js');
 const orig=globalThis.fetch,prior=Object.getOwnPropertyDescriptor(globalThis,'caches'),seen=[],writes=[];
 let count=0;
 globalThis.fetch=async(url,opts)=>{seen.push({url:String(url),cache:opts.cache,header:opts.headers['Cache-Control']});return Response.json(String(url)===LOCAL_PLOW_STATS_QUERY?stats(count,null):body(Array.from({length:count},(_,i)=>row(i+1,null))))};
 Object.defineProperty(globalThis,'caches',{configurable:true,value:{default:{match:async()=>{throw Error('Must not look up cache')},put:async()=>{throw Error('Must not cache')}}}});
 try{
  for(const c of [0,1]){count=c;const res=await worker.fetch(new Request('https://tahoe.test/api/local-plows'),{},{waitUntil:p=>writes.push(p)});assert.equal(res.status,200);assert.equal(res.headers.get('Cache-Control'),'no-store');const b=await res.json();assert.equal(b.listed,c);assert.equal(b.agreement.state,'matched')}
  assert.equal(writes.length,0);assert.equal(seen.length,4);assert.ok(seen.every(x=>x.cache==='no-store'&&x.header==='no-cache'));assert.equal(seen.filter(x=>x.url===LOCAL_PLOW_STATS_QUERY).length,2);
 }finally{globalThis.fetch=orig;if(prior)Object.defineProperty(globalThis,'caches',prior);else delete globalThis.caches}
});

test('Browser aggregate request matches the official server scope with no identities or locations',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const url=app.run('countyPlowAggregateURL()');assert.equal(url,LOCAL_PLOW_STATS_QUERY);
 const {documentPolicy}=await import('../dist/server/index.js');
 const policy=documentPolicy('test');assert.ok(policy.includes(url.split('?')[0]));
 assert.ok(!policy.includes('https://utility.arcgis.com '));
});
test('Browser and server GPS count mismatch remains visible, with only the independent county aggregate shown',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const zero=await reconciled(body([]),stats(0,null)),one=await reconciled(body([row(1,now-30000)]),stats(1,now-30000));
 const direct=app.run('countyPlowAggregate('+JSON.stringify(stats(1,now-30000))+','+now+')');
 const render=(d,c,f=false,t=now)=>app.run('localPlowCombinedMarkup('+JSON.stringify(d)+','+f+','+JSON.stringify(c)+','+t+')');
 const bad=render(zero,direct);assert.match(bad,/cannot be reconciled.*not verified/);assert.match(bad,/Direct county map: 1 GPS row listed/);assert.doesNotMatch(bad,/0 recent GPS reports/);
 assert.match(render(one,direct),/County map and Ridgepop server agree/);assert.match(render(one,null),/Direct county map comparison unavailable/);
 assert.match(render(one,direct,true),/cannot be reconciled/);
 assert.match(render(one,direct,false,now+300001),/comparison unavailable/);
 for(const b of [stats(0,now),stats(101,null),stats(1,now+1),{...stats(1,now),exceededTransferLimit:true}])assert.equal(app.run('countyPlowAggregate('+JSON.stringify(b)+','+now+')'),null);
});

test('Browser shows both same-count observation clocks without declaring independent agreement',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const one=await reconciled(body([row(1,now-40000)]),stats(1,now-40000));
 const direct=app.run('countyPlowAggregate('+JSON.stringify(stats(1,now-30000))+','+now+')');
 const html=app.run('localPlowCombinedMarkup('+JSON.stringify(one)+',false,'+JSON.stringify(direct)+','+now+')');
 assert.match(html,/same number of GPS rows \(1\).*observation times differ/);
 assert.match(html,/not independently verified/);assert.match(html,/Ridgepop newest/);assert.match(html,/Direct county map: 1 GPS row listed/);assert.doesNotMatch(html,/server agree/);
});
