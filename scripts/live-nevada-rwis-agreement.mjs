// Independent comparison: do not import worker parser or call the app as its own source.
import {pathToFileURL} from 'node:url';
import {nevadaAuditReader} from './nevada-audit-reader.mjs';
const source='https://rwis.its.nv.gov/RWIS/api/EssFlash/GetLatestByCenterId?id=2';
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
export function compareDirectRWIS(before,after,app,now=Date.now()){
 const issues=[],details=[],counts={},d=app?.directRWIS,basis=Date.parse(d?.checkedAt);
 if(!Array.isArray(before)||!Array.isArray(after)||!d||!Number.isFinite(basis)||basis>now||now-basis>900000)return {status:'direct-rwis-agreement-incomplete',issues:['Independent source or fresh app receipt unavailable'],matched:0,total:28};
 const groups=[...(app.groups||[]),app.approach88].filter(Boolean);
 const snapshots=[before,after];
 if(!snapshots.some(x=>x.length===d.districtListed))issues.push('District count differs');
 for(const [route,ids] of Object.entries(roster)){
  const g=groups.find(x=>x.route===route),rows=g?.directRWIS?.stations||[];
  const c={expected:ids.length,listed:rows.length,matched:0,recentTimestamped:0,active:0,activationUnconfirmed:0,agreesWith511:0};
  if(rows.length!==ids.length||new Set(rows.map(x=>x.id)).size!==rows.length)issues.push(route+' direct inventory differs');
  for(const id of ids){
   const station=rows.find(x=>x.id===String(id)),candidates=snapshots.map(snapshot=>snapshot.filter(x=>Array.isArray(x)&&x[0]?.EssId===id)).filter(x=>x.length===1).map(x=>x[0]);
   let mismatches=[];
   if(!station||!candidates.length){mismatches.push('missing source or app station')}
   else{
    const record=candidates[0][0],name=record.DeviceDescription.replace(/ \([A-Z]\d+\)$/,'');
    if(station.name!==name||station.route!==route||!candidates.some(x=>(x[0].IsActive===true?'active':x[0].IsActive===false?'inactive':'unknown')===station.activation))mismatches.push('identity/activation');
    if(Object.keys(station.fields||{}).sort().join()!==Object.keys(spec).sort().join())mismatches.push('unexpected field inventory');
    for(const kind of Object.keys(spec)){
     const f=station.fields?.[kind];
     if(!f||!candidates.some(x=>{let e;try{e=expected(x,kind,basis)}catch{return false}return Object.entries(e).every(([k,v])=>f[k]===v)}))mismatches.push(kind+' source value/clock');
     if(['airF','gustMph'].includes(kind)&&f){
      const same=(g.stations||[]).filter(x=>x.name===station.name),p=same.length===1?same[0]:null;
      const match=f.status==='dated-reading'&&p&&!p.stale&&p[kind]===f.value&&Math.floor(Date.parse(p.observedAt)/60000)===Math.floor(Date.parse(f.observedAt)/60000);
      if(f.agreesWith511!==!!match)mismatches.push(kind+' 511 comparison');
     }
    }
    const values=Object.values(station.fields||{}),recent=values.some(x=>x.status==='dated-reading');
    if(recent){c.recentTimestamped++;if(station.activation==='active')c.active++;else c.activationUnconfirmed++;}
    if(values.some(x=>x.agreesWith511===true))c.agreesWith511++;
   }
   if(!mismatches.length)c.matched++;
   details.push({route,id,name:station?.name,activation:station?.activation,state:mismatches.length?'discrepant':'matched-source',mismatches});
  }
  const appCov=g?.directRWIS?.coverage,summary=d.groups?.[route];
  for(const k of ['expected','listed','recentTimestamped','active','activationUnconfirmed','agreesWith511'])if(appCov?.[k]!==c[k]||summary?.[k]!==c[k])issues.push(route+' '+k+' coverage mismatch');
  counts[route]=c;
 }
 const sums=Object.fromEntries(['expected','listed','recentTimestamped','active','activationUnconfirmed','agreesWith511'].map(k=>[k,Object.values(counts).reduce((n,r)=>n+r[k],0)]));
 for(const [k,v] of Object.entries(sums))if(d.coverage?.[k]!==v)issues.push('Global '+k+' coverage mismatch');
 const matched=details.filter(x=>x.state==='matched-source').length,total=details.length;
 if(d.status!=='listed')issues.push('App direct inventory not fully listed');
 return {status:matched===total&&!issues.length?'direct-rwis-agreement-verified':'direct-rwis-agreement-incomplete',checkedAt:new Date(now).toISOString(),appCheckedAt:d.checkedAt,scope:'Exact publisher distribution values and field clocks; active metadata and 511 timestamp/value agreement only. No independent physical instrument, pavement or restrictions verification.',matched,total,coverage:sums,groups:counts,issues,details};
}
export async function checkLiveDirectRWIS({origin='https://ridgepop.com',fetcher=fetch,clock=Date.now}={}){
 const {read,failures}=nevadaAuditReader(fetcher);
 const before=await read(source),app=await read(origin+'/api/nevada-roads'),after=await read(source);
 return {...compareDirectRWIS(before,after,app,clock()),failures};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const r=await checkLiveDirectRWIS();console.log(JSON.stringify(r));if(r.status!=='direct-rwis-agreement-verified')process.exitCode=1}
