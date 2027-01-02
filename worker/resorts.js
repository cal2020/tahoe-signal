import {pacificStamp} from './road-scope.js';
import {readResortReport,sourceTransportFailure} from './source-check.js';
import {readRecentVailReceipts} from './vail-receipts.js';
export const RESORTS={heavenly:{name:'Heavenly',liftSource:'https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',relaySource:'https://lists.merlins.org/archives/hvconditions/',parkingSource:'https://www.skiheavenly.com/explore-the-resort/about-the-resort/getting-here-and-parking.aspx',resortId:7},kirkwood:{name:'Kirkwood',liftSource:'https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',relaySource:'https://lists.merlins.org/archives/kwconditions/',parkingSource:'https://www.kirkwood.com/explore-the-resort/about-the-resort/getting-here.aspx',resortId:9},northstar:{name:'Northstar',liftSource:'https://www.northstarcalifornia.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',parkingSource:'https://www.northstarcalifornia.com/explore-the-resort/about-the-resort/getting-here.aspx',resortId:12,adapter:'notices'},palisades:{name:'Palisades Tahoe',liftSource:'https://www.palisadestahoe.com/mountain-information/mountain-report',parkingSource:'https://www.palisadestahoe.com/mountain-information/parking-and-road-conditions/parking-program',adapter:'mtnfeed',configSource:'https://v4.mtnfeed.com/resorts/palisades-tahoe.json'}};
const rsRun=(db,q,...args)=>db.prepare(q).bind(...args).run();
const rsFirst=(db,q,...args)=>db.prepare(q).bind(...args).first();
const rsRows=async(db,q,...args)=>(await db.prepare(q).bind(...args).all()).results||[];
async function rsHash(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,'0')).join('')}
// A missing identity is not an absent lift/trail. Do not silently shrink
// a published inventory or turn null/undefined into a synthetic asset ID.
export function validOperationAsset(row){
 const id=row?.Id,name=row?.Name;
 return (typeof id==='number'&&Number.isSafeInteger(id)&&id>=0||typeof id==='string'&&id.length<=128&&id.trim()===id&&id.length>0&&!/^(?:null|undefined)$/i.test(id))&&typeof name==='string'&&name.trim().length>0;
}
export function vailSkiingTrailRows(feed){
 if(feed.GroomingAreas==null)return [];
 if(!Array.isArray(feed.GroomingAreas))return null;
 const rows=[];
 for(const area of feed.GroomingAreas){
  if(!Array.isArray(area?.Trails))return null;
  for(const trail of area.Trails){
   if(typeof trail?.TrailType!=='string'||!trail.TrailType.trim())return null;
   if(trail.TrailType!=='Skiing')continue;
   if(!validOperationAsset(trail))return null;
   rows.push({trail,area:area.Name});
  }
 }
 return rows;
}
export function extractVailLiftFeed(html,resort){if(html.length>2500000)throw Error('Resort page exceeds size limit');const marker='FR.TerrainStatusFeed';let cursor=html.lastIndexOf(marker);if(cursor<0)throw Error('Lift feed not found');let begin=html.indexOf('{',cursor),depth=0,string=false,escape=false,end=-1;for(let i=begin;i<html.length;i++){let c=html[i];if(string){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')string=false}else if(c==='"')string=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i+1;break}}if(begin<0||end<0)throw Error('Incomplete lift feed');let feed=JSON.parse(html.slice(begin,end));if(feed.IsSuccessful!==true||Number(feed.ResortId)!==RESORTS[resort].resortId||!Array.isArray(feed.Lifts)||!feed.Lifts.length||!feed.Lifts.every(validOperationAsset))throw Error('Unverified lift feed');return feed}
// Machine-issued lift clocks need an explicit UTC offset. Vail uses
// fractional seconds longer than JavaScript's millisecond resolution.
export function operationClock(value){
 const raw=String(value??'').trim(),ms=raw.match(/^\/Date\((\d{1,16})\)\/$/);
 if(ms){const d=new Date(Number(ms[1]));return Number.isFinite(+d)?d.toISOString():null}
 const m=raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$/i);
 if(!m||+m[1]<1900||+m[2]<1||+m[2]>12||+m[3]<1||+m[3]>31||+m[4]>23||+m[5]>59||+m[6]>59)return null;
 const civil=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));if(civil.getUTCFullYear()!==+m[1]||civil.getUTCMonth()!==+m[2]-1||civil.getUTCDate()!==+m[3])return null;
 const t=Date.parse(raw.replace(/([+-]\d{2})(\d{2})$/,'$1:$2'));return Number.isFinite(t)?new Date(t).toISOString():null;
}
// Resorts name holds and closures many ways. Conditions we cannot place (for example "Windy Conditions") stay Unknown with the source wording.
export function liftStatus(value){const key=String(value??'').toLowerCase().replace(/[\s_-]+/g,'');if(key==='open')return 'Open';if(key==='scheduled')return 'Scheduled';if(/^(?:on)?hold$|^(?:wind|weather|mechanical|patrol)hold$/.test(key))return 'On-Hold';if(/^closed(?:fortheday|forday|today)?$|^(?:wind|weather|patrol)closure$/.test(key))return 'Closed';return 'Unknown'}
// Palisades publishes a separate operating icon for qualified lift statuses.
export function palisadesOperating(lift){
 if(lift.StatusIcon!=='open')return false;
 const key=s=>String(s||'').trim().toLowerCase().replace(/[ _-]+/g,'');
 const status=key(lift.StatusEnglish||lift.Status);
 return (status==='windyconditions'||status==='opentomidstationonly')&&key(lift.Status)===status;
}
// Compare the two publisher labels before either parser can count a lift or
// trail as operating. An open icon only qualifies an exactly matching label.
export function palisadesLabelConflict(row){
 const raw=cleanReport(row.Status),english=cleanReport(row.StatusEnglish);
 if(!raw||!english)return null;
 const key=s=>s.toLowerCase().replace(/[\s_-]+/g,'');
 const state=s=>{const k=key(s),basic=liftStatus(s);return basic!=='Unknown'?basic:/^(?:delay|delayed|openingdelayed|delayedopening)$/.test(k)?'Delayed':k==='anticipatedweatherimpact'?'Weather risk':k==='closedday'?'Closed':/^sched(?:uled)?(?:\d{1,2}:\d{2}(?:am|pm)?)?$/.test(k)?'Scheduled':['windyconditions','opentomidstationonly'].includes(k)?'Qualified':null};
 const a=state(raw),b=state(english);
 if(key(raw)===key(english)||!(a&&b&&a!==b||a==='Open'&&b===null||b==='Open'&&a===null))return null;
 return {status:'Unknown',rawStatus:'Conflicting official labels: '+raw+' / '+english,sourceStatus:raw,sourceStatusEnglish:english,sourceConflict:true};
}
function legacyPalLift(l){
 const rawStatus=String(l.Status||l.StatusEnglish||'Unknown'),english=liftStatus(l.StatusEnglish),qualifiedOpen=palisadesOperating(l);
 return palisadesLabelConflict(l)||{status:qualifiedOpen?'Open':english==='Unknown'?liftStatus(rawStatus):english,rawStatus,...(qualifiedOpen?{qualifiedOpen}:{})};
}
function disputedLiftIDs(...lists){return new Set(lists.flatMap(list=>(list||[]).filter(l=>l.sourceConflict).map(l=>l.id)))}
export const liftLabel=l=>l.status==='Unknown'&&l.rawStatus?l.rawStatus:l.qualifiedOpen?'Open · '+l.rawStatus:l.status;
// What can trigger an alert. New wording for a lift that is still Unknown goes in the history but does not send one.
const liftFacts=lifts=>JSON.stringify((lifts||[]).map(l=>[l.id,l.status,l.openTime,l.closeTime]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
// Legacy and detailed operations must obey the same issue identity: a
// later retrieval is not a new publication. Compare named facts by ID.
function legacyIssueFacts(lifts){
 if(!Array.isArray(lifts)||!lifts.length)return null;
 const rows=lifts.map(l=>[String(l.id),String(l.name||''),l.sourceConflict?'Unknown':l.status==='Unknown'?liftStatus(l.rawStatus):l.status,l.openTime??null,l.closeTime??null]);
 if(new Set(rows.map(l=>l[0])).size!==rows.length)return null;
 return JSON.stringify(rows.sort((a,b)=>a[0].localeCompare(b[0])));
}
const legacyTerrainFacts=t=>t&&[t.open,t.total].every(Number.isSafeInteger)&&t.open>=0&&t.total>=t.open?[t.open,t.total]:null;
export function legacyIssueDispute(previous,incoming,previousObserved,incomingObserved){
 const issued=Date.parse(previous?.issuedAt),next=Date.parse(incoming?.issuedAt),first=Date.parse(previousObserved),last=Date.parse(incomingObserved);
 if(![issued,next,first,last].every(Number.isFinite)||issued!==next||last<first||issued>first+60000||issued>last+60000)return null;
 const old=previous.issueDispute;
 if(old?.state==='same-issue-dispute'&&Date.parse(old.issuedAt)===issued)return old;
 const a=legacyIssueFacts(previous.lifts),b=legacyIssueFacts(incoming.lifts),ta=legacyTerrainFacts(previous.terrain),tb=legacyTerrainFacts(incoming.terrain);
 const lifts=!!(a&&b&&a!==b),terrain=!!(ta&&tb&&JSON.stringify(ta)!==JSON.stringify(tb));
 if(!lifts&&!terrain)return null;
 return {state:'same-issue-dispute',issuedAt:new Date(issued).toISOString(),priorObservedAt:new Date(first).toISOString(),conflictingObservedAt:new Date(last).toISOString(),lifts,terrain,
  ...(lifts?{conflictingLifts:incoming.lifts.slice(0,200).map(l=>({id:String(l.id),name:String(l.name||''),status:l.status,rawStatus:l.rawStatus,...(l.sourceConflict?{sourceConflict:true}:{}),openTime:l.openTime??null,closeTime:l.closeTime??null}))}:{}),
  ...(terrain?{conflictingTerrain:{open:tb[0],total:tb[1]}}:{})};
}
// Vail publishes top-line counts separately from individual statuses. The page
// summary has no independent issue time and can use a different inventory.
export function withVailSummary(report,html){
 const text=cleanReport(html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
  .replace(/&#160;|&#xA0;|&nbsp;/gi,' ').replace(/&#47;|&#x2f;|&sol;/gi,'/'));
 const counts=kind=>{
  let result=null;
  for(const match of text.matchAll(/(?:^|\s)(\d{1,3})\s*\/\s*(\d{1,3})\s+(lifts|trails) open\b/gi)){
   if(match[3].toLowerCase()!==kind)continue;
   const open=Number(match[1]),total=Number(match[2]);
   if(!total||open>total||result&&(open!==result.open||total!==result.total))return null;
   result={open,total};
  }
  return result;
 };
 const lifts=counts('lifts'),trails=counts('trails');
 if(!lifts&&!trails)return report;
 const open=report.lifts.filter(l=>l.status==='Open').length;
 const holds=report.lifts.filter(l=>l.status==='Hold'||l.status==='On-Hold').length;
 const total=report.lifts.length;
 const liftDifference=!!lifts&&(lifts.open!==open||lifts.total!==total);
 const trailDifference=!!trails&&!!report.terrain&&(trails.open!==report.terrain.open||trails.total!==report.terrain.total);
 // Equality is only arithmetic. Do not infer the status of a held lift from it.
 const matchesOpenPlusHolds=liftDifference&&holds>0&&lifts.total===total&&lifts.open===open+holds;
 return {...report,publishedSummary:{lifts,trails,issuedAt:null,liftDifference,trailDifference,matchesOpenPlusHolds}};
}
export function parseLiftFeed(html,resort){const feed=extractVailLiftFeed(html,resort);let ids=new Set();let lifts=feed.Lifts.map(l=>{let id=String(l.Id);if(!id||!l.Name||ids.has(id))throw Error('Invalid or duplicate lift');ids.add(id);let rawStatus=String(l.Status),status=liftStatus(rawStatus);return {id,name:String(l.Name),status,rawStatus,mountain:String(l.Mountain||''),openTime:l.OpenTime||null,closeTime:l.CloseTime||null}}).sort((a,b)=>a.id.localeCompare(b.id));let issuedAt=operationClock(feed.Date);if(!issuedAt)throw Error('Source timestamp unavailable');const trailRows=new Map(),skiingRows=vailSkiingTrailRows(feed);for(const {trail:t} of skiingRows||[]){const id=String(t.Id),old=trailRows.get(id);trailRows.set(id,!old?t:{...old,IsOpen:old.IsOpen===t.IsOpen&&old.Name===t.Name?old.IsOpen:null,IsGroomed:old.IsGroomed===t.IsGroomed?old.IsGroomed:null})}const trails=[...trailRows.values()];const terrain=trails.length?{open:trails.filter(t=>t.IsOpen===true).length,closed:trails.filter(t=>t.IsOpen===false).length,unknown:trails.filter(t=>typeof t.IsOpen!=='boolean').length,groomed:trails.filter(t=>t.IsGroomed===true).length,total:trails.length}:undefined;return withVailSummary({lifts,issuedAt,open:lifts.filter(l=>l.status==='Open').length,total:lifts.length,holds:lifts.filter(l=>l.status==='On-Hold').length,...(terrain?{terrain}:skiingRows===null?{terrainInventoryInvalid:true,terrainNote:'Official trail inventory could not be verified; current counts withheld.'}:{})},html)}
export function relayMonth(html){const months=['January','February','March','April','May','June','July','August','September','October','November','December'];let matches=[...html.matchAll(/href=["'](\d{4})-([A-Za-z]+)\/(?:date|thread|subject|author)\.html/gi)].map(m=>({path:m[1]+'-'+m[2],order:Number(m[1])*12+months.findIndex(v=>v.toLowerCase()===m[2].toLowerCase())})).filter(m=>m.order%12>=0);matches.sort((a,b)=>b.order-a.order);if(!matches.length)throw Error('Archive month not found');return matches[0].path}
export function resortAccessRelevant(text){
 const value=String(text||'').replace(/\s+/g,' ');
 const parking=/\b(?:parking|lots?|carpark)\b/i.test(value);
 if(!parking)return !!value.trim()&&!/\buphill\s+access\b/i.test(value);
 // A parking address or a closed lot is not a road report. Mixed posts
 // qualify only when they also describe a road condition or restriction.
 return /\b(?:chain\s*controls?|chains?\s+(?:are\s+)?required|road closures?|road conditions?|traffic holds?)\b/i.test(value)||
 /\b(?:roads?|highways?|hwy|(?:kirkwood )?meadows drive|northstar drive|kingsbury grade|spur)(?:\s+\d+)?\s+(?:(?:is|are|remain|remains|still|now|has been|have been)\s+)*(?:closed|blocked|reopened|open|icy|clear|slick|snow.covered)\b/i.test(value)||
 /\b(?:closure|blockage)\s+(?:of|on)\s+(?:the\s+)?(?:road|highway|hwy|(?:kirkwood )?meadows drive|northstar drive|kingsbury grade|spur)\b/i.test(value);
}
export function postCategories(text){let kinds=[];if(/\bparking\b|\blots?\b|\bcarpark\b/i.test(text))kinds.push('parking');if(/\broads?\b|\bhighways?\b|\bhwy\b|\bchain\s*controls?\b|\bchains?\s+(?:are\s+)?required\b|(?:kirkwood )?meadows drive|northstar drive|kingsbury grade|\bspur\b|\btraffic hold\b/i.test(text)&&resortAccessRelevant(text))kinds.push('access');if(/\blifts?\b|\bchairs?\b|\bgondola\b|\btram\b|\bwind hold\b/i.test(text))kinds.push('lifts');return kinds.length?kinds:['operations']}
// The relay sometimes leaves a second layer of JSON escapes, or loses the
// backslash entirely. A bare n is ambiguous, so recover it only after a
// heading or sentence boundary and before the start of a new statement.
export function relayReportText(text){
 let raw=String(text??'').trim();
 // A relay may escape the dictionary's delimiters without actually producing
 // valid JSON (including an escaped inch quote inside the report key). Only
 // unwrap the single empty-value, named conditions-report shape here.
 const escaped=raw.match(/^\{\\"((?:Heavenly|Kirkwood)\s*Conditions\b[\s\S]*)\\":\\"\\"\}$/i);
 if(escaped&&!escaped[1].includes('\\":\\"\\",\\"'))raw=escaped[1].replace(/\\"/g,'"');
 const single=raw.match(/^\{"((?:Heavenly|Kirkwood)\s*Conditions\b[\s\S]*)":""\}$/i);
 if(single&&!single[1].includes('":"","'))raw=single[1];
 return raw.replace(/^((?:Heavenly|Kirkwood))Conditions\b/gim,'$1 Conditions')
  .replace(/([.!?])\s+n(?=Per Caltrans\b)/g,'$1\n').replace(/(?:\\{1,2}r)?\\{1,2}n|\r\n?/g,'\n')
  .replace(/(\b(?:Update|Alert|Report|Notice|Conditions)|[.!?]|\(\d{1,2}\/\d{1,2}\)|")(n{1,2})(?=[A-Z0-9])/g,(_,boundary,separator)=>boundary+'\n'.repeat(separator.length))
  .replace(/(\b(?:DIRECTIONS?|CLOSED|SATURDAY)|\d+mph|\d{3,4})n(?=(?:roads\.dot\.ca\.gov|BLIZZARD WARNING|Uphill Access|tinyurl\.com\/KW-LIFT-STATUS)\b)/gi,'$1\n');
}
// Keep the old deduplication key without copying the unformatted text to
// the public feed or the stored JSON. Formatting alone must not send alerts.
const relaySourceText=Symbol('relaySourceText');
const relayIdentityText=post=>post[relaySourceText]??post.text;
export function parseRelay(mbox,source){
 if(mbox.length>2500000)throw Error('Operations archive exceeds size limit');
 const chunks=mbox.split(/^From .+\d{4}\r?$/m),posts=[];
 for(const chunk of chunks){
  const split=chunk.search(/\r?\n\r?\n/);
  if(split<0)continue;
  const headers=chunk.slice(0,split),body=chunk.slice(split).trim(),mid=headers.match(/^Message-ID:\s*(.+)$/mi)?.[1]?.trim(),date=headers.match(/^Date:\s*(.+)$/mi)?.[1]?.trim();
  if(!mid||!body||!Number.isFinite(Date.parse(date)))continue;
  const payload=body.replace(/^\[[^\]]+\]\s*/, '').replace(/\|\s*$/,'').trim();
  let raw=payload;
  try{
   const o=JSON.parse(payload);
   if(o&&typeof o==='object'&&!Array.isArray(o)){
    const entries=Object.entries(o).sort((a,b)=>Number(/^(Heavenly|Kirkwood)/i.test(b[0]))-Number(/^(Heavenly|Kirkwood)/i.test(a[0])));
    raw=entries.flatMap(([k,v])=>[k,typeof v==='string'?v:'']).filter(Boolean).join('\n');
   }
  }catch{}
  const text=relayReportText(raw);
  const post={messageId:mid,publishedAt:new Date(date).toISOString(),text,source,sourceLabel:'Marc Merlin conditions relay',categories:postCategories(text)};
  if(text!==raw)post[relaySourceText]=raw;
  posts.push(post);
 }
 return posts.sort((a,b)=>a.publishedAt.localeCompare(b.publishedAt)).slice(-500);
}
function sourceDate(value){const at=operationClock(value);if(!at)throw Error('Source timestamp unavailable');return at}
function cleanReport(value){return String(value||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim()}
export function parsePalisadesFeed(data){let r=data.Resorts?.find(r=>r.Name==='Palisades Tahoe');if(!r||!Array.isArray(r.MountainAreas))throw Error('Unverified Palisades feed');let seen=new Set(),lifts=[],invalidLifts=r.MountainAreas.some(a=>typeof a?.Name!=='string'||!a.Name.trim()||!Array.isArray(a.Lifts)||!a.Lifts.every(validOperationAsset));if(!invalidLifts)for(let area of r.MountainAreas)for(let l of area.Lifts||[]){let id=String(l.Id);if(seen.has(id)){const old=lifts.find(x=>x.id===id),candidate=legacyPalLift(l);if(old&&(old.sourceConflict||candidate.sourceConflict||old.status!==candidate.status||old.name!==String(l.Name))){old.status='Unknown';old.rawStatus='Conflicting official lift records: '+old.rawStatus+' / '+candidate.rawStatus;old.sourceConflict=true;delete old.qualifiedOpen}continue}seen.add(id);lifts.push({id,name:String(l.Name),...legacyPalLift(l),mountain:area.Name||'',openTime:null,closeTime:null})}lifts.sort((a,b)=>a.id.localeCompare(b.id));let issuedAt=sourceDate(r.LastUpdate||data.LastUpdate),posts=[];for(let [kind,items] of [['parking',r.ParkingLots],['access',r.Roads]]){if(items&&typeof items==='object'&&!Array.isArray(items))items=Object.values(items);if(!Array.isArray(items)||!items.length)continue;let entries=items.map(v=>({name:cleanReport(v.Name),status:cleanReport(v.Status),message:cleanReport(v.Summary||v.Message||v.Description),chains:kind==='access'?cleanReport(v.ChainsRequired):'',policy:kind==='parking'?cleanReport(v.Price):''})).sort((a,b)=>a.name.localeCompare(b.name));let text=entries.map(v=>v.name+': '+(v.status||'Not supplied')+(v.message&&v.message!=='--'?' — '+v.message:'')+(v.chains?' · Chains required: '+v.chains:'')+(v.policy&&v.policy!=='0'?' · '+v.policy:'')).join('\n');posts.push({snapshot:true,messageId:'palisades-'+kind+'-'+JSON.stringify(entries),publishedAt:issuedAt,text,source:RESORTS.palisades.liftSource,sourceLabel:'Official Palisades mountain report',categories:[kind]})}return {lift:!lifts.length||invalidLifts?null:{lifts,issuedAt,open:lifts.filter(l=>l.status==='Open').length,total:lifts.length,holds:lifts.filter(l=>l.status==='On-Hold').length},posts}}
export function parseNorthstarNotices(html){let m=html.match(/FR\.sitewideAlertData\s*=\s*([^\n]+);/);if(!m)parseLiftFeed(html,'northstar');let d=m?JSON.parse(m[1]):{},alert=d.SitewideAlert,text=cleanReport(alert?.TitleAndBody);if(!text||!postCategories(text).some(k=>k==='access'||k==='parking'))return [{snapshot:true,snapshotKey:'notices',messageId:'northstar-notice-none',publishedAt:null,text:'No current access-road or parking notice is published in the Northstar sitewide notice. Current resort-road access and parking availability are unknown.',source:RESORTS.northstar.liftSource,sourceLabel:'Official Northstar site notice',categories:['access','parking']}];return [{snapshot:true,snapshotKey:'notices',messageId:'northstar-notice-'+text,publishedAt:null,text,source:RESORTS.northstar.liftSource,sourceLabel:'Official Northstar site notice',categories:postCategories(text)}]}
// The relay's documented month files have stable names. Fetch the Pacific
// calendar month directly; a failed/unpopulated archive is an unknown source,
// not confirmation that there were no operations notices.
const relayMonths=['January','February','March','April','May','June','July','August','September','October','November','December'];
function relayArchiveMonth(at){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'numeric'}).formatToParts(at).map(p=>[p.type,p.value]));
 return parts.year+'-'+relayMonths[Number(parts.month)-1];
}
// An empty new-month relay, invalid response, and actual transport error are
// different failures. Preserve the requested archive identity and exact check
// clock without publishing arbitrary exception text or pretending it was read.
async function readRelayArchive(fetchText,config,now,month){
 const source=config.relaySource+month+'.txt';
 const receipt=await readResortReport(()=>fetchText(source),raw=>{
  if(!raw.trim())return {state:'empty-archive'};
  const parsed=parseRelay(raw,source);
  if(!parsed.length)return {state:'report-invalid'};
  const posts=parsed.filter(p=>Date.parse(p.publishedAt)<=+now+60000&&relayArchiveMonth(new Date(p.publishedAt))===month);
  return posts.length?{state:'report-read',posts}:{state:'no-current-month-posts'};
 });
 const checkedAt=receipt.check.checkedAt;
 if(!receipt.ok)return {ok:false,error:'Operations feed unavailable',check:{...receipt.check,source}};
 if(receipt.report.state!=='report-read')return {ok:false,error:'Operations feed unavailable',check:{state:receipt.report.state,source,checkedAt}};
 const posts=receipt.report.posts;
 return {posts,source,check:{state:'report-read',source,checkedAt,latestPublishedAt:posts.at(-1).publishedAt,postCount:posts.length}};
}
function previousRelayMonth(month){
 const [year,name]=month.split('-'),i=relayMonths.indexOf(name);
 if(i<0)return null;
 return (i===0?Number(year)-1:year)+'-'+relayMonths[(i+11)%12];
}
const rolloverGap=c=>['empty-archive','no-current-month-posts'].includes(c?.state)||c?.state==='source-unavailable'&&[404,410].includes(c.httpStatus);
async function currentRelayArchive(fetchText,config,now){
 const month=relayArchiveMonth(now),current=await readRelayArchive(fetchText,config,now,month);
 const day=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',day:'numeric'}).format(now));
 // At the start of the month a public mailing-list archive may not yet
 // exist. Read the exact prior-month archive once as dated history only.
 // Never retry an access denial or throttled response; never promote
 // earlier posts to current coverage or replay them as alerts.
 if(!rolloverGap(current.check)||day>2)return current;
 const previous=await readRelayArchive(fetchText,config,now,previousRelayMonth(month));
 const last=previous.posts?.at(-1);
 return {...current,check:{...current.check,previousArchive:{...previous.check,
  ...(last?{lastText:last.text.slice(0,600),lastTextTruncated:last.text.length>600}:{})}}};
}
// Heavenly/Kirkwood have first-party sitewide notices on the same Vail
// page format. Only inspect a page whose lift inventory already passed
// exact resort validation. A notice is an undated observation, not proof
// of present parking occupancy or road passability, nor a relay substitute.
function vailOfficialNotice(raw,id,checkedAt){
 const source=RESORTS[id].liftSource,base={source,checkedAt};
 const html=typeof raw==='string'?raw:raw?.text;
 if(typeof html!=='string')return {...base,state:'page-unverified'};
 const match=html.match(/FR\.sitewideAlertData\s*=\s*([^\n]+);/);
 if(!match)return {...base,state:html.includes('FR.sitewideAlertData')?'widget-invalid':'widget-missing'};
 let data;try{data=JSON.parse(match[1])}catch{return {...base,state:'widget-invalid'}}
 if(!data||typeof data!=='object'||!Object.hasOwn(data,'SitewideAlert'))return {...base,state:'widget-invalid'};
 if(data.SitewideAlert==null)return {...base,state:'no-relevant-notice'};
 if(typeof data.SitewideAlert!=='object'||typeof data.SitewideAlert.TitleAndBody!=='string')return {...base,state:'widget-invalid'};
 const text=cleanReport(data.SitewideAlert.TitleAndBody),categories=postCategories(text);
 if(!text||!categories.some(k=>['access','parking','lifts'].includes(k))&&!/\b(?:closed for (?:the day|skiing|riding)|mountain closure|reopen(?:ing|ed)?)\b/i.test(text))return {...base,state:'no-relevant-notice'};
 return {...base,state:'notice-read',text:text.slice(0,1000),textTruncated:text.length>1000,issuedAt:null,categories};
}
const operationsClock=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(Date.parse(v)).toISOString():null;
export function resortOperationsReceipt(id,r){
 const config=RESORTS[id];if(!config?.relaySource||!r)return null;
 const validRelaySource=v=>typeof v==='string'&&v.startsWith(config.relaySource)&&/^\d{4}-(?:January|February|March|April|May|June|July|August|September|October|November|December)\.txt$/.test(v.slice(config.relaySource.length));
 const c=r.relay,n=r.officialNotice,out={};
 const receipt=c=>{
  if(!c||!validRelaySource(c.source)||!operationsClock(c.checkedAt)||!['report-read','source-unavailable','report-invalid','empty-archive','no-current-month-posts'].includes(c.state))return null;
  const month=c.source.slice(config.relaySource.length,-4);
  const validPosts=operationsClock(c.latestPublishedAt)&&relayArchiveMonth(new Date(c.latestPublishedAt))===month&&Number.isSafeInteger(c.postCount)&&c.postCount>=1&&c.postCount<=500;
  return {state:c.state==='report-read'&&!validPosts?'report-invalid':c.state,source:c.source,checkedAt:operationsClock(c.checkedAt),...(['http-status','timeout','aborted','network-error'].includes(c.transportFailure)?{transportFailure:c.transportFailure}:{}),...(Number.isInteger(c.httpStatus)&&c.httpStatus>=400&&c.httpStatus<=599?{httpStatus:c.httpStatus}:{}),
   ...(c.state==='report-read'&&validPosts?{latestPublishedAt:operationsClock(c.latestPublishedAt),postCount:c.postCount}:{})};
 };
 const primary=receipt(c);
 if(primary){
  out.relay=primary;
  const month=primary.source.slice(config.relaySource.length,-4),prior=receipt(c.previousArchive);
  if(rolloverGap(primary)&&prior?.source===config.relaySource+previousRelayMonth(month)+'.txt'){
   out.relay.previousArchive={...prior,...(prior.state==='report-read'&&typeof c.previousArchive.lastText==='string'&&c.previousArchive.lastText.trim()?{lastText:c.previousArchive.lastText.slice(0,600),lastTextTruncated:c.previousArchive.lastTextTruncated===true||c.previousArchive.lastText.length>600}:{})};
  }
 }
 if(n&&n.source===config.liftSource&&operationsClock(n.checkedAt)&&['notice-read','no-relevant-notice','widget-missing','widget-invalid','page-unverified'].includes(n.state)){
  if(n.state!=='notice-read'||typeof n.text==='string'&&n.text.trim()){
   out.officialNotice={state:n.state,source:n.source,checkedAt:operationsClock(n.checkedAt),...(n.state==='notice-read'?{text:n.text.slice(0,1000),textTruncated:n.textTruncated===true||n.text.length>1000,issuedAt:null,categories:(Array.isArray(n.categories)?n.categories:[]).filter(k=>['access','parking','lifts','operations'].includes(k)).slice(0,4)}:{})};
  }
 }
 return Object.keys(out).length?out:null;
}
// Direct reread of the exact Vail resource, bypassing the shared reader's
// short lease. The caller supplies a bounded no-cache transport.
export async function refreshLegacyVailOperation(id,read){
 if(!['heavenly','kirkwood','northstar'].includes(id))return null;
 const source=RESORTS[id].liftSource;let raw;
 const receipt=await readResortReport(async()=>{raw=await read(source);return raw},html=>parseLiftFeed(html,id));
 if(!receipt.ok)return {id,source,lift:{ok:false,check:receipt.check}};
 const lift={ok:true,...receipt.report,observedAt:receipt.observedAt,check:receipt.check};
 const officialNotice=id==='northstar'?null:vailOfficialNotice(raw,id,receipt.observedAt);
 let relay=null;
 if(id==='northstar')try{relay={ok:true,source,observedAt:receipt.observedAt,posts:parseNorthstarNotices(typeof raw==='string'?raw:raw.text)}}catch{relay={ok:false,error:'Official operations feed unavailable'}};
 return {id,source,lift,...(officialNotice?{officialNotice}:{}),...(relay?{relay}:{})};
}
// Bounded receipt for the monitor summary and its public diagnostic.
export function resortRollbackReceipt(c){
 if(!c||!['recovered','still-older','same-issue-dispute','unverified'].includes(c.state))return null;
 const clocks=['firstIssuedAt','firstObservedAt','previousIssuedAt','checkedAt','returnedIssuedAt','returnedObservedAt'];
 const out={state:c.state};
 for(const k of clocks)out[k]=operationsClock(c[k]);
 return out.firstIssuedAt&&out.firstObservedAt&&out.previousIssuedAt&&out.checkedAt?out:null;
}
export async function fetchResortData(fetchText,now=new Date(),readSource=null,loadSharedReceipts=null,readRelaySource=null){
 const observedAt=now.toISOString(),read=url=>readSource?readSource(url):fetchText(url);
 const resorts=await Promise.all(Object.entries(RESORTS).map(async([id,c])=>{
  if(c.adapter==='mtnfeed'){
   const configuration=await readResortReport(()=>read(c.configSource),html=>{
    const config=JSON.parse(html);
    if(!Array.isArray(config.resortIds)||!config.resortIds.includes(61)||!config.bearerToken)throw Error('Feed configuration invalid');
    const u=new URL('https://mtnpowder.com/feed/v3.json');u.searchParams.set('bearer_token',config.bearerToken);u.searchParams.append('resortId[]','61');return u.href;
   });
   if(!configuration.ok){
    const check={...configuration.check,state:configuration.check.state==='report-invalid'?'configuration-invalid':'configuration-unavailable'};
    return {id,observedAt,lift:{ok:false,error:'Official lift feed unavailable',check},relay:{ok:false,error:'Official operations feed unavailable'}};
   }
   const result=await readResortReport(()=>read(configuration.report),text=>parsePalisadesFeed(JSON.parse(text)));
   if(!result.ok)return {id,observedAt,lift:{ok:false,error:'Official lift feed unavailable',check:result.check},relay:{ok:false,error:'Official operations feed unavailable'}};
   return {id,observedAt:readSource?result.observedAt:observedAt,lift:result.report.lift?{ok:true,...result.report.lift,...(readSource?{observedAt:result.observedAt}:{}),check:result.check}:{ok:false,error:'Official lift inventory unverified',check:{...result.check,state:'report-invalid'}},relay:{ok:true,posts:result.report.posts,source:c.liftSource,observedAt:readSource?result.observedAt:observedAt}};
  }
  // Northstar site notices must still share the same page bytes as its lifts.
  const htmlPromise=Promise.resolve().then(()=>read(c.liftSource));
  const [lift,relay]=await Promise.all([
   readResortReport(()=>htmlPromise,html=>parseLiftFeed(html,id)),
   (c.adapter==='notices'?htmlPromise.then(raw=>({posts:parseNorthstarNotices(typeof raw==='string'?raw:raw.text),source:c.liftSource})):currentRelayArchive(readRelaySource||fetchText,c,now)).then(value=>({ok:true,...value})).catch(()=>({ok:false,error:'Operations feed unavailable'}))
  ]);
  const officialNotice=c.relaySource?(lift.ok?vailOfficialNotice(await htmlPromise,id,lift.observedAt):{source:c.liftSource,checkedAt:lift.check?.checkedAt,state:'page-unverified'}):null;
  // The mailing-list archive is fetched independently of the lift page.
  // A shared-page lease also carries its original read time, not this batch's
  // start time. Test/legacy callers without a direct reader keep their supplied
  // observation clock; production direct readers always use the source check.
  const relayClock=readSource?(c.adapter==='notices'?lift.check?.checkedAt:relay.check?.checkedAt):observedAt;
  return {id,observedAt,lift:lift.ok?{ok:true,...lift.report,...(readSource?{observedAt:lift.observedAt}:{}),check:lift.check}:{ok:false,error:'Official lift feed unavailable',check:lift.check},relay:relay.ok?{...relay,observedAt:operationsClock(relayClock)}:relay,...(officialNotice?{officialNotice}:{})};
 }));
 // A separate request may have acquired the same official page successfully.
 // Reuse only a verified, unexpired observation after a transport failure;
 // never use it to conceal an invalid report or invent a new observation.
 if(loadSharedReceipts&&resorts.some(r=>r.lift.check?.state==='source-unavailable'))try{
  const shared=await loadSharedReceipts();
  for(const r of resorts){
   if(r.lift.check?.state!=='source-unavailable'||!['heavenly','kirkwood','northstar'].includes(r.id))continue;
   const entry=shared.find(e=>e.id===r.id&&e.source===RESORTS[r.id].liftSource&&!e.disputed&&resortLiftIsCurrent(e.report?.issuedAt,e.observedAt,+now));
   if(entry)r.lift={ok:true,...entry.report,observedAt:entry.observedAt,check:{...r.lift.check,state:'shared-receipt'}};
  }
 }catch{}
 return {resorts,observedAt};
}
// Prefer the individual source read. Older stored/synthetic inputs used a
// batch timestamp; do not fall back to it when an explicit receipt is invalid.
export function resortRelayObservedAt(r){
 return r?.relay?.ok?operationsClock(Object.hasOwn(r.relay,'observedAt')?r.relay.observedAt:r.observedAt):null;
}
function categorySourceReceipt(id,c){
 const config=RESORTS[id];if(!config||!c)return null;
 const source=c.source,checkedAt=operationsClock(c.checkedAt);
 const exact=config.relaySource?typeof source==='string'&&source.startsWith(config.relaySource)&&/^\d{4}-(?:January|February|March|April|May|June|July|August|September|October|November|December)\.txt$/.test(source.slice(config.relaySource.length)):source===config.liftSource;
 if(!exact||!checkedAt||!['report-read','source-unavailable','report-invalid','empty-archive','no-current-month-posts','configuration-invalid','configuration-unavailable'].includes(c.state))return null;
 return {source,checkedAt,state:c.state,...(Number.isInteger(c.httpStatus)&&c.httpStatus>=400&&c.httpStatus<=599?{httpStatus:c.httpStatus}:{})};
}
export function resortCategorySourceCheck(r){
 const config=RESORTS[r?.id];if(!config)return null;
 const a=r.relay?.check,b=config.relaySource?null:r.lift?.check,checkedAt=resortRelayObservedAt(r);
 if(checkedAt)return categorySourceReceipt(r.id,{source:r.relay.source,checkedAt,state:'report-read'});
 const check=a||b;
 if(!check)return null;
 return categorySourceReceipt(r.id,{source:a?.source||config.liftSource,checkedAt:check.checkedAt,state:check.state==='report-read'?'report-invalid':check.state,httpStatus:check.httpStatus});
}
export function changedLifts(oldLifts,newLifts){let previous=new Map(oldLifts.map(l=>[l.id,l]));let current=new Map(newLifts.map(l=>[l.id,l]));let changes=[];for(let l of newLifts){let old=previous.get(l.id);if(!old)changes.push({name:l.name,before:'not listed',after:liftLabel(l)});else if(JSON.stringify(old)!==JSON.stringify(l))changes.push({name:l.name,before:liftLabel(old),after:liftLabel(l),hoursChanged:old.openTime!==l.openTime||old.closeTime!==l.closeTime})}for(let l of oldLifts)if(!current.has(l.id))changes.push({name:l.name,before:liftLabel(l),after:'not listed'});return changes}
export function resortSubscribed(cfg,resort,kinds){let selected=JSON.parse(cfg.resorts||'["heavenly","kirkwood","palisades","northstar"]'),categories=JSON.parse(cfg.resort_kinds||'["lifts","access","parking"]');return selected.includes(resort)&&kinds.some(k=>categories.includes(k))}
export function resortEmail(env,event){let resort=event.road.split(':')[1],name=RESORTS[resort]?.name||resort,data=JSON.parse(event.report),isLift=event.kind==='lift-change',old=isLift?JSON.parse(event.old_report||'{"lifts":[]}'):null;let excluded=isLift?disputedLiftIDs(old.lifts,data.lifts):new Set(),changes=isLift?changedLifts((old.lifts||[]).filter(l=>!excluded.has(l.id)),(data.lifts||[]).filter(l=>!excluded.has(l.id))):[];let detail=isLift?changes.map(c=>c.name+': '+c.before+' → '+c.after+(c.hoursChanged?' (hours updated)':'')).join('\n'):data.sourceLabel==='Marc Merlin conditions relay'?relayReportText(data.text):data.text;return {from:env.ALERT_FROM_EMAIL,to:[env.ALERT_TO_EMAIL],subject:'[Ridgepop] '+name+' · '+(isLift?changes.length+' lift updates':data.categories.join(' / ')+' update'),text:name+' operations update\n\n'+detail+'\n\nSource: '+(isLift?'Official resort lift status':data.sourceLabel)+'\n'+event.source+'\nPublished: '+pacificStamp(event.published||data.issuedAt||data.publishedAt)+'\nObserved: '+pacificStamp(event.time)+'\n\nDashboard: https://ridgepop.com/#mountains\n\nSources may publish late or omit an update. Parking statuses are published labels, not a count of available spaces. A previous access-road or parking post is not confirmation of current access or available spaces. Check official sources before travel. Manage or stop alerts in My alerts.'}}
const PUBLIC_POST_CACHE_VERSION=1,PUBLIC_POST_CACHE_BYTES=1800000;
const publicPostOrder=(a,b)=>b.sortTime.localeCompare(a.sortTime)||b.order-a.order;
// Exact category observation receipts are separate from whole-feed checks.
// A new unrelated read must not stamp a historical post as newly observed.
const publicCategoryText=p=>p?.sourceLabel==='Marc Merlin conditions relay'?relayReportText(p.text):p?.text;
async function categoryReceiptKey(p,kind){
 const time=Date.parse(p?.publishedAt),value=publicCategoryText(p);
 if(!Number.isFinite(time)||typeof value!=='string'||!value.trim()||!/^https:\/\//.test(p?.source||'')||kind==='access'&&!resortAccessRelevant(value))return null;
 return rsHash(JSON.stringify([new Date(time).toISOString(),p.source,value.trim()]));
}
export async function resortCategoryReceipts(posts,observedAt){
 const checked=Date.parse(observedAt),result={};
 for(const kind of ['access','parking']){
  const relevant=posts.filter(p=>p.categories?.includes(kind)&&Number.isFinite(Date.parse(p.publishedAt))&&Date.parse(p.publishedAt)<=checked&&(kind!=='access'||resortAccessRelevant(publicCategoryText(p))));
  const latest=Math.max(...relevant.map(p=>Date.parse(p.publishedAt)));
  const keys=await Promise.all(relevant.filter(p=>Date.parse(p.publishedAt)===latest).map(p=>categoryReceiptKey(p,kind)));
  const distinct=[...new Set(keys)];
  result[kind]=distinct.length===1&&distinct[0]?{state:'observed',key:distinct[0],issuedAt:new Date(latest).toISOString()}:distinct.length>1?{state:'same-issue-dispute',issuedAt:new Date(latest).toISOString()}:null;
 }
 return result;
}
export async function verifiedResortCategory(p,kind,receipts,checkedAt){
 if(!p)return null;
 const receipt=receipts?.[kind],key=await categoryReceiptKey(p,kind),checked=Date.parse(checkedAt),issue=Date.parse(p.publishedAt);
 const current=receipt?.state==='observed'&&key&&receipt.key===key&&Date.parse(receipt.issuedAt)===issue&&Number.isFinite(checked)&&checked>=issue;
 const {eventId,observedAt,...original}=p;
 return current?{...original,categoryObservedAt:new Date(checked).toISOString()}:{...original,categoryObservedAt:null,retainedFromPreviousRead:true,previousRelayCheckedAt:observedAt||null,...(receipt?.state==='same-issue-dispute'&&Date.parse(receipt.issuedAt)===issue?{categoryDisputed:true}:{})};
}
// Keep restrictive evidence visible when the same clock is disputed or
// a newer category message never clears the earlier named restriction.
export async function selectResortCategory(posts,kind,receipts,checkedAt){
 const matching=posts.filter(p=>p?.categories?.includes(kind)&&(kind!=='access'||resortAccessRelevant(publicCategoryText(p))));
 let primary=matching[0];if(!primary)return null;
 const accessState=/\b(?:road|drive|highway|hwy|grade|spur)(?:\s+\d+)?\s+(?:(?:is|are|remain|remains|still|now|has been|have been)\s+)*(?:closed|blocked)\b/i;
 const lotState=/\ball (?:parking )?lots (?:are )?(?:full|closed|sold out)\b/i;
 const restrictive=p=>(kind==='access'?accessState:lotState).test(publicCategoryText(p)||'');
 const clock=Date.parse(primary.publishedAt),same=matching.filter(p=>Number.isFinite(clock)&&Date.parse(p.publishedAt)===clock);
 let other=null;
 // Archived conflicting versions of the same publisher issue stay
 // disputed even if a later read repeats only one of those versions.
 const historicalKeys=[...new Set(await Promise.all(same.map(p=>categoryReceiptKey(p,kind))))].filter(Boolean);
 if(historicalKeys.length>1)receipts={...receipts,[kind]:{state:'same-issue-dispute',issuedAt:new Date(clock).toISOString()}};
 if(receipts?.[kind]?.state==='same-issue-dispute'){
  primary=same.find(restrictive)||primary;
  other=same.find(p=>publicCategoryText(p)!==publicCategoryText(primary));
 }
 const output=await verifiedResortCategory(primary,kind,receipts,checkedAt);
 if(other)output.conflictingCategoryPost=publicCategoryText(other);
 const date=t=>Number.isFinite(t)?new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t)):null;
 const observed=Date.parse(checkedAt),today=date(observed);
 const earlier=matching.find(p=>restrictive(p)&&Date.parse(p.publishedAt)<clock&&date(Date.parse(p.publishedAt))===today);
 if(earlier&&!restrictive(primary)){
  const prev=publicCategoryText(earlier),next=publicCategoryText(primary);
  const road=/\b((?:[A-Za-z0-9-]+[ \t]+){1,3}(?:road|drive|highway|hwy|grade|spur)(?:\s+\d+)?)\s+(?:(?:is|are|remain|remains|still|now|has been|have been)\s+)*(?:closed|blocked)\b/i.exec(prev)?.[1];
  const cleared=kind==='parking'?/\b(?:all|some) (?:parking )?lots (?:are |have )?(?:open|available|spaces|reopened)\b/i.test(next):road&&(prev.match(new RegExp(accessState.source,'gi'))||[]).length===1&&new RegExp('\\b'+road+'\\s+(?:(?:is|are|now|has been|have been)\\s+)*(?:open|reopened|cleared)\\b','i').test(next);
  if(!cleared||!output.categoryObservedAt)output.earlierCategoryRestriction=await verifiedResortCategory(earlier,kind,null,null);
 }
 return output;
}
const retainedCategory=p=>p?{...p,categoryObservedAt:null,retainedFromPreviousRead:true,previousRelayCheckedAt:p.categoryObservedAt||p.previousRelayCheckedAt||null}:null;
const categoryPostFingerprint=p=>JSON.stringify([p?.source,p?.publishedAt,publicCategoryText(p)?.trim(),(p?.categories||[]).slice().sort()]);
// A foreground read can repair a category even when lifts are stale or the
// opposite happens. Keep archive identity/time, merged history, and each
// category's actual source receipt separate. Missing is not an open road.
export async function mergeResortCategoryReports(previous,fresh,now=Date.now()){
 if(!fresh||fresh.id!==previous?.id)return previous;
 const old=categorySourceReceipt(previous.id,previous.categorySourceCheck),next=categorySourceReceipt(previous.id,fresh.categorySourceCheck);
 const oldAt=Math.max(Date.parse(previous.relay?.observedAt)||0,Date.parse(old?.checkedAt)||0);
 const nextAt=Date.parse(next?.checkedAt);
 const diagnostics={...(previous.operationsSourceCheck||{})};
 for(const key of ['relay','officialNotice']){
  const c=fresh.operationsSourceCheck?.[key],before=diagnostics[key],at=Date.parse(c?.checkedAt);
  if(Number.isFinite(at)&&at<=now+60000&&(!Number.isFinite(Date.parse(before?.checkedAt))||at>=Date.parse(before.checkedAt)))diagnostics[key]=c;
 }
 const base={...previous,...(Object.keys(diagnostics).length?{operationsSourceCheck:diagnostics}:{})};
 if(!next||nextAt<oldAt||nextAt>now+60000)return base;
 if(next.state!=='report-read'){
  return {...base,categorySourceCheck:next,latestAccess:retainedCategory(previous.latestAccess),latestParking:retainedCategory(previous.latestParking),liveSourceFallback:true};
 }
 // A successful but older cached lease, or a claim detached from its
 // original source/read time, cannot replace an accepted archived read.
 if(nextAt>now||now-nextAt>600000||fresh.relay?.source!==next.source||Date.parse(fresh.relay?.observedAt)!==nextAt||!Array.isArray(fresh.posts))return base;
 const freshPosts=fresh.posts.filter(p=>p?.source===next.source&&typeof p.text==='string'&&p.text.trim()&&Array.isArray(p.categories)&&p.categories.every(k=>typeof k==='string')&&Date.parse(p.observedAt)===nextAt);
 const archivedPosts=Array.isArray(previous.posts)?previous.posts:[];
 const ordered=rows=>rows.slice().sort((a,b)=>(Date.parse(b.publishedAt)||0)-(Date.parse(a.publishedAt)||0)||(Date.parse(b.observedAt)||0)-(Date.parse(a.observedAt)||0));
 const unique=rows=>[...new Map(rows.map(p=>[categoryPostFingerprint(p),p]).reverse()).values()];
 const posts=ordered(unique([...archivedPosts,...freshPosts]));
 // A compacted archive can still retain a specifically selected closure.
 // Use those exact historical texts for selection, but do not invent events.
 const earlier=[previous.latestAccess,previous.latestParking,previous.latestAccess?.earlierCategoryRestriction,previous.latestParking?.earlierCategoryRestriction].filter(p=>p&&typeof p.text==='string'&&Array.isArray(p.categories));
 const candidates=ordered(unique([...posts,...earlier]));
 const receipts=await resortCategoryReceipts(freshPosts,next.checkedAt);
 const choose=async(kind,prior)=>{
  const selected=await selectResortCategory(candidates,kind,receipts,next.checkedAt);
  if(!selected)return null;
  const sameIssue=prior&&Number.isFinite(Date.parse(prior.publishedAt))&&Date.parse(prior.publishedAt)===Date.parse(selected.publishedAt);
  if(sameIssue&&prior.categoryDisputed)return retainedCategory({...prior,categoryDisputed:true});
  if(sameIssue&&!selected.categoryObservedAt&&categoryPostFingerprint(selected)===categoryPostFingerprint(prior)){
   return {...selected,previousRelayCheckedAt:prior.categoryObservedAt||prior.previousRelayCheckedAt||selected.previousRelayCheckedAt||null};
  }
  return selected;
 };
 const [latestAccess,latestParking]=await Promise.all([choose('access',previous.latestAccess),choose('parking',previous.latestParking)]);
 return {...base,categorySourceCheck:next,relay:fresh.relay,posts:posts.slice(0,100),latestAccess,latestParking,liveSourceFallback:true};
}
function relayMetadata(row){try{return row?JSON.parse(row.report):null}catch{return null}}
function publicPostCache(meta){
 const cache=meta?.publicPosts;
 if(cache?.version!==PUBLIC_POST_CACHE_VERSION||cache.unseeded||!Array.isArray(cache.entries)||cache.entries.length>100)return null;
 if(cache.entries.some(e=>!e||typeof e.eventId!=='string'||typeof e.sortTime!=='string'||!Number.isFinite(e.order)||!Array.isArray(e.categories)||e.categories.some(c=>typeof c!=='string')||(e.post!==null&&(!e.post||typeof e.post.text!=='string'||e.post.eventId!==e.eventId||typeof e.post.observedAt!=='string'||!Array.isArray(e.post.categories)))))return null;
 const seen=new Set();if(cache.entries.some((e,i)=>{if(seen.has(e.eventId)||(i&&publicPostOrder(cache.entries[i-1],e)>0)||(e.post&&JSON.stringify(e.categories)!==JSON.stringify(e.post.categories)))return true;seen.add(e.eventId);return false}))return null;
 if(cache.entries.some(e=>e.post===null)&&cache.limited!==true)return null;
 for(const kind of ['access','parking'])if(cache.entries.find(e=>e.categories.includes(kind))?.post===null)return null;
 return cache;
}
function publicPostEntry(event,order){const post={...JSON.parse(event.report),eventId:event.id,observedAt:event.time};return {eventId:event.id,sortTime:event.published??event.time,order,categories:post.categories||[],post}}
function packPublicPosts(meta,entries){
 const ordered=[...new Map(entries.map(e=>[e.eventId,e])).values()].sort(publicPostOrder).slice(0,100).map(e=>({...e}));
 const cache={version:PUBLIC_POST_CACHE_VERSION,entries:ordered,limited:ordered.some(e=>e.post===null)},bytes=value=>new TextEncoder().encode(JSON.stringify(value)).length;let size=bytes({...meta,publicPosts:cache});
 const required=new Set(['access','parking'].map(kind=>ordered.find(e=>e.categories.includes(kind))?.eventId).filter(Boolean));
 for(let i=ordered.length-1;size>PUBLIC_POST_CACHE_BYTES&&i>=0;i--)if(ordered[i].post&&!required.has(ordered[i].eventId)){size-=bytes(ordered[i].post)-4;ordered[i].post=null;if(!cache.limited){cache.limited=true;size--}}
 if(size>PUBLIC_POST_CACHE_BYTES)return {version:PUBLIC_POST_CACHE_VERSION,entries:[],limited:true,unseeded:true};
 return cache;
}
const recentPublicPostsSQL="SELECT * FROM road_events WHERE road=? AND kind IN ('operations-post','operations-baseline') ORDER BY COALESCE(published,time) DESC LIMIT 100";
export async function recordResortData(env,result,cfg,refreshOlder=null){
 const db=env.DB;let resorts=result.resorts.filter(r=>RESORTS[r.id]);const keys=new Set();
 for(const r of resorts){const key='resort:'+r.id;keys.add(key);keys.add(key+':relay');for(const p of r.relay?.posts||[])if(p.snapshot)keys.add(key+':snapshot:'+(p.snapshotKey||p.categories.join(',')))}
 if(!keys.size)return {changes:0,failed:[],comparisonComplete:false};
 // Primary-key seeks are independent of retained history size. One JSON bind
 // also keeps large feeds below D1's bound-parameter limit.
 const prior=await rsRows(db,'SELECT * FROM road_state WHERE road IN (SELECT value FROM json_each(?))',JSON.stringify([...keys]));
 const states=new Map(prior.map(s=>[s.road,s])),statements=[],candidates=[],failed=[],relayUpdates=new Map(),cacheEntries=new Map(),seedResorts=[],sourceChecks={},operationsSourceChecks={},categorySourceChecks={};let changes=0;
 // A successful scheduled source read can still be an older publisher copy.
 // Revalidate only that exact Vail URL once, based on the genuine stored
 // publication clock, not on wall-clock age or a different source's report.
 // Keep a failed attempt as explicitly unverified; never send stale alerts.
 if(refreshOlder)resorts=await Promise.all(resorts.map(async r=>{
  if(!['heavenly','kirkwood','northstar'].includes(r.id)||!r.lift?.ok||r.lift.check?.state!=='report-read')return r;
  const row=states.get('resort:'+r.id);let previous;try{previous=JSON.parse(row?.report)}catch{return r}
  const firstAt=r.lift.observedAt||r.observedAt,first=Date.parse(firstAt),firstIssue=Date.parse(r.lift.issuedAt),floor=Date.parse(previous?.issuedAt),previousObserved=Date.parse(row?.observed);
  if(![first,firstIssue,floor,previousObserved].every(Number.isFinite)||first<previousObserved||floor>first+300000||firstIssue>=floor)return r;
  let next=null;try{next=await refreshOlder(r.id)}catch{}
  const l=next?.lift,at=Date.parse(l?.observedAt),issue=Date.parse(l?.issuedAt),checked=l?.check?.checkedAt;
  const exact=next?.id===r.id&&next.source===RESORTS[r.id].liftSource&&l?.ok===true&&l.check?.state==='report-read'&&Array.isArray(l.lifts)&&l.lifts.length>0&&Number.isFinite(at)&&Number.isFinite(issue)&&Date.parse(checked)===at&&at>first&&at-first<=60000&&at<=Date.now()+60000&&at>previousObserved&&issue<=at+60000&&at-issue<=24*3600000;
  const conflicting=exact&&!!legacyIssueDispute(previous,l,row.observed,l.observedAt);
  const recovered=exact&&issue>=floor&&!conflicting;
  const rollback=resortRollbackReceipt({state:recovered?'recovered':conflicting?'same-issue-dispute':exact&&issue<floor?'still-older':'unverified',firstIssuedAt:r.lift.issuedAt,firstObservedAt:firstAt,previousIssuedAt:previous.issuedAt,checkedAt:operationsClock(checked)||new Date().toISOString(),returnedIssuedAt:exact?l.issuedAt:null,returnedObservedAt:exact?l.observedAt:null});
  if(!recovered)return {...r,lift:{...r.lift,check:{...r.lift.check,rollback}},...(conflicting?{contradictoryLift:l}:{})};
  // Northstar's notices must belong to the same newly read page as its
  // lifts. Other resorts' independently read mailing-list clocks remain.
  return {...r,lift:{...l,check:{...l.check,rollback}},...(r.id==='northstar'?{observedAt:l.observedAt,relay:next.relay||{ok:false,error:'Official operations feed unavailable'}}:{officialNotice:next.officialNotice||{source:next.source,checkedAt:l.observedAt,state:'page-unverified'}})};
 }));
 // A first observation, a recovered gap, or an older cached lift response
 // cannot establish that nothing changed between two complete checks.
 const compared=new Set();
 for(const r of resorts){
  const config=RESORTS[r.id],key='resort:'+r.id,old=states.get(key),relayKey=key+':relay',relayOld=states.get(relayKey);
  // Resort sites sometimes serve an older cached page. Older news is not a change (PR #20),
  // even during long feed gaps. A corrupt future timestamp must not lock out recovery.
  let oldReport=null;try{oldReport=old?.report?JSON.parse(old.report):null}catch{}
  // Read stored lifts the way new ones are read, so an app update on its own is not a lift change.
  if(Array.isArray(oldReport?.lifts)){
   const qualified=new Map((r.lift?.lifts||[]).filter(l=>l.qualifiedOpen).map(l=>[l.id,l]));
   oldReport.lifts=oldReport.lifts.map(l=>{
    if(l.sourceConflict||l.status!=='Unknown')return l;
    if(qualified.has(l.id)&&qualified.get(l.id).rawStatus===l.rawStatus)return {...l,status:'Open',qualifiedOpen:true};
    return {...l,status:liftStatus(l.rawStatus)};
   });
  }
  const liftObservedAt=r.lift.observedAt||r.observedAt;
  const storedIssuedAt=Date.parse(oldReport?.issuedAt),observed=Date.parse(liftObservedAt),issued=Date.parse(r.lift?.issuedAt);
  const staleLift=r.lift.ok&&(Number.isFinite(storedIssuedAt)&&storedIssuedAt<=observed+300000&&issued<storedIssuedAt||Number.isFinite(Date.parse(old?.observed))&&Date.parse(old.observed)>observed);
  const sharedLift=r.lift.check?.state==='shared-receipt';
  const datedLiftCurrent=Number.isFinite(issued)&&issued<=observed+60000&&observed-issued<=24*3600000;
  const priorDisputed=oldReport?.issueDispute?.state==='same-issue-dispute'&&Date.parse(oldReport.issueDispute.issuedAt)===storedIssuedAt;
  const candidate=r.contradictoryLift||r.lift,candidateObserved=candidate.observedAt||liftObservedAt;
  const issueDispute=r.lift.ok&&oldReport?legacyIssueDispute(oldReport,candidate,old?.observed,candidateObserved):null;
  const labelConflict=r.lift.lifts?.some(l=>l.sourceConflict),priorLabelConflict=oldReport?.lifts?.some(l=>l.sourceConflict);
  if(r.lift.check||issueDispute||labelConflict){
   const state=issueDispute?'same-issue-dispute':!r.lift.ok?r.lift.check.state:labelConflict?'report-invalid':staleLift?'older-response':!datedLiftCurrent?'historical-or-undated':Date.parse(old?.observed)===observed?'reused-receipt':sharedLift?'shared-receipt':'report-read';
   sourceChecks[r.id]={...r.lift.check,state,issuedAt:issueDispute?.issuedAt||r.lift.issuedAt||null,observedAt:r.lift.ok?candidateObserved:null,...(issueDispute?{checkedAt:candidateObserved,issueDispute}:{})};
  }
  const relayObservedAt=resortRelayObservedAt(r);
  const comparable=(state,at)=>state&&Number.isFinite(Date.parse(state.observed))&&Date.parse(at)>Date.parse(state.observed)&&Date.parse(at)-Date.parse(state.observed)<=600000;
  if(r.lift.ok&&!staleLift&&!sharedLift&&!priorDisputed&&!issueDispute&&!labelConflict&&!priorLabelConflict&&r.relay.ok&&datedLiftCurrent&&Array.isArray(oldReport?.lifts)&&comparable(old,liftObservedAt)&&comparable(relayOld,relayObservedAt))compared.add(r.id);
  if(sharedLift||issueDispute||labelConflict)failed.push(r.id+':lifts'); // direct scheduled check remains unverified
  if(issueDispute){
   // Preserve the original receipt and observation clock. A conflicting
   // same-issue read cannot be a transition or overwrite the baseline.
   if(!priorDisputed)statements.push(db.prepare('UPDATE road_state SET report=? WHERE road=? AND report=? AND observed=?').bind(JSON.stringify({...JSON.parse(old.report),issueDispute}),key,old.report,old.observed));
  }else if(staleLift||r.lift.ok&&r.lift.observedAt&&Date.parse(old?.observed)===observed){}else if(r.lift.ok){
   const snapshot={...r.lift,id:r.id,source:config.liftSource,observedAt:liftObservedAt};delete snapshot.ok;
   const report=JSON.stringify(snapshot),hash=await rsHash(JSON.stringify(r.lift.lifts)),id=crypto.randomUUID();
   if(priorDisputed||old?.hash!==hash&&JSON.stringify(oldReport?.lifts)!==JSON.stringify(r.lift.lifts)){
    const excluded=disputedLiftIDs(oldReport?.lifts,r.lift.lifts),comparableLifts=rows=>(rows||[]).filter(l=>!excluded.has(l.id));
    const shownChange=!oldReport||liftFacts(comparableLifts(oldReport.lifts))!==liftFacts(comparableLifts(r.lift.lifts));
    const transition=old&&!priorDisputed&&(shownChange||!excluded.size);
    const event={id,road:key,time:liftObservedAt,previous_time:old?.observed||null,old_status:old?.status||null,new_status:'lifts',old_report:oldReport?JSON.stringify(oldReport):old?.report||null,report,source:config.liftSource,kind:transition?'lift-change':'lift-baseline',published:r.lift.issuedAt};
    statements.push(db.prepare('INSERT INTO road_events(id,road,time,previous_time,old_status,new_status,old_report,report,source,kind,published) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(...Object.values(event)));
    if(transition){changes++;if(shownChange&&cfg.email_enabled&&resortSubscribed(cfg,r.id,['lifts']))statements.push(db.prepare('INSERT INTO email_outbox(id,event_id,payload,state,created) VALUES(?,?,?,?,?)').bind(id,id,'','queued',liftObservedAt))}
   }
   statements.push(db.prepare('INSERT INTO road_state(road,hash,status,report,observed,changed,source) VALUES(?,?,?,?,?,?,?) ON CONFLICT(road) DO UPDATE SET hash=excluded.hash,status=excluded.status,report=excluded.report,observed=excluded.observed,changed=CASE WHEN road_state.hash<>excluded.hash THEN excluded.changed ELSE road_state.changed END,source=excluded.source').bind(key,hash,r.lift.open+'/'+r.lift.total,report,liftObservedAt,liftObservedAt,config.liftSource));
  }else failed.push(r.id+':lifts');
  const diagnostic=resortOperationsReceipt(r.id,{relay:r.relay?.check,officialNotice:r.officialNotice});if(diagnostic)operationsSourceChecks[r.id]=diagnostic;
  const categoryCheck=resortCategorySourceCheck(r);if(categoryCheck)categorySourceChecks[r.id]=categoryCheck;
  if(!r.relay.ok||!relayObservedAt||Date.parse(relayObservedAt)<Date.parse(relayOld?.observed)){failed.push(r.id+':operations');continue}
  const source=r.relay.source,posts=r.relay.posts;
  // Source observation/issue timestamps alone do not change an operations post.
  // Preserve the same messageId+text identity as the historical importer.
  const hash='posts-v2:'+await rsHash(JSON.stringify(posts.map(p=>[p.messageId,relayIdentityText(p),p.snapshot?(p.snapshotKey||p.categories.join(',')):null])));
  const categoryReceipts=await resortCategoryReceipts(posts,relayObservedAt);
  if(relayOld?.hash===hash){
   // Keep the same keyed atomic write and event identity. Update only the
   // tiny exact-category receipts, not the historical post array.
   statements.push(db.prepare("UPDATE road_state SET observed=?,source=?,report=json_set(CASE WHEN json_valid(report) THEN report ELSE '{}' END,'$.categoryReceipts',json(?)) WHERE road=?").bind(relayObservedAt,source,JSON.stringify(categoryReceipts),relayKey));continue;
  }
  const previousCache=publicPostCache(relayMetadata(relayOld));
  if(previousCache)cacheEntries.set(r.id,previousCache.entries.map(e=>({...e})));else seedResorts.push(r.id);
  if(relayOld?.hash!==hash){
   for(const original of posts){
    let post=original,checkpoint=null;
    if(post.snapshot){
     const checkpointKey=key+':snapshot:'+(post.snapshotKey||post.categories.join(',')),fingerprint=await rsHash(post.text);
     if(states.get(checkpointKey)?.hash===fingerprint)continue;
     post={...post,messageId:post.messageId+'@'+relayObservedAt};
     checkpoint=db.prepare('INSERT INTO road_state(road,hash,status,report,observed,changed,source) VALUES(?,?,?,?,?,?,?) ON CONFLICT(road) DO UPDATE SET hash=excluded.hash,report=excluded.report,observed=excluded.observed,changed=excluded.changed,source=excluded.source').bind(checkpointKey,fingerprint,'snapshot',JSON.stringify(post),relayObservedAt,relayObservedAt,post.source);
    }
    const id='resort-post-'+r.id+'-'+await rsHash(post.messageId+'\n'+relayIdentityText(post));
    candidates.push({id,post,checkpoint,relayOld,resort:r.id,event:{id,road:key,time:relayObservedAt,previous_time:null,old_status:null,new_status:post.categories.join(','),old_report:null,report:JSON.stringify(post),source:post.source,kind:relayOld?'operations-post':'operations-baseline',published:post.publishedAt}});
   }
  }
  const meta={source,latestPublishedAt:posts.at(-1)?.publishedAt||null,observedAt:relayObservedAt,categoryReceipts};
  relayUpdates.set(r.id,{meta,relayKey,hash,observedAt:relayObservedAt,source});
 }
 const ids=[...new Set(candidates.map(p=>p.id))];let existing=[];
 if(seedResorts.length){
  // Seed legacy metadata and look up candidate identities in one D1 call.
  const queries=seedResorts.map(id=>db.prepare(recentPublicPostsSQL).bind('resort:'+id));if(ids.length)queries.push(db.prepare('SELECT id FROM road_events WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)));
  const seeded=await db.batch(queries);for(let i=0;i<seedResorts.length;i++){const rows=seeded[i]?.results||[];cacheEntries.set(seedResorts[i],rows.map((e,index)=>publicPostEntry(e,rows.length-index)))}if(ids.length)existing=seeded.at(-1)?.results||[];
 }else if(ids.length)existing=await rsRows(db,'SELECT id FROM road_events WHERE id IN (SELECT value FROM json_each(?))',JSON.stringify(ids));
 const known=new Set(existing.map(p=>p.id)),orders=new Map([...cacheEntries].map(([id,entries])=>[id,Math.max(0,...entries.map(e=>e.order))]));
 for(const candidate of candidates){
  const {id,event,post,checkpoint,relayOld,resort}=candidate;
  if(!known.has(id)){
   known.add(id);const order=(orders.get(resort)||0)+1;orders.set(resort,order);cacheEntries.get(resort).push(publicPostEntry(event,order));
   statements.push(db.prepare('INSERT OR IGNORE INTO road_events(id,road,time,previous_time,old_status,new_status,old_report,report,source,kind,published) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(...Object.values(event)));
   if(relayOld){changes++;if(cfg.email_enabled&&resortSubscribed(cfg,resort,post.categories))statements.push(db.prepare("INSERT OR IGNORE INTO email_outbox(id,event_id,payload,state,created) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM road_events WHERE id=? AND kind='operations-post')").bind(id,id,'','queued',event.time,id))}
  }
  if(checkpoint)statements.push(checkpoint);
 }
 for(const [id,update] of relayUpdates){const {meta,relayKey,hash,observedAt,source}=update;meta.publicPosts=packPublicPosts(meta,cacheEntries.get(id)||[]);statements.push(db.prepare('INSERT INTO road_state(road,hash,status,report,observed,changed,source) VALUES(?,?,?,?,?,?,?) ON CONFLICT(road) DO UPDATE SET hash=excluded.hash,report=excluded.report,observed=excluded.observed,changed=CASE WHEN road_state.hash<>excluded.hash THEN excluded.changed ELSE road_state.changed END,source=excluded.source').bind(relayKey,hash,'connected',JSON.stringify(meta),observedAt,observedAt,source))}
 // The relay hash, snapshot checkpoints, immutable events and notices commit
 // together. A failed batch cannot hide an unrecorded post on the next check.
 if(statements.length)await db.batch(statements);
 return {changes,failed,...(Object.keys(sourceChecks).length?{sourceChecks}:{}),...(Object.keys(operationsSourceChecks).length?{operationsSourceChecks}:{}),...(Object.keys(categorySourceChecks).length?{categorySourceChecks}:{}),comparisonComplete:failed.length===0&&Object.keys(RESORTS).every(id=>compared.has(id))};
}
// The publication clock and retrieval clock are independent. A fresh HTTP
// response to yesterday's cached page is a historical report, not a new one.
export function resortLiftIsCurrent(issuedAt,observedAt,now=Date.now()){
 const issued=Date.parse(issuedAt),observed=Date.parse(observedAt);
 return Number.isFinite(issued)&&Number.isFinite(observed)&&observed<=now+60000&&now-observed<=600000&&issued<=observed+60000&&issued<=now+60000&&now-issued<=24*3600000;
}
export async function resortStatus(env){
 const keys=Object.keys(RESORTS).flatMap(id=>['resort:'+id,'resort:'+id+':relay']);
 // Keep the warm public snapshot to one D1 request. The extra indexed
 // monitor receipt is a single projected row, not a scan or a raw run payload.
 const rows=await rsRows(env.DB,`SELECT road,hash,status,report,observed,changed,source FROM road_state WHERE road IN (${keys.map(()=>'?').join(',')})
  UNION ALL SELECT 'resort:operations-source-checks',NULL,status,
   CASE WHEN json_valid(detail) THEN json_object('operations',json_extract(detail,'$.resorts.operationsSourceChecks'),'categories',json_extract(detail,'$.resorts.categorySourceChecks')) END,
   finished,finished,NULL FROM (SELECT finished,status,detail FROM monitor_runs WHERE finished IS NOT NULL ORDER BY started DESC LIMIT 1)`,...keys);
 const states=rows.filter(s=>s.road!=='resort:operations-source-checks');
 let diagnostics={};try{diagnostics=JSON.parse(rows.find(s=>s.road==='resort:operations-source-checks')?.report||'{}')||{}}catch{}
 // A shared receipt can be quarantined by an out-of-order contradictory
 // observation after an earlier monitor stored it. Retain the archive, but
 // do not continue to present that stored receipt as a current verified one.
 const parsed=new Map(states.filter(s=>!s.road.endsWith(':relay')).map(s=>[s.road,JSON.parse(s.report)]));
 const needsShared=[...parsed.values()].some(r=>r?.check?.state==='shared-receipt');
 const shared=needsShared?await readRecentVailReceipts(env.DB):[];
 const resorts=await Promise.all(Object.entries(RESORTS).map(async([id,c])=>{
  const lift=states.find(s=>s.road==='resort:'+id),relay=states.find(s=>s.road==='resort:'+id+':relay'),meta=relayMetadata(relay),cache=publicPostCache(meta);
  const entries=cache?cache.entries:(await rsRows(env.DB,recentPublicPostsSQL,'resort:'+id)).map((e,index)=>publicPostEntry(e,100-index));
  const liftReport=parsed.get('resort:'+id)||null;
  const sharedUnverified=liftReport?.check?.state==='shared-receipt'&&!shared.some(r=>r.id===id&&r.report.issuedAt===liftReport.issuedAt&&Date.parse(r.observedAt)>=Date.parse(lift.observed));

  const displayPost=p=>p?.sourceLabel==='Marc Merlin conditions relay'?{...p,text:relayReportText(p.text)}:p;
  const posts=entries.filter(e=>e.post).map(e=>displayPost(e.post)),category=kind=>selectResortCategory(posts,kind,meta?.categoryReceipts,relay?.observed);
  let [latestAccess,latestParking]=await Promise.all([category('access'),category('parking')]);
  const categorySourceCheck=categorySourceReceipt(id,diagnostics.categories?.[id]);
  if(categorySourceCheck&&categorySourceCheck.state!=='report-read'&&Date.parse(categorySourceCheck.checkedAt)>=(Date.parse(relay?.observed)||0)){
   latestAccess=retainedCategory(latestAccess);latestParking=retainedCategory(latestParking);
  }
  return {id,name:c.name,liftScope:id==='palisades'?'combined-olympic-alpine':'single-resort',operationsLabel:c.adapter==='mtnfeed'?'OFFICIAL OPERATIONS FEED':c.adapter==='notices'?'OFFICIAL SITE NOTICES':'PUBLIC OPERATIONS RELAY',operationsNote:c.adapter==='notices'?'Northstar sitewide access and parking notices are monitored. No live parking capacity or Northstar Drive status feed is available. Check the official operations channels before arrival.':c.adapter==='mtnfeed'?'Published lot status does not guarantee a space. Empty road reports do not confirm access.':'Public conditions posts may be delayed.',liftSource:c.liftSource,parkingSource:c.parkingSource,lifts:liftReport,liftObservedAt:lift?.observed||null,liftCheck:liftReport?.check||null,liftStale:!!liftReport?.issueDispute||sharedUnverified||!resortLiftIsCurrent(liftReport?.issuedAt,lift?.observed),operationsSourceCheck:resortOperationsReceipt(id,diagnostics.operations?.[id]),categorySourceCheck,...(liftReport?.issueDispute?{liftRefreshCheck:{state:'same-issue-dispute',checkedAt:liftReport.issueDispute.conflictingObservedAt,issuedAt:liftReport.issueDispute.issuedAt}}:sharedUnverified?{liftRefreshCheck:{state:'shared-receipt-unverified',checkedAt:new Date().toISOString()}}:{}),relay:relay?{source:relay.source||meta?.source,latestPublishedAt:meta?.latestPublishedAt||null,observedAt:relay.observed}:null,posts,latestAccess,latestParking,...(meta?.publicPosts?.limited?{postsLimited:true}:{})};
 }));return {resorts,retrievedAt:new Date().toISOString()};
}
