import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchMountainObservations,compareMountainObservations} from '../worker/mountain-observations.js';
import {captureResortHour,latestResortHour} from '../worker/ski-day.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const start=Date.parse('2026-12-31T17:07:00Z'),coords={KWSIX:[-120.08,38.67],SCTAM:[-120.23,39.16],SIBSV:[-120.27,39.18],SLIDE:[-119.88,39.31]};
function source(id,at,temp=-5,wind=16.09344,gust=32.18688){
 const q=(value,unitCode,qualityControl='V')=>({value,unitCode,qualityControl});
 return {geometry:{type:'Point',coordinates:coords[id]},properties:{station:'https://api.weather.gov/stations/'+id,timestamp:new Date(at).toISOString(),temperature:q(temp,'wmoUnit:degC'),windSpeed:q(wind,'wmoUnit:km_h-1'),windGust:q(gust,'wmoUnit:km_h-1'),windDirection:q(135,'wmoUnit:degree_(angle)')}};
}
const read=(at,edit=(r)=>r)=>fetchMountainObservations(url=>{const id=url.split('/')[4];return edit(source(id,at-7*60000),id)},()=>at);
test('four verified keyless named observations, explicit QC/units/time and no inferred snow',async()=>{
 const feed=await read(start,(r,id)=>{
  if(id==='KWSIX')throw Error('HTTP 404');
  if(id==='SIBSV'){r.properties.windSpeed.value=null;r.properties.windGust.qualityControl='Z';r.properties.windDirection.unitCode='unknown';}
  if(id==='SLIDE'){r.properties.timestamp=new Date(start-100*60000).toISOString()}
  return r;
 });
 assert.deepEqual(feed.stations.map(r=>[r.station,r.state]),[['KWSIX','unavailable'],['SCTAM','reported'],['SIBSV','partial'],['SLIDE','stale']]);
 const s=feed.stations[1];assert.equal(s.elevation,8120);assert.equal(s.temperatureF,23);assert.equal(s.windMph,10);assert.equal(s.gustMph,20);
 assert.equal(feed.stations[2].windMph,null);assert.equal(feed.stations[2].gustMph,null);assert.equal(feed.stations[2].directionDeg,null);
 assert.ok(feed.stations.every(r=>!('snowfall' in r)&&!('snowDepth' in r)));
 const invalid=await read(start,(r,id)=>{if(id==='SCTAM')r.properties.station='https://api.weather.gov/stations/SIBSV';if(id==='SLIDE')r.geometry.coordinates=[0,0];if(id==='KWSIX')r.properties.timestamp=new Date(start+60000).toISOString();return r});
 assert.deepEqual(invalid.stations.map(r=>r.state),['unavailable','unavailable','reported','unavailable']);
});
test('material changes use identical instruments, freezing transition, partial data and same-clock conflict across gaps',async()=>{
 const prev=await read(start,(r)=>{r.properties.temperature.value=.1;return r});
 const next=await read(start+3600000,(r,id)=>{if(id==='SCTAM'){r.properties.temperature.value=-.1;r.properties.windSpeed.value=40;}if(id==='SIBSV')r.properties.windGust.value=null;return r});
 const c=compareMountainObservations(next,prev,[{mountainWeather:prev}]);
 assert.equal(c.find(r=>r.station==='SCTAM').state,'material');
 assert.deepEqual(c.find(r=>r.station==='SCTAM').changes.map(v=>v.field),['temperatureF','windMph']);
 assert.equal(c.find(r=>r.station==='SIBSV').state,'material'); // temperature changed by more than 5°F, gust still unknown
 const unchanged=await read(start+3600000,r=>{r.properties.temperature.value=.1;r.properties.windGust.value=null;return r});
 assert.ok(compareMountainObservations(unchanged,prev).every(r=>r.state==='unverified'));
 const repeated=await read(start+4*3600000,(r,id)=>{r.properties.timestamp=prev.stations[0].observedAt;r.properties.temperature.value=2;return r});
 // Stale is never promoted to a current conflict or current comparison.
 assert.ok(compareMountainObservations(repeated,null,[{mountainWeather:prev}]).every(r=>r.state==='unverified'));
 const sameTime=await read(start+3600000,(r,id)=>{r.properties.timestamp=prev.stations[0].observedAt;r.properties.temperature.value=4;return r});
 assert.ok(compareMountainObservations(sameTime,null,[{mountainWeather:prev}]).every(r=>r.state==='disputed'));
});
test('scheduled receipt stores observation details and independent comparison, without changing measured snowfall',async()=>{
 const db=database();let calls=0;
 const run=(at)=>captureResortHour(db,()=>null,()=>null,at,()=>at,null,null,null,null,null,null,()=>{calls++;return read(at,r=>{if(at!==start)r.properties.windSpeed.value=48;return r})});
 const first=await run(start);assert.equal(calls,1);assert.equal(first.mountainWeather.stations.length,4);
 assert.equal((await run(start)).state,'already-recorded');assert.equal(calls,1);
 const second=await run(start+3600000);
 assert.equal(second.mountainWeatherComparison[0].state,'material');
 assert.deepEqual(await latestResortHour(db),second);
 assert.ok(second.snow.every(r=>r.state==='missing'));
 const a=page({now:second.checkedAt});await a.settle();a.run('state.latestError=false;state.latestHourly='+JSON.stringify(second));
 const html=a.run('wxHourlyReceipt()');
 for(const t of ['Mountain weather stations','Chair 6 Ridge','9186 ft','Siberia','Material change','Temperature: 23°F','not resort snowfall measurements','NWS Reno mountain stations','Observed Dec 31'])assert.ok(html.includes(t),t);
 assert.doesNotMatch(a.run("sixAreaTable('measured')"),/23″|30″/);
 const stale=a.run('wxMountainStationEvidence(state.latestHourly,false)');assert.match(stale,/earlier observation · not current/);assert.doesNotMatch(stale,/Material change vs/);
});
