import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDirectRWIS,fetchDirectRWIS,attachDirectRWIS,RWIS_API} from '../worker/nevada-rwis.js';
import {roadSnapshot} from '../worker/road-snapshot.js';
import {runMonitor,monitorAPI} from '../worker/monitor.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T23:54:00Z'),at=new Date(now).toISOString(),stamp='2026-12-31T15:49:27-08:00',obs='2026-12-31T23:49:27.000Z';
const raw=(param='essAirTemperature',Value=0,extra={})=>({EssId:12,DeviceDescription:'US-50 Kahle Drive (D2014)',CenterId:2,LatitudeInMicroDegs:38970460,LongitudeInMicroDegs:-119935220,Parameter:param,Value,ValueError:1001,DateTime:stamp,SensorAvailability:'SENSOR AVAILABLE',DataThere:'SENSOR AVAILABLE',IsActive:false,...extra});
const names=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const primary={name:'US-50 Kahle Drive',stale:false,airF:0,gustMph:20,observedAt:'2026-12-31T23:49:00Z'};
const group=route=>({route,segments:[],incidents:[],incidentsAt:at,stations:route==='US-50'?[primary]:[],weatherCoverage:{current:route==='US-50'?1:0}});
const before={retrievedAt:at,groups:names.slice(0,-1).map(group),approach88:group('SR-88')};
const sample=[[raw(),raw('windSensorGustSpeed',20,{ValueError:65535}),raw('essVisibility',6561.7,{ValueError:1000001}),raw('essPrecipYesNo',3,{ValueError:3}),raw('essSurfaceTemperature',-2)]];
test('direct alternate measured fields keep precise source offsets, true zero, status and scope; no surface or precip guesses',()=>{
 const result=parseDirectRWIS([...sample,[raw('essAirTemperature',40,{EssId:34,DeviceDescription:'I-80 Sparks Blvd (D2042)'})]],now);
 assert.equal(result.status,'partial');assert.equal(result.stations.length,1);const s=result.stations[0];assert.equal(s.activation,'inactive');assert.equal(s.fields.airF.value,0);assert.equal(s.fields.airF.observedAt,obs);assert.equal(s.fields.visibilityFt.value,6561.7);assert.equal(s.fields.gustMph.value,20);assert.ok(!('surfaceF' in s.fields));assert.equal(s.fields.precipitationCode.value,null);assert.ok(!('precipitation' in s.fields));assert.ok(result.issues.some(x=>x.includes('Reviewed station missing')));
 for(const r of [raw('essAirTemperature',1001),raw('essAirTemperature',0,{DataThere:'NO DATA'}),raw('essAirTemperature',0,{SensorAvailability:'NO SENSOR'}),raw('essAirTemperature',0,{DateTime:'0001-01-01T00:00:00-08:00'}),raw('essAirTemperature',0,{DateTime:'2026-12-31T16:49:27-08:00'}),raw('essAirTemperature',0,{DateTime:'2026-12-31T14:49:27-08:00'}),raw('essAirTemperature',0,{DateTime:'2026-12-31T15:49:27'}),raw('essAirTemperature','0')]){
   assert.equal(parseDirectRWIS([[r]],now).stations[0].fields.airF.value,null);
 }
 assert.equal(parseDirectRWIS([[raw(),raw('essAirTemperature',1)]],now).stations[0].fields.airF.status,'ambiguous');
 assert.equal(parseDirectRWIS([sample[0],sample[0]],now).stations.length,0);
 assert.equal(parseDirectRWIS([[raw('essAirTemperature',0,{DeviceDescription:'US-50 Dayton'})]],now).stations.length,0);
 assert.equal(parseDirectRWIS([[raw(),raw('windSensorGustSpeed',20,{IsActive:true})]],now).stations.length,0);
});
test('source transport uses one direct public request; no-data/transport fail is unavailable, not empty verified',async()=>{
 const seen=[];const r=await fetchDirectRWIS(async url=>{seen.push(url);return sample},()=>now);assert.deepEqual(seen,[RWIS_API]);assert.equal(r.status,'partial');
 for(const f of [async()=>{throw Error('outage')},async()=>[],async()=>({error:true})])assert.equal((await fetchDirectRWIS(f,()=>now)).status,'unavailable');
});
test('all seven routes have separate receipt; only matching current 511 minute/value indicates shared distribution, not independent measurements',async()=>{
 const d=attachDirectRWIS(before,parseDirectRWIS(sample,now)),s=d.groups[1].directRWIS.stations[0];
 assert.equal(s.fields.airF.agreesWith511,true);assert.equal(s.fields.gustMph.agreesWith511,true);
 assert.equal(d.directRWIS.coverage.agreesWith511,1);assert.equal(d.directRWIS.coverage.active,0);assert.equal(d.directRWIS.coverage.activationUnconfirmed,1);assert.equal(d.approach88.directRWIS.coverage.expected,0);
 assert.deepEqual(d.groups[1].weatherCoverage,before.groups[1].weatherCoverage);assert.deepEqual(d.groups[1].stations,before.groups[1].stations);
 const snap=n=>roadSnapshot([],{retrievedAt:at,points:[]},{retrievedAt:at,incidents:[],coverage:[]},n);
 assert.deepEqual(snap(d).roads,snap(before).roads);assert.deepEqual(snap(d).incomplete,snap(before).incomplete);
 const db=database();await runMonitor({DB:db},async()=>snap(d));const last=(await (await monitorAPI(new Request('https://example.test/api/monitor/latest'),{DB:db})).json()).lastRun;
 assert.deepEqual(last.nevadaDirectRWIS,snap(d).coverage.nevadaDirectRWIS);assert.equal(last.comparisonComplete,false);
 const stale=structuredClone(before);stale.groups[1].stations[0].stale=true;
 assert.equal(attachDirectRWIS(stale,parseDirectRWIS(sample,now)).directRWIS.coverage.agreesWith511,0);
 const p=page({now:at});await p.settle();
 const render=(row,failed=false)=>p.run('nvDirectRWISMarkup('+JSON.stringify(row)+','+failed+')');
 const html=render(d.groups[1].directRWIS);
 assert.match(html,/listed inactive — current measurement unconfirmed/);assert.match(html,/Air 0°F/);assert.match(html,/matches current 511 value\/time/);assert.match(html,/not independent pavement measurements/);
 assert.match(render(d.approach88.directRWIS),/No reviewed direct station/);
 assert.doesNotMatch(render(d.groups[1].directRWIS,true),/Air 0°F/);
 const old=structuredClone(d.groups[1].directRWIS);old.checkedAt='2026-12-31T22:00:00Z';assert.doesNotMatch(render(old),/Air 0°F/);
});
test('independent live gate identifies missing station, unmatched value and activation discrepancy',async()=>{
 const {compareDirectRWIS}=await import('../scripts/live-nevada-rwis-agreement.mjs');
 const d=attachDirectRWIS(before,parseDirectRWIS(sample,now));
 const r=compareDirectRWIS(sample,sample,d,now);
 assert.equal(r.status,'direct-rwis-agreement-incomplete');assert.equal(r.total,28);assert.equal(r.matched,1);
 const mutated=structuredClone(d);mutated.groups[1].directRWIS.stations[0].fields.airF.value=5;mutated.groups[1].directRWIS.stations[0].activation='active';
 const bad=compareDirectRWIS(sample,sample,mutated,now);assert.equal(bad.matched,0);assert.match(bad.details.find(x=>x.id===12).mismatches.join(' '),/identity\/activation.*airF source value/);
});

test('distinct NDOT table indexes: one field with a no-data sibling is measurable; two valid or unidentified rows remain ambiguous',async()=>{
 const first=raw('essAirTemperature',22.5,{SensorId:1,TableIndex:1});
 const missing=raw('essAirTemperature',0,{SensorId:1,TableIndex:2,DateTime:'0001-01-01T00:00:00-08:00',DataThere:'NO DATA'});
 const sourceRows=[[first,missing]];
 const result=parseDirectRWIS(sourceRows,now),f=result.stations[0].fields.airF;
 assert.deepEqual(f,{observedAt:obs,value:22.5,status:'dated-reading',sensorId:1,tableIndex:1,unavailableSiblingCount:1});
 for(const alternate of [{...missing,TableIndex:1},{...missing,TableIndex:undefined},{...missing,DataThere:'SENSOR AVAILABLE',DateTime:stamp,Value:23},{...missing,DataThere:'fault'}]){
  assert.equal(parseDirectRWIS([[first,alternate]],now).stations[0].fields.airF.status,'ambiguous');
 }
 // This fixture tests a unique usable sensor sibling, not a disagreement between distributors.
 const matching=structuredClone(before);matching.groups[1].stations[0].airF=22.5;
 const d=attachDirectRWIS(matching,result),{compareDirectRWIS}=await import('../scripts/live-nevada-rwis-agreement.mjs');
 assert.equal(compareDirectRWIS(sourceRows,sourceRows,d,now).matched,1);
 const p=page({now:at});await p.settle();assert.match(p.run('nvDirectRWISMarkup('+JSON.stringify(d.groups[1].directRWIS)+',false)'),/Air 22.5°F.*other sensor\(s\) report no data/);
});

test('NTCIP directional and precipitation codes: exact integers with documented error values; no pavement inference',async()=>{
 const direction=(v,e={})=>raw('windSensorAvgDirection',v,{ValueError:361,...e});
 const precip=(v,e={})=>raw('essPrecipYesNo',v,{ValueError:3,...e});
 const gust=(v,e={})=>raw('windSensorGustDirection',v,{ValueError:361,...e});
 const rows=[[raw(),direction(0),gust(360),precip(2)]];
 const result=parseDirectRWIS(rows,now),f=result.stations[0].fields;
 assert.equal(f.windDirectionDeg.value,0);assert.equal(f.gustDirectionDeg.value,360);assert.equal(f.precipitationCode.value,2);
 for(const v of [361,1.5,-1])assert.equal(parseDirectRWIS([[direction(v)]],now).stations[0].fields.windDirectionDeg.value,null);
 for(const v of [0,3,1.5,4])assert.equal(parseDirectRWIS([[precip(v)]],now).stations[0].fields.precipitationCode.value,null);
 for(const e of [{DataThere:'NO DATA'},{SensorAvailability:'NO SENSOR'},{DateTime:'2026-12-31T14:49:27-08:00'}])assert.equal(parseDirectRWIS([[precip(1,e)]],now).stations[0].fields.precipitationCode.value,null);
 const d=attachDirectRWIS(before,result),{compareDirectRWIS}=await import('../scripts/live-nevada-rwis-agreement.mjs');assert.equal(compareDirectRWIS(rows,rows,d,now).matched,1);
 const p=page({now:at});await p.settle();const render=rows=>p.run('nvDirectRWISMarkup('+JSON.stringify(attachDirectRWIS(before,parseDirectRWIS(rows,now)).groups[1].directRWIS)+',false)');
 const html=render(rows);assert.match(html,/Wind direction calm\/variable/);assert.match(html,/Gust direction from 360° true/);assert.match(html,/Precipitation sensor no moisture detected/);
 assert.match(render([[raw(),precip(1)]]),/moisture detected/);assert.match(render([[raw(),precip(3)]]),/Precipitation sensor: no usable recent reading/);
 assert.doesNotMatch(render([[raw(),precip(3)]]),/no moisture detected/);assert.match(html,/do not confirm restrictions or road surface/);
});

test('independent direct gate never assembles a station out of different bracketing snapshots',async()=>{
 const {compareDirectRWIS}=await import('../scripts/live-nevada-rwis-agreement.mjs');
 const first=[[raw('essAirTemperature',19),raw('windSensorGustSpeed',20,{ValueError:65535})]],second=[[raw('essAirTemperature',21),raw('windSensorGustSpeed',25,{ValueError:65535})]];
 const mixed=[[first[0][0],second[0][1]]],app=attachDirectRWIS(before,parseDirectRWIS(mixed,now));
 const r=compareDirectRWIS(first,second,app,now);assert.equal(r.matched,0);
 assert.ok(r.details.find(d=>d.id===12).mismatches.includes('no complete bracketing station snapshot'));
 for(const list of [first,second]){
  const complete=attachDirectRWIS(before,parseDirectRWIS(list,now));
  assert.equal(compareDirectRWIS(first,second,complete,now).matched,1);
 }
 const wrong=structuredClone(app);wrong.groups.push(wrong.groups[1]);
 assert.ok(compareDirectRWIS(first,second,wrong,now).issues.includes('Unexpected or duplicate road group'));
});
test('surface parameter inventory records presence and publisher flag only, never raw pavement values or coverage',async()=>{
 const {inventorySurfaceFields,compareDirectRWIS}=await import('../scripts/live-nevada-rwis-agreement.mjs');
 const a=[[raw(),raw('essSurfaceTemperature',28.73,{ValueError:9999}),raw('essSurfaceStatus',3,{DataThere:'NO DATA'}),raw('essSurfaceFreezePoint',4,{DateTime:'2026-12-31T14:49:27-08:00'}),raw('essSurfaceBlackIceSignal',2,{DateTime:'2026-02-30T23:50:00Z'}),raw('essPavementTemperature',4,{ValueError:4}),raw('essUnreviewed',55)]];
 const b=[[raw()]],app=attachDirectRWIS(before,parseDirectRWIS(a,now));
 const x=inventorySurfaceFields(a,now).groups['US-50'];
 assert.equal(x.validListings,1);assert.deepEqual(x.parameters.essSurfaceTemperature,{listedStations:1,recentPublisherAvailableStations:1});
 for(const key of ['essSurfaceStatus','essSurfaceFreezePoint','essSurfaceBlackIceSignal','essPavementTemperature'])assert.deepEqual(x.parameters[key],{listedStations:1,recentPublisherAvailableStations:0});
 assert.equal(x.parameters.essUnreviewed,undefined);
 const r=compareDirectRWIS(a,b,app,now);
 assert.equal(r.matched,1);
 assert.deepEqual(r.surfaceFieldReceipts.after.groups['US-50'].parameters,{});
 assert.deepEqual(r.surfaceFieldReceipts.before.groups['US-50'],x);
 assert.doesNotMatch(JSON.stringify(r.surfaceFieldReceipts),/28\.73/);
 assert.equal(inventorySurfaceFields(null,now).state,'unavailable');
 assert.equal(inventorySurfaceFields([a[0],a[0]],now).groups['US-50'].validListings,0);
 assert.equal(app.groups[1].directRWIS.stations[0].fields.surfaceF,undefined);
});
test('direct RWIS independent audit stops rereading a denied public source but still checks app receipt',async()=>{
 const {checkLiveDirectRWIS}=await import('../scripts/live-nevada-rwis-agreement.mjs');const seen=[];
 const r=await checkLiveDirectRWIS({clock:()=>now,fetcher:async url=>{
  seen.push(new URL(url).hostname);
  return new URL(url).hostname==='rwis.its.nv.gov'?new Response('',{status:403}):Response.json(attachDirectRWIS(before,parseDirectRWIS(sample,now)));
 }});
 assert.deepEqual(seen,['rwis.its.nv.gov','ridgepop.com']);
 assert.equal(r.status,'direct-rwis-agreement-incomplete');
 assert.equal(r.surfaceFieldReceipts.before.state,'unavailable');assert.equal(r.surfaceFieldReceipts.after.state,'unavailable');
 assert.equal(r.failures[0].reason,'http-403');
});

test('background NDOT weather history shows individual road coverage, activation gaps and no-map distinction',async()=>{
 const p=page({now:at});await p.settle();
 const feed=attachDirectRWIS(before,parseDirectRWIS(sample,now)).directRWIS;
 const render=(value,finished=at,error=false)=>p.run('state.latestObserved='+JSON.stringify(finished)+';state.latestError='+error+';state.latestNevadaDirectRWIS='+JSON.stringify(value)+';wxDirectRWISReceipt()');
 const html=render(feed);
 assert.match(html,/NDOT direct weather.*1\/1 station reports with recent field timestamps.*incomplete source inventory/);
 assert.match(html,/US-50<\/strong> · 1\/1 recent field timestamps · 1\/8 reviewed stations listed/);
 assert.match(html,/NV-431<\/strong> · 0\/5 reviewed stations listed · current weather coverage unknown/);
 assert.match(html,/NV-88<\/strong> · No reviewed stations mapped · weather coverage unknown/);
 assert.match(html,/0 activation confirmed · 1 activation unconfirmed/);
 assert.match(html,/1 station\(s\) match at least one 511 air\/gust value and minute/);
 assert.match(html,/not independent weather instruments or pavement verification/);
 assert.match(html,/https:\/\/rwis.its.nv.gov\/RWIS\//);
 for(const altered of [{...feed,coverage:{...feed.coverage,active:null}},{...feed,groups:{...feed.groups,'SR-431':null}},{...feed,coverage:{...feed.coverage,expected:27}},{...feed,checkedAt:new Date(now+1000).toISOString()},{...feed,status:'unavailable'}]){
  const s=render(altered);assert.match(s,/Current weather receipt unverified/);assert.doesNotMatch(s,/1\/1 recent field timestamps|1 activation unconfirmed|null\//);
 }
 const previous=render(feed,new Date(now-1000).toISOString());assert.match(previous,/current data unknown/);
 assert.doesNotMatch(render(feed,at,true),/1\/1 recent field timestamps/);
});

test('NDOT and 511 field comparisons classify same-minute differences separately from different or unqualified observations',async()=>{
 const direct=parseDirectRWIS(sample,now);
 const scenario=(stationRows)=>{const n=structuredClone(before);n.groups[1].stations=stationRows;return attachDirectRWIS(n,direct);};
 const comparison=(n,key='airF')=>n.groups[1].directRWIS.stations[0].fields[key];
 assert.deepEqual(comparison(scenario([primary])).comparison511,{status:'matched',value:0,observedAt:primary.observedAt});
 const disputed=scenario([{...primary,airF:2}]),f=comparison(disputed);
 assert.equal(f.agreesWith511,false);assert.deepEqual(f.comparison511,{status:'different-value-same-minute',value:2,observedAt:primary.observedAt});
 assert.equal(comparison(disputed,'gustMph').agreesWith511,true);
 assert.equal(disputed.groups[1].stations[0].airF,2);assert.equal(f.value,0);
 const older=scenario([{...primary,observedAt:'2026-12-31T23:48:00Z',airF:2}]);
 assert.equal(comparison(older).comparison511.status,'different-observation-minute');
 assert.equal(comparison(scenario([])).comparison511.status,'primary-not-listed');
 assert.equal(comparison(scenario([primary,primary])).comparison511.status,'primary-ambiguous');
 for(const p of [{...primary,stale:true},{...primary,airF:null},{...primary,observedAt:'2026-12-31T22:00:00Z'},{...primary,observedAt:'2026-12-31T23:55:00Z'}]){
  assert.deepEqual(comparison(scenario([p])).comparison511,{status:'primary-unavailable'});
 }
 assert.equal(attachDirectRWIS(before,parseDirectRWIS([[raw('essAirTemperature',1001)]],now)).groups[1].directRWIS.stations[0].fields.airF.comparison511.status,'direct-unavailable');
 const {compareDirectRWIS}=await import('../scripts/live-nevada-rwis-agreement.mjs');
 const independent=compareDirectRWIS(sample,sample,disputed,now);
 assert.equal(independent.matched,1);assert.deepEqual(independent.comparisonDiagnostics,{expected:2,verified:2,missing:0,discrepant:0,sameMinuteValueDifferences:1,differentObservationMinutes:0});
 assert.equal(independent.details.find(x=>x.id===12).fieldComparisons.airF.expected,'different-value-same-minute');
 const legacy=structuredClone(disputed);delete comparison(legacy).comparison511;
 const old=compareDirectRWIS(sample,sample,legacy,now);assert.equal(old.matched,1);assert.equal(old.comparisonDiagnostics.missing,1);
 assert.ok(old.issues.includes('511 per-field comparison explanations missing or discrepant'));
 const mutated=structuredClone(disputed);comparison(mutated).comparison511.status='matched';
 assert.equal(compareDirectRWIS(sample,sample,mutated,now).comparisonDiagnostics.discrepant,1);
 const p=page({now:at});await p.settle();
 const render=(n)=>p.run('nvEvidenceMarkup('+JSON.stringify(n.groups[1])+',false)');
 const html=render(disputed);
 assert.match(html,/Air unverified \(same-minute distributor discrepancy\)/);
 assert.match(html,/Air unverified · same reported minute has different values \(NDOT 0°F; Nevada 511 2°F\)/);
 assert.doesNotMatch(html,/Air 2°F|Air 0°F/);
 assert.match(render(older),/Air 2°F/);assert.match(render(older),/different source minute/);
 assert.match(render(scenario([])),/no matching 511 station listed/);
 const newer=structuredClone(disputed);newer.groups[1].stations[0].observedAt='2026-12-31T23:50:00Z';newer.groups[1].stations[0].airF=3;
 assert.match(render(newer),/Air 3°F/);
 const staleDirect=structuredClone(disputed);staleDirect.groups[1].directRWIS.checkedAt='2026-12-31T23:20:00Z';
 assert.match(render(staleDirect),/Air 2°F/);assert.doesNotMatch(render(staleDirect),/same-minute distributor discrepancy/);
});

test('candidate replay verifies build independently, reuses two captures and never upgrades live production evidence',async()=>{
 const {checkLiveDirectRWIS,replayDirectRWISCandidate}=await import('../scripts/live-nevada-rwis-agreement.mjs');
 const expectedBuild='123456789abc',localCalls=[];
 const candidate={parseDirectRWIS,attachDirectRWIS,default:{fetch:async(req,env)=>{
  localCalls.push(req.url);assert.deepEqual(env,{});return Response.json({build:expectedBuild});
 }}};
 const legacy=attachDirectRWIS(before,parseDirectRWIS(sample,now));
 delete legacy.groups[1].directRWIS.stations[0].fields.airF.comparison511;
 const reads=[];
 const result=await checkLiveDirectRWIS({clock:()=>now,candidate,expectedBuild,fetcher:async url=>{
  reads.push(new URL(url).hostname);
  return Response.json(new URL(url).hostname==='rwis.its.nv.gov'?sample:legacy);
 }});
 assert.deepEqual(reads,['rwis.its.nv.gov','ridgepop.com','rwis.its.nv.gov']);
 assert.deepEqual(localCalls,['https://candidate.invalid/api/version']);
 assert.equal(result.status,'direct-rwis-agreement-incomplete');assert.equal(result.comparisonDiagnostics.missing,1);
 const r=result.candidateReplay;
 assert.equal(r.status,'candidate-direct-rwis-replay-incomplete');assert.equal(r.buildVerified,true);assert.equal(r.candidateBuild,expectedBuild);
 assert.equal(r.matched,0);assert.equal(r.total,2);assert.equal(r.results.before.matched,1);assert.equal(r.results.before.total,28);
 assert.equal(r.results.before.comparisonDiagnostics.verified,2);assert.equal(r.results.before.comparisonDiagnostics.missing,0);
 assert.match(r.results.before.sha256,/^[a-f0-9]{64}$/);assert.equal(r.results.before.sha256,r.results.after.sha256);
 assert.equal(legacy.groups[1].directRWIS.stations[0].fields.airF.comparison511,undefined);
 const options={candidate,expectedBuild,before:sample,after:sample,app:legacy,now};
 const wrong=await replayDirectRWISCandidate({...options,expectedBuild:'abcdef123456'});
 assert.equal(wrong.status,'candidate-direct-rwis-replay-unavailable');assert.equal(wrong.buildVerified,false);assert.deepEqual(wrong.results,{});
 const stale=await replayDirectRWISCandidate({...options,app:{...legacy,retrievedAt:'2026-12-31T22:00:00Z'}});
 assert.equal(stale.status,'candidate-direct-rwis-replay-unavailable');assert.equal(stale.buildVerified,true);
 const denied=await replayDirectRWISCandidate({...options,after:null});
 assert.equal(denied.results.after.status,'capture-unavailable');assert.equal(denied.status,'candidate-direct-rwis-replay-incomplete');
 const mutation={...candidate,attachDirectRWIS:(app,d)=>{
  const result=attachDirectRWIS(app,d);result.groups[1].directRWIS.stations[0].fields.airF.comparison511.status='different-value-same-minute';return result;
 }};
 const bad=await replayDirectRWISCandidate({...options,candidate:mutation});
 assert.equal(bad.results.before.comparisonDiagnostics.discrepant,1);assert.equal(bad.results.before.status,'direct-rwis-agreement-incomplete');
});

test('candidate replay only passes with both complete 28-station captures and all 56 comparison explanations',async()=>{
 const {replayDirectRWISCandidate}=await import('../scripts/live-nevada-rwis-agreement.mjs');
 // Controlled synthetic observations, not live sensor readings.
 const identities=[
 [413,'I-80 Gold Ranch NI'],[414,'I-80 Gold Ranch'],[12,'US-50 Kahle Drive'],[14,'US-50 Glenbrook'],[54,'US-50 Spooner Summit'],[56,'US-50 Cave Rock'],[58,'US-50 Zephyr Cove'],[60,'US-50 Spooner/Carson'],[216,'US-50 Spooner/Carson NI'],[431,'US-50 Spooner/Carson SW'],
 [10,'SR-431 Incline Village'],[40,'SR-431 Diamond Peak'],[42,'SR-431 Mt Rose Dugway'],[44,'SR-431 Bulls Eye'],[227,'SR-431 Mt Rose Summit'],[26,'SR-207 Kingsbury'],[48,'SR-28 Crystal Bay'],[50,'SR-28 Sand Harbor'],[52,'SR-28 Secret Creek'],[583,'SR28 Crystal Bay NI'],
 [16,'I-580 Washoe Valley'],[24,'I-580 Browns Creek'],[46,'I-580 S. Virginia'],[62,'US-395/US-50'],[64,'US-395 Airport Rd'],[74,'I-580 Reno Yard'],[88,'I-580 Arrowhead'],[222,'I-580 Washoe Valley NEW']];
 const snapshot=identities.map(([EssId,DeviceDescription])=>[raw('essAirTemperature',20,{EssId,DeviceDescription})]);
 const build='abcdef123456',candidate={parseDirectRWIS,attachDirectRWIS,default:{fetch:async()=>Response.json({build})}};
 const opts={candidate,expectedBuild:build,before:snapshot,after:snapshot,app:before,now};
 const result=await replayDirectRWISCandidate(opts);
 assert.equal(result.status,'candidate-direct-rwis-replay-verified');assert.equal(result.matched,2);
 for(const r of Object.values(result.results)){
  assert.equal(r.matched,28);assert.equal(r.total,28);assert.equal(r.comparisonDiagnostics.verified,56);assert.equal(r.coverage.active,0);
 }
 const partial=await replayDirectRWISCandidate({...opts,after:snapshot.slice(1)});
 assert.equal(partial.status,'candidate-direct-rwis-replay-incomplete');assert.equal(partial.matched,1);
 assert.equal(partial.results.after.matched,27);
});
