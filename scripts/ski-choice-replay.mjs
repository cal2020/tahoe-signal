// Reference ski-decision replay. Independent numerical/weather fields come
// from the already bracketed NWS comparisons, never from the page model.
// Alerts and history are the application receipts, not independent alert checks.
// No site account, network, storage, SW or physical trip is exercised by the VM.
import {createHash} from 'node:crypto';
import {page,plain} from '../tests/page-harness.mjs';
const areas={kirkwood:'Kirkwood',heavenly:'Heavenly',northstar:'Northstar',alpine:'Alpine Meadows',palisades:'Palisades · Olympic Valley',rose:'Mt. Rose'};
const bands=['base','mid','upper'],H=3600000,parse=Date.parse;
const idKey=(id,band)=>id+'/'+band;
const rowKey=r=>r?r.key+'|'+r.id:null;
const stamp=t=>new Date(t).toISOString();
const dayFmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
function dateList(now){
 const p=Object.fromEntries(dayFmt.formatToParts(new Date(now)).map(x=>[x.type,x.value]));
 const day=parse(p.year+'-'+p.month+'-'+p.day+'T00:00Z');
 return Array.from({length:7},(_,i)=>stamp(day+(i+1)*24*H).slice(0,10));
}
const numeric=v=>typeof v==='number'&&Number.isFinite(v);
const range=v=>v!=null&&numeric(v.min)&&numeric(v.max)&&v.min<=v.max;
const listed=v=>Array.isArray(v);
const precipitation=v=>listed(v)&&v.some(x=>/snow|rain|drizzle|ice|sleet/i.test(x));
const skiWeather=v=>listed(v)&&v.every(x=>x==='snow'||x==='snow_showers');
// Independent same-grid/issue history grouping; a different target/grid
// cannot manufacture a dispute on this report.
function sameIssueHistoryConflict(r){
 const values=new Map(),grid=[r.office,r.x,r.y,r.gridElevationFt].join('/');
 for(const e of r.history||[]){
  if(e.id!==r.id||e.key!==grid||(e.band||'upper')!==r.band||parse(e.issue)!==parse(r.issuedAt))continue;
  for(const w of e.windows||[]){
   if(w.disputed||!numeric(w.inches)||w.inches<0||!(parse(w.start)<parse(w.end)))continue;
   const k=JSON.stringify([parse(w.start),parse(w.end)]);if(!values.has(k))values.set(k,new Set());values.get(k).add(w.inches);
  }
 }
 return [...values.values()].some(v=>v.size>1);
}
function readyReport(r,f,now){
 return !!r&&parse(r.issuedAt)<=parse(f.retrievedAt)&&parse(f.retrievedAt)<=now&&now-parse(f.retrievedAt)<=15*60000&&now-parse(r.issuedAt)<=12*H&&!r.stale&&!r.unavailable&&!r.olderResponseAt&&(!r.gridRead||r.gridRead.state==='direct')&&(!r.gridDisputes||Array.isArray(r.gridDisputes)&&!r.gridDisputes.length)&&
  (r.history==null||Array.isArray(r.history)&&r.history.every(e=>e&&typeof e==='object'&&(e.windows==null||Array.isArray(e.windows)&&e.windows.every(w=>w&&typeof w==='object'))))&&!sameIssueHistoryConflict(r);
}
function evaluateBand(r,f,target,sourceDate,now){
 if(!readyReport(r,f,now))return {ready:false,complete:false,eligible:false};
 const x=sourceDate.expected,w=r.skiOutlook.days.find(d=>d.date===sourceDate.date);
 const alerts=Array.isArray(r.alerts)?r.alerts:null;
 const known=alerts!==null&&r.alertsUnavailable===false&&alerts.every(a=>a&&typeof a.event==='string'&&a.event.trim()&&parse(a.onset)<parse(a.ends)&&!a.scopeConflict);
 const warning=!!alerts?.some(a=>a&&parse(a.onset)<parse(w.dayEnd)&&parse(a.ends)>parse(w.nightStart));
 const complete=known&&[x.nightTemperature,x.dayTemperature,x.dayGust,x.nightGust,x.morningCloud].every(range)&&typeof x.refreezePossible==='boolean'&&listed(x.nightWeather)&&listed(x.dayWeather)&&numeric(x.snow24?.inches)&&x.snow24.inches>=0&&listed(x.snowBuckets)&&(!precipitation(x.dayWeather)||range(x.snowLevel))&&(!precipitation(x.nightWeather)||range(x.nightSnowLevel));
 const suitable=complete&&!warning&&x.dayGust.max<40&&x.nightGust.max<40&&skiWeather(x.dayWeather)&&skiWeather(x.nightWeather)&&(!precipitation(x.dayWeather)||x.snowLevel.max<target.elevationFt)&&(!precipitation(x.nightWeather)||x.nightSnowLevel.max<target.elevationFt);
 return {ready:true,complete,eligible:suitable,grid:target.grid,height:target.elevationFt,fields:x};
}
export function referenceSkiChoice(capture){
 if(!capture||capture.accessBlocked||!Number.isFinite(capture.checkedAt))return null;
 const {feeds,targets,checkedAt}=capture,dates=dateList(checkedAt),byKey=new Map();
 if(!Array.isArray(targets)||targets.length!==18)return null;
 for(const t of targets){
  const k=idKey(t.id,t.band);
  if(byKey.has(k)||!Object.hasOwn(areas,t.id)||!bands.includes(t.band)||t.state!=='matched-source'||!numeric(t.elevationFt)||t.elevationFt<=0||!Array.isArray(t.dates)||t.dates.length!==7||!dates.every(date=>t.dates.filter(d=>d.date===date&&d.state==='matched-source'&&d.expected).length===1))return null;
  byKey.set(k,t);
 }
 for(const band of bands){
  const f=feeds?.[band];if(f?.band!==band||!Array.isArray(f.reports)||f.reports.length!==6||Object.keys(areas).some(id=>f.reports.filter(r=>r?.id===id&&r.band===band).length!==1))return null;
 }
 const rows=[];
 for(const key of dates)for(const id of Object.keys(areas)){
  const evidence=bands.map(b=>{
   const f=feeds[b],report=f.reports.find(r=>r.id===id),t=byKey.get(idKey(id,b)),sourceDate=t.dates.find(d=>d.date===key);
   return evaluateBand(report,f,t,sourceDate,checkedAt);
  });
  const distinctCells=new Set(evidence.filter(x=>x.ready).map(x=>x.grid)).size,heights=evidence.map(x=>x.height);
  const elevationComplete=distinctCells===3&&heights[0]<heights[1]&&heights[1]<heights[2];
  const complete=elevationComplete&&evidence.every(x=>x.complete),eligible=complete&&evidence.every(x=>x.eligible);
  const dayGust=eligible?Math.max(...evidence.map(x=>x.fields.dayGust.max)):null,nightGust=eligible?Math.max(...evidence.map(x=>x.fields.nightGust.max)):null;
  rows.push({key,id,distinctCells,elevationComplete,complete,eligible,dayGust,nightGust,gust:eligible?Math.max(dayGust,nightGust):null,thaw:eligible?evidence.reduce((n,x)=>n+(x.fields.dayTemperature.max>32?1:0),0):null,snow:eligible?evidence[2].fields.snow24.inches:null});
 }
 // Compare preference tuples lexicographically, independent of the page's comparator.
 const tuple=r=>[r.thaw,Math.trunc(r.gust/10),-r.snow,r.gust,r.key,r.id];
 const ranked=rows.filter(r=>r.eligible).sort((a,b)=>{
  const x=tuple(a),y=tuple(b);for(let i=0;i<x.length;i++)if(x[i]!==y[i])return x[i]<y[i]?-1:1;return 0;
 });
 return {dates,rows,ranked,primary:ranked[0]||null,backup:ranked.find(r=>r.key!==ranked[0]?.key)||null};
}
const keys=['key','id','distinctCells','elevationComplete','complete','eligible','dayGust','nightGust','gust','thaw','snow'];
const label=r=>r?new Intl.DateTimeFormat('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(r.key+'T12:00Z'))+' · '+areas[r.id]:'Not enough qualifying evidence';
const scope='Isolated fresh-session replay of exact served HTML and captured independently matched forecast fields, using app-reported warning/history evidence. The application document must match trusted compiled bytes apart from the response nonce; a separately identified, terminal Cloudflare challenge script may be present but is not verified or executed. Downloaded code is never executed. No prior monitor/device conflict storage, independent warning completeness, browser layout/device verification, measured snow, terrain exposure, safe access, or physical ski outcome claimed.';
export async function readChoiceBuild(fetcher,origin){
 try{const r=await fetcher(origin+'/api/version',{cache:'no-store',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(15000)});const v=r.ok?(await r.json()).build:null;return /^[a-f0-9]{12}$/.test(v||'')?v:null}catch{return null}
}
// Cloudflare can append its own challenge loader immediately before the
// closing body. Compare all application bytes exactly; report the presence
// of that unverified wrapper separately. Never execute its contents or
// replace unexpected bytes inside the application document.
export function compareChoiceDocument(trusted,served){
 if(typeof trusted!=='string'||typeof served!=='string')return null;
 const normalize=x=>x.replace(/(<script nonce=")[A-Za-z0-9_-]+(")/g,'$1__NONCE__$2');
 const a=normalize(trusted),b=normalize(served);
 if(a===b)return 'byte-match-except-script-nonce';
 const tail='</body></html>\n';
 if(!a.endsWith(tail)||!b.endsWith(tail))return null;
 const prefix=a.slice(0,-tail.length);
 if(!b.startsWith(prefix))return null;
 const addition=b.slice(prefix.length,-tail.length);
 const wrapper=addition.match(/^<script nonce="__NONCE__">([\s\S]+)<\/script>$/);
 if(!wrapper||addition.length>4096||/<\/?script\b/i.test(wrapper[1])||!wrapper[1].startsWith('(function(){function c(){var b=a.contentDocument')||!wrapper[1].includes('/cdn-cgi/challenge-platform/')||!wrapper[1].includes('__CF$cv$params'))return null;
 return 'application-byte-match-hosting-wrapper-unverified';
}
export async function checkCapturedSkiChoice({capture,fetcher,origin,buildBefore,localCandidate=false,trustedPage=null}){
 const result={status:'ski-choice-replay-incomplete',scope,buildBefore:buildBefore||null,buildAfter:null,pageBuild:null,checkedAt:capture&&Number.isFinite(capture.checkedAt)?stamp(capture.checkedAt):null,matchedRows:0,totalRows:42,matchedDateViews:0,totalDateViews:7,expectedEligible:null,actualEligible:null,primary:null,backup:null,issues:[]};
 if(!buildBefore){result.issues.push('Before-replay release identity unavailable');return result}
 const expected=referenceSkiChoice(capture);
 if(!expected){result.issues.push('Independent same-issue fields/date roster incomplete; no choice replay');return result}
 try{
  const res=await fetcher(origin+'/',{cache:'no-store',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('Page unavailable');
  const html=await res.text(),pageBuild=html.match(/\bconst ridgepopPageBuild="([a-f0-9]{12})";/)?.[1]||null;
  result.pageBuild=pageBuild;result.pageSha256=createHash('sha256').update(html).digest('hex');
  if(pageBuild!==buildBefore)throw Error('Page build differs from before-replay API build');
  // Never evaluate remote HTML in the Node test harness. The public response
  // must match a trusted locally built page byte-for-byte, except the nonce.
  let replayHtml;
  if(localCandidate&&new URL(origin).hostname.endsWith('.invalid')){replayHtml=html;result.documentAgreement='local-worker'}
  else{
   const trusted=typeof trustedPage==='function'?await trustedPage():null;
   const agreement=compareChoiceDocument(trusted,html);
   if(!agreement)throw Error('Public document does not match the trusted compiled build');
   replayHtml=trusted;result.documentAgreement=agreement;
  }
  const p=page({htmlDocument:replayHtml,now:stamp(capture.checkedAt),initialHidden:true});
  await p.settle();
  p.run('document.hidden=false;window.navigator={onLine:true};state.view="history";state.latestForecastSweep=null;state.latestError=true;wxState.ledger=[];wxState.failed=false;wxState.data='+JSON.stringify(capture.feeds.upper)+';wxBands.base='+JSON.stringify(capture.feeds.base)+';wxBands.mid='+JSON.stringify(capture.feeds.mid));
  const actual=plain(p.run('wxSkiModel()'));
  result.expectedEligible=expected.ranked.length;result.actualEligible=actual.ranked.length;
  result.primary=rowKey(actual.primary);result.backup=rowKey(actual.backup);
  result.expectedPrimary=rowKey(expected.primary);result.expectedBackup=rowKey(expected.backup);
  result.eligibleOrder=actual.ranked.map(rowKey);
  for(const e of expected.rows){
   const hits=actual.rows.filter(a=>a.id===e.id&&a.key===e.key);
   if(hits.length===1&&keys.every(k=>hits[0][k]===e[k]))result.matchedRows++;
   else result.issues.push('Row mismatch '+rowKey(e)+': '+(hits.length===1?keys.filter(k=>hits[0][k]!==e[k]).join(', '):'missing or duplicate'));
  }
  if(actual.rows.length!==42)result.issues.push('Unexpected area-date count');
  if(JSON.stringify(actual.ranked.map(rowKey))!==JSON.stringify(expected.ranked.map(rowKey)))result.issues.push('Eligible ordering differs from independent reference');
  if(result.primary!==result.expectedPrimary||result.backup!==result.expectedBackup)result.issues.push('Primary or backup differs');
  for(const date of expected.dates){
   p.run('wxSkiSelectedDate='+JSON.stringify(date)+';wxSkiDatePinned=true');
   const markup=p.run('wxSkiOutlookMarkup()');
   const picks=[...markup.matchAll(/<article class="wx-ski-pick"><small>([^<]+)<\/small><strong>([^<]+)<\/strong>/g)].map(m=>[m[1],m[2]]);
   if(markup.includes('value="'+date+'" selected')&&markup.includes(expected.ranked.length+' of 42 area-days qualify')&&JSON.stringify(picks)===JSON.stringify([['Weather preference',label(expected.primary)],['Backup date',label(expected.backup)]])&&Object.values(areas).every(name=>markup.includes(name)))result.matchedDateViews++;
   else result.issues.push('Rendered date panel mismatch '+date);
  }
 }catch(e){result.issues.push(String(e.message).slice(0,180))}
 result.buildAfter=await readChoiceBuild(fetcher,origin);
 if(result.buildAfter!==buildBefore)result.issues.push('After-replay release build absent or changed');
 if(!result.issues.length&&result.matchedRows===42&&result.matchedDateViews===7)result.status='ski-choice-replay-verified';
 result.realChoiceEvidence=result.status==='ski-choice-replay-verified'?(expected.primary&&expected.backup?'primary-and-backup-in-captured-inputs':'no-two-qualified-dates-in-captured-inputs'):'unverified';
 return result;
}
