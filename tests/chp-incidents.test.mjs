import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchChpIncidents} from '../worker/chp.js';

const now=Date.parse('2026-12-28T19:15:00Z');
const centers={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const row=(id,type,area,location,time='Dec 28 2026 10:15AM')=>
 `<li><a href="incident.aspx?id=${id}"><h3>${type}</h3><p>${area}</p><p>${location}</p><p>${time}</p></a></li>`;
const page=(center,rows='')=>`<ul><li><h2>Traffic for ${centers[center]}</h2></li>${rows}<li></li></ul><a href="#">Back to Top</a>`;
const read=(data={},at=now)=>fetchChpIncidents(async(url,init)=>{
 if(url==='https://media.chp.ca.gov/sa_xml/sa.xml'){
  assert.ok(init.signal);
  if(data.xml instanceof Error)throw data.xml;
  return data.xml||new Response(null,{status:503});
 }
 const source=new URL(url),center=source.searchParams.get('DispatchId');
 assert.equal(source.origin,'https://m.chp.ca.gov');
 assert.equal(source.pathname,'/incident.aspx');
 assert.ok(init.signal);
 const value=data[center];
 if(value instanceof Error)throw value;
 return value instanceof Response?value:new Response(page(center,value));
},at,Object.hasOwn(data,'xml'));

// Official mobile list text and IDs captured Dec 28. Markup is representative.
const slide=row('261228TK0049','SLIDE-Mud/Dirt/Rock','South Lake','Us50 / Johnson Pass Rd','Dec 28 2026 10:42AM');
const cordelia=row('261228GG0746','1183-Trfc Collision-Unkn Inj','Solano','I80 W / Cordelia Cvef Ofr','Dec 28 2026 10:27AM');
test('CHP keeps a US-50 slide and westbound I-80 off-ramp collision separate, with no lane or clearance claims',async()=>{
 const data=await read({TKCC:slide+slide,GGCC:cordelia});
 assert.equal(data.partial,false);
 assert.equal(data.retrievedAt,'2026-12-28T19:15:00.000Z');
 assert.equal(data.incidents.length,2);
 assert.deepEqual(data.incidents[0],{id:'261228TK0049',road:'50',direction:'unknown',area:'South Lake',location:'Us50 / Johnson Pass Rd',type:'SLIDE-Mud/Dirt/Rock',reportedAt:'2026-12-28T18:42:00.000Z',scope:'mountain',center:'TKCC',sourceUrl:'https://m.chp.ca.gov/incident.aspx?id=261228TK0049'});
 assert.deepEqual(data.incidents[1],{id:'261228GG0746',road:'80',direction:'WB',area:'Solano',location:'I80 W / Cordelia Cvef Ofr',type:'1183-Trfc Collision-Unkn Inj',reportedAt:'2026-12-28T18:27:00.000Z',scope:'return',center:'GGCC',sourceUrl:'https://m.chp.ca.gov/incident.aspx?id=261228GG0746'});
 assert.deepEqual(data.coverage.map(c=>[c.center,c.status,c.count]),[['TKCC','ok',1],['SACC','ok',0],['GGCC','ok',1],['STCC','ok',0]]);
});
test('Howe Avenue traffic hazard is return-only. JWO gives a position, not a direction',async()=>{
 const data=await read({SACC:"<a href='/incident.aspx?id=261228SA0041'>1125-Traffic Hazard East Sac US-50 WB / Howe Ave Dec 28 2026 9:26AM</a>",
 TKCC:row('261228TK0012','1125-Traffic Hazard','Gold Run','I80 Jwo Blue Canyon')});
 assert.deepEqual(data.incidents.map(r=>[r.scope,r.direction,r.location,r.reportedAt]),[
  ['mountain','unknown','I80 Jwo Blue Canyon','2026-12-28T18:15:00.000Z'],
  ['return','WB','US-50 WB / Howe Ave','2026-12-28T17:26:00.000Z']
 ]);
});
test('CHP uses primary highway and corridor, excluding unrelated roads, station addresses and distant I-80',async()=>{
 const data=await read({
  TKCC:row('261228TK0001','CHAINS-Chain Control','Truckee','10475 Pioneer Trl')+row('261228TK0002','CLOSURE-Closure of a Road','South Lake','2063 Hopi Ave')+row('261228TK0003','SNOW Information','Gold Run','Eb Jwo Blue Canyon')+row('261228TK0004','1125-Traffic Hazard','Truckee','SR89 / Sierraville'),
  SACC:row('261228SA0001','1125-Traffic Hazard','East Sac','Watt Ave N / Us50 W')+row('261228SA0002','CZP-Assist with Construction','Placerville','13561 Us50'),
  GGCC:row('261228GG0001','1125-Traffic Hazard','Oakland','I80 W / I80 W Sr13 S Con')+row('261228GG0002','1183-Trfc Collision-Unkn Inj','Oakland','0 I880 N I80 E Con')+row('261228GG0003','1125-Traffic Hazard','Solano','I80 W / Carquinez Bridge')+row('261228GG0004','1125-Traffic Hazard','Contra Costa','I80 E / Solano Wy'),
  STCC:row('261228ST0001','1125-Traffic Hazard','Stockton','SR88 / SR99')+row('261228ST0002','1125-Traffic Hazard','Amador','SR88 / Jackson')+row('261228ST0003','1125-Traffic Hazard','Amador','Sr88 E / Carson Spur')
 });
 assert.deepEqual(data.incidents.map(r=>[r.road,r.direction,r.scope]),[['50','unknown','mountain'],['88','EB','mountain']]);
});
test('CA Tahoe access roads and opposite directions remain distinct',async()=>{
 const result=await read({TKCC:row('261228TK0021','1125-Traffic Hazard','Truckee','Sr28 W / Kings Beach')+row('261228TK0022','FLOOD-Roadway Flooding','South Lake','SR-89 N / Emerald Bay')+row('261228TK0023','1125-Traffic Hazard','Truckee','SB SR267 / Northstar')+row('261228TK0024','1125-Traffic Hazard','Truckee','I-80 E / Donner Summit')});
 assert.deepEqual(result.incidents.map(r=>[r.road,r.direction]),[['28','WB'],['89','NB'],['267','SB'],['80','EB']]);
});
test('partial results retain valid incidents, reject malformed times, stale lists, a wrong-center page and network errors',async()=>{
 const data=await read({TKCC:slide+row('261228TK0001','Flood','Truckee','I80 W','Dec 28 2026 10:99AM'),
  SACC:new Response(page('TKCC',slide)),GGCC:new Response(page('GGCC',cordelia),{headers:{Age:'3600'}}),STCC:new Error('private upstream error')});
 assert.equal(data.partial,true);
 assert.equal(data.unavailable,false);
 assert.deepEqual(data.coverage.map(c=>c.status),['partial','unknown','unknown','unknown']);
 assert.deepEqual(data.incidents.map(r=>r.id),['261228TK0049']);
 assert.doesNotMatch(JSON.stringify(data),/private upstream error/);
});
test('outages, an unselected desktop center, truncation and an old response never mean clear',async()=>{
 const data=await read({TKCC:new Response('Unavailable',{status:503}),GGCC:new Response('Choose One Communications Center. Number of Incidents: 0'),STCC:new Response('<h2>Traffic for Stockton</h2>'),SACC:new Response(page('SACC'),{headers:{Date:'Mon, 28 Dec 2026 17:45:00 GMT'}})});
 assert.equal(data.unavailable,true);
 assert.equal(data.incidents.length,0);
 assert.ok(data.coverage.every(c=>c.status==='unknown'&&c.reason));
 assert.doesNotMatch(JSON.stringify(data),/clear|reopen/i);
});
test('Pacific summer time is honored, and a still-listed prior-day event retains its original report time',async()=>{
 const {incidents}=await read({SACC:row('260701SA0001','CLOSURE of a Road','Woodland','I80 W / Davis','Jul 1 2026 12:10PM')},Date.parse('2026-07-02T18:00:00Z'));
 assert.equal(incidents[0].reportedAt,'2026-07-01T19:10:00.000Z');
});
test('an empty verified center list conveys only a count, and a changed detail link is unverified',async()=>{
 const result=await read({TKCC:slide.replace('?id=','?log=')});
 assert.deepEqual(result.coverage.map(c=>c.status),['unknown','ok','ok','ok']);
 assert.equal(result.incidents.length,0);
 assert.doesNotMatch(JSON.stringify(result),/clear|reopen/i);
});
test('inline markup stays out of the location, and nonexistent or ambiguous Pacific times are rejected',async()=>{
 const result=await read({TKCC:slide.replace('2026 10:42AM','2026 <strong>10:42AM</strong>'),
  SACC:row('260308SA0001','Traffic Hazard','East Sac','US50 W / Howe Ave','Mar 8 2026 2:15AM'),
  GGCC:row('261101GG0002','Traffic Hazard','Solano','I80 E / Davis','Nov 1 2026 1:30AM')
 });
 assert.equal(result.incidents.length,1);
 assert.equal(result.incidents[0].location,'Us50 / Johnson Pass Rd');
 assert.deepEqual(result.coverage.map(c=>c.status),['ok','unknown','unknown','ok']);
});

test('Dec 28 mobile query-only links preserve WB hazards, exact time, center and canonical URL',async()=>{
 const data=await read({
  TKCC:'<li><a href="?id=261228TK0072"><span>1125-Traffic Hazard</span><br>Gold Run<br />I80 W / Kingvale Ofr<br />Dec 28 2026  1:39PM<br /></a></li>',
  SACC:'<li><a href="?id=261228SA0480"><span>20002-Hit and Run No Injuries</span><br>East Sac<br />Us50 W / Bradshaw Rd<br />Dec 28 2026  1:55PM<br /></a></li>',
  GGCC:'<li><a href="?id=261228GG1297"><span>1179-Trfc Collision-1141 Enrt</span><br>Solano<br />I80 W / American Canyon Rd Onr<br />Dec 28 2026  1:59PM<br /></a></li>',
  STCC:row('261228ST0004','Traffic Hazard','Stockton','SR99 N').replace('incident.aspx','')
 },Date.parse('2026-12-28T22:03:38Z'));
 assert.equal(data.partial,false);
 assert.deepEqual(data.coverage.map(c=>c.count),[1,1,1,0]);
 assert.deepEqual(data.incidents.map(i=>[i.id,i.road,i.direction,i.scope]),[['261228GG1297','80','WB','return'],['261228SA0480','50','WB','return'],['261228TK0072','80','WB','mountain']]);
 assert.equal(data.incidents[2].sourceUrl,'https://m.chp.ca.gov/incident.aspx?id=261228TK0072');
 assert.equal(data.incidents[2].reportedAt,'2026-12-28T21:39:00.000Z');
});
test('foreign links, extra query fields and wrong dispatch centers are never verified',async()=>{
 for(const link of ['https://example.org/incident.aspx?id=261228TK0049','?id=261228TK0049&x=1','?id=261228GG0049']){
  const data=await read({TKCC:slide.replace('incident.aspx?id=261228TK0049',link)});
  assert.equal(data.coverage[0].status,'unknown');assert.deepEqual(data.incidents,[]);
 }
});

const dispatchUrl='https://media.chp.ca.gov/sa_xml/sa.xml';
const snapshot=Date.parse('2026-12-28T22:09:59Z');
const date=new Date(snapshot).toUTCString();
const xmlResponse=(logs,headers={Date:date})=>new Response('<State><Center ID = "SAHB"><Dispatch ID = "TKCC">'+logs+'</Dispatch></Center></State>',{headers});
const log=(id,time,location,notes)=>'<Log ID = "'+id+'"><LogTime>"Dec 28 2026  '+time+'"</LogTime><Location>"'+location+'"</Location><LogDetails>'+
 notes.map(([stamp,note])=>'<details><DetailTime>"Dec 28 2026  '+stamp+'"</DetailTime><IncidentDetail>"'+note+'"</IncidentDetail></details>').join('')+'</LogDetails></Log>';
const kingvale=row('261228TK0072','1125-Traffic Hazard','Gold Run','I80 W / Kingvale Ofr','Dec 28 2026 1:39PM');
const semiNote=['1:40PM','[1] SEMI IN THE #2 LN '];
const kingvaleLog=(notes=[semiNote])=>log('261228TK0072','1:39PM','I80 W / Kingvale Ofr',notes);
test('background reads and empty incident lists do not make any dispatch requests',async()=>{
 for(const withDetails of [false,true]){
  const requests=[];
  const result=await fetchChpIncidents(async url=>{
   requests.push(url);
   const center=new URL(url).searchParams.get('DispatchId');
   return new Response(page(center,!withDetails&&center==='TKCC'?kingvale:''));
  },snapshot,withDetails);
  assert.equal(result.incidents.length,withDetails?0:1);
  assert.equal(requests.length,4);
  assert.ok(!requests.includes(dispatchUrl));
 }
});
test('Dec 28 dispatch provides only dated, matched operational facts and drops private or free-form notes',async()=>{
 const scene=row('261228GG1297','1179-Trfc Collision','Solano','I80 W / American Canyon Rd Onr','Dec 28 2026 1:59PM');
 const incidents=await read({TKCC:slide+kingvale,GGCC:scene,xml:xmlResponse(
  kingvaleLog([['1:40PM','[2] Private caller information 555-0100'],semiNote])+
  log('261228GG1297','1:59PM','I80 W / American Canyon Rd Onr',[['2:02PM','[6] UNK WHAT LNS ARE BLOCKED'],['2:08PM','[16] B22-83 BREAK IN PLACE - WB AT LYNCH ']])+
  log('261228TK0049','10:42AM','Us50 / Johnson Pass Rd',[['1:19PM','[28] [Appended, 13:20:08] [1] Caltrans is holding traffic in both directions on US50 from Echo Summit to Johnson Pass Rd due to multiple spinouts. ETO is 2:30pm.'],['12:18PM','[26] EB AND WB OPEN NOW [Shared]']])
 )},snapshot);
 assert.deepEqual(incidents.incidents.map(i=>i.detail),[
  {summary:'Traffic break reported WB at Lynch',reportedAt:'2026-12-28T22:08:00.000Z',sourceUrl:dispatchUrl},
  {summary:'Semi reported in lane 2',reportedAt:'2026-12-28T21:40:00.000Z',sourceUrl:dispatchUrl},
  {summary:'Traffic held in both directions',reportedAt:'2026-12-28T21:19:00.000Z',sourceUrl:dispatchUrl}
 ]);
 assert.doesNotMatch(JSON.stringify(incidents),/555-0100|private caller|2:30pm|open now|B22-83/i);
 assert.equal(incidents.incidents[2].direction,'unknown');
});
test('a later note suppresses superseded impact details, with no implicit release',async()=>{
 for(const [text,expected] of [['[1] ON RHS',undefined],['[2] LANE CLEARED',undefined],['[3] OTHER UPDATE',undefined],['[4] UNK WHAT LNS ARE BLOCKED','Lane blockage unknown'],['[5] #1 LN BLKD','Lane 1 reported blocked']]){
  const result=await read({TKCC:kingvale,xml:xmlResponse(kingvaleLog([semiNote,['2:09PM',text]]))},snapshot);
  assert.equal(result.incidents[0].detail?.summary,expected);
  assert.doesNotMatch(JSON.stringify(result),/reopened|cleared|semi reported/i);
 }
});
test('mismatched, stale, ambiguous and unavailable XML leave the mobile listing intact',async()=>{
 const original=kingvaleLog();
 const without=(await read({TKCC:kingvale},snapshot)).incidents;
 for(const xml of [
  xmlResponse(original.replace('I80 W','US50 W')),xmlResponse(original.replace('I80 W','I80 E')),
  xmlResponse(original.replace('Kingvale Ofr','Donner Summit')),xmlResponse(original.replace('<LogTime>','<LogType>"Traffic collision"</LogType><LogTime>')),
  xmlResponse(original.replace('TK0072','TK0073')),xmlResponse(original.replace('1:39PM','1:38PM')),
  xmlResponse(original+original),xmlResponse(original.replace('1:40PM','2:20PM')),
  xmlResponse(original.replace('1:40PM','1:05PM')),xmlResponse(kingvaleLog([semiNote,['1:40PM','[2] #1 LN BLKD']])),
  xmlResponse(kingvaleLog([['1:41PM','[1] Caltrans is holding traffic in both directions on US50']])),
  xmlResponse(original,{date,Age:'901'}),xmlResponse(original,{date,'Last-Modified':'Mon, 28 Dec 2026 21:30:00 GMT'}),
  xmlResponse(original,{}),new Response('<State>'+original,{headers:{date}}),new Error('private error')
 ]){
  const result=await read({TKCC:kingvale,xml},snapshot);
  assert.equal(result.partial,false);
  assert.deepEqual(result.incidents,without);
 }
});

test('CHP retries only failed transports with a fresh signal and leaves time for web dispatch',async t=>{
 const budgets=new Map();
 t.mock.method(AbortSignal,'timeout',ms=>{
  const signal=new AbortController().signal;
  budgets.set(signal,ms);
  return signal;
 });
 const calls={TKCC:[],SACC:[],GGCC:[],STCC:[],xml:[]};
 const result=await fetchChpIncidents(async(url,{signal})=>{
  const center=new URL(url).searchParams.get('DispatchId')||'xml';
  calls[center].push(budgets.get(signal));
  if(center==='xml')return xmlResponse(kingvaleLog());
  if(center==='TKCC'&&calls[center].length===1)throw new DOMException('deadline','TimeoutError');
  if(center==='STCC')throw new TypeError('fetch failed');
  if(center==='GGCC'&&calls[center].length===1)return {ok:true,headers:new Headers(),text:async()=>{throw Error('network reset')}};
  return new Response(page(center,center==='TKCC'?kingvale:''),{headers:{Date:date}});
 },snapshot,true);
 assert.deepEqual(calls,{TKCC:[6000,3000],SACC:[6000],GGCC:[6000,3000],STCC:[6000,3000],xml:[3000]});
 assert.equal(budgets.size,8);
 assert.deepEqual(result.coverage.map(c=>c.status),['ok','ok','ok','unknown']);
 assert.equal(result.incidents[0].detail.summary,'Semi reported in lane 2');
});
test('background tolerates a simultaneous four-center timeout, once per center',async()=>{
 const calls={};
 const result=await fetchChpIncidents(async url=>{
  const center=new URL(url).searchParams.get('DispatchId');
  calls[center]=(calls[center]||0)+1;
  if(calls[center]===1)throw new DOMException('timeout','AbortError');
  return new Response(page(center,center==='TKCC'?slide:''),{headers:{Date:new Date(now).toUTCString()}});
 },now);
 assert.deepEqual(calls,{TKCC:2,SACC:2,GGCC:2,STCC:2});
 assert.equal(result.partial,false);
 assert.equal(result.incidents[0].id,'261228TK0049');
});
test('no retries on explicit denial, rate limits or stale and undated upstream replies',async()=>{
 for(const scenario of ['denied','stale']){
  let count=0;
  const result=await fetchChpIncidents(async url=>{
   count++;
   const center=new URL(url).searchParams.get('DispatchId');
   if(scenario==='denied'){
    if(center==='TKCC')throw new TypeError('network access denied');
    return new Response('',{status:{SACC:403,STCC:429,GGCC:503}[center]});
   }
   const headers={TKCC:{},SACC:{Date:'bad date'},STCC:{Date:date,Age:'bad age'},GGCC:{Date:date,'Last-Modified':new Date(snapshot-901000).toUTCString()}}[center];
   return Object.defineProperty(new Response(page(center),{headers}),'url',{value:url});
  },snapshot);
  assert.equal(count,4);
  assert.ok(result.unavailable);
 }
});

test('Dec 31 four HTTP 500 mobile centers and stale alternate XML retain diagnostic clocks without active incidents',async()=>{
 const at=Date.parse('2026-12-31T19:28:00Z'),lastModified='Thu, 31 Dec 2026 19:11:44 GMT',requests=[];
 const result=await fetchChpIncidents(async url=>{
  requests.push(url);
  if(url===dispatchUrl)return xmlResponse(kingvaleLog(),{Date:new Date(at).toUTCString(),'Last-Modified':lastModified});
  return new Response('private failure body',{status:500,headers:{Date:new Date(at).toUTCString()}});
 },at,true,true);
 assert.equal(requests.length,5);assert.equal(result.partial,true);assert.equal(result.unavailable,true);
 assert.deepEqual(result.incidents,[]);assert.ok(result.coverage.every(c=>c.mobileCheck.httpStatus===500&&c.mobileCheck.attempts===1&&c.status==='unknown'));
 assert.equal(result.dispatchCheck.state,'stale');assert.equal(result.dispatchCheck.reason,'Stale Last-Modified header');
 assert.equal(result.dispatchCheck.lastModified,'2026-12-31T19:11:44.000Z');assert.equal(result.dispatchCheck.responseDate,'2026-12-31T19:28:00.000Z');
 assert.doesNotMatch(JSON.stringify(result),/private failure body/);
});

test('failed alternate is not fetched again for detail, and cannot remove a still-reported mobile incident',async()=>{
 const requests=[];
 const result=await fetchChpIncidents(async url=>{
  requests.push(url);
  if(url===dispatchUrl)return xmlResponse(kingvaleLog(),{Date:date,'Last-Modified':'Mon, 28 Dec 2026 21:30:00 GMT'});
  const center=new URL(url).searchParams.get('DispatchId');
  return center==='SACC'?new Response('',{status:500}):new Response(page(center,center==='TKCC'?kingvale:''));
 },snapshot,true,true);
 assert.equal(requests.filter(u=>u===dispatchUrl).length,1);
 assert.equal(result.dispatchCheck.state,'stale');assert.equal(result.incidents.length,1);
 assert.equal(result.incidents[0].detail,undefined);assert.equal(result.partial,true);
});

test('scheduled CHP checks one complete official XML listing without mobile fanout',async()=>{
 const requests=[];
 const xml='<State><Center ID = "SAHB">'+Object.keys(centers).map(c=>'<Dispatch ID = "'+c+'">'+(c==='TKCC'?kingvaleLog().replace('<LogTime>','<LogType>"1125-Traffic Hazard"</LogType><Area>"Gold Run"</Area><LogTime>'):'')+'</Dispatch>').join('')+'</Center></State>';
 const result=await fetchChpIncidents(async url=>{requests.push(url);assert.equal(url,dispatchUrl);return new Response(xml,{headers:{Date:date}})},snapshot,true,true,{dispatchFirst:true});
 assert.deepEqual(requests,[dispatchUrl]);assert.equal(result.partial,false);assert.equal(result.dispatchCheck.state,'complete');
 assert.ok(result.coverage.every(x=>x.sourceMode==='dispatch XML'&&x.status==='ok'));
 assert.equal(result.incidents[0].detail.summary,'Semi reported in lane 2');
});
test('scheduled CHP incomplete XML only uses mobile for absent/unverified centers',async()=>{
 const requests=[];
 const result=await fetchChpIncidents(async url=>{
  requests.push(url);
  if(url===dispatchUrl)return xmlResponse(kingvaleLog().replace('<LogTime>','<LogType>"1125-Traffic Hazard"</LogType><Area>"Gold Run"</Area><LogTime>'));
  const c=new URL(url).searchParams.get('DispatchId');assert.notEqual(c,'TKCC');
  return new Response(page(c));
 },snapshot,true,true,{dispatchFirst:true});
 assert.equal(requests[0],dispatchUrl);assert.equal(requests.length,4);assert.equal(result.partial,false);assert.equal(result.dispatchCheck.state,'partial');
 assert.equal(result.coverage[0].sourceMode,'dispatch XML');assert.equal(result.incidents.length,1);
});
test('scheduled dispatch access refusal remains unverified without additional source requests',async()=>{
 for(const reply of [()=>new Response('',{status:429}),()=>new Response('',{status:451}),()=>{throw new DOMException('access denied','NotAllowedError')}]){
  const requests=[];
  const result=await fetchChpIncidents(async url=>{requests.push(url);return reply()},snapshot,true,true,{dispatchFirst:true});
  assert.deepEqual(requests,[dispatchUrl]);assert.equal(result.unavailable,true);assert.ok(result.coverage.every(c=>c.status==='unknown'));
 }
});

test('scheduled dispatch timeout gets one same-URL retry before mobile fanout, with distinct actual request clocks',async()=>{
 let clock=0;const calls=[];
 const xml='<State><Center ID = "SAHB">'+Object.keys(centers).map(c=>'<Dispatch ID = "'+c+'"></Dispatch>').join('')+'</Center></State>';
 const result=await fetchChpIncidents(async url=>{
  calls.push(url);assert.equal(url,dispatchUrl);
  if(calls.length===1){clock=7000;throw new DOMException('timeout','TimeoutError')}
  return new Response(xml,{headers:{Date:new Date(snapshot+7000).toUTCString()}});
 },snapshot,true,true,{dispatchFirst:true,clock:()=>clock});
 assert.deepEqual(calls,[dispatchUrl,dispatchUrl]);assert.equal(result.partial,false);
 assert.equal(result.dispatchCheck.attempts,2);assert.equal(result.dispatchCheck.state,'complete');
 assert.equal(result.dispatchCheck.firstAttempt.transportFailure,'timeout');assert.equal(result.dispatchCheck.firstAttempt.checkedAt,new Date(snapshot).toISOString());
 assert.equal(result.dispatchCheck.checkedAt,new Date(snapshot+7000).toISOString());
 assert.ok(result.coverage.every(c=>c.checkedAt===result.dispatchCheck.checkedAt&&c.status==='ok'));
});

test('two scheduled dispatch timeouts preserve both receipts and actual later mobile clocks; refusal on retry stops fallback',async()=>{
 for(const refuse of [false,true]){
  let clock=0;const calls=[];
  const result=await fetchChpIncidents(async url=>{
   calls.push(url);
   if(url===dispatchUrl){if(calls.length===1){clock=7000;throw new DOMException('timeout','TimeoutError')}clock=10000;if(refuse)return new Response('',{status:403});throw new DOMException('timeout','TimeoutError')}
   const id=new URL(url).searchParams.get('DispatchId');return new Response(page(id),{headers:{Date:new Date(snapshot+10000).toUTCString()}});
  },snapshot,true,true,{dispatchFirst:true,clock:()=>clock});
  assert.equal(calls.filter(u=>u===dispatchUrl).length,2);assert.equal(result.dispatchCheck.attempts,2);
  assert.equal(result.dispatchCheck.firstAttempt.transportFailure,'timeout');assert.equal(result.dispatchCheck.checkedAt,new Date(snapshot+7000).toISOString());
  assert.equal(result.unavailable,refuse);assert.equal(calls.length,refuse?2:6);
  if(!refuse)assert.ok(result.coverage.every(c=>c.mobileCheck.checkedAt===new Date(snapshot+10000).toISOString()));
  else assert.equal(result.dispatchCheck.httpStatus,403);
 }
});

test('a mobile access refusal never starts a late XML fallback or optional details read',async()=>{
 for(const refusal of [403,429,451,'policy']){
  const calls=[];
  const r=await fetchChpIncidents(async url=>{
   calls.push(url);assert.notEqual(url,dispatchUrl);
   const c=new URL(url).searchParams.get('DispatchId');
   if(c==='SACC'){if(refusal==='policy')throw new DOMException('access denied','NotAllowedError');return new Response('',{status:refusal})}
   return new Response(page(c,c==='TKCC'?kingvale:''));
  },snapshot,true,true);
  assert.equal(calls.length,4);assert.equal(r.dispatchCheck,null);assert.equal(r.coverage.find(c=>c.center==='SACC').status,'unknown');assert.equal(r.incidents.length,1);
 }
});
