import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseAtmosphere,parsePavement,parsePavementCSV,fetchPavement} from '../worker/observations.js';
const now=Date.parse('2026-12-22T00:50:00Z');
const obs=(description,c,at='2026-12-22T00:30:00Z',presentWeather=[])=>({properties:{timestamp:at,textDescription:description,temperature:{value:c,unitCode:'wmoUnit:degC'},presentWeather}});
test('actual NWS observations control snow, rain, mixed and freezing independently',()=>{
 assert.deepEqual([parseAtmosphere(obs('Light Snow',-5),now).mode,parseAtmosphere(obs('Rain',4),now).mode,parseAtmosphere(obs('Rain and Snow',0),now).mode],['snow','rain','mixed']);
 assert.equal(parseAtmosphere(obs('Clear',-1),now).mode,'clear');assert.equal(parseAtmosphere(obs('Clear',-1),now).freezing,true);
 assert.equal(parseAtmosphere(obs('Fog',1),now).freezing,false);
 assert.equal(parseAtmosphere(obs('Haze',4),now).mode,'haze');
 assert.equal(parseAtmosphere(obs('Fog',1),now).mode,'fog');
 assert.equal(parseAtmosphere(obs('Freezing Fog',null),now).mode,'fog');
 assert.equal(parseAtmosphere(obs('Snow and Fog',0),now).mode,'snow');
 assert.equal(parseAtmosphere(obs('Freezing Fog',null),now).freezing,true);
 assert.equal(parseAtmosphere(obs('Snow',null),now).temperature,null);
});
test('stale, future and missing actual weather cannot activate effects',()=>{
 for(const at of ['2026-12-21T21:00:00Z','2026-12-22T01:30:00Z','nonsense'])assert.equal(parseAtmosphere(obs('Snow',-3,at),now).unavailable,true);
 assert.equal(parseAtmosphere(obs('',null),now).mode,'unknown');
});
const fixture=(status='9',error='2',date='2026-12-21',time='16:40:00',loc={route:'I-80',latitude:'39.28',longitude:'-120.7',locationName:'Blue Canyon'},precip='9')=>({rwis:{index:'1',inService:'true',recordTimestamp:{recordDate:date,recordTime:time},location:loc,rwisData:{humidityPrecipData:{essPrecipSituation:precip},pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:status,essPavementSensorError:error}}]}}}});
test('pavement warnings and actual roadside precipitation are separate; sensor errors are unknown',()=>{
 const snow=parsePavement({data:[fixture()]},now)[0];assert.deepEqual(snow.conditions,['Snow warning']);assert.equal(snow.precipitation,'Heavy snow');
 const broken=parsePavement({data:[fixture('3','4')]},now)[0];assert.equal(broken.unavailable,true);assert.deepEqual(broken.conditions,[]);assert.equal(broken.precipitation,'Heavy snow');
 const wet=parsePavement({data:[fixture('5','2','2026-12-21','16:40:00',undefined,'10')]},now)[0];assert.deepEqual(wet.conditions,['Wet']);assert.equal(wet.precipitation,'Light rain');
});
test('stale sensors yield no weather or pavement claims and unrelated roads are excluded',()=>{
 const old=parsePavement({data:[fixture('9','2','2026-12-21','14:00:00')]},now)[0];assert.equal(old.stale,true);assert.equal(old.precipitation,null);assert.deepEqual(old.conditions,[]);
 assert.equal(parsePavement({data:[fixture('9','2','2026-12-21','16:40:00',{route:'I-80',latitude:'38.61',longitude:'-121.5',locationName:'Sacramento'})]},now).length,0);
});
test('official CSV fallback preserves quoted station names and sensor attributes',async()=>{
 const csv='index,recordDate,recordTime,locationName,longitude,latitude,route,inService,essPrecipSituation,essSurfaceStatus.1,essPavementSensorError.1\n1,2026-12-21,16:40:00,"Blue Canyon, west",-120.7,39.28,I-80,true,9,9,2';
 assert.deepEqual(parsePavementCSV(csv,now)[0].conditions,['Snow warning']);
 const r=await fetchPavement(async()=>{throw Error('Bad JSON')},async()=>csv);
 assert.equal(r.districts.every(d=>d.source.endsWith('.csv')),true);
});
test('map uses embedded geographic topo map plus observed sources and motion can be disabled',()=>{
 const html=fs.readFileSync('app.html','utf8');
 assert.match(html,/<svg id="snowGeoMap" viewBox="0 0 680 620"/);
 assert.match(html,/id="weatherEffectsToggle"/);
 assert.match(html,/id="visibilityVeil" aria-hidden="true"/);
 assert.match(html,/data-live-weather="haze"/);
 assert.match(html,/data-live-weather="fog"/);
 assert.match(html,/dataset.liveWeather=on\?mode:'off'/);
 assert.match(html,/prefers-reduced-motion: reduce/);
 assert.match(html,/\/api\/atmosphere/);
 assert.match(html,/Measured snow depth is local|Snow depth is local/);
 assert.match(html,/No conditions inferred/);
 assert.equal(fs.readFileSync('assets/tahoe-usgs-topo.jpg').subarray(0,2).toString('hex'),'ffd8');
});
