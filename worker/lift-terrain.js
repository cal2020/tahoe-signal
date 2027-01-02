import {operationWatchStatus} from './operation-watch-status.js';
import {readRoseSourceReceipt,readResortReport} from './source-check.js';
// Public operational reports, independent of storage, subscriptions and email delivery.
import {RESORTS,extractVailLiftFeed,parseLiftFeed,withVailSummary,palisadesOperating,palisadesLabelConflict,parseRelay,operationClock,validOperationAsset,vailSkiingTrailRows} from './resorts.js';
import {parseRoseSnow,snowTime} from './snow.js';
const OPS_ROSE='https://skirose.com/feed/snow-report-xml';
const OPS_ROSE_PAGE='https://skirose.com/snow-report/';
const OPS_PAL=RESORTS.palisades.liftSource;
const OPS_AREAS={palisades:['Palisades Peak','Emigrant Peak','High Camp','Granite Peak','Snow King Peak','KT Peak'],alpine:['Summit Peak','Scott/Lakeview Peak','Sherwood Bowl']};
const opsDate=operationClock;
const blogDate=v=>{const iso=opsDate(v);if(iso)return iso;const m=String(v??'').match(/^(?:[A-Za-z]{3}, )?(\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) (GMT|UTC|[+-]\d{4})$/i);if(!m)return null;const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].toLowerCase())+1;return month?opsDate(m[3]+'-'+String(month).padStart(2,'0')+'-'+m[1].padStart(2,'0')+'T'+m[4]+':'+m[5]+':'+m[6]+(/^(?:UTC|GMT)$/i.test(m[7])?'Z':m[7])):null};
const opsText=v=>String(v??'').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
function opsTime(v){const s=opsText(v);if(!s||s==='--')return null;const t=s.match(/^(\d{1,2}):(\d{2})(?:\s*([AP]M))?$/i);if(!t)return null;let h=+t[1],m=+t[2],ap=t[3]?.toUpperCase();if(m>59||h>23||(ap&&(h<1||h>12)))return null;if(ap)h=h%12+(ap==='PM'?12:0);return (h%12||12)+':'+t[2]+' '+(h<12?'AM':'PM')}
function roseScheduledTime(v){return opsTime(opsText(v).match(/^SCHED(?:ULED)?(?: TO OPEN)?\s+(.*)$/i)?.[1])}
export function opsStatus(v){if(/^scheduled to open /i.test(opsText(v))&&roseScheduledTime(v))return 'Scheduled';const key=String(v??'').trim().toLowerCase().replace(/[\s_-]+/g,'');if(key==='open')return 'Open';if(/^(closedfortheday|closedforday|closedtoday|closedday)$/.test(key))return 'Closed for day';if(/^(?:closed|(?:wind|weather|patrol)closure)$/.test(key))return 'Closed';if(/^(onhold|hold|windhold|weatherhold|mechanicalhold|patrolhold)$/.test(key))return 'Hold';if(/^sched(?:uled)?(?:\d{1,2}:\d{2}(?:am|pm)?)?$/.test(key))return 'Scheduled';if(/^(?:delay|delayed|openingdelayed|delayedopening)$/.test(key))return 'Delayed';if(key==='anticipatedweatherimpact')return 'Weather risk';return 'Unknown'}
const opsUnique=items=>{
 const result=new Map();
 for(const row of items){
  const old=result.get(row.id);
  if(!old){result.set(row.id,row);continue}
  if(old.name!==row.name||old.status!==row.status||old.openTime!==row.openTime||old.closeTime!==row.closeTime||operationWatchStatus(old)!==operationWatchStatus(row)||old.sourceConflict||row.sourceConflict){
   result.set(row.id,{...old,status:'Unknown',rawStatus:'Conflicting official records: '+[old.rawStatus||old.status,row.rawStatus||row.status].join(' / '),sourceConflict:true,openTime:null,closeTime:null,...('groomed' in old?{groomed:null}:{})});
  }else if('groomed' in old&&old.groomed!==row.groomed)result.set(row.id,{...old,groomed:null});
 }
 return [...result.values()];
};
function opsReport(id,source,issuedAt,lifts,trails,extra={}){
 if(!lifts.length)throw Error('No published lifts');
 return {id,source,issuedAt,observedAt:new Date().toISOString(),lifts,terrain:trails===null?null:{open:trails.filter(t=>t.status==='Open').length,closed:trails.filter(t=>t.status.startsWith('Closed')).length,unknown:trails.filter(t=>!['Open','Closed','Closed for day'].includes(t.status)).length,total:trails.length,trails},...extra};
}
export function parseVailOperations(html,id){
 const feed=extractVailLiftFeed(html,id),issuedAt=opsDate(feed.Date);
 const lifts=opsUnique(feed.Lifts.map(l=>({id:String(l.Id),name:String(l.Name),area:opsText(l.Mountain),status:opsStatus(l.Status),rawStatus:opsText(l.Status),openTime:opsTime(l.OpenTime),closeTime:opsTime(l.CloseTime)})));
 const skiingRows=vailSkiingTrailRows(feed),trails=opsUnique((skiingRows||[]).map(({trail:t,area})=>({id:String(t.Id),name:String(t.Name),area:opsText(area),status:t.IsOpen===true?'Open':t.IsOpen===false?'Closed':'Unknown',difficulty:opsText(t.Difficulty),groomed:typeof t.IsGroomed==='boolean'?t.IsGroomed:null})));
 const hours=opsText(html.match(/class="[^"]*terrain_summary__hours_body[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1]).replace(/^OPEN\s*/i,'')||null;
 let notice=null;try{const a=JSON.parse(html.match(/FR\.sitewideAlertData\s*=\s*([^\n]+);/)?.[1]||'{}').SitewideAlert;const msg=opsText(a?.TitleAndBody);if(msg)notice={text:msg.slice(0,1200),source:RESORTS[id].liftSource,issuedAt:null}}catch{}
 return withVailSummary(opsReport(id,RESORTS[id].liftSource,issuedAt,lifts,trails.length?trails:null,{notice,hours,hoursSource:RESORTS[id].liftSource,...(skiingRows===null?{terrainInventoryInvalid:true}:{}),terrainNote:skiingRows===null?'Official trail inventory could not be verified; current counts withheld.':'Counts from the resort’s listed skiing trails (not lift availability).'}),html);
}
export function parsePalOperations(data,now=new Date()){
 const r=data.Resorts?.find(x=>x.Name==='Palisades Tahoe');if(!r||!Array.isArray(r.MountainAreas)||r.MountainAreas.some(a=>typeof a?.Name!=='string'||!a.Name.trim()))throw Error('Invalid Palisades feed');
 const day=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',weekday:'long'}).format(now);
 return Object.entries(OPS_AREAS).map(([id,names])=>{
  const areas=r.MountainAreas.filter(a=>names.includes(a?.Name));
  if(areas.some(a=>!Array.isArray(a.Lifts)||!a.Lifts.every(validOperationAsset)))return {id,source:OPS_PAL,unavailable:true,invalidInventory:true};
  const lifts=opsUnique(areas.flatMap(a=>a.Lifts.map(l=>({id:String(l.Id),name:l.Name,area:a.Name,status:palisadesOperating(l)?'Open':opsStatus(l.StatusEnglish||l.Status),rawStatus:opsText(l.Status||l.StatusEnglish),openTime:opsTime(l.Hours?.[day]?.Open),closeTime:opsTime(l.Hours?.[day]?.Close),updatedAt:opsDate(l.UpdateDate),...(palisadesLabelConflict(l)?{...palisadesLabelConflict(l),openTime:null,closeTime:null}:{})}))));
  const invalidTrails=areas.some(a=>a.Trails!=null&&(!Array.isArray(a.Trails)||!a.Trails.every(validOperationAsset))||a.Trails==null&&a.TotalTrailsCount>0);
  const trails=invalidTrails?[]:opsUnique(areas.flatMap(a=>(a.Trails||[]).map(t=>({id:String(t.Id),name:t.Name,area:a.Name,status:opsStatus(t.StatusEnglish||t.Status),difficulty:opsText(t.Difficulty),groomed:t.Grooming==='Yes',updatedAt:opsDate(t.UpdateDate),...(palisadesLabelConflict(t)?{...palisadesLabelConflict(t),groomed:null}:{})}))));
  if(!lifts.length)return {id,source:OPS_PAL,unavailable:true};
  const report=opsReport(id,OPS_PAL,opsDate(r.LastUpdate||data.LastUpdate),lifts,trails.length?trails:null,{hours:null,...(invalidTrails?{terrainInventoryInvalid:true}:{}),terrainNote:invalidTrails?'Official trail inventory could not be verified; current counts withheld.':'Individual ski-area trails; shared resort-wide totals are not used.'});
  // The source has explicit aggregate counts; if the named trails differ show both rather than hiding the discrepancy.
  if(report.terrain&&areas.every(a=>Number.isInteger(a.OpenTrailsCount)&&Number.isInteger(a.TotalTrailsCount))){report.terrain.publishedOpen=areas.reduce((n,a)=>n+a.OpenTrailsCount,0);report.terrain.publishedTotal=areas.reduce((n,a)=>n+a.TotalTrailsCount,0)}
  return report;
 });
}
export function parseRoseOperations(xml){
 const r=parseRoseSnow(xml),lifts=opsUnique(r.lifts.map(l=>({id:l.name,name:l.name,area:'',status:opsStatus(l.status),rawStatus:l.status,openTime:roseScheduledTime(l.status),closeTime:null})));
 return opsReport('rose',OPS_ROSE,r.issuedAt,lifts,null,{notice:r.chutes.notes?{text:r.chutes.notes,source:'https://skirose.com/snow-report-lite/',issuedAt:r.issuedAt}:null,hours:null,terrainNote:'The official Mt. Rose XML feed publishes grooming, parks and chutes, not current open ski trail counts. Groomed does not mean open.',zones:[{name:'Chutes gates',status:opsStatus(r.chutes.status),rawStatus:r.chutes.status,note:r.chutes.notes},...r.terrainParks.map(t=>({name:t.name,status:opsStatus(t.status),rawStatus:t.status}))]});
}
// The HTML report contains explicit run-open/closed symbols in a separate
// grooming table. The XML's grooming-only tags alone cannot establish access.
// The page says grooming is updated by 7 AM daily, but supplies no separate
// trail issue clock. Keep the named listing separate from current terrain.
function roseDiv(html,start){
 if(start<0)return null;
 const tags=/<\/?div\b[^>]*>/gi;tags.lastIndex=start;let depth=0;
 for(let m;(m=tags.exec(html));){
  if(m.index!==start&&!depth)return null;
  if(m[0].startsWith('</')){if(--depth===0)return html.slice(start,tags.lastIndex)}
  else depth++;
 }
 return null;
}
const roseStatusIcon=/<img\b[^>]*\bdata-src="https:\/\/skirose\.com\/wp-content\/uploads\/2022\/10\/([a-z0-9-]+)\.svg"[^>]*>/i;
// Compare the normalized path geometry to the operator's public open.svg.
// This is identification of an icon, never a color-based inference.
const roseOpenPath='M517.6,790.9L285.1,558.5c-65.2-65.2-171-65.2-236.2,0l0,0c-65.2,65.2-65.2,171,0,236.2l350.6,350.6c65.2,65.2,171,65.2,236.2,0l118.1-118.1l742-742c65.2-65.2,65.2-171,0-236.2l0,0c-65.2-65.2-171-65.2-236.2,0L517.6,790.9L517.6,790.9z';
function roseTrailIcon(cell){
 const image=cell.match(roseStatusIcon)?.[1];
 if(image)return image==='open'?'Open':image==='closed'?'Closed':'Unknown';
 const path=cell.match(/<path\b[^>]*\bd="([^"]+)"/i)?.[1]?.replace(/\s+/g,'');
 return /<svg\b/.test(cell)&&path===roseOpenPath?'Open':'Unknown';
}
function rosePageTerrain(html,issuedAt,checkedAt){
 const containers=[...html.matchAll(/<div class="fx-container">\s*<div class="fx-container-header">\s*Grooming Report\s*<\/div>/g)];
 if(containers.length!==1)return null;
 const section=roseDiv(html,containers[0].index);
 if(!section||!/<span>Open<\/span>/.test(section)||!/<span>Closed<\/span>/.test(section)||!/<span>Groomed<\/span>/.test(section))return null;
 const headers=[...section.matchAll(/<div class="fx-column-subheader">\s*(Main Side|Slide Bowl)\s*<\/div>/g)];
 if(headers.length!==2||headers[0][1]!=='Main Side'||headers[1][1]!=='Slide Bowl')return null;
 const trails=[];
 for(let i=0;i<headers.length;i++){
  const area=headers[i][1],part=section.slice(headers[i].index,headers[i+1]?.index||section.length);
  const groups=[...part.matchAll(/<div class="fx-table-row fx-table-header">[\s\S]*?<span[^>]*>\s*(Black|Blue|Green)\s+[^<]*Terrain\s*<\/span>/g)];
  if(groups.map(g=>g[1]).join(',')!==(area==='Main Side'?'Black,Blue,Green':'Black,Blue'))return null;
  for(let j=0;j<groups.length;j++){
   const difficulty=groups[j][1],table=part.slice(groups[j].index,groups[j+1]?.index||part.length);
   const rows=[...table.matchAll(/<div class="fx-table-row fx-table-groom">/g)];
   for(const row of rows){
    const block=roseDiv(table,row.index);
    const cells=block?[...block.matchAll(/<div class="fx-table-cell"[^>]*>([\s\S]*?)<\/div>/g)]:[];
    if(cells.length!==3)return null;
    const name=opsText(cells[1][1]);if(!name)return null;
    trails.push({id:area+':'+name,name,area,difficulty,status:roseTrailIcon(cells[0][1]),groomed:cells[2][1].trim()?cells[2][1].match(roseStatusIcon)?.[1]==='groomed-v2'?true:null:false});
   }
  }
 }
 if(!trails.length||trails.length!==[...section.matchAll(/<div class="fx-table-row fx-table-groom">/g)].length||new Set(trails.map(t=>t.id)).size!==trails.length)return null;
 return {source:OPS_ROSE_PAGE,pageIssuedAt:issuedAt,checkedAt,issuedAt:null,timeUnverified:true,open:trails.filter(t=>t.status==='Open').length,closed:trails.filter(t=>t.status==='Closed').length,unknown:trails.filter(t=>t.status==='Unknown').length,groomed:trails.filter(t=>t.groomed===true).length,total:trails.length,trails};
}
export function parseRosePageOperations(html){
 html=String(html||'');
 const dates=[...html.matchAll(/<div\b[^>]*class="weather-updated"[^>]*>([\s\S]*?)<\/div>/gi)];
 const issuedAt=dates.length===1?snowTime(opsText(dates[0][1]).replace(/^Updated:\s*/i,'')):null;
 if(!issuedAt)throw Error('Mt. Rose dated page unavailable');
 const start=html.search(/<div id="lift-status" class="report-block lift-status">/i),block=roseDiv(html,start);
 if(!block)throw Error('Mt. Rose lift table unavailable');
 const raw=[...block.matchAll(/<div class="rose-data pad-12 row data b-border">/g)],lifts=raw.map(m=>{
  const row=roseDiv(block,m.index),name=opsText(row?.match(/<div class="rose-name">([\s\S]*?)<\/div>/)?.[1]),status=opsText(row?.match(/<div class="column column-status">([\s\S]*?)<\/div>/)?.[1]);
  if(!name||!status)throw Error('Incomplete lift row');
  return {id:name,name,area:'',status:opsStatus(status),rawStatus:status,openTime:roseScheduledTime(status),closeTime:null};
 });
 if(!lifts.length||new Set(lifts.map(l=>l.id)).size!==lifts.length)throw Error('Missing or duplicate lift inventory');
 const chutes=html.match(/<h3\b[^>]*>\s*Chutes STATUS\s*(?:&#8211;|&ndash;|–|-)\s*([^<]+)<\/h3>/i),zones=chutes?[{name:'Chutes gates',status:opsStatus(chutes[1]),rawStatus:opsText(chutes[1])}]:[];
 const report=opsReport('rose',OPS_ROSE_PAGE,issuedAt,lifts,null,{zones,hours:null,terrainNote:'The daily named trail listing has no separate issue time; it does not verify current skiing access.'});
 return {...report,terrainListing:rosePageTerrain(html,issuedAt,report.observedAt)};
}
// The snow and operations checks share the exact official XML and HTML sources.
// During one hourly sweep, share a successful read (or the same in-flight
// request) and allow no more than one repeat of a transient transport failure.
// Do not cache between sweeps, and never retry an explicit 4xx response.
const roseRejected=error=>/\b4\d\d\b/.test(String(error?.message));
export function shareHourlyRoseXML(fetchText){
 const requests=new Map();
 return url=>{
  if(url!==OPS_ROSE&&url!==OPS_ROSE_PAGE)return fetchText(url);
  const entry=requests.get(url)||{pending:null,attempts:0};requests.set(url,entry);
  if(!entry.pending){
   entry.attempts++;
   entry.pending=Promise.resolve().then(()=>fetchText(url)).catch(error=>{
    if(entry.attempts<2&&!roseRejected(error))entry.pending=null;
    throw error;
   });
  }
  return entry.pending;
 };
}
async function readRoseOperations(fetchText,source=OPS_ROSE,parse=parseRoseOperations){
 const {ok,text:body,checkedAt,observedAt,attempts,transportFailure,httpStatus}=await readRoseSourceReceipt(fetchText,source);
 if(!ok)return {id:'rose',source,unavailable:true,operationCheck:{state:'source-unavailable',checkedAt,attempts,...(transportFailure?{transportFailure}:{}),...(httpStatus?{httpStatus}:{})}};
 // A returned bad report is a schema/availability issue, not another
 // transport attempt. Preserve the original receipt time when parsed later.
 try{
  const report=parse(body);
  if(!report.issuedAt)throw Error('Missing official report time');
  return {...report,observedAt,...(report.terrainListing?{terrainListing:{...report.terrainListing,checkedAt}}:{}),operationCheck:{state:'report-read',checkedAt,attempts}};
 }catch{return {id:'rose',source,unavailable:true,operationCheck:{state:'dated-report-unverified',checkedAt,attempts}}}
}

async function fetchRoseOperations(fetchText){
 const [xml,page]=await Promise.all([readRoseOperations(fetchText),readRoseOperations(fetchText,OPS_ROSE_PAGE,parseRosePageOperations)]);
 const checks=[xml,page].map(r=>({source:r.source,issuedAt:r.issuedAt||null,...r.operationCheck}));
 const valid=[xml,page].filter(r=>!r.unavailable&&r.issuedAt).sort((a,b)=>Date.parse(b.issuedAt)-Date.parse(a.issuedAt));
 if(!valid.length)return {...xml,officialOperationSources:checks};
 const primary=valid[0],other=valid[1];
 let lifts=primary.lifts,zones=primary.zones;
 if(other?.issuedAt===primary.issuedAt){
  const byName=new Map(other.lifts.map(l=>[l.id,l]));
  lifts=primary.lifts.map(l=>{
   const alt=byName.get(l.id);
   if(!alt||alt.status!==l.status||operationWatchStatus(alt)!==operationWatchStatus(l)||alt.openTime!==l.openTime)return {...l,reportedStatus:l.status,status:'Unknown',openTime:null,closeTime:null,sourceConflict:true,rawStatus:'Conflicting official records: '+l.rawStatus+' / '+(alt?.rawStatus||'not listed')};
   return l;
  });
  zones=zones?.map(z=>{const alt=other.zones?.find(a=>a.name===z.name);return alt&&(alt.status!==z.status||operationWatchStatus(alt)!==operationWatchStatus(z))?{...z,status:'Unknown',rawStatus:'Conflicting official records: '+z.rawStatus+' / '+alt.rawStatus,sourceConflict:true}:z});
  for(const alt of other.lifts)if(!primary.lifts.some(l=>l.id===alt.id))lifts.push({...alt,reportedStatus:alt.status,status:'Unknown',openTime:null,closeTime:null,sourceConflict:true,rawStatus:'Conflicting official records: not listed / '+alt.rawStatus});
 }
 return {...primary,lifts,zones,officialOperationSources:checks,terrainListing:page.terrainListing||null,terrainNote:page.terrainListing?'Daily named trail listing is separate; current trail issue time not published.':primary.terrainNote};
}
// Fetch the same official Vail page for either the normal sweep or a
// single targeted reread of a known publisher rollback.
export async function fetchVailOperation(id,read,saveReceipt=null){
 const source=RESORTS[id].liftSource;let legacy=null;
 const result=await readResortReport(()=>read(source),html=>{
  const modern=parseVailOperations(html,id);
  if(saveReceipt)try{
   const strict=parseLiftFeed(html,id),named=modern.lifts.map(l=>l.id).sort(),legacyIds=strict.lifts.map(l=>l.id).sort();
   if(strict.issuedAt===modern.issuedAt&&JSON.stringify(named)===JSON.stringify(legacyIds))legacy=strict;
  }catch{}
  return modern;
 });
 if(result.ok&&legacy)saveReceipt({id,source,observedAt:result.observedAt,report:legacy});
 return result.ok?{...result.report,observedAt:result.observedAt,operationCheck:result.check}:{id,source,unavailable:true,operationCheck:result.check};
}
export async function fetchPalOperations(read){
 const fail=(id,source,check)=>({id,source,unavailable:true,operationCheck:check});
  const config=await readResortReport(()=>read(RESORTS.palisades.configSource),text=>{
   const c=JSON.parse(text);if(!c.resortIds?.includes(61)||!c.bearerToken)throw Error('Invalid configuration');
   const u=new URL('https://mtnpowder.com/feed/v3.json');u.searchParams.set('bearer_token',c.bearerToken);u.searchParams.append('resortId[]','61');return u.href;
  });
  if(!config.ok){const check={...config.check,state:config.check.state==='report-invalid'?'configuration-invalid':'configuration-unavailable'};return [fail('palisades',OPS_PAL,check),fail('alpine',OPS_PAL,check)]}
  const result=await readResortReport(()=>read(config.report),text=>parsePalOperations(JSON.parse(text)));
  return result.ok?result.report.map(({invalidInventory,...r})=>({...r,observedAt:result.observedAt,operationCheck:invalidInventory?{...result.check,state:'report-invalid'}:result.check})):[fail('palisades',OPS_PAL,result.check),fail('alpine',OPS_PAL,result.check)];
}
export async function fetchLiftTerrain(fetchText,readSource=null,saveReceipts=null){
 const receipts=[];
 const read=url=>readSource?readSource(url):fetchText(url);
 const reports=await Promise.all([
 ...['heavenly','kirkwood','northstar'].map(async id=>[await fetchVailOperation(id,read,saveReceipts?r=>receipts.push(r):null)]),
 fetchPalOperations(read),
 (async()=>[await fetchRoseOperations(fetchText)])()]);
 // Persist only confirmed official public source reads. Failure to save
 // evidence cannot make a successful detailed source read unavailable.
 if(saveReceipts&&receipts.length)try{await saveReceipts(receipts)}catch{}
 return {reports:reports.flat(),retrievedAt:new Date().toISOString()};
}

// Dated first-party operations blog. The title and short excerpt are intentionally
// separate from current live lift status; older posts are never today's ETO.
// A dated operator decision is not a current lift status or a village closure.
const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
const ptDay=at=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(at);
const DATE_WORD='(?:'+MONTHS.join('|')+')';
const DATE_EXPRESSION='(?:'+DATE_WORD+'\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+20\\d{2})?|\\d{1,2}/\\d{1,2}(?:/20\\d{2})?)';
// A date without a year is resolved only near the observed/published Pacific
// calendar day. This prevents generic holiday schedules, stale posts and
// month/year rollover from creating a new closure.
export function nearbyOperatingDate(raw,at){
 const base=ptDay(at),day=Date.parse(base+'T12:00:00Z'),m=String(raw).match(/^(?:(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?|([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?)$/i);
 if(!m)return null;const month=m[1]?+m[1]-1:MONTHS.findIndex(x=>x.toLowerCase()===m[4].toLowerCase()),d=+(m[2]||m[5]),year=+(m[3]||m[6]||base.slice(0,4));
 if(month<0||month>11)return null;
 const dates=(m[3]||m[6]?[year]:[year-1,year,year+1]).map(y=>new Date(Date.UTC(y,month,d,12))).filter(x=>x.getUTCMonth()===month&&x.getUTCDate()===d&&Math.abs(+x-day)<=7*86400000).sort((a,b)=>Math.abs(+a-day)-Math.abs(+b-day));
 return dates[0]?.toISOString().slice(0,10)||null;
}
const notice=(date,areas,status,source,text,extra={})=>({date,areas,status,activity:'skiing and riding',source,text,...extra});
// The archived, independently verified notices are bounded to their exact date;
// they survive transient operator outages or homepage replacement. Dynamic
// later official notices supersede these records, never a raw lift tally.
export const verifiedSkiClosures=[
 notice('2026-12-30',['alpine','palisades'],'closed','https://blog.palisadestahoe.com/operations/december-29-operations-update/','All skiing and riding suspended on December 30 at Alpine and Olympic Valley. Village services limited.',{publishedDate:'2026-12-29'}),
 notice('2026-12-30',['rose'],'closed','https://skirose.com/snow-report/','Mt. Rose announced a December 30 closure due to damaging winds in its December 29, 6:18 PM report.',{publishedDate:'2026-12-29'}),
 notice('2026-12-30',['heavenly'],'closed','https://www.skiheavenly.com/explore-the-resort/about-the-resort/hours-of-operation','Heavenly closed December 30 due to the winter storm.',{archived:true}),
 notice('2026-12-30',['northstar'],'closed','https://www.northstarcalifornia.com/','Northstar announced a full-day December 30 closure due to severe weather.',{archived:true}),
 notice('2026-12-30',['kirkwood'],'closed','https://lists.merlins.org/archives/kwconditions/2026-December.txt','Kirkwood reported CLOSED FOR THE DAY (12/30) in its 9:05 AM relayed operations post.',{archived:true,relayed:true,issuedAt:'2026-12-30T17:05:48.000Z'})
];
const officialVailPages={
 heavenly:['https://www.skiheavenly.com/explore-the-resort/about-the-resort/hours-of-operation','https://www.skiheavenly.com/'],
 northstar:['https://www.northstarcalifornia.com/','https://www.northstarcalifornia.com/explore-the-resort/about-the-resort/hours-of-operation'],
 kirkwood:['https://www.kirkwood.com/','https://www.kirkwood.com/explore-the-resort/about-the-resort/hours-of-operation']
};
export function parseVailDatedClosures(html,id,source,at=Date.now()){
 if(!officialVailPages[id]?.includes(source))return [];
 const name=RESORTS[id].name,clean=String(html).replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ');
 const headings=[...clean.matchAll(/<h[1-5]\b[^>]*>([\s\S]*?)<\/h[1-5]>/gi)].map(m=>opsText(m[1]));
 const text=opsText(clean);
 // Match the resort itself, not a shop/road/lift, and require an explicit
 // calendar date. Read headline or first-person official closure sentence.
 const closed=new RegExp('^'+name+'(?:\\s+will be|\\s+is)?\\s+closed(?:\\s+(?:on|for the day))?\\s+(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?('+DATE_EXPRESSION+')\\b','i');
 const body=new RegExp('\\b'+name+'\\s+(?:will be|is)\\s+closed\\s+(?:on\\s+)?(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?('+DATE_EXPRESSION+')\\b','gi');
 const matches=[...headings.map(t=>({m:t.match(closed),text:t})).filter(r=>r.m),...[...text.matchAll(body)].map(m=>({m,text:m[0]}))];
 return [...new Map(matches.map(({m,text})=>{const date=nearbyOperatingDate(m[1],at);return [date,date?notice(date,[id],'closed',source,text.slice(0,240),{observedAt:new Date(at).toISOString()}):null]}).filter(([,c])=>c)).values()];
}
function parsePalOperationItem(item,now){
 const tag=name=>opsText((item.match(new RegExp('<'+name+'>([\\s\\S]*?)</'+name+'>','i'))?.[1]||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&#8217;/g,"’").replace(/&#8211;/g,'–').replace(/&#8230;/g,'…'));
 const title=tag('title'),source=tag('link'),issuedAt=blogDate(tag('pubDate'));
 if(!title||!issuedAt||!source.startsWith('https://blog.palisadestahoe.com/operations/')||Date.parse(issuedAt)>now+300000)return null;
 const body=tag('content:encoded')||tag('description'),publishedDate=ptDay(Date.parse(issuedAt)),closures=[],plans=[],observations=[];
 const add=(raw,areas,status,text,extra={})=>{const date=nearbyOperatingDate(raw,Date.parse(issuedAt));if(!date)return;const n=notice(date,areas,status,source,text,{publishedDate,issuedAt,...extra});(status==='closed'?closures:plans).push(n)};
 const dated=title.match(new RegExp('\\b('+DATE_WORD+'\\s+\\d{1,2})\\s+Mountain Closure\\b','i'));
 if(dated&&/closed for skiing and riding/i.test(body)&&/both Palisades and Alpine/i.test(body))add(dated[1],['alpine','palisades'],'closed','Official mountain closure for skiing and riding at both ski areas.');
 // A side-specific closure must not close the other mountain. The paired
 // Alpine intention is conditional and has no promised start time.
 const pal=body.match(new RegExp('(?:Mountain operations on the Palisades side|All lift and trail operations) will remain closed (?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?('+DATE_EXPRESSION+')','i'));
 if(pal){
  add(pal[1],['palisades'],'closed','All Palisades lift and trail operations will remain closed.',{parkingCancelled:/parking reservations for The Village at Palisades Tahoe will be automatically cancelled/i.test(body)});
  const alpine=body.match(/At Alpine, our intention is to open ([^.]{1,150}?)(?:, weather and conditions permitting)?\./i);
  if(alpine)add(pal[1],['alpine'],'conditional','Alpine intends to open '+alpine[1]+'. Weather and snow-safety permitting; significant delays expected. Opening is not guaranteed.',{parkingLimited:/parking capacity may also be reduced/i.test(body),openingTime:null});
 }
 const gust=body.match(/recorded gust of (\d{2,3}) mph at ([A-Za-z][A-Za-z .-]{2,40}?)(?:[.!;,])/i);
 if(gust&&+gust[1]<=250)observations.push({kind:'wind-gust',mph:+gust[1],place:gust[2].trim(),observedAt:null,issuedAt,source});
 return {title,source,issuedAt,excerpt:tag('description').split(/\s+/).slice(0,32).join(' ')+'…',closures,plans,observations,observedAt:new Date(now).toISOString()};
}
export function parseOperationsRSS(xml,now=Date.now()){
 const posts=[...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(m=>parsePalOperationItem(m[1],now)).filter(Boolean).sort((a,b)=>Date.parse(b.issuedAt)-Date.parse(a.issuedAt));
 if(!posts.length)throw Error('No operations post');
 const latest=posts[0],recent=posts.filter(p=>now-Date.parse(p.issuedAt)<=7*86400000);
 return {...latest,closures:recent.flatMap(p=>p.closures),plans:recent.flatMap(p=>p.plans),observations:recent.flatMap(p=>p.observations)};
}
export function mergeOperatingNotices(notices){
 const groups=new Map();for(const n of notices){if(!n?.date||!n.areas?.length)continue;for(const id of n.areas){const k=n.date+':'+id,existing=groups.get(k);if(!existing)groups.set(k,{...n,areas:[id]})}}
 return [...groups.values()];
}
// Weekday-only plans need the operator's publication date, never the fetch date.
// The lift table can describe a target opening without proving a lift ran.
export function roseLodgePlan(text,now){
 const stamp=text.match(/\bUpdated:\s*([A-Z][a-z]+ \d{1,2}, 20\d\d \d{1,2}:\d\d [AP]M)\b/i);
 const m=text.match(/\bMountain Notes\s+Shooting for Main Lodge Lifts on (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\.(\s+Zephyr Express will be delayed\.)?/i);
 if(!stamp||!m)return [];
 const issuedAt=snowTime(stamp[1]),issued=Date.parse(issuedAt);
 if(!Number.isFinite(issued)||issued>now||now-issued>24*3600000)return [];
 const published=nearbyOperatingDate(stamp[1].replace(/ \d+:.*/,''),issued);
 if(!published||published!==ptDay(issued))return [];
 const start=Date.parse(published+'T12:00:00Z');
 const next=[start,start+86400000].find(t=>new Date(t).toLocaleDateString('en-US',{weekday:'long',timeZone:'UTC'}).toLowerCase()===m[1].toLowerCase());
 if(!next||ptDay(next)<ptDay(now))return [];
 const proposed=[];
 for(const [,name,hour,minute,half] of text.matchAll(/\b(Northwest Express|Lakeview Express|Wizard|Galena|Chuter|Magic)\s+Scheduled to open (1[0-2]|0?[1-9]):([0-5]\d) ([AP]M)\b/gi)){
  proposed.push(name+' '+hour+':'+minute+' '+half.toUpperCase());
 }
 const labels=new Set(proposed);
 const summary='Main Lodge lifts tentatively planned for '+m[1]+'. '+(labels.size?'Scheduled (PT): '+[...labels].join(', ')+'. ':'')+(m[2]?'Zephyr Express delayed. ':'')+'No lift opening confirmed. Check the resort before departure.';
 return [notice(ptDay(next),['rose'],'conditional','https://skirose.com/snow-report/',summary,{kind:'main-lodge',issuedAt,openingTime:null})];
}
export function parseRoseDatedClosure(html,now=Date.now()){
 const text=opsText(String(html).replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' '));
 const m=text.match(/\bCLOSED\s+(?:(?:MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY)\s*[-–]?\s*)?(?:Dec(?:ember)?|Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?)\s+\d{1,2}\b/i);
 const plans=roseLodgePlan(text,now);
 if(!m)return plans;const d=m[0].match(/([A-Za-z]+)\s+(\d{1,2})$/),month=MONTHS.find(x=>x.toLowerCase().startsWith(d[1].toLowerCase()));
 const date=nearbyOperatingDate(month+' '+d[2],now);return date?[notice(date,['rose'],'closed','https://skirose.com/snow-report/',m[0],{observedAt:new Date(now).toISOString()}),...plans.filter(p=>p.date!==date)]:plans;
}
// The relay is secondary evidence, explicitly dated and never called an
// official source. Only a named resort closure for that exact day qualifies.
export function parseRelayDatedClosure(mbox,id,source,now=Date.now()){
 const config=RESORTS[id],day=ptDay(now);
 if(!config?.relaySource||!source.startsWith(config.relaySource))return [];
 const posts=parseRelay(mbox,source).filter(p=>Date.parse(p.publishedAt)<=now&&ptDay(Date.parse(p.publishedAt))===day).reverse();
 for(const p of posts){
  const line=p.text.match(new RegExp('(?:^|["\\n])'+config.name+' Conditions[^\\n|"]*\\|[^\\n"]*','i'))?.[0];
  if(!line)continue;
  if(/\|\s*(?:REOPENED|OPEN FOR SKIING)\b/i.test(line))return [];
  const m=line.match(/\|\s*CLOSED FOR THE DAY\s*\((\d{1,2})\/(\d{1,2})\)/i);
  if(m&&+m[1]===+day.slice(5,7)&&+m[2]===+day.slice(8))return [notice(day,[id],'closed',source,config.name+' reported CLOSED FOR THE DAY ('+m[1]+'/'+m[2]+'). Relayed operations post; check the resort for changes.',{relayed:true,issuedAt:p.publishedAt})];
 }
 return [];
}
// A dated reopening intention is still a plan, not observed running lifts.
// The archived relay can contain malformed JSON; only match the named
// resort and an explicit reopening date in the mountain update.
export function parseRelayReopening(mbox,id,source,now=Date.now()){
 const config=RESORTS[id];if(!config?.relaySource||!source.startsWith(config.relaySource))return [];
 const datePattern='(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?([A-Za-z]{3,9})\\.?\\s+(\\d{1,2})(?:,?\\s+(20\\d{2}))?';
 const re=new RegExp('(?:^|["\\n])'+config.name+'\\s*Conditions[^\\n|"]*\\|\\s*MTN UPDATE:\\s*'+config.name+' will reopen '+datePattern,'i');
 const out=[];
 for(const p of parseRelay(mbox,source).filter(p=>Date.parse(p.publishedAt)<=now&&now-Date.parse(p.publishedAt)<=48*3600000).reverse()){
  const m=p.text.match(re);if(!m)continue;
  const month=MONTHS.find(v=>v.toLowerCase().startsWith(m[1].toLowerCase()));if(!month)continue;
  const date=nearbyOperatingDate(month+' '+m[2]+(m[3]?' '+m[3]:''),Date.parse(p.publishedAt));if(!date||date<ptDay(now))continue;
  const weather=/weather may impact operations|weather permitting|high winds/i.test(p.text);
  out.push(notice(date,[id],'conditional',source,config.name+' announced an intention to reopen '+month+' '+m[2]+'. '+(weather?'Weather may affect operations. ':'')+'No opening time or running lifts confirmed; check the resort before traveling.',{relayed:true,issuedAt:p.publishedAt,openingTime:null,kind:'reopening'}));
 }
 return mergeOperatingNotices(out);
}
async function fetchRelayNotices(fetchText,id,now){
 const current=ptDay(now),yesterday=ptDay(now-86400000);
 const sources=[...new Set([current,yesterday].map(d=>RESORTS[id].relaySource+d.slice(0,4)+'-'+MONTHS[+d.slice(5,7)-1]+'.txt'))];
 return (await Promise.all(sources.map(source=>Promise.resolve().then(()=>fetchText(source)).then(body=>[...parseRelayDatedClosure(body,id,source,now),...parseRelayReopening(body,id,source,now)]).catch(()=>[])))).flat();
}
export async function fetchOperationsNews(fetchText,now=Date.now()){
 const [palisades,rose,kirkwoodRelay,heavenlyRelay,...vail]=await Promise.all([Promise.resolve().then(()=>fetchText('https://blog.palisadestahoe.com/category/operations/feed/')).then(xml=>parseOperationsRSS(xml,now)).catch(()=>null),Promise.resolve().then(()=>fetchText('https://skirose.com/snow-report/')).then(html=>parseRoseDatedClosure(html,now)).catch(()=>[]),fetchRelayNotices(fetchText,'kirkwood',now),fetchRelayNotices(fetchText,'heavenly',now),...Object.entries(officialVailPages).flatMap(([id,urls])=>urls.map(source=>Promise.resolve().then(()=>fetchText(source)).then(html=>parseVailDatedClosures(html,id,source,now)).catch(()=>[])))]);
 const notices=mergeOperatingNotices([...(palisades?.closures||[]),...vail.flat(),...rose,...kirkwoodRelay,...heavenlyRelay,...(palisades?.plans||[]),...verifiedSkiClosures]);
 return {palisades,closures:notices.filter(n=>n.status==='closed'),plans:notices.filter(n=>n.status==='conditional'),retrievedAt:new Date(now).toISOString()};
}
