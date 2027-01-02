import test from 'node:test';
import assert from 'node:assert/strict';
import {compareNevadaWeather} from '../scripts/live-nevada-weather-agreement.mjs';
import {fetchNVEvidence,parseNVWeather} from '../worker/road-evidence.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T22:05:00Z');
const records=['I-80 Gold Ranch','US-50 Glenbrook','SR-431 Mt Rose Summit','SR-207 Kingsbury','SR28 Crystal Bay NI','US-395 Airport Rd','NV-88 Test Station'].map((name,i)=>({DT_RowId:String(i+1),region:'Reno',state:'Nevada',source:'NV-ATMS-RWIS',name,status:i===2?'Unknown':'Ok',lastUpdated:'12/31/26, 1:58 PM',airTemperature:'30.5 °F',windGust:'12.1 mph',precipitation:'No Precipitation',surfaceTemperature:i===0?32.1:null}));
const mock=async url=>{const data=url.includes('/WeatherStations')?records:[];return {recordsFiltered:data.length,data}};
test('Independent seven-group station and public-coverage check including unknown hardware and unlabelled numeric surface',async()=>{
 const app=await fetchNVEvidence(mock,null,now);
 const r=compareNevadaWeather(records,app,now);
 assert.equal(r.status,'nevada-weather-listing-verified',JSON.stringify(r.issues));assert.equal(r.matched,7);assert.equal(r.current,6);assert.equal(r.coverageComplete,true);assert.equal(r.listingAgreement,true);assert.equal(r.groupCounts['SR-88'].current,1);assert.equal(app.approach88.stations[0].route,'SR-88');assert.equal(r.unverifiedSurfaceFields,1);
 assert.equal(app.groups[0].stations[0].surfaceFieldUnverified,true);
 assert.equal(app.groups[0].stations[0].surfaceTemperature,undefined);
 assert.equal(app.groups[2].stations[0].stale,true);
 const bad=structuredClone(app);bad.groups[0].stations[0].surfaceF=32.1;
 assert.equal(compareNevadaWeather(records,bad,now).status,'nevada-weather-listing-incomplete');
 bad.groups[0].stations=[];assert.ok(compareNevadaWeather(records,bad,now).results.some(r=>r.state==='missing-app-row'));
 assert.equal(compareNevadaWeather([...records,{...records[0],DT_RowId:'88',name:'I-80 New Station'}],app,now).status,'nevada-weather-listing-incomplete');
});
test('The seventh group distinguishes matched empty source inventory from unavailable or missing app coverage',async()=>{
 const without88=records.slice(0,6),app=await fetchNVEvidence(async url=>({recordsFiltered:url.includes('/WeatherStations')?without88.length:0,data:url.includes('/WeatherStations')?without88:[]}),null,now);
 const r=compareNevadaWeather(without88,app,now);
 assert.equal(r.status,'nevada-weather-listing-incomplete');assert.equal(r.listingAgreement,true);assert.equal(r.coverageComplete,false);
 assert.deepEqual(r.groupCounts['SR-88'],{listed:0,matched:0,current:0,unverifiedSurfaceFields:0,coverageState:'no-stations-listed'});
 assert.equal(r.matched,6);
 assert.equal(compareNevadaWeather(null,app,now).groupCounts['SR-88'].coverageState,'source-unavailable');
 assert.equal(compareNevadaWeather(null,app,now).groupCounts['SR-88'].listed,null);
 assert.equal(compareNevadaWeather(without88,{...app,approach88:undefined},now).listingAgreement,false);
 assert.equal(compareNevadaWeather(without88,{...app,groups:[...app.groups,app.approach88]},now).listingAgreement,false);
});
test('Only explicitly named Nevada SR-88 weather reports enter the separate approach inventory',()=>{
 const row=records.at(-1);
 for(const name of ['SR-88 Test','SR88 Test','SR 88 Test','NV-88 Test'])assert.equal(parseNVWeather([{...row,name}],now)[0].route,'SR-88');
 for(const name of ['SR-880 Test','SR-88','NV-880 Test','Unnamed station near SR-88'])assert.equal(parseNVWeather([{...row,name}],now).length,0);
 assert.equal(parseNVWeather([{...row,state:'California'},{...row,source:'Other'},{...row,region:'Other'}],now).length,0);
});
test('Weather observations in future, ambiguous fall hour, expired or no usable fields do not count',()=>{
 const x=records[0];
 for(const row of [{...x,lastUpdated:'12/31/26, 2:06 PM'},{...x,lastUpdated:'11/1/26, 1:30 AM'},{...x,lastUpdated:'12/31/26, 1:30 PM'},{...x,airTemperature:'N/A',windGust:'N/A',precipitation:'Unknown'}])assert.equal(parseNVWeather([row],now)[0].stale,true);
});
test('The live view discloses per-road zero current, unavailable source, omitted surface and dated station evidence',async()=>{
 const nv=await fetchNVEvidence(mock,null,now),a=page({now:new Date(now).toISOString()});await a.settle();
 const view=(g,failed=false)=>a.run('nvEvidenceMarkup('+JSON.stringify(g)+','+failed+')');
 assert.match(view(nv.groups[0]),/1\/1 current station reports/);
 assert.match(view(nv.approach88),/1\/1 current station reports/);assert.match(view(nv.approach88),/NV-88 Test Station/);
 assert.match(view(nv.groups[0]),/Unlabelled surface temperature fields withheld/);
 assert.doesNotMatch(view(nv.groups[0]),/32\.1/);
 assert.match(view(nv.groups[2]),/0\/1 current station reports/);
 assert.match(view(nv.groups[2]),/station status Unknown/);
 assert.doesNotMatch(view(nv.groups[2]),/30\.5°F/);
 assert.match(view(nv.groups[0],true),/source unavailable/);
 assert.match(view({...nv.groups[0],stations:[]}),/0\/0 current station reports/);
 assert.match(view({...nv.groups[0],stations:[],weatherCoverage:{unavailable:true}}),/source unavailable/);
});
