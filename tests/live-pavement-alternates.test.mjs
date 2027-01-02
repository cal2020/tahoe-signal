import test from 'node:test';
import assert from 'node:assert/strict';
import {independentArchive,independentCurrent,independentMadis,compareAlternatePavement,checkLivePavementAlternates} from '../scripts/live-pavement-alternates.mjs';
const now=Date.parse('2026-12-31T22:10:00Z'),at='2026-12-31T22:05:00.000Z';
const h='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
const csv=(value='35.1',condition='Wet')=>'CD043,2026-12-31 22:05:00,22,'+value+','+condition+',,,,,,';
const current={station:'CD043',network:'CA_RWIS',state:'CA',lat:38.7738,lon:-120.471,utc_valid:at.replace('.000',''),tmpf:20,rwis_subf:50,tsf0:35.1,scond0:'Wet'};
const mh='STAID,OBDATE,OBTIME,PVDR,SUBPVDR,LAT,D,LON,D,RDT1,D,RDT2,D,RDT3,D,RDT4,D,';
const mrow=(k='274.95',qc='V')=>'CD043,12/31/2026,22:05,CADOT,,38.7738,Z,-120.471,Z,'+k+','+qc+',-99999,Z,-99999,Z,-99999,Z,';
const madis=(...rows)=>'<PRE>'+[mh,...rows].join('\n')+'</PRE>';
test('independent alternate parser rejects invalid clock, false zero probe, wrong identity, and contradictory duplicate',()=>{
 assert.deepEqual(independentArchive(h+'\n'+csv(),now).get('CD043').values,[{surfaceF:35.1,condition:'Wet'}]);
 for(const x of [csv('31.999989'),csv('35','unknown')])assert.deepEqual(independentArchive(h+'\n'+x,now).get('CD043').values,[]);
 assert.equal(independentArchive([h,csv(),csv('36'),csv()].join('\n'),now).get('CD043').conflict,true);
 assert.equal(independentArchive(h+'\n'+csv().replace('12-31','11-31'),Date.parse('2026-12-01T22:10:00Z')).size,0);
 assert.deepEqual(independentCurrent({data:[{...current,lat:0},{...current,network:'NV_RWIS'}]},now).size,0);
 assert.deepEqual(independentCurrent({data:[{...current,tsf0:null}]},now).get('CD043').values,[]);
 assert.deepEqual(independentMadis(madis(mrow()),now).get('CD043').values,[{sensor:1,surfaceF:35.2}]);
 assert.deepEqual(independentMadis(madis(mrow('274.95','Q')),now).get('CD043').values,[]);
 assert.equal(independentMadis(madis(mrow(),mrow('276'),mrow()),now).get('CD043').conflict,true);
});
const sources=()=>({backup:{rows:independentArchive(h+'\n'+csv(),now)},currentMirror:{rows:independentCurrent({data:[current]},now)},madis:{rows:independentMadis(madis(mrow()),now)}});
const app=()=>({retrievedAt:new Date(now).toISOString(),coverage:{current:0},points:[{stationId:'CD043',key:'rwis:CD043',unavailable:true,stale:false,conditions:[],reason:'sensor error'}],...Object.fromEntries(['backup','currentMirror','madis'].map(key=>[key,{unavailable:false,rows:[{id:'CD043',observedAt:at,reason:'Caltrans fault',[key==='madis'?'probes':'samples']:[]}]}]))});
test('quality-passing alternate is withheld during a direct instrument fault, not counted as verified pavement',()=>{
 const a=app(),s=sources();let r=compareAlternatePavement(a,s,now);
 assert.equal(r.status,'alternate-listing-agreement-verified');assert.equal(r.primaryCurrent,0);
 assert.equal(r.sources.madis.sourceCandidateStations,1);assert.equal(r.sources.madis.withheld,1);
 a.madis.rows[0].probes=[{sensor:1,surfaceF:35.2}];r=compareAlternatePavement(a,s,now);
 assert.equal(r.sources.madis.rows[0].state,'unsafe-alternate-claim');
 a.madis.rows[0].probes=[];a.coverage.current=1;assert.equal(compareAlternatePavement(a,s,now).primaryCoverageConsistent,false);
});
test('different issue times, missing records and unaccounted withholding are not passed',()=>{
 const a=app(),s=sources();a.points[0].reason='no surface status';a.backup.rows[0].reason='unknown';
 let r=compareAlternatePavement(a,s,now);assert.equal(r.sources.backup.rows[0].state,'unexplained-withholding');
 a.backup.rows[0].observedAt='2026-12-31T22:04:00.000Z';
 assert.equal(compareAlternatePavement(a,s,now).sources.backup.rows[0].state,'different-source-clock');
 a.backup.rows=[];assert.equal(compareAlternatePavement(a,s,now).sources.backup.rows[0].state,'missing-app-row');
});
test('Live audit reconstructs an exact narrower official archive window and preserves failed attempt before retry',async()=>{
 const {archiveURL}=await import('../worker/road-evidence.js');
 const u=new URL(archiveURL(now));u.searchParams.set('sts','2026-12-31T21:10Z');
 let calls=0;const requested=[];
 const fetcher=async url=>{
  const s=String(url);
  if(s.endsWith('/api/pavement')){calls++;const a=app();a.backup.source=u.href;if(calls===1)a.currentMirror.unavailable=true;return Response.json(a)}
  if(s.includes('/cgi-bin/request/rwis.py')){requested.push(new URL(s).searchParams.get('sts'));return new Response(h+'\n'+csv())}
  if(s.includes('/currents.json'))return Response.json({data:[current]});
  return new Response(madis(mrow()));
 };
 const r=await checkLivePavementAlternates({fetcher,origin:'https://example.invalid',clock:()=>now});
 assert.equal(r.status,'alternate-listing-agreement-verified');
 assert.equal(r.attempts.length,2);assert.equal(r.attempts[0].sources.currentMirror.appAvailable,false);
 assert.deepEqual(requested,['2026-12-31T21:10Z','2026-12-31T21:10Z']);
 assert.equal(r.sourceWindows.archive,'60 minutes');
});

test('live alternate audit preserves safe exact transport receipts and does not repeat a denied or throttled source',async()=>{
 for(const status of [401,403,429,451]){
  let appCalls=0,sourceCalls=0;
  const fetcher=async(url,opts)=>{
   const s=String(url);if(s.endsWith('/api/pavement')){appCalls++;return Response.json(app())}
   sourceCalls++;assert.equal(opts.cache,'no-store');
   if(s.includes('/rwis.py'))return new Response('denied',{status});
   if(s.includes('/currents.json'))return Response.json({data:[current]});
   return new Response(madis(mrow()));
  };
  const r=await checkLivePavementAlternates({fetcher,origin:'https://example.invalid',clock:()=>now});
  assert.equal(r.status,'alternate-listing-agreement-incomplete');assert.equal(appCalls,1);assert.equal(sourceCalls,2);
  assert.equal(r.sources.backup.sourceCheck.transportFailure,'http-status');assert.equal(r.sources.backup.sourceCheck.httpStatus,status);
  assert.match(r.sources.backup.sourceCheck.source,/mesonet\.agron\.iastate\.edu\/cgi-bin\/request\/rwis\.py/);
  assert.equal(r.sources.currentMirror.sourceCheck.state,'provider-suppressed');assert.equal(r.sources.currentMirror.sourceCheck.blockedHttpStatus,status);assert.equal(r.sources.currentMirror.sourceCheck.requested,false);assert.equal(r.sources.currentMirror.sourceCheck.httpStatus,undefined);assert.equal(r.sources.madis.sourceCheck.state,'listing-read');
 }
});
test('live alternate audit keeps transient source failure before fresh exact comparison',async()=>{
 let attempts=0;
 const f=async url=>{
  const s=String(url);if(s.endsWith('/api/pavement')){attempts++;return Response.json(app())}
  if(s.includes('/rwis.py'))return attempts===1?new Response('unavailable',{status:503}):new Response(h+'\n'+csv());
  if(s.includes('/currents.json'))return Response.json({data:[current]});
  return new Response(madis(mrow()));
 };
 const r=await checkLivePavementAlternates({fetcher:f,origin:'https://example.invalid',clock:()=>now});
 assert.equal(r.status,'alternate-listing-agreement-verified');assert.equal(attempts,2);
 assert.equal(r.attempts[0].sources.backup.sourceCheck.httpStatus,503);assert.equal(r.attempts[1].sources.backup.sourceCheck.state,'listing-read');
});

test('alternate audit defers both IEM reads when app pause is unreadable, while independent NOAA remains readable',async()=>{
 const calls=[];
 const r=await checkLivePavementAlternates({origin:'https://example.invalid',clock:()=>now,fetcher:async u=>{
  calls.push(u);if(u.endsWith('/api/pavement'))return Response.json({...app(),pauseStorage:{iem:'unverified'}});
  assert.ok(u.includes('madis-data'));return new Response(madis(mrow()));
 }});
 assert.equal(calls.length,2);assert.equal(r.verified,1);
 for(const key of ['backup','currentMirror'])assert.deepEqual([r.sources[key].sourceCheck.state,r.sources[key].sourceCheck.requested,r.sources[key].sourceCheck.httpStatus],['provider-pause-unverified',false,undefined]);
});
test('future app receipt cannot certify alternate coverage even if source rows match',async()=>{
 const r=await checkLivePavementAlternates({origin:'https://example.invalid',clock:()=>now,fetcher:async u=>{
  if(u.endsWith('/api/pavement'))return Response.json({...app(),retrievedAt:new Date(now+60000).toISOString()});
  if(u.includes('/rwis.py'))return new Response(h+'\n'+csv());
  if(u.includes('/currents.json'))return Response.json({data:[current]});
  return new Response(madis(mrow()));
 }});
 assert.equal(r.verified,3);assert.equal(r.primaryCoverageConsistent,false);assert.equal(r.status,'alternate-listing-agreement-incomplete');
});


test('IEM mirror begins only after archive body is parsed; NOAA is independent',async()=>{
 let readingArchive=false,archiveDone=false,mirrorStarted=false,madisStarted=false;
 const r=await checkLivePavementAlternates({origin:'https://example.invalid',clock:()=>now,fetcher:async url=>{
  if(url.endsWith('/api/pavement'))return Response.json(app());
  if(url.includes('/rwis.py')){
   return {ok:true,status:200,headers:new Headers(),text:async()=>{readingArchive=true;await new Promise(resolve=>setTimeout(resolve,15));readingArchive=false;archiveDone=true;return h+'\n'+csv();}};
  }
  if(url.includes('/currents.json')){assert.equal(readingArchive,false);assert.equal(archiveDone,true);mirrorStarted=true;return Response.json({data:[current]});}
  madisStarted=true;return new Response(madis(mrow()));
 }});
 assert.equal(r.status,'alternate-listing-agreement-verified');assert.equal(mirrorStarted,true);assert.equal(madisStarted,true);
});
test('two incomplete attempts can record all three separate matches but cannot pass the joint listing check',async()=>{
 let appReads=0;
 const result=await checkLivePavementAlternates({origin:'https://example.invalid',clock:()=>now,fetcher:async url=>{
  if(url.endsWith('/api/pavement')){appReads++;return Response.json(app());}
  if(url.includes('/rwis.py')){if(appReads===1)throw Error('transient');return new Response(h+'\n'+csv());}
  if(url.includes('/currents.json')){if(appReads===2)throw Error('transient');return Response.json({data:[current]});}
  return new Response(madis(mrow()));
 }});
 assert.equal(result.verified,2);assert.equal(result.status,'alternate-listing-agreement-incomplete');assert.equal(result.attempts.length,2);
 assert.deepEqual(result.independentlyVerifiedAcrossAttempts,['backup','currentMirror','madis']);assert.match(result.acrossAttemptsScope,/not a simultaneous/);
});

test('independent current mirror audit treats retained newer direct clock as the superseding source even after a stale publisher rollback',()=>{
 const a=app(),s=sources(),p=a.points[0];Object.assign(p,{reason:'superseded observation',observedAt:'2026-05-19T19:56:03Z',hardwareState:{status:'healthy',observedAt:'2026-12-31T22:06:00Z'},previous:{observedAt:'2026-12-31T22:06:00Z'}});
 let r=compareAlternatePavement(a,s,now);assert.equal(r.sources.currentMirror.rows[0].state,'withheld-confirmed');
 a.currentMirror.rows[0].samples=[{surfaceF:35.1,condition:'Wet'}];r=compareAlternatePavement(a,s,now);assert.equal(r.sources.currentMirror.rows[0].state,'unsafe-alternate-claim');
});
