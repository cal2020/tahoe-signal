import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independent, read-only audit of official Caltrans checkpoint rows and the
// production public response. Deliberately does not import the app's bounding
// boxes, status parser, reconciliation or monitor. The independently reviewed
// named corridor inventory below is from the Dec 31 D3/D10 official feeds.
// A new unknown in-service checkpoint name requires scope review, not a pass.
import {pathToFileURL} from 'node:url';

const ORIGIN=PUBLIC_ORIGIN;
const SOURCES=[3,10].map(d=>({district:d,url:'https://cwwp2.dot.ca.gov/data/d'+d+'/cc/ccStatusD'+String(d).padStart(2,'0')+'.json'}));
const names=s=>new Set(s.split('|').map(x=>x.toLowerCase()));
const included={
 'I-80':names('Applegate|Applegate - End of Control|Colfax|Gold Run|Alta|Baxter|Drum|Drum (Whitmore)|Whitmore|Nyack|Rainbow|Cisco Grove|Kingvale|Yuba Gap|Truckee|Eagle Lakes|DLI (Donner Lake Interchange)|Castle Peak, (@ DRA Holding only)|Overland Trail - OTL Truck Screens|Boca|Floriston On-ramp|CA / NV Stateline - Gold Ranch|CA / NV Stateline- Gold Ranch (End of Control)|Mogul'),
 'US-50':names("Placerville East City Limits(Pointview)|Camino Heights|Saw Mill Under Crossing|Fresh Pond|Pollock Pines (Sly Park)|Sand Flat|Riverton|Riverton (unselect for split control)|Fred's Place|Wright's Lake|Strawberry|Twin Bridges|Echo Summit (Holding only)|Chiapa (Holding only)|Meyers"),
 'SR-88':names("PINE GROVE|RED CORRAL|CEDAR MILL|BUCKHORN|OK CORRAL|DEW DROP|COOK'S STATION|HAM'S STATION|LUMBER YARD|PEDDLER VISTA|IRON MT RD|SILVER LAKE|MARTIN MEADOW|KIRKWOOD|KIRKWOOD - CARSON SPUR|KIRKWOOD (ALP)|2 MILES WO KIRKWOOD - CARSON SPUR|EAST OF CAPLES LAKE - CARSON PASS|RED LAKE CREEK|RED LAKE CREEK - CARSON PASS|CRYSTAL SPRINGS|PICKETT'S JUNCTION|PAYNESVILLE"),
 'SR-89':names("PICKETTS JUNCTION|ALP/ELD CNTY LINE LUTHER PASS|Luther Pass|Christmas Valley|Ebrights|Emerald Bay|Bliss State Park|Harper's Grade|Tahoma ( Co line / Sugar Pine )|Tahoma - Eldo / Placer Co Line|Tahoe City|Olympic Valley|Truckee - West River St|Prosser Dam Road - Truckee"),
 'SR-267':names('Kings Beach - (Jct. 267/28 - Stewart Way)|Northstar Rd|Martis Creek|Truckee Airport Rd|Truckee - Jct I-80 (aka - Bypass)'),
 'SR-28':names('Tahoe City (SR28/89 Jct)|Lardin Way (Dollar Hill)|Nevada Stateline')
};
const excluded={
 'SR-88':names('6 MILES EO JACKSON'),
 'SR-89':names('MONITOR PASS|MARKLEEVILLE|WOODFORDS|Hobart Mills|Hobart Mills - ECC only|Little Truckee Summit|Onion Valley - 17 Miles n/o Truckee|Sierraville|Sattley|Sattley (Jct. 89/49)|Calpine|Sierra / Plumas County Line')
};
const routeKeys=Object.keys(included);
const knownCode=/^(?:R-[0-3]|R-1M|HT|RC|ROAD CLOSED|MIN|MAX|TTSD|TS|TTA|TTS|ESC|VM|W)$/;
const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
// The official clock is Pacific local time. Require an unambiguous recent
// instant; don't confuse the status-change time with the record refresh.
export function recordInstant(stamp,now){
 const d=stamp?.recordDate,t=stamp?.recordTime;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(d||'')||!/^\d{2}:\d{2}:\d{2}$/.test(t||''))return null;
 const wall=d+'T'+t,utc=Date.parse(wall+'Z');
 if(!Number.isFinite(utc))return null;
 const valid=[7,8].map(h=>utc+h*3600000).filter(at=>{
  if(at>now+60000||now-at>30*60000)return false;
  const p=Object.fromEntries(formatter.formatToParts(at).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':'+p.second===wall;
 });
 return valid.length===1?valid[0]:null;
}
const arr=x=>Array.isArray(x)?x:[];
const rawClock=s=>s?.recordDate+'T'+s?.recordTime;
const sameIssue=(a,b)=>a?.statusDate===b?.statusDate&&a?.statusTime===b?.statusTime;
const coord=(a,b)=>a!==null&&a!==''&&a!==undefined&&b!==null&&b!==''&&b!==undefined&&Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Number(a)===Number(b);
function rowState(raw,app,now){
 if(!app)return 'missing-app-row';
 const c=raw.cc,l=c.location;
 if(app.route!==l.route||app.name!==l.locationName||app.direction!==l.direction||!coord(l.latitude,app.lat)||!coord(l.longitude,app.lon)||!new RegExp('^https://cwwp2\\.dot\\.ca\\.gov/data/d'+raw.district+'/cc/ccStatusD'+String(raw.district).padStart(2,'0')+'\\.(?:json|txt)$').test(app.source||''))return 'identity-mismatch';
 if(recordInstant(c.recordTimestamp,now)===null||recordInstant(app.recordTime,now)===null)return 'stale-or-unverified-record';
 // Compare the restriction and its issue before classifying clock-only
 // drift. Never retry an actual restriction mismatch as if it were merely
 // a publisher refresh between independent reads.
 if(!knownCode.test(c.statusData?.status||'')||!knownCode.test(app.status||''))return 'unknown-status';
 if(c.statusData.status!==app.status||c.statusData.statusDescription!==app.description||!sameIssue(c.statusData.statusTimestamp,app.issueTime))return 'status-or-issue-mismatch';
 if(rawClock(c.recordTimestamp)!==rawClock(app.recordTime))return 'different-record-time';
 return 'matched-source';
}
export function compareCheckpoints(districtReads,app,now=Date.now()){
 const expected=new Map(),outOfScope=new Set(),unclassified=[],invalid=[],failedDistricts=[],seen=new Set();
 for(const s of SOURCES){
  const value=districtReads.find(r=>r.district===s.district)?.data;
  if(!Array.isArray(value?.data)||!value.data.length){failedDistricts.push(s.district);continue}
  for(const {cc:c} of value.data){
   if(!c||!c.location){invalid.push({district:s.district,reason:'malformed-source-row'});continue}
   if(c.inService!==true&&c.inService!=='true')continue;
   const l=c.location,roster=included[l.route];
   if(!roster)continue;
   const id=String(c.index??''),name=String(l.locationName||'').trim().toLowerCase();
   if(!id||seen.has(id)){invalid.push({district:s.district,id,reason:'duplicate-or-missing-source-id'});continue}
   seen.add(id);
   if(roster.has(name))expected.set(id,{district:s.district,cc:c});
   else if(excluded[l.route]?.has(name))outOfScope.add(id);
   else unclassified.push({id,route:l.route,name:l.locationName});
  }
 }
 const appRows=arr(app?.points),byId=new Map(),duplicates=[];
 for(const p of appRows){const id=String(p?.id??'');if(!id||byId.has(id))duplicates.push(id);else byId.set(id,p)}
 const extras=appRows.filter(p=>!expected.has(String(p?.id??''))).map(p=>({id:p?.id,route:p?.route,name:p?.name,state:outOfScope.has(String(p?.id??''))?'outside-reviewed-corridor':'unclassified-app-row'}));
 // A retrieved app envelope may explicitly report one or both districts
 // unavailable. That is a coverage failure, distinct from a parser silently
 // omitting a row in a successfully acquired district. Never mark either as
 // cleared. Preserve the original publisher/transport evidence in the receipt.
 const appDistricts=arr(app?.districts).map(d=>({district:d.district,unavailable:d.unavailable===true,partial:d.partial===true,rejected:Number.isInteger(d.rejected)?d.rejected:null,count:Number.isInteger(d.count)?d.count:null}));
 const unavailableDistricts=new Set(appDistricts.filter(d=>d.unavailable).map(d=>d.district));
 const partialDistricts=new Set(appDistricts.filter(d=>d.partial).map(d=>d.district));
 const results=[...expected].map(([id,r])=>{
  const a=byId.get(id),c=r.cc;
  return {id,route:c.location.route,name:c.location.locationName,direction:c.location.direction,status:c.statusData?.status??null,recordTime:rawClock(c.recordTimestamp),state:unavailableDistricts.has(r.district)?'app-district-unavailable':rowState(r,a,now)};
 });
 const routeCounts=Object.fromEntries(routeKeys.map(route=>{const rows=results.filter(r=>r.route===route);return [route,{expected:rows.length,matched:rows.filter(r=>r.state==='matched-source').length}]}));
 const retrieved=Date.parse(app?.retrievedAt),appFresh=Number.isFinite(retrieved)&&retrieved<=now+60000&&now-retrieved<=30*60000;
 const verified=appFresh&&routeKeys.every(r=>routeCounts[r].expected>0&&routeCounts[r].matched===routeCounts[r].expected)&&!extras.length&&!duplicates.length&&!unclassified.length&&!invalid.length&&!failedDistricts.length&&!partialDistricts.size;
 return {status:verified?'checkpoint-source-agreement-verified':'checkpoint-source-agreement-incomplete',
  scope:'Independent in-service checkpoint inventory, direction, coordinates, exact record clock, status and issue clock only; no end-to-end route clearance or highway bulletin claim.',
  checkedAt:new Date(now).toISOString(),appRetrievedAt:app?.retrievedAt??null,appFresh,matched:results.filter(r=>r.state==='matched-source').length,total:results.length,routeCounts,failedDistricts,appDistricts,duplicates,invalid,unclassified,extras,
  discrepancies:results.filter(r=>r.state!=='matched-source')};
}
export async function checkLiveCheckpointAgreement({fetcher=fetch,origin=ORIGIN,clock=Date.now}={}){
 async function read(url){try{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),headers:{accept:'application/json','user-agent':`TahoeSignalAudit/1.0 (${PUBLIC_ORIGIN})`}});return r.ok?await r.json():null}catch{return null}}
 const run=async()=>{
  const [app,...data]=await Promise.all([read(origin+'/api/chain-points'),...SOURCES.map(s=>read(s.url))]);
  return compareCheckpoints(SOURCES.map((s,i)=>({district:s.district,data:data[i]})),app,clock());
 };
 const first=await run();
 const clockOnly=first.appFresh&&!first.appDistricts.some(d=>d.partial)&&first.discrepancies.length>0&&first.discrepancies.every(r=>r.state==='different-record-time')&&['failedDistricts','duplicates','invalid','unclassified','extras'].every(k=>!first[k].length);
 // Caltrans republishes many identical records together. If the two reads
 // straddle a refresh, allow exactly one new complete independent comparison,
 // with the original discrepancy retained. Exact record times still required.
 if(!clockOnly)return first;
 const second=await run();return {...second,firstAttempt:first};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkLiveCheckpointAgreement();console.log(JSON.stringify(result));if(result.status!=='checkpoint-source-agreement-verified')process.exitCode=1;
}
