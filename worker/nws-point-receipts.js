// Independently checked exact official NWS /points responses, Dec 31 2026 PT.
// Coordinates, grid and forecast zone came from the response, not a county or
// resort name. Bootstrap only; the scheduled monitor refreshes durable receipts.
// A remembered mapping can recover positive warning evidence, never prove clear.
const nwsReceiptBOOTSTRAP = [
 {"point":[38.685,-120.065],"grid":["STO",91,63],"zone":"https://api.weather.gov/zones/forecast/CAZ136","source":"https://api.weather.gov/points/38.685,-120.065","checkedAt":"2027-01-01T07:18:26Z"},
 {"point":[38.929,-119.96],"grid":["REV",35,81],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/38.929,-119.96","checkedAt":"2027-01-01T07:18:26Z"},
 {"point":[39.274,-120.121],"grid":["REV",32,97],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/39.274,-120.121","checkedAt":"2027-01-01T07:18:26Z"},
 {"point":[39.164,-120.238],"grid":["REV",27,93],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/39.164,-120.238","checkedAt":"2027-01-01T07:18:26Z"},
 {"point":[39.196,-120.235],"grid":["REV",28,94],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/39.196,-120.235","checkedAt":"2027-01-01T07:18:28Z"},
 {"point":[39.328,-119.885],"grid":["REV",41,98],"zone":"https://api.weather.gov/zones/forecast/NVZ002","source":"https://api.weather.gov/points/39.328,-119.885","checkedAt":"2027-01-01T07:18:28Z"},
 {"point":[38.677,-120.069],"grid":["STO",91,63],"zone":"https://api.weather.gov/zones/forecast/CAZ136","source":"https://api.weather.gov/points/38.677,-120.069","checkedAt":"2027-01-01T07:18:28Z"},
 {"point":[38.931,-119.916],"grid":["REV",36,80],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/38.931,-119.916","checkedAt":"2027-01-01T07:18:28Z"},
 {"point":[39.257,-120.13],"grid":["REV",32,96],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/39.257,-120.13","checkedAt":"2027-01-01T07:18:31Z"},
 {"point":[39.154,-120.239],"grid":["REV",27,92],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/39.154,-120.239","checkedAt":"2027-01-01T07:18:32Z"},
 {"point":[39.19,-120.251],"grid":["STO",89,87],"zone":"https://api.weather.gov/zones/forecast/CAZ133","source":"https://api.weather.gov/points/39.19,-120.251","checkedAt":"2027-01-01T07:18:31Z"},
 {"point":[39.32,-119.886],"grid":["REV",41,97],"zone":"https://api.weather.gov/zones/forecast/NVZ002","source":"https://api.weather.gov/points/39.32,-119.886","checkedAt":"2027-01-01T07:18:31Z"},
 {"point":[38.665,-120.068],"grid":["STO",91,62],"zone":"https://api.weather.gov/zones/forecast/CAZ136","source":"https://api.weather.gov/points/38.665,-120.068","checkedAt":"2027-01-01T07:18:33Z"},
 {"point":[38.923,-119.897],"grid":["REV",37,80],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/38.923,-119.897","checkedAt":"2027-01-01T07:18:33Z"},
 {"point":[39.238,-120.139],"grid":["REV",31,95],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/39.238,-120.139","checkedAt":"2027-01-01T07:18:33Z"},
 {"point":[39.15,-120.25],"grid":["STO",89,85],"zone":"https://api.weather.gov/zones/forecast/CAZ133","source":"https://api.weather.gov/points/39.15,-120.25","checkedAt":"2027-01-01T07:18:33Z"},
 {"point":[39.181,-120.27],"grid":["STO",88,87],"zone":"https://api.weather.gov/zones/forecast/CAZ133","source":"https://api.weather.gov/points/39.181,-120.27","checkedAt":"2027-01-01T07:18:35Z"},
 {"point":[39.31,-119.885],"grid":["REV",41,97],"zone":"https://api.weather.gov/zones/forecast/NVZ002","source":"https://api.weather.gov/points/39.31,-119.885","checkedAt":"2027-01-01T07:18:35Z"},
 // Secondary narrative points are separate from the 18 resort-elevation targets.
 {"point":[38.69,-120.0],"grid":["STO",94,63],"zone":"https://api.weather.gov/zones/forecast/CAZ136","source":"https://api.weather.gov/points/38.69,-120","checkedAt":"2027-01-01T07:26:32Z"},
 {"point":[38.92,-119.92],"grid":["REV",36,80],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/38.92,-119.92","checkedAt":"2027-01-01T07:26:32Z"},
 {"point":[39.3,-120.18],"grid":["REV",30,98],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/39.3,-120.18","checkedAt":"2027-01-01T07:26:32Z"},
 {"point":[39.14,-120.22],"grid":["REV",28,92],"zone":"https://api.weather.gov/zones/forecast/CAZ072","source":"https://api.weather.gov/points/39.14,-120.22","checkedAt":"2027-01-01T07:26:37Z"},
 {"point":[39.19,-120.27],"grid":["STO",88,87],"zone":"https://api.weather.gov/zones/forecast/CAZ133","source":"https://api.weather.gov/points/39.19,-120.27","checkedAt":"2027-01-01T07:26:37Z"},
 {"point":[39.32,-119.89],"grid":["REV",41,97],"zone":"https://api.weather.gov/zones/forecast/NVZ002","source":"https://api.weather.gov/points/39.32,-119.89","checkedAt":"2027-01-01T07:26:37Z"},
];
const nwsReceiptMAX_AGE=7*24*3600000;
const nwsReceiptPointURL=s=>'https://api.weather.gov/points/'+s.lat+','+s.lon;
const nwsReceiptGrid=s=>[s.office,s.x,s.y];
const nwsReceiptKey=s=>'nws-point-zone:'+s.lat+','+s.lon;
const nwsReceiptValidZone=z=>typeof z==='string'&&/^https:\/\/api\.weather\.gov\/zones\/forecast\/[A-Z]{2}Z\d{3}$/.test(z);
const nwsReceiptSame=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validPointZoneReceipt(r,s,now){
 const t=Date.parse(r?.checkedAt);
 return !!r&&nwsReceiptSame(r.point,[s.lat,s.lon])&&nwsReceiptSame(r.grid,nwsReceiptGrid(s))&&r.source===nwsReceiptPointURL(s)&&nwsReceiptValidZone(r.zone)&&Number.isFinite(t)&&t<=now&&now-t<=nwsReceiptMAX_AGE;
}
export function verifiedPointZone(meta,s){
 const {geometry,properties:p}=meta||{};
 // Preserve legitimate older API responses without grid metadata, but reject
 // any explicitly supplied mismatched grid. Cache receipts only for exact grids.
 if(geometry?.type!=='Point'||!nwsReceiptSame(geometry.coordinates,[s.lon,s.lat])||!nwsReceiptValidZone(p?.forecastZone)||
  ['gridId','gridX','gridY'].some((k,i)=>p[k]!=null&&p[k]!==nwsReceiptGrid(s)[i])||
  (p.forecast!=null&&p.forecast!=='https://api.weather.gov/gridpoints/'+s.office+'/'+s.x+','+s.y+'/forecast'))throw Error('Unverified point zone');
 return {zone:p.forecastZone,fullGrid:nwsReceiptSame([p.gridId,p.gridX,p.gridY],nwsReceiptGrid(s))};
}
export function pointZoneReader(db,read,now,points){
 let saved=null;const receipts=new Map(),pending=new Map();
 const savedRows=async()=>{
  if(!saved)saved=(async()=>{try{
   if(!db)return [];
   const rows=await db.batch(points.map(s=>db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(nwsReceiptKey(s))));
   return rows.flatMap((batch,i)=>{try{const row=batch.results[0],r=JSON.parse(row.payload);return row.observed===r.checkedAt&&validPointZoneReceipt(r,points[i],now)?[r]:[]}catch{return []}});
  }catch{return []}})();
  return saved;
 };
 const lookup=s=>{
  const url=nwsReceiptPointURL(s);
  if(!pending.has(url))pending.set(url,(async()=>{
   let meta;
   try{meta=await read(url)}catch{
    const candidates=[...(await savedRows()),...nwsReceiptBOOTSTRAP].filter(r=>validPointZoneReceipt(r,s,now)).sort((a,b)=>b.checkedAt.localeCompare(a.checkedAt));
    if(!candidates.length||candidates.some(r=>r.checkedAt===candidates[0].checkedAt&&r.zone!==candidates[0].zone))throw Error('No verified remembered point zone');
    return {...candidates[0],cached:true};
   }
   // A response that contradicts the point or grid is not an outage; never
   // paper over this conflict with a cached mapping.
   const v=verifiedPointZone(meta,s),record={point:[s.lat,s.lon],grid:nwsReceiptGrid(s),zone:v.zone,source:url,checkedAt:new Date(now).toISOString()};
   if(v.fullGrid)receipts.set(url,{s,record});
   return {...record,cached:false};
  })());
  return pending.get(url);
 };
 lookup.flush=async()=>{if(!db||!receipts.size)return;try{
  await db.batch([...receipts.values()].map(({s,record:r})=>db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
   ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
   WHERE excluded.observed>evidence_cache.observed AND (json_extract(evidence_cache.payload,'$.zone')<>json_extract(excluded.payload,'$.zone') OR evidence_cache.observed<=?)`).bind(nwsReceiptKey(s),JSON.stringify(r),r.checkedAt,new Date(now-6*3600000).toISOString())));
 }catch{}};
 return lookup;
}
