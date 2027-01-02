// The official district travel-time listing is supplemental point-to-point
// modeled duration, not a closure or an independently calculated delay.
import {laneClosureScope} from './lane-closures.js';
export const TRAVEL_TIME_SOURCE='https://cwwp2.dot.ca.gov/data/d3/tt/ttStatusD03.json';
const HOME='https://cwwp2.dot.ca.gov/travel-times.html';
const text=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const number=v=>typeof v==='number'?v:typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v)?Number(v):NaN;
const epoch=v=>{const n=number(v);return Number.isSafeInteger(n)&&n>0&&n<1e11?n*1000:NaN};
const iso=t=>Number.isFinite(t)?new Date(t).toISOString():null;
const current=(t,now)=>Number.isFinite(t)&&t<=now+120000&&now-t<=15*60000;
function endpoint(location,prefix){
 const p=location?.[prefix]||{},get=k=>text(p[prefix+k]);
 const lat=Number(get('Latitude')||NaN),lon=Number(get('Longitude')||NaN);
 return {route:get('Route'),county:get('County'),direction:get('Direction'),district:get('District'),name:get('LocationName')||get('FreeFormDescription'),lat,lon};
}
const key=r=>JSON.stringify([r.id,r.road,r.direction,r.from,r.to,r.scope,r.coordinates]);
export function parseTravelTimes(raw,now=Date.now(),checkedAt=now){
 const empty={source:TRAVEL_TIME_SOURCE,reference:HOME,checkedAt:iso(checkedAt),state:'unavailable',rows:[],scopedRows:0,currentRows:0,latestPublication:null};
 if(!Array.isArray(raw?.data)||!raw.data.length)return empty;
 const rows=new Map();let malformed=0;
 for(const entry of raw.data){
  const r=entry?.tt;if(!r?.location||!r?.traveltime){malformed++;continue}
  const a=endpoint(r.location,'begin'),b=endpoint(r.location,'end'),aScope=laneClosureScope(a),bScope=laneClosureScope(b);
  // Both ends must be on the same tracked mainline. A cross-highway,
  // out-of-region endpoint or missing direction cannot establish this segment.
  if(!aScope||!bScope||a.route!==b.route||a.district!=='3'||b.district!=='3')continue;
  const direction=text(r.location.trafficFlowDirection),id=text(r.index,100);
  if(!id||!['West','East','North','South'].includes(direction)||a.direction!==direction||b.direction!==direction||!a.name||!b.name){malformed++;continue}
  const t=r.traveltime,issued=epoch(t.traveltimeTimestamp?.traveltimeEpoch),record=epoch(r.recordTimestamp?.recordEpoch);
  const reported=[t.calculatedTraveltime,t.routeTravelTime].filter(v=>v!=null&&v!==''&&v!=='Not Reported').map(number);
  const minutes=reported[0];
  const valid=Number.isInteger(minutes)&&minutes>0&&minutes<=99&&reported.every(v=>v===minutes);
  const state=!Number.isFinite(issued)||!Number.isFinite(record)||issued>record+120000||issued>now+120000||record>now+120000?'unverified':!current(issued,now)||!current(record,now)?'stale':!valid?'unverified':'reported';
  const row={id,road:a.route,direction,from:a.name,to:b.name,scope:aScope==='mountain'||bScope==='mountain'?'mountain':'return',coordinates:[a.lat,a.lon,b.lat,b.lon],issuedAt:iso(issued),recordedAt:iso(record),minutes:state==='reported'?minutes:null,state};
  const k=key(row),previous=rows.get(k);
  if(previous&&previous.issuedAt===row.issuedAt&&(previous.state==='disputed'||previous.minutes!==row.minutes)){rows.set(k,{...row,minutes:null,state:'disputed'});continue}
  if(!previous||(!previous.issuedAt&&row.issuedAt)||Date.parse(row.issuedAt)>Date.parse(previous.issuedAt))rows.set(k,row);
 }
 const scoped=[...rows.values()],fresh=scoped.filter(r=>r.state==='reported').length;
 return {...empty,rows:scoped,scopedRows:scoped.length,currentRows:fresh,unverified:malformed,
  latestPublication:scoped.map(r=>r.issuedAt).filter(Boolean).sort().at(-1)||null,
  state:!scoped.length?'no-scoped-segments':fresh===scoped.length&&!malformed?'reported':fresh?'partial':scoped.every(r=>r.state==='stale')?'stale':'unverified'};
}
export async function fetchTravelTimes(read,now=Date.now(),clock=Date.now){
 try{return parseTravelTimes(await read(TRAVEL_TIME_SOURCE),now,clock())}
 catch{return parseTravelTimes(null,now,clock())}
}
// Use only the exact named segment and direction, not overlapping routes
// (e.g. Watt Ave and downtown). Same-issue contradictions are not changes.
// Keep a material change threshold explicit; never issue a road/safety alert.
export function compareTravelTimes(feed,prior){
 if(!feed)return {state:'unverified',rows:[]};
 const previous=new Map((prior?.rows||[]).map(r=>[key(r),r]));
 const rows=feed.rows.map(r=>{
  const p=previous.get(key(r));
  if(r.state==='reported'&&p?.state==='disputed'&&r.issuedAt===p.issuedAt)return {id:r.id,key:key(r),state:'disputed',previousIssuedAt:p.issuedAt};
  if(r.state!=='reported'||p?.state!=='reported')return {id:r.id,key:key(r),state:'unverified'};
  const a=Date.parse(r.issuedAt),b=Date.parse(p.issuedAt),delta=r.minutes-p.minutes;
  if(a<b)return {id:r.id,key:key(r),state:'older-issue',previousIssuedAt:p.issuedAt};
  if(a===b&&delta!==0)return {id:r.id,key:key(r),state:'disputed',previousIssuedAt:p.issuedAt,previousMinutes:p.minutes};
  return {id:r.id,key:key(r),state:Math.abs(delta)>=10||Math.abs(delta)>=5&&Math.abs(delta)/p.minutes>=.25?'material':'compared',delta,previousIssuedAt:p.issuedAt};
 });
 const incomplete=feed.state!=='reported'||prior?.state!=='reported'||rows.some(r=>!['material','compared'].includes(r.state))||rows.length!==prior?.rows?.length;
 return {state:incomplete?'unverified':'compared',rows};
}

// If an adjacent archive contradicts the live reading, retain its publication
// clock but withhold a verified duration. A distinct newer issue can recover.
export function reconcileTravelTimes(feed,comparison){
 if(!feed)return feed;
 const byKey=new Map((comparison?.rows||[]).map(r=>[r.key,r]));
 const rows=feed.rows.map(r=>{
  const cmp=byKey.get(key(r));
  return ['disputed','older-issue'].includes(cmp?.state)?{...r,minutes:null,state:cmp.state}:r;
 });
 const currentRows=rows.filter(r=>r.state==='reported').length;
 return {...feed,rows,currentRows,state:currentRows!==feed.currentRows?(currentRows?'partial':'unverified'):feed.state};
}

// Foreground lane-closure payload and unattended trip watch must use exactly
// the same archived comparison before allowing a modeled duration to refine
// reference timing. An archive outage does not invent a prior observation.
export async function fetchReconciledTravelTimes(read,loadPreceding,now=Date.now(),clock=Date.now){
 const [feed,preceding]=await Promise.all([fetchTravelTimes(read,now,clock),Promise.resolve().then(loadPreceding).catch(()=>null)]);
 return reconcileTravelTimes(feed,compareTravelTimes(feed,preceding));
}
