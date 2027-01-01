// Independent direct-grid check: no production ski outlook generator imported.
// A match includes truthful null/unknown reporting; count populated fields separately.
import {pathToFileURL} from 'node:url';
import {forecastPoints} from '../worker/forecast-history.js';
import {compareGrid} from './live-grid-agreement.mjs';
import {compareSkiFields} from './ski-outlook-source-fields.mjs';
const stamp=t=>new Date(t).toISOString(),parse=t=>Date.parse(t);
export function compareSkiOutlook(point,app,raw,checkedAt,feedAt){
 return compareSkiFields(point,app,raw,feedAt,compareGrid(point,app,raw,checkedAt));
}
export async function checkLiveSkiOutlook({origin='https://ridgepop.com',fetcher=fetch,clock=Date.now}={}){
 const bands={base:'storm-base',mid:'storm-mid',upper:'storm-brief'},points=Object.keys(bands).flatMap(forecastPoints),urls=[...new Set(points.map(p=>'https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y))];
 const read=async url=>{try{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),headers:{Accept:'application/geo+json,application/json',...(new URL(url).hostname==='api.weather.gov'?{'User-Agent':'Ridgepop independent audit (https://ridgepop.com)','Cache-Control':'no-cache'}:{})}});return r.ok?await r.json():null}catch{return null}};
 const [feeds,raws]=await Promise.all([Promise.all(Object.values(bands).map(x=>read(origin+'/api/'+x))), (async()=>{const map=new Map();for(let i=0;i<urls.length;i+=4)await Promise.all(urls.slice(i,i+4).map(async url=>map.set(url,await read(url))));return map})()]);
 const checkedAt=clock(),appByBand=Object.fromEntries(Object.keys(bands).map((b,i)=>[b,feeds[i]]));
 const targets=points.map(p=>{
  const f=appByBand[p.band],age=parse(f?.retrievedAt),match=f?.reports?.filter(r=>r.id===p.id)||[];
  if(f?.band!==p.band||match.length!==1||!Number.isFinite(age)||age>checkedAt+60000||checkedAt-age>15*60000)return {id:p.id,band:p.band,state:'app-source-unverified',dates:[]};
  return compareSkiOutlook(p,match[0],raws.get('https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y),checkedAt,f.retrievedAt);
 });
 const matched=targets.filter(x=>x.state==='matched-source').length,dates=targets.flatMap(x=>x.dates);
 return {checkedAt:stamp(checkedAt),scope:'Same issued official forecast grid and date window; numerical and weather-type fields, not actual observations, operations or validated safety.',status:matched===18?'ski-outlook-source-agreement-verified':'ski-outlook-source-agreement-incomplete',matched,total:18,matchedDates:dates.filter(x=>x.state==='matched-source').length,totalDates:126,knownFields:dates.reduce((n,d)=>n+(d.populated?.length||0),0),unknownFields:dates.reduce((n,d)=>n+(d.unknown?.length||0),0),targets};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await checkLiveSkiOutlook(),null,2));
