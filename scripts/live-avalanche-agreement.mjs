import {pathToFileURL} from 'node:url';
import {forecastPoints} from '../worker/forecast-history.js';
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independent audit of the official regional map-layer record and the app's
// exact forecast-point membership. No Worker geometry or rating parser used.
const SAC='https://api.avalanche.org/v2/public/products/map-layer/SAC';
const zoneId=2458,zone='Central Sierra Nevada',center='Sierra Avalanche Center';
const bands=['base','mid','upper'],points=bands.flatMap(forecastPoints);
const epoch=x=>{
 if(typeof x!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(x))return NaN;
 const local=Date.parse(x.slice(0,19)+'Z');
 return Number.isFinite(local)&&new Date(local).toISOString().slice(0,19)===x.slice(0,19)?Date.parse(x):NaN;
};
const iso=x=>Number.isFinite(x)?new Date(x).toISOString():null;
const validCoordinate=q=>Array.isArray(q)&&q.length===2&&Number.isFinite(q[0])&&Number.isFinite(q[1])&&Math.abs(q[0])<=180&&Math.abs(q[1])<=90;
function independentPolygons(g){
 const polygons=g?.type==='MultiPolygon'?g.coordinates:g?.type==='Polygon'?[g.coordinates]:null;
 if(!Array.isArray(polygons)||!polygons.length||polygons.length>128)return null;
 let n=0;
 for(const p of polygons){
  if(!Array.isArray(p)||!p.length||p.length>128)return null;
  for(const r of p){
   if(!Array.isArray(r)||r.length<4||(n+=r.length)>60000||!r.every(validCoordinate)||r[0][0]!==r.at(-1)[0]||r[0][1]!==r.at(-1)[1])return null;
   let area=0;for(let j=1;j<r.length;j++)area+=(r[j-1][0]-r[0][0])*(r[j][1]-r[0][1])-(r[j][0]-r[0][0])*(r[j-1][1]-r[0][1]);
   if(!Number.isFinite(area)||Math.abs(area)<1e-12)return null;
  }
 }
 return polygons;
}
// Independent winding-angle classification instead of the Worker's ray
// crossing. Project onto each segment to identify uncertain boundaries.
function ringContains(r,lon,lat){
 let angle=0;
 for(let i=0;i<r.length-1;i++){
  const [x,y]=r[i],[xx,yy]=r[i+1],ax=x-lon,ay=y-lat,bx=xx-lon,by=yy-lat,dx=xx-x,dy=yy-y;
  const len=dx*dx+dy*dy,t=len?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/len)):0;
  if(Math.hypot(ax+t*dx,ay+t*dy)<=1e-10)return 'boundary-unverified';
  angle+=Math.atan2(ax*by-ay*bx,ax*bx+ay*by);
 }
 return Math.abs(angle)>Math.PI?'inside':'outside';
}
function membership(polygons,p){
 const states=polygons.map(rings=>rings.map(r=>ringContains(r,p.lon,p.lat)));
 if(states.some(g=>g.includes('boundary-unverified')))return 'boundary-unverified';
 return states.some(g=>g[0]==='inside'&&g.slice(1).every(s=>s==='outside'))?'inside':'outside';
}
export function independentRegionalListing(raw,now=Date.now()){
 if(raw?.type!=='FeatureCollection'||!Array.isArray(raw.features)||raw.features.length>64)return null;
 const rows=raw.features.filter(f=>f?.id===zoneId||f?.properties?.name===zone);
 if(rows.length!==1)return null;
 const f=rows[0],p=f.properties;
 if(f.type!=='Feature'||f.id!==zoneId||p?.center_id!=='SAC'||p.center!==center||p.name!==zone||p.timezone!=='America/Los_Angeles')return null;
 const polygons=independentPolygons(f.geometry);if(!polygons)return null;
 const targets=points.map(t=>({id:t.id,band:t.band,lat:t.lat,lon:t.lon,state:membership(polygons,t)}));
 const rank=p.danger_level,name=String(p.danger||'').trim().toLowerCase(),rankNames={1:'low',2:'moderate',3:'considerable',4:'high',5:'extreme'},publishedLevel=Number.isInteger(rank)&&rankNames[rank]===name?rank:null;
 const from=epoch(p.start_date),to=epoch(p.end_date);
 let state=rank===-1&&['no rating','no danger'].includes(name)?'no-rating':publishedLevel===null?'unverified':!(from<to)||to-from>36*3600000?'clock-unverified':from>now?'not-yet-current':to<=now?'expired':'current';
 const rating={state,level:state==='current'?publishedLevel:null,publishedLevel,issuedAt:iso(from),expiresAt:iso(to)};
 const w=p.warning,ws=epoch(w?.start_date),we=epoch(w?.end_date),product=typeof w?.product==='string'?w.product.trim().toLowerCase():null;
 const warning=product&&/^(?:avalanche )?(?:warning|watch|advisory)$/.test(product)&&ws<we&&we-ws<=7*86400000?
  {state:ws>now?'not-yet-current':we<=now?'expired':'active',product,startsAt:iso(ws),expiresAt:iso(we)}:
  {state:w?.product===null&&rating.state==='current'&&w.start_date==null&&w.end_date==null?'not-listed':'unverified',product:null,startsAt:null,expiresAt:null};
 return {targets,rating,warning,zoneId,zone,center};
}
const fields=['state','level','publishedLevel','issuedAt','expiresAt'];
const warningFields=['state','product','startsAt','expiresAt'];
const fresh=(t,now)=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=now+60000&&now-Date.parse(t)<=15*60000;
export function compareRegionalAvalanche(raw,app,now=Date.now()){
 const expected=independentRegionalListing(raw,now);
 const scope='Exact official regional listing, timestamped danger/warning fields and location membership only; no slope, resort patrol, road or NWS CAP clearance.';
 const base={scope,checkedAt:iso(now),source:SAC,sourceListing:expected?'verified':'unverified',sourceRating:expected?.rating??null,sourceWarning:expected?.warning??null,inside:expected?.targets.filter(x=>x.state==='inside').length??null,total:18,sourceTargets:expected?.targets??[],appListing:app?.avalancheCenter?.listing??'missing'};
 if(!expected)return {...base,status:'regional-listing-incomplete',reason:'Official source listing unverified',matched:0,currentRatingVerified:false};
 const a=app?.avalancheCenter;
 if(!a||!fresh(app.retrievedAt,now)||!fresh(a.checkedAt,now)||a.source!==SAC||a.zoneId!==zoneId||a.zone!==zone||a.center!==center||a.listing!=='verified'||!Array.isArray(a.targets))return {...base,status:'regional-listing-incomplete',reason:'App regional listing missing, stale or unverified',matched:0,currentRatingVerified:false};
 const targetMatches=expected.targets.filter(t=>{const rows=a.targets.filter(x=>x.id===t.id&&x.band===t.band);return rows.length===1&&rows[0].lat===t.lat&&rows[0].lon===t.lon&&rows[0].state===t.state});
 const ratings=fields.every(k=>a.rating?.[k]===expected.rating[k]),warnings=warningFields.every(k=>a.warning?.[k]===expected.warning[k]);
 const match=targetMatches.length===18&&a.targets.length===18&&ratings&&warnings;
 return {...base,status:match?'regional-listing-agreement-verified':'regional-listing-incomplete',matched:targetMatches.length,ratingsMatch:ratings,warningsMatch:warnings,currentRatingVerified:match&&expected.rating.state==='current',activeRegionalWarningVerified:match&&expected.warning.state==='active'};
}
async function auditRead(fetcher,url){
 try{
  const r=await fetcher(url,{cache:'no-store',headers:{Accept:'application/geo+json, application/json','User-Agent':'Ridgepop source audit/1.0 (https://ridgepop.com)'},signal:AbortSignal.timeout(25000)});
  const receipt={url,status:r.status,responseDate:r.headers.get('date'),contentType:r.headers.get('content-type'),age:r.headers.get('age')};
  if(!r.ok)return {receipt,data:null};
  const reader=r.body.getReader(),chunks=[];let bytes=0;
  for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>6_000_000){await reader.cancel();return {receipt:{...receipt,state:'body-limit'},data:null}}chunks.push(value)}
  try{return {receipt,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))}}catch{return {receipt:{...receipt,state:'parse-failure'},data:null}}
 }catch{return {receipt:{url,state:'transport-failure'},data:null}}
}
export async function checkLiveRegionalAvalanche({fetcher=fetch,origin=PUBLIC_ORIGIN,clock=Date.now,sourceOnly=false}={}){
 const [s,a]=await Promise.all([auditRead(fetcher,SAC),sourceOnly?null:auditRead(fetcher,origin+'/api/storm-brief')]),now=clock();
 if(sourceOnly){
  const listing=independentRegionalListing(s.data,now);
  return {status:listing?'publisher-listing-observed':'source-unverified',scope:'Read-only source listing; not production agreement.',checkedAt:iso(now),sourceReceipt:s.receipt,listing};
 }
 return {...compareRegionalAvalanche(s.data,a?.data,now),sourceReceipt:s.receipt,appReceipt:a?.receipt};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const result=await checkLiveRegionalAvalanche({sourceOnly:process.argv.includes('--source-only')});console.log(JSON.stringify(result));if(result.status!=='regional-listing-agreement-verified'&&result.status!=='publisher-listing-observed')process.exitCode=1}
 catch{console.error('Regional avalanche comparison unavailable');process.exitCode=1}
}
