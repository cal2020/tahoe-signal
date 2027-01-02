// Independent comparison: do not import worker parser or call the app as its own source.
import {pathToFileURL} from 'node:url';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {nevadaAuditReader} from './nevada-audit-reader.mjs';
const source='https://rwis.its.nv.gov/RWIS/api/EssFlash/GetLatestByCenterId?id=2',publisher='https://rwis.its.nv.gov/RWIS/';
const roster={
 'I-80':[413,414],'US-50':[12,14,54,56,58,60,216,431],
 'SR-431':[10,40,42,44,227],'SR-207':[26],'SR-28':[48,50,52,583],
 'I-580':[16,24,46,62,64,74,88,222],'SR-88':[]
};
const spec={airF:['essAirTemperature',-80,130],dewF:['essDewpointTemperature',-100,130],humidityPct:['essRelativeHumidity',0,100],windMph:['windSensorAvgSpeed',0,220],gustMph:['windSensorGustSpeed',0,220],visibilityFt:['essVisibility',0,1000000],windDirectionDeg:['windSensorAvgDirection',0,360,true],gustDirectionDeg:['windSensorGustDirection',0,360,true],precipitationCode:['essPrecipYesNo',1,2,true]};
function expected(raw,kind,basis){
 const list=raw.filter(x=>x?.Parameter===spec[kind][0]);
 let provenance={},r=list[0];
 if(list.length!==1){
  const ambiguous={observedAt:null,value:null,status:list.length?'ambiguous':'unavailable'};
  if(list.length<2)return ambiguous;
  const keys=list.map(x=>[x.SensorId,x.TableIndex]);
  if(keys.some(k=>k.some(n=>!Number.isInteger(n)||n<0))||new Set(keys.map(k=>k.join('/'))).size!==keys.length)return ambiguous;
  const candidates=list.filter(x=>x.DataThere!=='NO DATA'&&x.DataThere!=='NO SENSOR');
  if(candidates.length!==1)return ambiguous;
  r=candidates[0];provenance={sensorId:r.SensorId,tableIndex:r.TableIndex,unavailableSiblingCount:list.length-1};
 }
 const str=r.DateTime;
 let time=typeof str==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(str)?Date.parse(str):NaN;
 if(Number.isFinite(time)&&new Date(str.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==str.slice(0,10))time=NaN;
 const observedAt=Number.isFinite(time)?new Date(time).toISOString():null;
 const valid=typeof r.Value==='number'&&Number.isFinite(r.Value)&&Number.isFinite(r.ValueError)&&r.Value!==r.ValueError&&r.Value>=spec[kind][1]&&r.Value<=spec[kind][2]&&(!spec[kind][3]||Number.isInteger(r.Value))&&r.SensorAvailability==='SENSOR AVAILABLE'&&r.DataThere==='SENSOR AVAILABLE';
 const fresh=Number.isFinite(time)&&time<=basis&&basis-time<=1800000;
 return {observedAt,value:valid&&fresh?r.Value:null,status:!valid?'unavailable':fresh?'dated-reading':'expired-or-invalid-clock',...provenance};
}
// Independent presence-only inventory of standardized surface parameter names.
// NDOT's public distribution uses transformed atmospheric units; the NTCIP
// object name alone does not establish surface units, quality or sensor health.
// Never publish a raw numerical surface value or count one as usable coverage.
const surfaceParams=['essSurfaceStatus','essSurfaceTemperature','essPavementTemperature','essSurfaceFreezePoint','essSurfaceBlackIceSignal','essPavementSensorError','essSurfaceIceOrWaterDepth','essSurfaceSalinity','pavementSensorSurfaceCondition','pavementSensorFrictionCoefficient'];
function validSnapshot(rows){
 return Array.isArray(rows)&&rows.length>0&&rows.length<=200&&rows.every(g=>Array.isArray(g)&&g.length>0&&g.length<=80);
}
function stationIdentity(group,id){
 const r=group[0],lat=r?.LatitudeInMicroDegs,lon=r?.LongitudeInMicroDegs;
 if(!r||typeof r.DeviceDescription!=='string'||!Number.isInteger(lat)||!Number.isInteger(lon)||lat<38800000||lat>39700000||lon< -120100000||lon> -119600000)return null;
 const name=r.DeviceDescription.replace(/ \([A-Z]\d+\)$/,'');
 if(!name||group.some(x=>x?.EssId!==id||x.CenterId!==2||typeof x.DeviceDescription!=='string'||x.DeviceDescription.replace(/ \([A-Z]\d+\)$/,'')!==name||x.LatitudeInMicroDegs!==lat||x.LongitudeInMicroDegs!==lon||x.IsActive!==r.IsActive))return null;
 return {name,activation:r.IsActive===true?'active':r.IsActive===false?'inactive':'unknown'};
}
// Keep the before/after inventories distinct. "Reported available" is a
// publisher flag and timestamp, not a validated physical surface observation.
export function inventorySurfaceFields(snapshot,now){
 if(!validSnapshot(snapshot))return {state:'unavailable',groups:null};
 const groups={};for(const [route,ids] of Object.entries(roster)){
  const records=ids.map(id=>{const hits=snapshot.filter(g=>g[0]?.EssId===id);return hits.length===1&&stationIdentity(hits[0],id)?hits[0]:null}).filter(Boolean);
  const params={};
  for(const parameter of surfaceParams){
   const listed=records.filter(g=>g.some(r=>r.Parameter===parameter));
   if(!listed.length)continue;
   const flagged=listed.filter(g=>g.some(r=>{
    const t=Date.parse(r.DateTime);
    return r.Parameter===parameter&&typeof r.DateTime==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(r.DateTime)&&Number.isFinite(t)&&new Date(r.DateTime.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===r.DateTime.slice(0,10)&&t<=now&&now-t<=1800000&&r.SensorAvailability==='SENSOR AVAILABLE'&&r.DataThere==='SENSOR AVAILABLE'&&Number.isFinite(r.Value)&&Number.isFinite(r.ValueError)&&r.Value!==r.ValueError;
   }));
   params[parameter]={listedStations:listed.length,recentPublisherAvailableStations:flagged.length};
  }
  groups[route]={reviewedStations:ids.length,validListings:records.length,parameters:params};
 }
 return {state:'presence-only',groups};
}
export function compareDirectRWIS(before,after,app,now=Date.now()){
 const issues=[],details=[],counts={},comparisonDiagnostics={expected:0,verified:0,missing:0,discrepant:0,sameMinuteValueDifferences:0,differentObservationMinutes:0},d=app?.directRWIS,basis=Date.parse(d?.checkedAt);
 const surfaceFieldReceipts={scope:'Presence and reported availability only; no verified pavement values, units, condition, traction or station activation.',before:inventorySurfaceFields(before,now),after:inventorySurfaceFields(after,now)};
 if(!validSnapshot(before)||!validSnapshot(after)||!d||!Number.isFinite(basis)||basis>now||now-basis>900000)return {status:'direct-rwis-agreement-incomplete',checkedAt:new Date(now).toISOString(),issues:['Independent source or fresh app receipt unavailable'],matched:0,total:28,surfaceFieldReceipts};
 const groups=[...(app.groups||[]),app.approach88].filter(Boolean);
 if(groups.length!==Object.keys(roster).length||new Set(groups.map(g=>g.route)).size!==Object.keys(roster).length||groups.some(g=>!Object.hasOwn(roster,g.route)))issues.push('Unexpected or duplicate road group');
 if(d.source!==publisher)issues.push('App direct publisher differs');
 const snapshots=[before,after];
 if(!snapshots.some(x=>x.length===d.districtListed))issues.push('District count differs');
 for(const [route,ids] of Object.entries(roster)){
  const g=groups.find(x=>x.route===route),rows=g?.directRWIS?.stations||[];
  if(g?.directRWIS?.source!==publisher||g?.directRWIS?.checkedAt!==d.checkedAt||g?.directRWIS?.status!==d.status)issues.push(route+' direct source receipt differs');
  const c={expected:ids.length,listed:rows.length,matched:0,recentTimestamped:0,active:0,activationUnconfirmed:0,agreesWith511:0};
  if(rows.length!==ids.length||new Set(rows.map(x=>x.id)).size!==rows.length)issues.push(route+' direct inventory differs');
  for(const id of ids){
   const station=rows.find(x=>x.id===String(id)),candidates=snapshots.map(snapshot=>snapshot.filter(x=>Array.isArray(x)&&x[0]?.EssId===id)).filter(x=>x.length===1&&stationIdentity(x[0],id)).map(x=>x[0]);
   let mismatches=[],fieldComparisons={};
   if(!station||!candidates.length){mismatches.push('missing source or app station')}
   else{
    const identityMatches=x=>{const identity=stationIdentity(x,id);return station.route===route&&station.name===identity?.name&&station.activation===identity?.activation};
    const fieldMatches=(x,kind)=>{let e;try{e=expected(x,kind,basis)}catch{return false}const f=station.fields?.[kind];return !!f&&Object.entries(e).every(([k,v])=>f[k]===v)};
    if(!candidates.some(identityMatches))mismatches.push('identity/activation');
    if(Object.keys(station.fields||{}).sort().join()!==Object.keys(spec).sort().join())mismatches.push('unexpected field inventory');
    for(const kind of Object.keys(spec)){
     const f=station.fields?.[kind];
     if(!f||!candidates.some(x=>fieldMatches(x,kind)))mismatches.push(kind+' source value/clock');
     if(['airF','gustMph'].includes(kind)&&f){
      const same=(g.stations||[]).filter(x=>x.name===station.name),p=same[0],valid=t=>Number.isFinite(Date.parse(t))&&basis>=Date.parse(t)&&basis-Date.parse(t)<=1800000;
      let expectedComparison;
      if(f.status!=='dated-reading'||!Number.isFinite(f.value)||!valid(f.observedAt))expectedComparison={status:'direct-unavailable'};
      else if(same.length===0)expectedComparison={status:'primary-not-listed'};
      else if(same.length>1)expectedComparison={status:'primary-ambiguous'};
      else if(p.stale!==false||!Number.isFinite(p[kind])||!valid(p.observedAt))expectedComparison={status:'primary-unavailable'};
      else {
       const minuteDiff=Math.floor(Date.parse(p.observedAt)/60000)!==Math.floor(Date.parse(f.observedAt)/60000);
       expectedComparison={status:minuteDiff?'different-observation-minute':p[kind]===f.value?'matched':'different-value-same-minute',observedAt:p.observedAt,value:p[kind]};
      }
      if(f.agreesWith511!==(expectedComparison.status==='matched'))mismatches.push(kind+' 511 comparison');
      comparisonDiagnostics.expected++;
      const actual=f.comparison511,good=actual&&Object.keys(actual).length===Object.keys(expectedComparison).length&&Object.entries(expectedComparison).every(([k,v])=>actual[k]===v);
      const diagnosticState=!actual?'missing':good?'verified':'discrepant';
      comparisonDiagnostics[diagnosticState]++;
      if(expectedComparison.status==='different-value-same-minute')comparisonDiagnostics.sameMinuteValueDifferences++;
      if(expectedComparison.status==='different-observation-minute')comparisonDiagnostics.differentObservationMinutes++;
      fieldComparisons[kind]={state:diagnosticState,expected:expectedComparison.status,reported:actual?.status||null};
     }
    }
    // Do not assemble an apparently perfect station from fields that never coexisted in either independent read.
    if(!mismatches.length&&!candidates.some(x=>identityMatches(x)&&Object.keys(spec).every(kind=>fieldMatches(x,kind))))mismatches.push('no complete bracketing station snapshot');
    const values=Object.values(station.fields||{}),recent=values.some(x=>x.status==='dated-reading');
    if(recent){c.recentTimestamped++;if(station.activation==='active')c.active++;else c.activationUnconfirmed++;}
    if(values.some(x=>x.agreesWith511===true))c.agreesWith511++;
   }
   if(!mismatches.length)c.matched++;
   details.push({route,id,name:station?.name,activation:station?.activation,state:mismatches.length?'discrepant':'matched-source',mismatches,fieldComparisons});
  }
  const appCov=g?.directRWIS?.coverage,summary=d.groups?.[route];
  for(const k of ['expected','listed','recentTimestamped','active','activationUnconfirmed','agreesWith511'])if(appCov?.[k]!==c[k]||summary?.[k]!==c[k])issues.push(route+' '+k+' coverage mismatch');
  counts[route]=c;
 }
 const sums=Object.fromEntries(['expected','listed','recentTimestamped','active','activationUnconfirmed','agreesWith511'].map(k=>[k,Object.values(counts).reduce((n,r)=>n+r[k],0)]));
 for(const [k,v] of Object.entries(sums))if(d.coverage?.[k]!==v)issues.push('Global '+k+' coverage mismatch');
 const matched=details.filter(x=>x.state==='matched-source').length,total=details.length;
 if(d.status!=='listed')issues.push('App direct inventory not fully listed');
 if(comparisonDiagnostics.missing||comparisonDiagnostics.discrepant)issues.push('511 per-field comparison explanations missing or discrepant');
 return {status:matched===total&&!issues.length?'direct-rwis-agreement-verified':'direct-rwis-agreement-incomplete',checkedAt:new Date(now).toISOString(),appCheckedAt:d.checkedAt,scope:'Exact publisher distribution values and field clocks; active metadata and 511 timestamp/value agreement only. No independent physical instrument, pavement or restrictions verification.',matched,total,coverage:sums,groups:counts,issues,details,comparisonDiagnostics,surfaceFieldReceipts};
}
// Separate from the production comparison: replay captured inputs into the
// exact compiled worker exports, without another publisher request. The app
// rows are its reported 511 weather data, not an independent 511 retrieval.
// Check each complete raw snapshot independently rather than mixing reads.
export async function replayDirectRWISCandidate({candidate,expectedBuild,before,after,app,now}){
 const scope='Captured NDOT distribution snapshots replayed through compiled candidate parser and attachment, at the audit receipt clock, using production-reported 511 weather rows. Not a live candidate endpoint, independent 511 source, physical instrument, pavement or restriction check.';
 const base={scope,expectedBuild,candidateBuild:null,buildVerified:false,checkedAt:new Date(now).toISOString(),appRetrievedAt:app?.retrievedAt??null,matched:0,total:2,results:{}};
 try{
  if(!/^[a-f0-9]{12}$/.test(expectedBuild||''))throw Error('Expected compiled build ID unavailable');
  if(typeof candidate?.parseDirectRWIS!=='function'||typeof candidate?.attachDirectRWIS!=='function'||typeof candidate?.default?.fetch!=='function')throw Error('Compiled candidate exports unavailable');
  const response=await candidate.default.fetch(new Request('https://candidate.invalid/api/version'),{});
  const version=response.ok?await response.json():{};
  base.candidateBuild=version.build??null;
  if(base.candidateBuild!==expectedBuild)throw Error('Compiled candidate build differs from expected build');
  base.buildVerified=true;
  const appClock=Date.parse(app?.retrievedAt),groups=[...(app?.groups||[]),app?.approach88].filter(Boolean);
  if(!Number.isFinite(appClock)||appClock>now||now-appClock>900000||groups.length!==Object.keys(roster).length||new Set(groups.map(g=>g.route)).size!==Object.keys(roster).length||groups.some(g=>!Object.hasOwn(roster,g.route)||!Array.isArray(g.stations)))throw Error('Fresh production-reported seven-group weather rows unavailable');
  // Replay only the exact group/row inputs; never accept the previous
  // production direct receipt or metadata as a candidate observation.
  const primary={retrievedAt:app.retrievedAt,groups:app.groups.map(g=>({route:g.route,stations:g.stations})),approach88:{route:app.approach88.route,stations:app.approach88.stations}};
  for(const [name,snapshot] of [['before',before],['after',after]]){
   if(!validSnapshot(snapshot)){base.results[name]={status:'capture-unavailable'};continue}
   try{
    const sha256=createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    const candidateReport=candidate.attachDirectRWIS(structuredClone(primary),candidate.parseDirectRWIS(structuredClone(snapshot),now));
    const r=compareDirectRWIS(snapshot,snapshot,candidateReport,now);
    base.results[name]={sha256,status:r.status,matched:r.matched,total:r.total,coverage:r.coverage,comparisonDiagnostics:r.comparisonDiagnostics,issues:r.issues,details:r.details};
    if(r.status==='direct-rwis-agreement-verified')base.matched++;
   }catch(e){base.results[name]={status:'replay-unavailable',error:String(e.message)}}
  }
  return {...base,status:base.matched===base.total?'candidate-direct-rwis-replay-verified':'candidate-direct-rwis-replay-incomplete'};
 }catch(e){return {...base,status:'candidate-direct-rwis-replay-unavailable',error:String(e.message)}}
}
export async function checkLiveDirectRWIS({origin='https://ridgepop.com',fetcher=fetch,clock=Date.now,candidate=null,expectedBuild=null}={}){
 const {read,failures}=nevadaAuditReader(fetcher);
 const before=await read(source),app=await read(origin+'/api/nevada-roads');
 const denied=!before&&failures.some(f=>f.host==='rwis.its.nv.gov'&&['http-401','http-403','http-429','http-451'].includes(f.reason));
 const after=denied?null:await read(source);
 const now=clock(),live={...compareDirectRWIS(before,after,app,now),failures};
 return candidate?{...live,candidateReplay:await replayDirectRWISCandidate({candidate,expectedBuild,before,after,app,now})}:live;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let candidate,expectedBuild,loadError;
 try{candidate=await import('../dist/server/index.js');expectedBuild=(await readFile(new URL('../dist/build-id.txt',import.meta.url),'utf8')).trim()}catch(e){loadError=String(e.message)}
 const result=await checkLiveDirectRWIS({candidate,expectedBuild});
 if(loadError)result.candidateReplay={status:'candidate-direct-rwis-replay-unavailable',error:loadError};
 console.log(JSON.stringify(result));
 if(result.status!=='direct-rwis-agreement-verified'||result.candidateReplay?.status!=='candidate-direct-rwis-replay-verified')process.exitCode=1;
}
