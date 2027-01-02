import {operationClock} from './resorts.js';
import {nearbyOperatingDate} from './lift-terrain.js';

// Numbers are the operator Page IDs in About > Page transparency, not the
// story/profile identifiers. One publisher covers two distinct mountains.
export const resortPages=[
 {id:'heavenly',handle:'SkiHeavenly',pageId:'12029302374',areas:['heavenly']},
 {id:'kirkwood',handle:'KirkwoodMtn',pageId:'71261558252',areas:['kirkwood']},
 {id:'northstar',handle:'Northstar',pageId:'74373009442',areas:['northstar']},
 {id:'palisades',handle:'palisadestahoe',pageId:'22469859043',areas:['palisades','alpine']},
 {id:'rose',handle:'MtRoseSkiTahoe',pageId:'110183809646',areas:['rose']}
];
const fbDay=ms=>new Date(ms).toLocaleDateString('en-CA',{timeZone:'America/Los_Angeles'});
const fbAddDay=day=>new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10);
const fbPageURL=p=>'https://www.facebook.com/'+p.handle+'/';
const fbCacheKey=p=>'resort-facebook:v1:'+p.pageId;
const fbHour=3600000;

// Directly checked on the operator's public page. This dated advisory is
// independent of API health. The display window is not a reopening date.
const fbChair4={
 publisher:'kirkwood',areas:['kirkwood'],kind:'lift',lift:'4',liftId:'3190',status:'closed',
 issuedAt:'2027-01-01T02:03:00.000Z',publishedDate:'2026-12-31',reviewed:true,
 source:'https://www.facebook.com/KirkwoodMtn/posts/pfbid0qSfxWXV78WrZrUhD9cY2aMuTn48y7bv8gLCMk88Zwa56bWG1xuA7TkzauYwmhfKml',
 title:'Chair 4 (Sunrise) closed for assessment',
 text:'An avalanche during mitigation work on Thimble Peak damaged Chair 4 on Dec 30. Kirkwood reported no injuries and gave no reopening date. Backside and Thunder Saddle access depends on conditions and patrol decisions.'
};

const reviewedLiftKey='reviewed-lift-resolution:kirkwood:3190:2027-01-01T02:03:00Z';
const reviewedLiftSource='https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
const reviewedLiftClock=Date.parse(fbChair4.issuedAt);
function validLiftResolution(r,now){
 return r?.liftId===fbChair4.liftId&&r.noticeIssuedAt===fbChair4.issuedAt&&
  (r.kind==='lift-inventory'&&r.source===reviewedLiftSource||r.kind==='operator-post'&&fbPermalink(resortPages.find(p=>p.id==='kirkwood'),r.source))&&
  Date.parse(r.issuedAt)>reviewedLiftClock&&Date.parse(r.issuedAt)<=Date.parse(r.observedAt)&&Date.parse(r.observedAt)<=now;
}
export async function reviewedLiftResolution(db,now=Date.now(),candidate=null){
 let saved=null;
 if(db)try{saved=JSON.parse((await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(reviewedLiftKey).first())?.payload||'null')}catch{}
 if(validLiftResolution(saved,now))return saved;
 if(!validLiftResolution(candidate,now))return null;
 if(db)try{await db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind(reviewedLiftKey,JSON.stringify(candidate),candidate.observedAt).run()}catch{}
 return candidate;
}
export function verifiedReviewedLiftOpening(feed,now=Date.now()){
 const reports=(feed?.reports||[]).filter(r=>r?.id==='kirkwood');
 if(reports.length!==1)return null;
 const r=reports[0],issued=Date.parse(r.issuedAt),observed=Date.parse(r.observedAt),lifts=(r.lifts||[]).filter(l=>String(l.id)===fbChair4.liftId);
 if(r.source!==reviewedLiftSource||r.unavailable||r.stale||r.olderResponseAt||r.failedRefresh||r.operationDispute?.lifts||r.sameStampConflict||r.relayLiftConflicts?.some(x=>String(x.id)===fbChair4.liftId)||r.operationCheck?.state!=='report-read'||
    lifts.length!==1||lifts[0].status!=='Open'||lifts[0].sourceConflict||/partial|limited|mid[- ]?station|foot passenger|pedestrian/i.test(lifts[0].rawStatus||'')||
    !(reviewedLiftClock<issued&&issued<=observed&&observed<=now&&observed-issued<=7200000&&now-observed<=600000))return null;
 return {liftId:fbChair4.liftId,noticeIssuedAt:fbChair4.issuedAt,kind:'lift-inventory',source:r.source,issuedAt:r.issuedAt,observedAt:r.observedAt};
}
export function reviewedLiftDecision(now=Date.now(),resolution=null){
 if(now<reviewedLiftClock)return null;
 return {...fbChair4,reviewedDecision:true,reopeningUnverified:now-reviewedLiftClock>=7*86400000,resolution:validLiftResolution(resolution,now)?resolution:null};
}

function fbPermalink(p,raw){
 try{
  const url=new URL(raw);
  if(url.origin!=='https://www.facebook.com'||url.username||url.password)return null;
  const path=url.pathname.replace(/\/$/,'');
  if(/^\/reel\/\d+$/.test(path))return url.origin+path+'/';
  if(!new RegExp('^/(?:'+p.handle+'|'+p.pageId+')/(?:posts|videos)/(?:pfbid[A-Za-z0-9]+|[0-9]+)$','i').test(path))return null;
  return url.origin+path;
 }catch{return null}
}
const fbSubjects={
 heavenly:'Heavenly(?: Mountain(?: Resort)?)?',kirkwood:'Kirkwood(?: Mountain Resort)?',
 northstar:'Northstar(?: California(?: Resort)?)?',rose:'Mt\\.? Rose(?:\\s*[-–]\\s*Ski Tahoe| Ski Tahoe)?',
 palisades:'(?:both )?(?:Palisades(?: Tahoe)?(?: side)?|Olympic Valley|Alpine(?: Meadows)?(?: side)?)(?: and (?:Palisades(?: Tahoe)?|Alpine(?: Meadows)?|Olympic Valley))?'
};
function fbAreas(p,subject){
 if(p.id!=='palisades')return p.areas;
 if(/alpine/i.test(subject)&&/palisades|olympic valley/i.test(subject))return p.areas;
 if(/alpine/i.test(subject))return ['alpine'];
 if(/olympic valley|palisades(?: tahoe)? side/i.test(subject))return ['palisades'];
 // "Palisades Tahoe" can be the combined resort or one side.
 return [];
}
function fbDecision(p,text,issued){
 const today=fbDay(issued),when='(today|tomorrow|for the day|[A-Za-z]+ \\d{1,2}(?:st|nd|rd|th)?(?:,? 20\\d\\d)?|\\d{1,2}/\\d{1,2}(?:/20\\d\\d)?)';
 const subject=fbSubjects[p.id]+(p.areas.length===1?'|we|the entire resort':'');
 const decision=new RegExp('^('+subject+') (?:is |are |will be |will remain |remains? |has |have )?(closed|suspended|reopened|open for skiing)(?: for skiing and riding)?(?: on)? '+when+'(?: (?:due to|because of) [^.!?]+)?[.!]?$','i');
 const lift=/^Chair\s*#?(\d{1,2}) (?:is |will be |will remain |remains |has )?(closed|reopened|now open|on (?:wind )?hold)(?: (today|tomorrow|for the day))?[.!]?$/i;
 // Restrict machine decisions to an unambiguous headline. Never promote a
 // historical clause, a schedule, or a partial closure to a full-day closure.
 const line=text.replace(/\bMt\. Rose/gi,"Mt Rose").split(/\n|[.!]\s+/)[0].replace(/^((important )?(operational|operations|mountain|lift) update|weather alert):\s*/i,'').trim();
 // Yesterday's weather closure can appear alongside a new lift outage.
 const damage=text.match(/\bChair\s*#?(\d{1,2}) sustained damage(?: during the avalanche)?,? (?:and|which) will remain closed (?:while|pending|until further notice)\b/i);
 if(damage&&p.areas.length===1&&!/\breopen(?:ed|s)|now open\b/i.test(text))
  return {kind:'lift',areas:p.areas,lift:damage[1],status:'closed',damage:true};
 if(/\b(?:except|unless|if|until|tentative|may|might|could|partial|pending|aim|hope|plan(?:s|ning)?|scheduled|yesterday|morning|afternoon|evening|delayed|midday|temporarily|only|limited|early|late|but|portion|updated|reopen(?:s|ing)?|subject to|[ap]\.?m\.?\b)\b/i.test(text))return null;
 const m=line.match(decision);
 if(m){
  const areas=fbAreas(p,m[1]),day=m[3].toLowerCase();
  const date=day==='tomorrow'?fbAddDay(today):['today','for the day'].includes(day)?today:nearbyOperatingDate(day,issued);
  if(!areas.length||!date||date<today||date>fbAddDay(today))return null;
  const status=/closed|suspended/i.test(m[2])?'closed':'reopened';
  if(status==='reopened'&&(date!==today||/will |^all lifts/i.test(line)))return null;
  return {kind:'resort',date,areas,status};
 }
 const l=line.match(lift);
 if(l&&p.areas.length===1){
  const status=/closed/i.test(l[2])?'closed':/hold/i.test(l[2])?'hold':'reopened';
  if(!l[3]&&/will /i.test(line)||status==='reopened'&&/will |tomorrow/i.test(line))return null;
  return {kind:'lift',areas:p.areas,date:/tomorrow/i.test(l[3])?fbAddDay(today):today,lift:l[1],status};
 }
 return null;
}
export function facebookPost(p,row,now=Date.now()){
 if(!row||row.is_published!==true||row.from?.id!==p.pageId||!new RegExp('^'+p.pageId+'_\\d+$').test(row.id))return null;
 const issuedAt=operationClock(row.created_time),issued=Date.parse(issuedAt),source=fbPermalink(p,row.permalink_url);
 if(!source||!Number.isFinite(issued)||issued>now||now-issued>48*fbHour||typeof row.message!=='string')return null;
 const text=row.message.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/[^\S\n]+/g,' ').trim();
 if(!/\b(?:clos(?:ed|ure|ures|ing)|reopen(?:ed|ing)?|open(?:s|ing)?|operations?|operational|lifts?|chairs?|gondola|tram|holds?|delays?|delayed|parking|wind|avalanche|mitigation|terrain|access|suspended|suspension)\b/i.test(text))return null;
 const areas=fbAreas(p,text);
 const decision=fbDecision(p,text,issued);
 return {publisher:p.id,areas:areas.length?areas:p.areas,kind:'update',title:'Mountain update',...decision,
  issuedAt,publishedDate:fbDay(issued),source,text:text.length>480?text.slice(0,477)+'…':text};
}

// Only the protected scheduler may contact Meta. Never store access tokens,
// response bodies, user comments, publisher metadata, or paging URLs.
async function fbRead(p,token,now,request){
 const url=new URL('https://graph.facebook.com/v27.0/'+p.pageId+'/feed');
 url.searchParams.set('fields','id,from{id},is_published,created_time,message,permalink_url');
 url.searchParams.set('since',String(Math.floor((now-48*fbHour)/1000)));
 url.searchParams.set('limit','50');
 const response=await request(url.href,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(5500)});
 if(!response.ok)return {state:[401,403].includes(response.status)?'denied':'unavailable'};
 if(!response.body||Number(response.headers.get('content-length'))>1000000)return {state:'invalid'};
 const reader=response.body.getReader(),decoder=new TextDecoder();
 let raw='',size=0;
 for(;;){
  const {value,done}=await reader.read();if(done)break;
  if((size+=value.byteLength)>1000000){await reader.cancel();return {state:'invalid'}}
  raw+=decoder.decode(value,{stream:true});
 }
 const payload=JSON.parse(raw+decoder.decode());
 if(payload?.error||!Array.isArray(payload?.data))return {state:'invalid'};
 const posts=new Map();
 for(const row of payload.data.slice(0,50)){
  const post=facebookPost(p,row,now);
  if(post)posts.set(row.id,post);
 }
 const missingIdentity=payload.data.some(r=>r?.id?.startsWith?.(p.pageId+'_')&&(!r.from?.id||typeof r.is_published!=='boolean'));
 const sorted=[...posts.values()].sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt));
 return {state:missingIdentity||payload.paging?.next||sorted.length>20?'partial':'checked',posts:sorted.slice(0,20)};
}
export async function captureFacebookOperations(env,now=Date.now(),request=fetch){
 const token=env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim();
 if(!token)return {state:'not-configured'};
 if(!env.DB)return {state:'storage-unavailable'};
 const stamp=new Date(now).toISOString();
 const states=await Promise.all(resortPages.map(async p=>{
  const result=await fbRead(p,token,now,request).catch(()=>({state:'unavailable'}));
  const row={...result,checkedAt:stamp};
  if(result.posts)row.successAt=stamp;
  else {
   const last=await env.DB.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(fbCacheKey(p)).first();
   const prior=last&&JSON.parse(last.payload);
   if(prior?.successAt&&now-Date.parse(prior.successAt)<48*fbHour){row.posts=prior.posts;row.successAt=prior.successAt}
  }
  await env.DB.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE excluded.observed>evidence_cache.observed')
   .bind(fbCacheKey(p),JSON.stringify(row),stamp).run();
  return result.state;
 }));
 if(states[resortPages.findIndex(p=>p.id==='kirkwood')]==='checked')await facebookOperations(env.DB,true,now);
 return {state:states.every(x=>x==='checked')?'checked':'partial',checkedAt:stamp,states};
}
export async function facebookOperations(db,configured,now=Date.now()){
 let rows=[];
 if(configured&&db)try{
  const keys=resortPages.map(fbCacheKey);
  rows=(await db.prepare('SELECT cache_key,payload FROM evidence_cache WHERE cache_key IN (?,?,?,?,?)').bind(...keys).all()).results;
 }catch{rows=[]}
 const posts=[],pages=[],seen=new Set();
 if(now>=Date.parse(fbChair4.issuedAt)&&now-Date.parse(fbChair4.issuedAt)<7*86400000)posts.push(fbChair4);
 for(const p of resortPages){
  let row=null;
  try{row=JSON.parse(rows.find(r=>r.cache_key===fbCacheKey(p))?.payload||'null')}catch{}
  const checked=Date.parse(row?.checkedAt),ok=Date.parse(row?.successAt);
  const valid=checked<=now&&now-checked<12*60000,read=valid&&checked===ok&&['checked','partial'].includes(row?.state);
  const state=!configured?'not-configured':!row?'awaiting-check':!valid?'stale':read?row.state:row.state==='denied'?'denied':'unavailable';
  pages.push({...p,url:fbPageURL(p),state,checkedAt:checked<=now?row.checkedAt:null,successAt:ok<=now?row.successAt:null});
  if(!(ok<=checked&&checked<=now&&now-ok<=48*fbHour)||!Array.isArray(row?.posts))continue;
  for(const post of row.posts.slice(0,20)){
   const at=Date.parse(post?.issuedAt);
   if(!post||post.publisher!==p.id||!Array.isArray(post.areas)||!post.areas.length||!post.areas.every(id=>p.areas.includes(id))||!fbPermalink(p,post.source)||!(at<=ok&&now-at<=48*fbHour))continue;
   if(post.source===fbChair4.source||post.publisher==='kirkwood'&&post.issuedAt.slice(0,16)===fbChair4.issuedAt.slice(0,16)&&/thimble peak/i.test(post.text))continue;
   posts.push({...post,previous:!read});
  }
 }
 posts.sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt));
 const closures=[],updates=[];
 for(const post of posts){
  if(post.kind!=='resort'||post.previous||!post.date||pages.find(p=>p.id===post.publisher)?.state!=='checked'){updates.push(post);continue}
  for(const area of post.areas){
   const key=post.date+':'+area;
   if(seen.has(key))continue;
   seen.add(key);
   const scoped={...post,checkedAt:pages.find(p=>p.id===post.publisher).checkedAt,areas:[area],activity:'skiing and riding',facebook:true};
   if(post.status==='closed')closures.push(scoped);
   else updates.push(scoped);
  }
 }
 // A dated news card expires; the independent lift decision does not.
 const later=posts.filter(p=>p.publisher==='kirkwood'&&p.kind==='lift'&&p.lift==='4'&&!p.previous&&Date.parse(p.issuedAt)>reviewedLiftClock);
 const post=later[0],page=pages.find(p=>p.id==='kirkwood');
 const candidate=post?.status==='reopened'&&page?.state==='checked'&&!later.some(p=>p.issuedAt===post.issuedAt&&p.status!=='reopened')?
  {liftId:fbChair4.liftId,noticeIssuedAt:fbChair4.issuedAt,kind:'operator-post',source:post.source,issuedAt:post.issuedAt,observedAt:page.successAt}:null;
 const resolution=await reviewedLiftResolution(db,now,candidate),decision=reviewedLiftDecision(now,resolution);
 return {pages,updates,closures,liftDecisions:decision?[decision]:[],asOf:new Date(now).toISOString()};
}
