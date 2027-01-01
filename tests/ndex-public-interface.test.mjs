import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectNDEXPage,checkNDEXPublicInterface} from '../scripts/check-ndex-public-interface.mjs';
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
