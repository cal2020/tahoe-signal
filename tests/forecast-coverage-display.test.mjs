import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {stormWindows} from '../worker/storms.js';
import {forecastPoints} from '../worker/forecast-history.js';
test('F03 rolling, daily and all seven cumulative views display exact known and excluded hours',async()=>{
 const hour=3600000,t=Date.parse('2026-12-29T00:00Z'),now=t+hour,at=i=>new Date(t+i*hour).toISOString();
 const points=forecastPoints('upper'),grid={updateTime:at(-1),elevation:{unitCode:'wmoUnit:m',value:2500},snowfallAmount:{uom:'wmoUnit:mm',values:Array.from({length:16},(_,i)=>({validTime:at(i*6)+'/PT6H',value:25.4})).filter((_,i)=>i!==5)}};
 const rows=points.map((point,i)=>({...point,...stormWindows(grid,null,now),source:'https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y,unavailable:i===5}));
 const brief={retrievedAt:at(1),reports:rows},a=page({now:at(1)});await a.settle();
 a.run('wxState.data='+JSON.stringify(brief)+';wxState.failed=false;geoMap.forecast='+JSON.stringify(brief)+';geoMap.forecastFailed=false');
 const daily=a.run('forecastGridMarkup(wxState.data)');
 assert.match(daily,/24 elapsed hours/);assert.match(daily,/Before the first full window/);assert.match(daily,/No interpolation/);assert.match(daily,/3″ known · 18 of 24 forecast hours covered · 6h excluded; total unknown/);
 assert.match(daily,/0 of 24 forecast hours covered · 24h excluded; total unknown/);assert.match(daily,/Excluded hours/);
 const score=a.run('wxForecastTable(false)');
 assert.match(score,/Exact 24h unavailable/);assert.match(score,/3″ known · 18 of 24 forecast hours covered · 6h excluded/);assert.match(score,/Next full period/);
 assert.match(a.run('wxForecastTable(true)'),/18 of 24 forecast hours covered/);
 for(let days=1;days<=7;days++){
  a.run('geoMap.snowDays='+days+';geoMap.pastDays=0;geoMap.records=buildGeoRecords();showGeoDetail([geoMap.records.findIndex(r=>r.kind==="snowfall"&&r.area==="kirkwood")])');
  const h=a.run("tsq('#modalBody').innerHTML");
  assert.match(h,/Cumulative forecast · 1–7 days/);assert.match(h,new RegExp(24*days+' elapsed hours'));
  assert.match(h,/Before the first full window/);assert.match(h,/never prorated/);
  assert.match(h,/Excluded ·/);assert.equal(a.run('geoMap.records.find(r=>r.area==="rose").known'),false);
 }
});
