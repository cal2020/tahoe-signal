// Independent comparison of the dated official lift/trail listings.
// Matching listings never imply skiing or route access is confirmed.
import {pathToFileURL} from 'node:url';
import {realClock} from './live-snow-agreement.mjs';
const ROOT='https://tahoe-signal.escape4242.chatgpt.site';
const stem='/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
const vail={kirkwood:['https://www.kirkwood.com'+stem,9],heavenly:['https://www.skiheavenly.com'+stem,7],northstar:['https://www.northstarcalifornia.com'+stem,12]};
const pal='https://www.palisadestahoe.com/mountain-information/mountain-report',rose='https://skirose.com/feed/snow-report-xml';
const areas={palisades:['Palisades Peak','Emigrant Peak','High Camp','Granite Peak','Snow King Peak','KT Peak'],alpine:['Summit Peak','Scott/Lakeview Peak','Sherwood Bowl']};
const ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
const asArray=x=>Array.isArray(x)?x:[];
const clean=s=>String(s??'').trim();
const normalized=s=>clean(s).toLowerCase().replace(/[\s_-]/g,'');
const states={open:'Open',closed:'Closed',closedfortheday:'Closed for day',closedforday:'Closed for day',closedtoday:'Closed for day',closedday:'Closed for day',hold:'Hold',onhold:'Hold',windhold:'Hold',weatherhold:'Hold',mechanicalhold:'Hold',patrolhold:'Hold',windclosure:'Closed',weatherclosure:'Closed',patrolclosure:'Closed',delay:'Delayed',delayed:'Delayed',openingdelayed:'Delayed',delayedopening:'Delayed',anticipatedweatherimpact:'Weather risk',scheduled:'Scheduled',sched:'Scheduled'};
const status=s=>states[normalized(s)]||(/^sched(?:uled)?\d{1,2}:\d\d(?:am|pm)?$/.test(normalized(s))?'Scheduled':'Unknown');
const clock=s=>{
 const m=String(s??'').match(/^\/Date\((\d+)\)\/$/);
 if(m){const t=new Date(Number(m[1]));return Number.isFinite(+t)?t.toISOString():null}
 return realClock(s);
};
const recent=(at,now,max)=>Number.isFinite(Date.parse(at))&&Date.parse(at)<=now+300000&&now-Date.parse(at)<=max;
function extract(text){
 const matches=[...String(text||'').matchAll(/\bFR\.TerrainStatusFeed\s*=\s*/g)];
 if(!matches.length)return null;
 const start=matches.at(-1).index+matches.at(-1)[0].length;
 if(text[start]!=='{')return null;
 let balance=0,q=false,escape=false;
 for(let i=start;i<text.length;i++){
  const c=text[i];if(escape){escape=false;continue}if(q&&c==='\\'){escape=true;continue}if(c==='"'){q=!q;continue}if(q)continue;
  if(c==='{')balance++;
  if(c==='}'&&--balance===0){try{return JSON.parse(text.slice(start,i+1))}catch{return null}}
 }
 return null;
}
function vailRead(text,id){
 const f=extract(text),at=clock(f?.Date);
 if(!f||f.IsSuccessful!==true||+f.ResortId!==vail[id][1]||!at||!asArray(f.Lifts).length)return null;
 const lifts=f.Lifts.map(l=>({id:l.Id==null?'':String(l.Id),name:clean(l.Name),status:status(l.Status),rawStatus:clean(l.Status)}));
 const trails=asArray(f.GroomingAreas).flatMap(a=>asArray(a.Trails).filter(t=>t.TrailType==='Skiing').map(t=>({id:t.Id==null?'':String(t.Id),name:clean(t.Name),status:t.IsOpen===true?'Open':t.IsOpen===false?'Closed':'Unknown'})));
 return {source:vail[id][0],at,lifts,trails:trails.length?trails:null};
}
function palRead(raw,id){
 const r=asArray(raw?.Resorts).find(x=>x.Name==='Palisades Tahoe'),at=clock(r?.LastUpdate||raw?.LastUpdate);
 if(!at)return null;const part=asArray(r.MountainAreas).filter(a=>areas[id].includes(a.Name));
 const lifts=part.flatMap(a=>asArray(a.Lifts).map(l=>{
  const rawStatus=clean(l.Status),english=normalized(l.StatusEnglish||l.Status);
  const qualified=l.StatusIcon==='open'&&['windyconditions','opentomidstationonly'].includes(english)&&normalized(rawStatus)===english;
  return {id:l.Id==null?'':String(l.Id),name:clean(l.Name),status:qualified?'Open':status(l.StatusEnglish||l.Status),rawStatus,area:a.Name};
 }));
 const trails=part.flatMap(a=>asArray(a.Trails).map(t=>({id:t.Id==null?'':String(t.Id),name:clean(t.Name),status:status(t.StatusEnglish||t.Status),area:a.Name})));
 if(!lifts.length)return null;
 const counts=part.length&&part.every(a=>Number.isInteger(a.OpenTrailsCount)&&Number.isInteger(a.TotalTrailsCount))?{open:part.reduce((n,a)=>n+a.OpenTrailsCount,0),total:part.reduce((n,a)=>n+a.TotalTrailsCount,0)}:null;
 return {source:pal,at,lifts,trails:trails.length?trails:null,counts};
}
function roseRead(xml){
 if(!/<Skirose\b/i.test(xml||''))return null;
 const at=clock(String(xml).match(/<Updated_Time>([^<]+)<\/Updated_Time>/i)?.[1]);
 const body=String(xml).match(/<Lift_Status>([\s\S]+?)<\/Lift_Status>/i)?.[1]||'';
 const lifts=[...body.matchAll(/<([\w]+)>([^<]*)<\/\1>/g)].map(m=>({id:m[1].replace(/_/g,' '),name:m[1].replace(/_/g,' '),status:status(m[2]),rawStatus:clean(m[2])}));
 return at&&lifts.length?{source:rose,at,lifts,trails:null}:null;
}
function listIssues(expected,found,kind){
 const issues=[],actual=asArray(found),seen=new Set();
 for(const x of expected){
  if(!x.id||!x.name||seen.has(x.id)){issues.push({kind,id:x.id,state:'invalid-or-duplicate-official-record'});continue}seen.add(x.id);
  const hits=actual.filter(y=>String(y.id)===x.id);if(hits.length!==1){issues.push({kind,id:x.id,state:'missing-or-duplicate-app-record'});continue}
  const a=hits[0];for(const k of ['name','status','rawStatus','area'])if(Object.hasOwn(x,k)&&String(a[k]??'')!==x[k])issues.push({kind,id:x.id,field:k,state:'value-mismatch',sourceValue:x[k],appValue:a[k]??null});
 }
 for(const a of actual)if(!seen.has(String(a.id)))issues.push({kind,id:a.id,state:'extra-app-record'});
 return issues;
}
export function compareOperations(raw,app,now=Date.now()){
 const reports=asArray(app?.reports);
 const result=ids.map(id=>{
  const d=Object.hasOwn(vail,id)?vailRead(raw?.[id],id):id==='rose'?roseRead(raw?.roseXML):palRead(raw?.pal,id);
  const listed=reports.filter(x=>x.id===id),a=listed[0],common={id,sourceAt:d?.at??null,appAt:a?.issuedAt??null,sourceCurrent:!!d&&recent(d.at,now,7200000),appCurrent:!!a&&recent(a.issuedAt,now,7200000)&&recent(a.observedAt,now,600000)};
  if(!d)return {...common,state:'official-source-unavailable-or-invalid'};
  if(listed.length!==1||a.unavailable)return {...common,state:'app-report-missing-or-ambiguous'};
  if(a.source!==d.source)return {...common,state:'source-mismatch'};
  const issues=listIssues(d.lifts,a.lifts,'lift');
  if(d.trails){
   issues.push(...listIssues(d.trails,a.terrain?.trails,'trail'));
   const expected={open:d.trails.filter(t=>t.status==='Open').length,closed:d.trails.filter(t=>t.status==='Closed'||t.status==='Closed for day').length,unknown:d.trails.filter(t=>!['Open','Closed','Closed for day'].includes(t.status)).length,total:d.trails.length};
   for(const [k,v] of Object.entries(expected))if(a.terrain?.[k]!==v)issues.push({kind:'terrain count',field:k,state:'value-mismatch',sourceValue:v,appValue:a.terrain?.[k]??null});
   if(d.counts&&(a.terrain?.publishedOpen!==d.counts.open||a.terrain?.publishedTotal!==d.counts.total))issues.push({kind:'published terrain counts',state:'value-mismatch'});
  }else if(a.terrain!=null)issues.push({kind:'terrain count',state:'not-published-by-source'});
  if(!recent(a.observedAt,now,600000))issues.push({kind:'retrieval time',state:'app-retrieval-unverified'});
  const sameIssue=d.at===a.issuedAt;
  const state=!sameIssue?'different-source-issue':issues.length?'listing-mismatch':Date.parse(d.at)>now+300000?'future-source-clock':'matched-source';
  return {...common,state,valuesMatch:issues.length===0,liftCount:d.lifts.length,trailCount:d.trails?.length??null,issues};
 });
 const extras=reports.filter(r=>!ids.includes(r.id)).map(r=>r.id),matched=result.filter(x=>x.state==='matched-source').length;
 return {status:matched===ids.length&&!extras.length&&recent(app?.retrievedAt,now,600000)?'operations-listing-agreement-verified':'operations-listing-agreement-incomplete',scope:'Dated named lift and trail listings only; different issue times, stale reports, closure decisions and ski access remain distinct.',checkedAt:new Date(now).toISOString(),matched,total:ids.length,currentMatched:result.filter(x=>x.state==='matched-source'&&x.sourceCurrent&&x.appCurrent).length,extras,areas:result};
}
export async function checkLiveOperationsAgreement({fetcher=fetch,origin=ROOT,clock=Date.now}={}){
 const read=async url=>{try{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),headers:{'user-agent':'TahoeSignalAudit/1.0 (https://huckfinn.ai/tahoe)','cache-control':'no-cache'}});return r.ok?await r.text():null}catch{return null}};
 const parsed=s=>{try{return JSON.parse(s)}catch{return null}};
 async function readPal(){const c=parsed(await read('https://v4.mtnfeed.com/resorts/palisades-tahoe.json'));if(!c?.resortIds?.includes(61)||!c.bearerToken)return null;const u=new URL('https://mtnpowder.com/feed/v3.json');u.searchParams.set('bearer_token',c.bearerToken);u.searchParams.append('resortId[]','61');return parsed(await read(u.href))}
 // The publisher can issue a new timestamp between two otherwise identical
 // listings. Retry the entire independent pair once, only for clock-only
 // disagreement. Never combine observations across attempts or use tolerance.
 const attempts=[];let result;
 for(let attempt=0;attempt<2;attempt++){
  const [kirkwood,heavenly,northstar,roseXML,pal,app]=await Promise.all([read(vail.kirkwood[0]),read(vail.heavenly[0]),read(vail.northstar[0]),read(rose),readPal(),read(origin+'/api/lift-terrain')]);
  result=compareOperations({kirkwood,heavenly,northstar,roseXML,pal},parsed(app),clock());
  attempts.push({checkedAt:result.checkedAt,status:result.status,matched:result.matched,currentMatched:result.currentMatched,extras:result.extras,areas:result.areas});
  const clockOnly=!result.extras.length&&result.areas.some(a=>a.state==='different-source-issue')&&result.areas.every(a=>a.state==='matched-source'||(a.state==='different-source-issue'&&a.valuesMatch===true&&a.sourceCurrent&&a.appCurrent));
  if(!clockOnly)break;
 }
 return {...result,attempts};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await checkLiveOperationsAgreement();console.log(JSON.stringify(r));if(r.status!=='operations-listing-agreement-verified')process.exitCode=1;
}
