import test from 'node:test';
import assert from 'node:assert/strict';
import {checkChpAvailability,chpAvailabilityClock,mobileCenterRoster,xmlCenterRoster,independentQuickMapInventory} from '../scripts/live-chp-availability.mjs';
const at=Date.parse('2027-01-02T01:25:00Z'),iso=new Date(at).toISOString(),headers={Date:new Date(at).toUTCString()};
const names={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const xml='<State><Center ID="CHP">'+Object.keys(names).map(c=>'<Dispatch ID="'+c+'">'+(c==='TKCC'?'<Log ID="270101TK0001"><IncidentDetail>PRIVATE NOTES</IncidentDetail></Log>':'')+'</Dispatch>').join('')+'</Center></State>';
const app={retrievedAt:iso,coverage:Object.keys(names).map(center=>({center,status:'ok',count:0})),priorIncidents:[{private:'PRIVATE NOTES'}]};
const page=c=>'<ul><li><h2>Traffic for '+names[c]+'</h2></li><li></li></ul><a href="#">Back to Top</a>';
const run=async({source=xml,sourceHeaders=headers,code=200,mobileCode=200,mobileBody={},application=app,quickMapBody="",quickMapHeaders=headers,quickMapCode=200}={})=>{
 const calls=[];
 const result=await checkChpAvailability({clock:()=>at,fetcher:async url=>{
  calls.push(url);
  if(url.endsWith('/api/incidents'))return Response.json(application);
  if(url.endsWith('/sa.xml'))return new Response(source,{status:code,headers:sourceHeaders});
  if(url.endsWith('/chp-only.kml'))return new Response(quickMapBody,{status:quickMapCode,headers:quickMapHeaders});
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

const qmTime=new Date(at-30000).toISOString(),qmHeaders={...headers,'Last-Modified':new Date(qmTime).toUTCString()};
const qmMarker=id=>`<Placemark><description><![CDATA[<p>CHP Incident ${id}</p><p>PRIVATE NOTES</p>]]></description></Placemark>`;
const qmDoc=(...ids)=>`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>CHP Incidents</name>${ids.map(qmMarker).join('')}</Document></kml>`;
const qmApplication=(overrides={})=>({...app,quickMapCheck:{state:'complete',timeState:'checked',checkedAt:iso,lastModified:qmTime,listed:2,count:2,rejected:0,...overrides}});
const qIds=['270101TK0001','270101BCFSP0001'];
test('independent XML/HTML inventory counts corroborated BCFSP but never leaks descriptions or identifiers',()=>{
 assert.deepEqual(independentQuickMapInventory(qmDoc(...qIds)),{listed:2,recognizedUniqueIdentifiers:2,invalid:0,duplicates:0,completeIdentityInventory:true,bcfsp:1});
 assert.deepEqual(independentQuickMapInventory(qmDoc(qIds[0],qIds[0],'270101BADPREFIX0001')),{listed:3,recognizedUniqueIdentifiers:1,invalid:1,duplicates:1,completeIdentityInventory:false,bcfsp:0});
 assert.equal(independentQuickMapInventory(qmDoc(...qIds).replace('</kml>','')),null);
 assert.equal(independentQuickMapInventory('<!DOCTYPE kml [<!ENTITY secret "PRIVATE NOTES">]>'+qmDoc(...qIds)),null);
 assert.equal(independentQuickMapInventory(qmDoc().replace('CHP Incidents','Other listing')),null);
 assert.equal(independentQuickMapInventory(qmDoc()).completeIdentityInventory,false);
});
test('independent QuickMap checks same source publication only, with one bounded read and no private IDs',async()=>{
 const result=await run({application:qmApplication(),quickMapBody:qmDoc(...qIds),quickMapHeaders:qmHeaders});
 assert.equal(result.calls.length,3);
 assert.equal(result.result.quickMapInventory.state,'same-issue-identifier-counts-match');
 assert.equal(result.result.quickMapInventory.independent.bcfsp,1);
 assert.match(result.result.quickMapInventory.scope,/not exact individual ticket details/);
 assert.doesNotMatch(JSON.stringify(result.result),/270101TK0001|270101BCFSP0001|PRIVATE NOTES/);
 const different=await run({application:qmApplication(),quickMapBody:qmDoc(...qIds),quickMapHeaders:{...headers,'Last-Modified':headers.Date}});
 assert.equal(different.result.quickMapInventory.state,'different-source-publications');
 const incomplete=await run({application:qmApplication({state:'partial',count:1,rejected:1}),quickMapBody:qmDoc(...qIds),quickMapHeaders:qmHeaders});
 assert.equal(incomplete.result.quickMapInventory.state,'same-issue-app-inventory-incomplete-or-different');
 const invalid=await run({application:qmApplication({count:1,rejected:0}),quickMapBody:qmDoc(...qIds),quickMapHeaders:qmHeaders});
 assert.equal(invalid.result.quickMapInventory.state,'unverified');
 const dup=await run({application:qmApplication(),quickMapBody:qmDoc(qIds[0],qIds[0]),quickMapHeaders:qmHeaders});
 assert.equal(dup.result.quickMapInventory.state,'independent-identity-inventory-incomplete');
 const stale=await run({application:{...qmApplication(),retrievedAt:new Date(at-601000).toISOString()},quickMapBody:qmDoc(...qIds),quickMapHeaders:qmHeaders});
 assert.equal(stale.result.quickMapInventory.state,'unverified');
});
test('QuickMap independent audit withholds missing clocks or explicit refusal and never requests after refusal',async()=>{
 for(const code of [401,403,429,451]){
  const prior=await run({application:qmApplication({httpStatus:code,state:'unavailable'}),quickMapBody:qmDoc(...qIds),quickMapHeaders:qmHeaders});
  assert.equal(prior.calls.length,2);assert.equal(prior.result.quickMapInventory.direct.state,'paused-after-refusal');
  const xml=await run({application:qmApplication(),code,quickMapBody:qmDoc(...qIds),quickMapHeaders:qmHeaders});
  assert.equal(xml.calls.length,2);assert.equal(xml.result.quickMapInventory.direct.state,'paused-after-refusal');
  const direct=await run({application:qmApplication(),quickMapCode:code,quickMapHeaders:qmHeaders});
  assert.equal(direct.calls.length,3);assert.equal(direct.result.quickMapInventory.direct.state,'access-refused');assert.equal(direct.result.quickMapInventory.state,'unverified');
 }
 const noClock=await run({application:qmApplication({lastModified:null}),quickMapBody:qmDoc(...qIds),quickMapHeaders:qmHeaders});
 assert.equal(noClock.result.quickMapInventory.state,'unverified');
});


test('separate independent XML and HTML parser accepts OCFSP and requires exact fresh roster evidence for unknown FSP',async()=>{
 const id='270101ZZFSP0001',oc='270101OCFSP0001',log='<Log ID="'+id+'"><IncidentDetail>PRIVATE NOTES</IncidentDetail></Log>';
 const roster=(body=log,c='ZZCC')=>xml.replace('</Center>','<Dispatch ID="'+c+'">'+body+'</Dispatch></Center>');
 const k=qmDoc(id,oc);
 assert.equal(independentQuickMapInventory(k,roster()).completeIdentityInventory,true);
 assert.equal(independentQuickMapInventory(k.replace('CHP Incident '+id,'CHP Incident '+id+' CHP Incident 270101ZZFSP0002'),roster()).invalid,1);
 for(const bad of [null,roster(log,'OCCC'),roster(log+log),roster('<!--'+log+'-->'),roster().replace('</Log>',''),roster().replace(id,'270101ZZFSP0002')])assert.equal(independentQuickMapInventory(k,bad).invalid,1);
 const fresh=await run({application:qmApplication(),source:roster(),quickMapBody:k,quickMapHeaders:qmHeaders});
 assert.equal(fresh.result.quickMapInventory.state,'same-issue-identifier-counts-match');
 assert.doesNotMatch(JSON.stringify(fresh.result),/270101ZZFSP0001|270101OCFSP0001|PRIVATE NOTES/);
 const stale=await run({application:qmApplication(),source:roster(),sourceHeaders:{Date:new Date(at-901000).toUTCString()},quickMapBody:k,quickMapHeaders:qmHeaders});
 assert.equal(stale.result.quickMapInventory.state,'independent-identity-inventory-incomplete');
});
