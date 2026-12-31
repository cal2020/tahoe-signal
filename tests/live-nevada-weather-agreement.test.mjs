import test from 'node:test';
import assert from 'node:assert/strict';
import {compareNevadaWeather} from '../scripts/live-nevada-weather-agreement.mjs';
import {fetchNVEvidence,parseNVWeather} from '../worker/road-evidence.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T22:05:00Z');
const records=['I-80 Gold Ranch','US-50 Glenbrook','SR-431 Mt Rose Summit','SR-207 Kingsbury','SR28 Crystal Bay NI','US-395 Airport Rd'].map((name,i)=>({DT_RowId:String(i+1),region:'Reno',state:'Nevada',source:'NV-ATMS-RWIS',name,status:i===2?'Unknown':'Ok',lastUpdated:'12/31/26, 1:58 PM',airTemperature:'30.5 °F',windGust:'12.1 mph',precipitation:'No Precipitation',surfaceTemperature:i===0?32.1:null}));
const mock=async url=>{const data=url.includes('/WeatherStations')?records:[];return {recordsFiltered:data.length,data}};
test('Independent six-group station and public-coverage check including unknown hardware and unlabelled numeric surface',async()=>{
 const app=await fetchNVEvidence(mock,null,now);
 const r=compareNevadaWeather(records,app,now);
 assert.equal(r.status,'nevada-weather-listing-verified',JSON.stringify(r.issues));assert.equal(r.matched,6);assert.equal(r.current,5);assert.equal(r.unverifiedSurfaceFields,1);
 assert.equal(app.groups[0].stations[0].surfaceFieldUnverified,true);
 assert.equal(app.groups[0].stations[0].surfaceTemperature,undefined);
 assert.equal(app.groups[2].stations[0].stale,true);
 const bad=structuredClone(app);bad.groups[0].stations[0].surfaceF=32.1;
 assert.equal(compareNevadaWeather(records,bad,now).status,'nevada-weather-listing-incomplete');
 bad.groups[0].stations=[];assert.ok(compareNevadaWeather(records,bad,now).results.some(r=>r.state==='missing-app-row'));
 assert.equal(compareNevadaWeather([...records,{...records[0],DT_RowId:'88',name:'I-80 New Station'}],app,now).status,'nevada-weather-listing-incomplete');
});
test('Weather observations in future, ambiguous fall hour, expired or no usable fields do not count',()=>{
 const x=records[0];
 for(const row of [{...x,lastUpdated:'12/31/26, 2:06 PM'},{...x,lastUpdated:'11/1/26, 1:30 AM'},{...x,lastUpdated:'12/31/26, 1:30 PM'},{...x,airTemperature:'N/A',windGust:'N/A',precipitation:'Unknown'}])assert.equal(parseNVWeather([row],now)[0].stale,true);
});
test('The live view discloses per-road zero current, unavailable source, omitted surface and dated station evidence',async()=>{
 const nv=await fetchNVEvidence(mock,null,now),a=page({now:new Date(now).toISOString()});await a.settle();
 const view=(g,failed=false)=>a.run('nvEvidenceMarkup('+JSON.stringify(g)+','+failed+')');
 assert.match(view(nv.groups[0]),/1\/1 current station reports/);
 assert.match(view(nv.groups[0]),/Unlabelled surface temperature fields withheld/);
 assert.doesNotMatch(view(nv.groups[0]),/32\.1/);
 assert.match(view(nv.groups[2]),/0\/1 current station reports/);
 assert.match(view(nv.groups[2]),/station status Unknown/);
 assert.doesNotMatch(view(nv.groups[2]),/30\.5°F/);
 assert.match(view(nv.groups[0],true),/source unavailable/);
 assert.match(view({...nv.groups[0],stations:[]}),/0\/0 current station reports/);
 assert.match(view({...nv.groups[0],stations:[],weatherCoverage:{unavailable:true}}),/source unavailable/);
});
