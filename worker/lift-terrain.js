// Public operational reports, independent of storage, subscriptions and email delivery.
import {RESORTS,extractVailLiftFeed,withVailSummary,palisadesOperating} from './resorts.js';
import {parseRoseSnow} from './snow.js';
const OPS_ROSE='https://skirose.com/feed/snow-report-xml';
const OPS_PAL=RESORTS.palisades.liftSource;
const OPS_AREAS={palisades:['Palisades Peak','Emigrant Peak','High Camp','Granite Peak','Snow King Peak','KT Peak'],alpine:['Summit Peak','Scott/Lakeview Peak','Sherwood Bowl']};
const opsDate=v=>{const d=Date.parse(String(v||'').replace(/([+-]\d{2})(\d{2})$/,'$1:$2'));return Number.isFinite(d)?new Date(d).toISOString():null};
const opsText=v=>String(v??'').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
function opsTime(v){const s=opsText(v);if(!s||s==='--')return null;const t=s.match(/^(\d{1,2}):(\d{2})(?:\s*([AP]M))?$/i);if(!t)return null;let h=+t[1],m=+t[2],ap=t[3]?.toUpperCase();if(m>59||h>23||(ap&&(h<1||h>12)))return null;if(ap)h=h%12+(ap==='PM'?12:0);return (h%12||12)+':'+t[2]+' '+(h<12?'AM':'PM')}
export function opsStatus(v){const key=String(v??'').trim().toLowerCase().replace(/[\s_-]+/g,'');if(key==='open')return 'Open';if(/^(closedfortheday|closedforday|closedtoday|closedday)$/.test(key))return 'Closed for day';if(/^(?:closed|(?:wind|weather|patrol)closure)$/.test(key))return 'Closed';if(/^(onhold|hold|windhold|weatherhold|mechanicalhold|patrolhold)$/.test(key))return 'Hold';if(/^sched(?:uled)?(?:\d{1,2}:\d{2}(?:am|pm)?)?$/.test(key))return 'Scheduled';if(key==='anticipatedweatherimpact')return 'Weather risk';return 'Unknown'}
const opsUnique=items=>[...new Map(items.map(a=>[a.id,a])).values()];
function opsReport(id,source,issuedAt,lifts,trails,extra={}){
 if(!lifts.length)throw Error('No published lifts');
 return {id,source,issuedAt,observedAt:new Date().toISOString(),lifts,terrain:trails===null?null:{open:trails.filter(t=>t.status==='Open').length,closed:trails.filter(t=>t.status.startsWith('Closed')).length,unknown:trails.filter(t=>!['Open','Closed','Closed for day'].includes(t.status)).length,total:trails.length,trails},...extra};
}
export function parseVailOperations(html,id){
 const feed=extractVailLiftFeed(html,id),date=String(feed.Date||''),ms=date.match(/\/Date\((\d+)\)\//),issuedAt=ms?opsDate(new Date(Number(ms[1])).toISOString()):opsDate(date);
 const lifts=opsUnique(feed.Lifts.filter(l=>l.Id!=null&&l.Name).map(l=>({id:String(l.Id),name:String(l.Name),area:opsText(l.Mountain),status:opsStatus(l.Status),rawStatus:opsText(l.Status),openTime:opsTime(l.OpenTime),closeTime:opsTime(l.CloseTime)})));
 const trails=opsUnique((feed.GroomingAreas||[]).flatMap(a=>(a.Trails||[]).filter(t=>t.Id!=null&&t.TrailType==='Skiing').map(t=>({id:String(t.Id),name:String(t.Name),area:opsText(a.Name),status:t.IsOpen===true?'Open':t.IsOpen===false?'Closed':'Unknown',difficulty:opsText(t.Difficulty),groomed:typeof t.IsGroomed==='boolean'?t.IsGroomed:null}))));
 const hours=opsText(html.match(/class="[^"]*terrain_summary__hours_body[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1]).replace(/^OPEN\s*/i,'')||null;
 let notice=null;try{const a=JSON.parse(html.match(/FR\.sitewideAlertData\s*=\s*([^\n]+);/)?.[1]||'{}').SitewideAlert;const msg=opsText(a?.TitleAndBody);if(msg)notice={text:msg.slice(0,1200),source:RESORTS[id].liftSource,issuedAt:null}}catch{}
 return withVailSummary(opsReport(id,RESORTS[id].liftSource,issuedAt,lifts,trails.length?trails:null,{notice,hours,hoursSource:RESORTS[id].liftSource,terrainNote:'Counts from the resort’s listed skiing trails (not lift availability).'}),html);
}
export function parsePalOperations(data,now=new Date()){
 const r=data.Resorts?.find(x=>x.Name==='Palisades Tahoe');if(!r||!Array.isArray(r.MountainAreas))throw Error('Invalid Palisades feed');
 const day=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',weekday:'long'}).format(now);
 return Object.entries(OPS_AREAS).map(([id,names])=>{
  const areas=r.MountainAreas.filter(a=>names.includes(a.Name)),lifts=opsUnique(areas.flatMap(a=>(a.Lifts||[]).filter(l=>l.Id!=null&&l.Name).map(l=>({id:String(l.Id),name:l.Name,area:a.Name,status:palisadesOperating(l)?'Open':opsStatus(l.StatusEnglish||l.Status),rawStatus:opsText(l.Status),openTime:opsTime(l.Hours?.[day]?.Open),closeTime:opsTime(l.Hours?.[day]?.Close),updatedAt:opsDate(l.UpdateDate)}))));
  const trails=opsUnique(areas.flatMap(a=>(a.Trails||[]).filter(t=>t.Id!=null&&t.Name).map(t=>({id:String(t.Id),name:t.Name,area:a.Name,status:opsStatus(t.StatusEnglish||t.Status),difficulty:opsText(t.Difficulty),groomed:t.Grooming==='Yes',updatedAt:opsDate(t.UpdateDate)}))));
  const report=opsReport(id,OPS_PAL,opsDate(r.LastUpdate||data.LastUpdate),lifts,trails.length?trails:null,{hours:null,terrainNote:'Individual ski-area trails; shared resort-wide totals are not used.'});
  // The source has explicit aggregate counts; if the named trails differ show both rather than hiding the discrepancy.
  if(report.terrain&&areas.every(a=>Number.isInteger(a.OpenTrailsCount)&&Number.isInteger(a.TotalTrailsCount))){report.terrain.publishedOpen=areas.reduce((n,a)=>n+a.OpenTrailsCount,0);report.terrain.publishedTotal=areas.reduce((n,a)=>n+a.TotalTrailsCount,0)}
  return report;
 });
}
export function parseRoseOperations(xml){
 const r=parseRoseSnow(xml),lifts=r.lifts.map(l=>({id:l.name,name:l.name,area:'',status:opsStatus(l.status),rawStatus:l.status,openTime:opsTime(l.status.match(/^SCHED(?:ULED)?\s+(.*)$/i)?.[1]),closeTime:null}));
 return opsReport('rose',OPS_ROSE,r.issuedAt,lifts,null,{notice:r.chutes.notes?{text:r.chutes.notes,source:'https://skirose.com/snow-report-lite/',issuedAt:r.issuedAt}:null,hours:null,terrainNote:'The official Mt. Rose feed publishes grooming, parks and chutes, not a count or list of open ski trails. Groomed does not mean open.',zones:[{name:'Chutes gates',status:opsStatus(r.chutes.status),rawStatus:r.chutes.status,note:r.chutes.notes},...r.terrainParks.map(t=>({name:t.name,status:opsStatus(t.status),rawStatus:t.status}))]});
}
export async function fetchLiftTerrain(fetchText){
 const fail=(id,source)=>({id,source,unavailable:true});
 const reports=await Promise.all([
 ...['heavenly','kirkwood','northstar'].map(async id=>{try{return [parseVailOperations(await fetchText(RESORTS[id].liftSource),id)]}catch{return [fail(id,RESORTS[id].liftSource)]}}),
 (async()=>{try{const c=JSON.parse(await fetchText(RESORTS.palisades.configSource));if(!c.resortIds?.includes(61)||!c.bearerToken)throw Error('Invalid configuration');const u=new URL('https://mtnpowder.com/feed/v3.json');u.searchParams.set('bearer_token',c.bearerToken);u.searchParams.append('resortId[]','61');return parsePalOperations(JSON.parse(await fetchText(u.href)))}catch{return [fail('palisades',OPS_PAL),fail('alpine',OPS_PAL)]}})(),
 (async()=>{try{return [parseRoseOperations(await fetchText(OPS_ROSE))]}catch{return [fail('rose',OPS_ROSE)]}})()]);
 return {reports:reports.flat(),retrievedAt:new Date().toISOString()};
}

// Dated first-party operations blog. The title and short excerpt are intentionally
// separate from current live lift status; older posts are never today's ETO.
// A dated operator decision is not a current lift status or a village closure.
export const verifiedSkiClosures=[{date:'2026-12-30',areas:['alpine','palisades'],activity:'skiing and riding',source:'https://blog.palisadestahoe.com/operations/december-29-operations-update/',publishedDate:'2026-12-29',text:'All skiing and riding suspended on December 30 at Alpine and Olympic Valley. Village services limited.'},{date:'2026-12-30',areas:['rose'],activity:'skiing and riding',source:'https://skirose.com/snow-report/',publishedDate:'2026-12-29',text:'Mt. Rose announced a December 30 closure due to damaging winds in its December 29, 6:18 PM report.'}];
export function parseOperationsRSS(xml){
 const item=xml.match(/<item>([\s\S]*?)<\/item>/i)?.[1];if(!item)throw Error('No operations post');
 const tag=name=>opsText((item.match(new RegExp('<'+name+'>([\\s\\S]*?)</'+name+'>','i'))?.[1]||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&#8217;/g,"’").replace(/&#8211;/g,'–').replace(/&#8230;/g,'…'));
 const title=tag('title'),source=tag('link'),issuedAt=opsDate(tag('pubDate'));
 if(!title||!issuedAt||!source.startsWith('https://blog.palisadestahoe.com/operations/'))throw Error('Invalid operations post');
 const body=tag('content:encoded')||tag('description');
 const closures=[];const dated=title.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\s+Mountain Closure\b/i);
 if(dated&&/closed for skiing and riding/i.test(body)&&/both Palisades and Alpine/i.test(body)){
  const date=new Date(issuedAt),year=date.getUTCFullYear(),month=['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(dated[1].toLowerCase()),day=+dated[2];
  const target=new Date(Date.UTC(year+(date.getUTCMonth()===11&&month===0?1:0),month,day));
  if(target.getUTCDate()===day&&Math.abs(+target-+date)<8*86400000)closures.push({date:target.toISOString().slice(0,10),areas:['alpine','palisades'],activity:'skiing and riding',source,publishedDate:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(date),text:'Official mountain closure for skiing and riding at both ski areas.'});
 }
 return {title,source,issuedAt,excerpt:tag('description').split(/\s+/).slice(0,19).join(' ')+'…',closures,observedAt:new Date().toISOString()};
}
export async function fetchOperationsNews(fetchText){let palisades=null;try{palisades=parseOperationsRSS(await fetchText('https://blog.palisadestahoe.com/category/operations/feed/'))}catch{}return {palisades,closures:[...verifiedSkiClosures,...(palisades?.closures||[])],retrievedAt:new Date().toISOString()}}
