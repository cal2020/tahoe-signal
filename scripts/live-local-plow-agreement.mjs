// Independent, read-only comparison against the published map layer.
// A matched empty record set does not establish that no equipment is operating.
import assert from 'node:assert/strict';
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
const before=await direct();const response=await read(origin+'/api/local-plows');const after=await direct(),app=response.body;
const exact=s=>s.sourceAgreement&&s.listed===app.listed&&s.invalid===app.invalid&&JSON.stringify(s.observations)===JSON.stringify(app.observations);
const matched=app.agreement?.state==='matched'&&app.agreement.rowCount===app.listed&&app.agreement.aggregateCount===app.listed&&response.cache==='no-store'&&(exact(before)||exact(after));
const withheld=app.status==='disputed'||app.status==='unavailable';
const checked=Date.parse(app.checkedAt);assert.ok(Number.isFinite(checked)&&checked<=Date.now()&&Date.now()-checked<60000);
const result={checkedAt:new Date().toISOString(),scope:'Official map extent GPS reports only, no equipment locations, operation, pavement or clearance',before,app,responseCache:response.cache,after,matched,withheld,status:matched?'matched-source':withheld?'withheld-unverified':'discrepancy'};
console.log(JSON.stringify(result,null,2));
if(!matched)process.exitCode=1;
