// Independently compare the exact query window in production with the public municipal map's published layers.
import assert from 'node:assert/strict';
const base=process.env.RIDGEPOP_URL||'https://ridgepop.com';
const reno=process.argv.includes('--reno');
const source=reno?'https://pwmaps.reno.gov/portal/apps/experiencebuilder/experience/?id=14b360da0a6c4c8faa1d59ff05473b9d':'https://experience.arcgis.com/experience/a38b2c5a341d46d393cfad16ad64401f';
const root=reno?'https://pwmaps.reno.gov/server/rest/services/PublicWorks/Reno_Road_Construction_VIEW/MapServer':'https://services5.arcgis.com/C0ejqMIMxJZHALms/arcgis/rest/services/RoadClosures_Public2/FeatureServer';
const read=async url=>{const r=await fetch(url,{signal:AbortSignal.timeout(20000),headers:{'Accept':'application/json'}});assert.equal(r.status,200,url);const b=await r.json();assert.ok(!b.error,url);return b};
const app=await read(base+(reno?'/api/reno-road-work':'/api/local-road-work'));
assert.equal(app.source,source);assert.equal(app.status,'listed');
const checked=Date.parse(app.checkedAt),end=Date.parse(app.windowEnd);assert.ok(checked<=Date.now()&&Date.now()-checked<300000);assert.equal(end-checked,172800000);
const sql=t=>new Date(t).toISOString().slice(0,19).replace('T',' ');
const matches=await Promise.all((reno?[['projects',1],['maintenance',0],['detours',2]]:[['closures',1],['blocks',0],['detours',2]]).map(async ([kind,n])=>{
 const fields='OBJECTID,street,description,starttime,endtime,last_edited_date,activeincid';
 const params=new URLSearchParams({f:'json',where:"endtime >= TIMESTAMP '"+sql(checked)+"' AND starttime <= TIMESTAMP '"+sql(end)+"'",outFields:fields,returnGeometry:'false',orderByFields:'starttime ASC,OBJECTID ASC',resultRecordCount:'100'});
 const original=await read(root+'/'+n+'/query?'+params);assert.ok(Array.isArray(original.features));assert.notEqual(original.exceededTransferLimit,true);
 const layer=app.layers.find(l=>l.kind===kind);assert.equal(layer.status,'listed');assert.equal(layer.invalid,0);
 assert.equal(layer.listed,original.features.length);assert.equal(layer.notices.length,original.features.length);
 for(const {attributes:a} of original.features){
  const r=layer.notices.find(r=>r.id===a.OBJECTID);assert.ok(r,kind+' '+a.OBJECTID);
  assert.equal(r.street,a.street.trim().replace(/\s+/g,' '));assert.equal(r.description,a.description.trim().replace(/\s+/g,' '));assert.equal(r.startAt,new Date(a.starttime).toISOString());assert.equal(r.endAt,new Date(a.endtime).toISOString());assert.equal(r.editedAt,new Date(a.last_edited_date).toISOString());assert.equal(r.incidentFlag,a.activeincid);
 }
 return {kind,sourceCount:original.features.length,matched:layer.notices.length};
}));
console.log(JSON.stringify({checkedAt:app.checkedAt,city:reno?'Reno':'Carson City',scope:'municipal published schedules only, not current highway restrictions',matches},null,2));
