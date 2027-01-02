import test from 'node:test';
import assert from 'node:assert/strict';
import {readSouthLakeForecast,SOUTH_LAKE_GRID,SOUTH_LAKE_POINT_JSON} from '../worker/local-weather.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T07:20Z');
const primary={properties:{updateTime:'2027-01-01T06:30:40Z',periods:[{name:'Tonight',startTime:'2027-01-01T07:00:00Z',endTime:'2027-01-01T14:00:00Z',temperature:22,temperatureUnit:'F',shortForecast:'Cloudy then Snow',isDaytime:false,windSpeed:'0 to 5 mph',detailedForecast:'2 to 4 inches possible.'}]}};
const alternate={creationDate:'2026-12-31T22:30:40-08:00',location:{areaDescription:'South Lake Tahoe CA',wfo:'REV',zone:'CAZ072',latitude:'38.94',longitude:'-119.99'},time:{startPeriodName:['Tonight','New Year’s Day','Friday Night'],startValidTime:['2027-01-01T07:00:00Z','2027-01-01T14:00:00Z','2027-01-02T02:00:00Z'],tempLabel:['Low','High','Low']},data:{temperature:['22','34','23'],weather:['Snow','Snow','Snow Likely'],text:['Around an inch possible.','2 to 4 inches possible.','Little or no accumulation.']}};
test('correct South Lake Tahoe point uses independently mapped city grid, not lake-center cell; direct source stays separate',async()=>{
 const calls=[],r=await readSouthLakeForecast(url=>{calls.push(url);return primary},now);
 assert.deepEqual(calls,['https://api.weather.gov/gridpoints/REV/34,81/forecast']);
 assert.equal(r.source,SOUTH_LAKE_GRID);assert.equal(r.gridId,'REV/34,81');assert.equal(r.sourceMode,'grid');assert.equal(r.periods[0].detailedForecast,'2 to 4 inches possible.');
 assert.match(r.pointSource,/lat=38\.9399&lon=-119\.9772/);
});
test('ordinary official MapClick product covers unavailable grid; no false grid identity, no invented last boundary or merged amounts',async()=>{
 const calls=[],r=await readSouthLakeForecast(url=>{calls.push(url);if(url===SOUTH_LAKE_GRID)throw Error('Source returned 403');return alternate},now);
 assert.deepEqual(calls,[SOUTH_LAKE_GRID,SOUTH_LAKE_POINT_JSON]);assert.equal(r.sourceMode,'mapclick');assert.equal(r.gridFailure,'grid-http-403');assert.equal(r.gridId,null);
 assert.equal(r.periods[0].detailedForecast,'Around an inch possible.');assert.equal(r.periods[0].endTime,alternate.time.startValidTime[1]);assert.equal(r.periods.length,2);assert.equal(r.periods[0].windSpeed,undefined);
 const app=page({now:new Date(now).toISOString()});await app.settle();app.run('state.weather='+JSON.stringify(r)+'; renderWeather()');
 const html=app.run("tsq('#weatherSource').innerHTML");assert.match(html,/MapClick point forecast/);assert.match(html,/separate point product/);assert.match(html,/Exact product/);assert.doesNotMatch(html,/39\.0968/);
});
test('wrong city, stale issue, malformed windows, missing data and failed fallback never supply current weather',async()=>{
 for(const alter of [{...alternate,location:{...alternate.location,areaDescription:'Carson City NV'}},{...alternate,location:{...alternate.location,longitude:'-120.0324'}},{...alternate,creationDate:'2026-12-30T00:00:00Z'},{...alternate,time:{...alternate.time,startValidTime:['bad','bad','bad']}},{...alternate,data:{...alternate.data,temperature:['','null','0']}}]){
  await assert.rejects(readSouthLakeForecast(url=>url===SOUTH_LAKE_GRID?{properties:{...primary.properties,gridX:88}}:alter,now),/South Lake Tahoe forecast unavailable/);
 }
 await assert.rejects(readSouthLakeForecast(()=>{throw Error('offline')},now),/forecast unavailable/);
});


test('a valid independent point product can recover an invalid grid, but missing known point intervals cannot be skipped',async()=>{
 const badGrid={properties:{...primary.properties,periods:[primary.properties.periods[0],{...primary.properties.periods[0],startTime:primary.properties.periods[0].endTime,endTime:alternate.time.startValidTime[2],temperature:null}]}};
 const r=await readSouthLakeForecast(url=>url===SOUTH_LAKE_GRID?badGrid:alternate,now);assert.equal(r.sourceMode,'mapclick');
 const missing={...alternate,data:{...alternate.data,temperature:[alternate.data.temperature[0],'M',alternate.data.temperature[2]]}};
 await assert.rejects(readSouthLakeForecast(url=>url===SOUTH_LAKE_GRID?badGrid:missing,now),/forecast unavailable/);
});
