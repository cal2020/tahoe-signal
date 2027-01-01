// Prospective forecast-vs-gauge validation at fixed public airport stations.
// This is deliberately independent of device watches and private locations.
const skillHour=3600000,skillDay=24*skillHour,skillLeads=[1,3,6,12,24,48];
export const stormSkillStations={Fairfield:'KSUU',Vacaville:'KVCB',Sacramento:'KSAC',Davis:'KEDU',Truckee:'KTRK',Reno:'KRNO','South Lake Tahoe':'KTVL'};
const skillSQL="CREATE TABLE IF NOT EXISTS storm_forecast_skill (station TEXT NOT NULL, point TEXT NOT NULL, valid_start INTEGER NOT NULL, valid_end INTEGER NOT NULL, lead INTEGER NOT NULL, issued INTEGER NOT NULL, grid_issued INTEGER, captured INTEGER NOT NULL, pop REAL, qpf REAL, lat REAL NOT NULL, lon REAL NOT NULL, elevation REAL NOT NULL, actual REAL, actual_at INTEGER, match_km REAL, match_ft REAL, state TEXT NOT NULL DEFAULT 'pending', PRIMARY KEY(station,valid_start,lead))";
const skillIndex='CREATE INDEX IF NOT EXISTS storm_forecast_skill_due ON storm_forecast_skill(station,state,valid_end)';
const skillCheckSQL="CREATE TABLE IF NOT EXISTS storm_gauge_check (station TEXT PRIMARY KEY, checked INTEGER NOT NULL, state TEXT NOT NULL, matched INTEGER NOT NULL DEFAULT 0)";
const skillSchemas=new WeakMap();
async function skillSchema(db){let p=skillSchemas.get(db);if(!p){p=db.batch([db.prepare(skillSQL).bind(),db.prepare(skillIndex).bind(),db.prepare(skillCheckSQL).bind()]).catch(e=>{skillSchemas.delete(db);throw e});skillSchemas.set(db,p)}await p}
function skillDistance(a,b,c,d){const rad=x=>x*Math.PI/180,h=Math.sin(rad(c-a)/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(rad(d-b)/2)**2;return 6371*2*Math.asin(Math.min(1,Math.sqrt(h)))}
function skillQuantity(q,units){
 const scale=units[q?.unitCode||q?.uom];
 if(!scale||typeof q?.value!=='number'||!Number.isFinite(q.value)||q.value<0||q.qualityControl&&!['V','C'].includes(q.qualityControl))return null;
 return q.value*scale;
}
function validPoint(lat,lon,elevation){return [lat,lon,elevation].every(Number.isFinite)&&Math.abs(lat)<=90&&Math.abs(lon)<=180}
export function matchStormGauge(features,prediction){
 if(!prediction||!Object.values(stormSkillStations).includes(prediction.station)||!validPoint(prediction.lat,prediction.lon,prediction.elevation)||!Number.isFinite(prediction.valid_end))return null;
 const end=prediction.valid_end,candidates=[];
 for(const row of features||[]){
  const p=row?.properties,coords=row?.geometry?.coordinates,t=Date.parse(p?.timestamp);
  if(typeof p?.station!=='string'||p.station.split('/').at(-1)!==prediction.station)continue;
  if(!Array.isArray(coords)||coords.length<2||!coords.slice(0,2).every(Number.isFinite)||Math.abs(coords[0])>180||Math.abs(coords[1])>90||!Number.isFinite(t)||Math.abs(t-end)>10*60000)continue;
  const elevation=skillQuantity(p.elevation,{'wmoUnit:m':1/.3048,'wmoUnit:ft':1}),km=skillDistance(prediction.lat,prediction.lon,coords[1],coords[0]),ft=elevation===null?Infinity:Math.abs(elevation-prediction.elevation);
  if(!Number.isFinite(km)||!Number.isFinite(ft)||km>10||ft>300)continue;
  const amount=skillQuantity(p.precipitationLastHour,{'wmoUnit:mm':1/25.4,'wmoUnit:in':1,'wmoUnit:m':1000/25.4});
  if(amount===null)continue;
  candidates.push({amount,at:t,km,ft,delta:Math.abs(t-end)});
 }
 candidates.sort((a,b)=>a.delta-b.delta);
 const a=candidates[0];if(!a||candidates.some(b=>b.delta===a.delta&&b.amount!==a.amount))return null;
 return a;
}
export function stormSkillForecastRows(point,now){
 const station=stormSkillStations[point?.name],issued=Date.parse(point?.issuedAt),grid=Date.parse(point?.gridIssuedAt);
 if(!station||point.unavailable||point.comparison?.hourlyConflict||point.comparison?.hourlyRollback||point.archiveConstraint?.hourly||!Number.isFinite(issued)||issued>now||now-issued>12*skillHour||!validPoint(point.lat,point.lon,point.elevationFt))return [];
 const gridOK=Number.isFinite(grid)&&grid<=now&&now-grid<=12*skillHour&&!point.comparison?.gridConflict&&!point.comparison?.gridRollback&&!point.archiveConstraint?.grid;
 return skillLeads.flatMap(lead=>{
  const h=(point.hours||[]).find(h=>h.end-h.start===skillHour&&h.start>=now+lead*skillHour&&h.start<now+(lead+1)*skillHour);
  if(!h)return [];
  const pop=Number.isFinite(h.precipChance)&&h.precipChance>=0&&h.precipChance<=100?h.precipChance/100:null,qpf=gridOK&&Number.isFinite(h.precipAmountIn)&&h.precipAmountIn>=0?h.precipAmountIn:null;
  if(pop===null&&qpf===null)return [];
  return [{station,point:point.name,start:h.start,end:h.end,lead,issued,gridIssued:gridOK?grid:null,captured:now,pop,qpf,lat:point.lat,lon:point.lon,elevation:point.elevationFt}];
 });
}
// The existing hourly corridor sweep calls this once per eligible public point.
// A frozen pre-valid forecast cannot be overwritten by later revisions.
export async function captureStormForecastSkill(db,point,read,now=Date.now()){
 const station=stormSkillStations[point?.name];if(!db||!station)return {state:'not-due'};
 await skillSchema(db);
 const issue=Date.parse(point.issuedAt),gridIssue=Date.parse(point.gridIssuedAt);
 // Same-issue conflicts learned by later sweeps invalidate that product's
 // historical record; do not quietly retain the earlier contradictory value.
 if(Number.isFinite(issue)&&point.comparison?.hourlyConflict)await db.prepare("UPDATE storm_forecast_skill SET state='disputed' WHERE station=? AND issued=?").bind(station,issue).run();
 if(Number.isFinite(gridIssue)&&point.comparison?.gridConflict)await db.prepare("UPDATE storm_forecast_skill SET qpf=NULL,state=CASE WHEN pop IS NULL THEN 'disputed' ELSE state END WHERE station=? AND grid_issued=?").bind(station,gridIssue).run();
 const forecasts=stormSkillForecastRows(point,now);
 if(forecasts.length)await db.batch(forecasts.map(p=>db.prepare("INSERT OR IGNORE INTO storm_forecast_skill(station,point,valid_start,valid_end,lead,issued,grid_issued,captured,pop,qpf,lat,lon,elevation) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(p.station,p.point,p.start,p.end,p.lead,p.issued,p.gridIssued,p.captured,p.pop,p.qpf,p.lat,p.lon,p.elevation)));
 const verification=await scoreStormStation(db,station,read,now);
 const matched=verification.matched;
 // An absent measurement is missing, not no rain. Bound retention to 45 days.
 await db.batch([db.prepare("UPDATE storm_forecast_skill SET state='missing' WHERE station=? AND state='pending' AND valid_end<?").bind(station,now-48*skillHour),db.prepare("DELETE FROM storm_forecast_skill WHERE station=? AND valid_end<?").bind(station,now-45*skillDay)]);
 return {state:'ok',station,forecasts:forecasts.length,matched};
}
// Match due observations independently of capturing another fresh forecast.
async function scoreStormStation(db,station,read,now){
 const pending=(await db.prepare("SELECT * FROM storm_forecast_skill WHERE station=? AND state='pending' AND valid_end<=? AND valid_end>=? ORDER BY valid_end,lead LIMIT 294").bind(station,now-10*60000,now-48*skillHour).all()).results||[];
 let matched=0,state='not-due';
 if(pending.length){
  const start=new Date(Math.min(...pending.map(p=>p.valid_end))-10*60000).toISOString(),end=new Date(Math.min(now,Math.max(...pending.map(p=>p.valid_end))+10*60000)).toISOString();
  const endpoint='https://api.weather.gov/stations/'+station+'/observations',first=endpoint+'?'+new URLSearchParams({start,end,limit:'500'});
  const features=[];let url=first,complete=false,seen=new Set();
  state='source-unavailable';
  // Bound retrieval (three official same-station pages); a partial or
  // circular result cannot establish that no conflicting reading exists.
  try{for(let i=0;i<3;i++){
   if(seen.has(url)){state='source-incomplete';break}seen.add(url);
   const page=await read(url);
   if(!Array.isArray(page?.features)){state=features.length?'source-incomplete':'source-unavailable';break}
   features.push(...page.features);
   if(!page.pagination?.next){complete=true;break}
   state='source-incomplete';
   const next=new URL(page.pagination.next,endpoint);
   if(next.origin!=='https://api.weather.gov'||next.pathname!==new URL(endpoint).pathname||next.username||next.password||next.hash)break;
   url=next.href;
  }}catch{state=features.length?'source-incomplete':'source-unavailable'}
  if(complete){
   // Inspect all due lead/hour combinations across 48 hours so an
   // older usable observation is not starved by newer missing records.
   // Cap writes to 24 per cycle to leave room for other scheduled work.
   const matches=pending.flatMap(p=>{const m=matchStormGauge(features,p);return m?[{p,m}]:[]}).slice(0,24);
   if(matches.length){const results=await db.batch(matches.map(({p,m})=>db.prepare("UPDATE storm_forecast_skill SET state='matched',actual=?,actual_at=?,match_km=?,match_ft=? WHERE station=? AND valid_start=? AND lead=? AND state='pending'").bind(m.amount,m.at,m.km,m.ft,p.station,p.valid_start,p.lead)));
   matched=results.reduce((n,r)=>n+Number(r?.meta?.changes||0),0);}
   state=matched?'matched':matches.length?'concurrent-update':'no-usable-observation';
  }
 }
 if(pending.length)await db.prepare("INSERT INTO storm_gauge_check(station,checked,state,matched) VALUES(?,?,?,?) ON CONFLICT(station) DO UPDATE SET checked=excluded.checked,state=excluded.state,matched=excluded.matched WHERE excluded.checked>=storm_gauge_check.checked").bind(station,now,state,matched).run();
 return {state,station,matched,due:pending.length};
}
export async function verifyDueStormForecastSkill(db,read,now=Date.now()){
 if(!db)return {state:'unavailable'};await skillSchema(db);
 // At most one extra station read per scheduled cycle, with fair retries.
 const due=await db.prepare("SELECT s.station FROM storm_forecast_skill s LEFT JOIN storm_gauge_check c ON c.station=s.station WHERE s.state='pending' AND s.valid_end<=? AND s.valid_end>=? AND (c.checked IS NULL OR c.checked<=?) GROUP BY s.station ORDER BY COALESCE(MAX(c.checked),0),MIN(s.valid_end),s.station LIMIT 1").bind(now-10*60000,now-48*skillHour,now-12*60000).first();
 await db.prepare("UPDATE storm_forecast_skill SET state='missing' WHERE state='pending' AND valid_end<?").bind(now-48*skillHour).run();
 return due?scoreStormStation(db,due.station,read,now):{state:'not-due'};
}
// Brier score: average squared probability error (0 is perfect); precipitation
// ≥0.01 inch is the measurable wet event. QPF amount MAE/bias only on exact
// one-hour forecast accumulation with a matched observation.
export async function readStormForecastSkill(db,now=Date.now()){
 const empty={state:'collecting',asOf:new Date(now).toISOString(),stationCount:0,stations:Object.keys(stormSkillStations),leads:[],calibration:[],windowDays:30,verification:null,matchedRecords:[],pendingExamples:[]};
 if(!db)return {...empty,state:'unavailable'};
 try{
  // Public forecast points only; no user/device locations or private watches.
  const publicPairs=Object.entries(stormSkillStations).map(([point,station])=>"(station='"+station+"' AND point='"+point+"')").join(" OR ");
  const where="valid_end>=? AND captured<valid_start AND issued<=captured AND valid_end-valid_start=3600000 AND ("+publicPairs+")",since=now-30*skillDay;
  const rows=(await db.prepare("SELECT lead,COUNT(*) AS captured,SUM(CASE WHEN state='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN state='matched' THEN 1 ELSE 0 END) AS matched,SUM(CASE WHEN state='missing' THEN 1 ELSE 0 END) AS missing,SUM(CASE WHEN state='disputed' THEN 1 ELSE 0 END) AS disputed,SUM(CASE WHEN state='matched' AND pop IS NOT NULL THEN 1 ELSE 0 END) AS pop_n,AVG(CASE WHEN state='matched' AND pop IS NOT NULL THEN (pop-(CASE WHEN actual>=0.01 THEN 1.0 ELSE 0.0 END))*(pop-(CASE WHEN actual>=0.01 THEN 1.0 ELSE 0.0 END)) END) AS brier,SUM(CASE WHEN state='matched' AND qpf IS NOT NULL THEN 1 ELSE 0 END) AS qpf_n,AVG(CASE WHEN state='matched' AND qpf IS NOT NULL THEN abs(qpf-actual) END) AS mae,AVG(CASE WHEN state='matched' AND qpf IS NOT NULL THEN qpf-actual END) AS bias,AVG(CASE WHEN state='matched' AND qpf IS NOT NULL THEN qpf END) AS forecast_mean,AVG(CASE WHEN state='matched' AND qpf IS NOT NULL THEN actual END) AS actual_mean FROM storm_forecast_skill WHERE "+where+" GROUP BY lead ORDER BY lead").bind(since).all()).results||[];
  const calibration=(await db.prepare("SELECT lead,CAST(min(pop*5,4) AS INTEGER) AS bin,COUNT(*) AS n,AVG(pop) AS forecast,AVG(CASE WHEN actual>=0.01 THEN 1.0 ELSE 0.0 END) AS observed FROM storm_forecast_skill WHERE "+where+" AND state='matched' AND pop IS NOT NULL GROUP BY lead,bin ORDER BY lead,bin").bind(since).all()).results||[];
  const stationRows=(await db.prepare("SELECT station,point,COUNT(*) AS captured,SUM(CASE WHEN state='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN state='matched' THEN 1 ELSE 0 END) AS matched,MAX(captured) AS last_capture,MAX(actual_at) AS last_observation FROM storm_forecast_skill WHERE "+where+" GROUP BY station,point ORDER BY point").bind(since).all()).results||[];
  const verification=await db.prepare("SELECT COUNT(*) AS captured,SUM(CASE WHEN state='pending' AND valid_end<=? AND valid_end>=? THEN 1 ELSE 0 END) AS due,SUM(CASE WHEN state='pending' AND valid_end>? THEN 1 ELSE 0 END) AS notYetDue,SUM(CASE WHEN state='pending' AND valid_end<? THEN 1 ELSE 0 END) AS expiredPending,MIN(CASE WHEN state='pending' AND valid_end>? THEN valid_end+600000 END) AS nextEligibleAt,MAX(captured) AS lastCaptureAt FROM storm_forecast_skill WHERE "+where).bind(now-600000,now-48*skillHour,now-600000,now-48*skillHour,now-600000,since).first();
  const matchedRecords=(await db.prepare("SELECT station,point,valid_start,valid_end,lead,issued,grid_issued,captured,pop,qpf,actual,actual_at,match_km,match_ft,lat,lon,elevation FROM storm_forecast_skill WHERE "+where+" AND state='matched' AND actual IS NOT NULL AND actual>=0 AND abs(actual_at-valid_end)<=600000 AND match_km BETWEEN 0 AND 10 AND match_ft BETWEEN 0 AND 300 AND (pop IS NOT NULL OR qpf IS NOT NULL) ORDER BY actual_at DESC,station,lead LIMIT 20").bind(since).all()).results||[];
  // Show one oldest frozen pending receipt per public station, so a backlog
  // from one station does not hide all other station receipts.
  const receiptFields="station,point,valid_start,valid_end,lead,issued,grid_issued,captured,pop,qpf,lat,lon,elevation";
  const pendingExamples=(await db.prepare("SELECT "+receiptFields+",valid_end+600000 AS eligible_at FROM (SELECT "+receiptFields+",ROW_NUMBER() OVER (PARTITION BY station ORDER BY valid_end,lead) AS station_rank FROM storm_forecast_skill WHERE "+where+" AND state='pending') WHERE station_rank=1 ORDER BY valid_end,station,lead LIMIT 7").bind(since).all()).results||[];
  let stationChecks=[];try{stationChecks=(await db.prepare('SELECT station,checked,state,matched FROM storm_gauge_check ORDER BY station').bind().all()).results||[]}catch{}
  return {...empty,stationChecks,state:rows.some(r=>r.matched>0)?'scored':rows.length?'collecting':'no-evidence',stationCount:stationRows.filter(r=>r.matched>0).length,leads:rows,calibration,stationRows,verification,matchedRecords,pendingExamples};
 }catch(e){return /no such table/i.test(String(e))?empty:{...empty,state:'unavailable'}}
}
