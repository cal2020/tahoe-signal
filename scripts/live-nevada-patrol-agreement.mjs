// Independently read the public NHP display. Compare the entire regional subset,
// not merely rows already returned by the application.
import {pathToFileURL} from 'node:url';
import {nvClock} from './live-nevada-agreement.mjs';
const source='https://roadhazards.nv.gov/',origin='https://ridgepop.com';
const decode=s=>s.replace(/<[^>]*>/g,'').replace(/&amp;/gi,'&').replace(/&nbsp;/gi,' ').replace(/&quot;/gi,'"').replace(/&apos;|&#39;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/\s+/g,' ').trim();
const clock=s=>{
 const m=s.match(/^(\d+\/\d+\/\d{4}) (\d+:\d{2}):(\d{2}) (AM|PM)$/i);
 if(!m||+m[3]>59)return null;
 const t=nvClock(m[1]+', '+m[2]+' '+m[4]);return t?new Date(Date.parse(t)+Number(m[3])*1000).toISOString():null;
};
function route(location,area){
 const scopes=[
 ['I-80',/^(?:IR|I)[ -]?80(?:[NSEW](?=\s|$))?(?=\s|[;/&]|$)/i,/^(?:RENO|VERDI|MOGUL|GOLD RANCH)$/i],
 ['I-580',/^(?:IR|I)[ -]?580(?:[NSEW](?=\s|$))?(?=\s|[;/&]|$)/i,/^(?:RENO|CARSON CITY|WASHOE VALLEY|GALENA|NEW WASHOE CITY|PLEASANT VALLEY)$/i],
 ['US-50',/^US[ -]?50(?:[NSEW](?=\s|$))?(?=\s|[;/&]|$)/i,/^(?:CARSON CITY|GLENBROOK|STATELINE|ZEPHYR COVE|SPOONER|DOUGLAS COUNTY)$/i],
 ['SR-28',/^(?:SR|NV)[ -]?28(?:[NSEW](?=\s|$))?(?=\s|[;/&]|$)/i,/^(?:GLENBROOK|INCLINE VILLAGE|CRYSTAL BAY|ZEPHYR COVE|STATELINE)$/i],
 ['SR-431',/^(?:SR|NV)[ -]?431(?:[NSEW](?=\s|$))?(?=\s|[;/&]|$)/i,/^(?:RENO|INCLINE VILLAGE|MT ROSE|MOUNT ROSE|GALENA)$/i],
 ['SR-207',/^(?:SR|NV)[ -]?207(?:[NSEW](?=\s|$))?(?=\s|[;/&]|$)/i,/^(?:STATELINE|KINGSBURY|MINDEN|DOUGLAS COUNTY)$/i],
 ['SR-88',/^(?:SR|NV)[ -]?88(?:[NSEW](?=\s|$))?(?=\s|[;/&]|$)/i,/^(?:MINDEN|GARDNERVILLE|DOUGLAS COUNTY|GENOA)$/i]
 ];return scopes.find(([,l,a])=>l.test(location)&&a.test(area))?.[0];
}
export function comparePatrol(html,app,now=Date.now()){
 const listingAt=clock(decode(html.split('Display Last Updated:')[1]?.split('<')[0]||''));
 const table=html.split(/<table[^>]+ID=["']Table1["'][^>]*>/i)[1]?.split(/<\/table>/i)[0]||'';
 const count=Number(table.match(/Total Current Incidents:\s*(\d+)/i)?.[1]),rows=[];
 const tableRows=table.split(/<tr(?:\s[^>]*)?>/i).slice(1);
 for(const row of tableRows.slice(2)){
  const cells=row.split(/<td(?:\s[^>]*)?>/i).slice(1).map(c=>decode(c.split(/<\/td>/i)[0]));
  if(cells.length!==8)throw Error('Unexpected row');
  const [date,time,type,location,area,roadwayStatus,id,eventNumber]=cells,callAt=clock(date+' '+time);
  if(!callAt||!id||Date.parse(callAt)>Date.parse(listingAt)+60000||rows.some(x=>x.id===id))throw Error('Unexpected clock or duplicate row');
  rows.push({route:route(location,area)||null,id,callAt,type,location,area,roadwayStatus,eventNumber});
 }
 const expected=rows.filter(r=>r.route),p=app?.patrol,groups=[...(app?.groups||[]),app?.approach88].filter(Boolean);
 const factKeys=['route','id','callAt','type','location','area','roadwayStatus','eventNumber'];
 const same=(a,b)=>factKeys.every(k=>a?.[k]===b[k]);
 const matches=expected.filter(r=>p?.rows?.filter(a=>same(a,r)).length===1).length;
 const complete=!!listingAt&&Number.isSafeInteger(count)&&count===rows.length&&tableRows.length===count+2;
 const fresh=complete&&now-Date.parse(listingAt)<=600000&&Date.parse(listingAt)<=now+60000;
 const appMatches=complete&&p?.listingAt===listingAt&&p?.total===count&&p?.rows?.length===expected.length&&matches===expected.length&&groups.length===7&&new Set(groups.map(g=>g.route)).size===7&&groups.every(g=>{const e=expected.filter(r=>r.route===g.route),q=g.patrol;return q?.listingAt===listingAt&&q?.status===p.status&&q?.rows?.length===e.length&&e.every(r=>q.rows.filter(a=>same(a,r)).length===1)});
 return {status:fresh&&appMatches&&p.status==='current'?'patrol-listing-agreement-verified':'patrol-listing-agreement-incomplete',scope:'Fresh public dispatch display contents and regional route association only; not per-event freshness, restrictions, or clearance',checkedAt:new Date(now).toISOString(),listingAt,appListingAt:p?.listingAt,total:count,parsed:rows.length,regional:expected.length,matched:matches,sourceFresh:fresh,appMatches,expected,otherRows:rows.length-expected.length};
}
export async function checkLivePatrolAgreement({fetcher=fetch,base=origin,now=Date.now}={}){
 const attempts=[];
 for(let n=0;n<2;n++){
  try{
   const [direct,app]=await Promise.all([fetcher(source,{signal:AbortSignal.timeout(12000)}),fetcher(base+'/api/nevada-roads',{signal:AbortSignal.timeout(25000)})]);
   if(!direct.ok||!app.ok)throw Error('HTTP '+direct.status+'/'+app.status);
   const result=comparePatrol(await direct.text(),await app.json(),now());attempts.push(result);
   if(result.status==='patrol-listing-agreement-verified')return {...result,attempts};
  }catch(e){attempts.push({status:'unavailable',error:e.message})}
 }
 return {...attempts.at(-1),attempts};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const result=await checkLivePatrolAgreement();console.log(JSON.stringify(result));if(result.status!=='patrol-listing-agreement-verified')process.exitCode=1;}
