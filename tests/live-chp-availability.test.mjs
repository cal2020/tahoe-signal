import test from 'node:test';
import assert from 'node:assert/strict';
import {checkChpAvailability,chpAvailabilityClock,mobileCenterRoster,xmlCenterRoster} from '../scripts/live-chp-availability.mjs';
const at=Date.parse('2027-01-02T01:25:00Z'),iso=new Date(at).toISOString(),headers={Date:new Date(at).toUTCString()};
const names={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const xml='<State><Center ID="CHP">'+Object.keys(names).map(c=>'<Dispatch ID="'+c+'">'+(c==='TKCC'?'<Log ID="270101TK0001"><IncidentDetail>PRIVATE NOTES</IncidentDetail></Log>':'')+'</Dispatch>').join('')+'</Center></State>';
const app={retrievedAt:iso,coverage:Object.keys(names).map(center=>({center,status:'ok',count:0})),priorIncidents:[{private:'PRIVATE NOTES'}]};
const page=c=>'<ul><li><h2>Traffic for '+names[c]+'</h2></li><li></li></ul><a href="#">Back to Top</a>';
const run=async({source=xml,sourceHeaders=headers,code=200,mobileCode=200,mobileBody={},application=app}={})=>{
 const calls=[];
 const result=await checkChpAvailability({clock:()=>at,fetcher:async url=>{
  calls.push(url);
  if(url.endsWith('/api/incidents'))return Response.json(application);
  if(url.endsWith('/sa.xml'))return new Response(source,{status:code,headers:sourceHeaders});
  const c=new URL(url).searchParams.get('DispatchId');return new Response(mobileBody[c]||page(c),{status:mobileCode,headers});
 }});
 return {result,calls};
};
test('bounded CHP availability compares actual source roster and app status without logging tickets or claiming exact inventory',async()=>{
 const {result,calls}=await run();
 assert.equal(result.status,'availability-agreement-verified');
 assert.equal(result.sourceAvailable,4);assert.equal(result.appCurrent,4);
 assert.equal(calls.length,2);assert.equal(result.directXML.roster.TKCC.listed,1);
 assert.match(result.scope,/no exact incident inventory/);
 assert.doesNotMatch(JSON.stringify(result),/270101TK0001|PRIVATE NOTES/);
 const partial=await run({application:{...app,coverage:app.coverage.map(c=>c.center==='SACC'?{...c,status:'partial'}:c)}});
 assert.equal(partial.result.status,'availability-incomplete');assert.equal(partial.result.appCurrent,3);
});
test('a stale XML response can only be diagnosed with the official mobile list; explicit refusal never triggers another center request',async()=>{
 const stale=await run({sourceHeaders:{Date:new Date(at-901000).toUTCString()}});
 assert.equal(stale.result.directXML.state,'stale');assert.equal(stale.calls.length,6);assert.equal(stale.result.sourceAvailable,4);
 for(const code of [401,403,429,451]){
  const refused=await run({code});assert.equal(refused.calls.length,2);assert.equal(refused.result.sourceAvailable,0);
  assert.ok(Object.values(refused.result.directMobile).every(x=>x.state==='paused-after-refusal'));
 }
 const refusedMobile=await run({sourceHeaders:{},mobileCode:403});
 assert.equal(refusedMobile.calls.length,3);assert.equal(refusedMobile.result.directMobile.TKCC.state,'access-refused');assert.equal(refusedMobile.result.directMobile.SACC.state,'paused-after-refusal');
});
test('raw center roster rejects duplicate and truncated blocks; app stale receipt or duplicate center remains unverified',async()=>{
 assert.equal(xmlCenterRoster(xml.replace('</Log>','')).TKCC.state,'unverified');
 assert.equal(xmlCenterRoster(xml.replace('</Dispatch>','<Log ID="270101TK0001"></Log></Dispatch>')).TKCC.state,'unverified');
 assert.equal(xmlCenterRoster(xml.replace('</State>','')).TKCC.state,'unverified');
 assert.equal(mobileCenterRoster(page('TKCC'),'TKCC').state,'listed');
 assert.equal(mobileCenterRoster(page('SACC'),'TKCC').state,'unverified');
 assert.equal(chpAvailabilityClock(new Headers({Date:headers.Date,'Last-Modified':new Date(at+120000).toUTCString()}),at).state,'clock-unverified');
 const malformed=await run({application:{...app,retrievedAt:new Date(at-601000).toISOString()}});
 assert.equal(malformed.result.appCurrent,0);
 const dup=await run({application:{...app,coverage:[...app.coverage,app.coverage[0]]}});
 assert.equal(dup.result.appCurrent,3);
});

test('an explicit app presentation conflict receives one bounded independent mobile identity reconciliation without promoting the incomplete center',async()=>{
 const application={...app,coverage:app.coverage.map(c=>c.center==='TKCC'?{...c,status:'partial',listingConflict:true,reason:'Fresh mobile and dispatch listings differ; unmatched incidents retained',missingInXML:['270101TK9999']}:c)};
 const body=id=>'<ul><li><h2>Traffic for Truckee</h2></li><li><a href="?id='+id+'">PRIVATE NOTES</a></li></ul>';
 for(const [id,state,common] of [['270101TK0001','same-roster',1],['270101TK0002','rosters-differ',0]]){
  const {result,calls}=await run({application,mobileBody:{TKCC:body(id)}});
  assert.equal(calls.length,3);assert.equal(new URL(calls[2]).searchParams.get('DispatchId'),'TKCC');
  assert.equal(result.status,'availability-incomplete');assert.equal(result.appCurrent,3);assert.equal(result.sourceAvailable,4);
  const p=result.directMobile.TKCC.presentationComparison;
  assert.deepEqual({state:p.state,xmlListed:p.xmlListed,mobileListed:p.mobileListed,common:p.common,xmlOnly:p.xmlOnly,mobileOnly:p.mobileOnly},{state,xmlListed:1,mobileListed:1,common,xmlOnly:1-common,mobileOnly:1-common});
  assert.doesNotMatch(JSON.stringify(result),/270101TK0001|270101TK0002|270101TK9999|PRIVATE NOTES/);
 }
 const malformed=await run({application,mobileBody:{TKCC:body('270101TK0001')+'<a href="?id=invalid">PRIVATE NOTES</a>'}});
 assert.equal(malformed.result.directMobile.TKCC.roster.state,'unverified');assert.equal(malformed.result.directMobile.TKCC.presentationComparison.state,'unverified');
 const second={...application,coverage:application.coverage.map(c=>c.center==='SACC'?{...c,status:'partial',ticketScopeUnverified:['270101SA9999']}:c)};
 const denied=await run({application:second,mobileCode:403});
 assert.equal(denied.calls.length,3);assert.equal(denied.result.directMobile.TKCC.state,'access-refused');assert.equal(denied.result.directMobile.SACC.state,'paused-after-refusal');assert.equal(denied.result.appCurrent,2);
 assert.equal(denied.result.directMobile.TKCC.presentationComparison.state,'unverified');
 const stale=await run({application:{...application,retrievedAt:new Date(at-601000).toISOString()}});
 assert.equal(stale.calls.length,2);assert.equal(stale.result.appCurrent,0);
});
