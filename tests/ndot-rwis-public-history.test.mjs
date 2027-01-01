import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectRWISPage,inspectRWISScript,checkRWISPublicHistory,probeReviewedRawStations,inspectRawStation} from '../scripts/check-ndot-rwis-public-history.mjs';
const root='https://rwis.its.nv.gov/RWIS/',now=Date.parse('2027-01-01T20:00Z');
const html=`<!doctype html><title>Table View - Nevada DOT RWIS</title>
<select id="Region"><option value="1">District 1</option><option value="2">District 2</option><option value="3">District 3</option></select>
<a href="/RWIS/TableView">Table View</a><a href="/RWIS/Account/Login">Login</a>
<script src="/RWIS/js/table.js?v=assetVersion"></script><script src="/RWIS/js/graph.js"></script>
<script src="https://external.example/evil.js"></script><script src="/RWIS/js/auth.js"></script>
<script src="/RWIS/js/ignored.js?token=SECRET"></script><script src="/RWIS/js/jquery.js"></script>
<script>$.getJSON('/RWIS/api/EssFlash/GetLatestByCenterId?id=2');</script>`;
const script=`$.getJSON('/RWIS/api/EssHistory/GetValues?essId=12&start=private&end=private');
const more = "EssHistory/GetGraph"; const notAllowed = "/RWIS/api/Account/GetToken"; const unknown = "https://external.example/RWIS/api/Ess/GetData";`;
test('static public view discovers only explicit safe scripts, region choices and read-path leads',()=>{
 const page=inspectRWISPage(html,root+'TableView');
 assert.equal(page.state,'public-view-observed');assert.deepEqual(page.assets,[root+'js/table.js?v=assetVersion',root+'js/graph.js']);
 assert.deepEqual(page.regionOptions,[{id:1,label:'District 1'},{id:2,label:'District 2'},{id:3,label:'District 3'}]);
 assert.deepEqual(page.visibleLinks,['/RWIS/TableView']);
 assert.deepEqual(page.inlineLeads,[{path:'/RWIS/api/EssFlash/GetLatestByCenterId',scope:'explicit-api-path',method:'get-syntax',queryNames:['id'],binding:{syntax:'getjson',parameters:[]}}]);
 const leads=inspectRWISScript(script,root+'TableView');
 assert.ok(leads.some(x=>x.path==='/RWIS/api/EssHistory/GetValues'&&x.scope==='explicit-api-path'&&x.queryNames.join(',')==='end,essId,start'));
 assert.ok(leads.some(x=>x.path==='EssHistory/GetGraph'&&x.scope==='relative-fragment'));
 assert.doesNotMatch(JSON.stringify(leads),/private|external\.example|GetToken/);
});
const pageResponse=()=>new Response(html,{headers:{'Content-Type':'text/html'}});
const scriptResponse=()=>new Response(script,{headers:{'Content-Type':'application/javascript'}});
test('probe only reads documented pages and linked static JS, never candidate API, login or token paths',async()=>{
 const calls=[];
 const r=await checkRWISPublicHistory({clock:()=>now,fetcher:async (url,opts)=>{
  calls.push(url);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');assert.equal(opts.cache,'no-store');assert.equal(opts.body,undefined);
  return url===root||url===root+'TableView'?pageResponse():scriptResponse();
 }});
 assert.deepEqual(calls,[root+'TableView',root,root+'js/table.js?v=assetVersion',root+'js/graph.js']);
 assert.equal(r.requests,4);assert.equal(r.status,'ndot-rwis-public-path-leads');assert.ok(r.leadCount>=3);assert.doesNotMatch(JSON.stringify(r),/assetVersion|SECRET|private|external\.example/);
});
test('denial stops all further same-host reads; untrusted HTML and invalid media produce no API lead',async()=>{
 const calls=[];const r=await checkRWISPublicHistory({clock:()=>now,fetcher:async url=>{calls.push(url);return new Response('',{status:403})}});
 assert.deepEqual(calls,[root+'TableView']);assert.equal(r.status,'ndot-rwis-discovery-refused');assert.equal(r.denied.httpStatus,403);
 const blocked=await checkRWISPublicHistory({clock:()=>now,fetcher:async url=>new Response('<title>Login</title><script src="/RWIS/js/graph.js"></script>',{headers:{'Content-Type':'text/html'}})});
 assert.equal(blocked.requests,2);assert.deepEqual(blocked.assets,[]);assert.equal(blocked.leadCount,0);
 const body=await checkRWISPublicHistory({clock:()=>now,fetcher:async url=>new Response(html,{headers:{'Content-Type':'text/html','Content-Length':'9000000'}})});
 assert.equal(body.requests,2);assert.equal(body.pages[0].state,'unreadable-or-size-limit');assert.equal(body.leadCount,0);
});

test('GET binding discovery exports only reviewed station parameter references, never opaque request values',()=>{
 const body=`$.getJSON("/RWIS/api/EssRawData/GetLatestById", { id: selected.EssId, token: secret });
 $.ajax({url:"/RWIS/api/EssFlash/GetLatestByEssId",type:"GET",data:{id:essId}});
 $.get("/RWIS/api/EssInventory/GetAll");
 $.post("/RWIS/api/EssRawData/GetLatestById", {id:session.id});`;
 const leads=inspectRWISScript(body,root+'TableView');
 assert.ok(leads.some(x=>x.path==='/RWIS/api/EssRawData/GetLatestById'&&x.binding?.syntax==='getjson'&&x.binding.parameters.some(p=>p.parameter==='id'&&p.reference==='selected.EssId')));
 assert.ok(leads.some(x=>x.path==='/RWIS/api/EssFlash/GetLatestByEssId'&&x.binding?.syntax==='ajax-get'&&x.binding.parameters.some(p=>p.reference==='essId')));
 assert.ok(leads.some(x=>x.path==='/RWIS/api/EssInventory/GetAll'&&x.binding?.syntax==='get'));
 assert.doesNotMatch(JSON.stringify(leads),/secret|session\.id|token/);
});

test('station syntax receipt redacts arbitrary literals, values and non-reviewed identifiers',()=>{
 const leads=inspectRWISScript('$.ajax({ url: prefix + "/RWIS/api/EssRawData/GetLatestById", type: "GET", data: { id: selected.EssId, secretToken: "PRIVATE-VALUE"}, arbitraryIdentifier: 91928483});',root);
 const row=leads.find(x=>x.path==='/RWIS/api/EssRawData/GetLatestById');
 assert.ok(row.syntax.before.includes('ajax'));assert.ok(row.syntax.after.includes('EssId'));assert.ok(row.syntax.after.includes('"GET"'));
 assert.doesNotMatch(JSON.stringify(row.syntax),/secretToken|PRIVATE-VALUE|arbitraryIdentifier|91928483|prefix/);
});

test('recognizes prefixed official GET with literal station path and immediate id data object',()=>{
 const leads=inspectRWISScript('function f(id){return $.ajax({type:"GET",url:host + "/RWIS/api/EssRawData/GetLatestById",data:{"id":id},cache:false});}',root);
 assert.deepEqual(leads[0].binding,{syntax:'ajax-prefixed-get',parameters:[{parameter:'id',reference:'id'}]});
});

const rawLead={assets:[{path:'/RWIS/Scripts/Map/Index.js',state:'read',leads:[{path:'/RWIS/api/EssRawData/GetLatestById',binding:{syntax:'ajax-prefixed-get',parameters:[{parameter:'id',reference:'id'}]}}]}]};
const spooner={EssId:54,CenterId:2,DeviceDescription:'US-50 Spooner Summit'};
const rose={EssId:227,CenterId:2,DeviceDescription:'SR-431 Mt Rose Summit'};
const json=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}});
test('research probe requires the observed map GET binding and current roster identity, only reads selected station IDs',async()=>{
 const calls=[];const fetcher=async (url,opts)=>{
  calls.push(url);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');
  if(url.includes('GetLatestByCenterId'))return json([[spooner],[{...rose,DeviceDescription:'Foreign station'}]]);
  return json([{...spooner,Parameter:'essSurfaceTemperature',DateTime:new Date(now-60000).toISOString(),IsActive:true,Value:31,ValueError:-999,SensorAvailability:'SENSOR AVAILABLE',DataThere:'SENSOR AVAILABLE',privateToken:'SECRET'}]);
 };
 const blocked=await probeReviewedRawStations({assets:[]},{fetcher,clock:()=>now});assert.equal(blocked.status,'public-binding-unverified');assert.equal(calls.length,0);
 const r=await probeReviewedRawStations(rawLead,{fetcher,clock:()=>now});
 assert.deepEqual(calls,[root+'api/EssFlash/GetLatestByCenterId?id=2',root+'api/EssRawData/GetLatestById?id=54']);
 assert.equal(r.stations[0].schema.recentActiveSurfaceQualityFlagRows,1);
 assert.equal(r.stations[0].schema.surfaceParameterRows,1);
 assert.equal(r.stations[1].state,'official-roster-identity-unverified');assert.equal(r.stations.length,6);assert.ok(r.stations.slice(1).every(x=>x.state==='official-roster-identity-unverified'));
 assert.doesNotMatch(JSON.stringify(r),/SECRET|privateToken|"Value":31/);
});
test('raw station denial stops further reads and bad identity, stale or inactive data never count in quality-flag receipt',async()=>{
 const calls=[];const r=await probeReviewedRawStations(rawLead,{clock:()=>now,fetcher:async(url)=>{
  calls.push(url);return url.includes('CenterId')?json([[spooner],[rose]]):new Response('',{status:403});
 }});
 assert.equal(r.status,'station-read-refused');assert.equal(calls.length,2);assert.equal(r.denied.httpStatus,403);
 const basis={...spooner,Parameter:'essSurfaceTemperature',DateTime:new Date(now-60000).toISOString(),IsActive:true,Value:32,ValueError:-999,SensorAvailability:'SENSOR AVAILABLE',DataThere:'SENSOR AVAILABLE'};
 const schema=inspectRawStation([{...basis,EssId:227},{...basis,IsActive:false},{...basis,DateTime:new Date(now-3600000).toISOString()},{...basis,Value:-999},{...basis,DateTime:'2027-01-01T19:59:00'}],{id:54,name:'US-50 Spooner Summit'},now);
 assert.equal(schema.surfaceParameterRows,5);assert.equal(schema.recentActiveSurfaceQualityFlagRows,0);
});

test('documented precipitation, visibility and roadway snow-depth parameters remain distinct from pavement observations',()=>{
 const fields=['essPrecipRate','essPrecipSituation','essVisibilitySituation','essRoadwaySnowDepth','essRoadwaySnowPackDepth','unknownParameter'];
 const rows=fields.map(Parameter=>({...spooner,Parameter,DateTime:new Date(now-60000).toISOString(),IsActive:true,SensorAvailability:'SENSOR AVAILABLE',DataThere:'SENSOR AVAILABLE',Value:12,ValueError:-999}));
 const r=inspectRawStation(rows,{id:54,name:'US-50 Spooner Summit'},now);
 assert.equal(r.knownAtmosphericParameterRows,3);assert.equal(r.roadwaySnowDepthParameterRows,2);assert.equal(r.unclassifiedParameterRows,1);
 assert.equal(r.surfaceParameterRows,0);assert.equal(r.recentActiveSurfaceQualityFlagRows,0);
});
