import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independent official numeric resort report comparison. Never infer snowfall
// from depth, convert units in place of an absent inch field, or assess
// snowfall forecast skill from source agreement. Does not import worker parsers.
import {pathToFileURL} from 'node:url';
const ORIGIN=PUBLIC_ORIGIN;
const STEM='/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
const VAIL={kirkwood:'https://www.kirkwood.com'+STEM,heavenly:'https://www.skiheavenly.com'+STEM,northstar:'https://www.northstarcalifornia.com'+STEM};
const PAL='https://www.palisadestahoe.com/mountain-information/mountain-report';
const ROSE_XML='https://skirose.com/feed/snow-report-xml',ROSE_PAGE='https://skirose.com/snow-report/';
const AREAS=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
const dayPT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const clockPT=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const arr=x=>Array.isArray(x)?x:[];
const clean=s=>String(s??'').replace(/<[^>]*>/g,' ').replace(/&quot;|&#34;/g,'"').replace(/&ndash;|&#8211;/g,'–').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim();
export const realClock=(s)=>{
 let val=String(s??'').replace(/^Updated:?\s*/i,'').replace(/\s+at\s+/i,' ').trim();
 const explicit=/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)$/i.test(val)||/^[A-Za-z]+ \d{1,2},? \d{4} \d{1,2}:\d\d(?::\d\d)?\s*[AP]M\s+P[SD]T$/i.test(val);
 // Verify the civil date before Date.parse can normalize an invalid date.
 const cal=val.match(/^(\d{4}-\d\d-\d\d)|^([A-Za-z]+ \d{1,2},? \d{4})/);
 if(!cal)return null;
 const datePart=cal[1]||cal[2],civil=new Date(datePart+' UTC');if(!Number.isFinite(+civil))return null;
 if(cal[1]&&civil.toISOString().slice(0,10)!==cal[1])return null;
 if(cal[2]){const pieces=cal[2].match(/^([A-Za-z]+) (\d{1,2}),? (\d{4})$/);if(!pieces||civil.getUTCDate()!==+pieces[2]||civil.getUTCFullYear()!==+pieces[3]||!civil.toLocaleString('en-US',{timeZone:'UTC',month:'long'}).toLowerCase().startsWith(pieces[1].toLowerCase()))return null}
 if(explicit){
  const h=val.slice(datePart.length).trim().replace(/^T/,'').match(/^(\d{1,2}):/);
  if(!h||+h[1]>23||cal[2]&&(+h[1]<1||+h[1]>12))return null;
  const t=Date.parse(val);return Number.isFinite(t)?new Date(t).toISOString():null;
 }
 // Zone-less official Rose time is a Pacific wall clock. Resolve only a
 // unique round-trip match; do not accept date-only or DST ambiguity.
 const local=val.match(/^([A-Za-z]+ \d{1,2},? \d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)$/i);
 if(!local||+local[2]<1||+local[2]>12||+local[3]>59||+(local[4]||0)>59)return null;
 const h=+local[2]%12+(local[5].toUpperCase()==='PM'?12:0),m=+local[3],sec=+(local[4]||0);
 const options=[7,8].map(offset=>+civil+(h+offset)*3600000+m*60000+sec*1000).filter(t=>{
  const p=Object.fromEntries(clockPT.formatToParts(t).map(x=>[x.type,x.value]));
  return +p.year===civil.getUTCFullYear()&&+p.month===civil.getUTCMonth()+1&&+p.day===civil.getUTCDate()&&+p.hour===h&&+p.minute===m&&+p.second===sec;
 });
 return options.length===1?new Date(options[0]).toISOString():null;
};
// Semantic comparisons normalize harmless spacing or dash differences,
// but preserve inequalities and trace; reversed/non-finite ranges are invalid.
export function snowAmount(value){
 const v=String(value??'').replace(/&quot;|&#34;|["″]/g,'').trim();
 if(/^trace$|^t$/i.test(v))return 'trace';
 const scalar=v.match(/^(<?)\s*(\d+(?:\.\d+)?|\.\d+)$/);
 if(scalar&&Number.isFinite(+scalar[2]))return scalar[1]+Number(scalar[2]);
 const range=v.match(/^(\d+(?:\.\d+)?|\.\d+)\s*[-–]\s*(\d+(?:\.\d+)?|\.\d+)$/);
 if(range&&Number.isFinite(+range[1])&&Number.isFinite(+range[2])&&+range[1]<=+range[2])return Number(range[1])+'-'+Number(range[2]);
 return null;
}
const expectedFresh=(at,now)=>!!at&&Date.parse(at)<=now+300000&&now-Date.parse(at)<=12*3600000&&dayPT.format(new Date(at))===dayPT.format(new Date(now));
// Extract a JSON assignment with a bracket/string scanner to avoid a
// one-line regex depending on the app parser's assumptions.
function assignment(text,key){
 const matches=[...String(text||'').matchAll(new RegExp('(?:^|[;>\\n\\s])FR\\.'+key+'\\s*=\\s*','g'))];
 if(matches.length!==1)return null;const start=matches[0];
 const pos=start.index+start[0].length;if(text[pos]!=='{')return null;
 let depth=0,quoted=false,escaped=false;
 for(let i=pos;i<text.length;i++){
  const c=text[i];
  if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue}
  if(c==='"'){quoted=true;continue}
  if(c==='{')depth++;if(c==='}'&&!--depth){try{return JSON.parse(text.slice(pos,i+1))}catch{return null}}
 }
 return null;
}
const vailFields={last24:['Show24Hr','TwentyFourHourSnowfall'],last48:['Show48Hr','FortyEightHourSnowfall'],last7:['Show7Day','SevenDaySnowfall'],base:['BaseDepth','BaseDepth'],season:['ShowTotalSeasonSnowfall','CurrentSeason']};
function vail(text,id){
 const raw=assignment(text,'snowReportData'),settings=assignment(text,'snowReportSettings');
 if(!raw||!settings||settings.HideSnowReport!==false)return null;
 const at=realClock(raw.LastUpdatedText);if(!at)return null;
 const station={name:settings.UseSummitSnowReadings===true?'Summit reporting':'Resort reporting station',overnight:null,last12:null,storm:null,...Object.fromEntries(Object.entries(vailFields).map(([field,[flag,k]])=>[field,settings[flag]===true?snowAmount(raw[k]?.Inches):null]))};
 const nightKey=label=>{const s=clean(label).toLowerCase();return /^12[ -]*hrs?\.? snow(?:fall)?$|^12[ -]*hours?\.? snow(?:fall)?$/.test(s)?'last12':/^overnight snow(?:fall)?$/.test(s)?'overnight':null};
 const night=nightKey(settings.TwelveHrSnowfallLabel),contexts=[...text.matchAll(/FR\.snowReportContext\s*=\s*\{([\s\S]{0,6000}?)\};/g)];
 const contextLabels=contexts.flatMap(m=>[...m[1].matchAll(/(?:^|[,\n])\s*['"]?OvernightSnowfall['"]?\s*:\s*(['"])(.*?)\1/g)]);
 if(settings.Show12Hr===true&&night&&(!contexts.length||contexts.length===1&&contextLabels.length===1&&nightKey(contextLabels[0][2])===night))station[night]=snowAmount(raw.OvernightSnowfall?.Inches);
 return {id,source:VAIL[id],at,stations:[station]};
}
const palFields={sinceLiftsClosed:'SinceLiftsClosedIn',last24:'Last24HoursIn',last48:'Last48HoursIn',last72:'Last72HoursIn',last7:'Last7DaysIn',base:'BaseIn'};
// Independent publisher check: the name itself contains an explicit unit.
function publishedPalElevation(name){
 const suffix=String(name).split(',').at(-1).trim();
 const measurement=/^el\.\s*(\d{4,5})\s*(?:['′]|ft\.?|feet)$/i.exec(suffix);
 const feet=measurement?Number(measurement[1]):null;
 return feet>=1000&&feet<=20000?feet:null;
}
function pal(raw,id){
 const d=arr(raw?.Resorts).find(x=>x.Name==='Palisades Tahoe')?.SnowReport,at=realClock(d?.LastUpdate);
 if(!at)return null;
 const prefix=id==='alpine'?'Alpine ':'Palisades ';
 const stations=Object.values(d).filter(s=>typeof s?.Name==='string'&&s.Name.startsWith(prefix)).map(s=>({name:s.Name,elevationFt:publishedPalElevation(s.Name),...Object.fromEntries(Object.entries(palFields).map(([field,k])=>[field,snowAmount(s[k])]))}));
 if(!stations.length)return null;
 return {id,source:PAL,at,stations,combined:{storm:snowAmount(d.StormTotalIn),season:snowAmount(d.SeasonTotalIn),baseRange:snowAmount(d.SnowBaseRangeIn)}};
}
function xmlRose(text){
 if(!/<Skirose\b/i.test(text||''))return null;
 function tag(name){const m=[...String(text).matchAll(new RegExp('<'+name+'>([^<]*)</'+name+'>','gi'))];return m.length===1?m[0][1]:null}
 const at=realClock(tag('Updated_Time'));if(!at)return null;
 return {id:'rose',source:ROSE_XML,at,stations:[{name:'Official resort snow report',newSnow:snowAmount(tag('New_Snow')),storm:snowAmount(tag('Storm_Total')),base:snowAmount(tag('Base_Depth')),season:snowAmount(tag('Season_Total')),last24:null}]};
}
function pageRose(html){
 const sections=[...String(html||'').matchAll(/class="weather-card summary-stat"[^>]*>([\s\S]{0,6000}?)class="weather-updated"[^>]*>([\s\S]*?)<\/div>/gi)];
 if(sections.length!==1)return null;const section=sections[0],at=realClock(clean(section[2]));if(!at)return null;
 const labels={'New Snow':'newSnow','Storm Total':'storm','Base Depth':'base','Season Total':'season'},values={};
 for(const m of section[1].matchAll(/<h2\b[^>]*class="stat"[^>]*>([\s\S]*?)<\/h2>\s*<p\b[^>]*class="subtitle"[^>]*>([\s\S]*?)<\/p>/gi)){
  const name=labels[clean(m[2])];if(!name)continue;if(Object.hasOwn(values,name))return null;values[name]=snowAmount(clean(m[1]));
 }
 if(Object.keys(values).length!==4)return null;
 return {id:'rose',source:ROSE_PAGE,at,stations:[{name:'Official resort snow report',...values,last24:null}]};
}
const measuredFields=['overnight','sinceLiftsClosed','newSnow','last12','last24','last48','last72','last7','storm'];
const keys=['overnight','sinceLiftsClosed','newSnow','last12','last24','last48','last72','last7','storm','base','season'];
function compareStations(expected,actual,{legacyNameElevation=false}={}){
 const issues=[],list=arr(actual),used=new Set();
 for(const s of expected){
  const rows=list.filter(r=>r.name===s.name);
  if(rows.length!==1){issues.push({station:s.name,field:'station',state:'missing-or-duplicate-app-station'});continue}
  used.add(s.name);
  if(Object.hasOwn(s,'elevationFt')){
   const expectedFeet=s.elevationFt??null,actualFeet=rows[0].elevationFt??null;
   if(expectedFeet!==actualFeet&&!(legacyNameElevation&&actualFeet===null))issues.push({station:s.name,field:'elevationFt',sourceValue:expectedFeet,appValue:actualFeet,state:'station-elevation-mismatch'});
  }
  for(const field of keys){
   // Missing source value must not acquire a numeric value in the app.
   const source=s[field]??null,shown=rows[0][field],normalized=snowAmount(shown);
   if(source!==normalized||shown!=null&&normalized===null)issues.push({station:s.name,field,sourceValue:source,appValue:shown??null,state:'value-mismatch'});
  }
 }
 for(const row of list)if(!used.has(row.name))issues.push({station:row.name,field:'station',state:'extra-app-station'});
 return issues;
}
function reportComparison(expected,actual,now){
 if(!expected)return {state:'official-source-unavailable-or-invalid',sourceAt:null,appAt:actual?.issuedAt??null,currentNumericNewSnow:false};
 const {id,source,at,stations,combined}=expected;
 const result={source,sourceAt:at,appAt:actual?.issuedAt??null,stationCount:stations.length,currentNumericNewSnow:false,issues:[]};
 if(!actual||actual.unavailable)return {...result,state:'app-report-unavailable'};
 if(actual.source!==source)return {...result,state:'source-mismatch'};
 if(actual.issuedAt!==at)return {...result,state:'different-source-issue'};
 if(Date.parse(at)>now+300000)return {...result,state:'future-source-clock'};
 const issues=compareStations(stations,actual.stations);
 if(combined){
  for(const [field,val] of Object.entries(combined))if(snowAmount(actual.combinedTotals?.[field])!==val)issues.push({field:'combined '+field,sourceValue:val,appValue:actual.combinedTotals?.[field]??null,state:'value-mismatch'});
 }
 if(!recentObservation(actual.observedAt,now))issues.push({field:'observation clock',state:'app-retrieval-unverified'});
 const previousDay=dayPT.format(new Date(at))!==dayPT.format(new Date(now)),stale=now-Date.parse(at)>12*3600000;
 if(!!actual.previousDay!==previousDay||!!actual.stale!==stale)issues.push({field:'freshness',state:'freshness-mismatch'});
 // A reported trace still has value, but it is not numeric accumulation.
 const currentNumericNewSnow=expectedFresh(at,now)&&stations.some(s=>measuredFields.some(k=>/^\d/.test(s[k]||'')));
 const conflicts=arr(actual.sameStampRevisions).filter(other=>other.issuedAt===at).flatMap(other=>compareStations(stations,other.stations,{legacyNameElevation:true}).filter(i=>i.state==='value-mismatch'&&i.sourceValue!=null&&i.appValue!=null));
 // If there is a contradictory current source observation, do not count it
 // as a verified numeric snowfall measurement even when listings match.
 return {...result,issues,state:issues.length?'listing-mismatch':'matched-source',currentNumericNewSnow:currentNumericNewSnow&&!issues.length&&!conflicts.length,disputedCurrentIssue:!!conflicts.length,previousDay,stale};
}
function recentObservation(at,now){return Number.isFinite(Date.parse(at))&&Date.parse(at)<=now+300000&&now-Date.parse(at)<=15*60000}
export function compareSnow(raw,app,now=Date.now()){
 const rows=arr(app?.reports),results=[];
 for(const id of AREAS){
  const appRows=rows.filter(r=>r.id===id),actual=appRows[0];let expected=null,roseSources=null;
  if(Object.hasOwn(VAIL,id))expected=vail(raw?.[id],id);
  else if(id==='palisades'||id==='alpine')expected=pal(raw?.pal,id);
  else {
   const available=[xmlRose(raw?.roseXML),pageRose(raw?.rosePage)];
   // Compare both source rows independently, including an alternate
   // same-issue value. Never count the alternate twice.
   roseSources=available.map((r,i)=>{
    const source=i===0?ROSE_XML:ROSE_PAGE;
    const matches=arr(actual?.officialSnowSources).filter(x=>x.source===source),found=matches[0];
    const appCheck=found?{checkedAt:found.checkedAt,reason:found.reason,attempts:found.attempts,transportFailure:found.transportFailure,httpStatus:found.httpStatus}:null;
    if(!r)return {source,state:'official-source-unavailable-or-invalid',appCheck};
    if(matches.length!==1||found?.unavailable)return {source,state:'missing-or-duplicate-app-source',appCheck};
    if(r.at!==found.issuedAt)return {source,state:'different-source-issue',sourceAt:r.at,appAt:found.issuedAt};
    const issues=compareStations(r.stations,found.stations);
    return {source,sourceAt:r.at,state:issues.length?'listing-mismatch':'matched-source',issues};
   });
   const valid=available.filter(Boolean);
   // Permit either exact source at the latest same-issue timestamp; each
   // source's individual listing is checked separately.
   expected=valid.filter(s=>s.at===valid.map(x=>x.at).sort().at(-1)).find(s=>s.source===actual?.source)||valid.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0]||null;
   // Never infer a rolling 24-hour total from the XML New_Snow field.
  }
  let result=appRows.length>1?{state:'duplicate-app-report'}:reportComparison(expected,actual,now);
  if(roseSources){
   result={...result,sourceListings:roseSources};
   if(roseSources.some(r=>r.state!=='matched-source'))result={...result,state:'alternate-source-unverified',currentNumericNewSnow:false};
   const both=[xmlRose(raw?.roseXML),pageRose(raw?.rosePage)].filter(Boolean);
   if(both.length===2&&both[0].at===both[1].at&&compareStations(both[0].stations,both[1].stations).some(i=>i.state==='value-mismatch'&&i.sourceValue!=null&&i.appValue!=null))result={...result,disputedCurrentIssue:true,currentNumericNewSnow:false};
  }
  results.push({id,...result});
 }
 const extras=rows.filter(r=>!AREAS.includes(r.id)).map(r=>r.id);
 const matched=results.filter(r=>r.state==='matched-source').length;
 const verified=matched===AREAS.length&&!extras.length&&recentObservation(app?.retrievedAt,now);
 return {status:verified?'snow-listing-agreement-verified':'snow-listing-agreement-incomplete',scope:'Exact official numeric snowfall, report issue, station and depth listing only. Prior-day, conflicting or absent observations remain unverified for current snow; no stake-camera interpretation or forecast accuracy claim.',checkedAt:new Date(now).toISOString(),appRetrievedAt:app?.retrievedAt??null,matched,total:AREAS.length,currentNumericNewSnow:results.filter(r=>r.currentNumericNewSnow).length,extras,areas:results};
}
export async function checkLiveSnowAgreement({fetcher=fetch,origin=ORIGIN,clock=Date.now}={}){
 async function read(url){try{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),headers:{'user-agent':`TahoeSignalAudit/1.0 (${PUBLIC_ORIGIN})`,'cache-control':'no-cache'}});return r.ok?await r.text():null}catch{return null}}
 const parsed=s=>{try{return JSON.parse(s)}catch{return null}};
 async function palRead(){
  const c=parsed(await read('https://v4.mtnfeed.com/resorts/palisades-tahoe.json'));
  if(!c?.resortIds?.includes(61)||!c.bearerToken)return null;
  const u=new URL('https://mtnpowder.com/feed/v3.json');u.searchParams.set('bearer_token',c.bearerToken);u.searchParams.append('resortId[]','61');
  return parsed(await read(u.href));
 }
 const [kirkwood,heavenly,northstar,roseXML,rosePage,pal,app]=await Promise.all([read(VAIL.kirkwood),read(VAIL.heavenly),read(VAIL.northstar),read(ROSE_XML),read(ROSE_PAGE),palRead(),read(origin+'/api/snow')]);
 return compareSnow({kirkwood,heavenly,northstar,roseXML,rosePage,pal},parsed(app),clock());
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkLiveSnowAgreement();console.log(JSON.stringify(result));if(result.status!=='snow-listing-agreement-verified')process.exitCode=1;
}
