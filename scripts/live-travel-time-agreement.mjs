// Independent public source comparison of the District 3 travel-time
// inventory. Do not import the application's parser, route graph or timing
// model. A matched stale listing is not a verified current duration.
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
import {pathToFileURL} from 'node:url';
const SOURCE='https://cwwp2.dot.ca.gov/data/d3/tt/ttStatusD03.json';
const MINUTE=60000;
const text=v=>typeof v==='string'?v.trim():'';
const numeric=v=>typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v)?Number(v):NaN;
const epoch=v=>{const n=numeric(v);return Number.isSafeInteger(n)&&n>0&&n<1e11?n*1000:null};
const iso=n=>n===null?null:new Date(n).toISOString();
const current=(t,now)=>Number.isFinite(t)&&t<=now+2*MINUTE&&now-t<=15*MINUTE;
// Reviewed D3 road and county scope, expressed as independent geographic
// rules rather than importing laneClosureScope. Endpoints must both be in
// scope; one scoped endpoint is not a whole scoped segment.
const bounds=[
 ['I-80','mountain',['Nevada','Placer'],38.98,39.62,-120.98,180],
 ['I-80','return',['Placer','Sacramento','Yolo','Solano'],38.04,39.10,-122.27,-120.90],
 ['US-50','mountain',['El Dorado'],38.55,39.10,-120.95,180],
 ['US-50','return',['Sacramento','El Dorado','Yolo'],38.48,38.85,-121.60,-120.90],
 ['SR-88','mountain',['Amador','Alpine'],38.48,38.87,-120.55,-119.7],
 ['SR-89','mountain',['Alpine','El Dorado','Placer','Nevada'],38.70,39.40,-120.55,-119.85],
 ['SR-267','mountain',['Placer','Nevada'],39.20,39.40,-180,180],
 ['SR-28','mountain',['Placer','El Dorado'],38.95,39.30,-120.30,180]
];
function endpoint(location,which){
 const data=location?.[which],field=k=>text(data?.[which+k]),coord=k=>{const raw=field(k);return raw?Number(raw):NaN};
 const p={road:field('Route'),county:field('County'),district:field('District'),direction:field('Direction'),name:field('LocationName')||field('FreeFormDescription'),lat:coord('Latitude'),lon:coord('Longitude')};
 const rule=bounds.find(([road,scope,counties,s,n,w,e])=>p.road===road&&counties.includes(p.county)&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&p.lat>=s&&p.lat<=n&&p.lon>=w&&p.lon<=e);
 return {...p,scope:rule?.[1]??null};
}
const key=r=>JSON.stringify([r.id,r.road,r.direction,r.from,r.to,r.scope,r.coordinates]);
export function independentTravelRows(raw,now){
 if(!Array.isArray(raw?.data)||!raw.data.length)return {available:false,rows:[],malformed:null,sourceCount:null};
 const rows=new Map();let malformed=0;
 for(const item of raw.data){
  const r=item?.tt;
  if(!r?.location||!r.traveltime){malformed++;continue}
  const first=endpoint(r.location,'begin'),last=endpoint(r.location,'end');
  if(!first.scope||!last.scope||first.road!==last.road||first.district!=='3'||last.district!=='3')continue;
  const id=text(r.index).slice(0,100),direction=text(r.location.trafficFlowDirection);
  if(!id||!['West','East','North','South'].includes(direction)||first.direction!==direction||last.direction!==direction||!first.name||!last.name){malformed++;continue}
  const issue=epoch(r.traveltime.traveltimeTimestamp?.traveltimeEpoch),created=epoch(r.recordTimestamp?.recordEpoch),values=[r.traveltime.calculatedTraveltime,r.traveltime.routeTravelTime].filter(x=>x!==null&&x!==undefined&&x!==''&&x!=='Not Reported').map(numeric);
  const valid=values.length>0&&Number.isInteger(values[0])&&values[0]>=1&&values[0]<=99&&values.every(x=>x===values[0]);
  let state='reported';
  if(issue===null||created===null||issue>created+2*MINUTE||issue>now+2*MINUTE||created>now+2*MINUTE)state='unverified';
  else if(!current(issue,now)||!current(created,now))state='stale';
  else if(!valid)state='unverified';
  const row={id,road:first.road,direction,from:first.name,to:last.name,scope:first.scope==='mountain'||last.scope==='mountain'?'mountain':'return',coordinates:[first.lat,first.lon,last.lat,last.lon],issuedAt:iso(issue),recordedAt:iso(created),state,minutes:state==='reported'?values[0]:null};
  const k=key(row),previous=rows.get(k);
  if(previous&&row.issuedAt===previous.issuedAt&&(previous.state==='disputed'||row.minutes!==previous.minutes)){
   rows.set(k,{...row,state:'disputed',minutes:null});continue;
  }
  if(!previous||(!previous.issuedAt&&row.issuedAt)||Date.parse(row.issuedAt)>Date.parse(previous.issuedAt))rows.set(k,row);
 }
 return {available:true,rows:[...rows.values()],malformed,sourceCount:raw.data.length};
}
export function compareOfficialTravelTimes(raw,app,now){
 const source=independentTravelRows(raw,now),rows=Array.isArray(app?.rows)?app.rows:[],appFresh=app?.source===SOURCE&&current(Date.parse(app.checkedAt),now);
 const grouped=new Map();for(const r of rows){const k=key(r);grouped.set(k,[...(grouped.get(k)||[]),r])}
 const sourceKeys=new Set(source.rows.map(key));
 const matchedRows=source.rows.map(s=>{
  const candidates=grouped.get(key(s))||[],a=candidates[0];let state='matched';
  if(!appFresh)state='app-unavailable-or-stale';
  else if(candidates.length!==1)state=candidates.length?'duplicated-app-row':'missing-app-row';
  else if(a.issuedAt!==s.issuedAt||a.recordedAt!==s.recordedAt)state='different-source-clock';
  else if(a.state!==s.state||a.minutes!==s.minutes){
   state=s.state==='reported'&&['disputed','older-issue'].includes(a.state)&&a.minutes===null?'withheld-by-archive-unverified':'field-or-state-mismatch';
  }
  return {id:s.id,road:s.road,direction:s.direction,from:s.from,to:s.to,issuedAt:s.issuedAt,recordedAt:s.recordedAt,sourceState:s.state,appState:a?.state??null,state};
 });
 const extras=rows.filter(r=>!sourceKeys.has(key(r))).length,duplicates=[...grouped.values()].filter(v=>v.length!==1).length;
 const matched=matchedRows.filter(r=>r.state==='matched').length,sourceCurrent=source.available?source.rows.filter(r=>r.state==='reported').length:null,currentMatched=matchedRows.filter(r=>r.state==='matched'&&r.sourceState==='reported').length;
 const good=source.available&&source.rows.length>0&&appFresh&&source.malformed===0&&matched===source.rows.length&&!extras&&!duplicates&&app.scopedRows===rows.length&&app.currentRows===rows.filter(r=>r.state==='reported').length;
 return {status:good?'travel-time-listing-agreement-verified':'travel-time-listing-agreement-incomplete',scope:'Independent exact named District 3 segment, direction, publication and record clocks, current/withheld duration only. No end-to-end ETA, physical travel, route timing or road clearance.',source:SOURCE,appCheckedAt:app?.checkedAt??null,appFresh,sourceAvailable:source.available,sourceRows:source.sourceCount,malformed:source.malformed,matched,total:source.available?source.rows.length:null,sourceCurrent,currentMatched,currentCoverage:sourceCurrent>0&&currentMatched===sourceCurrent&&good?'selected-segments-only':'incomplete',extras,duplicates,rows:matchedRows};
}
async function read(url,fetcher){
 try{
  const response=await fetcher(url,{headers:{'User-Agent':'Ridgepop independent travel-time audit (ridgepop.com)','Accept':'application/json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(12000),redirect:'error'});
  if(!response.ok)return {state:'http-error',httpStatus:response.status,checkedAt:new Date().toISOString(),body:null};
  return {state:'read',httpStatus:response.status,checkedAt:new Date().toISOString(),body:await response.json()};
 }catch{return {state:'unavailable',httpStatus:null,checkedAt:new Date().toISOString(),body:null}}
}
export async function liveTravelTimeAgreement(fetcher=fetch,origin=PUBLIC_ORIGIN){
 const [official,app]=await Promise.all([read(SOURCE,fetcher),read(origin+'/api/lane-closures',fetcher)]);
 const {body:raw,...sourceReceipt}=official,{body:appData,...appReceipt}=app;
 const report=compareOfficialTravelTimes(raw,appData?.travelTimes,Date.now());
 return {...report,checkedAt:new Date().toISOString(),sourceReceipt,appReceipt};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await liveTravelTimeAgreement();console.log(JSON.stringify(result));
 if(result.status!=='travel-time-listing-agreement-verified')process.exitCode=1;
}
