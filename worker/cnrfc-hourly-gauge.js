const cnrfcGaugeModule=(()=>{
// Official CNRFC FSTPRO publishes nominal hour-ending PPH in inches. Its own
// notice says automated gauge data are provisional and NOT quality screened.
// Keep this track separate from exact-hour verified skill and METAR associations.
const CNRFC_GAUGE_URL='https://www.cnrfc.noaa.gov/awipsProducts/RNOFSTPRO.php';
const hour=3600000,day=24*hour,prefix='cnrfc:hourly-gauge:',checkKey='cnrfc:hourly-gauge-check';
const CNRFC_ARCHIVE_SEARCH='https://www.cnrfc.noaa.gov/arc_search.php',archivePrefix='cnrfc:archive-gauge:',archiveCheck='cnrfc:archive-gauge-check',archiveIndex='cnrfc:archive-index:',archiveAttempt='cnrfc:archive-attempt:',archiveWindow=7*day,archiveCadence=30*60000;
// Exact stations independently resolved using api.weather.gov/stations/{id}.
// ID, publisher station name, public forecast point, registry lat/lon/elevation ft.
const cnrfcGaugeStations={
 KEDU:['DAVIS - UNIVERSITY AIRPORT','Davis',38.5315,-121.7865,68],
 KRNO:["RENO TAHOE INT'L AIRPORT",'Reno',39.50776,-119.76819,4403],
 KSAC:['SACRAMENTO EXEC AIRPORT','Sacramento',38.50674,-121.49597,16],
 KSUU:['FAIRFIELD / TRAVIS','Fairfield',38.26667,-121.95,62],
 KTRK:['TRUCKEE AIRPORT','Truckee',39.31667,-120.13333,5899],
 KTVL:['SOUTH LAKE TAHOE','South Lake Tahoe',38.89836,-119.99615,6257],
 KVCB:['VACAVILLE','Vacaville',38.37755,-121.95853,105]
};
const monthNames='JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');
const dt=(y,m,d,h,min=0)=>{const t=Date.UTC(y,m-1,d,h,min),x=new Date(t);return x.getUTCFullYear()===y&&x.getUTCMonth()+1===m&&x.getUTCDate()===d&&x.getUTCHours()===h&&x.getUTCMinutes()===min?t:NaN};
const compactUTC=s=>/^\d{12}$/.test(s||'')?dt(+s.slice(0,4),+s.slice(4,6),+s.slice(6,8),+s.slice(8,10),+s.slice(10,12)):NaN;
function localClock(y,m,d,h,min,ampm,zone){if(!(h>=1&&h<=12)||!['AM','PM'].includes(ampm)||!['PST','PDT'].includes(zone))return NaN;return dt(y,m,d,(h%12)+(ampm==='PM'?12:0),min)+(zone==='PST'?8:7)*hour}
const iso=t=>new Date(t).toISOString();
const bad=reason=>({state:'source-unqualified',reason});
function parseCnrfcHourlyGauge(html,now=Date.now()){
 if(typeof html!=='string'||html.length>1000000)return bad('body-size');
 const products=[...html.matchAll(/<pre(?:\s[^>]*?)?>\s*([\s\S]*?)<\/pre>/gi)].map(m=>m[1].replace(/&#39;|&apos;/g,"'").replace(/&amp;/g,'&').replace(/\r/g,'')).filter(x=>/^\s*SRUS56 KRSA \d{6}\s*\nFSTPRO\s*$/m.test(x));
 if(products.length!==1)return bad('product-identity');return parseCnrfcGaugeText(products[0],now);
}
// An explicitly listed archive resource is a historical publication, never a
// fresh live receipt. Validate the exact filename against the UTC PPH window.
function archiveEnd(url){
 if(typeof url!=='string')return NaN;
 const m=/^https:\/\/www\.cnrfc\.noaa\.gov\/archive\/(\d{4})\/([A-Z][a-z]{2})\/fstpro\/RNOFSTPRO\.(\d{4})(\d{2})(\d{2})\.(\d{2})z$/.exec(url);
 if(!m||m[1]!==m[3]||monthNames.indexOf(m[2].toUpperCase())+1!==+m[4])return NaN;
 return dt(+m[3],+m[4],+m[5],+m[6]);
}
function parseCnrfcArchivedGauge(raw,listedURL,now=Date.now()){
 if(typeof raw!=='string'||raw.length>1000000)return bad('body-size');
 const lastEnd=archiveEnd(listedURL);
 if(!Number.isFinite(lastEnd)||lastEnd>now||now-lastEnd>45*day)return bad('archive-window-or-identity');
 // A plain text product must begin with the WMO bulletin, not HTML.
 if([...raw.matchAll(/^\s*SRUS56 KRSA \d{6}\s*\nFSTPRO\s*$/gm)].length!==1||/<(?:html|pre|script)\b/i.test(raw))return bad('archive-body-type');
 return parseCnrfcGaugeText(raw.replace(/\r/g,''),now,{url:listedURL,lastEnd});
}
// Only explicit paths in the publisher's documented archive search response
// can become file candidates. Do not enumerate/infer unlisted URLs or run JS.
function parseCnrfcArchiveIndex(html,date){
 if(typeof html!=='string'||html.length>1000000||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!html.includes('CNRFC - Research & Outreach - Data Archive')||!html.includes('Return to CNRFC Archive Interface'))return null;
 const d=new Date(date+'T00:00:00Z');if(!Number.isFinite(+d)||iso(+d).slice(0,10)!==date||!html.includes('SEARCH RESULTS')||!html.includes('Index of /archive/'+d.getUTCFullYear()+'/'+monthNames[d.getUTCMonth()].slice(0,1)+monthNames[d.getUTCMonth()].slice(1).toLowerCase()+'/fstpro/'))return null;
 const entries=[],seen=new Set();
 for(const match of html.matchAll(/window\.open\('([^']+)'[^>]*>\s*(RNOFSTPRO\.\d{8}\.\d{2}z)\s*<\/a>/gi)){
  if(!match[1].startsWith('/archive/')||match[1].split('/').at(-1)!==match[2])return null;
  const url='https://www.cnrfc.noaa.gov'+match[1],end=archiveEnd(url);
  if(!Number.isFinite(end)||iso(end).slice(0,10)!==date||seen.has(url))return null;
  seen.add(url);entries.push({url,end});
 }
 // Unrecognized or empty listings are unqualified rather than a claim that no files exist.
 return entries.length>0&&entries.length<=24?entries.sort((a,b)=>a.end-b.end):null;
}
function parseCnrfcGaugeText(raw,now,archive=null){
 const header=/^\s*SRUS56 KRSA (\d{6})\s*\nFSTPRO\s*$/m.exec(raw),issued=/^:\s*(\d{1,2})(\d{2}) (AM|PM) (PST|PDT) [A-Z]{3} ([A-Z]{3}) (\d{2}) (\d{4})\s*$/m.exec(raw);
 if(!header||!issued||!raw.includes('HOURLY PRECIPITATION SUMMARY')||!raw.includes('NATIONAL WEATHER SERVICE / CALIFORNIA-NEVADA RFC / SACRAMENTO CA')||!raw.includes('THIS PRODUCT CONTAINS PROVISIONAL DATA FROM AUTOMATED GAUGES')||!raw.includes('THIS DATA HAS NOT BEEN SCREENED OR VERIFIED FOR ACCURACY')||!raw.includes('HOURLY PRECIP ENDING  (INCHES)')||!raw.includes('G = GOES / R = ALERT / Z = ASOS / P = PHONE'))return bad('product-metadata');
 const issue=localClock(+issued[7],monthNames.indexOf(issued[5])+1,+issued[6],+issued[1],+issued[2],issued[3],issued[4]);
 if(!Number.isFinite(issue)||iso(issue).slice(8,16).replace('T','').replace(':','')!==header[1]||issue>now+60000||now-issue>(archive?45*day:3*hour))return bad('issue-clock');
 const shef=/^\.BR RSA (\d{8}) Z (DH\d{12}\/PPH\/DH\d{12}\/PPH\/DH\d{12}\/PPH)\s*\n\.BR1 (\/DH\d{12}\/PPH\/DH\d{12}\/PPH\/DH\d{12}\/PPH)\s*$/m.exec(raw);
 if(!shef)return bad('hourly-pph-header');
 const ends=[...(shef[2]+shef[3]).matchAll(/DH(\d{12})\/PPH/g)].map(m=>compactUTC(m[1]));
 if(ends.length!==6||ends.some((t,i)=>!Number.isFinite(t)||t%hour!==0||(i>0&&t-ends[i-1]!==hour))||ends[5]>issue||issue-ends[5]>2*hour||![iso(issue),iso(ends[5])].some(s=>s.slice(0,10).replace(/-/g,'')===shef[1]))return bad('accumulation-window');
 if(archive&&ends[5]!==archive.lastEnd)return bad('archive-filename-window');
 const range=/^:\s*DATA VALID FROM (\d{2})\/(\d{2})\/(\d{4}) (\d{2}) (AM|PM) (PST|PDT) TO (\d{2})\/(\d{2})\/(\d{4}) (\d{2}) (AM|PM) (PST|PDT)\s*$/m.exec(raw);
 if(!range||localClock(+range[3],+range[1],+range[2],+range[4],0,range[5],range[6])!==ends[0]||localClock(+range[9],+range[7],+range[8],+range[10],0,range[11],range[12])!==ends[5])return bad('display-vs-shef-window');
 const rows=[],issues=[];
 for(const [station,identity] of Object.entries(cnrfcGaugeStations)){
  const id=station.slice(1),lines=raw.split('\n').filter(s=>new RegExp('^\\s*'+id+'\\s*:').test(s));
  if(lines.length!==1){issues.push({station,reason:lines.length?'duplicate-station':'station-unlisted'});continue}
  const m=/^\s*[A-Z0-9]+\s*:\s*(.*?)\s+([A-Z])\(\s*(-?\d+)\)\s*:\s*(.*?)\s*$/.exec(lines[0]);
  if(!m||m[1]!==identity[0]||m[2]!=='Z'||Math.abs(+m[3]-identity[4])>100){issues.push({station,reason:'station-identity'});continue}
  const values=m[4].split('/').map(s=>s.trim());
  if(values.length!==6||values.some(v=>!['+','T'].includes(v)&&!/^\d{1,2}\.\d{2}$/.test(v))){issues.push({station,reason:'station-values'});continue}
  rows.push({station,point:identity[1],publisherElevationFt:+m[3],raw:lines[0].trim(),hours:values.map((v,i)=>({start:ends[i]-hour,end:ends[i],amount:v==='+'||v==='T'?null:+v,state:v==='+'?'missing':v==='T'?'trace':v==='0.00'?'no-measurable-precipitation':'reported'}))});
 }
 return {state:'provisional',source:archive?archive.url:CNRFC_GAUGE_URL,...(archive?{receiptKind:'historical-archive'}:{}),product:'FSTPRO',wmo:'SRUS56 KRSA '+header[1],issued:issue,checked:now,firstEnd:ends[0],lastEnd:ends[5],quality:'publisher-provisional-not-screened',rows,issues};
}
const put=(db,key,payload,t)=>db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE excluded.observed>evidence_cache.observed').bind(key,JSON.stringify(payload),iso(t));
const get=async(db,key)=>{const r=await db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(key).first();return r?JSON.parse(r.payload):null};
function retryDeadline(response,now){const code=response.status,min=code===429?hour:code===451?6*hour:[401,403].includes(code)?30*60000:0;if(!min)return null;const raw=response.headers.get('Retry-After'),parsed=raw&&/^\d+$/.test(raw)?now+Number(raw)*1000:Date.parse(raw||'');return Math.max(now+min,Number.isFinite(parsed)?parsed:0)}
async function captureCnrfcHourlyGauge(db,now=Date.now(),slot=now,fetcher=fetch){
 if(!db||new Date(slot).getUTCMinutes()%10!==7)return {state:'not-due'};
 const archivePause=await get(db,archiveCheck),qcPause=await get(db,'cnrfc:qc-six-hour-check');const retryAt=Math.max(archivePause?.retryAt||0,qcPause?.retryAt||0);if(retryAt>now)return {state:'publisher-pause-active',retryAt};
 const prior=await get(db,checkKey);if(prior&&(!Number.isFinite(prior.checked)||now-prior.checked<hour||prior.retryAt>now))return {state:'not-due'};
 // Existing scheduler is single-flight; this additional atomic claim keeps a
 // duplicate or delayed invocation from re-reading the publisher.
 const claim={state:'checking',checked:now,source:CNRFC_GAUGE_URL};
 const claimResult=await db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE evidence_cache.observed<=?').bind(checkKey,JSON.stringify(claim),iso(now),iso(now-hour)).run();
 if(!claimResult.meta?.changes)return {state:'not-due'};
 let receipt;
 try{
  const r=await fetcher(CNRFC_GAUGE_URL,{headers:{Accept:'text/html','User-Agent':'Ridgepop (ridgepop.com)','Cache-Control':'no-cache'},cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(6500)});
  if(!r.ok){receipt={state:'source-unavailable',httpStatus:r.status,retryAt:retryDeadline(r,now)};await r.body?.cancel()}
  else if(!/^text\/html(?:;|$)/i.test(r.headers.get('Content-Type')||'')||Number(r.headers.get('Content-Length'))>1000000){receipt=bad('body-type-or-size');await r.body?.cancel()}
  else{
   const parsed=parseCnrfcHourlyGauge(await r.text(),now);
   if(parsed.state==='provisional'){
    // Retain each actual issuance; no later receipt can overwrite an equal
    // issue's original values. A contradictory same-issue report is stored
    // separately under its read time and quarantined when paired.
    const key=prefix+iso(parsed.issued)+':'+iso(now);
    await db.batch([put(db,key,parsed,now),db.prepare('DELETE FROM evidence_cache WHERE cache_key>=? AND cache_key<?').bind(prefix,prefix+iso(now-45*day))]);
    receipt={state:parsed.state,issued:parsed.issued,firstEnd:parsed.firstEnd,lastEnd:parsed.lastEnd,listedStations:parsed.rows.length,expectedStations:7,issues:parsed.issues};
   }else receipt=parsed;
  }
 }catch{receipt={state:'source-unavailable',reason:'read-failed'}}
 const result={...receipt,checked:now,source:CNRFC_GAUGE_URL};
 await db.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=? AND observed=?').bind(JSON.stringify(result),checkKey,iso(now)).run();
 return result;
}
function distanceKm(a,b,c,d){const r=Math.PI/180,h=Math.sin((c-a)*r/2)**2+Math.cos(a*r)*Math.cos(c*r)*Math.sin((d-b)*r/2)**2;return 6371*2*Math.asin(Math.min(1,Math.sqrt(h)))}
function reconcileCnrfcGaugeReports(reports,kind='live'){
 const results=new Map();
 for(const r of [...reports].filter(r=>r?.state==='provisional'&&r.quality==='publisher-provisional-not-screened'&&(kind==='archive'?r.receiptKind==='historical-archive'&&archiveEnd(r.source)===r.lastEnd&&Number.isFinite(r.lastEnd):r.source===CNRFC_GAUGE_URL&&r.receiptKind!=='historical-archive')).sort((a,b)=>a.issued-b.issued||a.checked-b.checked))for(const row of r.rows||[])for(const x of row.hours||[]){
  const identity=cnrfcGaugeStations[row.station];if(!identity||row.point!==identity[1]||!Number.isFinite(row.publisherElevationFt)||Math.abs(row.publisherElevationFt-identity[4])>100||!Number.isFinite(r.issued)||!Number.isFinite(r.checked)||r.checked<r.issued-60000||!Number.isFinite(x.end)||x.end%hour!==0||x.end>r.issued||x.end-x.start!==hour||!['missing','trace','no-measurable-precipitation','reported'].includes(x.state)||(['missing','trace'].includes(x.state)?x.amount!==null:!Number.isFinite(x.amount)||x.amount<0||x.state==='no-measurable-precipitation'&&x.amount!==0||x.state==='reported'&&x.amount===0))continue;
  const key=row.station+'|'+x.end,prior=results.get(key),next={...x,station:row.station,point:row.point,issued:r.issued,checked:r.checked,source:r.source,...(kind==='archive'?{receiptKind:'historical-archive'}:{}),quality:r.quality,publisherElevationFt:row.publisherElevationFt};
  if(prior?.state==='disputed'||prior&&(prior.issued===next.issued||prior.state!=='missing')&&(prior.state!==next.state||prior.amount!==next.amount))results.set(key,{...next,state:'disputed',amount:null});else results.set(key,next);
 }
 return results;
}
function pairCnrfcGaugeForecasts(reports,forecasts){
 return pairCnrfcObservations(reconcileCnrfcGaugeReports(reports),forecasts);
}
function pairCnrfcObservations(observations,forecasts){
 const pairs=[];
 for(const f of forecasts){const s=cnrfcGaugeStations[f.station],x=observations.get(f.station+'|'+f.valid_end);
  if(!s||s[1]!==f.point||!x||x.start!==f.valid_start||!(f.captured<f.valid_start&&f.issued<=f.captured)||f.state==='disputed'||!(Number.isFinite(f.qpf)&&f.qpf>=0||Number.isFinite(f.pop)&&f.pop>=0&&f.pop<=1)||!['reported','no-measurable-precipitation','trace'].includes(x.state)||![f.lat,f.lon,f.elevation].every(Number.isFinite)||distanceKm(f.lat,f.lon,s[2],s[3])>10||Math.abs(f.elevation-s[4])>300)continue;
  pairs.push({...x,lead:f.lead,captured:f.captured,forecastIssued:f.issued,qpf:Number.isFinite(f.qpf)&&f.qpf>=0?f.qpf:null,pop:Number.isFinite(f.pop)&&f.pop>=0&&f.pop<=1?f.pop:null,scoreEligible:false});
 }
 return {stations:new Set([...observations.values()].map(x=>x.station)).size,stationHours:observations.size,provisionalHours:[...observations.values()].filter(x=>['reported','no-measurable-precipitation','trace'].includes(x.state)).length,disputedHours:[...observations.values()].filter(x=>x.state==='disputed').length,matchedForecasts:pairs.length,distinctMatchedHours:new Set(pairs.map(x=>x.station+'|'+x.end)).size,records:pairs.sort((a,b)=>b.end-a.end||a.station.localeCompare(b.station)||a.lead-b.lead).slice(0,21)};
}
async function readGaugeRecords(db,recordPrefix,since,limit=200){
 return (await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key>=? AND cache_key<? ORDER BY cache_key DESC LIMIT '+limit).bind(recordPrefix+iso(since),recordPrefix+'~').all()).results.map(x=>JSON.parse(x.payload));
}
async function readFrozenGaugeForecasts(db,since,until){
 try{return (await db.prepare('SELECT station,point,valid_start,valid_end,lead,issued,captured,pop,qpf,lat,lon,elevation,state FROM storm_forecast_skill WHERE valid_end>=? AND valid_end<=? AND captured<valid_start AND issued<=captured AND valid_end-valid_start=3600000 ORDER BY valid_end DESC LIMIT 7000').bind(since,until).all()).results||[]}catch(e){if(!/no such table/i.test(String(e)))throw e;return []}
}
async function readFrozenGaugeTargets(db,since,until){
 try{return (await db.prepare("SELECT DISTINCT station,valid_end FROM storm_forecast_skill WHERE valid_end>=? AND valid_end<=? AND captured<valid_start AND issued<=captured AND valid_end-valid_start=3600000 AND state<>'disputed' ORDER BY valid_end LIMIT 1200").bind(since,until).all()).results||[]}catch(e){if(!/no such table/i.test(String(e)))throw e;return []}
}
function independentArchiveObservations(archived,live){
 const historical=reconcileCnrfcGaugeReports(archived,'archive'),recent=reconcileCnrfcGaugeReports(live),out=new Map();let overlaps=0,conflicts=0;
 for(const [key,x] of historical){const y=recent.get(key);
  if(y){overlaps++;if(x.state==='disputed'||y.state==='disputed'||x.state!=='missing'&&y.state!=='missing'&&(x.state!==y.state||x.amount!==y.amount)){conflicts++;out.set(key,{...x,state:'disputed',amount:null});continue}
   // Never double count the same usable station-hour. An archive datum may
   // supplement an explicitly missing live value, but not rewrite it.
   if(y.state!=='missing')continue;
  }out.set(key,x);
 }return {observations:out,overlaps,conflicts};
}
async function captureCnrfcGaugeArchive(db,now=Date.now(),slot=now,fetcher=fetch){
 if(!db||new Date(slot).getUTCMinutes()%10!==9)return {state:'not-due'};
 const prior=await get(db,archiveCheck),liveCheck=await get(db,checkKey),qcCheck=await get(db,'cnrfc:qc-six-hour-check');
 if(prior&&(!Number.isFinite(prior.checked)||now-prior.checked<archiveCadence||prior.retryAt>now)||liveCheck?.retryAt>now||qcCheck?.retryAt>now)return {state:'not-due'};
 const claim={state:'checking',checked:now,source:CNRFC_ARCHIVE_SEARCH};
 const claimed=await db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE evidence_cache.observed<=?').bind(archiveCheck,JSON.stringify(claim),iso(now),iso(now-archiveCadence)).run();
 if(!claimed.meta?.changes)return {state:'not-due'};
 let receipt={state:'no-uncovered-frozen-windows'};
 try{
  const since=now-archiveWindow,until=now-6*hour,[forecasts,live,archive]=await Promise.all([readFrozenGaugeTargets(db,since,until),readGaugeRecords(db,prefix,since,180),readGaugeRecords(db,archivePrefix,since,180)]);
  const l=reconcileCnrfcGaugeReports(live),a=reconcileCnrfcGaugeReports(archive,'archive');
  const targets=[...new Set(forecasts.filter(f=>f.state!=='disputed'&&cnrfcGaugeStations[f.station]&&(!l.has(f.station+'|'+f.valid_end)||l.get(f.station+'|'+f.valid_end).state==='missing')&&(!a.has(f.station+'|'+f.valid_end)||a.get(f.station+'|'+f.valid_end).state==='missing')).map(f=>Math.ceil(f.valid_end/(6*hour))*6*hour))].filter(t=>t<=now-2*hour).sort((a,b)=>a-b);
  let target=null;
  for(const t of targets){const tried=await get(db,archiveAttempt+iso(t));if(!tried||tried.state!=='provisional'&&now-tried.checked>=6*hour){target=t;break}}
  if(target!==null){
   const date=iso(target).slice(0,10),indexKey=archiveIndex+date;let listing=await get(db,indexKey),indexReused=!!listing&&now-listing.checked<6*hour;
   if(!listing||now-listing.checked>=6*hour){
    const d=new Date(target),body=new URLSearchParams({theprod:'fstpro',yyyy:String(d.getUTCFullYear()),mon:monthNames[d.getUTCMonth()].slice(0,1)+monthNames[d.getUTCMonth()].slice(1).toLowerCase(),dates:'yes',day1:String(d.getUTCDate()),day2:String(d.getUTCDate()),output:'single',button:'  Search CNRFC Archive  '});
    const r=await fetcher(CNRFC_ARCHIVE_SEARCH,{method:'POST',body,headers:{Accept:'text/html','User-Agent':'Ridgepop (ridgepop.com)','Cache-Control':'no-cache'},cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(6500)});
    if(!r.ok){listing={state:'source-unavailable',httpStatus:r.status,retryAt:retryDeadline(r,now)};await r.body?.cancel()}
    else if(!/^text\/html(?:;|$)/i.test(r.headers.get('Content-Type')||'')||Number(r.headers.get('Content-Length'))>1000000){listing=bad('index-body-type-or-size');await r.body?.cancel()}
    else{const entries=parseCnrfcArchiveIndex(await r.text(),date);listing=entries?{state:'archive-listing',entries}:bad('archive-index-identity')}
    listing={...listing,checked:now,date};await put(db,indexKey,listing,now).run();
   }
   if(listing.state!=='archive-listing')receipt={...listing,stage:'index',indexChecked:listing.checked,indexReused};
   else{
    const file=listing.entries.find(x=>x.end===target);
    if(!file)receipt={state:'archive-file-unlisted',stage:'index',target,listedFiles:listing.entries.length,indexChecked:listing.checked,indexReused};
    else{
     const r=await fetcher(file.url,{headers:{Accept:'text/plain','User-Agent':'Ridgepop (ridgepop.com)','Cache-Control':'no-cache'},cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(6500)});
     if(!r.ok){receipt={state:'source-unavailable',httpStatus:r.status,retryAt:retryDeadline(r,now),stage:'file',source:file.url,indexChecked:listing.checked,indexReused};await r.body?.cancel()}
     else if(!/^text\/plain(?:;|$)/i.test(r.headers.get('Content-Type')||'')||Number(r.headers.get('Content-Length'))>1000000){receipt={...bad('archive-body-type-or-size'),stage:'file',source:file.url,indexChecked:listing.checked,indexReused};await r.body?.cancel()}
     else{const parsed=parseCnrfcArchivedGauge(await r.text(),file.url,now);if(parsed.state==='provisional'){
      await put(db,archivePrefix+iso(parsed.lastEnd)+':'+iso(now),parsed,now).run();
      receipt={state:'provisional',stage:'file',source:file.url,issued:parsed.issued,firstEnd:parsed.firstEnd,lastEnd:parsed.lastEnd,listedStations:parsed.rows.length,expectedStations:7,issues:parsed.issues,indexChecked:listing.checked,indexReused};
     }else receipt={...parsed,stage:'file',source:file.url,indexChecked:listing.checked,indexReused};}
    }
   }
   receipt={...receipt,target};await put(db,archiveAttempt+iso(target),{...receipt,checked:now},now).run();
  }
  await db.batch([archivePrefix,archiveAttempt,archiveIndex].map(p=>db.prepare('DELETE FROM evidence_cache WHERE cache_key>=? AND cache_key<?').bind(p,p+iso(now-45*day))));
 }catch{receipt={state:'source-unavailable',reason:'archive-read-failed'}}
 const result={source:CNRFC_ARCHIVE_SEARCH,...receipt,checked:now};await db.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=? AND observed=?').bind(JSON.stringify(result),archiveCheck,iso(now)).run();return result;
}
async function readCnrfcGaugeArchive(db,now=Date.now()){
 const empty={state:'awaiting-archive',source:CNRFC_ARCHIVE_SEARCH,expectedStations:7,quality:'publisher-provisional-not-screened',windowDays:7,matchedForecasts:0,records:[]};if(!db)return {...empty,state:'storage-unavailable'};
 try{const since=now-archiveWindow,[latest,archives]=await Promise.all([get(db,archiveCheck),readGaugeRecords(db,archivePrefix,since)]);
  if(!archives.length)return {...empty,state:latest?.state||empty.state,latest,latestReport:null,archiveReports:0};
  const from=Math.max(since,Math.min(...archives.map(x=>x.firstEnd))),until=Math.min(now,Math.max(...archives.map(x=>x.lastEnd)));
  const [live,forecasts]=await Promise.all([readGaugeRecords(db,prefix,from),readFrozenGaugeForecasts(db,from,until)]);
  const {observations,overlaps,conflicts}=independentArchiveObservations(archives,live);for(const [key,x] of observations)if(x.end<since||x.end>now)observations.delete(key);
  return {...empty,state:archives.length?'historical-provisional-receipts':latest?.state||empty.state,latest,latestReport:archives[0]||null,archiveReports:archives.length,overlappingStationHours:overlaps,conflictingStationHours:conflicts,...pairCnrfcObservations(observations,forecasts)};
 }catch{return {...empty,state:'storage-unavailable'}}
}
async function readCnrfcGaugeEvidence(db,now=Date.now()){
 const empty={state:'awaiting-source',source:CNRFC_GAUGE_URL,expectedStations:7,quality:'publisher-provisional-not-screened',matchedForecasts:0,records:[]};if(!db)return {...empty,state:'storage-unavailable'};
 try{const latest=await get(db,checkKey),since=now-48*hour;
  const receipts=(await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key>=? AND cache_key<? ORDER BY cache_key DESC LIMIT 60').bind(prefix+iso(since),prefix+'~').all()).results.map(x=>JSON.parse(x.payload));
  let forecasts=[];try{forecasts=(await db.prepare('SELECT station,point,valid_start,valid_end,lead,issued,captured,pop,qpf,lat,lon,elevation,state FROM storm_forecast_skill WHERE valid_end>=? AND valid_end<=? AND captured<valid_start AND issued<=captured AND valid_end-valid_start=3600000 ORDER BY valid_end DESC LIMIT 3000').bind(since,now).all()).results||[]}catch(e){if(!/no such table/i.test(String(e)))throw e}
  const latestReport=receipts[0]||null;
  return {...empty,state:receipts.length?'provisional-receipts':latest?.state||empty.state,latest,latestReport,windowHours:48,...pairCnrfcGaugeForecasts(receipts,forecasts)};
 }catch{return {...empty,state:'storage-unavailable'}}
}

return {CNRFC_GAUGE_URL,cnrfcGaugeStations,parseCnrfcHourlyGauge,parseCnrfcArchivedGauge,parseCnrfcArchiveIndex,captureCnrfcHourlyGauge,captureCnrfcGaugeArchive,reconcileCnrfcGaugeReports,pairCnrfcGaugeForecasts,readCnrfcGaugeEvidence,readCnrfcGaugeArchive,independentArchiveObservations};
})();
export const {CNRFC_GAUGE_URL,cnrfcGaugeStations,parseCnrfcHourlyGauge,parseCnrfcArchivedGauge,parseCnrfcArchiveIndex,captureCnrfcHourlyGauge,captureCnrfcGaugeArchive,reconcileCnrfcGaugeReports,pairCnrfcGaugeForecasts,readCnrfcGaugeEvidence,readCnrfcGaugeArchive,independentArchiveObservations}=cnrfcGaugeModule;
