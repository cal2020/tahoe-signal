import {cnrfcGaugeStations} from './cnrfc-hourly-gauge.js';
import {nwsRangeTime} from './forecast-ranges.js';

// HYDRSA is a separate, quality-controlled six-hour liquid precipitation
// product. Neither its estimated cells nor its daily column can score a
// forecast hour. Forecasts are captured for the actual airport coordinates,
// not a nearby city reference; each native interval must exist before valid.
const cnrfcQCModule=(()=>{
const hour=3600000,day=24*hour,window=6*hour,retention=45*day;
const URL_QC='https://www.cnrfc.noaa.gov/awipsProducts/RNOHYDRSA.php';
const check='cnrfc:qc-six-hour-check',reportPrefix='cnrfc:qc-six-hour-report:',predPrefix='cnrfc:qc-six-hour-pred:',nwsCheck='cnrfc:qc-six-hour-nws-check';
const names={KRNO:'RENO AIRPORT',KSAC:'SACRAMENTO EXECUTIVE AIRP',KSUU:'TRAVIS AFB',KVCB:'VACAVILLE(ASOS)'};
const targets=Object.keys(names),expected=Object.keys(cnrfcGaugeStations);
const iso=t=>new Date(t).toISOString(),bad=reason=>({state:'source-unqualified',reason}),number=x=>typeof x==='number'&&Number.isFinite(x);
const validDate=(y,m,d,h,min)=>{const x=Date.UTC(y,m-1,d,h,min),t=new Date(x);return t.getUTCFullYear()===y&&t.getUTCMonth()+1===m&&t.getUTCDate()===d&&t.getUTCHours()===h&&t.getUTCMinutes()===min?x:NaN};
function amount(raw){
 if(raw==='+')return {state:'missing',amountIn:null,nonEstimated:false,scoreEligible:false};
 const m=/^(\d{1,2}\.\d{2})(E)?$/.exec(raw);
 if(!m)return null;
 const val=Number(m[1]);return {state:m[2]?'estimated':val===0?'no-measurable-precipitation':'reported',amountIn:val,nonEstimated:!m[2],scoreEligible:false};
}
function parseCnrfcQC(html,now=Date.now()){
 if(typeof html!=='string'||html.length>1000000||!number(now))return bad('body-or-clock');
 const parts=[...html.matchAll(/<pre(?:\s[^>]*)?>([\s\S]*?)<\/pre>/gi)].map(m=>m[1].replace(/\r/g,'').trim()).filter(t=>/^SXUS56 KRSA \d{6}\s*\n\s*HYDRSA\b/.test(t));
 if(parts.length!==1)return bad('product-identity');
 const text=parts[0],get=re=>{const matches=[...text.matchAll(re)];return matches.length===1?matches[0]:null};
 if(!get(/^\s*QUALITY CONTROLLED PRECIPITATION SUMMARY\s*$/gm)||!get(/^\s*TIMES ARE IN UTC\s*$/gm)||!get(/^\s*PRECIP IN INCHES\s*$/gm)||!get(/^\s*0\.00\s*=\s*NO MEASURABLE AMOUNT\s*$/gm)||!get(/^\s*E\s*=\s*AMOUNT ESTIMATED\s*$/gm)||!get(/^\s*\+\s*=\s*MISSING \(NO DATA AVAILABLE\)\s*$/gm))return bad('quality-or-units');
 const wmo=get(/^SXUS56 KRSA (\d{2})(\d{2})(\d{2})\s*$/gm),clock=get(/^\s*(\d{1,4}) (AM|PM) (PST|PDT) (SUN|MON|TUE|WED|THU|FRI|SAT) ([A-Z]{3}) (\d{2}) (\d{4})\s*$/gm);
 const valid=get(/^\s*QC PRECIPITATION ACCUMULATION ENDING (\d{2})\/(\d{2})\/(\d{4}) AT 1200 UTC\s*$/gm);
 const shef=get(/^\s*\.BR RSA (\d{2})(\d{2}) Z DH18\/PPQ\/DRH\+6\/PPQ\/DRH\+12\/PPQ\/DRH\+18\/PPQ\/PPD\s*$/gm);
 if(!wmo||!clock||!valid||!shef)return bad('period-or-issue');
 const validEnd=validDate(+valid[3],+valid[1],+valid[2],12,0);
 if(!number(validEnd))return bad('invalid-date');
 const prev=new Date(validEnd-day),d=new Date(validEnd);
 if(prev.getUTCMonth()+1!==+shef[1]||prev.getUTCDate()!==+shef[2])return bad('shef-date-conflict');
 const issue=validDate(d.getUTCFullYear(),d.getUTCMonth()+1,+wmo[1],+wmo[2],+wmo[3]);
 const hh=Math.floor(+clock[1]/100),mm=+clock[1]%100,month='JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').indexOf(clock[5])+1;
 const local=hh>=1&&hh<=12&&mm<60&&month?validDate(+clock[7],month,+clock[6],hh%12+(clock[2]==='PM'?12:0),mm):NaN;
 if(!number(issue)||!number(local)||issue!==local+(clock[3]==='PST'?8:7)*hour||'SUN MON TUE WED THU FRI SAT'.split(' ')[new Date(local).getUTCDay()]!==clock[4]||issue<validEnd||issue-validEnd>12*hour||issue>now+60000||now-issue>36*hour)return bad('issue-clock-conflict-or-stale');
 const lines=text.split('\n'),rows=[],omissions=[];
 for(const station of expected){
  const alias=station.slice(1),matches=lines.filter(l=>l.trim().split(/\s*:/)[0]===alias),identity=cnrfcGaugeStations[station];
  if(!names[station]||matches.length!==1){omissions.push({station,reason:!names[station]?(matches.length?'identity-not-qualified':'not-listed'):matches.length?'duplicate-station':'not-listed'});continue}
  const parts=matches[0].trim().split(':');
  const id=/^\s*(.*?)\s+Z\(\s*(-?\d+)\s*\)\s*$/.exec(parts[1]||'');
  if(parts.length!==3||!id||id[1]!==names[station]||Math.abs(+id[2]-identity[4])>100){omissions.push({station,reason:'station-identity'});continue}
  const values=parts[2].split('/').map(v=>amount(v.trim()));
  if(values.length!==5||values.some(v=>!v)){omissions.push({station,reason:'station-values'});continue}
  const intervals=values.slice(0,4).map((a,i)=>({...a,start:validEnd-(4-i)*window,end:validEnd-(3-i)*window}));
  rows.push({station,point:identity[1],publisherElevationFt:+id[2],intervals,daily:{...values[4],start:validEnd-day,end:validEnd}});
 }
 if(!rows.length)return {...bad('no-qualified-stations'),omissions};
 return {state:'quality-controlled-listing',source:URL_QC,quality:'publisher-quality-controlled-six-hour',product:'HYDRSA',issued:issue,checked:now,validEnd,rows,omissions};
}
async function get(db,k){const row=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(k).first();return row?JSON.parse(row.payload):null}
const write=(db,k,p,t)=>db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE evidence_cache.observed<=excluded.observed').bind(k,JSON.stringify(p),iso(t));
const claim=(db,k,p,t,cadence)=>db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE evidence_cache.observed<=?').bind(k,JSON.stringify(p),iso(t),iso(t-cadence)).run();
const finish=(db,k,p,t)=>db.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=? AND observed=?').bind(JSON.stringify(p),k,iso(t)).run();
const readRows=async(db,p,since,limit)=> (await db.prepare('SELECT cache_key,payload FROM evidence_cache WHERE cache_key>=? AND cache_key<? ORDER BY cache_key DESC LIMIT '+limit).bind(p+iso(since),p+'~').all()).results.map(r=>({key:r.cache_key,value:JSON.parse(r.payload)}));
const prune=(db,p,t)=>db.prepare('DELETE FROM evidence_cache WHERE cache_key>=? AND cache_key<?').bind(p,p+iso(t-retention));
const deadline=(status,raw,now)=>{const wait=status===429?hour:status===451?6*hour:[401,403].includes(status)?30*60000:0;const parsed=/^\d+$/.test(raw||'')?now+Number(raw)*1000:Date.parse(raw||'');return wait?Math.max(now+wait,number(parsed)?parsed:0):null};
async function captureCnrfcQC(db,now=Date.now(),slot=now,fetcher=fetch){
 if(!db||new Date(slot).getUTCMinutes()!==14)return {state:'not-due'};
 const prior=await get(db,check),other=await Promise.all(['cnrfc:hourly-gauge-check','cnrfc:archive-gauge-check'].map(k=>get(db,k)));
 const retryAt=Math.max(0,...[prior,...other].map(r=>r?.retryAt||0));
 if(retryAt>now)return {state:'publisher-pause-active',retryAt};
 if(prior&&(!number(prior.checked)||now-prior.checked<12*hour))return {state:'not-due'};
 if(!(await claim(db,check,{state:'checking',checked:now,source:URL_QC},now,12*hour)).meta?.changes)return {state:'not-due'};
 let receipt;
 try{
  const r=await fetcher(URL_QC,{headers:{Accept:'text/html','User-Agent':'Ridgepop (ridgepop.com)','Cache-Control':'no-cache'},cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(6500)});
  if(!r.ok){receipt={state:'source-unavailable',httpStatus:r.status,retryAt:deadline(r.status,r.headers.get('Retry-After'),now)};await r.body?.cancel()}
  else if(!/^text\/html(?:;|$)/i.test(r.headers.get('Content-Type')||'')||Number(r.headers.get('Content-Length'))>1000000){receipt=bad('body-type-or-size');await r.body?.cancel()}
  else{
   const p=parseCnrfcQC(await r.text(),now);
   if(p.state==='quality-controlled-listing'){
    await db.batch([write(db,reportPrefix+iso(p.issued)+':'+iso(now),p,now),prune(db,reportPrefix,now)]);
    receipt={state:p.state,issued:p.issued,validEnd:p.validEnd,listedStations:p.rows.length,expectedStations:expected.length,omissions:p.omissions};
   }else receipt=p;
  }
 }catch{receipt={state:'source-unavailable',reason:'read-failed'}}
 const result={...receipt,checked:now,source:URL_QC};
 await finish(db,check,result,now);return result;
}
// Interpret all native intervals before choosing exact PPQ windows. A longer
// overlapping amount, malformed timestamp, duplicate conflict, missing unit,
// or an explicit null can never become a fabricated exact six-hour value.
function nativeInterval(v){
 if(typeof v?.validTime!=='string'||!(v.value===null||number(v.value)&&v.value>=0))return null;
 const [stamp,duration,extra]=v.validTime.split('/'),m=/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration||'');
 const start=nwsRangeTime(stamp),length=m?((+m[1]||0)*24*hour+(+m[2]||0)*hour+(+m[3]||0)*60000+(+m[4]||0)*1000):0;
 return !extra&&number(start)&&length>0&&number(start+length)?{start,end:start+length,value:v.value}:null;
}
function qualifiedNativeQPF(station,point,raw,now){
 const id=cnrfcGaugeStations[station],pp=point?.properties,g=raw?.properties,coords=point?.geometry?.coordinates;
 if(!names[station]||!id||point?.geometry?.type!=='Point'||!Array.isArray(coords)||coords.length!==2||!coords.every(number)||Math.abs(coords[0]-id[3])>.0002||Math.abs(coords[1]-id[2])>.0002)return null;
 if(!['REV','STO','MTR'].includes(pp?.gridId)||![pp.gridX,pp.gridY].every(x=>Number.isInteger(x)&&x>=0&&x<1000))return null;
 const gridId=pp.gridId+'/'+pp.gridX+','+pp.gridY,uri='https://api.weather.gov/gridpoints/'+gridId;
 if(pp.forecastGridData!==uri||g?.gridId!==pp.gridId||g.gridX!==pp.gridX||g.gridY!==pp.gridY)return null;
 const issued=nwsRangeTime(g.updateTime),e=g.elevation,elevation=number(e?.value)?e.unitCode==='wmoUnit:m'?e.value/.3048:e.unitCode==='wmoUnit:ft'?e.value:null:null;
 if(!number(issued)||issued>now||now-issued>12*hour||!number(elevation)||Math.abs(elevation-id[4])>300)return null;
 const q=g.quantitativePrecipitation,scale={'wmoUnit:mm':1/25.4,'wmoUnit:m':1000/25.4,'wmoUnit:in':1}[q?.uom];
 if(!number(scale)||scale<=0||!Array.isArray(q?.values)||!q.values.length||q.values.length>1500)return null;
 const parsed=q.values.map(nativeInterval);
 if(parsed.some(x=>!x))return null;
 const unique=[...new Map(parsed.map(v=>[v.start+'|'+v.end+'|'+v.value,v])).values()];
 const exact=unique.filter(v=>v.end-v.start===window&&v.end%window===0),overlap=v=>unique.some(x=>x!==v&&x.start<v.end&&x.end>v.start);
 const windows=exact.filter(v=>number(v.value)&&!overlap(v)).map(v=>({start:v.start,end:v.end,amountIn:Math.round(v.value*scale*1000)/1000,rawAmount:v.value,rawUnit:q.uom}));
 const disputed=exact.filter(v=>overlap(v)).map(v=>v.start+'|'+v.end);
 return {station,point:id[1],lat:id[2],lon:id[3],elevationFt:Math.round(elevation),gridId,issued,checked:now,source:uri,windows,disputed,representedIntervals:unique.map(v=>({start:v.start,end:v.end}))};
}
function leadBucket(delta){return delta>=24*hour&&delta<48*hour?24:delta>=12*hour&&delta<24*hour?12:delta>=6*hour&&delta<12*hour?6:delta>0&&delta<6*hour?0:null}
const predKey=(p,s,l)=>predPrefix+p.station+':'+iso(s)+':'+String(l).padStart(2,'0');
async function freezeQCForecasts(db,p,observedAt){
 const from=observedAt-2*day,prefix=predPrefix+p.station+':',prior=await readRows(db,prefix,from,200);
 // A rollback cannot supersede a more recently seen issue for this same station.
 const priorCheck=await get(db,nwsCheck+':'+p.station);
 if(number(priorCheck?.issued)&&p.issued<priorCheck.issued)return {state:'older-grid',issued:p.issued,retainedIssue:priorCheck.issued,storedIssue:priorCheck.issued};
 const known=new Map(p.windows.map(w=>[w.start+'|'+w.end,w]));
 const conflicts=new Set(p.disputed||[]);
 for(const {value:x} of prior){
  const w=known.get(x.start+'|'+x.end);
  // A rounded display value must not conceal a changed raw publisher value.
  // A replaced, null or otherwise withdrawn interval in the same issue is a
  // dispute; an absent elapsed interval alone can be ordinary grid roll-off.
  const rawChanged=w&&number(x.rawAmount)&&(x.rawAmount!==w.rawAmount||x.rawUnit!==w.rawUnit);
  const withdrawn=!w&&(x.start>observedAt||p.representedIntervals.some(v=>v.start<x.end&&v.end>x.start));
  if(x.issued===p.issued&&(x.gridId!==p.gridId||x.elevationFt!==p.elevationFt||w&&x.amountIn!==w.amountIn||rawChanged||withdrawn))conflicts.add(x.start+'|'+x.end);
  if(x.state==='disputed'&&x.issued===p.issued)conflicts.add(x.start+'|'+x.end);
 }
 const writes=[];
 for(const {key,value:x} of prior)if(x.issued===p.issued&&conflicts.has(x.start+'|'+x.end)&&x.state!=='disputed')writes.push(write(db,key,{...x,state:'disputed',disputedAt:observedAt},observedAt));
 let newRows=0;
 for(const w of p.windows){
  const l=leadBucket(w.start-observedAt);if(l===null||conflicts.has(w.start+'|'+w.end))continue;
  const row={station:p.station,point:p.point,lat:p.lat,lon:p.lon,elevationFt:p.elevationFt,gridId:p.gridId,issued:p.issued,captured:observedAt,source:p.source,start:w.start,end:w.end,amountIn:w.amountIn,rawAmount:w.rawAmount,rawUnit:w.rawUnit,...(p.sourceRepresentation?{sourceRepresentation:p.sourceRepresentation}:{}),lead:l,state:'frozen'};
  writes.push(db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind(predKey(p,w.start,l),JSON.stringify(row),iso(observedAt)));newRows++;
 }
 if(writes.length)await db.batch(writes);
 await prune(db,prefix,observedAt).run();
 return {state:conflicts.size?'grid-disputed':p.windows.length?'frozen':'no-native-six-hour-windows',issued:p.issued,storedIssue:p.issued,gridId:p.gridId,qualifiedWindows:p.windows.length,freezeAttempts:newRows,disputedWindows:conflicts.size};
}
// One exact airport weather grid per hour, cycling four established airport
// identities. This is distinct from the hourly corridor and resort sweeps.
async function captureQCForecast(db,read,now=Date.now(),slot=now){
 if(!db||new Date(slot).getUTCMinutes()!==11)return {state:'not-due'};
 const station=targets[Math.floor(slot/hour)%targets.length],key=nwsCheck+':'+station,id=cnrfcGaugeStations[station];
 const shared=await get(db,nwsCheck),prior=await get(db,key);
 if(shared?.retryAt>now)return {state:'publisher-pause-active',retryAt:shared.retryAt};
 if(prior&&(!number(prior.checked)||now-prior.checked<3*hour))return {state:'not-due'};
 if(!(await claim(db,key,{state:'checking',checked:now,station,issued:prior?.issued??null},now,3*hour)).meta?.changes)return {state:'not-due'};
 let result,representationCheck=null;
 try{
  const lat=id[2].toFixed(4),lon=id[3].toFixed(4),url='https://api.weather.gov/points/'+lat+','+lon;
  const point=await read(url),p=point?.properties;
  if(!['REV','STO','MTR'].includes(p?.gridId)||![p.gridX,p.gridY].every(x=>Number.isInteger(x)&&x>=0&&x<1000)||p.forecastGridData!=='https://api.weather.gov/gridpoints/'+p.gridId+'/'+p.gridX+','+p.gridY)result=bad('point-grid-mapping');
  else{
   const raw=await read(p.forecastGridData,'geojson');let qualified=qualifiedNativeQPF(station,point,raw,now);
   // A materially aged but identity-qualified issue, or a regressed issue
   // relative to the retained exact station, warrants one same-cell JSON-LD
   // revalidation. Preserve the original forecast bucket and never copy
   // neighboring values or substitute the read time for the issue clock.
   if(qualified){
    qualified.sourceRepresentation='geojson';
    if(now-qualified.issued>=3*hour||number(prior?.issued)&&qualified.issued<prior.issued){
     representationCheck={state:'unresolved',selected:'geojson',initialIssue:qualified.issued,secondIssue:null};
     try{
      const next=qualifiedNativeQPF(station,point,await read(p.forecastGridData,'jsonld'),now);
      if(!next||next.gridId!==qualified.gridId||next.elevationFt!==qualified.elevationFt)representationCheck.reason='exact-cell-or-elevation-unverified';
      else{
       representationCheck.secondIssue=next.issued;
       if(next.issued>qualified.issued&&(!number(prior?.issued)||next.issued>=prior.issued)){
        representationCheck.state='newer-exact-issue';representationCheck.selected='jsonld';qualified={...next,sourceRepresentation:'jsonld'};
       }else if(next.issued===qualified.issued){
        const key=w=>w.start+'|'+w.end,a=new Map(qualified.windows.map(w=>[key(w),w])),b=new Map(next.windows.map(w=>[key(w),w]));
        const conflicts=new Set([...qualified.disputed,...next.disputed]);
        for(const k of new Set([...a.keys(),...b.keys()])){
         const x=a.get(k),y=b.get(k);
         if(x&&y?(x.rawUnit!==y.rawUnit||x.rawAmount!==y.rawAmount):((x||y).start>now))conflicts.add(k);
        }
        if(conflicts.size){representationCheck.state='same-issue-disputed';qualified={...qualified,disputed:[...conflicts]}}
        else representationCheck.reason='same-issue-no-advance';
       }else representationCheck.reason='older-or-regressed-alternate';
      }
     }catch(e){
      const status=Number(/Source returned (\d{3})/.exec(e?.message||'')?.[1])||null;
      if([401,403,429,451].includes(status)){representationCheck.state='access-refused';representationCheck.reason='http-'+status;throw e}
      representationCheck.reason=e?.message==='Unverified grid representation'?'representation-unverified':'transport-unavailable';
     }
    }
   }
   result=qualified?await freezeQCForecasts(db,qualified,now):bad('native-qpf-unqualified');
  }
 }catch(e){
  const status=Number(/Source returned (\d{3})/.exec(e?.message||'')?.[1])||null,retryAt=deadline(status,e?.retryAfter,now);
  result={state:'source-unavailable',httpStatus:status,retryAt};
  if(retryAt)await write(db,nwsCheck,{state:'publisher-pause-active',retryAt,checked:now},now).run();
 }
 const receipt={...result,...(representationCheck?{representationCheck}:{}),station,checked:now,issued:result.storedIssue??prior?.issued??null};await finish(db,key,receipt,now);return receipt;
}
function reconcileQCReports(reports){
 const out=new Map();
 for(const r of [...reports].sort((a,b)=>a.issued-b.issued||a.checked-b.checked)){
  if(r.source!==URL_QC||r.quality!=='publisher-quality-controlled-six-hour'||!number(r.issued)||!number(r.checked)||r.checked<r.issued-60000||!number(r.validEnd)||r.validEnd%day!==12*hour||r.validEnd>r.issued)continue;
  for(const row of r.rows||[]){const id=cnrfcGaugeStations[row.station];if(!names[row.station]||!id||row.point!==id[1]||!number(row.publisherElevationFt)||Math.abs(row.publisherElevationFt-id[4])>100)continue;
   for(const v of row.intervals||[]){
    if(v.end-v.start!==window||v.end%window!==0||v.end>r.validEnd||v.start<r.validEnd-day||!['reported','no-measurable-precipitation','estimated','missing'].includes(v.state)||v.scoreEligible!==false)continue;
    const measured=['reported','no-measurable-precipitation'].includes(v.state);
    if(v.nonEstimated!==measured||(v.state==='missing'?v.amountIn!==null:!number(v.amountIn)||v.amountIn<0)||v.state==='reported'&&v.amountIn===0||v.state==='no-measurable-precipitation'&&v.amountIn!==0)continue;
    const key=row.station+'|'+v.end,old=out.get(key),next={...v,station:row.station,point:row.point,issued:r.issued,checked:r.checked,publisherElevationFt:row.publisherElevationFt,source:URL_QC};
    if(old?.state==='disputed'||old&&(old.issued===next.issued||old.nonEstimated)&&(old.state!==next.state||old.amountIn!==next.amountIn))out.set(key,{...next,state:'disputed',amountIn:null,nonEstimated:false});
    else if(!old||next.issued>old.issued||old.state===next.state&&old.amountIn===next.amountIn)out.set(key,next);
   }
  }
 }
 return out;
}
function pairQCForecasts(reports,forecasts){
 const obs=reconcileQCReports(reports),pairs=[];
 for(const p of forecasts){
  const id=cnrfcGaugeStations[p.station],m=obs.get(p.station+'|'+p.end);
  if(!names[p.station]||!id||p.point!==id[1]||!m||!m.nonEstimated||!['reported','no-measurable-precipitation'].includes(m.state)||p.state!=='frozen'||p.start!==m.start||p.end-p.start!==window||!number(p.captured)||!number(p.issued)||!(p.issued<=p.captured&&p.captured<p.start)||p.lead!==leadBucket(p.start-p.captured)||!number(p.amountIn)||p.amountIn<0||p.lat!==id[2]||p.lon!==id[3]||!number(p.elevationFt)||Math.abs(p.elevationFt-id[4])>300||!/^https:\/\/api\.weather\.gov\/gridpoints\/(?:REV|STO|MTR)\/\d{1,3},\d{1,3}$/.test(p.source)||p.source!=='https://api.weather.gov/gridpoints/'+p.gridId)continue;
  pairs.push({station:p.station,point:p.point,start:p.start,end:p.end,lead:p.lead,captured:p.captured,forecastIssued:p.issued,gridId:p.gridId,forecastSource:p.source,qpf:p.amountIn,actual:m.amountIn,observationIssue:m.issued,observationChecked:m.checked,observationSource:m.source,scoreEligible:false});
 }
 return {stationWindows:obs.size,nonEstimatedWindows:[...obs.values()].filter(x=>x.nonEstimated).length,estimatedWindows:[...obs.values()].filter(x=>x.state==='estimated').length,missingWindows:[...obs.values()].filter(x=>x.state==='missing').length,disputedWindows:[...obs.values()].filter(x=>x.state==='disputed').length,matchedForecasts:pairs.length,distinctMatchedWindows:new Set(pairs.map(p=>p.station+'|'+p.end)).size,records:pairs.sort((a,b)=>b.end-a.end||a.station.localeCompare(b.station)||a.lead-b.lead).slice(0,28)};
}
async function readCnrfcQC(db,now=Date.now()){
 const empty={state:'awaiting-source',source:URL_QC,expectedStations:expected.length,qualifiedStationIdentities:targets.length,quality:'publisher-quality-controlled-six-hour',scope:'Same-airport, exact six-hour pre-valid forecast pairs; independent deployed-source verification still required. No hourly or aggregate score.',windowDays:7,matchedForecasts:0,records:[],forecastEvidence:[]};
 if(!db)return {...empty,state:'storage-unavailable'};
 try{
  const [latest,reportRows,forecastRows,forecastChecks]=await Promise.all([get(db,check),readRows(db,reportPrefix,now-7*day,40),Promise.all(targets.map(s=>readRows(db,predPrefix+s+':',now-8*day,240))),Promise.all(targets.map(s=>get(db,nwsCheck+':'+s)))]);
  const reports=reportRows.map(r=>r.value),predictions=forecastRows.flat().map(r=>r.value);
  // Bounded retained evidence for the latest observed issue per station. No
  // user-specific forecasts; no new publisher request. Existing pre-upgrade
  // rows remain visible but are explicitly unqualified for exact raw audit.
  const issueByStation=new Map(forecastChecks.filter(Boolean).map(x=>[x.station,x.issued]));
  const current=predictions.filter(p=>p.issued===issueByStation.get(p.station));
  const forecastEvidence=current.sort((a,b)=>b.captured-a.captured||a.station.localeCompare(b.station)||a.start-b.start||a.lead-b.lead).slice(0,128).map(p=>({...p,rawEvidenceAvailable:number(p.rawAmount)&&['wmoUnit:mm','wmoUnit:m','wmoUnit:in'].includes(p.rawUnit),scoreEligible:false}));
  return {...empty,forecastEvidence,forecastEvidenceTotal:current.length,state:reports.length?'quality-controlled-receipts':latest?.state||empty.state,latest,latestReport:reports[0]||null,forecastChecks:forecastChecks.filter(Boolean),frozenForecasts:predictions.filter(p=>p.state==='frozen').length,disputedForecasts:predictions.filter(p=>p.state==='disputed').length,...pairQCForecasts(reports,predictions)};
 }catch{return {...empty,state:'storage-unavailable'}}
}
return {CNRFC_QC_URL:URL_QC,parseCnrfcQC,captureCnrfcQC,qualifiedNativeQPF,captureQCForecast,reconcileQCReports,pairQCForecasts,readCnrfcQC};
})();
export const {CNRFC_QC_URL,parseCnrfcQC,captureCnrfcQC,qualifiedNativeQPF,captureQCForecast,reconcileQCReports,pairQCForecasts,readCnrfcQC}=cnrfcQCModule;
