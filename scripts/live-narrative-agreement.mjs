import {pathToFileURL} from 'node:url';
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independent comparison of the six *nearby* daily-text grids. Do not reuse
// the Worker parser or convert this evidence to measured resort snowfall.
const roster={kirkwood:['STO',94,63],heavenly:['REV',36,80],northstar:['REV',30,98],alpine:['REV',28,92],palisades:['STO',88,87],rose:['REV',41,97]};
const fields=['name','temperature','temperatureUnit','windSpeed','windDirection','shortForecast','detailedForecast'];
const stamp=t=>Date.parse(t);
const sameTime=(a,b)=>Number.isFinite(stamp(a))&&stamp(a)===stamp(b);
const samePeriod=(a,b)=>sameTime(a.startTime,b.startTime)&&sameTime(a.endTime,b.endTime)&&fields.every(k=>a[k]===b[k]);
const overlap=(a,b)=>stamp(a.startTime)<stamp(b.endTime)&&stamp(b.startTime)<stamp(a.endTime);
export function compareNarrative(id,report,raw,checkedAt){
 const cell=roster[id],source=`https://api.weather.gov/gridpoints/${cell[0]}/${cell[1]},${cell[2]}/forecast`;
 const p=raw?.properties,basis=report?.unavailable?(report?.partialForecast||report?.priorForecast):report;
 const row={id,source,appStatus:report?.forecastRead,appIssue:basis?.issuedAt,appGeneration:basis?.generatedAt||basis?.savedGenerationAt,appCheckedAt:report?.checkedAt,officialIssue:p?.updateTime,officialGeneration:p?.generatedAt};
 if(!p||!basis||!Array.isArray(p.periods)||!Array.isArray(basis.periods))return {...row,state:'source-unavailable'};
 const elevation=p.elevation?.unitCode==='wmoUnit:m'?Math.round(p.elevation.value/.3048):p.elevation?.unitCode==='wmoUnit:ft'?Math.round(p.elevation.value):null;
 const exact=report.forecastSource===source&&[report.office,report.x,report.y].every((v,i)=>v===cell[i])&&elevation>0&&elevation===basis.gridElevationFt&&
  !['gridId','gridX','gridY'].some((k,i)=>p[k]!=null&&p[k]!==cell[i]);
 if(!exact)return {...row,state:'target-unverified'};
 if(!sameTime(p.updateTime,basis.issuedAt))return {...row,state:'different-issue'};
 const clock=stamp(checkedAt),a=basis.periods.filter(r=>stamp(r.endTime)>clock),b=p.periods.filter(r=>stamp(r.endTime)>clock);
 const matched=a.filter(r=>{const c=b.filter(q=>overlap(r,q));return c.length===1&&samePeriod(r,c[0])}).length;
 const allMatch=matched===a.length&&a.length>0,partial=!!report.partialForecast;
 const validPartial=partial&&report.unavailable&&basis.state==='matched-future-periods-only'&&sameTime(basis.checkedAt,report.checkedAt)&&clock-stamp(basis.issuedAt)<=12*3600000&&stamp(basis.issuedAt)<=clock&&a.every(r=>stamp(r.startTime)>=clock);
 const state=validPartial&&allMatch?'matched-future-subset':allMatch&&a.length===b.length?(report.unavailable?'saved-reference-matched':'live-source-matched'):'window-or-content-differs';
 return {...row,elevationFt:elevation,matched,appPeriods:a.length,officialPeriods:b.length,state};
}
export async function checkLiveNarrativeAgreement(fetcher=fetch){
 const read=async url=>{const r=await fetcher(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(25000),headers:{'User-Agent':'Ridgepop evidence review','Accept':'application/geo+json, application/json','Cache-Control':'no-cache'}});if(!r.ok)throw Error('HTTP '+r.status);return r.json()};
 const app=await read(PUBLIC_ORIGIN+'/api/mountain-forecast'),version=await read(PUBLIC_ORIGIN+'/api/version');
 const rows=await Promise.all(Object.entries(roster).map(async([id,[office,x,y]])=>{let raw;try{raw=await read(`https://api.weather.gov/gridpoints/${office}/${x},${y}/forecast`)}catch{}return compareNarrative(id,app.reports?.find(r=>r.id===id),raw,app.retrievedAt)}));
 return {checkedAt:new Date().toISOString(),build:version.build,liveMatched:rows.filter(r=>r.state==='live-source-matched').length,partialMatched:rows.filter(r=>r.state==='matched-future-subset').length,savedReferenceMatched:rows.filter(r=>r.state==='saved-reference-matched').length,rows};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await checkLiveNarrativeAgreement(),null,2));
