
import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {verifiedNarrativePeriods,verifiedMountainForecastReceipt,readSouthLakeForecast,SOUTH_LAKE_GRID} from '../worker/local-weather.js';
import {pushSnapshot,pushChange} from '../worker/push.js';
const now=Date.parse('2027-01-01T18:00:00Z'),minute=60000,at=n=>new Date(now+n*minute).toISOString();
const p1={name:'Today',startTime:at(-30),endTime:at(30),temperature:30,temperatureUnit:'F',shortForecast:'Cloudy',detailedForecast:'Cloudy',isDaytime:true};
const p2={...p1,name:'Tonight',startTime:p1.endTime,endTime:at(120),temperature:28,shortForecast:'Snow',detailedForecast:'Snow',isDaytime:false};
const p3={...p2,name:'Tomorrow',startTime:p2.endTime,endTime:at(240)};
const watch={kind:'forecast',area:'kirkwood',point:'',name:'Kirkwood forecast'};
const feed=(issue=at(-15),checked=at(-1),periods=[p1,p2,p3],extra={})=>({retrievedAt:checked,reports:[{id:watch.area,issuedAt:issue,checkedAt:checked,narrativeSequenceVerified:true,periods,...extra}]});
const invalidSequences=[
 [p1,{...p2,shortForecast:''},p3],
 [p1,{...p2,temperature:null},p3],
 [p1,{...p2,temperatureUnit:undefined},p3],
 [p1,{...p2,startTime:at(31)},p3],
 [p1,{...p2,startTime:at(29)},p3],
 [p1,p3,p2],
 [p1,p2,p2,p3],
 [p1,p2,{...p3,endTime:'invalid'}],
 [{...p1,temperature:999},p2,p3],
 [p1,{...p2,endTime:at(25)},p3]
];

test('malformed, missing, overlapping and unordered narrative intervals are rejected in worker, local display and watches',async()=>{
 const app=page({now:at(0)});await app.settle();
 for(const periods of invalidSequences){
  assert.deepEqual(verifiedNarrativePeriods(periods,now),[]);
  const weather={updated:at(-15),retrievedAt:at(-1),periods};
  assert.deepEqual(plain(app.run('currentWeatherPeriods('+JSON.stringify(weather)+')')),[]);
  app.run('geoMap.focus=null;state.weather='+JSON.stringify(weather)+';renderWeather()');
  assert.equal(app.elements.get('weatherTemp').textContent,'—°');
  assert.doesNotMatch(app.elements.get('weatherOutlook').innerHTML,/No snow in the available|Next snow:/);
  assert.equal(pushSnapshot(watch,{'mountain-forecast':feed(undefined,undefined,periods)},now),null);
  await assert.rejects(readSouthLakeForecast(url=>url===SOUTH_LAKE_GRID?{properties:{updateTime:at(-15),periods}}:null,now),/forecast unavailable/);
 }
 assert.deepEqual(verifiedNarrativePeriods([p1,p2,p3],now+31*minute),[p2,p3]);
 const valid=await readSouthLakeForecast(url=>{assert.equal(url,SOUTH_LAKE_GRID);return {properties:{updateTime:at(-15),periods:[p1,p2,p3]}}},now);
 assert.equal(valid.periods.length,3);
});

test('foreground and background forecast watches reject unverified, stale, duplicate, future and mismatched receipts without replacing baseline',async()=>{
 const app=page({now:at(0)});await app.settle();
 app.run('window.navigator={onLine:true};extraWatches=['+JSON.stringify(watch)+'];watchBaselines={};watchInbox=[];supplementalState.forecast={failed:false}');
 const read=d=>app.run('processForecastWatches('+JSON.stringify(d)+')');
 const baseline=()=>plain(app.run('watchBaselines[extraKey(extraWatches[0])]'));
 const count=()=>app.run('watchInbox.length');
 const initial=feed(),firstSnapshot=pushSnapshot(watch,{'mountain-forecast':initial},now);assert.ok(firstSnapshot);read(initial);
 assert.equal(count(),0);const firstBaseline=baseline();
 assert.equal(firstBaseline.__issue,at(-15));assert.equal(firstBaseline[at(-30)],'Cloudy · 30°F');
 const changed=[{...p1,temperature:20},p2,p3];
 const fresh=feed(at(-10),at(-1),changed);
 for(const bad of [
  feed(at(-10),undefined,changed,{checkedAt:undefined}),feed(at(-10),at(-21),changed),feed(at(-10),at(1),changed),
  feed(at(1),at(1),changed),feed(at(-10),at(-1),changed,{checkedAt:at(-2)}),
  feed(at(-10),at(-1),changed,{narrativeSequenceVerified:false}),feed(at(-10),at(-1),changed,{narrativeSequenceVerified:undefined}),
  feed(at(-10),at(-1),changed,{unavailable:true}),feed(at(-10),at(-1),changed,{stale:true}),
  {...fresh,reports:[fresh.reports[0],fresh.reports[0]]}
 ]){assert.equal(verifiedMountainForecastReceipt(bad,watch.area,now),null);assert.equal(pushSnapshot(watch,{'mountain-forecast':bad},now),null);read(bad);assert.deepEqual(baseline(),firstBaseline);assert.equal(count(),0)}
 app.run('window.navigator.onLine=false');read(fresh);assert.deepEqual(baseline(),firstBaseline);
 app.run('window.navigator.onLine=true;supplementalState.forecast.failed=true');read(fresh);assert.deepEqual(baseline(),firstBaseline);
 app.run('supplementalState.forecast.failed=false');
 for(const issue of [at(-15),at(-16)]){const d=feed(issue,at(-1),changed);read(d);assert.deepEqual(baseline(),firstBaseline);assert.equal(pushChange(watch,firstSnapshot,pushSnapshot(watch,{'mountain-forecast':d},now)),null)}
 read(fresh);assert.equal(count(),1);assert.equal(baseline().__issue,at(-10));assert.match(app.run('watchInbox[0].text'),/30°F → Cloudy · 20°F/);
 const latest=pushSnapshot(watch,{'mountain-forecast':fresh},now);
 assert.match(pushChange(watch,firstSnapshot,latest).body,/30°F → Cloudy · 20°F/);assert.doesNotMatch(pushChange(watch,firstSnapshot,latest).body,/__issue/);
 read(fresh);assert.equal(count(),1);
 const equivalent=pushSnapshot(watch,{'mountain-forecast':feed(at(-5),at(-1),[{...p1,temperature:-6.6666666667,temperatureUnit:'C'},p2,p3])},now);
 assert.equal(pushChange(watch,latest,equivalent),null);
 assert.equal(pushChange(watch,{[at(-30)]:'Cloudy · 30°F'},latest),null);
});

test('individual narrative receipt clocks, not a slower sweep, qualify foreground and background watches',async()=>{
 const app=page({now:at(0)});await app.settle();
 const healthy=feed(at(-5),at(-1),[p1,p2,p3],{sourceReadAt:at(-1.3),checkedAt:at(-1.2),generatedAt:at(-1.4)});
 assert.ok(verifiedMountainForecastReceipt(healthy,watch.area,now));assert.ok(pushSnapshot(watch,{'mountain-forecast':healthy},now));
 const read=d=>plain(app.run('mountainWeatherReceipt('+JSON.stringify(d)+',"kirkwood")'));
 assert.equal(read(healthy).unavailable,false);assert.equal(read(healthy).retrievedAt,at(-1.3));
 for(const extra of [{generatedAt:at(-1.25)},{checkedAt:at(-1.4)},{checkedAt:at(-.9)},{sourceReadAt:at(-3)},{sourceReadAt:'wrong'},{sourceReadAt:at(-6),checkedAt:at(-1.2)}]){
  const bad={...healthy,reports:[{...healthy.reports[0],...extra}]};assert.equal(verifiedMountainForecastReceipt(bad,watch.area,now),null);assert.equal(pushSnapshot(watch,{'mountain-forecast':bad},now),null);assert.equal(read(bad).unavailable,true);
 }
});
