import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const ORIGIN='https://tahoe-signal.escape4242.chatgpt.site';
const ROADS=['80','50','88','89','267','28'];
// Reports whether production runs this checkout. Publishing is a separate step, so a mismatch warns instead of failing.
export async function buildState({fetcher=fetch,origin=ORIGIN,expected}={}){let deployed=null;try{const r=await fetcher(origin+'/api/version',{signal:AbortSignal.timeout(15000)});if(r.status===200)deployed=(await r.json()).build||null}catch{}return {deployed,expected:expected||null,current:!!expected&&deployed===expected}}
const RESORTS=['heavenly','kirkwood','palisades','northstar'];
export function liveCheckOptions(args){assert.ok(args.every(arg=>arg==='--allow-storage-outage'),'Unknown live-check option');return {allowStorageOutage:args.includes('--allow-storage-outage')}}
// Strict checks still require a complete run. In CI expose the exact coverage
// of a completed scheduled run separately from the scheduler's availability.
export function nvRunCoverage(run){
 const d=JSON.parse(run.detail),routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580'];
 assert.equal(d.trigger,'scheduled');
 assert.ok(Date.parse(run.finished)>=Date.parse(run.started));
 assert.ok(Array.isArray(d.resorts?.failed)&&d.resorts.failed.length===0,'Scheduled legacy resort sources incomplete ('+(Array.isArray(d.resorts?.failed)?d.resorts.failed.length:'unknown')+' failed)');
 assert.ok(Array.isArray(d.incomplete)&&Array.isArray(d.unavailableRoads));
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
export async function checkLive({fetcher=fetch,origin=ORIGIN,allowStorageOutage=false,reportNevada=false,now=Date.now()}={}){
 let nevada=null;
 async function result(path,options={}){const r=await fetcher(origin+path,{signal:AbortSignal.timeout(30000),...options});return {status:r.status,body:await r.json()}}
 const until=new Date(Math.floor(now/60000)*60000).toISOString(),since=new Date(Date.parse(until)-3600000).toISOString();
 const historyPath='/api/monitor/history?since='+encodeURIComponent(since)+'&until='+encodeURIComponent(until);
 const paths=['/api/monitor/status','/api/roads','/api/monitor/resorts','/api/weather','/api/cameras','/api/subscription',historyPath];
 const responses=await Promise.all(paths.map(path=>result(path)));
 const [monitor,roadRead,resortRead,weatherRead,cameraRead,signupRead,historyRead]=responses;
 const storageBlocked=monitor.status===503&&monitor.body?.code==='STORAGE_LIMIT';
 if(storageBlocked)assert.equal(allowStorageOutage,true,'Background storage is blocked; strict launch verification requires a healthy unattended service');
 else assert.equal(monitor.status,200,'Unexpected monitor failure');
 const expectedStorageError=(r,label)=>{assert.equal(r.status,503,label+' must report the expected storage outage');assert.equal(r.body?.code,'STORAGE_LIMIT',label+' must identify STORAGE_LIMIT, not an unrelated failure')};
 if(storageBlocked)expectedStorageError(historyRead,'Change history');
 else{assert.equal(historyRead.status,200,'Change history');assert.ok(Array.isArray(historyRead.body.events)&&Array.isArray(historyRead.body.runs),'History response must contain archived events and run receipts')}
 for(const [index,label]of [[1,'Highways'],[2,'Resorts'],[3,'Weather'],[4,'Cameras'],[5,'Anonymous signup']])assert.equal(responses[index].status,200,label);
 const roads=roadRead.body,resorts=resortRead.body,weather=weatherRead.body,cameras=cameraRead.body,subscription=signupRead.body;
 const fresh=(value,label)=>{const at=Date.parse(value);assert.ok(Number.isFinite(at)&&now-at<600000&&at<=now+60000,label+' must be a fresh observation')};
 for(const id of ROADS){const road=roads.roads?.find(r=>r.id===id);assert.ok(road&&typeof road.report==='string'&&road.report.length>0,id+' report');assert.ok(['clear','chains','closure','hold','advisory','report'].includes(road.status),id+' source unavailable');fresh(road.fetchedAt,id+' highway');assert.ok(['https://roads.dot.ca.gov/','https://quickmap.dot.ca.gov/'].some(prefix=>String(road.source).startsWith(prefix)),id+' official source')}
 for(const id of RESORTS){const r=resorts.resorts?.find(r=>r.id===id);assert.ok(r?.lifts?.total>0&&Array.isArray(r.lifts.lifts)&&r.lifts.lifts.length>0,id+' lift feed');assert.equal(r.liftStale,false,id+' stale lift feed');fresh(r.liftObservedAt,id+' resort');const issued=Date.parse(r.lifts.issuedAt);assert.ok(Number.isFinite(issued)&&now-issued<=24*3600000&&issued<=Date.parse(r.liftObservedAt)+60000&&issued<=now+60000,id+' publication timestamp must be current')}
 assert.ok(weather.periods?.length>0&&Number.isFinite(weather.periods[0].temperature),'NWS forecast must contain a real temperature');
 assert.ok(cameras.cameras?.length>0,'Caltrans must return Tahoe cameras');
 assert.equal(subscription.signedIn,false,'Anonymous signup must not claim a signed-in account');assert.ok(!Object.hasOwn(subscription,'preferences')&&!Object.hasOwn(subscription,'email'),'Anonymous signup must not expose personal settings');
 const forbidden=[['/api/subscription',401],['/api/monitor/run',403],['/api/monitor/settings',403],['/api/monitor/test-email',403],['/mcp',403]];
 await Promise.all(forbidden.map(async([path,status])=>{const r=await fetcher(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});assert.ok(path==='/mcp'?[401,403].includes(r.status):r.status===status,'Public writes must be denied: '+path+' (got '+r.status+')')}));
 const forged=await result('/api/subscription',{headers:{'oai-authenticated-user-id':'public-smoke-forged-identity','oai-authenticated-user-email':'smoke@example.test'}});
 assert.equal(forged.status,200,'Public identity-header boundary');assert.equal(forged.body.signedIn,false,'Public callers must not forge platform identity');assert.ok(!Object.hasOwn(forged.body,'email')&&!Object.hasOwn(forged.body,'preferences'),'Forged identity must not expose a subscription');
 if(storageBlocked){assert.equal(roads.archiveAvailable,false,'Fallback highways must disclose unavailable history');assert.equal(resorts.archiveAvailable,false,'Fallback resorts must disclose unavailable history')}
 else{assert.notEqual(roads.archiveAvailable,false,'Highways report that archive storage is unavailable');assert.notEqual(resorts.archiveAvailable,false,'Resorts report that archive storage is unavailable');const status=monitor.body;assert.equal(status.canManage,false);assert.ok(!Object.hasOwn(status.email,'recipient'),'Public status must omit the recipient');assert.equal(status.settings.enabled,true);assert.equal(status.email.configured,true,'Background email sender must be configured');assert.equal(status.settings.emailEnabled,true,'Background email must be enabled');if(reportNevada&&status.lastScheduledRun?.status==='partial')nevada=nvRunCoverage(status.lastScheduledRun);else assert.equal(status.lastScheduledRun?.status,'ok');fresh(status.lastScheduledRun.started,'Scheduled background check');for(const id of RESORTS)assert.ok(status.settings.resorts.includes(id),id+' subscription')}
 return {...(nevada?{nevada}:{}),status:nevada?'partial_nevada':storageBlocked?'expected_storage_outage':'passed',scope:storageBlocked?'live_reports_only':'live_reports_and_unattended_monitor',liveReports:'verified',backgroundService:nevada?'scheduled_with_coverage_gaps':storageBlocked?'blocked_by_storage_limit':'verified',...(storageBlocked?{outageCode:'STORAGE_LIMIT',blockedFeatures:['durable change history','overnight closure tracking','saved subscriber preferences','background email alerts'],note:'This accepted scope does not establish alert or unattended-monitor readiness.'}:{scheduledAt:monitor.body.lastScheduledRun.started}),highways:ROADS.length,resorts:resorts.resorts.filter(r=>RESORTS.includes(r.id)).map(r=>({id:r.id,lifts:r.lifts.total,issued:r.lifts.issuedAt,observed:r.liftObservedAt})),publicWrites:'denied',forgedIdentity:'denied',forecastPeriods:weather.periods.length,cameras:cameras.cameras.length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const result=await checkLive({...liveCheckOptions(process.argv.slice(2)),reportNevada:true});console.log(JSON.stringify(result));if(result.nevada)console.log('::warning::Nevada restrictions remain partially verified. '+JSON.stringify(result.nevada));const expected=existsSync('dist/build-id.txt')?readFileSync('dist/build-id.txt','utf8').trim():null,state=await buildState({expected});console.log(JSON.stringify({build:state}));if(expected&&!state.current)console.log('::warning::Production build '+(state.deployed||'unknown')+' is not this source ('+expected+'). Publish the Site to release it.')}catch(error){console.error(error.message);process.exitCode=1}}
