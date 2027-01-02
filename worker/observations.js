import {readRwisDelimited} from './rwis-delimited.js';
import {verifiedNarrativePeriods} from './local-weather.js';
import {avalancheScopeConflict} from './nws-alert-scope.js';
import {pointZoneReader} from './nws-point-receipts.js';
import {sourceTransportFailure} from './source-check.js';
import {checkpointTime,mapFresh,checkpointInRoadScope} from './road-policy.js';
// Independent public, keyless sources. These are not replacements for resort measurements.
const AREA_STATIONS=[
 {id:'kirkwood',station:1067,state:'CA',name:'Carson Pass',elevation:8360,lat:38.69,lon:-120.00},
 {id:'heavenly',station:518,state:'CA',name:'Heavenly Valley',elevation:8540,lat:38.92,lon:-119.92},
 {id:'northstar',station:834,state:'CA',name:'Truckee #2 (near Northstar)',elevation:6500,lat:39.30,lon:-120.18},
 {id:'alpine',station:848,state:'CA',name:'Ward Creek #3 (near Alpine)',elevation:6750,lat:39.14,lon:-120.22},
 {id:'palisades',station:784,state:'CA',name:'Palisades Tahoe',elevation:8010,lat:39.19,lon:-120.27},
 {id:'rose',station:652,state:'NV',name:'Mt Rose Ski Area',elevation:8810,lat:39.32,lon:-119.89}
];
const stationLink=s=>'https://wcc.sc.egov.usda.gov/nwcc/site?sitenum='+s.station+'&state='+s.state;
const pacificDate=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const SNOTEL_CSV='https://wcc.sc.egov.usda.gov/reportGenerator/view_csv/customChartReport/hourly/start_of_period/';
function snotelURL(now=new Date()){
 const stations=AREA_STATIONS.map(s=>s.station+':'+s.state+':SNTL').join('|')+'|id=""|name';
 return SNOTEL_CSV+encodeURIComponent(stations)+'/'+pacificDate(new Date(+now-48*3600000))+','+pacificDate(now)+'/SNWD::value,WTEQ::value';
}
const validDecimal=s=>/^\d+(?:\.\d+)?$/.test(String(s??'').trim())?Number(s):null;
export function parseSnotelCSV(csv,now=new Date()){
 // The generator sorts columns by its station ordering, which is printed in the CSV comments.
 const ids=[...csv.matchAll(/^#\s+SNOTEL (\d+):/gm)].map(m=>Number(m[1]));
 const lines=csv.split(/\r?\n/).filter(s=>s&&!s.startsWith('#')),header=(lines.shift()||'').split(',').map(s=>s.trim());
 if(ids.length!==AREA_STATIONS.length||new Set(ids).size!==ids.length||!AREA_STATIONS.every(s=>ids.includes(s.station))||header[0]!=='Date'||header.length!==1+ids.length*2||header.slice(1).some((s,i)=>s!==(i%2?'Snow Water Equivalent (in)':'Snow Depth (in)')))throw Error('Unverified station column layout');
 const rows=lines.map(line=>line.split(',')).filter(row=>row.length===header.length&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(row[0])).map(row=>({at:new Date(row[0].replace(' ','T')+':00-08:00'),row})).filter(r=>Number.isFinite(+r.at)&&+r.at<=+now).sort((a,b)=>+a.at-+b.at);
 return AREA_STATIONS.map(s=>{
 const i=ids.indexOf(s.station)*2+1,measure=(r,j)=>validDecimal(r?.row[j]);
 const values=(at,j)=>[...new Set(rows.filter(r=>+r.at===at).map(r=>measure(r,j)).filter(x=>x!==null))];
 const field=j=>{
  // Each instrument has its own observation timestamp, not the download time.
  const last=rows.filter(r=>measure(r,j)!==null).at(-1),at=+last?.at,latest=values(at,j);
  const value=latest.length===1?latest[0]:null;
  const change=h=>{
   const from=at-h*3600000,before=values(from,j);
   return value===null||before.length!==1?[null,null]:[Math.round((value-before[0])*100)/100,new Date(from).toISOString()];
  };
  const [change1h,change1hFrom]=change(1),[change24h,change24hFrom]=change(24);
  return {value,at:last?.at.toISOString()||null,change1h,change1hFrom,change24h,change24hFrom,
   conflict:latest.length>1?latest.sort((a,b)=>a-b):[],stale:value===null||+now-at>3*3600000};
 };
 const d=field(i),w=field(i+1);
 return {...s,source:stationLink(s),measuredAt:d.at,depth:d.value,depthStale:d.stale,depthConflict:d.conflict,
  depthChange1h:d.change1h,depthChange1hFrom:d.change1hFrom,depthChange24h:d.change24h,depthChange24hFrom:d.change24hFrom,
  sweMeasuredAt:w.at,swe:w.value,sweStale:w.stale,sweConflict:w.conflict,sweChange1h:w.change1h,sweChange1hFrom:w.change1hFrom,sweChange24h:w.change24h,sweChange24hFrom:w.change24hFrom,
  stale:d.stale};
 });
}
export async function fetchSnowStations(fetchText,clock=Date.now){
 const source=snotelURL(new Date(clock()));
 try{const csv=await fetchText(source),now=new Date(clock());return {source,stations:parseSnotelCSV(csv,now),retrievedAt:now.toISOString()}}
 catch{return {source,stations:AREA_STATIONS.map(s=>({...s,source:stationLink(s),unavailable:true})),retrievedAt:new Date(clock()).toISOString(),unavailable:true}}
}
const CC_DISTRICTS=[3,10];
function districtFeed(d,type){return 'https://cwwp2.dot.ca.gov/data/d'+d+'/'+type+'/'+type+'StatusD'+String(d).padStart(2,'0')+'.json'}
export function corridorLocation(l){
 const lat=Number(l?.latitude),lon=Number(l?.longitude),route=l?.route;
 if(!Number.isFinite(lat)||!Number.isFinite(lon))return false;
 // Explicit route geography, not a statewide box; includes the mountain approach only.
 return route==='I-80'?lat>=38.99&&lat<=39.62&&lon>=-121.06&&lon<=-119.8:
 route==='US-50'?lat>=38.70&&lat<=39.04&&lon>=-120.86&&lon<=-119.88:
 // Continuous Pine Grove–Nevada border approach, including the intervening
 // Red Corral/Cedar Mill/Buckhorn foothill controls and Paynesville.
 route==='SR-88'?lat>=38.40&&lat<=38.88&&lon>=-120.66&&lon<=-119.76:
 route==='SR-89'?lat>=38.75&&lat<=39.50&&lon>=-120.35&&lon<=-119.89&&checkpointInRoadScope(route,l.locationName):
 route==='SR-267'?lat>=39.20&&lat<=39.37&&lon>=-120.23&&lon<=-119.99:
 route==='SR-28'?lat>=39.12&&lat<=39.29&&lon>=-120.18&&lon<=-119.95:false;
}
// Caltrans publishes the same checkpoints in JSON and ISO-8859-1 text.
// Text is a transport fallback, not a second independent observing agency.
const CHAIN_TEXT_HEADER='indexÿrecordDateÿrecordTimeÿdistrictÿlocationNameÿnearbyPlaceÿlongitudeÿlatitudeÿelevationÿdirectionÿcountyÿrouteÿrouteSuffixÿpostmilePrefixÿpostmileÿalignmentÿmilepostÿinServiceÿstatusDateÿstatusTimeÿstatusÿstatusDescription';
export function decodeChainText(buffer){
 // The official text format uses byte 0xff as delimiter. Decode ISO-8859-1
 // explicitly rather than depending on optional runtime TextDecoder labels.
 const bytes=new Uint8Array(buffer);let text='';
 for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return text;
}
export function parseChainText(text,district){
 const lines=String(text).replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
 if(lines.shift()!==CHAIN_TEXT_HEADER||!lines.length)throw Error('Invalid Caltrans chain text header');
 const seen=new Set();
 return {data:lines.map(line=>{
  const fields=line.split('ÿ');
  if(fields.length!==22)throw Error('Incomplete Caltrans chain text row');
  const [index,recordDate,recordTime,d,locationName,,longitude,latitude,,direction,,route,,,,,,inService,statusDate,statusTime,status,statusDescription]=fields;
  if(!index||seen.has(index)||d!==String(district)||!['true','false'].includes(inService)||!route||!locationName||!latitude||!longitude||!Number.isFinite(Number(latitude))||!Number.isFinite(Number(longitude))||!/^\d{4}-\d{2}-\d{2}$/.test(recordDate)||!/^\d{2}:\d{2}:\d{2}$/.test(recordTime))throw Error('Invalid Caltrans chain text row');
  seen.add(index);
  return {cc:{index,inService,location:{route,locationName,direction,latitude,longitude},recordTimestamp:{recordDate,recordTime},statusData:{status,statusDescription,statusTimestamp:statusDate&&statusTime?{statusDate,statusTime}:null}}};
 })};
}
// Keep independent valid records usable during a malformed JSON inventory.
// A row whose identity, service state or geography cannot be inspected may
// hide an in-scope restriction. Record the coverage gap; do not silently
// convert its absence into a complete district. Duplicate IDs are disputed,
// not aliases, even when their condition happens to agree.
function chainPointsFrom(body,source,district){
 if(!Array.isArray(body?.data)||!body.data.length)throw Error('No Caltrans checkpoint data');
 const counts=new Map(),points=[];let rejected=0;
 const identity=c=>((typeof c?.index==='string'&&c.index.trim())||(typeof c?.index==='number'&&Number.isSafeInteger(c.index)))?String(c.index):null;
 for(const x of body.data){const key=identity(x?.cc);if(key!==null)counts.set(key,(counts.get(key)||0)+1)}
 const coord=(n,min,max)=>n!==null&&n!==undefined&&String(n).trim()!==''&&Number.isFinite(Number(n))&&Number(n)>=min&&Number(n)<=max;
 for(const x of body.data){
  const c=x?.cc,l=c?.location,key=identity(c),service=String(c?.inService);
  if(key===null||counts.get(key)!==1||!['true','false'].includes(service)){rejected++;continue}
  if(service==='false')continue;
  if(!l||typeof l.route!=='string'||!l.route.trim()||typeof l.locationName!=='string'||!l.locationName.trim()||l.district!=null&&String(l.district)!==String(district)||!coord(l.latitude,-90,90)||!coord(l.longitude,-180,180)){rejected++;continue}
  if(!corridorLocation(l))continue;
  points.push({id:c.index,route:l.route,name:l.locationName,direction:l.direction,lat:Number(l.latitude),lon:Number(l.longitude),status:c.statusData?.status||null,description:c.statusData?.statusDescription||null,issueTime:c.statusData?.statusTimestamp||null,recordTime:c.recordTimestamp||null,source});
 }
 return {points,rejected,inventoryCount:body.data.length,partial:rejected>0};
}
export async function fetchChainPoints(fetchJSON,fetchText=null){
 const groups=await Promise.all(CC_DISTRICTS.map(async d=>{
  const source=districtFeed(d,'cc'),alternate=source.replace(/\.json$/,'.txt');
  let primary,transportFailed=false,attempts=0;
  const primaryRead=async()=>{
   attempts++;let value;
   try{value=await fetchJSON(source)}catch(e){transportFailed=!(e instanceof SyntaxError)&&!/\b4\d\d\b/.test(String(e?.message));return}
   transportFailed=false;
   try{primary=chainPointsFrom(value,source,d)}catch{}
  };
  await primaryRead();
  // Never replace good current independent records with a second transport.
  // A partial JSON roster with usable records remains explicitly partial.
  if(fetchText&&(!primary?.points.length||!primary.partial&&primary.points.every(p=>!mapFresh(checkpointTime(p),30)))){
   try{
    const parsed=chainPointsFrom(parseChainText(await fetchText(alternate),d),alternate,d),points=parsed.points;
    const key=p=>JSON.stringify([String(p.id),p.route,p.direction,p.name,p.lat,p.lon]);
    const identities=new Set(points.map(key));
    if(!parsed.partial&&points.length&&(!primary?.points.length||(points.length===primary.points.length&&identities.size===points.length&&primary.points.every(p=>identities.has(key(p)))&&points.every(p=>mapFresh(checkpointTime(p),30)))))return {district:d,source:alternate,primarySource:source,sourceFormat:'text',...parsed};
   }catch{}
  }
  if(!primary?.points.length&&transportFailed)await primaryRead();
  return primary?.points.length?{district:d,source,...primary,sourceAttempts:attempts}:{district:d,source,unavailable:true,...(primary||{points:[]}),sourceAttempts:attempts,alternateAttempted:!!fetchText};
 }));
 return {districts:groups.map(({points,...g})=>({...g,count:points.length})),points:groups.flatMap(g=>g.points),retrievedAt:new Date().toISOString()};
}
export async function fetchScopedCameras(fetchJSON){
 const groups=await Promise.all(CC_DISTRICTS.map(async d=>{const source=districtFeed(d,'cctv');try{const body=await fetchJSON(source);if(!Array.isArray(body.data)||!body.data.length)throw Error();return {district:d,source,cameras:body.data.map(x=>x.cctv||x).filter(c=>corridorLocation(c.location)&&c.imageData?.static?.currentImageURL)}}catch{return {district:d,source,unavailable:true,cameras:[]}}}));
 if(groups.every(g=>g.unavailable))throw Error('Camera districts unavailable');
 return {districts:groups.map(({cameras,...g})=>({...g,count:cameras.length})),cameras:groups.flatMap(g=>g.cameras),retrievedAt:new Date().toISOString()};
}
// Existing nearby narrative locations also have exact NWS cells. This is
// deliberately not the separate base/mid/upper forecast scorecard or SNOTEL height.
const narrativeGridById={kirkwood:['STO',94,63],heavenly:['REV',36,80],northstar:['REV',30,98],alpine:['REV',28,92],palisades:['STO',88,87],rose:['REV',41,97]};
const narrativeCacheKey=s=>'nws-narrative:'+s.id+':'+[s.office,s.x,s.y].join('/')+':'+[s.lat,s.lon].join(',');
const narrativeForecastURL=s=>'https://api.weather.gov/gridpoints/'+s.office+'/'+s.x+','+s.y+'/forecast';
const narrativeMaxPriorAge=24*3600000;
// Generation time is the HTTP representation clock, not the forecast issue.
// A later request can legitimately return an earlier generation of exactly
// the same still-active periods. Compare every published field and boundary
// before treating that as a rollback; never rewrite the source generation.
const narrativePeriodFields=['name','temperature','temperatureUnit','windSpeed','windDirection','shortForecast','detailedForecast'];
function equivalentNarrativePeriods(a,b,now){
 const active=rows=>(rows||[]).filter(p=>p&&Date.parse(p.startTime)<Date.parse(p.endTime)&&Date.parse(p.endTime)>now&&(typeof p.detailedForecast==='string'||typeof p.shortForecast==='string')).slice(0,14);
 const x=active(a),y=active(b);
 return x.length>0&&x.length===y.length&&x.every((p,i)=>Date.parse(p.startTime)===Date.parse(y[i].startTime)&&Date.parse(p.endTime)===Date.parse(y[i].endTime)&&narrativePeriodFields.every(k=>p[k]===y[i][k]));
}
// A rolling first-period disagreement must not hide independently matching
// future periods. Never promote a partial match into the current periods field
// (which is used by the trip planner and watches). Require the entire provider
// interval, at the same point, grid, elevation and issue; no trimming.
function narrativeFutureAgreement(prior,reads,s,now,{twoPresentations=false,readSource=null}={}){
 const issue=Date.parse(prior?.issuedAt),savedGeneration=narrativeGeneration(prior,now);
 if(!Number.isFinite(issue)||issue>now||now-issue>12*3600000||!Number.isFinite(savedGeneration)||!reads.length)return null;
 if(twoPresentations&&(reads.length!==2||new Set(reads.map(r=>r.source)).size!==2||!reads.some(r=>r.source===readSource)))return null;
 const valid=reads.every(({feature,receivedAt=now})=>{
  const f=feature?.properties;
  return Date.parse(f?.updateTime)===issue&&Number.isFinite(narrativeGeneration(f,receivedAt))&&
   narrativeHeight(f?.elevation)===prior.gridElevationFt&&Array.isArray(f.periods);
 });
 if(!valid)return null;
 const active=p=>Number.isFinite(Date.parse(p?.startTime))&&Date.parse(p.startTime)<Date.parse(p.endTime)&&Date.parse(p.endTime)>now;
 const qualified=p=>verifiedNarrativePeriods([p],now).length===1;
 const published=p=>typeof p.detailedForecast==='string'&&p.detailedForecast.trim()||typeof p.shortForecast==='string'&&p.shortForecast.trim();
 const same=(p,q)=>Date.parse(p.startTime)===Date.parse(q.startTime)&&Date.parse(p.endTime)===Date.parse(q.endTime)&&narrativePeriodFields.every(k=>p[k]===q[k]);
 const overlaps=(p,q)=>Date.parse(p.startTime)<Date.parse(q.endTime)&&Date.parse(p.endTime)>Date.parse(q.startTime);
 const all=[prior.periods,...reads.map(r=>r.feature.properties.periods)].map(rows=>rows.filter(active));
 const future=all[0].filter(p=>Date.parse(p.startTime)>=now&&published(p)&&qualified(p));
 const matched=future.filter(p=>all.every(rows=>{
  const overlap=rows.filter(q=>overlaps(p,q));return overlap.length===1&&qualified(overlap[0])&&same(p,overlap[0]);
 }));
 if(!matched.length)return null;
 return {state:'matched-future-periods-only',issuedAt:prior.issuedAt,grid:[s.office,s.x,s.y],gridElevationFt:prior.gridElevationFt,
  checkedAt:new Date(now).toISOString(),...(twoPresentations?{basis:'two-presentations',readSource,referenceGenerationAt:prior.generatedAt,referenceActivePeriods:all[0].length}:{basis:'saved-issue',readSource,savedGenerationAt:prior.generatedAt,savedSource:prior.readSource||prior.source,savedSourceReadAt:prior.sourceReadAt||prior.savedAt,savedAt:prior.savedAt,savedActivePeriods:all[0].length}),
  reads:reads.map(({source,feature,receivedAt=now})=>({source,generatedAt:feature.properties.generatedAt,readAt:new Date(receivedAt).toISOString()})),periods:matched};
}
const narrativeHeight=e=>e?.unitCode==='wmoUnit:m'&&Number.isFinite(e.value)&&e.value>0?Math.round(e.value/0.3048):e?.unitCode==='wmoUnit:ft'&&Number.isFinite(e.value)&&e.value>0?Math.round(e.value):null;

// An issue or explicit generation must be an unambiguous publisher clock.
// A timestamp ahead of this receipt cannot establish current forecast data.
// Missing generation in legacy responses is issue-only evidence, never
// exact generation agreement.
function narrativeClock(v){
 if(typeof v!=='string'||!/^20\d{2}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(v))return NaN;
 const t=Date.parse(v),d=new Date(v.slice(0,10)+'T00:00:00Z');
 return Number.isFinite(t)&&Number.isFinite(+d)&&d.toISOString().slice(0,10)===v.slice(0,10)?t:NaN;
}
const narrativeGeneration=(f,now)=>{const n=narrativeClock(f?.generatedAt);return Number.isFinite(n)&&n>=narrativeClock(f?.updateTime||f?.issuedAt)&&n<=now?n:NaN};
// Preserve the original issue, capture and period windows. The archived
// narrative is never assigned to the live periods field, a current watch,
// the quantitative scorecard, or the trip planner.
function narrativePrior(row,s,now){
 try{
  const p=JSON.parse(row?.payload),issue=Date.parse(p.issuedAt),saved=Date.parse(p.savedAt),sourceRead=Date.parse(p.sourceReadAt??p.savedAt);
  if(p.source!==narrativeForecastURL(s)||(p.readSource!=null&&![p.source,p.source+'?units=us'].includes(p.readSource))||(!Number.isFinite(sourceRead)||sourceRead>saved||sourceRead<issue)||(p.generatedAt!=null&&!Number.isFinite(narrativeGeneration(p,sourceRead)))||JSON.stringify(p.target)!==JSON.stringify([s.lat,s.lon])||
     JSON.stringify(p.grid)!==JSON.stringify([s.office,s.x,s.y])||!Number.isFinite(issue)||issue>now||
     !Number.isFinite(saved)||saved<issue||saved>now||now-issue>narrativeMaxPriorAge||Date.parse(row.observed)!==issue||
     !Number.isFinite(p.gridElevationFt)||p.gridElevationFt<=0||!Array.isArray(p.periods)||p.periods.length>14)return null;
  const periods=p.periods.filter(v=>v&&Number.isFinite(Date.parse(v.startTime))&&Date.parse(v.startTime)<Date.parse(v.endTime)&&Date.parse(v.endTime)>now&&(typeof v.detailedForecast==='string'||typeof v.shortForecast==='string'));
  return periods.length||p.generationDisputed===true?{...p,periods}:null;
 }catch{return null}
}
export async function fetchMountainForecasts(fetchJSON,db=null,requestedAt,receiptClock){
 // In production a representation can be generated while its request is in
 // flight. Validate its source clock against the actual response receipt, not
 // the start of the six-point sweep. Explicit fixture clocks remain fixed.
 const started=Number.isFinite(requestedAt)?requestedAt:Date.now();
 const clock=receiptClock??(Number.isFinite(requestedAt)?()=>started:Date.now);
 const received=()=>Math.max(started,clock());
 const points=AREA_STATIONS.map(s=>{const [office,x,y]=narrativeGridById[s.id];return {...s,office,x,y}});
 const readMap=new Map(),read=url=>{if(!readMap.has(url))readMap.set(url,Promise.resolve().then(()=>fetchJSON(url)));return readMap.get(url)};
 const lookupZone=pointZoneReader(db,read,started,points);
 const mappings=await Promise.allSettled(points.map(lookupZone));
 const savedRows=Promise.resolve().then(async()=>{
  if(!db)return [];try{return await db.batch(points.map(s=>db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(narrativeCacheKey(s))))}catch{return []}
 });
 const writes=[];let deniedStatus=null;
 const reports=await Promise.all(points.map(async (s,i)=>{
  let now=received(),checkedAt=new Date(now).toISOString();
  const source='https://forecast.weather.gov/MapClick.php?lat='+s.lat+'&lon='+s.lon,forecastSource=narrativeForecastURL(s);
  // Never publish the independent snow sensor elevation as the point forecast height.
  const report={...s,source,forecastSource,stationElevationFt:s.elevation,elevation:null,gridElevationFt:null,checkedAt,forecastZone:null};
  if(mappings[i].status!=='fulfilled')return {...report,unavailable:true,forecastRead:'point-unverified'};
  const mapping=mappings[i].value;report.pointZoneMapping=mapping;report.forecastZone=mapping.zone.split('/').at(-1);
  const saved=async()=>narrativePrior((await savedRows)[i]?.results?.[0],s,now);
  const prior=await saved();
  let feature,readSource=forecastSource,transportMissing=false,initialFailure=null,alternateFeature=null,alternateReceivedAt=null;
  // NWS generates rolling first periods independently of the issue clock.
  // Request the exact canonical source; on rollback, transport failure, or
  // an older active generation, try its documented US-units representation.
  // Never align times ourselves or substitute a different grid.
  const alternateSource=forecastSource+'?units=us';
  try{feature=await fetchJSON(forecastSource,true)}catch(error){transportMissing=true;initialFailure=sourceTransportFailure(error);if([401,403,429,451].includes(initialFailure.httpStatus))deniedStatus=initialFailure.httpStatus}
  const firstReceivedAt=received();let selectedReceivedAt=firstReceivedAt;
  now=firstReceivedAt;checkedAt=report.checkedAt=new Date(now).toISOString();
  // Respect publisher refusal and client errors. An alternate representation
  // of the same resource is not a way around an HTTP 4xx response.
  if(transportMissing&&initialFailure?.httpStatus>=400&&initialFailure.httpStatus<500)return {...report,unavailable:true,forecastRead:'transport-unavailable',transportFailure:initialFailure,...(prior?{priorForecast:prior}:{})};
  const exactFeature=(value,receivedAt=now)=>{
   const f=value?.properties,clock=narrativeClock(f?.updateTime);
   return !!f&&Array.isArray(f.periods)&&Number.isFinite(clock)&&clock<=receivedAt&&
    !['gridId','gridX','gridY'].some((k,i)=>f[k]!=null&&f[k]!==[s.office,s.x,s.y][i])&&
    (!value.geometry||gridForecastPage(value,s));
  };
  const hasExactCell=value=>!!value.geometry||[value.properties.gridId,value.properties.gridX,value.properties.gridY].every((v,i)=>v===[s.office,s.x,s.y][i]);
  const usablePeriod=p=>p&&Date.parse(p.startTime)<Date.parse(p.endTime)&&Date.parse(p.endTime)>now&&(typeof p.detailedForecast==='string'||typeof p.shortForecast==='string');
  const initialFeature=feature,first=feature?.properties,firstIssue=Date.parse(first?.updateTime),firstGenerated=narrativeGeneration(first,now),priorIssue=Date.parse(prior?.issuedAt),priorGenerated=narrativeGeneration(prior,now);
  const hourStart=Math.floor(now/3600000)*3600000;
  const rolling=Number.isFinite(firstGenerated)&&firstGenerated<hourStart&&first?.periods?.some(p=>usablePeriod(p)&&Date.parse(p.startTime)<hourStart&&Date.parse(p.endTime)>now);
  const equivalentPrior=f=>!!prior&&verifiedNarrativePeriods(f?.periods,now).length>0&&Number.isFinite(narrativeGeneration(f,now))&&narrativeHeight(f?.elevation)===prior.gridElevationFt&&equivalentNarrativePeriods(f?.periods,prior.periods,now);
  const rollback=prior&&(firstIssue<priorIssue||firstIssue===priorIssue&&Number.isFinite(priorGenerated)&&(!Number.isFinite(firstGenerated)||firstGenerated<priorGenerated)&&!equivalentPrior(first));
  if(deniedStatus===null&&(transportMissing||exactFeature(feature)&&(rollback||rolling))){
   const reason=transportMissing?'transport':rollback?'rollback':'rolling-generation';
   const revalidation={source:alternateSource,reason,initialIssue:first?.updateTime??null,initialGeneratedAt:first?.generatedAt??null,initialReadAt:new Date(firstReceivedAt).toISOString()};
   try{
    const candidate=await fetchJSON(alternateSource,true),p=candidate?.properties;
    alternateReceivedAt=received();now=alternateReceivedAt;checkedAt=report.checkedAt=new Date(now).toISOString();
    if(exactFeature(candidate,alternateReceivedAt)&&hasExactCell(candidate))alternateFeature=candidate;
    const issue=Date.parse(p?.updateTime),generated=narrativeGeneration(p,now);
    revalidation.returnedIssue=p?.updateTime??null;revalidation.returnedGeneratedAt=p?.generatedAt??null;revalidation.readAt=new Date(alternateReceivedAt).toISOString();
    const nonregress=!prior||issue>priorIssue||issue===priorIssue&&(!Number.isFinite(priorGenerated)||Number.isFinite(generated)&&generated>=priorGenerated||equivalentPrior(p));
    const improves=transportMissing||issue>firstIssue||issue===firstIssue&&Number.isFinite(generated)&&(!Number.isFinite(firstGenerated)||generated>firstGenerated);
    if(exactFeature(candidate)&&hasExactCell(candidate)&&narrativeHeight(p.elevation)>0&&verifiedNarrativePeriods(p.periods,now).length>0&&(p.generatedAt==null||Number.isFinite(generated))&&nonregress&&improves){
     feature=candidate;readSource=alternateSource;selectedReceivedAt=alternateReceivedAt;transportMissing=false;revalidation.recovered=true;
    }else revalidation.recovered=false;
   }catch(error){now=received();checkedAt=report.checkedAt=new Date(now).toISOString();revalidation.recovered=false;revalidation.unavailable=true;revalidation.failure=sourceTransportFailure(error);if([401,403,429,451].includes(revalidation.failure.httpStatus))deniedStatus=revalidation.failure.httpStatus}
   report.revalidation=revalidation;
  }
  if(transportMissing)return {...report,unavailable:true,forecastRead:'transport-unavailable',transportFailure:initialFailure,...(prior?{priorForecast:prior}:{})};
  report.sourceReadAt=new Date(selectedReceivedAt).toISOString();
  report.forecastReadSource=readSource;
  const f=feature?.properties,issue=narrativeClock(f?.updateTime),e=f?.elevation;
  if(!f||!Array.isArray(f.periods)||!Number.isFinite(issue)||issue>now+300000||['gridId','gridX','gridY'].some((k,i)=>f[k]!=null&&f[k]!==[s.office,s.x,s.y][i]))return {...report,unavailable:true,forecastRead:'grid-unverified'};
  // NWS periodic forecast polygon, when present, must be for this cell.
  if(feature.geometry&&!gridForecastPage(feature,s))return {...report,unavailable:true,forecastRead:'grid-unverified'};
  const gridElevationFt=narrativeHeight(e);
  const periods=f.periods.filter(p=>p&&Number.isFinite(Date.parse(p.startTime))&&Date.parse(p.startTime)<Date.parse(p.endTime)&&Date.parse(p.endTime)>now&&(typeof p.detailedForecast==='string'||typeof p.shortForecast==='string')).slice(0,14).map(({name,startTime,endTime,temperature,temperatureUnit,windSpeed,windDirection,shortForecast,detailedForecast})=>({name,startTime,endTime,temperature,temperatureUnit,windSpeed,windDirection,shortForecast,detailedForecast}));
  if(!periods.length)return {...report,unavailable:true,forecastRead:'grid-unverified'};
  const generated=narrativeGeneration(f,selectedReceivedAt);
  const exactGrid=hasExactCell(feature),sequenceVerified=verifiedNarrativePeriods(f.periods,now).length>0;
  const verifiedIdentity=exactGrid&&gridElevationFt>0&&sequenceVerified&&issue<=selectedReceivedAt&&now-issue<=12*3600000&&(f.generatedAt==null||Number.isFinite(generated));
  const sameGeneration=prior&&issue===priorIssue&&Number.isFinite(priorGenerated)&&generated===priorGenerated;
  const newClock=verifiedIdentity&&(issue>priorIssue||issue===priorIssue&&Number.isFinite(generated)&&generated>priorGenerated&&generated<=now);
  const competing=alternateFeature?.properties;
  // Two exact representations at the same issue AND generation may conflict
  // before any archived report exists. An earlier-hour retry must not turn
  // that conflict into even a partial current forecast. Only complete,
  // identity-qualified source sequences establish the dispute.
  const pairClockVerified=!!competing&&exactFeature(initialFeature,firstReceivedAt)&&hasExactCell(initialFeature)&&
   firstIssue===Date.parse(competing.updateTime)&&Number.isFinite(firstGenerated)&&firstGenerated===narrativeGeneration(competing,alternateReceivedAt)&&
   firstIssue<=now&&now-firstIssue<=12*3600000&&firstGenerated<=now&&narrativeHeight(first.elevation)>0&&narrativeHeight(competing.elevation)>0&&
   verifiedNarrativePeriods(first.periods,now).length>0&&verifiedNarrativePeriods(competing.periods,now).length>0;
  const pairConflict=pairClockVerified&&(narrativeHeight(first.elevation)!==narrativeHeight(competing.elevation)||!equivalentNarrativePeriods(first.periods,competing.periods,now));
  if(pairConflict){
   report.sourceReadAt=new Date(firstReceivedAt).toISOString();
   const generationConflict={issue:first.updateTime,generatedAt:first.generatedAt,checkedAt,sources:[forecastSource,alternateSource]};
   const older=prior&&(firstIssue<priorIssue||firstIssue===priorIssue&&Number.isFinite(priorGenerated)&&firstGenerated<priorGenerated);
   if(older)return {...report,unavailable:true,forecastRead:priorIssue>firstIssue?'older-issue-returned':'older-generation-returned',forecastReadSource:forecastSource,returnedIssue:first.updateTime,returnedGeneratedAt:first.generatedAt,generationConflict,priorForecast:prior};
   // Persist only a dispute marker (no arbitrary winner's weather values).
   // Preserve an existing exact archived receipt and its first dispute clock;
   // a concurrent newer issue/generation is never overwritten by this marker.
   const marker={source:forecastSource,readSource:forecastSource,target:[s.lat,s.lon],grid:[s.office,s.x,s.y],gridElevationFt:narrativeHeight(first.elevation),issuedAt:first.updateTime,generatedAt:first.generatedAt,sourceReadAt:new Date(firstReceivedAt).toISOString(),savedAt:checkedAt,periods:[],generationDisputed:true,disputeCheckedAt:checkedAt};
   if(db){
    writes.push(db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
     ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
     WHERE excluded.observed>evidence_cache.observed OR (excluded.observed=evidence_cache.observed AND julianday(json_extract(excluded.payload,'$.generatedAt'))>COALESCE(julianday(json_extract(evidence_cache.payload,'$.generatedAt')),0))`).bind(narrativeCacheKey(s),JSON.stringify(marker),new Date(firstIssue).toISOString()));
    writes.push(db.prepare(`UPDATE evidence_cache SET payload=json_set(payload,'$.generationDisputed',json('true'),'$.disputeCheckedAt',?)
     WHERE cache_key=? AND observed=? AND julianday(json_extract(payload,'$.generatedAt'))=julianday(?) AND COALESCE(json_extract(payload,'$.generationDisputed'),0)<>1`).bind(checkedAt,narrativeCacheKey(s),new Date(firstIssue).toISOString(),first.generatedAt));
   }
   const exactPrior=prior&&firstIssue===priorIssue&&firstGenerated===priorGenerated;
   return {...report,unavailable:true,forecastRead:'same-generation-disputed',forecastReadSource:forecastSource,returnedIssue:first.updateTime,returnedGeneratedAt:first.generatedAt,generationConflict,
    ...(exactPrior?{priorForecast:{...prior,generationDisputed:true,disputeCheckedAt:prior.disputeCheckedAt||checkedAt}}:{})};
  }
  const alternateConflict=prior&&competing&&Date.parse(competing.updateTime)===priorIssue&&narrativeGeneration(competing,alternateReceivedAt)===priorGenerated&&
   Number.isFinite(priorGenerated)&&narrativeHeight(competing.elevation)>0&&verifiedNarrativePeriods(competing.periods,now).length>0&&!equivalentPrior(competing);
  const sameClockConflict=sameGeneration&&verifiedIdentity&&!equivalentPrior(f)||alternateConflict&&!newClock;
  if(sameClockConflict||prior?.generationDisputed===true&&!newClock){
   const disputed={...prior,generationDisputed:true,disputeCheckedAt:prior.disputeCheckedAt||checkedAt};
   // Only mark the exact archived issue/generation: a concurrently stored
   // newer report must not inherit this older dispute.
   if(db&&sameClockConflict&&!prior.generationDisputed)writes.push(db.prepare(
    "UPDATE evidence_cache SET payload=json_set(payload,'$.generationDisputed',json('true'),'$.disputeCheckedAt',?) WHERE cache_key=? AND observed=? AND json_extract(payload,'$.generatedAt')=?"
   ).bind(checkedAt,narrativeCacheKey(s),new Date(priorIssue).toISOString(),prior.generatedAt));
   return {...report,unavailable:true,forecastRead:'same-generation-disputed',forecastReadSource:readSource,returnedIssue:f.updateTime,
    ...(Number.isFinite(generated)?{returnedGeneratedAt:f.generatedAt}:{}),priorForecast:disputed};
  }
  if(sameGeneration&&!verifiedIdentity)return {...report,unavailable:true,forecastRead:'generation-unverified',forecastReadSource:readSource,returnedIssue:f.updateTime,returnedGeneratedAt:f.generatedAt,priorForecast:prior};
  if(prior&&(priorIssue>issue||priorIssue===issue&&Number.isFinite(priorGenerated)&&(!Number.isFinite(generated)||generated<priorGenerated)&&!equivalentPrior(f))){
   const exactReads=exactFeature(feature,selectedReceivedAt)&&hasExactCell(feature)?[{source:readSource,feature,receivedAt:selectedReceivedAt}]:[];
   // A second exact representation of the same issue is competing evidence:
   // do not choose a matching period if it disagrees in the other response.
   if(alternateFeature&&readSource!==alternateSource&&Date.parse(alternateFeature.properties.updateTime)===issue)exactReads.push({source:alternateSource,feature:alternateFeature,receivedAt:alternateReceivedAt});
   const partial=priorIssue===issue&&Number.isFinite(generated)&&exactReads[0]?.source===readSource?narrativeFutureAgreement(prior,exactReads,s,now,{readSource}):null;
   return {...report,unavailable:true,forecastRead:priorIssue>issue?'older-issue-returned':'older-generation-returned',returnedIssue:f.updateTime,...(Number.isFinite(generated)?{returnedGeneratedAt:f.generatedAt}:{}),priorForecast:prior,...(partial?{partialForecast:partial}:{})};
  }
  // A canonical URL alone does not verify that the returned representation
  // actually identifies its grid or forecast elevation. Do not publish
  // those periods as current, or make them planner/watch/cache inputs.
  // Explicitly invalid generation and future issue clocks are not omissions.
  const sourceDetail=!exactGrid?'grid-identity':!(gridElevationFt>0)?'grid-elevation':issue>selectedReceivedAt?'issue-clock':f.generatedAt!=null&&!Number.isFinite(generated)?'generation-clock':null;
  if(sourceDetail)return {...report,unavailable:true,forecastRead:'source-details-unverified',sourceDetail,forecastReadSource:readSource,returnedIssue:f.updateTime,...(f.generatedAt!=null?{returnedGeneratedAt:typeof f.generatedAt==='string'?f.generatedAt.slice(0,100):null}:{}),...(prior?{priorForecast:prior}:{})};
  // If the bounded revalidation still returns a prior-hour rolling first
  // window, it has not verified the current representation. Preserve matching
  // complete future periods from both exact official representations, but
  // never feed the uncertain first window to trip planning or forecast watches.
  const finalHourStart=Math.floor(now/3600000)*3600000;
  const rollingUnverified=Number.isFinite(generated)&&generated<finalHourStart&&periods.some(p=>Date.parse(p.startTime)<finalHourStart&&Date.parse(p.endTime)>now);
  if(rollingUnverified){
   const reads=[];
   if(exactFeature(initialFeature,firstReceivedAt)&&hasExactCell(initialFeature))reads.push({source:forecastSource,feature:initialFeature,receivedAt:firstReceivedAt});
   if(alternateFeature)reads.push({source:alternateSource,feature:alternateFeature,receivedAt:alternateReceivedAt});
   const partial=exactGrid&&gridElevationFt>0?narrativeFutureAgreement({issuedAt:f.updateTime,generatedAt:f.generatedAt,gridElevationFt,periods},reads,s,now,{twoPresentations:true,readSource}):null;
   return {...report,unavailable:true,forecastRead:'rolling-generation-unverified',forecastReadSource:readSource,returnedIssue:f.updateTime,returnedGeneratedAt:f.generatedAt,
    ...(prior?{priorForecast:prior}:{}),...(partial?{partialForecast:partial}:{})};
  }
  // Preserve independently matched future subsets above, but never publish or
  // cache a projected current report from a malformed raw period sequence.
  if(!sequenceVerified)return {...report,unavailable:true,narrativeSequenceVerified:false,forecastRead:'period-sequence-unverified',forecastReadSource:readSource,returnedIssue:f.updateTime,...(prior?{priorForecast:prior}:{})};
  if(db&&exactGrid&&gridElevationFt>0&&issue<=now&&now-issue<=12*3600000&&(!prior||issue>priorIssue||issue===priorIssue&&Number.isFinite(generated)&&generated<=now&&(!Number.isFinite(priorGenerated)||generated>priorGenerated))){
   const record={source:forecastSource,readSource,target:[s.lat,s.lon],grid:[s.office,s.x,s.y],gridElevationFt,issuedAt:f.updateTime,...(Number.isFinite(generated)&&generated<=now?{generatedAt:f.generatedAt}:{}),sourceReadAt:new Date(selectedReceivedAt).toISOString(),savedAt:checkedAt,periods};
   writes.push(db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
    ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
    WHERE excluded.observed>evidence_cache.observed OR (excluded.observed=evidence_cache.observed AND julianday(json_extract(excluded.payload,'$.generatedAt'))>COALESCE(julianday(json_extract(evidence_cache.payload,'$.generatedAt')),0))`).bind(narrativeCacheKey(s),JSON.stringify(record),new Date(issue).toISOString()));
  }
  return {...report,elevation:gridElevationFt,gridElevationFt,issuedAt:f.updateTime,forecastReadSource:readSource,...(Number.isFinite(generated)?{generatedAt:f.generatedAt,generationClock:'verified'}:{generationClock:'not-published'}),stale:now-issue>12*3600000,narrativeSequenceVerified:true,forecastRead:'direct',...(prior&&issue===priorIssue&&Number.isFinite(priorGenerated)&&Number.isFinite(generated)&&generated<priorGenerated&&equivalentPrior(f)?{generationAgreement:'same-active-periods',lastVerifiedGenerationAt:prior.generatedAt}:{}),periods};
 }));
 await savedRows;
 await lookupZone.flush();
 if(writes.length)try{await db.batch(writes)}catch{}
 return {reports,retrievedAt:new Date(received()).toISOString()};
}
export async function fetchWinterWarnings(fetchJSON,reports=[]){
 // NWS has revised some mountain forecast zones. Resolve zone IDs from the
 // *current* point responses, not retired hard-coded zone numbers.
 const zones=[...new Map(reports.filter(r=>['REV','STO'].includes(r.office)&&/^[A-Z]{3}\d{3}$/.test(r.forecastZone||'')).map(r=>[r.forecastZone,{zone:r.forecastZone,office:r.office,label:r.name}])).values()];
 const result=await Promise.all(zones.map(async z=>{
  const source='https://api.weather.gov/alerts/active?zone='+z.zone;
  try{
   const body=await fetchJSON(source);
   if(!Array.isArray(body.features))throw Error('Invalid NWS alerts feed');
   const alerts=body.features.map(x=>x.properties).filter(x=>x&&/winter|snow|blizzard|ice storm|high wind|avalanche/i.test(x.event||'')&&x.messageType!=='Cancel'&&(!x.status||x.status==='Actual')&&Date.parse(x.expires)>Date.now()&&(!x.ends||Date.parse(x.ends)>Date.now())).map(x=>({id:x.id||x.headline,event:x.event,headline:x.headline,description:x.description,area:x.areaDesc,sent:x.sent,onset:x.onset||x.effective,ends:x.ends||null,expires:x.expires,source:x.web||source,scopeConflict:avalancheScopeConflict(x)}));
   return {...z,source,alerts,unavailable:alerts.some(a=>a.scopeConflict)};
  }catch{return {...z,source,unavailable:true,alerts:[]}}
 }));
 const groups=['REV','STO'].map(office=>{
  const rows=result.filter(x=>x.office===office),label=office==='REV'?'Greater Lake Tahoe':'Western Sierra mountain zones';
  const mappingIncomplete=reports.some(r=>r.office===office&&(!r.forecastZone||r.pointZoneMapping?.cached));
  // One alert can cover several of our zones. Keep which ones, so a mountain only shows its own.
  const byId=new Map();for(const x of rows)for(const a of x.alerts)byId.set(a.id,{...a,zones:[...(byId.get(a.id)?.zones||[]),x.zone]});
  const alerts=[...byId.values()];
  return {office,label,zones:rows.map(x=>x.zone),source:'https://www.weather.gov/'+office.toLowerCase()+'/',alerts,unavailable:mappingIncomplete||!rows.length||rows.some(x=>x.unavailable),mappingIncomplete};
 });
 return {groups,retrievedAt:new Date().toISOString()};
}
// Nevada 511's public road-condition list uses this unauthenticated read-only
// website query (not the developer API). Keep strict route/segment boundaries.
const NV_ROUTES=['I-80','US-50','SR-431','SR-207','SR-28'];
const NV_SOURCE='https://www.nvroads.com/roadconditions';
export function nevadaPublicQuery(route){
 if(!NV_ROUTES.includes(route))throw Error('Unsupported Nevada corridor');
 const columns=[{data:null,name:''},...['area','roadway','description','primaryCondition','secondaryConditions','lastUpdated'].map(name=>({name,s:true}))];
 const url=new URL('https://www.nvroads.com/List/GetData/RoadConditions');
 url.searchParams.set('query',JSON.stringify({columns,order:[{column:1,dir:'asc'}],start:0,length:100,search:{value:route}}));url.searchParams.set('lang','en');return url.href;
}
// Nevada 511's web list prints local wall time. Never parse that text in the
// server's time zone. Round-trip both offsets to reject DST gaps and folds.
const nvPacificTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23',minute:'2-digit'});
function nevadaObservedAt(value){
 if(typeof value!=='string')return null;
 const text=value.trim();
 const iso=text.match(/^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/);
 if(iso){
  const t=Date.parse(text),date=new Date(Date.UTC(+iso[1],+iso[2]-1,+iso[3]));
  return Number.isFinite(t)&&date.toISOString().slice(0,10)===text.slice(0,10)?new Date(t).toISOString():null;
 }
 const local=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4}),?\s+(\d{1,2}):([0-5]\d)\s*(AM|PM)(?:\s+(PST|PDT|PT))?$/i);
 if(!local)return null;
 const [,month,day,y,h,minute,ampm,zone]=local;
 if(+h<1||+h>12)return null;
 const year=y.length===2?2000+(+y):+y,hour=+h%12+(/^pm$/i.test(ampm)?12:0);
 const offsets=/^pst$/i.test(zone)?[8]:/^pdt$/i.test(zone)?[7]:[7,8];
 const times=offsets.map(offset=>Date.UTC(year,+month-1,+day,hour+offset,+minute)).filter(t=>{
  const p=Object.fromEntries(nvPacificTime.formatToParts(t).map(x=>[x.type,x.value]));
  return +p.year===year&&+p.month===+month&&+p.day===+day&&+p.hour===hour&&+p.minute===+minute;
 });
 return times.length===1?new Date(times[0]).toISOString():null;
}
export function nevadaObservation(row,now=Date.now()){
 const observedAt=nevadaObservedAt(row.lastUpdated),age=now-Date.parse(observedAt);
 // Use the same 30-minute validity and 5-minute clock tolerance as the
 // road feed. A successful retrieval cannot extend a segment's lifetime.
 return {...row,sourceStale:typeof row.sourceStale==='boolean'?row.sourceStale:null,observedAt,stale:!!row.stale||!Number.isFinite(age)||age>30*60000||age< -5*60000};
}
export function parseNevadaRoads(route,body,now=Date.now()){
 if(!NV_ROUTES.includes(route)||!Array.isArray(body?.data)||!Number.isFinite(body.recordsFiltered)||body.recordsFiltered!==body.data.length)throw Error('Incomplete or invalid Nevada report');
 const rows=body.data.filter(r=>r.area==='Reno'&&String(r.roadway).split(' (')[0]===route).filter(r=>{
  const loc=String(r.description||'');
  if(route==='I-80')return /California border|WA-5|Mogul|Robb Dr|Keystone Ave|McCarran Blvd East/i.test(loc)&&!/Mustang|USA Pkwy|Exit 2[3-9]|Exit [3-9][0-9]/i.test(loc);
  if(route==='US-50')return /California border|Glenbrook|SR-28|Carson City line|Mile Marker CC-[16]/i.test(loc)&&!/Dayton|Fallon|Stagecoach|Arrowhead|SR-341|US-95|US-50-ALT/i.test(loc);
  return true;
 }).map(r=>nevadaObservation({id:String(r.id??r.DT_RowId),segment:String(r.description),status:String(r.primaryCondition||'No Report').trim()||'No Report',lastUpdated:typeof r.lastUpdated==='string'?r.lastUpdated:null,sourceStale:typeof r.stale==='boolean'?r.stale:null,stale:!!r.stale,secondary:Array.isArray(r.secondaryConditions)?r.secondaryConditions.filter(x=>typeof x==='string'):[]},now));
 if(!rows.length)throw Error('No verified Tahoe access segments');
 return rows;
}
export async function fetchNevadaRoads(fetchJSON){
 const groups=await Promise.all(NV_ROUTES.map(async route=>{
  try{return {route,source:NV_SOURCE,segments:parseNevadaRoads(route,await fetchJSON(nevadaPublicQuery(route)))}}catch{return {route,source:NV_SOURCE,segments:[],unavailable:true}}
 }));
 return {groups,retrievedAt:new Date().toISOString(),source:NV_SOURCE};
}

// Actual conditions for atmospheric effects: do not infer precipitation from a forecast.
export function parseAtmosphere(body, now=Date.now()) {
 const p=body?.properties||{},at=Date.parse(p.timestamp),q=p.temperature;
 if(!Number.isFinite(at)||at>now+300000||now-at>90*60000) return {unavailable:true,observedAt:Number.isFinite(at)?p.timestamp:null};
 const temperature=Number.isFinite(q?.value)&&['wmoUnit:degC','unit:degC'].includes(q.unitCode)?Math.round(q.value*9/5+32):null;
 const description=typeof p.textDescription==='string'?p.textDescription.trim():'';
 const phenomena=Array.isArray(p.presentWeather)?p.presentWeather.map(w=>[w.weather,w.modifier,w.rawString].filter(Boolean).join(' ')).join(' '):'';
 const words=description+' '+phenomena;
 const snow=/\b(snow|snowfall|snowflakes|snow showers|ice pellets|sleet)\b/i.test(words), rain=/\b(rain|drizzle|rain showers)\b/i.test(words);
 const freezing=temperature!==null&&temperature<=32||/freezing|ice pellets|frost/i.test(words);
 const fog=/\b(fog|mist)\b/i.test(words),haze=/\b(haze|smoke)\b/i.test(words);
 const mode=snow&&rain?'mixed':snow?'snow':rain?'rain':fog?'fog':haze?'haze':description||phenomena?'clear':'unknown';
 return {observedAt:p.timestamp,temperature,description:description||'Weather description unavailable',mode,freezing,unavailable:false};
}
export async function fetchAtmosphere(fetchJSON){
 const source='https://api.weather.gov/stations/KTVL/observations/latest';
 try{return {...parseAtmosphere(await fetchJSON(source)),source,station:'South Lake Tahoe Airport (KTVL)',retrievedAt:new Date().toISOString()}}catch{return {unavailable:true,source,station:'South Lake Tahoe Airport (KTVL)',retrievedAt:new Date().toISOString()}}
}
// NTCIP 1204 surface status: warnings are sensor reports, not continuous pavement coverage.
// Reject failed sensors (including cut cable) and stale records, never substitute air temp.
const PAVEMENT_STATUS={3:'Dry',4:'Trace moisture',5:'Wet',6:'Chemically wet',7:'Ice warning',8:'Ice watch',9:'Snow warning',10:'Snow watch',11:'Absorption',12:'Dew',13:'Frost',14:'Absorption at dewpoint'};
export function parsePavement(body,now=Date.now(),includeInactive=false){
 if(!Array.isArray(body?.data)||!body.data.length)throw Error('Invalid RWIS data');
 return body.data.map(x=>x.rwis).filter(r=>r&&(includeInactive||String(r.inService)==='true')&&corridorLocation(r.location)).map(r=>{
  const loc=r.location;
  // Record date/time are the provider's Pacific timestamps; epoch can be malformed.
  const date=r.recordTimestamp?.recordDate,time=r.recordTimestamp?.recordTime;
  const stamp=typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&typeof time==='string'&&/^\d{2}:\d{2}:\d{2}$/.test(time)?date+' '+time:null;
  let at=NaN;
  if(stamp){
   const utc=Date.parse(stamp.replace(' ','T')+'Z');
   const candidates=Number.isFinite(utc)?[7,8].map(offset=>utc+offset*3600000).filter(t=>{
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(t).map(p=>[p.type,p.value]));
    return parts.year+'-'+parts.month+'-'+parts.day+' '+parts.hour+':'+parts.minute+':'+parts.second===stamp;
   }):[];
   // A fall-back hour repeats. An epoch can select the matching fold but a
   // malformed/contradictory epoch cannot create a time from ambiguous data.
   const raw=r.recordTimestamp?.recordEpoch,epoch=/^\d{10}$/.test(String(raw))?Number(raw)*1000:NaN;
   if(candidates.length===1)at=candidates[0];
   else if(candidates.includes(epoch))at=epoch;
  }
  const fresh=Number.isFinite(at)&&now-at<=30*60000&&at<=now;
  // Preserve explicit service inventory without interpreting a probe value
  // or air reading from an inactive or unverified instrument.
  if(String(r.inService)!=='true')return {id:r.index,route:loc.route,name:loc.locationName,lat:Number(loc.latitude),lon:Number(loc.longitude),observedAt:Number.isFinite(at)?new Date(at).toISOString():null,conditions:[],precipitation:null,stale:!fresh,unavailable:true,serviceState:String(r.inService)==='false'?'out-of-service':'unverified'};
  const rows=(r.rwisData?.pavementSensorData?.essPavementSensorTable||[]).map(x=>x.essPavementSensorEntry).filter(x=>x&&String(x.essPavementSensorError)==='2'&&Object.hasOwn(PAVEMENT_STATUS,x.essSurfaceStatus));
  const conditions=[...new Set(rows.map(x=>PAVEMENT_STATUS[x.essSurfaceStatus]))];
  const precipitation=fresh?({3:'No precipitation',7:'Light snow',8:'Moderate snow',9:'Heavy snow',10:'Light rain',11:'Moderate rain',12:'Heavy rain',13:'Light frozen precipitation',14:'Moderate frozen precipitation',15:'Heavy frozen precipitation'})[r.rwisData?.humidityPrecipData?.essPrecipSituation]||null:null;
  return {id:r.index,route:loc.route,name:loc.locationName,lat:Number(loc.latitude),lon:Number(loc.longitude),observedAt:Number.isFinite(at)?new Date(at).toISOString():null,conditions:fresh?conditions:[],precipitation,stale:!fresh,unavailable:!fresh||!conditions.length};
 });
}
// CSV is the same official feed in another encoding; some district JSON is malformed.
export function parsePavementCSV(text,now=Date.now()){
 const data=readRwisDelimited(text,['index','recordDate','recordTime','locationName','longitude','latitude','route','inService','essPrecipSituation','essSurfaceStatus.1','essPavementSensorError.1']).map(v=>({rwis:{index:v.index,inService:v.inService,recordTimestamp:{recordDate:v.recordDate,recordTime:v.recordTime,recordEpoch:v.recordEpoch},location:{route:v.route,locationName:v.locationName,latitude:v.latitude,longitude:v.longitude},rwisData:{humidityPrecipData:{essPrecipSituation:v.essPrecipSituation},pavementSensorData:{essPavementSensorTable:Array.from({length:8},(_,i)=>({essPavementSensorEntry:{essSurfaceStatus:v['essSurfaceStatus.'+(i+1)],essPavementSensorError:v['essPavementSensorError.'+(i+1)]}}))}}}}));
 return parsePavement({data},now);
}
export async function fetchPavement(fetchJSON,fetchText){
 const districts=await Promise.all(CC_DISTRICTS.map(async d=>{const source=districtFeed(d,'rwis');let points=null;try{points=parsePavement(await fetchJSON(source))}catch{}
 // Caltrans intermittently serves a months-old JSON snapshot. Ask for the CSV encoding before accepting an all-stale read.
 if(points&&(!points.length||points.some(p=>!p.stale)||!fetchText))return {district:d,source,points};
 {if(fetchText){const csv=source.replace(/\.json$/,'.csv');try{return {district:d,source:csv,points:parsePavementCSV(await fetchText(csv))}}catch{}}return points?{district:d,source,points}:{district:d,source,unavailable:true,points:[]}}}));
 return {districts:districts.map(({points,...d})=>({...d,count:points.length})),points:districts.flatMap(d=>d.points),retrievedAt:new Date().toISOString()};
}

// Quantitative NWS snowfall at geographically matched mountain forecast grids.
// These are grid-cell elevations, not lift summits or resort snow-stake measurements.
const SNOW_FORECAST_GRIDS=[
 {id:'kirkwood',name:'Kirkwood',lat:38.665,lon:-120.068,office:'STO',x:91,y:62},
 {id:'heavenly',name:'Heavenly',lat:38.923,lon:-119.897,office:'REV',x:37,y:80},
 {id:'northstar',name:'Northstar',lat:39.238,lon:-120.139,office:'REV',x:31,y:95},
 {id:'alpine',name:'Alpine Meadows',lat:39.15,lon:-120.25,office:'STO',x:89,y:85},
 {id:'palisades',name:'Palisades Olympic Valley',lat:39.181,lon:-120.27,office:'STO',x:88,y:87},
 {id:'rose',name:'Mt. Rose',lat:39.31,lon:-119.885,office:'REV',x:41,y:97}
];
const SNOW_HOUR=3600000;
function snowfallInterval(v){
 const [timestamp,duration,extra]=String(v?.validTime||'').split('/');
 const m=duration?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
 const start=Date.parse(timestamp),ms=m?((Number(m[1]||0)*24+Number(m[2]||0))*3600+Number(m[3]||0)*60+Number(m[4]||0))*1000:0;
 if(extra||!Number.isFinite(start)||ms<=0)return null;
 return {start,end:start+ms,value:typeof v.value==='number'&&Number.isFinite(v.value)&&v.value>=0?v.value:null};
}
export function validSnowIntervalInventory(values){
 // A malformed or out-of-range row has an unknown footprint. It cannot be
 // dropped to manufacture apparently complete coverage from the remaining rows.
 return Array.isArray(values)&&values.length>0&&values.every(v=>{
  if(typeof v?.validTime!=='string'||v.value!==null&&!(typeof v.value==='number'&&Number.isFinite(v.value)&&v.value>=0))return false;
  const interval=snowfallInterval(v);return !!interval&&Number.isFinite(new Date(interval.end).getTime());
 });
}
export function uniqueSnowIntervals(values){
 // Identical retransmissions count once. Conflicting overlaps remain unverified.
 if(!validSnowIntervalInventory(values))return [];
 const unique=new Map();
 for(const raw of values){
  const interval=snowfallInterval(raw);
  if(interval)unique.set(JSON.stringify([interval.start,interval.end,interval.value]),interval);
 }
 return [...unique.values()].sort((a,b)=>a.start-b.start);
}
// Evidence for an incomplete requested window. Only whole, nonoverlapping
// source intervals count; the omitted spans are reported, never interpolated.
export function wholeSnowCoverage(rows,start,end){
 const hour=3600000;
 const known=rows.filter(r=>r.start>=start&&r.end<=end&&r.end>r.start&&Number.isFinite(r.inches)&&r.inches>=0&&
  !rows.some(v=>v!==r&&v.start<r.end&&v.end>r.start)).sort((a,b)=>a.start-b.start);
 const covered=known.reduce((n,r)=>n+r.end-r.start,0),span=end-start;
 let cursor=start;const gaps=[];
 for(const r of known){if(cursor<r.start)gaps.push({start:new Date(cursor).toISOString(),end:new Date(r.start).toISOString()});cursor=r.end;}
 if(cursor<end)gaps.push({start:new Date(cursor).toISOString(),end:new Date(end).toISOString()});
 return {windowHours:span/hour,coveredHours:covered/hour,missingHours:(span-covered)/hour,
  knownInches:known.length?Math.round(known.reduce((n,r)=>n+r.inches,0)*10)/10:null,gaps};
}
// Sum only fully covered, contiguous, nonoverlapping forecast intervals. No
// proportional allocation to partial periods or treating missing values as zeros.
export function quantitativeSnowfallWindows(properties,now=Date.now()){
 const issuedAt=properties?.updateTime,issued=Date.parse(issuedAt);
 const snowfall=properties?.snowfallAmount;const units={'wmoUnit:mm':25.4,'wmoUnit:cm':2.54,'wmoUnit:m':0.0254,'wmoUnit:in':1};
 const divisor=units[snowfall?.uom],e=properties?.elevation,gridElevationFt=e?.unitCode==='wmoUnit:m'&&Number.isFinite(e.value)?Math.round(e.value/0.3048):null;
 // Use the next complete six-hour boundary (00/06/12/18 UTC) for comparable,
 // exact windows across all six resorts, including when the latest bucket has begun.
 const start=Math.ceil(now/(6*SNOW_HOUR))*6*SNOW_HOUR;
 const usable=Number.isFinite(issued)&&issued<=now+5*60000&&now-issued<=12*SNOW_HOUR&&!!divisor&&validSnowIntervalInventory(snowfall?.values);
 const intervals=usable?uniqueSnowIntervals(snowfall.values):[];
 const sumWindow=(start,end,days)=>{
  let cursor=start,total=0;
  for(const interval of intervals){
   if(interval.end<=start||interval.start>=end)continue;
   if(interval.start!==cursor||interval.end>end||interval.value===null)break;
   // Do not count an interval if another source interval overlaps it.
   if(intervals.some(other=>other!==interval&&other.start<interval.end&&other.end>interval.start))break;
   total+=interval.value/divisor;cursor=interval.end;
  }
  const known=intervals.filter(i=>i.start>=start&&i.end<=end&&i.value!==null&&!intervals.some(j=>j!==i&&j.start<i.end&&j.end>i.start));
  const hours=known.reduce((sum,i)=>sum+(i.end-i.start)/SNOW_HOUR,0);
  const pieces=hours>(cursor-start)/SNOW_HOUR?{knownHours:hours,knownInches:Math.round(known.reduce((sum,i)=>sum+i.value/divisor,0)*10)/10}:{};
  const coverage=usable&&cursor!==end?wholeSnowCoverage(intervals.map(i=>({...i,inches:i.value===null?null:i.value/divisor})),start,end):null;
  return {...pieces,...(coverage?{coverage}:{}),days,start:new Date(start).toISOString(),end:new Date(end).toISOString(),inches:cursor===end?Math.round(total*10)/10:null,coveredThrough:new Date(cursor).toISOString(),partialInches:cursor>start&&cursor<end?Math.round(total*10)/10:null};
 };
 const windows=Array.from({length:7},(_,i)=>sumWindow(start,start+(i+1)*24*SNOW_HOUR,i+1));
 const dailyWindows=Array.from({length:7},(_,i)=>sumWindow(start+i*24*SNOW_HOUR,start+(i+1)*24*SNOW_HOUR,i+1));
 return {issuedAt:Number.isFinite(issued)?issuedAt:null,gridElevationFt,stale:!usable,windows,dailyWindows};
}
// MapClick can round a point near the edge into the neighboring cell.
// Use the four distinct corners of the NWS grid, never the closing vertex
// twice. Only a small, closed, convex cell for the requested grid qualifies.
export function gridForecastPage(feature,site){
 const geom=feature?.geometry,props=feature?.properties;
 if(!props||geom?.type!=='Polygon'||geom.coordinates?.length!==1)return null;
 for(const [field,expected] of [['gridId',site.office],['gridX',site.x],['gridY',site.y]]){
  if(props[field]!=null&&props[field]!==expected)return null;
 }
 const ring=geom.coordinates[0];
 if(!Array.isArray(ring)||ring.length!==5||!ring.every(v=>Array.isArray(v)&&
    Number.isFinite(v[0])&&Number.isFinite(v[1])&&Math.abs(v[0]-site.lon)<0.09&&Math.abs(v[1]-site.lat)<0.09))return null;
 if(ring[0][0]!==ring[4][0]||ring[0][1]!==ring[4][1])return null;
 const corners=ring.slice(0,4);
 const turns=corners.map(([x,y],i)=>{
  const [u,v]=corners[(i+1)%4],[a,b]=corners[(i+2)%4];
  return (u-x)*(b-y)-(v-y)*(a-x);
 });
 if(!turns.every(t=>t>0)&&!turns.every(t=>t<0))return null;
 const center=axis=>(corners.reduce((n,c)=>n+c[axis],0)/4).toFixed(5);
 return 'https://forecast.weather.gov/MapClick.php?lat='+center(1)+'&lon='+center(0);
}
export async function fetchSnowfallGridForecasts(fetchJSON,now=Date.now()){
 const reports=await Promise.all(SNOW_FORECAST_GRIDS.map(async s=>{
  const source='https://api.weather.gov/gridpoints/'+s.office+'/'+s.x+','+s.y;
  const pointSource='https://forecast.weather.gov/MapClick.php?lat='+s.lat+'&lon='+s.lon;
  try{const feature=await fetchJSON(source),p=feature?.properties;if(!p||['gridId','gridX','gridY'].some((k,i)=>p[k]!=null&&p[k]!==[s.office,s.x,s.y][i]))throw Error('Grid unavailable');
   return {...s,source,pointSource,gridPointSource:gridForecastPage(feature,s),...quantitativeSnowfallWindows(p,now)};
  }catch{return {...s,source,pointSource,unavailable:true,...quantitativeSnowfallWindows(null,now)}}
 }));
 return {reports,retrievedAt:new Date(now).toISOString()};
}
export {SNOW_FORECAST_GRIDS,snowfallInterval};
