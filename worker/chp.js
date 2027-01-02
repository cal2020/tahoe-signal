// CHP lists incidents, not road availability. A listing may outlive a delay,
// and its disappearance does not establish that a road or lane reopened.
import {cameraDispatchPoint} from './camera-source.js';
import {sourceTransportFailure} from './source-check.js';
const CHP_CENTERS={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const CHP_URL='https://m.chp.ca.gov/incident.aspx';
const CHP_DISPATCH='https://media.chp.ca.gov/sa_xml/sa.xml';
const CHP_QUICKMAP='https://quickmap.dot.ca.gov/data/chp-only.kml';
const chpPacific=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23',minute:'2-digit'});
function chpTime(match){
 const [,mon,day,year,h,m,ampm]=match;
 const month='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(mon.toLowerCase());
 if(month<0||+h<1||+h>12||+m>59)return null;
 const hour=+h%12+(/pm/i.test(ampm)?12:0);
 // Round trip through both Pacific offsets. Reject impossible dates and
 // ambiguous times around the clock changes instead of guessing an offset.
 const possible=[7,8].map(offset=>Date.UTC(+year,month,+day,hour+offset,+m)).filter(t=>{
  const p=Object.fromEntries(chpPacific.formatToParts(t).map(x=>[x.type,x.value]));
  return +p.year===+year&&+p.month===month+1&&+p.day===+day&&+p.hour===hour&&+p.minute===+m;
 });
 return possible.length===1?new Date(possible[0]).toISOString():null;
}
function chpScope(center,area,road,location){
 const segment=area+' '+location;
 if(center==='GGCC')return road==='80'&&/^(?:Solano|Vallejo|Fairfield|Vacaville|Cordelia)\b/i.test(area)&&!/\b(?:Carquinez|Crockett|Richmond|Oakland|Berkeley)\b/i.test(location)?'return':null;
 if(center==='STCC')return road==='88'&&/\b(?:Amador|Kirkwood)\b/i.test(area)&&/\b(?:Pine Grove|Pioneer|Hams Station|Cook'?s Station|Peddler Hill|Silver Lake|Caples|Kirkwood|Carson (?:Spur|Pass)|Tragedy Spring|Bear River|Iron (?:Mt|Mtn|Mountain))\b/i.test(segment)?'mountain':null;
 if(/\b(?:Plumas|Sierraville|Sattley|Graeagle|Canyon Dam|Loyalton|Blairsden|Lake Almanor|Markleeville|Monitor Pass)\b/i.test(segment))return null;
 if(center==='TKCC')return 'mountain';
 if(road==='80')return /\b(?:Applegate|Colfax|Gold Run|Blue Canyon|Emigrant Gap|Cisco Grove|Kingvale|Baxter|Nyack|Donner|Truckee)\b/i.test(segment)?'mountain':'return';
 if(road==='50')return /\b(?:Placerville|Camino|Pollock Pines|Kyburz|Meyers|Echo Summit|Twin Bridges|Tahoe|South Lake)\b/i.test(segment)?'mountain':'return';
 return /\b(?:Tahoe|Truckee|Emerald Bay|Kings Beach|Kirkwood|Olympic Valley|Alpine Meadows)\b/i.test(segment)?'mountain':null;
}
function chpText(html){
 return html.replace(/<[^>]+>/g,' ').replace(/&(?:nbsp|#160);/gi,' ').replace(/&amp;/gi,'&').replace(/&(?:apos|#39);/gi,"'").replace(/\s+/g,' ').trim();
}
function chpFields(body,description){
 const parts=body.split(/<br\b[^>]*>|<\/(?:h[1-6]|p|div|span|strong|b)>/i).map(chpText).filter(Boolean);
 if(parts.length>=3){
  const prefix=parts[0]+' '+parts[1]+' ';
  if(description.startsWith(prefix))return [parts[0],parts[1],description.slice(prefix.length)];
 }
 // Some mobile responses expose the whole link as a single line.
 const flat=description.match(/^(.+?)\s+(South Lake(?: Tahoe)?|Truckee|Gold Run|Donner Pass|Auburn|Placerville|Grass Valley|(?:East|North|South|West) Sac(?:ramento)?|Sacramento|Woodland|Solano|Vallejo|Vacaville|Fairfield|Cordelia|Amador|Kirkwood)\s+(.+)$/i);
 return flat?.slice(1);
}
function chpRoute(location){
 // The primary route is before the slash. A cross street, connector,
 // JWO (just west of) or JEO does not establish a travel direction.
 const main=location.split('/')[0].trim();
 const match=main.match(/^(?:\d+\s+)?(?:(WB|EB|NB|SB|Westbound|Eastbound|Northbound|Southbound)\s+)?(I[- ]?80|US[- ]?50|(?:SR|CA)[- ]?(?:28|88|89|267)|(?:Hwy|Highway)\s*(?:28|50|80|88|89|267))\b(?:\s+(W|E|N|S|WB|EB|NB|SB|Westbound|Eastbound|Northbound|Southbound)\b)?/i);
 if(!match)return null;
 const [,before,route,after]=match;
 const direction=before&&after&&before[0].toUpperCase()!==after[0].toUpperCase()?'unknown':(before||after)?(before||after)[0].toUpperCase()+'B':'unknown';
 return {road:route.replace(/\D/g,''),direction};
}
function chpParse(html,center,now){
 const name=CHP_CENTERS[center];
 if(html.length>1500000||!chpText(html).includes('Traffic for '+name))return {status:'unknown',reason:'Unrecognized CHP list',rows:[]};
 const entries=new Map(),ticketIds=new Set(),headers=new Map(),disputedTicketIds=new Set();
 let malformed=0,valid=0;
 for(const [,attrs,body] of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)){
  const href=attrs.match(/\bhref\s*=\s*["']?([^"'\s>]+)/i)?.[1];
  if(!href||!/[?&]id=/i.test(href)){
   if(/incident\.aspx\?/i.test(href||''))malformed++;
   continue;
  }
  // CHP mobile uses ?id= links relative to this exact incident list page.
  // Accept only that query or the known CHP incident path, never another origin.
  const id=href.match(/^(?:(?:(?:https:\/\/m\.chp\.ca\.gov)?\/|\.\/)?incident\.aspx)?\?id=(\d{6}[A-Z]{2}\d{4,6})$/i)?.[1]?.toUpperCase();
  // Sacramento's own mobile and XML lists both carry Truckee tickets
  // for the Sierra. Restrict this exception to matching mountain locations.
  const transferred=center==='SACC'&&id?.slice(6,8)==='TK';
  if(!id||(!transferred&&id.slice(6,8)!==center.slice(0,2))){malformed++;continue}
  ticketIds.add(id);
  const text=chpText(body);
  // Identical repeated mobile links are harmless. A different listing for
  // the same ID is not proof of either current route or incident state.
  if(headers.has(id)&&headers.get(id)!==text){disputedTicketIds.add(id);entries.delete(id);malformed++;continue}
  if(disputedTicketIds.has(id))continue;headers.set(id,text);
  const date=text.match(/\b([A-Z]{3})\s+(\d{1,2}),?\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  const reportedAt=date&&chpTime(date);
  if(!reportedAt||Date.parse(reportedAt)>now+300000){malformed++;continue}
  // Preserve field boundaries from the original tags, stripping the timestamp.
  const fields=chpFields(body,text.slice(0,date.index).trim());
  if(!fields){if(/\b(?:I[- ]?80|US[- ]?50|(?:SR|CA)[- ]?(?:28|88|89|267))\b/i.test(text))malformed++;else valid++;continue}
  const [type,area,location]=fields;
  valid++;
  const route=chpRoute(location);
  if(!route)continue;
  const scope=chpScope(center,area,route.road,location);
  if(transferred&&(!['50','80'].includes(route.road)||scope!=='mountain')){malformed++;continue}
  if(!scope)continue;
  entries.set(id,{id,center:transferred?'TKCC':center,...(transferred?{listedBy:center}:{}),area,...route,location,type,reportedAt,scope,sourceUrl:CHP_URL+'?id='+id});
 }
 if(!valid&&(malformed||!/<li\b[^>]*>\s*<\/li>/i.test(html)||!/Back to Top/i.test(html)))return {status:'unknown',reason:'No verifiable CHP rows',rows:[],ticketIds:[...ticketIds],disputedTicketIds:[...disputedTicketIds]};
 return {status:malformed?'partial':'ok',...(malformed?{reason:'Some CHP rows could not be verified'}:{}),rows:[...entries.values()],ticketIds:[...ticketIds],disputedTicketIds:[...disputedTicketIds]};
}
// Return bounded operational facts only. Dispatch prose may contain names,
// phone numbers, plates and unrelated incidents. Never copy it into a response.
function dispatchSummary(note,incident){
 const text=note.toUpperCase().replace(/\s+/g,' ').trim()
  .replace(/^(?:\[(?:\d+|APPENDED, \d{2}:\d{2}:\d{2})\]\s*)+/,'')
  .replace(/^[A-Z]\d{1,3}-\d{1,4}\s+/,'').replace(/ \[SHARED\]$/,'');
 if(/^(?:UNK|UNKNOWN) (?:WHAT |WHICH )?(?:LNS|LANES) (?:ARE )?(?:BLOCKED|BLKD)$/.test(text))return 'Lane blockage unknown';
 const shoulder=text.match(/^(?:(?:RIGHT|LEFT) SHOULDER|RHS|LHS) (?:BLOCKED|BLKD|CLOSED)$/);
 if(shoulder)return 'Shoulder reported blocked';
 const semi=text.match(/^SEMI IN (?:THE )?#?([1-8]) (?:LN|LANE)$/);
 if(semi)return 'Semi reported in lane '+semi[1];
 const block=text.match(/^#?([1-8]) (?:LN|LANE) (?:BLOCKED|BLKD)$/);
 if(block)return 'Lane '+block[1]+' reported blocked';
 const stop=text.match(/^(?:TRAFFIC )?BREAK IN PLACE(?: - (WB|EB|NB|SB)(?: AT (LYNCH))?)?$/);
 if(stop&&(!stop[1]||incident.direction==='unknown'||incident.direction===stop[1])){
  return 'Traffic break reported'+(stop[1]?' '+stop[1]:'')+(stop[2]?' at Lynch':'');
 }
 const held=text.match(/^(?:CALTRANS IS )?HOLDING TRAFFIC IN BOTH DIRECTIONS ON (I[- ]?80|US[- ]?50|SR[- ]?(?:28|88|89|267))\b/);
 if(held&&held[1].replace(/\D/g,'')===incident.road&&!/\b(?:OPEN|RELEASED|CANCELLED|LIFTED|ENDED|NO LONGER)\b/.test(text))return 'Traffic held in both directions';
}
function dispatchTime(text){
 const match=text?.trim().match(/^([A-Z]{3})\s+(\d{1,2})\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
 return match&&chpTime(match);
}
function dispatchDetail(log,incident,now){
 const location=log.match(/<Location>"([^<]+)"<\/Location>/i)?.[1],route=location&&chpRoute(location);
 if(route?.road!==incident.road||route.direction!==incident.direction||!sameTicketLocation(chpText(location),incident.location))return;
 const headerType=chpText(log.match(/<LogType>"([^<]+)"<\/LogType>/i)?.[1]||'');
 if(headerType&&normalizedType(headerType)!==normalizedType(incident.type))return;
 if(dispatchTime(log.match(/<LogTime>"([^<]+)"<\/LogTime>/i)?.[1])!==incident.reportedAt)return;
 const point=cameraDispatchPoint(log);
 if(point)incident.point=point;
 // A newer, unsupported update may supersede an earlier obstruction.
 // Never fall back to an older lane note or interpret disappearance as release.
 let latest='',conflict=false;
 const facts=new Set();
 for(const [,entry] of log.matchAll(/<details>([\s\S]*?)<\/details>/gi)){
  const time=dispatchTime(entry.match(/<DetailTime>"([^<]+)"<\/DetailTime>/i)?.[1]);
  if(!time||Date.parse(time)>now+300000)return;
  if(time<latest||time<incident.reportedAt||now-Date.parse(time)>7200000)continue;
  if(time>latest){facts.clear();latest=time;conflict=false}
  const note=entry.match(/<IncidentDetail>"([^<]*)"<\/IncidentDetail>/i)?.[1];
  if(!note||note.length>2000)return;
  const fact=dispatchSummary(note,incident);
  if(/\b(?:OPEN(?:ED)?|CLEARED|REOPEN(?:ED)?|RELEASED|CANCELLED|LIFTED|ENDED|NO LONGER|RHS|SHOULDER)\b/i.test(note)&&fact!=='Shoulder reported blocked')conflict=true;
  if(fact)facts.add(fact);
 }
 if(!conflict&&facts.size===1)return {summary:[...facts][0],reportedAt:latest,sourceUrl:CHP_DISPATCH};
}
// Freshness belongs to the list, not the age of a still-listed incident.
function chpResponseClock(response,now,requireDate){
 const h=response.headers,age=h.get('age'),date=h.get('date'),modified=h.get('last-modified');
 const iso=v=>v!==null&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
 const responseDate=iso(date),lastModified=iso(modified);
 const result={responseDate,lastModified,ageSeconds:age!==null&&/^\d+$/.test(age)&&Number.isSafeInteger(+age)?+age:null};
 const invalid=reason=>({...result,timeState:'unverified',timeReason:reason});
 const stale=reason=>({...result,timeState:'stale',timeReason:reason});
 if(age!==null&&result.ageSeconds===null)return invalid('Invalid Age header');
 if(result.ageSeconds>900)return stale('Stale Age header');
 if(date===null&&modified===null&&requireDate)return invalid('Missing response time headers');
 for(const [label,raw,at] of [['Date',date,responseDate],['Last-Modified',modified,lastModified]]){
  if(raw===null)continue;
  if(!at||Date.parse(at)>now+300000)return invalid('Invalid '+label+' header');
  if(now-Date.parse(at)>900000)return stale('Stale '+label+' header');
 }
 return {...result,timeState:'checked'};
}
async function readDispatchXML(fetcher,now,timeout=3000){
 const base={sourceUrl:CHP_DISPATCH,checkedAt:new Date(now).toISOString(),state:'unavailable'};
 try{
  const r=await fetcher(CHP_DISPATCH,{headers:{Accept:'application/xml, text/xml','Cache-Control':'no-cache'},signal:AbortSignal.timeout(timeout)});
  const clock=chpResponseClock(r,now,true),meta={...base,...clock};
  if(!r.ok)return {check:{...meta,transportFailure:'http-status',httpStatus:r.status}};
  if(clock.timeState!=='checked')return {check:{...meta,state:clock.timeState,reason:clock.timeReason}};
  if(Number(r.headers.get('content-length'))>3000000)return {check:{...meta,reason:'Oversize dispatch XML'}};
  const xml=await r.text();
  if(typeof xml!=='string'||xml.length>3000000||!/<State>[\s\S]*<\/State>\s*$/i.test(xml)||/<!DOCTYPE|<!ENTITY/i.test(xml))return {check:{...meta,reason:'Unrecognized dispatch XML'}};
  return {xml,check:{...meta,state:'read'}};
 }catch(error){return {check:{...base,...sourceTransportFailure(error),...(/NotAllowedError|SecurityError|denied|blocked|not allowed|forbidden|unauthorized|restricted|EACCES|EPERM/i.test(String(error))?{accessRefused:true}:{})}}}
}
function addChpDetails(incidents,xml,now){
 if(!incidents.length||!xml)return;
 const byId=new Map(incidents.map(i=>[i.id,i])),seen=new Set();
 for(const [,id,log] of xml.matchAll(/<Log\s+ID\s*=\s*"(\d{6}[A-Z]{2}\d{4,6})"\s*>([\s\S]*?)<\/Log>/g)){
  const incident=byId.get(id);
  if(!incident)continue;
  if(seen.has(id)){delete incident.detail;delete incident.point;continue}
  seen.add(id);
  const detail=dispatchDetail(log,incident,now);
  if(detail)incident.detail=detail;
 }
}
// The dispatch XML is an independent official presentation of the same CHP
// records. Only a fresh, complete State/Dispatch block can rescue a failed
// mobile center. Do not copy unfiltered dispatch notes or identity fields.
export function parseChpDispatch(xml,now=Date.now()){
 if(typeof xml!=='string'||xml.length>3000000||!/^(?:\s*<\?xml[^>]*\?>)?\s*<State>/.test(xml)||!/<\/State>\s*$/.test(xml)||/<!DOCTYPE|<!ENTITY/i.test(xml))return [];
 const groups=[];
 for(const [,center,body] of xml.matchAll(/<Dispatch\s+ID\s*=\s*"([A-Z]{2}CC)"\s*>([\s\S]*?)<\/Dispatch>/g)){
  if(!Object.hasOwn(CHP_CENTERS,center))continue;
  let malformed=0;const rows=new Map(),ticketIds=new Set(),headers=new Map(),disputedTicketIds=new Set();
  const matches=[...body.matchAll(/<Log\s+ID\s*=\s*"(\d{6}[A-Z]{2}\d{4,6})"\s*>([\s\S]*?)<\/Log>/g)];
  if(matches.length!==(body.match(/<Log\s+ID\s*=/g)||[]).length)malformed++;
  for(const [,id,log] of matches){
   ticketIds.add(id);
   const field=key=>log.match(new RegExp('<'+key+'>"([^<]*)"<\\/'+key+'>','i'))?.[1]||'';
   const location=chpText(field('Location')),type=chpText(field('LogType')),area=chpText(field('Area')),reportedAt=dispatchTime(field('LogTime'));
   const fingerprint=JSON.stringify([location,type,area,field('LogTime')]);
   if(headers.has(id)&&headers.get(id)!==fingerprint){disputedTicketIds.add(id);rows.delete(id);malformed++;continue}
   if(disputedTicketIds.has(id))continue;headers.set(id,fingerprint);
   if(!location||location.length>200){malformed++;continue}
   const route=chpRoute(location);if(!route)continue;
   const owner=id.slice(6,8)+'CC',scope=chpScope(Object.hasOwn(CHP_CENTERS,owner)?owner:center,area,route.road,location);
   if(!scope)continue;
   if(!type||!reportedAt||Date.parse(reportedAt)>now+300000||location.length>200||type.length>100){malformed++;continue}
   const row={id,listedBy:center,center:Object.hasOwn(CHP_CENTERS,owner)?owner:center,area,...route,location,type,reportedAt,scope,sourceUrl:CHP_URL+'?id='+id,fallbackSource:CHP_DISPATCH};
   const detail=dispatchDetail(log,row,now);if(detail)row.detail=detail;
   if(rows.has(id)){
    // An exact repeated header may carry divergent dispatch detail. Retain
    // the header but never infer a lane fact or coordinate from duplicates.
    delete rows.get(id).detail;delete rows.get(id).point;malformed++;continue
   }rows.set(id,row);
  }
  groups.push({center,name:CHP_CENTERS[center],sourceUrl:CHP_DISPATCH,status:malformed?'partial':'ok',sourceMode:'dispatch XML',...(malformed?{reason:'Some dispatch rows could not be verified'}:{}),rows:[...rows.values()],ticketIds:[...ticketIds],disputedTicketIds:[...disputedTicketIds]});
 }
 return groups.filter(g=>groups.filter(x=>x.center===g.center).length===1);
}
// QuickMap republishes CHP records. The third presentation is useful for
// identity/listing reconciliation, not independent verification of a crash.
// Read only the public ticket header, not its narrative or dispatch details.
// A QuickMap marker is a republished CHP listing, not a dispatch confirmation.
// Publish an unmatched header only with an explicit monitored primary road,
// compatible direction and a named reference location backed by the source's
// own point. The reference coordinates are the same fixed trip/weather and
// snow-station references used elsewhere in Ridgepop; proximity selects a
// broad report group, not a lane, milepost, route or measured condition.
// Unnamed roads, coordinates alone and ambiguous/cross-road markers stay private.
const qmPlaces=[
 ['80','mountain',['TKCC','SACC'],['EB','WB'],[
  ['Colfax',39.1007,-120.9533],['Donner Summit',39.339,-120.3477],['Donner Pass',39.339,-120.3477],['Truckee',39.3279,-120.1833]]],
 ['80','return',['GGCC','SACC'],['EB','WB'],[
  ['Vallejo',38.1041,-122.2566],['Fairfield',38.2494,-122.04],['Vacaville',38.3566,-121.9877],['Davis',38.5449,-121.7405],['West Sacramento',38.5805,-121.5302],['Sacramento',38.5816,-121.4944],['Roseville',38.7521,-121.288],['Auburn',38.8966,-121.0769]]],
 ['50','mountain',['TKCC','SACC'],['EB','WB'],[
  ['Placerville',38.7296,-120.7985],['Kyburz',38.7749,-120.2977],['Echo Summit',38.8132,-120.0299],['Meyers',38.8535,-120.0124],['South Lake Tahoe',38.9399,-119.9772]]],
 ['50','return',['SACC'],['EB','WB'],[
  ['West Sacramento',38.5805,-121.5302],['Sacramento',38.5816,-121.4944]]],
 ['89','mountain',['TKCC','SACC'],['NB','SB'],[
  ['Truckee',39.3279,-120.1833],['Olympic Valley',39.20212,-120.20086],['Tahoe City',39.1677,-120.1452],['Emerald Bay',38.9541,-120.1104],['South Lake Tahoe',38.9399,-119.9772]]],
 ['267','mountain',['TKCC','SACC'],['NB','SB'],[
  ['Truckee',39.3279,-120.1833],['Kings Beach',39.2377,-120.0266]]],
 ['28','mountain',['TKCC','SACC'],['EB','WB'],[
  ['Tahoe City',39.1677,-120.1452],['Kings Beach',39.2377,-120.0266]]],
 ['88','mountain',['STCC','TKCC'],['EB','WB'],[
  ['Carson Pass',38.69,-120.00],['Kirkwood',38.685,-120.065]]]
];
function qmMarkerPoint(body){
 // Ignore icon, description text and other geometries. A single Point is
 // required; this geolocation is never returned as a traffic/camera point.
 const geometry=body.replace(/<description>[\s\S]*?<\/description>/gi,'');
 if((geometry.match(/<Point\b/gi)||[]).length!==1||(geometry.match(/<coordinates\b/gi)||[]).length!==1)return null;
 const points=[...geometry.matchAll(/<Point\b[^>]*>\s*<coordinates>\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:,\s*-?\d+(?:\.\d+)?)?\s*<\/coordinates>\s*<\/Point>/gi)];
 if(points.length!==1)return null;
 const lon=Number(points[0][1]),lat=Number(points[0][2]);
 return lat>=38.05&&lat<=39.65&&lon>=-122.30&&lon<=-119.95?{lat,lon}:null;
}
function qmCandidateScope(row){
 if(!row?.markerPoint||!row.road||row.direction==='unknown'||/\b(?:Carquinez|Crockett|Richmond|Oakland|Berkeley|Sierraville|Sattley|Graeagle|Loyalton|Markleeville|Monitor Pass)\b/i.test(row.location))return null;
 const center=row.id.slice(6,8)+'CC';
 const choices=qmPlaces.filter(([road,scope,centers,dirs,places])=>road===row.road&&centers.includes(center)&&dirs.includes(row.direction)&&places.some(([name,lat,lon])=>{
  if(!new RegExp('\\b'+name+'\\b','i').test(row.location))return false;
  // Conservative small proximity gate; never assign a point to a detailed
  // segment by nearest neighbor. There must also be the exact published name.
  const dx=(row.markerPoint.lon-lon)*87,dy=(row.markerPoint.lat-lat)*111;
  return Math.hypot(dx,dy)<=12;
 }));
 return choices.length===1?{center,scope:choices[0][1]}:null;
}
export function scopedQuickMapCandidates(rows,check,current=[],ticketInventory=new Map(),disputed=new Set(),now=Date.now()){
 if(!(rows instanceof Map)||check?.timeState!=='checked'||!['complete','partial'].includes(check.state))return [];
 const at=Date.parse(check.checkedAt);
 if(!Number.isFinite(at)||at>now+60000||now-at>900000)return [];
 const known=new Set(current.map(i=>i.id)),out=[];
 for(const row of rows.values()){
  if(!row||known.has(row.id)||ticketInventory.has(row.id)||disputed.has(row.id))continue;
  const reported=Date.parse(row.reportedAt),scope=qmCandidateScope(row);
  if(!scope||!Number.isFinite(reported)||reported>at+60000||at-reported>86400000)continue;
  out.push({id:row.id,...scope,road:row.road,direction:row.direction,location:row.location,type:row.type,reportedAt:row.reportedAt,checkedAt:check.checkedAt,sourceUrl:CHP_QUICKMAP,kind:'republished-map-only'});
 }
 return out.sort((a,b)=>b.reportedAt.localeCompare(a.reportedAt)||a.id.localeCompare(b.id));
}
// Future FSP formats are accepted only with a unique exact ticket in a
// fresh, structurally complete statewide dispatch roster, under its own
// two-letter dispatch center. No new centers enter the Tahoe road scope.
const knownFsp=/^(?:IN|LA|BC|OC)FSP$/;
export function corroboratedQuickMapFspIds(xml){
 if(typeof xml!=='string'||xml.length>3000000||/<!DOCTYPE|<!ENTITY/i.test(xml))return new Set();
 const body=xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g,'');
 if(!/^\s*(?:<\?xml[^>]*\?>\s*)?<State>[\s\S]*<\/State>\s*$/.test(body))return new Set();
 const blocks=[...body.matchAll(/<Dispatch\s+ID\s*=\s*"([A-Z]{2}CC)"\s*>([\s\S]*?)<\/Dispatch>/g)];
 if(!blocks.length||blocks.length!==(body.match(/<Dispatch\b/g)||[]).length||blocks.length!==(body.match(/<\/Dispatch>/g)||[]).length||new Set(blocks.map(b=>b[1])).size!==blocks.length)return new Set();
 const counts=new Map(),valid=new Set();
 for(const [,center,content] of blocks){
  const logs=[...content.matchAll(/<Log\s+ID\s*=\s*"(\d{6}(?:[A-Z]{2}|[A-Z]{2}FSP)\d{4,6})"\s*>([\s\S]*?)<\/Log>/g)];
  if(logs.length!==(content.match(/<Log\b/g)||[]).length||logs.length!==(content.match(/<\/Log>/g)||[]).length)return new Set();
  for(const [,id] of logs){
   counts.set(id,(counts.get(id)||0)+1);
   if(/^\d{6}[A-Z]{2}FSP\d{4,6}$/.test(id)&&id.slice(6,8)+'CC'===center)valid.add(id);
  }
 }
 return new Set([...valid].filter(id=>counts.get(id)===1));
}
export function parseQuickMapIncidents(kml,now=Date.now(),corroboratedFsp=new Set()){
 const rows=new Map();let malformed=0;
 if(typeof kml!=='string'||kml.length>3000000||!/<kml\b[^>]*>[\s\S]*<\/kml>\s*$/i.test(kml)||!/<name>CHP Incidents<\/name>/i.test(kml)||/<!DOCTYPE|<!ENTITY/i.test(kml))return {status:'unverified',rows};
 const places=[...kml.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi)];
 if(places.length!==(kml.match(/<Placemark\b/gi)||[]).length||places.length>5000)return {status:'unverified',rows};
 // An empty inventory without an explicit source count is not proof of absence.
 for(const [,body] of places){
  const cdata=body.match(/<description>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/description>/i)?.[1];
  // Known prefixes were observed in official dispatch data. An unfamiliar
  // FSP prefix requires fresh exact-ID corroboration, never a loose wildcard.
  const candidates=new Map([...(cdata||'').matchAll(/\bCHP Incident (\d{6}([A-Z]{2}|[A-Z]{2}FSP)\d{4,6})\b/g)].map(m=>[m[1],m]));
  const candidate=candidates.size===1?[...candidates.values()][0]:null;
  const id=candidate&&(candidate[2].length===2||knownFsp.test(candidate[2])||corroboratedFsp.has(candidate[1]))?candidate[1]:null;
  const type=chpText(cdata?.match(/<h2 class="iw-title">([^<]+)<\/h2>/i)?.[1]||'');
  const header=cdata?.match(/<p class="iw-text">([^<]+)<br\s*\/?>([^<]+)<\/p>/i);
  const reportedAt=dispatchTime(header?.[1]),location=chpText(header?.[2]||'');
  if(!id||!type||type.length>100||!reportedAt||Date.parse(reportedAt)>now+300000||!location||location.length>200){malformed++;continue}
  if(rows.has(id)){rows.set(id,null);malformed++;continue}
  rows.set(id,{id,type,reportedAt,location,...chpRoute(location),markerPoint:qmMarkerPoint(body)});
 }
 return {status:!places.length?'unverified':malformed?'partial':'complete',rows,listed:places.length,rejected:places.length-[...rows.values()].filter(Boolean).length};
}
export async function readQuickMapIncidents(fetcher,now,corroboration=null){
 const base={sourceUrl:CHP_QUICKMAP,checkedAt:new Date(now).toISOString(),state:'unavailable'};
 try{
  const r=await fetcher(CHP_QUICKMAP,{headers:{Accept:'application/vnd.google-earth.kml+xml, application/xml','Cache-Control':'no-cache'},signal:AbortSignal.timeout(5500)});
  const clock=chpResponseClock(r,now,true),meta={...base,...clock};
  if(!r.ok)return {check:{...meta,httpStatus:r.status,transportFailure:'http-status'}};
  if(clock.timeState!=='checked')return {check:{...meta,state:clock.timeState,reason:clock.timeReason}};
  if(Number(r.headers.get('content-length'))>3000000)return {check:{...meta,reason:'Oversize QuickMap response'}};
  const kml=await r.text();
  const result=parseQuickMapIncidents(kml,now,corroboration?await corroboration:new Set());
  return {rows:result.rows,check:{...meta,state:result.status,count:[...result.rows.values()].filter(Boolean).length,...(Number.isSafeInteger(result.listed)?{listed:result.listed,rejected:result.rejected}:{})}};
 }catch(e){return {check:{...base,...sourceTransportFailure(e)}}}
}
const sameTicketLocation=(a,b)=>String(a||'').toUpperCase().replace(/\s+/g,' ').replace(/\s*\/\s*/g,' / ').trim()===String(b||'').toUpperCase().replace(/\s+/g,' ').replace(/\s*\/\s*/g,' / ').trim();
const normalizedType=v=>String(v||'').toUpperCase().replace(/^(?:\d{3,4}|CZP)-/,'').replace(/TRFC/g,'TRAFFIC').replace(/UNKN INJ/g,'UNKNOWN INJURY').replace(/NO INJ\b/g,'NO INJURY').replace(/\s+/g,' ').trim();
function ticketAgreement(i,r){
 if(!r)return false;
 return i.road===r.road&&i.direction===r.direction&&i.reportedAt===r.reportedAt&&sameTicketLocation(i.location,r.location)&&normalizedType(i.type)===normalizedType(r.type);
}
// An HTTP fetch timestamp is not a new source receipt. Prefer the actual
// Last-Modified clock, otherwise use a fresh origin response Date (not a
// known cached response). Compare only clocks from the same presentation.
function dispatchReceiptClocks(current,center,last,checked){
 const c=current.coverage.find(x=>x.center===center&&x.status==='ok');
 if(!c)return {};
 const out={};
 const add=(source,receipt)=>{
  if(receipt?.timeState!=='checked')return;
  const field=receipt.lastModified?'lastModified':'responseDate';
  if(field==='responseDate'&&receipt.ageSeconds>0)return;
  const at=Date.parse(receipt[field]);
  if(Number.isFinite(at)&&at>last&&at<=checked+60000)out[source+':'+field]=new Date(at).toISOString();
 };
 if(c.sourceMode!=='dispatch XML'||c.mobileStatus==='ok')add('mobile',c.mobileCheck);
 if(current.dispatchCheck?.centers?.some(x=>x.center===center&&x.status==='ok'))add('xml',current.dispatchCheck);
 return out;
}
function attachTicketSources(incidents,mobile,dispatch,quickMap,checkedAt){
 const collect=(groups,id)=>groups.flatMap(g=>g.rows.filter(r=>r.id===id).map(r=>({r,g})));
 for(const i of incidents){
  const reports=[];
  for(const [presentation,groups,link] of [['CHP mobile',mobile,i.sourceUrl],['CHP dispatch XML',dispatch,CHP_DISPATCH]]){
   const matches=collect(groups,i.id);
   if(matches.length)reports.push({presentation,sourceUrl:link,id:i.id,checkedAt,reportedAt:matches[0].r.reportedAt,
    state:matches.every(({r})=>ticketAgreement(i,r))?'matched':'disputed',location:matches[0].r.location,type:matches[0].r.type,centers:[...new Set(matches.map(x=>x.g.center))]});
   else {
    // The exact ticket is still listed, but this presentation did not
    // establish an in-scope usable header. It is neither an absence nor
    // an independently proven contradiction. Never publish its unscoped text.
    const listed=groups.filter(g=>['ok','partial'].includes(g.status)&&g.ticketIds?.includes(i.id));
    if(listed.length)reports.push({presentation,sourceUrl:link,id:i.id,checkedAt,reportedAt:null,state:'scope-unverified',location:null,type:null,centers:[...new Set(listed.map(g=>g.center))]});
   }
  }
  if(quickMap?.rows?.has(i.id)){
   const r=quickMap.rows.get(i.id);
   reports.push({presentation:'Caltrans QuickMap',sourceUrl:CHP_QUICKMAP,id:i.id,checkedAt:quickMap.check.checkedAt,
    reportedAt:r?.reportedAt||null,location:r?.location||null,type:r?.type||null,state:ticketAgreement(i,r)?'matched':'disputed',republished:true});
  }
  i.sourceReports=reports;
  i.sourceAgreement=reports.some(r=>r.state==='disputed')?'disputed':reports.some(r=>r.state==='scope-unverified')?'scope-unverified':reports.length===3?'three-presentations':reports.length>1?'two-presentations':'single-presentation';
  // Do not let contradictory same-ID content create a new inferred lane fact.
  if(['disputed','scope-unverified'].includes(i.sourceAgreement)){delete i.detail;delete i.point;}
 }
}
export function reconcileChpHistory(current,prior,now=Date.now()){
 const {quickMapInventory,dispatchTicketInventory,...publicCurrent}=current;
 const known=new Map(),currentIds=new Set(current.incidents.map(i=>i.id));
 for(const i of prior||[])if(i?.id&&Number.isFinite(Date.parse(i.lastSeenAt))&&Date.parse(i.lastSeenAt)<=now&&now-Date.parse(i.lastSeenAt)<=24*3600000)known.set(i.id,i);
 for(const i of current.incidents)known.set(i.id,{...i,lastSeenAt:current.retrievedAt});
 // A prior incident is not active, but disappearance requires two distinct
 // successful observations of its original dispatch center, separated by
 // at least 45 seconds. A map-only listing, failed center, cached clock or
 // elapsed time is not evidence of a second dispatch absence.
 const checked=Date.parse(current.retrievedAt);
 for(const [id,i] of known){
  if(currentIds.has(id))continue;
  const last=Date.parse(i.lastSeenAt),valid=Number.isFinite(checked)&&checked>last&&checked<=now+60000;
  const previousCheck=Date.parse(i.reconciliationCheckedAt);
  if(Number.isFinite(previousCheck)&&(!valid||checked<=previousCheck))continue;
  const complete=valid&&current.coverage.some(c=>c.center===(i.listedBy||i.center)&&c.status==='ok');
  const clocks=complete?dispatchReceiptClocks(current,i.listedBy||i.center,last,checked):{};
  const priorClocks=i.dispatchAbsenceReceipts||{},nextClocks={...priorClocks};
  let second=false;
  for(const [key,at] of Object.entries(clocks)){
   const baseline=priorClocks[key],first=Date.parse(baseline?.checkedAt);
   if(baseline&&Number.isFinite(first)&&first>last&&first<=checked&&Date.parse(baseline.at)>last){
    if(Date.parse(at)>Date.parse(baseline.at)&&checked-first>=45000)second=true;
   }else nextClocks[key]={at,checkedAt:current.retrievedAt};
  }
  let next={...i};
  // Scope loss is a positive ID sighting, not an absence: reset both clocks.
  const listed=valid?dispatchTicketInventory?.get(id):null;
  if(listed?.length){
   next.dispatchScopeReceipt={checkedAt:current.retrievedAt,presentations:listed};
   delete next.dispatchAbsentSince;delete next.missingSince;delete next.dispatchAbsenceReceipts;
  }else if(Object.keys(clocks).length){
   next={...next,dispatchAbsenceReceipts:nextClocks,dispatchAbsentSince:i.dispatchAbsentSince||current.retrievedAt,missingSince:i.missingSince||current.retrievedAt};
   delete next.dispatchScopeReceipt;
  }
  const retain=state=>known.set(id,{...next,reconciliationState:state,...(valid?{reconciliationCheckedAt:current.retrievedAt}:{})});
  if(valid&&quickMapInventory?.has(id)){
   const q=quickMapInventory.get(id),matched=ticketAgreement(i,q);
   next={...next,quickMapPresence:matched?'still-listed':'disputed',quickMapCheckedAt:current.quickMapCheck?.checkedAt};
   // Only the exact public header of this previously scoped ticket.
   // Do not copy raw dispatch notes, coordinates or inferred lane impact.
   next.quickMapReport=q&&q.id===id&&current.quickMapCheck?.checkedAt===current.retrievedAt?
    {id,checkedAt:current.retrievedAt,reportedAt:q.reportedAt,location:q.location,type:q.type,state:matched?'matched':'disputed'}:null;
   if(next.quickMapReport){
    const differences=[];
    if(q.road&&i.road!==q.road)differences.push('road');
    if(q.direction&&i.direction!==q.direction)differences.push('direction');
    if(i.reportedAt!==q.reportedAt)differences.push('report time');
    if(!sameTicketLocation(i.location,q.location))differences.push('location');
    if(normalizedType(i.type)!==normalizedType(q.type))differences.push('incident type');
    next.quickMapDifferences={fields:differences,routeOrDirectionUnidentified:!q.road||!q.direction};
   }else delete next.quickMapDifferences;
   retain(listed?.length?'dispatch-ticket-scope-unverified':matched?'quickmap-still-listed':'quickmap-disputed');continue;
  }
  if(current.quickMapCheck){
   if(current.quickMapCheck.state!=='complete'){retain(listed?.length?'dispatch-ticket-scope-unverified':'quickmap-unverified');continue;}
   if(valid&&next.quickMapPresence){delete next.quickMapPresence;delete next.quickMapCheckedAt;delete next.quickMapReport;delete next.quickMapDifferences;}
  }
  if(listed?.length){retain('dispatch-ticket-scope-unverified');continue;}
  if(!valid){retain('awaiting-new-dispatch-receipt');continue;}
  if(!complete){retain('dispatch-center-unverified');continue;}
  if(!Object.keys(clocks).length||Object.entries(clocks).every(([key,at])=>priorClocks[key]&&Date.parse(at)<=Date.parse(priorClocks[key].at))){retain('awaiting-new-dispatch-receipt');continue;}
  if(!second){retain('awaiting-second-dispatch-check');continue;}
  known.delete(id);
 }
 const priorIncidents=[...known.values()].filter(i=>!currentIds.has(i.id)).map(i=>({...i,unverified:true})).sort((a,b)=>b.lastSeenAt.localeCompare(a.lastSeenAt));
 const mapOnly=(publicCurrent.quickMapCandidates||[]).filter(i=>!known.has(i.id));
 return {snapshot:{...publicCurrent,quickMapCandidates:mapOnly.slice(0,50),quickMapCandidateCount:mapOnly.length,priorIncidents},history:[...known.values()].slice(-150)};
}
export async function fetchChpIncidents(fetcher=fetch,now=Date.now(),withDetails=false,allowFallback=false,{dispatchFirst=false,reconcileSources=false,clock=()=>performance.now()}={}){
 const retrievedAt=new Date(now).toISOString();
 const started=clock(),checkTime=()=>+now+Math.max(0,Math.floor(clock()-started));
 let dispatch=[],dispatchRead=null;
 let resolveQuickMapFsp;
 const quickMapFsp=reconcileSources?new Promise(resolve=>{resolveQuickMapFsp=resolve}):null;
 const quickMapPromise=reconcileSources?readQuickMapIncidents(fetcher,+now,quickMapFsp):null;
 let dispatchPromise=null;
 const loadDispatch=async timeout=>{
  const checked=checkTime();
  dispatchRead=await readDispatchXML(fetcher,checked,timeout);
  if(dispatchRead.xml){
   dispatch=parseChpDispatch(dispatchRead.xml,checked);
   dispatchRead.check={...dispatchRead.check,state:dispatch.length===4&&dispatch.every(d=>d.status==='ok')?'complete':dispatch.length?'partial':'unverified',
    centers:dispatch.map(d=>({center:d.center,status:d.status,count:d.rows.length})),...(!dispatch.length?{reason:'No verified scoped XML dispatch centers'}:{})};
  }
 };
 // Scheduled reads prefer one official all-center XML response (instead of
 // four simultaneous mobile requests and a late 3s XML fallback).
 // Missing/stale/partial centers can use the regular mobile source when
 // permitted. A denied XML response does not trigger alternate requests.
 if(allowFallback&&dispatchFirst){
  await loadDispatch(7000);
  const first=dispatchRead.check;
  // An actual scheduled transport timeout was followed by four mobile
  // transport timeouts. Try the same official all-center URL once more
  // before fanning out; never retry a denial, stale or malformed listing.
  if(!first.accessRefused&&first.state==='unavailable'&&['timeout','aborted','network-error'].includes(first.transportFailure)){
   await loadDispatch(3000);
   dispatchRead.check={...dispatchRead.check,attempts:2,firstAttempt:first};
  }
 }
 else if(reconcileSources)dispatchPromise=loadDispatch(5500);
 const groups=await Promise.all(Object.entries(CHP_CENTERS).map(async([center,name])=>{
  const sourceUrl=CHP_URL+'?DispatchId='+center;
  const base={center,name,sourceUrl,checkedAt:retrievedAt};let check={},attempts=0,attemptAt=+now;
  const unknown=(reason,receipt={})=>({...base,checkedAt:new Date(attemptAt).toISOString(),status:'unknown',reason,rows:[],mobileCheck:{...check,...receipt,checkedAt:new Date(attemptAt).toISOString(),attempts}});
  if(dispatchFirst&&dispatchRead){
   const d=dispatch.find(x=>x.center===center);
   if(d?.status==='ok')return {...d,checkedAt:dispatchRead.check.checkedAt};
   if([401,403,429,451].includes(dispatchRead.check.httpStatus)||dispatchRead.check.accessRefused)return {...base,checkedAt:dispatchRead.check.checkedAt,sourceUrl:CHP_DISPATCH,status:'unknown',reason:'Official dispatch access refused; mobile not requested',rows:[]};
  }
  // Four centers run concurrently. Reserve 3s for optional dispatch details
  // within the 13s web deadline. Never retry an HTTP or policy refusal.
  for(const timeout of [6000,withDetails?3000:5000]){
   let html;attempts++;attemptAt=checkTime();
   try{
    const response=await fetcher(sourceUrl,{headers:{Accept:'text/html','Cache-Control':'no-cache'},signal:AbortSignal.timeout(timeout)});
    check=chpResponseClock(response,attemptAt,!!response.url);
    if(!response.ok)return unknown('CHP HTTP '+response.status,{transportFailure:'http-status',httpStatus:response.status});
    if(check.timeState!=='checked')return unknown('Stale or invalid CHP response time');
    html=await response.text();
   }catch(error){
    check=sourceTransportFailure(error);
    if(/NotAllowedError|SecurityError|denied|blocked|not allowed|forbidden|unauthorized|restricted|EACCES|EPERM/i.test(String(error))){check.accessRefused=true;break}
    if(!/TimeoutError|AbortError|NetworkError|TypeError/.test(error?.name)&&!/timed? ?out|network|socket|fetch failed|ECONN|EAI_AGAIN|ETIMEDOUT/i.test(String(error)))break;
    continue;
   }
   try{return {...base,checkedAt:new Date(attemptAt).toISOString(),...chpParse(html,center,attemptAt),mobileCheck:{...check,checkedAt:new Date(attemptAt).toISOString(),attempts}}}
   catch{return unknown('Unrecognized CHP list')}
  }
  return unknown('CHP request failed');
 }));
 // A failed alternate read must leave a receipt, not disappear into an
 // empty array. Reuse that one response for any detail supplement.
 if(dispatchPromise)await dispatchPromise;
 if(allowFallback&&!dispatchRead&&groups.some(g=>g.status!=='ok')&&!groups.some(g=>g.mobileCheck?.accessRefused||[401,403,429,451].includes(g.mobileCheck?.httpStatus)))await loadDispatch(3000);
 const reconciled=groups.map(g=>{const d=dispatch.find(x=>x.center===g.center);if(!d)return g;
  // A fresh alternate listing cannot erase a valid incident in the other
  // listing. The two sources are checked at different moments; unmatched
  // incidents are evidence of incomplete reconciliation, not lane clearance.
  const mobile=new Map(g.rows.map(i=>[i.id,i])),xml=new Map(d.rows.map(i=>[i.id,i]));
  const missingInXML=d.status==='ok'?[...mobile.keys()].filter(id=>!xml.has(id)):[];
  const missingInMobile=g.status==='ok'?[...xml.keys()].filter(id=>!mobile.has(id)):[];
  const differs=missingInXML.length>0||missingInMobile.length>0;
  if(g.status==='ok'&&!differs)return g;
  const rows=[...new Map([...d.rows,...g.rows].map(i=>[i.id,i])).values()];
  return {...d,rows,status:differs?'partial':d.status,mobileStatus:g.status,mobileReason:g.reason,mobileCheck:g.mobileCheck,checkedAt:dispatchRead.check.checkedAt,...(differs?{reason:'Fresh mobile and dispatch listings differ; unmatched incidents retained',listingConflict:true,missingInXML,missingInMobile}:{})};
 });
 // Keep raw ID presence internal. Only exact previously scoped tickets can
 // consume this evidence in history reconciliation; unrelated IDs never enter
 // the public current or prior incident listings.
 const dispatchTicketInventory=new Map();
 for(const g of [...groups,...dispatch]){
  if(!['ok','partial'].includes(g.status))continue;
  const presentation=g.sourceMode==='dispatch XML'?'CHP dispatch XML':'CHP mobile';
  for(const id of g.ticketIds||[]){
   const receipts=dispatchTicketInventory.get(id)||[];
   if(!receipts.some(x=>x.center===g.center&&x.presentation===presentation))receipts.push({center:g.center,presentation});
   dispatchTicketInventory.set(id,receipts);
  }
 }
 const disputedIds=new Set([...groups,...dispatch].flatMap(g=>g.disputedTicketIds||[]));
 const disputedCenters=new Set([...groups,...dispatch].filter(g=>(g.disputedTicketIds||[]).length||g.rows.some(i=>disputedIds.has(i.id))).map(g=>g.center));
 const coverage=reconciled.map(({rows,ticketIds,disputedTicketIds,...source})=>({...source,count:rows.filter(i=>!disputedIds.has(i.id)).length,...(disputedCenters.has(source.center)?{status:'partial',reason:'Conflicting duplicate CHP ticket records; affected status withheld'}:{})}));
 const incidents=[...new Map(reconciled.flatMap(g=>g.rows).filter(i=>!disputedIds.has(i.id)).sort((a,b)=>Number(!!b.fallbackSource)-Number(!!a.fallbackSource)).map(i=>[i.id,i])).values()].sort((a,b)=>b.reportedAt.localeCompare(a.reportedAt));
 if(withDetails&&incidents.length){
  if(!dispatchRead&&!groups.some(g=>g.mobileCheck?.accessRefused||[401,403,429,451].includes(g.mobileCheck?.httpStatus)))dispatchRead=await readDispatchXML(fetcher,+now);
  addChpDetails(incidents,dispatchRead?.xml,+now);
 }
 if(resolveQuickMapFsp)resolveQuickMapFsp(corroboratedQuickMapFspIds(dispatchRead?.xml));
 const quickMap=quickMapPromise?await quickMapPromise:null;
 const quickMapCandidates=scopedQuickMapCandidates(quickMap?.rows,quickMap?.check,incidents,dispatchTicketInventory,disputedIds,+now);
 // A map-only positive listing makes the corresponding center incomplete,
 // even when a primary listing succeeded. No new alert event or full coverage.
 for(const c of coverage){
  const count=quickMapCandidates.filter(i=>i.center===c.center).length;
  if(count){c.quickMapOnlyCount=count;if(c.status==='ok'){c.status='partial';c.reason='Additional scoped QuickMap listing not verified by dispatch';}}
 }
 if(reconcileSources){
  attachTicketSources(incidents,groups.filter(g=>g.sourceMode!=='dispatch XML'),dispatch,quickMap,retrievedAt);
  for(const c of coverage){
   const relevant=incidents.filter(i=>i.center===c.center||i.sourceReports.some(r=>r.centers?.includes(c.center)));
   const disputed=relevant.filter(i=>i.sourceAgreement==='disputed').map(i=>i.id),unscoped=relevant.filter(i=>i.sourceReports.some(r=>r.state==='scope-unverified')).map(i=>i.id);
   if(disputed.length){c.status=c.status==='unknown'?'unknown':'partial';c.reason='Same CHP ticket has differing source details; impacts unverified';c.ticketDisputes=disputed;}
   if(unscoped.length){
    c.status=c.status==='unknown'?'unknown':'partial';
    if(!disputed.length)c.reason='Same CHP ticket listed without verified road scope in another presentation';
    c.ticketScopeUnverified=unscoped;
   }
  }
 }
 return {retrievedAt,incidents,coverage,...(reconcileSources?{dispatchTicketInventory}:{}),dispatchCheck:dispatchRead?.check||null,...(quickMap?{quickMapCheck:quickMap.check,quickMapInventory:quickMap.rows,quickMapCandidates}:{}),partial:coverage.some(c=>c.status!=='ok'),unavailable:coverage.every(c=>c.status==='unknown')};
}
