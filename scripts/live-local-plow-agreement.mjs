// Independent, read-only comparison against the published map layer.
// A matched empty record set does not establish that no equipment is operating.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const origin=process.env.RIDGEPOP_URL||'https://ridgepop.com';
const url='https://utility.arcgis.com/usrsvcs/servers/6c41265a990641519c0a05fe4394d5a7/rest/services/Assets/Assets_SnowRemoval/MapServer/36/query?';
const scope={f:'json',where:'1=1',geometry:'-120.0126,39.2121,-119.8984,39.2903',geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',returnGeometry:'false',cacheHint:'false'};
const rowsURL=url+new URLSearchParams({...scope,outFields:'OBJECTID,LastLocationTime',resultRecordCount:'100'});
const statsURL=url+new URLSearchParams({...scope,outStatistics:JSON.stringify([{statisticType:'count',onStatisticField:'OBJECTID',outStatisticFieldName:'equipment_count'},{statisticType:'max',onStatisticField:'LastLocationTime',outStatisticFieldName:'latest_gps'}])});
async function read(url){const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(12000),headers:{Accept:'application/json','Cache-Control':'no-cache'}});assert.equal(r.status,200);const b=await r.json();assert.ok(!b.error);return {body:b,cache:r.headers.get('cache-control'),at:new Date().toISOString()}}
async function direct(){
 const [rr,ss]=await Promise.all([read(rowsURL),read(statsURL)]);const b=rr.body,s=ss.body;
 assert.ok(Array.isArray(b.features));assert.notEqual(b.exceededTransferLimit,true);assert.ok(Array.isArray(s.features)&&s.features.length===1);assert.notEqual(s.exceededTransferLimit,true);
 const rows=b.features.map(f=>f.attributes),ids=rows.map(x=>x.OBJECTID);assert.ok(ids.every(Number.isSafeInteger));assert.equal(new Set(ids).size,ids.length);
 const times=rows.map(x=>x.LastLocationTime),all=times.filter(Number.isSafeInteger),max=all.length?Math.max(...all):null,valid=all.filter(t=>t>=Date.UTC(2000,0,1)&&t<=Date.now());
 const stats=s.features[0].attributes;
 const exact=rows.length===stats.equipment_count&&times.every(t=>t===null||Number.isSafeInteger(t))&&max===stats.latest_gps;
 return {at:rr.at,cache:rr.cache,listed:rows.length,aggregateCount:stats.equipment_count,latest:stats.latest_gps,observations:valid.sort((a,b)=>b-a).map(t=>new Date(t).toISOString()),invalid:rows.length-valid.length,sourceAgreement:exact};
}
// Independent observers can sample different versions while a live GPS clock
// advances. Only exact source equality passes. A monotonic bracket with the
// same counts is inconclusive, not proof of either a broken app or a match.
export function comparePlowBracket(before,app,after,responseCache,now=Date.now()){
 const exact=s=>s.sourceAgreement&&s.listed===app.listed&&s.invalid===app.invalid&&JSON.stringify(s.observations)===JSON.stringify(app.observations);
 const own=app.agreement?.state==='matched'&&app.agreement.rowCount===app.listed&&app.agreement.aggregateCount===app.listed&&responseCache==='no-store';
 const matched=own&&(exact(before)||exact(after));
 const withheld=app.status==='disputed'||app.status==='unavailable';
 const checked=Date.parse(app.checkedAt);assert.ok(Number.isFinite(checked)&&checked<=now&&now-checked<60000);
 const clocks=x=>Array.isArray(x.observations)?x.observations.map(Date.parse):[];
 const a=clocks(before),b=clocks(app),c=clocks(after);
 const changing=!matched&&!withheld&&own&&Number.isFinite(Date.parse(before.at))&&Number.isFinite(Date.parse(after.at))&&checked>=Date.parse(before.at)&&checked<=Date.parse(after.at)&&before.sourceAgreement&&after.sourceAgreement&&[before.listed,after.listed].every(n=>n===app.listed)&&[before.invalid,after.invalid].every(n=>n===app.invalid)&&a.length===b.length&&b.length===c.length&&a.length>0&&a.every((t,i)=>Number.isFinite(t)&&Number.isFinite(b[i])&&Number.isFinite(c[i])&&t<=b[i]&&b[i]<=c[i])&&a.some((t,i)=>t!==c[i]);
 return {checkedAt:new Date(now).toISOString(),scope:'Official map extent GPS reports only, no equipment locations, operation, pavement or clearance',before,app,responseCache,after,matched,withheld,status:matched?'matched-source':withheld?'withheld-unverified':changing?'moving-source-unverified':'discrepancy',...(changing?{reason:'Observation timestamps advanced during the comparison; the sorted aggregate bracket does not establish exact source equality or equipment identity'}:{})};
}
export async function checkLivePlowAgreement(){
 const before=await direct();const response=await read(origin+'/api/local-plows');const after=await direct();
 return comparePlowBracket(before,response.body,after,response.cache);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkLivePlowAgreement();console.log(JSON.stringify(result,null,2));
 if(!result.matched)process.exitCode=1;
}
