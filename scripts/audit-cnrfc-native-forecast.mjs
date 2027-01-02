// Independent native QPF receipt comparison. No production parser or station
// mapping import. A frozen forecast is not an observed outcome or score.
import {pathToFileURL} from 'node:url';
import {readFile,writeFile} from 'node:fs/promises';
const H=3600000,W=6*H;
const airports={KRNO:[39.50776,-119.76819,4403],KSAC:[38.50674,-121.49597,16],KSUU:[38.26667,-121.95,62],KVCB:[38.37755,-121.95853,105]};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const minPause={401:30*60000,403:30*60000,429:H,451:6*H};
const official=url=>/^https:\/\/api\.weather\.gov\/(?:points\/|gridpoints\/)/.test(url);
function refusal(status,header,at){
 if(!minPause[status])return null;
 const p=/^\d+$/.test(header||'')?at+Number(header)*1000:Date.parse(header||'');
 return {httpStatus:status,checkedAt:at,retryAt:Math.max(at+minPause[status],finite(p)?p:0)};
}
export function validNativePause(p){return p&&Object.hasOwn(minPause,p.httpStatus)&&finite(p.checkedAt)&&finite(p.retryAt)&&p.retryAt>=p.checkedAt+minPause[p.httpStatus]}
export async function loadNativePause(path){
 if(!path)return {independentPause:null};
 try{const p=JSON.parse(await readFile(path,'utf8'));return validNativePause(p)?{independentPause:p}:{pauseUnverified:true}}catch(e){return e?.code==='ENOENT'?{independentPause:null}:{pauseUnverified:true}}
}
const scale={'wmoUnit:mm':1/25.4,'wmoUnit:m':1000/25.4,'wmoUnit:in':1};
const lead=x=>x>=24*H&&x<48*H?24:x>=12*H&&x<24*H?12:x>=6*H&&x<12*H?6:x>0&&x<6*H?0:null;
function interval(x){
 if(typeof x?.validTime!=='string'||!(x.value===null||finite(x.value)&&x.value>=0))return null;
 const m=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\/P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(x.validTime);
 if(!m)return null;const s=Date.parse(m[1]),len=(Number(m[2]||0)*24+Number(m[3]||0))*H+Number(m[4]||0)*60000+Number(m[5]||0)*1000;
 return finite(s)&&len>0?{s,e:s+len,value:x.value}:null;
}
export function compareNativeForecasts(station,receipts,point,grid,now=Date.now()){
 const a=airports[station],p=point?.properties,g=grid?.properties,geom=point?.geometry;
 const id=p?.gridId+'/'+p?.gridX+','+p?.gridY,uri='https://api.weather.gov/gridpoints/'+id,issue=Date.parse(g?.updateTime),q=g?.quantitativePrecipitation,e=g?.elevation;
 const elevation=e?.unitCode==='wmoUnit:m'?e.value/.3048:e?.unitCode==='wmoUnit:ft'?e.value:NaN;
 const invalid=reason=>({status:'native-forecast-agreement-incomplete',station,reason,matched:0,total:receipts.length});
 if(!a||geom?.type!=='Point'||!Array.isArray(geom.coordinates)||geom.coordinates.length!==2||!geom.coordinates.every(finite)||Math.abs(geom.coordinates[0]-a[1])>.0002||Math.abs(geom.coordinates[1]-a[0])>.0002||! /^(REV|STO|MTR)\/\d{1,3},\d{1,3}$/.test(id)||p.forecastGridData!==uri||g?.gridId!==p.gridId||g.gridX!==p.gridX||g.gridY!==p.gridY||!finite(issue)||issue>now||!finite(elevation)||Math.abs(elevation-a[2])>300||!finite(scale[q?.uom])||!Array.isArray(q?.values)||!q.values.length||q.values.length>1500)return invalid('point-grid-metadata');
 const parsed=q.values.map(interval);if(parsed.some(x=>!x))return invalid('raw-interval-unqualified');
 const unique=Array.from(new Map(parsed.map(v=>[JSON.stringify(v),v])).values());
 const checks=receipts.map(r=>{
  let state='matched-raw-forecast';
  if(r.issued!==issue)state='different-source-issue';
  else if(r.state!=='frozen'||r.rawEvidenceAvailable!==true||r.scoreEligible!==false||r.station!==station||r.lat!==a[0]||r.lon!==a[1]||r.gridId!==id||r.source!==uri||r.elevationFt!==Math.round(elevation)||!finite(r.captured)||r.captured>now||r.issued>r.captured||r.captured>=r.start||r.end-r.start!==W||r.end%W!==0||r.lead!==lead(r.start-r.captured)||r.lead===null)state='receipt-unqualified';
  else{
   const overlaps=unique.filter(v=>v.s<r.end&&v.e>r.start);
   if(overlaps.length!==1||overlaps[0].s!==r.start||overlaps[0].e!==r.end||!finite(overlaps[0].value))state='source-window-unverified';
   else if(r.rawUnit!==q.uom||r.rawAmount!==overlaps[0].value||r.amountIn!==Math.round(overlaps[0].value*scale[q.uom]*1000)/1000)state='raw-amount-mismatch';
  }
  return {start:r.start,end:r.end,lead:r.lead,issued:r.issued,state};
 });
 const matched=checks.filter(c=>c.state==='matched-raw-forecast').length;
 return {status:matched&&matched===checks.length?'native-forecast-representation-agreement':'native-forecast-agreement-incomplete',station,matched,total:checks.length,sourceIssue:issue,gridId:id,checks};
}
// One most-recent station only, a point and grid read plus one explicit
// alternate representation when the valid direct issue is older than the
// captured issue. No blind retry,
// no browsing alternate hosts after refusal, no claim of all-station coverage.
export async function checkNativeForecast({origin='https://ridgepop.com',fetcher=fetch,clock=Date.now,independentPause=null,pauseUnverified=false,evidenceSink}={}){
 let accessBlocked=null,sourceReads=0,receipt=null,representationReads=[];
 const read=async (url,format='geojson')=>{const isOfficial=official(url);if(isOfficial)sourceReads++;const r=await fetcher(url,{headers:{Accept:format==='jsonld'?'application/ld+json':'application/geo+json, application/json','User-Agent':'Ridgepop independent audit (ridgepop.com)'},cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(12000)});if(!r.ok){if(isOfficial)accessBlocked=refusal(r.status,r.headers.get('Retry-After'),clock());await r.body?.cancel();throw Error('HTTP '+r.status)}const data=await r.json();if(format==='jsonld'){if(!/^application\/ld\+json(?:\s*;|$)/i.test(r.headers.get('content-type')||'')||!data||typeof data!=='object'||Array.isArray(data)||!Object.hasOwn(data,'@context'))throw Error('alternate representation unverified');return data.properties?data:{properties:data}}return data};
 const b=await read(origin+'/api/version'),d=await read(origin+'/api/storm-accuracy'),app=d.qualityControlledSixHour;
 const all=Array.isArray(app?.forecastEvidence)?app.forecastEvidence:[],checks=app?.forecastChecks||[];
 const now=clock(),latest=checks.filter(c=>Object.hasOwn(airports,c?.station)&&finite(c.checked)&&c.checked<=now).sort((a,b)=>b.checked-a.checked)[0];
 // A failure or missed latest station capture cannot turn a previous
 // station's successful raw receipt into today's scheduled audit pass.
 const latestCurrent=!!latest&&now-latest.checked<=90*60000;
 const candidates=latestCurrent&&['frozen','grid-disputed'].includes(latest.state)?all.filter(r=>r.state==='frozen'&&r.rawEvidenceAvailable===true&&r.start>now&&r.station===latest.station&&r.issued===latest.issued).sort((a,b)=>b.captured-a.captured):[];
 const chosen=candidates[0],pause=Math.max(0,validNativePause(independentPause)?independentPause.retryAt:0,...checks.map(x=>x.retryAt||0));
 let result={status:'native-forecast-agreement-incomplete',reason:!latest?'awaiting-scheduled-station-check':!latestCurrent?'latest-station-check-expired':!['frozen','grid-disputed'].includes(latest.state)?'latest-station-capture-unqualified':'awaiting-raw-frozen-forecast',matched:0,total:0};
 if(pauseUnverified||independentPause&&!validNativePause(independentPause))result.reason='publisher-pause-unverified';
 else if(pause>clock())result.reason='publisher-pause-active';
 else if(chosen){const selected=all.filter(r=>r.station===chosen.station&&r.issued===chosen.issued&&r.start>clock());try{
  const [lat,lon]=airports[chosen.station],point=await read('https://api.weather.gov/points/'+lat.toFixed(4)+','+lon.toFixed(4));
  const uri=point?.properties?.forecastGridData;
  if(typeof uri!=='string'||!/^https:\/\/api\.weather\.gov\/gridpoints\/(REV|STO|MTR)\/\d{1,3},\d{1,3}$/.test(uri))throw Error('point mapping unqualified');
  let grid=await read(uri),comparedAt=clock();result=compareNativeForecasts(chosen.station,selected,point,grid,comparedAt);
  representationReads.push({format:'geojson',issue:result.sourceIssue??null,state:result.status});
  if(result.gridId===chosen.gridId&&finite(result.sourceIssue)&&result.sourceIssue<chosen.issued){
   try{
    const alternate=await read(uri,'jsonld'),at=clock(),alternateResult=compareNativeForecasts(chosen.station,selected,point,alternate,at);
    const h=g=>g?.properties?.elevation?.unitCode==='wmoUnit:m'?Math.round(g.properties.elevation.value/.3048):g?.properties?.elevation?.unitCode==='wmoUnit:ft'?Math.round(g.properties.elevation.value):null;
    const accept=alternateResult.gridId===result.gridId&&h(alternate)===h(grid)&&h(grid)===chosen.elevationFt&&finite(alternateResult.sourceIssue)&&alternateResult.sourceIssue>result.sourceIssue;
    representationReads.push({format:'jsonld',issue:alternateResult.sourceIssue??null,state:accept?'newer-exact-issue-selected':'unresolved'});
    if(accept){grid=alternate;comparedAt=at;result=alternateResult}
   }catch(e){representationReads.push({format:'jsonld',issue:null,state:accessBlocked?'access-refused':'unverified'});if(accessBlocked)throw e}
  }
  // Preserve only exact public forecast evidence required for replay. No
  // user/device records, secrets, or unrelated grid fields.
  const p=point.properties,g=grid.properties;
  if(Array.isArray(g?.quantitativePrecipitation?.values)&&g.quantitativePrecipitation.values.length<=1500)receipt={station:chosen.station,comparedAt,appReceipts:selected,point:{geometry:point.geometry,properties:{gridId:p.gridId,gridX:p.gridX,gridY:p.gridY,forecastGridData:p.forecastGridData}},grid:{properties:{gridId:g.gridId,gridX:g.gridX,gridY:g.gridY,updateTime:g.updateTime,elevation:g.elevation,quantitativePrecipitation:g.quantitativePrecipitation}}};
 }catch(e){result={...result,station:chosen.station,total:selected.length,reason:String(e.message).slice(0,120)}}}
 const after=await read(origin+'/api/version'),buildStable=typeof b.build==='string'&&b.build===after.build;
 const output={...result,latestStationCheck:latest?{station:latest.station,state:latest.state,checked:latest.checked,issued:latest.issued??null}:null,sourceReads,representationReads,...(accessBlocked?{accessBlocked}:{}),...(pause>clock()?{retryAt:pause}:{}),status:buildStable?result.status:'native-forecast-agreement-incomplete',buildBefore:b.build,buildAfter:after.build,buildStable,checkedAt:new Date(clock()).toISOString(),scope:'Latest observed scheduled station check, exact same-issue still-future native QPF representation only; not observations, complete coverage or forecast skill.'};
 if(evidenceSink)await evidenceSink({evidenceKind:receipt?'live-public-source-read':sourceReads?'live-source-attempt':'app-only-no-source-request',result:output,receipt});
 return output;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const arg=k=>process.argv.includes(k)?process.argv[process.argv.indexOf(k)+1]:null;
 const replay=arg('--replay'),pauseFile=arg('--pause-file'),evidenceFile=arg('--evidence-file');
 if(replay){const saved=JSON.parse(await readFile(replay,'utf8')),r=saved.receipt;
  const result=r?compareNativeForecasts(r.station,r.appReceipts,r.point,r.grid,r.comparedAt):{status:'native-forecast-agreement-incomplete',reason:'no-saved-source-receipt'};
  console.log(JSON.stringify({...result,evidenceKind:'saved-source-replay',originalBuild:saved.result?.buildBefore}));
  if(result.status!=='native-forecast-representation-agreement'||saved.result?.buildStable!==true)process.exitCode=1;
 }else{
  const pause=await loadNativePause(pauseFile),r=await checkNativeForecast({...pause,...(evidenceFile?{evidenceSink:x=>writeFile(evidenceFile,JSON.stringify(x,null,2)+'\n')}: {})});
  if(pauseFile&&validNativePause(r.accessBlocked))await writeFile(pauseFile,JSON.stringify(r.accessBlocked)+'\n');
  console.log(JSON.stringify(r));if(r.status!=='native-forecast-representation-agreement')process.exitCode=1;
 }
}
