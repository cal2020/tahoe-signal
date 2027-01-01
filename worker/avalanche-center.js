// Official regional backcountry danger listing, not an NWS CAP bulletin,
// resort patrol report, road closure, individual slope or measured snowfall.
const regionalAvalancheSource='https://api.avalanche.org/v2/public/products/map-layer/SAC';
const regionalAvalancheForecast='https://www.sierraavalanchecenter.org/forecasts/avalanche/central-sierra-nevada';
const regionalAvalancheZone={id:2458,center:'Sierra Avalanche Center',name:'Central Sierra Nevada',timezone:'America/Los_Angeles'};
const regionalDangerNames=['','low','moderate','considerable','high','extreme'];
const avalancheISO=n=>Number.isFinite(n)?new Date(n).toISOString():null;
// Do not infer a timezone from a local string. The API provides the center's
// timezone but its sample naive timestamps do not establish their offset.
function avalancheTime(raw){
 if(typeof raw!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(raw))return NaN;
 const local=raw.slice(0,19),calendar=Date.parse(local+'Z'),time=Date.parse(raw);
 if(!Number.isFinite(calendar)||new Date(calendar).toISOString().slice(0,19)!==local)return NaN;
 return time;
}
const avalanchePair=v=>Array.isArray(v)&&v.length===2&&Number.isFinite(v[0])&&Number.isFinite(v[1])&&Math.abs(v[0])<=180&&Math.abs(v[1])<=90;
function avalanchePolygons(g){
 const p=g?.type==='Polygon'?[g.coordinates]:g?.type==='MultiPolygon'?g.coordinates:null;
 if(!Array.isArray(p)||!p.length||p.length>128)return null;
 let total=0;
 for(const polygon of p){
  if(!Array.isArray(polygon)||!polygon.length||polygon.length>128)return null;
  for(const ring of polygon){
   if(!Array.isArray(ring)||ring.length<4||(total+=ring.length)>60000||!ring.every(avalanchePair)||ring[0][0]!==ring.at(-1)[0]||ring[0][1]!==ring.at(-1)[1])return null;
   // Reject degenerate rings; source coordinates must be usable geometry.
   let area=0;for(let i=1;i<ring.length;i++)area+=(ring[i-1][0]-ring[0][0])*(ring[i][1]-ring[0][1])-(ring[i][0]-ring[0][0])*(ring[i-1][1]-ring[0][1]);
   if(!Number.isFinite(area)||Math.abs(area)<1e-12)return null;
  }
 }
 return p;
}
// Ray crossing with explicit boundary uncertainty. Interior holes are not
// members, and a point on a boundary is never silently classified as inside.
function avalancheRing(ring,x,y){
 let inside=false;
 for(let i=1;i<ring.length;i++){
  const [a,b]=ring[i-1],[c,d]=ring[i],dx=c-a,dy=d-b;
  const cross=(x-a)*dy-(y-b)*dx;
  if(Math.abs(cross)<=1e-10*Math.max(Math.hypot(dx,dy),1e-6)&&x>=Math.min(a,c)-1e-10&&x<=Math.max(a,c)+1e-10&&y>=Math.min(b,d)-1e-10&&y<=Math.max(b,d)+1e-10)return 'boundary-unverified';
  if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)inside=!inside;
 }
 return inside?'inside':'outside';
}
function avalancheMembership(polygons,x,y){
 if(!avalanchePair([x,y]))return 'unverified';
 let inside=false;
 for(const rings of polygons){
  const results=rings.map(r=>avalancheRing(r,x,y));
  if(results.includes('boundary-unverified'))return 'boundary-unverified';
  if(results[0]==='inside'&&results.slice(1).every(r=>r==='outside'))inside=true;
 }
 return inside?'inside':'outside';
}
function avalancheTargetRows(points,polygons){
 return points.slice(0,18).map(p=>({id:p.id,band:p.band,lat:p.lat,lon:p.lon,state:polygons?avalancheMembership(polygons,p.lon,p.lat):'unverified'}));
}
function avalancheDanger(p,now){
 const label=typeof p.danger==='string'?p.danger.trim().toLowerCase():'',level=p.danger_level;
 const published=Number.isInteger(level)&&level>=1&&level<=5&&label===regionalDangerNames[level]?level:null;
 const start=avalancheTime(p.start_date),end=avalancheTime(p.end_date);
 const base={level:null,publishedLevel:published,issuedAt:avalancheISO(start),expiresAt:avalancheISO(end)};
 if(level===-1&&(label==='no rating'||label==='no danger'))return {...base,state:'no-rating'};
 if(!published)return {...base,state:'unverified'};
 if(!(start<end)||end-start>36*3600000)return {...base,state:'clock-unverified'};
 if(start>now)return {...base,state:'not-yet-current'};
 if(end<=now)return {...base,state:'expired'};
 return {...base,state:'current',level:published};
}
function avalancheWarning(p,rating,now){
 const w=p.warning,base={state:'unverified',product:null,startsAt:null,expiresAt:null};
 if(!w||typeof w!=='object'||!Object.hasOwn(w,'product'))return base;
 // A null map-layer warning on an unrated or expired forecast cannot
 // establish an all-clear, nor can the source establish local closures.
 if(w.product===null)return rating.state==='current'&&w.start_date==null&&w.end_date==null?{...base,state:'not-listed'}:base;
 const label=typeof w.product==='string'?w.product.trim().toLowerCase():'';
 const product=/^(?:avalanche )?(?:warning|watch|advisory)$/.test(label)?label:null;
 const start=avalancheTime(w.start_date),end=avalancheTime(w.end_date);
 if(!product||!(start<end)||end-start>7*86400000)return base;
 return {product,startsAt:avalancheISO(start),expiresAt:avalancheISO(end),state:start>now?'not-yet-current':end<=now?'expired':'active'};
}
export function parseRegionalAvalanche(data,points,now=Date.now()){
 const unknown={source:regionalAvalancheSource,forecastSource:regionalAvalancheForecast,zoneId:regionalAvalancheZone.id,center:regionalAvalancheZone.center,zone:regionalAvalancheZone.name,checkedAt:avalancheISO(now),listing:'unverified',targets:avalancheTargetRows(points,null),rating:{state:'unverified',level:null,publishedLevel:null,issuedAt:null,expiresAt:null},warning:{state:'unverified',product:null,startsAt:null,expiresAt:null}};
 if(data?.type!=='FeatureCollection'||!Array.isArray(data.features)||data.features.length>64)return unknown;
 const matches=data.features.filter(f=>f?.id===regionalAvalancheZone.id||f?.properties?.name===regionalAvalancheZone.name);
 if(matches.length!==1)return unknown;
 const f=matches[0],p=f.properties;
 if(f.type!=='Feature'||f.id!==regionalAvalancheZone.id||p?.center_id!=='SAC'||p.center!==regionalAvalancheZone.center||p.name!==regionalAvalancheZone.name||p.timezone!==regionalAvalancheZone.timezone)return unknown;
 const geometry=avalanchePolygons(f.geometry);
 if(!geometry)return unknown;
 const rating=avalancheDanger(p,now);
 return {...unknown,listing:'verified',targets:avalancheTargetRows(points,geometry),rating,warning:avalancheWarning(p,rating,now)};
}
export async function fetchRegionalAvalanche(fetchJSON,points,now=Date.now()){
 try{return parseRegionalAvalanche(await fetchJSON(regionalAvalancheSource),points,now)}
 catch{return parseRegionalAvalanche(null,points,now)}
}
// The unattended sample is stored separately from NWS target coverage.
// Re-evaluate both issue windows on every read, rather than renewing a
// source's issue or preserving a stale 'current' state after expiry.
export function regionalAvalancheReceipt(row,now=Date.now()){
 if(!row||row.source!==regionalAvalancheSource||row.zoneId!==regionalAvalancheZone.id)return null;
 const at=Date.parse(row.checkedAt);
 if(!Number.isFinite(at)||at>now+60000||now-at>30*60000)return {...row,listing:'stale',rating:{...row.rating,state:'stale',level:null},warning:{...row.warning,state:'stale'}};
 const rating={...row.rating},warning={...row.warning};
 if(rating.state==='current'&&(!(Date.parse(rating.issuedAt)<=now&&now<Date.parse(rating.expiresAt)))){rating.state=Date.parse(rating.expiresAt)<=now?'expired':'unverified';rating.level=null;}
 if(warning.state==='active'&&!(Date.parse(warning.startsAt)<=now&&now<Date.parse(warning.expiresAt)))warning.state=Date.parse(warning.expiresAt)<=now?'expired':'unverified';
 if(warning.state==='not-listed'&&rating.state!=='current')warning.state='unverified';
 return {...row,rating,warning};
}
