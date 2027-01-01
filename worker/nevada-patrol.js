// Public Nevada Highway Patrol active-dispatch board. This is not a road
// condition bulletin, a lane report, an individual event update, or clearance.
import {relateNevadaIncidents} from './incident-links.js';
import {nevadaObservation} from './observations.js';
export const PATROL_URL='https://roadhazards.nv.gov/';
export const PATROL_ROUTES=['I-80','US-50','SR-28','SR-431','SR-207','I-580','SR-88'];
const patrolAreas={
 'I-80':['RENO','VERDI','MOGUL','GOLD RANCH'],
 'US-50':['CARSON CITY','GLENBROOK','STATELINE','ZEPHYR COVE','SPOONER','DOUGLAS COUNTY'],
 'SR-28':['GLENBROOK','INCLINE VILLAGE','CRYSTAL BAY','ZEPHYR COVE','STATELINE'],
 'SR-431':['RENO','INCLINE VILLAGE','MT ROSE','MOUNT ROSE','GALENA'],
 'SR-207':['STATELINE','KINGSBURY','MINDEN','DOUGLAS COUNTY'],
 'I-580':['RENO','CARSON CITY','WASHOE VALLEY','GALENA','NEW WASHOE CITY','PLEASANT VALLEY'],
 'SR-88':['MINDEN','GARDNERVILLE','DOUGLAS COUNTY','GENOA']
};
const patrolHeader=['Date','Time','Type','Location','City/County','Roadway Status','CallID','Event Number'];
const patrolPlain=s=>s.replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d{1,6}|#x[\da-f]{1,6});/gi,m=>{
 const token=m.slice(1,-1).toLowerCase(),named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
 if(Object.hasOwn(named,token))return named[token];
 const n=token[1]==='x'?parseInt(token.slice(2),16):Number(token.slice(1));
 return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'�';
}).replace(/\s+/g,' ').trim();
function patrolClock(s){
 const m=s.match(/^(\d{1,2}\/\d{1,2}\/\d{4}) (\d{1,2}:\d{2}):([0-5]\d) (AM|PM)$/i);
 if(!m)return null;
 const at=nevadaObservation({lastUpdated:m[1]+' '+m[2]+' '+m[4]}).observedAt;
 return at?new Date(Date.parse(at)+Number(m[3])*1000).toISOString():null;
}
function patrolRouteOf(location,area){
 // Associate only a primary highway at the beginning of the location, not
 // a cross street. No inferred direction or segment from dispatch shorthand.
 const m=location.toUpperCase().match(/^(IR|I|US|SR|NV)[ -]?(\d+)(?=$|[ /&;]|[NSEW](?:\s|$))/);
 if(!m)return null;
 const route=(m[1]==='IR'?'I':m[1]==='NV'?'SR':m[1])+'-'+m[2];
 return patrolAreas[route]?.includes(area.toUpperCase())?route:null;
}
function patrolBase(now){return {source:PATROL_URL,checkedAt:new Date(now).toISOString(),listingAt:null,status:'unavailable',total:null,rows:[]};}
export function parseNevadaPatrol(html,now=Date.now()){
 if(typeof html!=='string'||html.length>1500000)throw Error('Invalid patrol board');
 const clocks=[...html.matchAll(/Display Last Updated:\s*([^<]+)/gi)];
 if(clocks.length!==1)throw Error('Missing or ambiguous patrol board clock');
 const listingAt=patrolClock(patrolPlain(clocks[0][1]));
 if(!listingAt||Date.parse(listingAt)>now+60000)throw Error('Invalid patrol board clock');
 const tables=[...html.matchAll(/<table\b[^>]*\bid\s*=\s*["']Table1["'][^>]*>([\s\S]*?)<\/table>/gi)];
 if(tables.length!==1)throw Error('Patrol table missing or ambiguous');
 const records=[...tables[0][1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r=>r[1]);
 const count=patrolPlain(records[0]||'').match(/^Total Current Incidents:\s*(\d+)$/i);
 const fields=(r,tag)=>[...r.matchAll(new RegExp('<'+tag+'\\b[^>]*>([\\s\\S]*?)<\\/'+tag+'>','gi'))].map(x=>patrolPlain(x[1]));
 if(!count||Number(count[1])>500||records.length!==Number(count[1])+2||JSON.stringify(fields(records[1]||'','th'))!==JSON.stringify(patrolHeader))throw Error('Incomplete patrol table');
 const rows=[],ids=new Set();
 for(const record of records.slice(2)){
  const cells=fields(record,'td'),[date,clock,type,location,area,roadwayStatus,id,eventNumber]=cells;
  const callAt=patrolClock(date+' '+clock);
  if(cells.length!==8||cells.some(c=>c.length>500)||!callAt||Date.parse(callAt)>Date.parse(listingAt)+60000||!type||!location||!area||!roadwayStatus||!/^\w{1,40}$/.test(id)||ids.has(id))throw Error('Invalid patrol row');
  ids.add(id);
  const route=patrolRouteOf(location,area);
  if(route)rows.push({route,id,callAt,type,location,area,roadwayStatus,eventNumber});
 }
 return {...patrolBase(now),listingAt,status:now-Date.parse(listingAt)>10*60000?'stale':'current',total:Number(count[1]),rows};
}
export async function fetchNevadaPatrol(fetchText,clock=Date.now){
 try{return parseNevadaPatrol(await fetchText(PATROL_URL),clock());}
 catch{return patrolBase(clock());}
}
export function attachNevadaPatrol(nevada,patrol){
 const group=g=>{
  const result={...g,patrol:{source:patrol.source,checkedAt:patrol.checkedAt,listingAt:patrol.listingAt,status:patrol.status,rows:patrol.rows.filter(r=>r.route===g.route)}};
  return {...result,incidentLinks:relateNevadaIncidents(result,Date.parse(patrol.checkedAt))};
 };
 return {...nevada,groups:(nevada.groups||[]).map(group),approach88:nevada.approach88?group(nevada.approach88):nevada.approach88,patrol};
}
export function patrolReceipt(p){
 if(!p||!['current','stale','unavailable'].includes(p.status)||!Number.isFinite(Date.parse(p.checkedAt)))return null;
 const counts=Object.fromEntries(PATROL_ROUTES.map(r=>[r,Array.isArray(p.rows)?p.rows.filter(x=>x.route===r).length:0]));
 return {status:p.status,checkedAt:p.checkedAt,listingAt:p.listingAt||null,total:p.total,counts};
}
