import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectNDEXPage,checkNDEXPublicInterface,checkNDEXPublicIncidentView,inspectNDEXRecords} from '../scripts/check-ndex-public-interface.mjs';
const head='<h1>Nevada Department of Transportation and Waze</h1><p>Nevada Data Exchange</p>';
test('public NDEX controls only show safe visible navigation, not hidden credentials, external redirects, forms or executable code',()=>{
 const html=head+'<input type="button" value="JSON feed" onclick="window.open(\'feed.json\')"><a href="https://colondexsrv.its.nv.gov/WAZE/roads.xml">XML data</a><input type="hidden" value="private token"><input type="submit" value="Data request"><a href="https://third.example/secret">XML feed</a><a href="feed.json?key=123">JSON data</a><script>const hidden="data";</script><input type="button" style="display:none" value="Hidden data" onclick="location.href=\'secret.json\'">';
 const v=inspectNDEXPage(html);assert.equal(v.status,'ndex-public-controls-observed');assert.deepEqual(v.controls.map(x=>x.publicGet),['https://colondexsrv.its.nv.gov/WAZE/feed.json','https://colondexsrv.its.nv.gov/WAZE/roads.xml',null,null,null]);assert.ok(!JSON.stringify(v).includes('private token'));assert.ok(!JSON.stringify(v).includes('key=123'));
 assert.equal(inspectNDEXPage('<p>Sign in</p>').status,'ndex-page-unverified');
});
test('NDEX discovery makes only the exact published request, never follows a redirect or authentication refusal',async()=>{
 for(const status of [200,302,403,429]){
  const calls=[];const r=await checkNDEXPublicInterface({clock:()=>Date.parse('2027-01-01T14:50Z'),fetcher:async(u,o)=>{calls.push([u,o.method,o.redirect]);return new Response(status===200?head:'unavailable',{status,headers:{'content-type':'text/html'}})}});
  assert.deepEqual(calls,[['https://colondexsrv.its.nv.gov/WAZE/','GET','manual']]);assert.equal(r.status,status===200?'ndex-public-page-observed':'ndex-page-unavailable');
 }
});

const view='<input type="submit" name="viewLatest" value="View the latest NDEX incidents exported to Waze">';
const publicForm=(body=view,action="./",method="post")=>head+'<form method="'+method+'" action="'+action+'">'+body+'</form>';
const clock=()=>Date.parse('2027-01-01T15:00:00Z'),data={incidents:[{incident:{id:'example-1',type:'ROAD_CLOSED',street:'I-80',polyline:'39.52 -119.91 39.51 -119.90',starttime:'2027-01-01T09:00:00-08:00',endtime:'2027-01-02T22:00:00-08:00',updatetime:'2027-01-01T14:42:00Z',description:'Controlled fixture'}},{incident:{id:'example-2',type:'HAZARD',street:'SR-431',polyline:'39.31 -119.88 39.32 -119.89',starttime:'2027-01-01T14:59:00Z'}},{incident:{id:'out-of-region',type:'HAZARD',polyline:'36.1 -115.1'}}]};
test('anonymous public incident-view action submits only its exact view button and known opaque Web Forms state, then identifies dated and undated records separately',async()=>{
 const calls=[],html=publicForm('<input type="hidden" name="__VIEWSTATE" value="opaque-state">'+view+'<input type="submit" name="publish" value="Publish data">');
 const r=await checkNDEXPublicIncidentView({clock,fetcher:async(u,o)=>{calls.push([u,o]);return calls.length===1?new Response(html,{headers:{'content-type':'text/html'}}):Response.json(data)}});
 assert.equal(r.status,'ndex-incident-inventory-observed');assert.equal(r.listed,3);assert.equal(r.regionalByPolyline,2);assert.equal(r.recentUpdateClocks,1);assert.equal(r.regionalRecentUpdateClocks,1);
 assert.deepEqual(calls.map(([u,o])=>[u,o.method,o.redirect]),[['https://colondexsrv.its.nv.gov/WAZE/','GET','manual'],['https://colondexsrv.its.nv.gov/WAZE/','POST','manual']]);
 assert.equal(calls[1][1].body.get('viewLatest'),'View the latest NDEX incidents exported to Waze');assert.equal(calls[1][1].body.get('__VIEWSTATE'),'opaque-state');assert.equal(calls[1][1].body.has('publish'),false);
 assert.ok(!JSON.stringify(r).includes('opaque-state'));assert.equal(r.regionalSamples[1].updateAt,null);
});
test('unknown form state, credentials, script-dependent controls, duplicate views, and unreviewed destinations are not submitted',async()=>{
 for(const html of [publicForm(view+'<input type="hidden" name="apiKey" value="unknown">'),publicForm(view+'<input type="password" name="password">'),publicForm(view.replace('name="viewLatest"','name="viewLatest" onclick="send()"')),publicForm(view+view),publicForm(view,'https://outside.test/'),publicForm(view,'../login'),publicForm(view,'./?token=x'),publicForm(view+'<textarea name="message"></textarea>')]){
  let calls=0;const r=await checkNDEXPublicIncidentView({clock,fetcher:async()=>{calls++;return new Response(html,{headers:{'content-type':'text/html'}})}});
  assert.equal(r.status,'ndex-public-read-action-unverified');assert.equal(calls,1);assert.ok(!JSON.stringify(r).includes('apiKey'));
 }
});
test('public view refusal or redirect is not retried, while an exact HTML preformatted incident document can be parsed without executing it',async()=>{
 for(const code of [302,403,429]){
  let calls=0;const r=await checkNDEXPublicIncidentView({clock,fetcher:async()=>{calls++;return calls===1?new Response(publicForm(),{headers:{'content-type':'text/html'}}):new Response(null,{status:code,headers:{location:'/WAZE/Reports.aspx'}})}});
  assert.equal(r.status,'ndex-incident-view-unavailable');assert.equal(calls,2);
 }
 const body='<pre>'+JSON.stringify(data).replaceAll('"','&quot;')+'</pre>';
 assert.equal(inspectNDEXRecords(body,'text/html',clock()).listed,3);
 assert.equal(inspectNDEXRecords('{"error":"unknown"}','application/json',clock()).status,'ndex-incident-schema-unverified');
 assert.equal(inspectNDEXRecords('<html>Login</html>','text/html',clock()).status,'ndex-incident-document-unverified');
});

test('field-free anonymous public GET form follows the exact published same-agency incident path, with no constructed query or credential',async()=>{
 const unnamed=view.replace(' name="viewLatest"',''),calls=[];
 const html=publicForm(unnamed,'http://colondexsrv.its.nv.gov/ndexwaze/LatestIncidents.json','get');
 const r=await checkNDEXPublicIncidentView({clock,fetcher:async(u,o)=>{calls.push([u,o]);return calls.length===1?new Response(html,{headers:{'content-type':'text/html'}}):Response.json(data)}});
 assert.equal(r.status,'ndex-incident-inventory-observed');
 assert.deepEqual(calls.map(([u,o])=>[u,o.method]),[['https://colondexsrv.its.nv.gov/WAZE/','GET'],['https://colondexsrv.its.nv.gov/ndexwaze/LatestIncidents.json','GET']]);
 assert.equal(calls[1][1].body,undefined);
 for(const path of ['https://outside.test/WAZE/Incidents.json','/admin/waze','/public/unknown.json','/waze/Publish','/waze/Incidents.json?key=secret']){
  let n=0;const r=await checkNDEXPublicIncidentView({clock,fetcher:async()=>{n++;return new Response(publicForm(unnamed,path,'GET'),{headers:{'content-type':'text/html'}})}});
  assert.equal(r.status,'ndex-public-read-action-unverified');assert.equal(n,1);
  assert.ok(!JSON.stringify(r).includes('key=secret'));
 }
});

test('legacy CIFS JSON container accepts an explicit incident member, never treats an arbitrary unknown object as an empty listing',()=>{
 const list=data.incidents.map(x=>x.incident);
 const nested=inspectNDEXRecords(JSON.stringify({incidents:{incident:list}}),'application/json',clock());
 assert.equal(nested.status,'ndex-incident-inventory-observed');assert.equal(nested.listed,3);assert.equal(nested.containerShape.children.incident.count,3);
 const single=inspectNDEXRecords(JSON.stringify({incidents:{incident:{...list[0],id:undefined,'@id':'source-id'}}}),'application/json',clock());assert.equal(single.listed,1);assert.equal(single.regionalSamples[0].id,'source-id');
 const unknown=inspectNDEXRecords('{"incidents":{"summary":0}}','application/json',clock());assert.equal(unknown.status,'ndex-incident-schema-unverified');assert.deepEqual(unknown.containerShape.keys,['summary']);
 assert.equal(inspectNDEXRecords('{"incidents":{"incident":[]}}','application/json',clock()).listed,0);
});
