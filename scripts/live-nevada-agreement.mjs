import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independent source comparison of Nevada 511 road segment listings and
// explicit, all-lane mainline closure notices. Do not import app parsers.
import {nevadaAuditReader} from './nevada-audit-reader.mjs';
// Agreement with stale agency reports is NOT evidence of current passage.
import {pathToFileURL} from 'node:url';

const ORIGIN=PUBLIC_ORIGIN;
const routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
// Reviewed against the Dec 31 official Reno road-condition listing. The
// Keystone–McCarran row straddles Reno; keep the source's undivided extent.
const inventory={
 'I-80':new Set([79278,79453,79454,79466,79467]),
 'US-50':new Set([79292,79293,79294,79295,79296,79297]),
 'I-580':new Set([79455,79456,79487,79536]),
 'SR-88':new Set([79546])
};
const excluded=new Set([79239,79241,79242,79243,79283,79284,79285,79286,79287,79288,79291,79306,79307,79308,79451,79462,79463,79464,79471,79537,79547,79548,79549,79569,79570,79571,79572,79573,79586,79587,79589,79593,79594]);
// Nevada 511 replaces IDs as a storm evolves. For verified corridor endpoint
// pairs, classify by the exact roadway and normalized label rather than a
// newly allocated row ID. Unknown pairs still require review.
const reviewedCorridorPairs=new Map([
 ['I-580|From Eastlake Blvd to US-395-ALT','I-580'],
 ['I-580|From US-395-ALT to SR-431 (Mt. Rose Hwy)','I-580'],
 ['I-580|From SR-431 (Mt. Rose Hwy) to I-80','I-580'],
 ['I-580|From US-395 to Eastlake Blvd','I-580'],
 ['I-80|From California border to Mile Marker WA-5 (Boomtown Casino)','I-80'],
 ['I-80|From Mile Marker WA-5 (Boomtown Casino) to Mogul, Nevada (Exit 7)','I-80'],
 ['I-80|From Mogul, Nevada (Exit 7) to Robb Dr (Exit 9)','I-80'],
 ['I-80|From Robb Dr (Exit 9) to Keystone Ave (Exit 12)','I-80'],
 ['I-80|From Keystone Ave (Exit 12) to McCarran Blvd East (Exit 19)','I-80'],
 // Beyond the Reno corridor endpoint: still official road conditions but
 // not westbound Reno/Tahoe corridor coverage.
 ['I-80|From McCarran Blvd East (Exit 19) to Mustang (Exit 23)',null],
 ['I-80|From Mustang (Exit 23) to SR-439 (USA Pkwy)',null],
 ['I-80|From SR-439 (USA Pkwy) to Wadsworth (Exit 43)',null],
 ['I-80|From Wadsworth (Exit 43) to Nevada Pacific Pkwy (Exit 50)',null],
 ['I-80|From Nevada Pacific Pkwy (Exit 50) to US-95/Trinity Junction (Exit 83)',null],
 ['I-80|From US-95/Trinity Junction (Exit 83) to East Lovelock (Exit 107)',null],
 // Reviewed west US-50 and SR-88 approach identities after the
 // subsequent 1:52 PM PT refresh.
 ['US-50|From California border to Glenbrook, Nevada','US-50'],
 ['US-50|From Glenbrook, Nevada to SR-28','US-50'],
 ['US-50|From SR-28 to Carson City line','US-50'],
 ['US-50|From Carson City line to Mile Marker CC-1','US-50'],
 ['US-50|From Mile Marker CC-1 to Mile Marker CC-6','US-50'],
 ['US-50|From Mile Marker CC-6 to US-395','US-50'],
 ['SR-88|From California border to US-395','SR-88'],
 // US-395 south of Carson / north of Reno and US-50 east of Carson:
 // not the Tahoe approaches represented by the seven audit groups.
 ['US-395|From California boarder to Mile Marker 4-DO',null],
 ['US-395|From Mile Marker 4-DO to Mile Marker 14-DO (near Carter Springs, Nevada)',null],
 ['US-395|From Mile Marker 14-DO (near Carter Springs, Nevada) to Mile Marker 16-DO (near Ruhenstoth, Nevada)',null],
 ['US-395|From Mile Marker 16-DO (near Ruhenstoth, Nevada) to SR-88',null],
 ['US-395|From Mile Marker 29-DO (near Stephanie Way) to Mile Marker 29.5-DO',null],
 ['US-395|From Mile Marker 29.5-DO to Mile Marker 31.25-DO (near Sunridge Dr)',null],
 ['US-395|From Mile Marker 31.25-DO (near Sunridge Dr) to US-50',null],
 ['US-395|From SR-88 to Mile Marker 29-DO (near Stephanie Way)',null],
 ['US-395|From N Red Rock Rd to California border',null],
 ['US-395|From I-80 to N Red Rock Rd',null],
 ['US-50|From I-580 to Arrowhead Dr',null],
 ['US-50|From Arrowhead Dr to SR-341 (Geiger Grade Rd))',null],
 ['US-50|From SR-341 (Geiger Grade Rd) to River St (Dayton, Nevada)',null],
 ['US-50|From River St (Dayton, Nevada) to Flowery Ave (Dayton, Nevada)',null],
 ['US-50|From Fallon, Nevada to SR-839',null],
 ['US-50|From Flowery Ave (Dayton, Nevada) to Chaves Rd (Dayton, Nevada)',null],
 ['US-50|From Chaves Rd (Dayton, Nevada) to Break-A-Heart Rd (Stagecoach, Nevada)',null],
 ['US-50|From Break-A-Heart Rd (Stagecoach, Nevada) to US-95-ALT',null],
 ['US-50|From US-95-ALT to US-50-ALT',null],
 ['US-50|From US-50-ALT to Coleman Rd (Fallon, Nevada)',null],
 ['US-50|From Coleman Rd (Fallon, Nevada) to Sherman St (Fallon, Nevada)',null],
 ['US-50|Sherman St (Fallon, Nevada) to Sand Mountain',null],
 // Previously reviewed east-of-Fallon geography persists even when the
 // publisher reallocates IDs. Only these exact endpoint pairs are excluded.
 ['US-50|From Sand Mountain to SR-839',null],
 ['US-50|From SR-839 to SR-121',null],
 ['US-50|From SR-121 to Mile Marker CH-77',null],
 ['US-50|From Mile Marker CH-77 to Mile Marker CH-98',null],
 ['US-50|From Mile Marker CH-98 to Lander County Line',null],
]);
const arr=x=>Array.isArray(x)?x:[];
const clean=x=>typeof x==='string'?x.replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim():'';
const clockFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function nvClock(s){
 const m=String(s||'').match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4}),\s*(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
 if(!m||+m[4]<1||+m[4]>12)return null;
 const year=m[3].length===2?'20'+m[3]:m[3],pad=n=>String(n).padStart(2,'0'),wall=year+'-'+pad(m[1])+'-'+pad(m[2])+'T'+pad(+m[4]%12+(m[6].toUpperCase()==='PM'?12:0))+':'+m[5];
 const utc=Date.parse(wall+':00Z');if(!Number.isFinite(utc))return null;
 const options=[7,8].map(h=>utc+h*3600000).filter(t=>{
  const p=Object.fromEntries(clockFormat.formatToParts(t).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute===wall;
 });
 return options.length===1?new Date(options[0]).toISOString():null;
}
function recent(t,now,minutes){return !!t&&Date.parse(t)<=now+300000&&now-Date.parse(t)<=minutes*60000}
const reportedCondition=s=>!!s&&!/^(?:no report|unknown|unavailable)$/i.test(s);
function segmentGapReasons(r,status,at,now){
 const result=[];
 if(!at)result.push('missing-or-ambiguous-source-clock');
 else if(Date.parse(at)>now)result.push('future-source-clock');
 else if(now-Date.parse(at)>30*60000)result.push('expired-source-clock');
 if(r.stale===true)result.push('publisher-marked-stale');
 if(!reportedCondition(status))result.push('condition-unreported');
 return result;
}
function segmentScope(r){
 if(r.area!=='Reno')return null;
 const route=String(r.roadway||'').split(' ')[0];
 if(['SR-431','SR-207','SR-28'].includes(route))return route;
 if(!['I-80','I-580','US-395','US-50','SR-88'].includes(route))return null;
 const pair=route+'|'+clean(r.description);
 if(reviewedCorridorPairs.has(pair))return reviewedCorridorPairs.get(pair);
 // The supplemental Kirkwood approach has one reviewed exact published
 // extent. Reusing an old identifier never confirms a changed extent.
 if(route==='SR-88')return 'review';
 const id=Number(r.id??r.DT_RowId);
 for(const [key,roster] of Object.entries(inventory))if(roster.has(id))return key;
 return excluded.has(id)?null:'review';
}
const allLanes=/\ball (?:\d+ )?(?:travel )?lanes (?:are )?(?:blocked|closed)\b/i;
function closureScope(r){
 if(r.region!=='Reno'||r.state!=='Nevada'||r.showOnMap===false)return null;
 if(r.isFullClosure!==true&&!allLanes.test(clean(r.laneDescription)))return null;
 const place=clean(r.locationDescription),lane=clean(r.laneDescription),route=String(r.roadwayName||'').replace(/^NV-/,'SR-');
 if(/\b(?:ramps?|connectors?|offramps?|onramps?)\b/i.test(place+' '+lane))return null;
 if(!allLanes.test(lane)&&/\b(?:shoulder|(?:one|two|left|right|center|\d+) [^.;]*lanes? (?:closed|blocked)|reopened|cleared)\b/i.test(lane))return null;
 if(!allLanes.test(lane)&&/\b(?:closed|blocked) to (?:[a-z -]*vehicles?|trucks?|trailers?)\b/i.test(lane+' '+clean(r.description)))return null;
 if(['SR-431','SR-207','SR-28','SR-88','I-580'].includes(route))return route;
 if(route==='I-80'){
  if(/Wadsworth|Fernley|Sparks|Mustang|Lovelock|USA Pkwy/i.test(place))return null;
  if(/California|CA state|Verdi|Gold Ranch|Boomtown|Cabela|Mogul|Robb|McCarran|Keystone|Virginia St|Wells Ave|Reno|I-580|US-395|4th St|Exit (?:[1-9]|1[0-5])\b/i.test(place))return route;
 }
 if(route==='US-50'){
  if(/Dayton|Fallon|Stagecoach|Silver Springs|Arrowhead|SR-341|US-95/i.test(place))return null;
  if(/Tahoe|Stateline|Kingsbury|Zephyr|Glenbrook|Spooner|Cave Rock|Kahle|Carson City|Carson St|SR-28|SR-207|US-395|California border|CC-[1-6]\b/i.test(place))return route;
 }
 if(route==='US-395'&&/Washoe Valley|Eastlake|Damonte|Bowers Mansion|Virginia|Mt\.? Rose|Steamboat|Neil|Meadowood|Moana|Plumb|Mill St|Carson City|Fairview|I-580/i.test(place))return 'I-580';
 return ['I-80','US-50','US-395'].includes(route)?'review':null;
}
export function compareNevada(segments,traffic,app,now=Date.now()){
 const groups=[...arr(app?.groups),app?.approach88].filter(Boolean),byRoute=new Map(),issues=[],segmentResults=[],closureResults=[],expectedS=new Set(),expectedC=new Set();
 for(const g of groups){if(byRoute.has(g.route))issues.push('duplicate app group '+g.route);byRoute.set(g.route,g)}
 if(!Array.isArray(segments))issues.push('official road-condition list unavailable');
 if(!Array.isArray(traffic))issues.push('official traffic list unavailable');
 for(const route of routes){const g=byRoute.get(route);if(!g||g.unavailable||!arr(g.segments).length)issues.push('missing or unavailable app group '+route);if(!g||!recent(g.incidentsAt,now,15)||!Array.isArray(g.incidents))issues.push('app traffic list unavailable '+route);else if(g.incidentInventoryRejected>0)issues.push('app traffic inventory incomplete '+route+' ('+g.incidentInventoryRejected+' unclassified rows)')}
 for(const r of arr(segments)){
  const route=segmentScope(r),id=String(r.id??r.DT_RowId);
  if(!route)continue;
  if(route==='review'){issues.push('unclassified official segment '+id+' '+clean(r.description));continue}
  if(expectedS.has(id)){issues.push('duplicate official segment '+id);continue}expectedS.add(id);
  const matches=arr(byRoute.get(route)?.segments).filter(s=>s.id===id&&!s.missingFromLatest),s=matches[0],at=nvClock(r.lastUpdated);
  const status=clean(r.primaryCondition)||'No Report',secondary=arr(r.secondaryConditions).map(clean).sort(),stale=r.stale===true||!recent(at,now,30);
  const matchesFacts=s&&s.roadway===r.roadway&&s.segment===clean(r.description)&&clean(s.direction)===clean(r.direction??r.travelDirection)&&s.status===status&&JSON.stringify(arr(s.secondary).slice().sort())===JSON.stringify(secondary)&&s.observedAt===at&&s.stale===stale;
  const state=matches.length!==1?'missing-or-duplicate-app-row':!matchesFacts?'different-listing-or-clock':!at?'unverified-source-clock':'matched-source';
  const gapReasons=segmentGapReasons(r,status,at,now);
  segmentResults.push({id,route,segment:clean(r.description),direction:clean(r.direction??r.travelDirection)||null,sourceAt:at,sourceStatus:status,current:gapReasons.length===0,gapReasons,state});
 }
 if(Array.isArray(segments))for(const g of groups)for(const s of arr(g.segments))if(!expectedS.has(s.id)&&!s.missingFromLatest)issues.push('extra app segment '+g.route+' '+s.id);
 for(const r of arr(traffic)){
  const route=closureScope(r),id=String(r.id??r.DT_RowId),starts=nvClock(r.startDate),ends=nvClock(r.endDate),at=nvClock(r.lastUpdated);
  if(ends&&Date.parse(ends)<=now)continue;
  // Do not silently exclude an unidentified highway closure from the
  // independent numerator. The full-closure comparison is narrower than
  // all incident coverage, even when every classified row agrees.
  const highway=clean(r.roadwayName).replace(/^NV-/,'SR-');
  if(r.showOnMap!==false&&r.region==='Reno'&&r.state==='Nevada'&&(routes.includes(highway)||highway==='US-395')&&(!/^\d+$/.test(id)||!clean(r.locationDescription)||!clean(r.layerName))){
   issues.push('unclassified official traffic row '+highway);continue;
  }
  if(!route)continue;
  const scheduled=!!starts&&Date.parse(starts)>now;
  if(scheduled&&Date.parse(starts)>now+72*3600000)continue;
  if(route==='review'){issues.push('unclassified full-closure scope '+id+' '+clean(r.locationDescription));continue}
  if(expectedC.has(id)){issues.push('duplicate official closure '+id);continue}expectedC.add(id);
  const matches=arr(byRoute.get(route)?.incidents).filter(i=>i.id===id),i=matches[0];
  const recurrence=clean(r.recurrenceDescription),stale=r.stale===true||!recent(at,now,30)||!!r.startDate&&!starts||!!r.endDate&&!ends||!!recurrence&&!/^Mon, Tue, Wed, Thu, Fri, Sat, Sun:\s*Active all day$/i.test(recurrence);
  const publicDetails=clean(r.comment)+' '+(clean(r.description).split(/Public Details:/i)[1]||'');
  const vehicleConflict=/\b(?:closed|blocked) to (?:all )?(?:trucks?|commercial vehicles?|high[- ]profile vehicles?|tractors?|trailers?|vehicles? (?:over \d|towing|with trailers)|rvs?)\b/i.test(publicDetails)&&!allLanes.test(publicDetails);
  const matched=i&&i.fullClosure===true&&(!vehicleConflict||i.vehicleScopeConflict===true&&i.passageUnverified===true&&i.laneConflict===true)&&i.location===clean(r.locationDescription)&&i.direction===(clean(r.direction)||'Unknown')&&i.lanes===clean(r.laneDescription)&&i.observedAt===at&&i.starts===starts&&i.ends===ends&&!!i.scheduled===scheduled&&i.stale===stale&&i.source==='https://www.nvroads.com/map#'+r.layerName+'-'+id;
  closureResults.push({id,route,location:clean(r.locationDescription),sourceAt:at,starts,ends,scheduled,sourceFresh:!stale,vehicleScopeConflict:vehicleConflict,state:matches.length!==1?'missing-or-duplicate-app-closure':!matched?'closure-or-clock-mismatch':'matched-source'});
 }
 if(Array.isArray(traffic))for(const g of groups)for(const i of arr(g.incidents))if(i.fullClosure&&!expectedC.has(i.id))issues.push('extra or unresolved app full closure '+g.route+' '+i.id);
 const sourceAvailable=Array.isArray(segments),trafficAvailable=Array.isArray(traffic);
 const groupCounts=Object.fromEntries(routes.map(route=>{const r=segmentResults.filter(s=>s.route===route);return [route,sourceAvailable?{listed:r.length,matched:r.filter(s=>s.state==='matched-source').length,current:r.filter(s=>s.current).length}:{listed:null,matched:null,current:null}]}));
 const inventoryCoverage={},appClock=Date.parse(app?.retrievedAt),validAppClock=Number.isFinite(appClock)&&appClock<=now+300000;
 for(const g of groups){
  const rows=arr(g.segments),retained=rows.filter(s=>s.missingFromLatest),listed=rows.filter(s=>!s.missingFromLatest),reported=s=>reportedCondition(s.status);
  // Recount the app's own displayed inventory at its receipt time. The
  // independent source denominator is a separate observation, not zero
  // when the provider refuses access or returns an incomplete page.
  const appCounts={listed:listed.length,listedCurrent:validAppClock?listed.filter(s=>{
   const at=Date.parse(s.observedAt);return !s.stale&&s.sourceStale!==true&&!s.sourceConflict&&!s.scopeConflict&&!s.supersededBy&&Number.isFinite(at)&&at<=appClock&&appClock-at<=30*60000&&reported(s);
  }).length:null,retained:retained.length,retainedReported:retained.filter(reported).length};
  const appAccountingMatched=g.inventoryCoverage&&validAppClock?Object.entries(appCounts).every(([k,v])=>g.inventoryCoverage[k]===v):null;
  const expected={listed:groupCounts[g.route]?.listed??null,listedCurrent:sourceAvailable&&validAppClock?segmentResults.filter(s=>s.route===g.route&&s.sourceAt&&Date.parse(s.sourceAt)<=appClock&&appClock-Date.parse(s.sourceAt)<=30*60000&&reportedCondition(s.sourceStatus)&&!s.gapReasons.includes('publisher-marked-stale')).length:null,retained:retained.length,retainedReported:retained.filter(reported).length};
  const matches=sourceAvailable&&appAccountingMatched!==null?appAccountingMatched&&appCounts.listed===expected.listed&&appCounts.listedCurrent===expected.listedCurrent:null;
  inventoryCoverage[g.route]={...expected,matched:matches,appCounts,appAccountingMatched,sourceState:sourceAvailable?'available':'unavailable',sourceComparedAt:validAppClock?app.retrievedAt:null};
  if(appAccountingMatched===false||matches===false)issues.push('Latest listing/retained inventory mismatch '+g.route);
 }
 const verified=sourceAvailable&&trafficAvailable&&recent(app?.retrievedAt,now,15)&&!issues.length&&routes.every(r=>groupCounts[r].listed>0&&groupCounts[r].matched===groupCounts[r].listed)&&closureResults.every(r=>r.state==='matched-source');
 return {status:verified?'nevada-listing-agreement-verified':'nevada-listing-agreement-incomplete',scope:'Direct official listing values and explicit full-closure start/end only. Current counts reflect publisher clocks and reported condition; nonCurrentSegments identifies each gap even when listing agreement passes. Stale or missing observations remain unknown; no proof of clearance.',checkedAt:new Date(now).toISOString(),appRetrievedAt:app?.retrievedAt??null,groupCounts,inventoryCoverage,segmentsMatched:sourceAvailable?segmentResults.filter(s=>s.state==='matched-source').length:null,segmentsTotal:sourceAvailable?segmentResults.length:null,closuresMatched:trafficAvailable?closureResults.filter(s=>s.state==='matched-source').length:null,closuresTotal:trafficAvailable?closureResults.length:null,closures:closureResults,issues,segmentDiscrepancies:segmentResults.filter(s=>s.state!=='matched-source'),nonCurrentSegments:Array.isArray(segments)?segmentResults.filter(s=>!s.current):null};
}
export async function checkLiveNevadaAgreement({fetcher=fetch,origin=ORIGIN,clock=Date.now,session}={}){
 const {read,official,failures,blocked,publicRequests}=nevadaAuditReader(fetcher,session);
 const [segments,traffic,app]=await Promise.all([official('RoadConditions','Reno'),official('traffic',''),read(origin+'/api/nevada-roads')]);
 const comparison=compareNevada(segments.rows,traffic.rows,app,clock());
 if(routes.some(r=>comparison.inventoryCoverage[r]?.appAccountingMatched!==true)){
  comparison.issues.push('App inventory accounting unverified');comparison.status='nevada-listing-agreement-incomplete';
 }
 if(segments.rows===null)comparison.issues.push('Independent latest inventory comparison unavailable');
 else if(routes.some(r=>comparison.inventoryCoverage[r]?.matched!==true)){
  comparison.issues.push('Latest listing/retained inventory accounting unverified');comparison.status='nevada-listing-agreement-incomplete';
 }
 return {...comparison,sourceInventoryComplete:{segments:segments.rows!==null,traffic:traffic.rows!==null},failures,publicListRequests:publicRequests(),accessBlocked:blocked(),officialHosts:{segments:segments.host,traffic:traffic.host,samePublisher:true}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkLiveNevadaAgreement();console.log(JSON.stringify(result));if(result.status!=='nevada-listing-agreement-verified')process.exitCode=1;
}
