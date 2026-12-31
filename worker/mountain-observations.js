// Named mountain weather stations from NWS Reno's public Remote Data directory.
// They provide complementary instrument readings, not ski-stake snowfall or
// proof of lift/road access. The directory and API metadata agree on these
// four elevations; this intentionally does not substitute a nearby site for
// Heavenly or Northstar.
const mountainObsDirectory='https://www.weather.gov/rev/remotedata';
const mountainObsSites=[
 {id:'kirkwood',station:'KWSIX',name:'Chair 6 Ridge',elevation:9186,lat:38.67472,lon:-120.0767},
 {id:'alpine',station:'SCTAM',name:'Scott Top',elevation:8120,lat:39.1598,lon:-120.22764},
 {id:'palisades',station:'SIBSV',name:'Olympic Valley – Siberia',elevation:8700,lat:39.18215,lon:-120.27191},
 {id:'rose',station:'SLIDE',name:'Slide Mountain (near Mt. Rose)',elevation:9650,lat:39.30722,lon:-119.88389}
];
const mountainObsFields=['temperatureF','windMph','gustMph','directionDeg'];
const mountainObsAge=90*60000;
function mountainObsMetric(q,unit,convert,min,max){
 if(q?.qualityControl!=='V'||q.unitCode!==unit||!Number.isFinite(q.value)||q.value<min||q.value>max)return null;
 return Math.round(convert(q.value)*10)/10;
}
export function parseMountainObservation(raw,site,checked){
 const p=raw?.properties,c=raw?.geometry?.coordinates,at=Date.parse(p?.timestamp);
 const api='https://api.weather.gov/stations/'+site.station;
 const result={...site,source:'https://www.weather.gov/wrh/timeseries?site='+site.station+'&hours=72',endpoint:api+'/observations/latest',checkedAt:new Date(checked).toISOString(),observedAt:null,state:'unavailable'};
 // Reject a different station, non-point location, unverified timestamp or
 // an observation that is geographically inconsistent with the named site.
 if(p?.station!==api||raw.geometry?.type!=='Point'||!Array.isArray(c)||!Number.isFinite(c[0])||!Number.isFinite(c[1])||Math.abs(c[0]-site.lon)>.03||Math.abs(c[1]-site.lat)>.03||!Number.isFinite(at)||at>checked)return result;
 const values={
  temperatureF:mountainObsMetric(p.temperature,'wmoUnit:degC',v=>v*9/5+32,-100,70),
  windMph:mountainObsMetric(p.windSpeed,'wmoUnit:km_h-1',v=>v/1.609344,0,500),
  gustMph:mountainObsMetric(p.windGust,'wmoUnit:km_h-1',v=>v/1.609344,0,500),
  directionDeg:mountainObsMetric(p.windDirection,'wmoUnit:degree_(angle)',v=>v,0,360)
 };
 const count=mountainObsFields.filter(k=>values[k]!==null).length;
 return {...result,observedAt:new Date(at).toISOString(),...values,state:checked-at>mountainObsAge?'stale':count===0?'no-validated-values':count===mountainObsFields.length?'reported':'partial'};
}
export async function fetchMountainObservations(fetchJSON,clock=Date.now){
 const stations=await Promise.all(mountainObsSites.map(async site=>{
  let raw=null;
  try{raw=await fetchJSON('https://api.weather.gov/stations/'+site.station+'/observations/latest')}catch{}
  return parseMountainObservation(raw,site,clock());
 }));
 return {source:mountainObsDirectory,checkedAt:new Date(clock()).toISOString(),stations};
}
const mountainObsUsable=r=>r&&['reported','partial'].includes(r.state)&&Number.isFinite(Date.parse(r.observedAt));
function mountainObsConflicts(a,b){
 return mountainObsFields.filter(k=>Number.isFinite(a[k])&&Number.isFinite(b[k])&&a[k]!==b[k]).map(field=>({field,earlier:b[field],latest:a[field]}));
}
// Compare only the same instrument; a missing reading is not zero or
// evidence of unchanged weather. Keep same-clock contradictions across gaps.
export function compareMountainObservations(feed,prior,history=[]){
 return (feed?.stations||[]).map(r=>{
  const out={station:r.station,state:'unverified',changes:[]};
  if(!mountainObsUsable(r))return out;
  const earlier=history.flatMap(h=>h.mountainWeather?.stations||[]).filter(v=>v.station===r.station&&mountainObsUsable(v)&&Date.parse(v.checkedAt)<Date.parse(r.checkedAt));
  const newest=earlier.filter(v=>v.observedAt>r.observedAt).sort((a,b)=>b.observedAt.localeCompare(a.observedAt))[0];
  if(newest)return {...out,state:'older-observation',previousAt:newest.observedAt};
  const conflicting=earlier.find(v=>v.observedAt===r.observedAt&&mountainObsConflicts(r,v).length);
  if(conflicting)return {...out,state:'disputed',previousAt:conflicting.observedAt,changes:mountainObsConflicts(r,conflicting)};
  const old=prior?.stations?.find(v=>v.station===r.station);
  if(!mountainObsUsable(old)||Date.parse(r.checkedAt)<=Date.parse(old.checkedAt)||Date.parse(r.checkedAt)-Date.parse(old.checkedAt)>90*60000||r.observedAt<old.observedAt)return out;
  const diffs=mountainObsConflicts(r,old);
  if(r.observedAt===old.observedAt&&diffs.length)return {...out,state:'disputed',previousAt:old.observedAt,changes:diffs};
  const material=diffs.filter(v=>v.field==='temperatureF'?(Math.abs(v.latest-v.earlier)>=5||(v.latest<=32)!==(v.earlier<=32)):['windMph','gustMph'].includes(v.field)&&Math.abs(v.latest-v.earlier)>=10);
  // A partial observation can still contain a material measured change, but
  // cannot prove that the complete observation suite was unchanged.
  return {...out,state:material.length?'material':r.state==='reported'&&old.state==='reported'?'same-material-values':'unverified',previousAt:old.observedAt,changes:material};
 });
}
