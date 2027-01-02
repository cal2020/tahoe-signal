// Project the already captured Nevada 511 evidence into a bounded public
// monitor receipt. No additional network requests, condition/closure inference,
// source text, or publisher query strings. A public list read is not a current
// segment observation; retained IDs do not contribute to current coverage.
export const NV_MONITOR_ROUTES=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const NV_MONITOR_PRODUCTS={RoadConditions:'restrictions',traffic:'incidents',WeatherStations:'weather',MessageSigns:'signs'};
const NV_MONITOR_STATES={listed:'listed','source-unavailable':'failed','report-invalid':'invalid','provider-suppressed':'suppressed','provider-pause-unverified':'pauseUnverified'};
const NV_MONITOR_COUNT_KEYS=Object.values(NV_MONITOR_STATES);
const nvMonitorCount=(v,max=5000)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
const nvMonitorClock=(v,limit=Infinity)=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=limit?new Date(Date.parse(v)).toISOString():null;
const nvMonitorPauseMinimum=status=>status===451?21600000:status===429?3600000:1800000;
function nvMonitorPause(v,finished){
 if(!v||![401,403,429,451].includes(v.httpStatus))return null;
 const checkedAt=nvMonitorClock(v.checkedAt,finished);if(!checkedAt)return null;
 const retryAt=nvMonitorClock(v.retryAt);
 const source=Object.values(NV_MONITOR_PRODUCTS).includes(v.source)?v.source:v.source==='map'?'map':Object.hasOwn(NV_MONITOR_PRODUCTS,v.name)?NV_MONITOR_PRODUCTS[v.name]:v.name==='MapMarkers'?'map':null;
 return {httpStatus:v.httpStatus,checkedAt,retryAt:retryAt&&Date.parse(retryAt)-Date.parse(checkedAt)>=nvMonitorPauseMinimum(v.httpStatus)?retryAt:null,source};
}
function nvMonitorStorage(v){return ['available','unverified','memory-only'].includes(v)?v:null}
function nvMonitorGroup(v,checked){
 if(!v||typeof v.unavailable!=='boolean')return null;
 const listed=nvMonitorCount(v.listed),current=nvMonitorCount(v.current),retained=nvMonitorCount(v.retained),retainedReported=nvMonitorCount(v.retainedReported);
 return {unavailable:v.unavailable,listed,current:listed!==null&&current!==null&&current<=listed?current:null,
  retained,retainedReported:retained!==null&&retainedReported!==null&&retainedReported<=retained?retainedReported:null,
  missingStretches:nvMonitorCount(v.missingStretches,100),latest:nvMonitorClock(v.latest,checked)};
}
// Normalise only the public shape, including when a legacy/remote monitor is
// used. Missing, unbounded or contradictory fields stay null. This receipt
// explains an incomplete comparison; it cannot change the comparison gate.
export function qualifyNevadaMonitorReceipt(v,finishedAt){
 const finished=Date.parse(finishedAt),checkedAt=nvMonitorClock(v?.checkedAt,finished);
 if(!Number.isFinite(finished)||!checkedAt||!v.products||typeof v.products!=='object')return null;
 const products=Object.fromEntries(Object.values(NV_MONITOR_PRODUCTS).map(name=>{
  const p=v.products[name];if(!p||typeof p!=='object')return [name,null];
  const checked=nvMonitorClock(p.checkedAt,finished),total=nvMonitorCount(p.checks,100);
  const values=Object.fromEntries(NV_MONITOR_COUNT_KEYS.map(k=>[k,nvMonitorCount(p[k],100)]));
  if(!checked||total===null||total<1||Object.values(values).some(n=>n===null)||Object.values(values).reduce((a,b)=>a+b,0)!==total)return [name,null];
  return [name,{checkedAt:checked,checks:total,...values}];
 }));
 return {checkedAt,accessBlocked:nvMonitorPause(v.accessBlocked,finished),pauseStorage:nvMonitorStorage(v.pauseStorage),requests:nvMonitorCount(v.requests),products,
  groups:Object.fromEntries(NV_MONITOR_ROUTES.map(route=>[route,nvMonitorGroup(v.groups?.[route],Date.parse(checkedAt))]))};
}
export function nevadaMonitorReceipt(coverage,finishedAt){
 const e=coverage?.nevadaEvidence,l=e?.publicLists,finished=Date.parse(finishedAt),checkedAt=nvMonitorClock(coverage?.nevadaAt,finished);
 if(!Number.isFinite(finished)||!checkedAt||!l||!Array.isArray(l.checks)||l.checks.length>100)return null;
 const products={};
 for(const [name,key] of Object.entries(NV_MONITOR_PRODUCTS)){
  const rows=l.checks.filter(c=>c?.name===name);
  if(!rows.length)continue;
  if(rows.some(c=>!Object.hasOwn(NV_MONITOR_STATES,c.state)||!nvMonitorClock(c.checkedAt,finished)))continue;
  const p={checkedAt:rows.map(c=>nvMonitorClock(c.checkedAt,finished)).sort().at(-1),checks:rows.length,...Object.fromEntries(NV_MONITOR_COUNT_KEYS.map(k=>[k,0]))};
  for(const c of rows)p[NV_MONITOR_STATES[c.state]]++;
  products[key]=p;
 }
 const groups=Object.fromEntries(NV_MONITOR_ROUTES.map(route=>{
  const r=e.roads?.[route],i=r?.inventory;
  return [route,r?{unavailable:r.unavailable,listed:i?.listed,current:i?.listedCurrent,retained:i?.retained,retainedReported:i?.retainedReported,missingStretches:Array.isArray(r.missingStretches)?r.missingStretches.length:null,latest:r.latest}:null];
 }));
 const requests=l.checks.every(c=>nvMonitorCount(c?.requests,5000)!==null)&&l.checks.reduce((n,c)=>n+c.requests,0)===l.requests?l.requests:null;
 return qualifyNevadaMonitorReceipt({checkedAt,accessBlocked:l.accessBlocked,pauseStorage:l.pauseStorage,requests,products,groups},finishedAt);
}
