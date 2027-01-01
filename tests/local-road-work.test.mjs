import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCarsonWork,carsonWorkQuery,fetchCarsonWork,CARSON_WORK_MAP} from '../worker/local-road-work.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T02:15:00Z');
const fields=[{name:'OBJECTID',type:'esriFieldTypeOID'},...['street','description','activeincid'].map(name=>({name,type:'esriFieldTypeString'})),...['starttime','endtime','last_edited_date'].map(name=>({name,type:'esriFieldTypeDate'}))];
const row=(id,changes={})=>({attributes:{OBJECTID:id,street:'William Street/Hwy 50',description:'William Street between Carson Street and Airport Road will have restricted lanes from Monday – Sunday.',starttime:now-86400000,endtime:now+86400000,last_edited_date:now-3600000,activeincid:null,laneimpact:'All Lanes',pocemail:'hidden@example.test',...changes}});
const body=features=>({objectIdFieldName:'OBJECTID',fields,features});
test('municipal query uses only public road-work fields and the next 48 hours',()=>{
 const u=new URL(carsonWorkQuery(1,now));
 assert.equal(u.origin,'https://services5.arcgis.com');assert.match(u.pathname,/FeatureServer\/1\/query$/);assert.equal(u.searchParams.get('returnGeometry'),'false');assert.equal(u.searchParams.get('outFields'),'OBJECTID,street,description,starttime,endtime,last_edited_date,activeincid');assert.equal(u.searchParams.get('where'),"endtime >= TIMESTAMP '2027-01-01 02:15:00' AND starttime <= TIMESTAMP '2027-01-03 02:15:00'");
});
test('municipal notices preserve written restrictions without asserting lane closure from contradictory coded fields',()=>{
 const r=parseCarsonWork(body([row(644)]),'closures',now);assert.equal(r.status,'listed');assert.equal(r.listed,1);assert.equal(r.notices[0].description,row(644).attributes.description);assert.doesNotMatch(JSON.stringify(r),/All Lanes|pocemail|hidden@example/);assert.equal(r.notices[0].editedAt,new Date(now-3600000).toISOString());
});
test('empty replies with official object identifier, schema failures, truncation, duplicate records and invalid clocks stay distinct',()=>{
 assert.equal(parseCarsonWork({objectIdFieldName:'OBJECTID',features:[]},'detours',now).listed,0);
 for(const x of [{features:[]},{error:{code:403}},{...body([]),exceededTransferLimit:true},body([row(1),row(1)]),body([row(null)])])assert.equal(parseCarsonWork(x,'closures',now).status,'unavailable');
 const r=parseCarsonWork(body([row(1),row(2,{starttime:now+3*86400000}),row(3,{last_edited_date:now+1}),row(4,{endtime:now-1}),row(5,{description:null})]),'closures',now);assert.equal(r.status,'partial');assert.equal(r.invalid,4);assert.equal(r.notices.length,1);
});
test('all three municipal layers are separately verified and partial transport is disclosed',async()=>{
 const queried=[];const r=await fetchCarsonWork(async url=>{queried.push(url);if(url.includes('/0/query'))throw Error('Unavailable');return url.includes('/1/query')?body([row(644)]):{objectIdFieldName:'OBJECTID',features:[]}},()=>now);
 assert.equal(queried.length,3);assert.equal(r.source,CARSON_WORK_MAP);assert.equal(r.status,'partial');assert.deepEqual(r.layers.map(l=>[l.kind,l.status,l.listed]),[['closures','listed',1],['blocks','unavailable',null],['detours','listed',0]]);
});
test('road-work presentation is scoped, escaped, expires, and never claims real-time clearance',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const r=await fetchCarsonWork(async url=>url.includes('/1/query')?body([row(644),row(645,{street:'<img>',description:'<script>alert(1)</script>'})]):{objectIdFieldName:'OBJECTID',features:[]},()=>now);
 const html=app.run('municipalWorkReceipt('+JSON.stringify(r)+',false,'+now+')');assert.match(html,/2 published schedule records/);assert.match(html,/William Street between Carson Street and Airport Road will have restricted lanes/);assert.match(html,/Actual lane status is not verified/);assert.match(html,/city record edited/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>|All Lanes/);
 assert.match(app.run('municipalWorkReceipt('+JSON.stringify(r)+',false,'+(now+300001)+')'),/not verified/);
 const empty=await fetchCarsonWork(async()=>({objectIdFieldName:'OBJECTID',features:[]}),()=>now);assert.match(app.run('municipalWorkReceipt('+JSON.stringify(empty)+',false,'+now+')'),/does not establish clear roads/);
 assert.match(app.run('municipalWorkMarkup()'),/Carson City, NV.*Official road-closure map.*Placer County, CA/);
 assert.match(app.run("municipalWorkMarkup('heavenly','stage',['US-50','SR-207'],'carson')"),/Carson City/);assert.equal(app.run("municipalWorkMarkup('heavenly','stage',['US-50','SR-207'],'stateline')"),'');
 assert.doesNotMatch(app.run("municipalWorkMarkup('northstar','village',['80','267'],'truckee')"),/Carson City/);
 app.run("navigate('roads')");await app.settle();assert.match(app.elements.get('localRoadWork').innerHTML,/official map/i);
});

test('Reno separately queries its three published layers once and preserves the schedule narrative',async()=>{
 const {fetchRenoWork,renoWorkQuery,RENO_WORK_MAP}=await import('../worker/local-road-work.js');
 const calls=[],r=await fetchRenoWork(async url=>{calls.push(url);return url.includes('/1/query')?body([row(4907,{street:'S. Virginia St',description:'Lane restrictions from 7:00 PM to 7:00 AM; one lane in each direction during construction.',last_edited_date:now-75*86400000})]):body([])},()=>now);
 assert.equal(r.source,RENO_WORK_MAP);assert.equal(r.scope,'Reno municipal road work');assert.equal(r.status,'listed');
 assert.deepEqual(calls,[renoWorkQuery(1,now),renoWorkQuery(0,now),renoWorkQuery(2,now)]);
 assert.deepEqual(r.layers.map(l=>[l.kind,l.listed]),[['projects',1],['maintenance',0],['detours',0]]);
 assert.ok(calls.every(s=>s.startsWith('https://pwmaps.reno.gov/server/rest/services/PublicWorks/Reno_Road_Construction_VIEW/MapServer/')&&new URL(s).searchParams.get('returnGeometry')==='false'));
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const html=app.run('municipalWorkReceipt('+JSON.stringify(r)+',false,'+now+',"reno")');assert.match(html,/1 published schedule record/);assert.match(html,/7:00 PM to 7:00 AM/);assert.match(html,/Actual lane status is not verified/);assert.match(html,/city record edited/);
 assert.match(app.run('municipalWorkMarkup()'),/Carson City, NV.*Reno, NV.*Official construction map.*Placer County, CA/);
 assert.match(app.run("municipalWorkMarkup('rose','main',['SR-431'],'reno')"),/Reno, NV/);assert.doesNotMatch(app.run("municipalWorkMarkup('rose','main',['SR-431'],'reno')"),/Carson City, NV/);
 assert.doesNotMatch(app.run("municipalWorkMarkup('northstar','village',['80','267'],'truckee')"),/Reno, NV/);
 assert.match(app.run('municipalWorkReceipt('+JSON.stringify(r)+',false,'+(now+300001)+',"reno")'),/not verified/);
});
