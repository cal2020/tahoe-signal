import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {checkRelayArchives} from './live-relay-archive.mjs';
import {NV_MONITOR_ROUTES} from '../worker/nevada-monitor-receipt.js';
const ORIGIN='https://ridgepop.com';
const ROADS=['80','50','88','89','267','28'];
// Reports whether production runs this checkout. Publishing is a separate step, so a mismatch warns instead of failing.
export async function buildState({fetcher=fetch,origin=ORIGIN,expected}={}){let deployed=null;try{const r=await fetcher(origin+'/api/version',{signal:AbortSignal.timeout(15000)});if(r.status===200)deployed=(await r.json()).build||null}catch{}return {deployed,expected:expected||null,current:!!expected&&deployed===expected}}
const RESORTS=['heavenly','kirkwood','palisades','northstar'];
export function liveCheckOptions(args){assert.ok(args.every(arg=>arg==='--allow-storage-outage'),'Unknown live-check option');return {allowStorageOutage:args.includes('--allow-storage-outage')}}
// Strict checks still require a complete run. In CI expose the exact coverage
// of a completed scheduled run separately from the scheduler's availability.
export function nvRunCoverage(run){
 const d=JSON.parse(run.detail),routes=NV_MONITOR_ROUTES;
 assert.equal(d.trigger,'scheduled','Scheduled run trigger mismatch');
 assert.ok(Date.parse(run.finished)>=Date.parse(run.started),'Scheduled run clock invalid');
 assert.ok(Array.isArray(d.resorts?.failed)&&d.resorts.failed.length===0,'Scheduled legacy resort sources incomplete ('+(Array.isArray(d.resorts?.failed)?d.resorts.failed.length:'unknown')+' failed)');
 assert.ok(Array.isArray(d.incomplete)&&Array.isArray(d.unavailableRoads),'Scheduled coverage lists missing');
 const gaps=[...new Set([...d.incomplete,...d.unavailableRoads])];
 const expected=new Set([...ROADS,'return:80','return:50',...routes.map(route=>'nv:'+route)]);
 const display=gaps.filter(id=>expected.has(id));
 assert.ok(gaps.length&&gaps.every(id=>routes.some(route=>id==='nv:'+route)),'Scheduled coverage outside accepted Nevada-only diagnostic: '+(display.join(', ')||'none identified')+(display.length!==gaps.length?' · '+(gaps.length-display.length)+' unrecognized groups':''));
 const rows=d.coverage?.nevadaEvidence?.roads;
 return Object.fromEntries(routes.map(route=>{
  const r=rows?.[route];
  assert.ok(r&&!r.unavailable&&[r.current,r.expired,r.unreported].every(n=>Number.isSafeInteger(n)&&n>=0)&&r.current+r.expired+r.unreported>0,'Missing Nevada group '+route);
  return [route,{current:r.current,expired:r.expired,unreported:r.unreported}];
 }));
}
// Run every independent gate, even when one upstream feed fails. No response
// body, identity header, subscription details or raw exception is exported.
export async function checkLiveReport({fetcher=fetch,origin=ORIGIN,allowStorageOutage=false,reportNevada=false,now=Date.now()}={}){
 let nevada=null;
 const checks={};
 const gate=async(id,work)=>{
  try{await work();checks[id]={status:'passed'};return true}
  catch(e){checks[id]={status:'failed',reason:e?.code==='ERR_ASSERTION'?e.message||'Assertion failed':'Request or response unavailable'};return false}
 };
 async function result(path,options={}){
  try{const r=await fetcher(origin+path,{signal:AbortSignal.timeout(30000),...options});return {status:r.status,body:await r.json()}}
  catch{return {status:null,body:null}}
 }
 const until=new Date(Math.floor(now/60000)*60000).toISOString(),since=new Date(Date.parse(until)-3600000).toISOString();
 const historyPath='/api/monitor/history?since='+encodeURIComponent(since)+'&until='+encodeURIComponent(until);
 const [monitor,roadRead,resortRead,weatherRead,cameraRead,signupRead,historyRead]=await Promise.all(['/api/monitor/status','/api/roads','/api/monitor/resorts','/api/weather','/api/cameras','/api/subscription',historyPath].map(path=>result(path)));
 const storageBlocked=monitor.status===503&&monitor.body?.code==='STORAGE_LIMIT';
 const monitorHealthy=monitor.status===200;
 const expectedStorageError=(r,label)=>{assert.equal(r.status,503,label+' must report the expected storage outage');assert.equal(r.body?.code,'STORAGE_LIMIT',label+' must identify STORAGE_LIMIT, not an unrelated failure')};
 const requireOK=(r,label)=>assert.equal(r.status,200,label+' response unavailable (HTTP '+(r.status??'unknown')+')');
 const fresh=(value,label)=>{const at=Date.parse(value);assert.ok(Number.isFinite(at)&&now-at<600000&&at<=now+60000,label+' must be a fresh observation')};
 await gate('monitor-response',()=>{if(storageBlocked)assert.equal(allowStorageOutage,true,'Background storage is blocked; strict launch verification requires a healthy unattended service');else requireOK(monitor,'Monitor')});
 await gate('history',()=>{if(storageBlocked)expectedStorageError(historyRead,'Change history');else{requireOK(historyRead,'Change history');assert.ok(Array.isArray(historyRead.body?.events)&&Array.isArray(historyRead.body?.runs),'History response must contain archived events and run receipts')}});
 const roads=roadRead.body,resorts=resortRead.body,weather=weatherRead.body,cameras=cameraRead.body,subscription=signupRead.body;
 for(const id of ROADS)await gate('highway:'+id,()=>{requireOK(roadRead,'Highways');const road=roads?.roads?.find(r=>r.id===id);assert.ok(road&&typeof road.report==='string'&&road.report.length>0,id+' report');assert.ok(['clear','chains','closure','hold','advisory','report'].includes(road.status),id+' source unavailable');fresh(road.fetchedAt,id+' highway');assert.ok(['https://roads.dot.ca.gov/','https://quickmap.dot.ca.gov/'].some(prefix=>String(road.source).startsWith(prefix)),id+' official source')});
 for(const id of RESORTS)await gate('resort:'+id,()=>{requireOK(resortRead,'Resorts');const r=resorts?.resorts?.find(r=>r.id===id);assert.ok(r?.lifts?.total>0&&Array.isArray(r.lifts.lifts)&&r.lifts.lifts.length>0,id+' lift feed');assert.equal(r.liftStale,false,id+' stale lift feed');fresh(r.liftObservedAt,id+' resort');const issued=Date.parse(r.lifts.issuedAt);assert.ok(Number.isFinite(issued)&&now-issued<=24*3600000&&issued<=Date.parse(r.liftObservedAt)+60000&&issued<=now+60000,id+' publication timestamp must be current')});
 await gate('weather',()=>{requireOK(weatherRead,'Weather');assert.ok(weather?.periods?.length>0&&Number.isFinite(weather.periods[0].temperature),'NWS forecast must contain a real temperature')});
 await gate('cameras',()=>{requireOK(cameraRead,'Cameras');assert.ok(cameras?.cameras?.length>0,'Caltrans must return Tahoe cameras')});
 await gate('anonymous-signup',()=>{requireOK(signupRead,'Anonymous signup');assert.equal(subscription?.signedIn,false,'Anonymous signup must not claim a signed-in account');assert.ok(!Object.hasOwn(subscription,'preferences')&&!Object.hasOwn(subscription,'email'),'Anonymous signup must not expose personal settings')});
 const forbidden=[['/api/subscription',401],['/api/monitor/run',403],['/api/monitor/settings',403],['/api/monitor/test-email',403],['/mcp',403]];
 await Promise.all(forbidden.map(([path,status])=>gate('public-write:'+path,async()=>{const r=await fetcher(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});assert.ok(path==='/mcp'?[401,403,404].includes(r.status):r.status===status,'Public writes must be denied: '+path+' (got '+r.status+')')})));
 await gate('forged-identity',async()=>{const forged=await result('/api/subscription',{headers:{'oai-authenticated-user-id':'public-smoke-forged-identity','oai-authenticated-user-email':'smoke@example.test'}});requireOK(forged,'Public identity-header boundary');assert.equal(forged.body?.signedIn,false,'Public callers must not forge platform identity');assert.ok(!Object.hasOwn(forged.body,'email')&&!Object.hasOwn(forged.body,'preferences'),'Forged identity must not expose a subscription')});
 for(const [id,r,label]of [['highway-archive',roadRead,'Highways'],['resort-archive',resortRead,'Resorts']])await gate(id,()=>{requireOK(r,label);assert.ok(storageBlocked||monitorHealthy,'Archive expectation unknown without monitor status');if(storageBlocked)assert.equal(r.body?.archiveAvailable,false,'Fallback '+label.toLowerCase()+' must disclose unavailable history');else assert.notEqual(r.body?.archiveAvailable,false,label+' report that archive storage is unavailable')});
 const bg=['monitor-privacy','monitor-configuration','monitor-scheduled-freshness','monitor-coverage'];
 if(storageBlocked){for(const id of bg)checks[id]={status:'blocked',reason:'STORAGE_LIMIT'}}
 else{
  const status=monitor.body;
  await gate(bg[0],()=>{requireOK(monitor,'Monitor');assert.equal(status?.canManage,false,'Public status must not grant manage access');assert.ok(status.email&&!Object.hasOwn(status.email,'recipient'),'Public status must omit the recipient')});
  await gate(bg[1],()=>{requireOK(monitor,'Monitor');assert.equal(status?.settings?.enabled,true,'Background monitor must be enabled');assert.equal(status?.email?.configured,true,'Background email sender must be configured');assert.equal(status?.settings?.emailEnabled,true,'Background email must be enabled');for(const id of RESORTS)assert.ok(status.settings.resorts?.includes(id),id+' subscription')});
  await gate(bg[2],()=>{requireOK(monitor,'Monitor');fresh(status?.lastScheduledRun?.started,'Scheduled background check')});
  await gate(bg[3],()=>{requireOK(monitor,'Monitor');if(reportNevada&&status?.lastScheduledRun?.status==='partial')nevada=nvRunCoverage(status.lastScheduledRun);else assert.equal(status?.lastScheduledRun?.status,'ok','Scheduled background coverage incomplete')});
 }
 const failures=Object.entries(checks).filter(([,c])=>c.status==='failed').map(([id,c])=>({id,reason:c.reason}));
 const passed=id=>checks[id]?.status==='passed';
 const reports=[...ROADS.map(id=>'highway:'+id),...RESORTS.map(id=>'resort:'+id),'weather','cameras'];
 const backgroundVerified=['monitor-response','history',...bg].every(passed);
 return {...(nevada?{nevada}:{}),status:failures.length?'failed':nevada?'partial_nevada':storageBlocked?'expected_storage_outage':'passed',
  scope:failures.length?'partial_live_checks':storageBlocked?'live_reports_only':'live_reports_and_unattended_monitor',
  liveReports:reports.every(passed)?'verified':'incomplete',backgroundService:storageBlocked?'blocked_by_storage_limit':backgroundVerified?(nevada?'scheduled_with_coverage_gaps':'verified'):'incomplete',
  ...(storageBlocked?{outageCode:'STORAGE_LIMIT',blockedFeatures:['durable change history','overnight closure tracking','saved subscriber preferences','background email alerts'],note:'This accepted scope does not establish alert or unattended-monitor readiness.'}:passed(bg[2])?{scheduledAt:monitor.body.lastScheduledRun.started}:{}),
  highways:ROADS.filter(id=>passed('highway:'+id)).length,resorts:RESORTS.filter(id=>passed('resort:'+id)).map(id=>{const r=resorts.resorts.find(r=>r.id===id);return {id,lifts:r.lifts.total,issued:r.lifts.issuedAt,observed:r.liftObservedAt}}),
  publicWrites:forbidden.every(([path])=>passed('public-write:'+path))?'denied':'verification-failed',forgedIdentity:passed('forged-identity')?'denied':'verification-failed',
  forecastPeriods:passed('weather')?weather.periods.length:null,cameras:passed('cameras')?cameras.cameras.length:null,
  checks,failures};
}
// Compatibility: callers expecting strict rejection still get every gate's receipt.
export async function checkLive(options={}){
 const report=await checkLiveReport(options);
 if(report.failures.length){const error=new Error(report.failures.map(f=>f.id+': '+f.reason).join('; '));error.report=report;throw error}
 return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const report=await checkLiveReport({...liveCheckOptions(process.argv.slice(2)),reportNevada:true});console.log(JSON.stringify(report));
  if(report.failures.some(f=>f.id==='monitor-coverage'&&/legacy resort sources incomplete/i.test(f.reason)))console.log(JSON.stringify(await checkRelayArchives()));
  if(report.nevada)console.log('::warning::Nevada restrictions remain partially verified. '+JSON.stringify(report.nevada));
  const expected=existsSync('dist/build-id.txt')?readFileSync('dist/build-id.txt','utf8').trim():null,state=await buildState({expected});console.log(JSON.stringify({build:state}));
  if(expected&&!state.current)console.log('::warning::Production build '+(state.deployed||'unknown')+' is not this source ('+expected+'). Publish the Site to release it.');
  if(report.failures.length)process.exitCode=1;
 }catch(error){console.error(error.message);process.exitCode=1}
}
