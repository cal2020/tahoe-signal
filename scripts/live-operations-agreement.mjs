import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independent comparison of the dated official lift/trail listings.
// Matching listings never imply skiing or route access is confirmed.
import {pathToFileURL} from 'node:url';
import {realClock} from './live-snow-agreement.mjs';
const ROOT=PUBLIC_ORIGIN;
const stem='/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
const vail={kirkwood:['https://www.kirkwood.com'+stem,9],heavenly:['https://www.skiheavenly.com'+stem,7],northstar:['https://www.northstarcalifornia.com'+stem,12]};
const pal='https://www.palisadestahoe.com/mountain-information/mountain-report',rose='https://skirose.com/feed/snow-report-xml',rosePage='https://skirose.com/snow-report/';
const areas={palisades:['Palisades Peak','Emigrant Peak','High Camp','Granite Peak','Snow King Peak','KT Peak'],alpine:['Summit Peak','Scott/Lakeview Peak','Sherwood Bowl']};
const ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
const asArray=x=>Array.isArray(x)?x:[];
const clean=s=>String(s??'').trim();
const normalized=s=>clean(s).toLowerCase().replace(/[\s_-]/g,'');
const states={open:'Open',closed:'Closed',closedfortheday:'Closed for day',closedforday:'Closed for day',closedtoday:'Closed for day',closedday:'Closed for day',hold:'Hold',onhold:'Hold',windhold:'Hold',weatherhold:'Hold',mechanicalhold:'Hold',patrolhold:'Hold',windclosure:'Closed',weatherclosure:'Closed',patrolclosure:'Closed',delay:'Delayed',delayed:'Delayed',openingdelayed:'Delayed',delayedopening:'Delayed',anticipatedweatherimpact:'Weather risk',scheduled:'Scheduled',sched:'Scheduled'};
// Compare the two public Rose representations by the explicit scheduled
// time, while keeping the exact raw wording for the selected primary source.
function roseSchedule(s){
 const m=clean(s).match(/^(?:SCHED(?:ULED)?|Scheduled to open)\s+(1[0-2]|0?[1-9]):([0-5]\d)\s*([AP]M)$/i);
 return m?Number(m[1])+':'+m[2]+' '+m[3].toUpperCase():null;
}
const status=s=>(roseSchedule(s)?'Scheduled':null)||states[normalized(s)]||(/^sched(?:uled)?\d{1,2}:\d\d(?:am|pm)?$/.test(normalized(s))?'Scheduled':'Unknown');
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
function palLabels(row){
 const raw=clean(row.Status),english=clean(row.StatusEnglish),key=normalized;
 const a=status(raw),b=status(english),broad=(v,label)=>v==='Closed for day'?'Closed':['windyconditions','opentomidstationonly'].includes(key(label))?'Qualified':v;
 const x=broad(a,raw),y=broad(b,english);
 if(raw&&english&&key(raw)!==key(english)&&(x!==y&&(x!=='Unknown'&&y!=='Unknown'||x==='Open'||y==='Open'))){
  return {status:'Unknown',rawStatus:'Conflicting official labels: '+raw+' / '+english,sourceConflict:true};
 }
 return null;
}
function palRead(raw,id){
 const r=asArray(raw?.Resorts).find(x=>x.Name==='Palisades Tahoe'),at=clock(r?.LastUpdate||raw?.LastUpdate);
 if(!at)return null;const part=asArray(r.MountainAreas).filter(a=>areas[id].includes(a.Name));
 const lifts=part.flatMap(a=>asArray(a.Lifts).map(l=>{
  const rawStatus=clean(l.Status||l.StatusEnglish),english=normalized(l.StatusEnglish||l.Status);
  const qualified=l.StatusIcon==='open'&&['windyconditions','opentomidstationonly'].includes(english)&&normalized(rawStatus)===english;
  return {id:l.Id==null?'':String(l.Id),name:clean(l.Name),status:qualified?'Open':status(l.StatusEnglish||l.Status),rawStatus,area:a.Name,...palLabels(l)};
 }));
 const trails=part.flatMap(a=>asArray(a.Trails).map(t=>({id:t.Id==null?'':String(t.Id),name:clean(t.Name),status:status(t.StatusEnglish||t.Status),area:a.Name,...palLabels(t)})));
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
// Independent extraction of the HTML table: status icons are explicit in
// the publisher legend; the inline checkmark is the path in its open.svg.
function rosePageRead(html){
 const at=clock(String(html||'').match(/class="weather-updated"[^>]*>\s*Updated:\s*([^<]+)/i)?.[1]);
 const liftBlock=String(html||'').split('id="lift-status"')[1]?.split('id="')[0]||'';
 const lifts=[...liftBlock.matchAll(/class="rose-name">\s*([^<]+)<\/div>[\s\S]*?class="column column-status">\s*(?:<span[^>]*>)?([^<]+)(?:<\/span>)?\s*<\/div>/g)].map(m=>({id:clean(m[1]),name:clean(m[1]),status:status(m[2]),rawStatus:clean(m[2])}));
 const section=String(html||'').split('Grooming Report')[1]||'';
 if(!at||!lifts.length||!['Open','Closed','Groomed'].every(x=>section.includes('<span>'+x+'</span>')))return null;
 const path='M517.6,790.9L285.1,558.5c-65.2-65.2-171-65.2-236.2,0l0,0c-65.2,65.2-65.2,171,0,236.2l350.6,350.6c65.2,65.2,171,65.2,236.2,0l118.1-118.1l742-742c65.2-65.2,65.2-171,0-236.2l0,0c-65.2-65.2-171-65.2-236.2,0L517.6,790.9L517.6,790.9z';
 const areas=section.split(/class="fx-column-subheader">\s*(Main Side|Slide Bowl)\s*<\/div>/),trails=[];
 if(areas.length!==5)return null;
 for(let i=1;i<areas.length;i+=2){
  const area=areas[i],groups=areas[i+1].split(/<span[^>]*>\s*(Black|Blue|Green)\s+[^<]*Terrain<\/span>/g);
  if(groups.filter((_,j)=>j%2).join(',')!==(area==='Main Side'?'Black,Blue,Green':'Black,Blue'))return null;
  for(let j=1;j<groups.length;j+=2){
   const difficulty=groups[j],rows=groups[j+1].split('<div class="fx-table-row fx-table-groom">').slice(1);
   for(const row of rows){
    const cells=[...row.matchAll(/<div class="fx-table-cell"[^>]*>([\s\S]*?)<\/div>/g)].slice(0,3).map(m=>m[1]);
    if(cells.length!==3)return null;
    const [s,n,g]=cells,name=clean(n),icon=s.match(/data-src="https:\/\/skirose\.com\/wp-content\/uploads\/2022\/10\/([\w-]+)\.svg"/)?.[1],d=s.match(/<path[^>]* d="([^"]+)"/)?.[1]?.replace(/\s/g,'');
    const state=icon==='open'||d===path?'Open':icon==='closed'?'Closed':'Unknown';
    if(!name)return null;
    trails.push({id:area+':'+name,name,area,difficulty,status:state,groomed:!clean(g)?false:g.includes('/2022/10/groomed-v2.svg')?true:null});
   }
  }
 }
 if(!trails.length||new Set(trails.map(t=>t.id)).size!==trails.length)return null;
 return {source:rosePage,at,lifts,trails:null,listing:trails};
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
// Independent cache-envelope checks: never interpret HTTP Date/Age as
// the operation publication clock. Unknown or arbitrary headers stay absent.
function cacheEnvelope(raw){
 const out={};
 for(const k of ['responseDate','lastModified'])if(typeof raw?.[k]==='string'&&Number.isFinite(Date.parse(raw[k])))out[k]=new Date(Date.parse(raw[k])).toISOString();
 for(const k of ['ageSeconds','maxAgeSeconds','sharedMaxAgeSeconds'])if(Number.isSafeInteger(raw?.[k])&&raw[k]>=0&&raw[k]<=315360000)out[k]=raw[k];
 for(const k of ['noCache','noStore','mustRevalidate'])if(raw?.[k]===true)out[k]=true;
 const vary=['accept','accept-encoding','accept-language','user-agent','*'].filter(k=>Array.isArray(raw?.vary)&&raw.vary.includes(k));if(vary.length)out.vary=vary;
 return Object.keys(out).length?out:null;
}
function responseEnvelope(headers){
 const h=name=>headers?.get?.(name)??null,parts=(h('cache-control')||'').split(',').map(s=>s.trim().toLowerCase());
 const integer=s=>typeof s==='string'&&/^\d{1,10}$/.test(s.trim())?Number(s):null;
 const age=k=>integer(parts.find(s=>s.startsWith(k+'='))?.split('=')[1]?.replace(/^"|"$/g,''));
 return cacheEnvelope({responseDate:h('date'),lastModified:h('last-modified'),ageSeconds:integer(h('age')),maxAgeSeconds:age('max-age'),sharedMaxAgeSeconds:age('s-maxage'),noCache:parts.includes('no-cache'),noStore:parts.includes('no-store'),mustRevalidate:parts.includes('must-revalidate'),vary:(h('vary')||'').split(',').map(s=>s.trim().toLowerCase())});
}
export function compareOperations(raw,app,now=Date.now()){
 const reports=asArray(app?.reports);
 const result=ids.map(id=>{
  const xml=id==='rose'?roseRead(raw?.roseXML):null,page=id==='rose'?rosePageRead(raw?.roseHTML):null;
  const d=Object.hasOwn(vail,id)?vailRead(raw?.[id],id):id==='rose'?[xml,page].filter(Boolean).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0]:palRead(raw?.pal,id);
  const listed=reports.filter(x=>x.id===id),a=listed[0],sourceAt=d?.at??null,appAt=a?.issuedAt??null;
  const delta=Date.parse(appAt)-Date.parse(sourceAt),issueRelation=!Number.isFinite(delta)?'clock-unverified':delta>0?'independent-source-older':delta<0?'app-older':'same';
  const appResponseCache=cacheEnvelope(a?.operationCheck?.responseCache);
  const common={id,sourceAt,appAt,appObservedAt:a?.observedAt??null,...(appResponseCache?{appResponseCache}:{}),issueRelation,issueDifferenceMs:Number.isFinite(delta)?delta:null,sourceCurrent:!!d&&recent(d.at,now,7200000),appCurrent:!!a&&!a.stale&&!a.olderResponseAt&&recent(a.issuedAt,now,7200000)&&recent(a.observedAt,now,600000),...(a?.olderResponseAt?{olderResponseAt:a.olderResponseAt,newerIssuedAt:a.newerIssuedAt??null}:{}),...(id==='rose'&&a?.officialOperationSources?{appSourceChecks:a.officialOperationSources.map(({source,state,checkedAt,issuedAt,attempts,transportFailure,httpStatus})=>({source,state,checkedAt,issuedAt,attempts,transportFailure,httpStatus}))}:{})};
  if(!d)return {...common,state:'official-source-unavailable-or-invalid'};
  if(listed.length!==1||a.unavailable)return {...common,state:'app-report-missing-or-ambiguous'};
  if(a.source!==d.source)return {...common,state:'source-mismatch'};
  const publisherLabelsDisputed=[...d.lifts,...d.trails||[]].filter(x=>x.sourceConflict);
  const disputed=!!(a.operationDispute?.lifts||a.operationDispute?.terrain||a.terrain?.sourceConflict||publisherLabelsDisputed.length||[...asArray(a.lifts),...asArray(a.terrain?.trails)].some(x=>x.sourceConflict));
  const rawStates=rows=>asArray(rows).map(x=>x.sourceConflict&&x.reportedStatus?{...x,status:x.reportedStatus}:x);
  const issues=listIssues(d.lifts,rawStates(a.lifts),'lift');
  if(d.trails){
   issues.push(...listIssues(d.trails,rawStates(a.terrain?.trails),'trail'));
   const expected={open:d.trails.filter(t=>t.status==='Open').length,closed:d.trails.filter(t=>t.status==='Closed'||t.status==='Closed for day').length,unknown:d.trails.filter(t=>!['Open','Closed','Closed for day'].includes(t.status)).length,total:d.trails.length};
   for(const [k,v] of Object.entries(expected)){const value=(a.terrain?.sourceConflict?a.terrain?.['reported'+k[0].toUpperCase()+k.slice(1)]:undefined)??a.terrain?.[k];if(value!==v)issues.push({kind:'terrain count',field:k,state:'value-mismatch',sourceValue:v,appValue:value??null});}
   if(d.counts&&(a.terrain?.publishedOpen!==d.counts.open||a.terrain?.publishedTotal!==d.counts.total))issues.push({kind:'published terrain counts',state:'value-mismatch'});
  }else if(a.terrain!=null)issues.push({kind:'terrain count',state:'not-published-by-source'});
  if(id==='rose'){
   if(!xml||!page)issues.push({kind:'alternate official source',state:'unavailable-or-invalid'});
   if(xml&&page&&xml.at===page.at){
    const normalizedSchedules=rows=>rows.map(l=>({...l,rawStatus:roseSchedule(l.rawStatus)||l.rawStatus}));
    issues.push(...listIssues(normalizedSchedules(xml.lifts),normalizedSchedules(page.lifts),'same-issue official lift sources'));
   }
   if(page){
    const t=a.terrainListing,expected=page.listing;
    if(t?.source!==rosePage||t.pageIssuedAt!==page.at||t.issuedAt!==null||t.timeUnverified!==true)issues.push({kind:'daily trail list provenance',state:'value-mismatch'});
    issues.push(...listIssues(expected,t?.trails,'daily listed trail'));
    const counts={open:expected.filter(x=>x.status==='Open').length,closed:expected.filter(x=>x.status==='Closed').length,unknown:expected.filter(x=>x.status==='Unknown').length,groomed:expected.filter(x=>x.groomed).length,total:expected.length};
    for(const [k,v] of Object.entries(counts))if(t?.[k]!==v)issues.push({kind:'daily trail list count',field:k,state:'value-mismatch',sourceValue:v,appValue:t?.[k]??null});
    for(const e of expected){const found=t?.trails?.find(x=>x.id===e.id);if(found&&(found.groomed!==e.groomed||found.difficulty!==e.difficulty))issues.push({kind:'daily trail list detail',id:e.id,state:'value-mismatch'});}
   }
  }
  if(!recent(a.observedAt,now,600000))issues.push({kind:'retrieval time',state:'app-retrieval-unverified'});
  const sameIssue=d.at===a.issuedAt;
  if(publisherLabelsDisputed.length)issues.push(...publisherLabelsDisputed.map(x=>({kind:'official status labels',id:x.id,state:'publisher-label-conflict',sourceValue:x.rawStatus})));
  else if(disputed)issues.push({kind:'operation history',state:'same-issue-dispute'});
  const state=a.olderResponseAt?'older-response':!sameIssue?'different-source-issue':disputed?'source-disputed':issues.length?'listing-mismatch':Date.parse(d.at)>now+300000?'future-source-clock':'matched-source';
  return {...common,state,valuesMatch:issues.length===0,liftCount:d.lifts.length,trailCount:d.trails?.length??null,issues};
 });
 const extras=reports.filter(r=>!ids.includes(r.id)).map(r=>r.id),matched=result.filter(x=>x.state==='matched-source').length;
 return {status:matched===ids.length&&!extras.length&&recent(app?.retrievedAt,now,600000)?'operations-listing-agreement-verified':'operations-listing-agreement-incomplete',scope:'Dated named lift and trail listings only; different issue times, stale reports, closure decisions and ski access remain distinct.',checkedAt:new Date(now).toISOString(),matched,total:ids.length,currentMatched:result.filter(x=>x.state==='matched-source'&&x.sourceCurrent&&x.appCurrent).length,extras,areas:result};
}
// The Jan 1 Northstar source comparison straddled a genuine trail
// open/closed transition. Permit the same bounded complete recheck as a
// clock-only difference, but only for intact Vail inventories with known
// trail status transitions and exactly matching changes in terrain counts.
// Never retry same-issue disagreements or malformed/missing records.
function vailTrailTransition(a){
 if(!Object.hasOwn(vail,a.id)||a.state!=='different-source-issue'||!a.sourceCurrent||!a.appCurrent||!a.issueDifferenceMs)return false;
 const issues=asArray(a.issues),trails=issues.filter(x=>x.kind==='trail'&&x.field==='status'&&x.state==='value-mismatch');
 if(!trails.length||new Set(trails.map(x=>x.id)).size!==trails.length)return false;
 if(trails.some(x=>!['Open','Closed'].includes(x.sourceValue)||!['Open','Closed'].includes(x.appValue)||x.sourceValue===x.appValue))return false;
 const open=trails.reduce((n,x)=>n+(x.sourceValue==='Open'?1:-1),0),delta={open,closed:-open};
 const counts=issues.filter(x=>x.kind==='terrain count'&&x.state==='value-mismatch');
 if(issues.length!==trails.length+counts.length||new Set(counts.map(x=>x.field)).size!==counts.length)return false;
 return counts.every(x=>Object.hasOwn(delta,x.field)&&Number.isSafeInteger(x.sourceValue)&&Number.isSafeInteger(x.appValue)&&x.sourceValue>=0&&x.appValue>=0&&x.sourceValue-x.appValue===delta[x.field])&&
  Object.entries(delta).every(([field,n])=>n===0?!counts.some(x=>x.field===field):counts.some(x=>x.field===field));
}
function retainOperationHighwater(areas,prior){
 return areas.map(a=>{
    const p=prior.areas.find(x=>x.id===a.id);if(!p)return a;
    const priorIssues=[p.sourceAt,p.appAt,p.newerIssuedAt].filter(t=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=Date.parse(prior.checkedAt)+300000);
    const floor=priorIssues.sort((x,y)=>Date.parse(y)-Date.parse(x))[0];
    if(!floor)return a;
    const regressedSources=['sourceAt','appAt'].filter(k=>Number.isFinite(Date.parse(a[k]))&&Date.parse(a[k])<Date.parse(floor));
    if(!regressedSources.length)return a;
    return {...a,priorHighestIssueAt:floor,belowPriorHighestIssue:regressedSources,
     ...(regressedSources.includes('sourceAt')?{sourceCurrent:false}:{}),...(regressedSources.includes('appAt')?{appCurrent:false}:{}),
     ...(a.state==='matched-source'?{state:'regressed-within-audit',appCurrent:false}:{} )};
 });
}
export async function checkLiveOperationsAgreement({fetcher=fetch,origin=ROOT,clock=Date.now,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 let sourceReceipts=[];
 const read=async(url,label)=>{
  const receipt={label,startedAt:new Date(clock()).toISOString()};
  try{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),cache:'no-store',headers:{'user-agent':`TahoeSignalAudit/1.0 (${PUBLIC_ORIGIN})`,'cache-control':'no-cache','accept':label==='rose-xml'?'application/xml, text/xml, */*':label==='app-lift-terrain'?'application/json':'text/html'}});
   const responseCache=responseEnvelope(r.headers);
   if(!r.ok){sourceReceipts.push({...receipt,checkedAt:new Date(clock()).toISOString(),state:'source-unavailable',...(Number.isInteger(r.status)?{httpStatus:r.status}:{}),...(responseCache?{responseCache}:{})});return null}
   const body=await r.text();sourceReceipts.push({...receipt,checkedAt:new Date(clock()).toISOString(),state:'response-read',...(responseCache?{responseCache}:{})});return body;
  }catch(e){sourceReceipts.push({...receipt,checkedAt:new Date(clock()).toISOString(),state:'source-unavailable',transportFailure:e?.name==='TimeoutError'?'timeout':e?.name==='AbortError'?'aborted':'network-error'});return null}
 };
 const parsed=s=>{try{return JSON.parse(s)}catch{return null}};
 async function readPal(){const c=parsed(await read('https://v4.mtnfeed.com/resorts/palisades-tahoe.json','palisades-configuration'));if(!c?.resortIds?.includes(61)||!c.bearerToken)return null;const u=new URL('https://mtnpowder.com/feed/v3.json');u.searchParams.set('bearer_token',c.bearerToken);u.searchParams.append('resortId[]','61');return parsed(await read(u.href,'palisades-operations'))}
 // The publisher can issue a new timestamp between two otherwise identical
 // listings. Retry the entire independent pair once for a clock-only
 // disagreement or an exactly reconciled Vail trail transition across distinct
 // issue clocks. Never combine observations across attempts or use tolerance.
 const attempts=[];let result;
 for(let attempt=0;attempt<2;attempt++){
  sourceReceipts=[];
  const [kirkwood,heavenly,northstar,roseXML,roseHTML,pal,app]=await Promise.all([read(vail.kirkwood[0],'kirkwood'),read(vail.heavenly[0],'heavenly'),read(vail.northstar[0],'northstar'),read(rose,'rose-xml'),read(rosePage,'rose-html'),readPal(),read(origin+'/api/lift-terrain','app-lift-terrain')]);
  result=compareOperations({kirkwood,heavenly,northstar,roseXML,roseHTML,pal},parsed(app),clock());
  // A later agreement on a lower publication clock is still a rollback,
  // not successful recovery. Retain exact clocks from the prior complete
  // comparison, including a newer issue the app proved it had observed.
  // Never assemble an agreement by mixing listings from separate attempts.
  if(attempts.length){
   const prior=attempts.at(-1);
   const areas=retainOperationHighwater(result.areas,prior);
   const matched=areas.filter(a=>a.state==='matched-source').length;
   result={...result,areas,matched,currentMatched:areas.filter(a=>a.state==='matched-source'&&a.sourceCurrent&&a.appCurrent).length,
    status:matched===ids.length&&result.status==='operations-listing-agreement-verified'?'operations-listing-agreement-verified':'operations-listing-agreement-incomplete'};
  }
  attempts.push({checkedAt:result.checkedAt,status:result.status,matched:result.matched,currentMatched:result.currentMatched,extras:result.extras,areas:result.areas,sourceReceipts:sourceReceipts.slice().sort((a,b)=>a.label.localeCompare(b.label))});
  const recheck=!result.extras.length&&result.areas.some(a=>['different-source-issue','older-response'].includes(a.state))&&result.areas.every(a=>a.state==='matched-source'||vailTrailTransition(a)||(a.valuesMatch===true&&a.sourceCurrent&&(a.state==='different-source-issue'&&a.appCurrent||a.state==='older-response'&&Number.isFinite(Date.parse(a.newerIssuedAt)))));
  if(!recheck)break;
  // Give the already observed shared success receipt its full 30-second
  // lease to expire before the single complete repeat. This also works on
  // deployed older builds. Do not retry conflicts or access failures.
  if(attempt===0)await wait(31000);
 }
 // A genuine dispute in one resort must not prevent investigating a
 // different resort's clean clock-only disagreement. Preserve the complete
 // initial result: this bounded, paired diagnostic does not create a new
 // six-resort snapshot or promote any unrelated dispute. Skip if any first
 // transport failed, so a known publisher refusal never triggers rereads.
 let scopedRecheck=null;
 if(attempts.length===1&&!result.extras.length&&result.areas.some(a=>a.state==='source-disputed')&&attempts[0].sourceReceipts.every(r=>r.state==='response-read')){
  const targets=result.areas.filter(a=>Object.hasOwn(vail,a.id)&&(vailTrailTransition(a)||(a.state==='different-source-issue'&&a.valuesMatch===true&&a.sourceCurrent&&a.appCurrent))).map(a=>a.id);
  if(targets.length){
   await wait(31000);
   sourceReceipts=[];
   const [readings,app]=await Promise.all([Promise.all(targets.map(async id=>[id,await read(vail[id][0],id)])),read(origin+'/api/lift-terrain','app-lift-terrain')]);
   const payload=parsed(app),checked=clock(),paired=compareOperations(Object.fromEntries(readings),payload,checked);
   const validEnvelope=!paired.extras.length&&recent(payload?.retrievedAt,checked,600000);
   const areas=retainOperationHighwater(paired.areas.filter(a=>targets.includes(a.id)).map(a=>validEnvelope?a:{...a,state:'app-envelope-unverified',appCurrent:false}),attempts[0]);
   const matched=areas.filter(a=>a.state==='matched-source').length;
   scopedRecheck={scope:'Individually paired Vail clock diagnostics only; initial full six-resort result retained.',checkedAt:paired.checkedAt,matched,total:targets.length,areas,sourceReceipts:sourceReceipts.slice().sort((a,b)=>a.label.localeCompare(b.label))};
  }
 }
 return {...result,attempts,...(scopedRecheck?{scopedRecheck}:{})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await checkLiveOperationsAgreement();console.log(JSON.stringify(r));if(r.status!=='operations-listing-agreement-verified')process.exitCode=1;
}
