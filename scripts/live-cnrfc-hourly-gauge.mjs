// Independently compare the exact public CNRFC bulletin against the app's
// stored latest receipt. Do not import or invoke the production source parser.
// Provisional source agreement is not a quality-controlled gauge or a score.
import {pathToFileURL} from 'node:url';
const source='https://www.cnrfc.noaa.gov/awipsProducts/RNOFSTPRO.php',ids=['EDU','RNO','SAC','SUU','TRK','TVL','VCB'];
const referenceNames=['DAVIS - UNIVERSITY AIRPORT',"RENO TAHOE INT'L AIRPORT",'SACRAMENTO EXEC AIRPORT','FAIRFIELD / TRAVIS','TRUCKEE AIRPORT','SOUTH LAKE TAHOE','VACAVILLE'];
const h=3600000,stamp=s=>Date.parse(s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6,8)+'T'+s.slice(8,10)+':'+s.slice(10,12)+':00Z');
export function independentCnrfcPublication(html,now,archiveURL=null){
 if(typeof html!=='string'||html.length>1000000)return null;
 let text,archiveEnd=null;
 if(archiveURL){
  // Independent validation of explicit provider archive name and month folder.
  const m=/^https:\/\/www\.cnrfc\.noaa\.gov\/archive\/(\d{4})\/([A-Z][a-z]{2})\/fstpro\/RNOFSTPRO\.(\d{8})\.(\d{2})z$/.exec(archiveURL);
  if(!m)return null;archiveEnd=stamp(m[3]+m[4]+'00');const d=new Date(archiveEnd);
  if(!Number.isFinite(archiveEnd)||String(d.getUTCFullYear())!==m[1]||d.toISOString().slice(0,10).replace(/-/g,'')!==m[3]||'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getUTCMonth()]!==m[2]||archiveEnd>now||now-archiveEnd>45*24*h)return null;
  if(!html.startsWith('SRUS56 KRSA ')||/<(?:html|pre|script)\b/i.test(html))return null;text=html.replace(/\r/g,'');
 }else{
  const pre=[...html.matchAll(/<pre(?:\s[^>]*)?>([\s\S]*?)<\/pre>/gi)].filter(x=>x[1].includes('FSTPRO')&&x[1].includes('SRUS56 KRSA'));if(pre.length!==1)return null;
  text=pre[0][1].replace(/&#39;|&apos;/g,"'").replace(/\r/g,'');
 }
 if(!text.includes('THIS DATA HAS NOT BEEN SCREENED OR VERIFIED FOR ACCURACY')||!text.includes('HOURLY PRECIP ENDING  (INCHES)'))return null;
 const wmo=/\bSRUS56 KRSA (\d{2})(\d{2})(\d{2})\b/.exec(text),header=text.split('\n').filter(l=>l.startsWith('.BR RSA ')||l.startsWith('.BR1 '));if(!wmo||header.length!==2||!header[0].includes(' Z '))return null;
 const ends=[...header.join('').matchAll(/DH(\d{12})\/PPH/g)].map(x=>stamp(x[1]));if(ends.length!==6||ends.some((x,i)=>!Number.isFinite(x)||x%h||i&&x-ends[i-1]!==h))return null;
 const last=ends[5];if(archiveURL&&archiveEnd!==last)return null;const d=new Date(last),candidates=[-1,0,1].map(offset=>Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset,+wmo[1],+wmo[2],+wmo[3])).filter(t=>t>=last&&t-last<=2*h&&t<=now+60000&&now-t<=(archiveURL?45*24*h:3*h));if(candidates.length!==1)return null;
 const rows=[];
 for(let i=0;i<ids.length;i++){const id=ids[i],lines=text.split('\n').filter(l=>l.trim().split(/\s+/)[0]===id);if(lines.length!==1)continue;const line=lines[0],parts=line.split(':'),identity=/^\s*(.*?)\s+Z\(\s*(-?\d+)\)\s*$/.exec(parts[1]||'');if(parts.length!==3||!identity||identity[1]!==referenceNames[i])continue;const cells=parts[2].split('/').map(v=>v.trim());if(cells.length!==6||cells.some(v=>!['T','+'].includes(v)&&!/^\d{1,2}\.\d{2}$/.test(v)))continue;rows.push({station:'K'+id,publisherElevationFt:+identity[2],hours:cells.map((v,j)=>({start:ends[j]-h,end:ends[j],state:v==='T'?'trace':v==='+'?'missing':v==='0.00'?'no-measurable-precipitation':'reported',amount:['T','+'].includes(v)?null:Number(v)}))});}
 return {issued:candidates[0],lastEnd:last,firstEnd:ends[0],rows,...(archiveURL?{source:archiveURL,receiptKind:'historical-archive'}:{})};
}
export function compareCnrfcPublications(app,observed){
 const actual=app?.latestReport,base={scope:'Exact CNRFC provisional PPH source listing only; no quality screening, physical measurement, precipitation forecast scores or device evidence.',status:'provisional-source-agreement-incomplete',matched:0,total:42,stationMatched:0,stationTotal:7};
 if(!actual||!observed)return {...base,reason:!actual?'no-stored-source-receipt':'independent-source-unavailable'};
 const issueAgreement=actual.issued===observed.issued,rows=[];
 for(const r of observed.rows){const a=actual.rows?.filter(x=>x.station===r.station)||[];if(a.length!==1||a[0].publisherElevationFt!==r.publisherElevationFt)continue;
  for(const hour of r.hours){const d=a[0].hours?.filter(x=>x.start===hour.start&&x.end===hour.end)||[];rows.push({station:r.station,end:hour.end,matched:d.length===1&&d[0].state===hour.state&&d[0].amount===hour.amount});}}
 const matched=rows.filter(r=>r.matched).length,stationMatched=observed.rows.filter(x=>rows.filter(r=>r.station===x.station&&r.matched).length===6).length,quality=actual.quality==='publisher-provisional-not-screened',noScores=Array.isArray(app.records)&&app.records.every(x=>x.scoreEligible===false);
 return {...base,status:issueAgreement&&matched===42&&stationMatched===7&&quality&&noScores?'provisional-source-agreement-verified':'provisional-source-agreement-incomplete',issueAgreement,appIssue:actual.issued,sourceIssue:observed.issued,quality,noScores,matched,stationMatched,rows,appMatchedForecasts:app.matchedForecasts,appDistinctMatchedHours:app.distinctMatchedHours};
}
export async function checkCnrfcPublication({origin='https://ridgepop.com',fetcher=fetch,clock=Date.now}={}){
 const before=await fetcher(origin+'/api/version',{signal:AbortSignal.timeout(10000),cache:'no-store'}).then(r=>r.json()),a=await fetcher(origin+'/api/storm-accuracy',{signal:AbortSignal.timeout(10000),cache:'no-store'}).then(r=>r.json()),app=a.provisionalHourlyGauge;
 let sourceStatus=null,observed=null,reason=null;
 if(app?.latest?.retryAt>clock()||a.historicalHourlyGauge?.latest?.retryAt>clock()||a.qualityControlledSixHour?.latest?.retryAt>clock())reason='publisher-pause-active';
 else if(!app?.latestReport)reason='awaiting-scheduled-source-capture';
 else try{const r=await fetcher(source,{headers:{Accept:'text/html','User-Agent':'Ridgepop independent audit (ridgepop.com)'},signal:AbortSignal.timeout(12000),redirect:'manual',cache:'no-store'});sourceStatus=r.status;if(r.ok&&/^text\/html(?:;|$)/i.test(r.headers.get('content-type')||''))observed=independentCnrfcPublication(await r.text(),clock());else await r.body?.cancel()}catch{reason='independent-read-failed'}
 const after=await fetcher(origin+'/api/version',{signal:AbortSignal.timeout(10000),cache:'no-store'}).then(r=>r.json()),result=compareCnrfcPublications(app,observed);
 return {...result,checkedAt:new Date(clock()).toISOString(),buildBefore:before.build,buildAfter:after.build,buildStable:before.build===after.build,sourceStatus,...(reason?{reason}:{}),status:before.build===after.build?result.status:'provisional-source-agreement-incomplete'};
}
export async function checkCnrfcArchivePublication({origin='https://ridgepop.com',fetcher=fetch,clock=Date.now}={}){
 const before=await fetcher(origin+'/api/version',{signal:AbortSignal.timeout(10000),cache:'no-store'}).then(r=>r.json()),a=await fetcher(origin+'/api/storm-accuracy',{signal:AbortSignal.timeout(10000),cache:'no-store'}).then(r=>r.json()),app=a.historicalHourlyGauge;
 let sourceStatus=null,observed=null,reason=null,url=app?.latestReport?.source;
 if(app?.latest?.retryAt>clock()||a.provisionalHourlyGauge?.latest?.retryAt>clock()||a.qualityControlledSixHour?.latest?.retryAt>clock())reason='publisher-pause-active';
 else if(!app?.latestReport)reason='awaiting-scheduled-archive-capture';
 else if(typeof url!=='string'||!/^https:\/\/www\.cnrfc\.noaa\.gov\/archive\/\d{4}\/[A-Z][a-z]{2}\/fstpro\/RNOFSTPRO\.\d{8}\.\d{2}z$/.test(url))reason='unqualified-archive-url';
 else try{const r=await fetcher(url,{headers:{Accept:'text/plain','User-Agent':'Ridgepop independent audit (ridgepop.com)'},signal:AbortSignal.timeout(12000),redirect:'manual',cache:'no-store'});sourceStatus=r.status;if(r.ok&&/^text\/plain(?:;|$)/i.test(r.headers.get('content-type')||''))observed=independentCnrfcPublication(await r.text(),clock(),url);else await r.body?.cancel()}catch{reason='independent-archive-read-failed'}
 const after=await fetcher(origin+'/api/version',{signal:AbortSignal.timeout(10000),cache:'no-store'}).then(r=>r.json()),result=compareCnrfcPublications(app,observed),sourceMatched=!!observed&&observed.source===url&&observed.receiptKind===app?.latestReport?.receiptKind;
 return {...result,scope:'Historical archive source representation only; exact original issue and PPH fields, no QC or forecast score, not current observations.',checkedAt:new Date(clock()).toISOString(),buildBefore:before.build,buildAfter:after.build,buildStable:before.build===after.build,source:url,sourceStatus,sourceMatched,...(reason?{reason}:{}),status:before.build===after.build&&sourceMatched&&result.status==='provisional-source-agreement-verified'?'historical-provisional-source-agreement-verified':'historical-provisional-source-agreement-incomplete'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const historical=process.argv.includes('--archive'),result=await (historical?checkCnrfcArchivePublication():checkCnrfcPublication());console.log(JSON.stringify(result));if(result.status!==(historical?'historical-provisional-source-agreement-verified':'provisional-source-agreement-verified'))process.exitCode=1}catch(e){console.error('CNRFC provisional source audit failed:',e.message);process.exitCode=1}}
