// Independent reader for the NOAA CNRFC HYDRSA publication.
// This intentionally does not import production parsers, forecast values,
// or station matching logic. A published QC cell is not a forecast score.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const QUALITY_SOURCE='https://www.cnrfc.noaa.gov/awipsProducts/RNOHYDRSA.php';
const H=3600000;
const expected=['KEDU','KRNO','KSAC','KSUU','KTRK','KTVL','KVCB'];
// Only aliases with independently observed identity and registry elevation.
// The absent airports are deliberately not assigned nearby stations.
const identities={
 KRNO:['RENO AIRPORT',4403],
 KSAC:['SACRAMENTO EXECUTIVE AIRP',16],
 KSUU:['TRAVIS AFB',62],
 KVCB:['VACAVILLE(ASOS)',105]
};
const months='JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');
const fail=reason=>({status:'quality-source-unqualified',reason,rows:[]});
function utc(y,m,d,h,min=0){
 const value=Date.UTC(y,m-1,d,h,min);
 const t=new Date(value);
 return t.getUTCFullYear()===y&&t.getUTCMonth()===m-1&&t.getUTCDate()===d&&t.getUTCHours()===h&&t.getUTCMinutes()===min?value:NaN;
}
function only(lines,re){
 const matches=lines.map(l=>re.exec(l.trim())).filter(Boolean);
 return matches.length===1?matches[0]:null;
}
function cell(v){
 if(v==='+')return {state:'missing',amountIn:null,nonEstimated:false};
 if(!/^\d{1,2}\.\d{2}E?$/.test(v))return null;
 const estimated=v.endsWith('E'),amountIn=Number(estimated?v.slice(0,-1):v);
 return {state:estimated?'estimated':amountIn===0?'no-measurable-precipitation':'reported',amountIn,nonEstimated:!estimated};
}
export function independentSixHourPublication(html,now=Date.now()){
 if(typeof html!=='string'||html.length>1000000||!Number.isFinite(now))return fail('body-or-clock');
 const products=[...html.matchAll(/<pre(?:\s[^>]*)?>([\s\S]*?)<\/pre>/gi)]
 .map(x=>x[1].replace(/\r/g,''))
 .filter(x=>/^\s*SXUS56 KRSA \d{6}\s*\n\s*HYDRSA\s*$/m.test(x));
 if(products.length!==1)return fail('product-identity');
 const lines=products[0].split('\n');
 if(!only(lines,/^QUALITY CONTROLLED PRECIPITATION SUMMARY$/)||
 !only(lines,/^TIMES ARE IN UTC$/)||!only(lines,/^PRECIP IN INCHES$/)||
 !only(lines,/^0\.00\s*=\s*NO MEASURABLE AMOUNT$/)||
 !only(lines,/^E\s*=\s*AMOUNT ESTIMATED$/)||!only(lines,/^\+\s*=\s*MISSING \(NO DATA AVAILABLE\)$/))return fail('publication-metadata');
 const valid=only(lines,/^QC PRECIPITATION ACCUMULATION ENDING (\d{2})\/(\d{2})\/(\d{4}) AT 1200 UTC$/);
 const wmo=only(lines,/^SXUS56 KRSA (\d{2})(\d{2})(\d{2})$/);
 const local=only(lines,/^(\d{1,4}) (AM|PM) (PST|PDT) (SUN|MON|TUE|WED|THU|FRI|SAT) ([A-Z]{3}) (\d{2}) (\d{4})$/);
 const header=only(lines,/^\.BR RSA (\d{2})(\d{2}) Z DH18\/PPQ\/DRH\+6\/PPQ\/DRH\+12\/PPQ\/DRH\+18\/PPQ\/PPD$/);
 if(!valid||!wmo||!local||!header)return fail('exact-clock-and-window-metadata');
 const end=utc(+valid[3],+valid[1],+valid[2],12),prior=new Date(end-24*H);
 if(!Number.isFinite(end)||prior.getUTCMonth()+1!==+header[1]||prior.getUTCDate()!==+header[2])return fail('window-date-conflict');
 const d=new Date(end),issue=utc(d.getUTCFullYear(),d.getUTCMonth()+1,+wmo[1],+wmo[2],+wmo[3]);
 const minute=+local[1]%100,hour=Math.floor(+local[1]/100),month=months.indexOf(local[5])+1;
 if(hour<1||hour>12||minute>59||!month)return fail('local-clock');
 const localDate=utc(+local[7],month,+local[6],hour%12+(local[2]==='PM'?12:0),minute);
 const localIssue=localDate+(local[3]==='PST'?8:7)*H;
 if(!Number.isFinite(issue)||issue!==localIssue||issue<end||issue>end+12*H||
 issue>now+60000||now-issue>36*H)return fail('publication-clock-conflict-or-stale');
 if(['SUN','MON','TUE','WED','THU','FRI','SAT'][new Date(localDate).getUTCDay()]!==local[4])return fail('weekday-conflict');
 const rows=[],omissions=[];
 for(const station of expected){
  const id=station.slice(1),idMatch=new RegExp('^'+id+'\\s*:');
  const found=lines.map(x=>x.trim()).filter(l=>idMatch.test(l));
  const identity=identities[station];
  if(!identity||found.length!==1){omissions.push({station,reason:!identity?(found.length?'identity-not-qualified':'not-listed'):found.length?'duplicate-station':'not-listed'});continue}
  const m=/^[A-Z0-9]+\s*:\s*(.*?)\s+Z\(\s*(-?\d+)\s*\)\s*:\s*(.*)$/.exec(found[0]);
  if(!m||m[1]!==identity[0]||Math.abs(+m[2]-identity[1])>100){omissions.push({station,reason:'identity-mismatch'});continue}
  const parts=m[3].split('/').map(x=>cell(x.trim()));
  if(parts.length!==5||parts.some(x=>!x)){omissions.push({station,reason:'invalid-precipitation-cells'});continue}
  const intervals=parts.slice(0,4).map((p,i)=>({...p,start:end-(4-i)*6*H,end:end-(3-i)*6*H,scoreEligible:false}));
  rows.push({station,publisherElevationFt:+m[2],intervals,daily:{...parts[4],start:end-24*H,end,scoreEligible:false}});
 }
 const cells=rows.flatMap(r=>r.intervals);
 return {status:rows.length?'quality-source-representation-read':'quality-source-unqualified',
  scope:'Publisher HYDRSA six-hour liquid precipitation listing only; not pavement, snow, current road condition, independently measured precipitation or forecast skill.',
  source:QUALITY_SOURCE,issued:issue,validEnd:end,stationTotal:expected.length,stationQualified:rows.length,
  intervalTotal:expected.length*4,intervalQualified:cells.filter(x=>x.nonEstimated).length,
  estimated:cells.filter(x=>x.state==='estimated').length,missing:cells.filter(x=>x.state==='missing').length,
  rows,omissions};
}
// Reconcile exact same-issue source representation without qualifying any
// estimated/missing cells or absent stations as observations. An app can
// represent a partial official inventory accurately while coverage remains partial.
export function compareSixHourReceipts(app,source){
 const matched=[],unmatched=[];
 if(!app||!source||source.status!=='quality-source-representation-read')return {status:'quality-source-agreement-incomplete',matched,unmatched,sourceCoverageComplete:false,reason:'source-or-app-unavailable'};
 for(const s of source.rows){
  const candidates=Array.isArray(app.rows)?app.rows.filter(x=>x?.station===s.station):[];
  const a=candidates.length===1?candidates[0]:null;
  for(const e of s.intervals){
   const cells=Array.isArray(a?.intervals)?a.intervals.filter(x=>x?.start===e.start&&x?.end===e.end):[];
   const c=cells[0];
   const ok=cells.length===1&&a.publisherElevationFt===s.publisherElevationFt&&c.state===e.state&&c.amountIn===e.amountIn&&c.nonEstimated===e.nonEstimated&&c.scoreEligible===false;
   (ok?matched:unmatched).push({station:s.station,start:e.start,end:e.end,state:e.state});
  }
 }
 const sameIssue=app.source===QUALITY_SOURCE&&app.issued===source.issued&&app.validEnd===source.validEnd;
 const exactRows=Array.isArray(app.rows)&&app.rows.length===source.rows.length&&app.rows.every(a=>a&&source.rows.some(s=>s.station===a.station)&&Array.isArray(a.intervals)&&a.intervals.length===4);
 const sourceCoverageComplete=source.stationQualified===source.stationTotal&&source.intervalQualified===source.intervalTotal;
 const represented=source.rows.length*4;
 return {status:sameIssue&&exactRows&&matched.length===represented&&!unmatched.length?'quality-source-representation-agreement':'quality-source-agreement-incomplete',
 sameIssue,matched,unmatched,represented,sourceCoverageComplete,sourceStationQualified:source.stationQualified,sourceStationTotal:source.stationTotal,sourceNonEstimated:source.intervalQualified};
}
// One independent public read only; skip while any of the three CNRFC
// products is paused. Verify the exact build and retained same-issue receipt.
export async function checkCnrfcSixHour({origin='https://ridgepop.com',fetcher=fetch,clock=Date.now}={}){
 const read=async path=>{const r=await fetcher(origin+path,{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('App HTTP '+r.status);return r.json()};
 const b=await read('/api/version'),d=await read('/api/storm-accuracy'),app=d.qualityControlledSixHour;
 let source=null,sourceStatus=null,reason=null;
 const pause=Math.max(0,...[app,d.provisionalHourlyGauge,d.historicalHourlyGauge].map(g=>g?.latest?.retryAt||0));
 if(pause>clock())reason='publisher-pause-active';else if(!app?.latestReport)reason='awaiting-scheduled-quality-capture';
 else try{const r=await fetcher(QUALITY_SOURCE,{headers:{Accept:'text/html','User-Agent':'Ridgepop independent audit (ridgepop.com)'},cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(12000)});sourceStatus=r.status;if(r.ok&&/^text\/html(?:;|$)/i.test(r.headers.get('content-type')||''))source=independentSixHourPublication(await r.text(),clock());else await r.body?.cancel()}catch{reason='independent-read-failed'}
 const after=await read('/api/version'),buildStable=typeof b.build==='string'&&b.build===after.build;
 const agreement=compareSixHourReceipts(app?.latestReport,source),noScores=Array.isArray(app?.records)&&app.records.every(r=>r.scoreEligible===false);
 return {...agreement,scope:'Exact same-issue six-hour QC publication representation only; partial source coverage does not verify all airports, physical observations or forecast skill.',checkedAt:new Date(clock()).toISOString(),buildBefore:b.build,buildAfter:after.build,buildStable,sourceStatus,noScores,...(reason?{reason}:{}),state:app?.state||'not-deployed',frozenForecasts:app?.frozenForecasts??null,pairedWindows:app?.distinctMatchedWindows??null,status:buildStable&&noScores?agreement.status:'quality-source-agreement-incomplete'};
}
// Offline source receipt for reproducible independent replay. Do not fetch
// a second publisher copy during a shared pause, or call this a live read.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.includes('--live')){const result=await checkCnrfcSixHour();console.log(JSON.stringify(result));if(result.status!=='quality-source-representation-agreement')process.exitCode=1;}else{
 const [path,asOf]=process.argv.slice(2);
 if(!path||!asOf)throw Error('Usage: node scripts/audit-cnrfc-six-hour-source.mjs saved-publisher.html observation-time-ISO');
 const source=independentSixHourPublication(await readFile(path,'utf8'),Date.parse(asOf));
 console.log(JSON.stringify({...source,evidenceKind:'saved-source-replay'}));
 if(source.status!=='quality-source-representation-read')process.exitCode=1;
 }
}
