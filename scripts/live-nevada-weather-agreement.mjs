import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Separate verification of the official roadside weather listing.  A matching
// station report is neither a verified pavement reading nor a road clearance.
import {nevadaAuditReader} from './nevada-audit-reader.mjs';
import {pathToFileURL} from 'node:url';
import {nvClock} from './live-nevada-agreement.mjs';
const ORIGIN=PUBLIC_ORIGIN;
const groups={
 'I-80':['I-80 Gold Ranch','I-80 Gold Ranch NI'],
 'US-50':['US-50 Spooner Summit','US-50 Glenbrook','US-50 Cave Rock','US-50 Zephyr Cove','US-50 Kahle Drive','US-50 Spooner/Carson','US-50 Spooner Summit NI','US-50 Spooner/Carson NI','US-50 Spooner/Carson SW'],
 'SR-431':['SR-431 Incline Village','SR-431 Diamond Peak','SR-431 Mt Rose Dugway','SR-431 Bulls Eye','SR-431 Incline NI','SR-431 Mt Rose Summit'],
 'SR-207':['SR-207 Kingsbury'],
 'SR-28':['SR-28 Crystal Bay','SR-28 Sand Harbor','SR-28 Secret Creek','SR-28 Sand Harbor NI','SR-28 Secret Creek NI','SR28 Crystal Bay NI'],
 'I-580':['I-580 S. Virginia','I-580 Washoe Valley','US-395/US-50','US-395 Airport Rd','I-580 Reno Yard','I-580 Arrowhead','I-580 Galena Creek','I-580 Browns Creek','I-580 Galena Creek NI','I-580 Browns Creek NI','I-580 Washoe Valley NEW'],
 'SR-88':[]
};
const byName=new Map(Object.entries(groups).flatMap(([route,names])=>names.map(name=>[name,route])));
// Reno dispatch region extends far east of the relevant travel corridor.
// New station names on these roads require review rather than being ignored.
const outside=new Set(['I-80 Toulon','I-80 Toulon Remote','I-80 Humboldt House','I-80 Sparks Blvd','I-80 Tracy Clark','I-80 Lovelock','I-80 Nightingale','I-80 and Derby Dam','I80 EB W of Lockwood','US-50 Sand Springs Smt','US-50 Silver Springs','US-50 West of Shekler']);
const text=x=>typeof x==='string'?x.replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim().slice(0,450):'';
const number=(x,pattern,min,max)=>{const m=pattern.exec(x??'');return m&&+m[1]>=min&&+m[1]<=max?+m[1]:null};
const near=(t,now,minutes)=>!!t&&Date.parse(t)<=now&&now-Date.parse(t)<=minutes*60000;
const hasSurface=x=>typeof x==='number'&&Number.isFinite(x)||typeof x==='string'&&/^-?\d+(?:\.\d+)?$/.test(x);
const arr=x=>Array.isArray(x)?x:[];
export function compareNevadaWeather(source,app,now=Date.now()){
 const issues=[],results=[],seen=new Set(),matchedGroups={};
 if(!Array.isArray(source)||!app)return {status:'nevada-weather-listing-incomplete',checkedAt:new Date(now).toISOString(),issues:['Official listing or app unavailable'],total:null,matched:null,current:null,unverifiedSurfaceFields:null,groupCounts:Object.fromEntries(Object.keys(groups).map(route=>[route,{listed:null,matched:null,current:null,unverifiedSurfaceFields:null,coverageState:'source-unavailable'}])),listingAgreement:null,coverageComplete:false};
 const at=Date.parse(app.retrievedAt);
 if(!near(app.retrievedAt,now,15))issues.push('App receipt unavailable or expired');
 // Use app receipt to compare its observation-age decision, never the time
 // of the independent poll to retroactively change the app's decision.
 const basis=Number.isFinite(at)?at:now;
 const expected=new Map();
 for(const raw of source){
  if(raw.state!=='Nevada'||raw.region!=='Reno'||raw.source!=='NV-ATMS-RWIS')continue;
  const name=text(raw.name),route=byName.get(name)||(/^(?:SR|NV)[ -]?88\s+\S/i.test(name)?'SR-88':null),id=String(raw.DT_RowId);
  if(!route){if(/^(?:I-?80\b|US-50\b|SR-?28\b|SR-431\b|SR-207\b|I-580\b|(?:SR|NV)[ -]?88\b)/i.test(name)&&!outside.has(name))issues.push('Unreviewed corridor station '+name);continue}
  if(expected.has(id)){issues.push('Duplicate official station '+id);continue}
  const station={id,route,name,observedAt:nvClock(raw.lastUpdated),sourceStatus:text(raw.status)||'Not reported',airF:number(raw.airTemperature,/^(-?\d+(?:\.\d+)?)\s*°F$/,-80,130),gustMph:number(raw.windGust,/^(\d+(?:\.\d+)?)\s*mph$/,0,220),precipitation:/^(?:unknown|n\/a|not reported|none available)$/i.test(raw.precipitation)?null:text(raw.precipitation)||null,surfaceFieldUnverified:hasSurface(raw.surfaceTemperature)};
  station.stale=!!raw.stale||station.sourceStatus!=='Ok'||!near(station.observedAt,basis,30)||station.airF===null&&station.gustMph===null&&!station.precipitation;
  expected.set(id,station);
 }
 const reportedGroups=[...arr(app.groups),app.approach88].filter(Boolean);
 if(reportedGroups.length!==Object.keys(groups).length||reportedGroups.some(g=>!Object.hasOwn(groups,g.route)))issues.push('Unexpected or duplicate app road groups');
 for(const route of Object.keys(groups)){
  const matches=reportedGroups.filter(g=>g.route===route),group=matches.length===1?matches[0]:null,rows=arr(group?.stations),fromSource=[...expected.values()].filter(s=>s.route===route),count={listed:fromSource.length,matched:0,current:fromSource.filter(s=>!s.stale).length,unverifiedSurfaceFields:fromSource.filter(s=>s.surfaceFieldUnverified).length};
  for(const r of rows){
   const e=expected.get(r.id),mismatch=[];
   if(seen.has(r.id))mismatch.push('duplicate app station');
   if(!e||e.route!==route)mismatch.push('not an independently scoped listing');
   else for(const k of ['name','observedAt','sourceStatus','airF','gustMph','precipitation','stale','surfaceFieldUnverified'])if(r[k]!==e[k])mismatch.push(k);
   if(['surfaceTemperature','surfaceF','roadSurface','traction','condition'].some(k=>k in r))mismatch.push('unverified surface or traction exposed');
   seen.add(r.id);if(!mismatch.length)count.matched++;
   results.push({id:r.id,route,name:r.name,state:mismatch.length?'discrepant':'matched-source',mismatch,observedAt:r.observedAt,stale:r.stale});
  }
  for(const e of fromSource)if(!seen.has(e.id))results.push({id:e.id,route,name:e.name,state:'missing-app-row'});
  const c=group?.weatherCoverage;
  if(!group||!c||c.unavailable!==false||c.total!==count.listed||c.current!==count.current||c.unverifiedSurfaceFields!==count.unverifiedSurfaceFields||count.matched!==count.listed)issues.push(route+' station listing/coverage incomplete');
  count.coverageState=!count.listed?'no-stations-listed':!count.current?'no-current-reports':'current-reports-listed';
  matchedGroups[route]=count;
 }
 const total=expected.size,current=[...expected.values()].filter(s=>!s.stale).length,unverifiedSurfaceFields=[...expected.values()].filter(s=>s.surfaceFieldUnverified).length,c=app.coverage?.weather;
 if(!c||c.unavailable!==false||c.total!==total||c.current!==current||c.unverifiedSurfaceFields!==unverifiedSurfaceFields)issues.push('Global coverage mismatch');
 const listingAgreement=!issues.length&&results.every(r=>r.state==='matched-source');
 const coverageComplete=Object.values(matchedGroups).every(c=>c.listed>0);
 for(const [route,c] of Object.entries(matchedGroups))if(!c.listed)issues.push(route+' has no station reports in the official inventory');
 return {status:listingAgreement&&coverageComplete?'nevada-weather-listing-verified':'nevada-weather-listing-incomplete',listingAgreement,coverageComplete,checkedAt:new Date(now).toISOString(),scope:'Exact publisher station reports, air/gust/precipitation, dates, status and omission of unverified surface fields; NI reports may share instruments. No pavement/traction/clearance verification.',total,current,unverifiedSurfaceFields,matched:results.filter(r=>r.state==='matched-source').length,groupCounts:matchedGroups,issues,results};
}
export async function checkLiveNevadaWeatherAgreement({fetcher=fetch,origin=ORIGIN,clock=Date.now,session}={}){
 const {read,official,failures,blocked,publicRequests}=nevadaAuditReader(fetcher,session);
 const [stations,app]=await Promise.all([official('WeatherStations',''),read(origin+'/api/nevada-roads')]);
 const comparison=compareNevadaWeather(stations.rows,app,clock());
 if(stations.rows===null)Object.assign(comparison,{total:null,current:null,matched:null,unverifiedSurfaceFields:null});
 return {...comparison,sourceInventoryComplete:stations.rows!==null,failures,publicListRequests:publicRequests(),accessBlocked:blocked(),sourceHost:stations.host,samePublisher:true};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await checkLiveNevadaWeatherAgreement();console.log(JSON.stringify(r));if(r.status!=='nevada-weather-listing-verified')process.exitCode=1;
}
