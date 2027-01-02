import test from 'node:test';
import assert from 'node:assert/strict';
import {checkLive,liveCheckOptions} from '../scripts/check-live.mjs';
const now=Date.parse('2026-12-06T04:30:00Z'),stamp=new Date(now-60000).toISOString();
const ids=['heavenly','kirkwood','palisades','northstar'];
function fixture({outage=false,overrides={},publicWriteStatus=null,forgedIdentity=false}={}){
 const bodies={
  '/api/monitor/status':{canManage:false,settings:{enabled:true,emailEnabled:true,resorts:ids},email:{configured:true},lastScheduledRun:{status:'ok',started:stamp}},
  '/api/roads':{roads:['80','50','88','89','267','28'].map(id=>({id,status:'clear',report:'Official report',source:'https://roads.dot.ca.gov/?roadnumber='+id,fetchedAt:stamp}))},
  '/api/monitor/resorts':{resorts:ids.map(id=>({id,lifts:{total:1,issuedAt:stamp,lifts:[{id:'1',status:'Open'}]},liftStale:false,liftObservedAt:stamp}))},
  '/api/weather':{periods:[{temperature:27}]},'/api/cameras':{cameras:[{location:{route:'I-80'}}]},'/api/subscription':{signedIn:false},'/api/monitor/history':{events:[],runs:[]},
 };
 const statuses={};if(outage){for(const path of ['/api/monitor/status','/api/monitor/history']){statuses[path]=503;bodies[path]={error:'Storage limit',code:'STORAGE_LIMIT'}}bodies['/api/roads'].archiveAvailable=false;bodies['/api/monitor/resorts'].archiveAvailable=false}
 for(const [path,value]of Object.entries(overrides)){if(value.status!==undefined)statuses[path]=value.status;if(value.body!==undefined)bodies[path]=value.body;else if(value.update)value.update(bodies[path])}
 const calls=[];
 const fetcher=async(url,options={})=>{const path=new URL(url).pathname;calls.push({path,options});if(forgedIdentity&&options.headers?.['oai-authenticated-user-id'])return Response.json({signedIn:true,email:'forged@example.test'});if(options.method==='POST')return new Response(null,{status:publicWriteStatus??(path==='/api/subscription'?401:403)});assert.ok(Object.hasOwn(bodies,path),'Unexpected fixture endpoint '+path);return Response.json(bodies[path],{status:statuses[path]||200})};
 return {fetcher,calls};
}
test('strict default verifies live sources, scheduled recording and private identity boundaries',async()=>{
 const f=fixture(),r=await checkLive({fetcher:f.fetcher,now});assert.equal(r.status,'passed');assert.equal(r.scope,'live_reports_and_unattended_monitor');assert.equal(r.backgroundService,'verified');assert.equal(r.scheduledAt,stamp);assert.equal(r.highways,6);assert.equal(r.resorts.length,4);assert.equal(r.forgedIdentity,'denied');assert.ok(f.calls.some(c=>c.options.headers?.['oai-authenticated-user-id']));assert.equal(f.calls.filter(c=>c.options.method==='POST').length,5);
});
test('strict check fails on STORAGE_LIMIT unless the narrower scope is explicitly accepted',async()=>{
 const f=fixture({outage:true});await assert.rejects(checkLive({fetcher:f.fetcher,now}),/strict launch verification/);
});
test('accepted storage outage verifies live reports and explicitly reports blocked alert/history features',async()=>{
 const f=fixture({outage:true}),r=await checkLive({fetcher:f.fetcher,allowStorageOutage:true,now});assert.equal(r.status,'expected_storage_outage');assert.equal(r.scope,'live_reports_only');assert.equal(r.backgroundService,'blocked_by_storage_limit');assert.equal(r.outageCode,'STORAGE_LIMIT');assert.ok(r.blockedFeatures.includes('background email alerts'));assert.ok(r.blockedFeatures.includes('durable change history'));assert.equal(r.scheduledAt,undefined);assert.match(r.note,/does not establish alert or unattended-monitor readiness/);
});
test('storage-outage option never accepts unrelated failures or an incorrect outage code',async()=>{
 for(const overrides of [
  {'/api/monitor/status':{status:500,body:{code:'STORAGE_LIMIT'}}},
  {'/api/monitor/status':{status:503,body:{code:'BACKGROUND_UNAVAILABLE'}}},
  {'/api/monitor/history':{status:503,body:{code:'BACKGROUND_UNAVAILABLE'}}},
  {'/api/monitor/history':{status:500,body:{code:'STORAGE_LIMIT'}}},
  {'/api/weather':{status:502,body:{error:'Feed unavailable'}}},
 ]){const f=fixture({outage:true,overrides});await assert.rejects(checkLive({fetcher:f.fetcher,allowStorageOutage:true,now}))}
});
test('accepted outage still rejects missing/stale roads, resort failures, and absent weather or cameras',async()=>{
 for(const [path,update]of [
  ['/api/roads',d=>d.roads.pop()],
  ['/api/roads',d=>d.roads[0].fetchedAt='2020-01-01T00:00:00Z'],
  ['/api/monitor/resorts',d=>d.resorts[0].lifts=null],
  ['/api/monitor/resorts',d=>d.resorts[0].liftStale=true],
  ['/api/monitor/resorts',d=>d.resorts[0].lifts.issuedAt='2020-01-01T00:00:00Z'],
  ['/api/monitor/resorts',d=>delete d.resorts[0].lifts.issuedAt],
  ['/api/monitor/resorts',d=>d.resorts[0].lifts.issuedAt=new Date(now+3600000).toISOString()],
  ['/api/weather',d=>d.periods=[]],
  ['/api/cameras',d=>d.cameras=[]],
  ['/api/roads',d=>delete d.archiveAvailable],
 ]){const f=fixture({outage:true,overrides:{[path]:{update}}});await assert.rejects(checkLive({fetcher:f.fetcher,allowStorageOutage:true,now}))}
});
test('security and healthy-service requirements cannot be weakened by the outage flag',async()=>{
 let f=fixture({outage:true,publicWriteStatus:200});await assert.rejects(checkLive({fetcher:f.fetcher,allowStorageOutage:true,now}),/Public writes must be denied/);
 f=fixture({outage:true,forgedIdentity:true});await assert.rejects(checkLive({fetcher:f.fetcher,allowStorageOutage:true,now}),/must not forge platform identity/);
 f=fixture({outage:true,overrides:{'/api/subscription':{body:{signedIn:false,email:'must-not-leak@example.test'}}}});await assert.rejects(checkLive({fetcher:f.fetcher,allowStorageOutage:true,now}),/must not expose personal/);
 f=fixture({overrides:{'/api/monitor/status':{update:d=>d.lastScheduledRun.started='2020-01-01T00:00:00Z'}}});await assert.rejects(checkLive({fetcher:f.fetcher,allowStorageOutage:true,now}),/fresh observation/);
 f=fixture({overrides:{'/api/monitor/status':{update:d=>d.email.configured=false}}});await assert.rejects(checkLive({fetcher:f.fetcher,allowStorageOutage:true,now}),/sender must be configured/);
 f=fixture({overrides:{'/api/roads':{update:d=>d.archiveAvailable=false}}});await assert.rejects(checkLive({fetcher:f.fetcher,allowStorageOutage:true,now}),/storage is unavailable/);
});
test('CLI keeps strict defaults and requires the exact explicit outage option',()=>{
 assert.deepEqual(liveCheckOptions([]),{allowStorageOutage:false});assert.deepEqual(liveCheckOptions(['--allow-storage-outage']),{allowStorageOutage:true});assert.throws(()=>liveCheckOptions(['--allow-failure']),/Unknown live-check option/);
});

test('platform authentication may deny public MCP before the owner-only Worker guard',async()=>{const f=fixture({outage:true}),fetcher=(url,options={})=>new URL(url).pathname==='/mcp'&&options.method==='POST'?Promise.resolve(new Response(null,{status:401})):f.fetcher(url,options);const r=await checkLive({fetcher,allowStorageOutage:true,now});assert.equal(r.publicWrites,'denied')});
test('partial receipts are strict by default and only scoped Nevada gaps can be reported separately',async()=>{
 const roads=Object.fromEntries(['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'].map(k=>[k,{current:0,expired:2,unreported:1}]));
 const detail={trigger:'scheduled',resorts:{failed:[]},unavailableRoads:['nv:SR-431'],incomplete:['nv:SR-431'],coverage:{nevadaEvidence:{roads}}};
 const run=reportNevada=>checkLive({now,reportNevada,fetcher:fixture({overrides:{'/api/monitor/status':{update:d=>Object.assign(d.lastScheduledRun,{status:'partial',finished:stamp,detail:JSON.stringify(detail)})}}}).fetcher});
 await assert.rejects(run(false));assert.equal((await run(true)).status,'partial_nevada');
 detail.incomplete.push('nv:SR-88');detail.unavailableRoads.push('nv:SR-88');const seven=await run(true);assert.equal(seven.status,'partial_nevada');assert.equal(seven.backgroundService,'scheduled_with_coverage_gaps');assert.deepEqual(seven.nevada['SR-88'],{current:0,expired:2,unreported:1});await assert.rejects(run(false));
 const saved=roads['SR-88'];delete roads['SR-88'];await assert.rejects(run(true),/Missing Nevada group SR-88/);roads['SR-88']=saved;
 detail.incomplete.push('nv:SR-999');await assert.rejects(run(true),/unrecognized groups/);detail.incomplete.pop();
 detail.incomplete.push('80');await assert.rejects(run(true));detail.incomplete.pop();
 delete roads['I-580'];await assert.rejects(run(true));
});

test('all independent gates are recorded after stale lift feed and failed road transport',async()=>{
 const f=fixture({overrides:{'/api/monitor/resorts':{update:d=>d.resorts[0].liftStale=true},'/api/weather':{status:502,body:{error:'Unavailable'}}}});
 const fetcher=(url,options={})=>new URL(url).pathname==='/api/roads'?Promise.reject(Error('internal private transport details')):f.fetcher(url,options);
 await assert.rejects(checkLive({fetcher,now}),e=>{
  const r=e.report;assert.equal(r.status,'failed');assert.equal(r.liveReports,'incomplete');assert.equal(r.highways,0);assert.equal(r.resorts.length,3);
  assert.equal(r.checks['resort:heavenly'].status,'failed');assert.equal(r.checks['resort:kirkwood'].status,'passed');
  assert.equal(r.checks.weather.status,'failed');assert.equal(r.checks.cameras.status,'passed');
  assert.equal(r.backgroundService,'verified');assert.equal(r.forgedIdentity,'denied');assert.equal(r.publicWrites,'denied');
  assert.equal(r.checks['highway-archive'].status,'failed');assert.equal(r.checks['resort-archive'].status,'passed');
  assert.doesNotMatch(JSON.stringify(r),/internal private transport details/);return true;
 });
 assert.equal(f.calls.filter(c=>c.options.method==='POST').length,5);
});

test('non-storage monitor response failure independently records source and privacy gates',async()=>{
 const f=fixture({overrides:{'/api/monitor/status':{status:503,body:{code:'BACKGROUND_UNAVAILABLE'}}}});
 await assert.rejects(checkLive({fetcher:f.fetcher,now}),e=>{
  const r=e.report;assert.equal(r.highways,6);assert.equal(r.liveReports,'verified');assert.equal(r.backgroundService,'incomplete');
  assert.equal(r.checks['monitor-privacy'].status,'failed');assert.equal(r.checks['monitor-configuration'].status,'failed');
  assert.equal(r.checks['highway-archive'].status,'failed');assert.equal(r.checks['history'].status,'passed');return true;
 });
});
