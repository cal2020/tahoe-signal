import test from 'node:test';
import assert from 'node:assert/strict';
import {comparePavement,directRows} from '../scripts/live-pavement-agreement.mjs';
const now=Date.parse('2026-12-31T21:35:00Z'),stamp='2026-12-31T21:30:00.000Z';
const raw={data:[{rwis:{recordTimestamp:{recordDate:'2026-12-31',recordTime:'13:30:00',recordEpoch:'1798752600'},location:{locationName:'Hwy 80 at Blue Canyon',route:'I-80',latitude:'39.2834',longitude:'-120.7031'},inService:'true',rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'4',essPavementSensorError:'2',essSurfaceTemperature:'16'}}]}}}}]};
const direct=directRows(raw,'json');
const point={stationId:'CD025',name:'Hwy 80 at Blue Canyon',route:'I-80',lat:39.2834,lon:-120.7031,observedAt:stamp,conditions:['Trace moisture'],surfaceF:[34.9],stale:false,unavailable:false};
const check=(p=point,feeds=[{format:'json',rows:direct}],at=now)=>comparePavement({retrievedAt:new Date(at).toISOString(),points:[p]},feeds,at);
test('direct surface value requires exact time, identity, hardware status and current observation',()=>{
 assert.equal(check().currentVerified,1);assert.equal(check().status,'pavement-coverage-incomplete');
 assert.equal(check({...point,surfaceF:[35]}).rows[0].state,'current-source-disagreement');
 assert.equal(check({...point,observedAt:'2026-12-31T21:29:00Z'}).rows[0].state,'newer-source-observation');
 assert.equal(check({...point,hardwareState:{status:'fault'}}).rows[0].state,'unsafe-current-claim');
 assert.equal(check(point,[],now).rows[0].state,'current-source-time-unmatched');
 assert.equal(check(point,undefined,now+60*60000).rows[0].state,'unsafe-current-claim');
 assert.equal(check({...point,unavailable:true,conditions:[],surfaceF:[]},undefined,now+60*60000).rows[0].state,'unavailable-disclosed');
});
test('direct source encodings preserve named station and raw surface data, including empty CSV fields',()=>{
 const h='locationName,route,latitude,longitude,recordDate,recordTime,inService,essSurfaceStatus.1,essPavementSensorError.1,essSurfaceTemperature.1';
 const row='"Hwy 80 at Blue Canyon",I-80,39.2834,-120.7031,2026-12-31,13:30:00,true,4,2,16';
 for(const [format,body] of [['csv',h+'\n'+row],['txt',h.replaceAll(',','\ufffd')+'\n'+row.replaceAll('"','').replaceAll(',','\ufffd')]]){
  const rows=directRows(body,format);assert.equal(rows.length,1);assert.equal(check(point,[{format,rows}]).currentVerified,1);
 }
 const xml='<data><rwis><locationName>Hwy 80 at Blue Canyon</locationName><route>I-80</route><latitude>39.2834</latitude><longitude>-120.7031</longitude><recordDate>2026-12-31</recordDate><recordTime>13:30:00</recordTime><inService>true</inService><essPavementSensorEntry><essSurfaceStatus>4</essSurfaceStatus><essPavementSensorError>2</essPavementSensorError><essSurfaceTemperature>16</essSurfaceTemperature></essPavementSensorEntry></rwis></data>';
 assert.equal(check(point,[{format:'xml',rows:directRows(xml,'xml')}]).currentVerified,1);
});

test('independent audit checks the precise official minute bucket without accepting arbitrary app urls',async()=>{
 const {checkLivePavementAgreement}=await import('../scripts/live-pavement-agreement.mjs');
 const exact='https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.json?t=202612312135';
 const urls=[];
 const fetcher=async url=>{urls.push(url);if(url.endsWith('/api/pavement'))return Response.json({retrievedAt:new Date(now).toISOString(),points:[{...point,source:exact},{source:'https://untrusted.example/?t=202612312135'}]});if(url===exact)return Response.json(raw);return new Response('',{status:503})};
 const result=await checkLivePavementAgreement({fetcher,now});assert.equal(result.currentVerified,1);assert.ok(urls.includes(exact));assert.ok(!urls.some(u=>u.includes('untrusted.example')));
});

test('missing station, explicitly out-of-service instrument and whole-source outage are separate disclosed cases, not current coverage',()=>{
 const missing={...point,stationId:'CD026',name:'Hwy 80 at Cisco Grove',lat:39.3092,lon:-120.5444,observedAt:null,conditions:[],surfaceF:[],unavailable:true,stale:true,reason:'station missing from latest lists'};
 const app={retrievedAt:new Date(now).toISOString(),points:[missing]};
 const one=comparePavement(app,[{format:'json',rows:direct}],now);
 assert.equal(one.rows[1].state,'source-missing-disclosed');assert.equal(one.sourceMissingDisclosed,1);assert.equal(one.unavailableDisclosed,1);assert.equal(one.currentVerified,0);
 const inactive={...direct[0],name:missing.name,lat:missing.lat,lon:missing.lon,inService:false};
 const two=comparePavement(app,[{format:'json',rows:[inactive]}],now);
 assert.equal(two.rows[1].state,'source-out-of-service-disclosed');assert.deepEqual(two.rows[1].outOfServiceFormats,['json']);assert.equal(two.sourceOutOfServiceDisclosed,1);
 const three=comparePavement(app,[{format:'json',rows:[],failed:true}],now);
 assert.equal(three.rows[1].state,'source-unavailable-disclosed');assert.equal(three.sourceUnavailableDisclosed,1);assert.equal(three.sourceMissingDisclosed,0);
 const bad=comparePavement({...app,points:[{...missing,unavailable:undefined,stale:undefined}]},[{format:'json',rows:direct}],now);
 assert.equal(bad.rows[1].state,'unavailability-not-disclosed');assert.equal(bad.unavailableDisclosed,0);
});
test('direct pavement source read distinguishes an HTTP refusal from a malformed listing',async()=>{
 const {checkLivePavementAgreement}=await import('../scripts/live-pavement-agreement.mjs');
 const f=async(url,opt)=>{
  assert.equal(opt.cache,'no-store');
  if(url.endsWith('/api/pavement'))return Response.json({retrievedAt:new Date(now).toISOString(),points:[point]});
  if(url.endsWith('.json'))return Response.json(raw);
  if(url.endsWith('.xml'))return new Response(null,{status:403});
  return new Response('invalid listing');
 };
 const r=await checkLivePavementAgreement({fetcher:f,now});assert.equal(r.currentVerified,1);
 assert.equal(r.sources.find(s=>s.format==='xml').httpStatus,403);assert.equal(r.sources.find(s=>s.format==='csv').state,'report-invalid');assert.equal(r.sources.find(s=>s.format==='txt').state,'provider-suppressed');
});

test('same-clock station service disagreement cannot validate an otherwise matching direct surface measurement',()=>{
 const disputed=check(point,[{format:'json',rows:direct},{format:'csv',rows:[{...direct[0],inService:false}]}]);
 assert.equal(disputed.currentVerified,0);assert.equal(disputed.rows[0].state,'current-source-service-disagreement');
 const p={...point,unavailable:true,stale:true,conditions:[],surfaceF:[]};
 const uncertain=check(p,[{format:'json',rows:[{...direct[0],inService:null}]}]);
 assert.equal(uncertain.rows[0].state,'source-service-unverified-disclosed');assert.equal(uncertain.sourceServiceUnverifiedDisclosed,1);
});

test('independent current direct observation requires reconciliation when the app is missing or older, without granting a coverage pass',()=>{
 const missing={...point,observedAt:null,stale:true,unavailable:true,conditions:[],surfaceF:[],reason:'station missing from latest lists'};
 for(const p of [missing,{...missing,observedAt:'2026-12-31T21:00:00.000Z'}]){
  const r=check(p);
  assert.equal(r.rows[0].sourceState,'current-direct-candidate');
  assert.equal(r.rows[0].latestSourceAt,stamp);
  assert.equal(r.rows[0].state,'unavailable-needs-reconciliation');
  assert.equal(r.currentVerified,0);
 }
 const error={...direct[0],probes:[{essPavementSensorError:'4',essSurfaceStatus:'4',essSurfaceTemperature:'16'}]};
 const fault=check(missing,[{format:'json',rows:[error]}]);
 assert.equal(fault.rows[0].sourceState,'sensor-error');assert.deepEqual(fault.rows[0].sourceSensorErrorCodes,['4']);assert.equal(fault.rows[0].state,'unavailable-disclosed');
 const disagreement=check(missing,[{format:'json',rows:direct},{format:'csv',rows:[error]}]);
 assert.equal(disagreement.rows[0].sourceState,'probe-disagreement');assert.equal(disagreement.currentVerified,0);
 const inactive=check(missing,[{format:'json',rows:direct},{format:'csv',rows:[{...direct[0],inService:false,at:Date.parse(stamp)+60000}]}]);
 assert.equal(inactive.rows[0].sourceState,'out-of-service');assert.equal(inactive.rows[0].state,'unavailable-disclosed');
 const older=check({...missing,hardwareState:{observedAt:'2026-12-31T21:34:00.000Z',status:'fault'}});
 assert.equal(older.rows[0].sourceState,'current-direct-candidate');assert.equal(older.rows[0].state,'unavailable-disclosed');
});
test('direct CSV and TXT inventory must not silently drop malformed rows or treat malformed quoting as a valid listing',()=>{
 const header='locationName,route,latitude,longitude,recordDate,recordTime,inService,essSurfaceStatus.1,essPavementSensorError.1,essSurfaceTemperature.1';
 const row='"Hwy 80 at Blue Canyon, ""east""\nside",I-80,39.2834,-120.7031,2026-12-31,13:30:00,true,4,2,16';
 const body=header+'\r\n'+row+'\r\n';
 const r=directRows(body,'csv');assert.equal(r.length,1);assert.equal(r[0].name,'Hwy 80 at Blue Canyon, "east"\nside');assert.equal(check(point,[{format:'csv',rows:r}]).currentVerified,1);
 for(const bad of [body+'missing,row',body.replace('"Hwy','"Hwy"oops'),header+',route\n'+row+',I-80',body+'one,two,three,four,five,six,seven,eight,nine,ten,eleven']){
  assert.throws(()=>directRows(bad,'csv'));
 }
 const text=header.replaceAll(',','\ufffd')+'\n'+header.replaceAll(',','\ufffd')+'\nshort\ufffdrow';
 assert.throws(()=>directRows(text,'txt'));
});

test('independent audit never requests a minute representation after an official direct denial',async()=>{
 const {checkLivePavementAgreement}=await import('../scripts/live-pavement-agreement.mjs');
 const exact='https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.json?t=202612312135';
 const calls=[];
 const fetcher=async url=>{
  calls.push(url);if(url.endsWith('/api/pavement'))return Response.json({retrievedAt:new Date(now).toISOString(),points:[{...point,source:exact}]});
  if(url.endsWith('.json'))return Response.json(raw);
  if(url.endsWith('.csv'))return new Response('',{status:403});
  return new Response('',{status:503});
 };
 const r=await checkLivePavementAgreement({fetcher,now});assert.equal(r.directAccessBlocked.httpStatus,403);assert.equal(r.currentVerified,1);assert.equal(calls.length,3);assert.ok(!calls.includes(exact));assert.ok(r.sources.filter(s=>['xml','txt'].includes(s.format)).every(s=>s.state==='provider-suppressed'&&s.requested===false&&s.blockedHttpStatus===403&&!s.httpStatus));
});

test('direct source audit respects an actual app pause or unverified durable state without re-reading the publisher',async()=>{
 const {checkLivePavementAgreement}=await import('../scripts/live-pavement-agreement.mjs');
 const checkedAt=new Date(now-60000).toISOString(),retryAt=new Date(now+1800000).toISOString();
 for(const evidence of [{directSourceAccess:{host:'cwwp2.dot.ca.gov',district:3,httpStatus:403,checkedAt,retryAt}},{pauseStorage:{direct:'unverified'}}]){
  let calls=0;
  const r=await checkLivePavementAgreement({now,fetcher:async url=>{calls++;assert.ok(url.endsWith('/api/pavement'));return Response.json({retrievedAt:new Date(now).toISOString(),points:[],...evidence})}});
  assert.equal(calls,1);assert.equal(r.currentVerified,0);assert.equal(r.directAccessBlocked,undefined);
  assert.ok(r.sources.every(s=>s.requested===false&&!s.httpStatus&&s.state===(evidence.directSourceAccess?'provider-suppressed':'provider-pause-unverified')));
 }
});

test('independent audit rejects a rollback clock older than either retained direct or hardware evidence',()=>{
 const old='2026-12-31T20:00:00.000Z',recent='2026-12-31T21:33:00.000Z';
 const p={...point,unavailable:true,stale:true,conditions:[],surfaceF:[],reason:'superseded observation',observedAt:old,previous:{observedAt:stamp},hardwareState:{status:'healthy',observedAt:recent},sourceRollback:{returnedAt:old,retainedAt:stamp}};
 assert.equal(check(p).rows[0].state,'rollback-evidence-inconsistent');
 p.sourceRollback.retainedAt=recent;assert.equal(check(p).rows[0].state,'unavailable-disclosed');
 assert.equal(check({...point,hardwareState:{status:'healthy',observedAt:recent}}).rows[0].state,'superseded-current-claim');
});
