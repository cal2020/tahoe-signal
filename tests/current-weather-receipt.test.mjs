import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';

const start=Date.parse('2027-01-01T23:20:00Z'),iso=t=>new Date(t).toISOString();
const minute=60000;
const first={name:'This Afternoon',startTime:iso(start-30*minute),endTime:iso(start+5*minute),temperature:28,temperatureUnit:'F',shortForecast:'Snow',detailedForecast:'Snow',isDaytime:true};
const later={name:'Tonight',startTime:first.endTime,endTime:iso(start+120*minute),temperature:40,temperatureUnit:'F',shortForecast:'Rain',detailedForecast:'Rain',isDaytime:false};
const weather={updated:iso(start-60*minute),retrievedAt:iso(start-minute),periods:[first,later],source:'https://api.weather.gov/gridpoints/REV/34,81/forecast'};

test('Today and Weather headlines use only valid unexpired forecast periods',async()=>{
 const p=page({now:iso(start)});await p.settle();
 p.run('geoMap.focus=null;state.weather='+JSON.stringify(weather)+';renderWeather()');
 assert.match(p.elements.get('snowNote').textContent,/Snow forecast/);
 assert.match(p.elements.get('weatherOutlook').innerHTML,/Next snow:/);
 assert.equal(p.elements.get('weatherTemp').textContent,'28°');
 p.clock.now=start+6*minute;p.run('renderWeather()');
 assert.equal(p.elements.get('weatherTemp').textContent,'40°');
 assert.doesNotMatch(p.elements.get('snowNote').textContent,/Snow forecast:/);
 assert.doesNotMatch(p.elements.get('weatherOutlook').innerHTML,/Next snow:/);
 assert.match(p.elements.get('weatherOutlook').innerHTML,/No snow in the available NWS forecast periods/);
 p.clock.now=start+21*minute;p.run('refreshWeatherOnResume()');
 // Synchronous redraw happens before the pending network request settles.
 assert.equal(p.elements.get('weatherTemp').textContent,'—°');
 assert.match(p.elements.get('snowNote').textContent,/Current NWS forecast unverified/);
 assert.match(p.elements.get('weatherOutlook').innerHTML,/Current local forecast unverified/);
 assert.doesNotMatch(p.elements.get('weatherOutlook').innerHTML,/No snow in the available|Next snow:/);
 assert.match(p.elements.get('weatherOutlook').innerHTML,/Last forecast reference · not current/);
 await p.settle();
 assert.equal(p.run('state.weather.periods.length'),2);
 assert.equal(p.run('state.weather.unavailable'),true);
 assert.equal(p.run('state.weather.updated'),weather.updated);
 assert.equal(p.run('state.weather.retrievedAt'),weather.retrievedAt);
 assert.match(p.elements.get('weatherOutlook').innerHTML,/Last forecast reference · not current/);
 assert.equal(p.elements.get('weatherTemp').textContent,'—°');
});

test('weather view rejects stale, missing, future-dated and offline receipts without substituting a city forecast for focused mountain',async()=>{
 const p=page({now:iso(start)});await p.settle();
 for(const sample of [
  {...weather,retrievedAt:undefined},
  {...weather,retrievedAt:iso(start+minute)},
  {...weather,updated:iso(start-13*60*minute)},
  {...weather,updated:iso(start+minute)},
  {...weather,retrievedAt:iso(start-21*minute)},
  {...weather,periods:[{...first,endTime:iso(start-minute)}]}
 ])assert.deepEqual(plain(p.run('currentWeatherPeriods('+JSON.stringify(sample)+')')),[]);
 p.run('window.navigator={onLine:false};state.weather='+JSON.stringify(weather)+';renderWeather()');
 assert.equal(p.elements.get('weatherTemp').textContent,'—°');
 assert.match(p.elements.get('weatherSource').innerHTML,/current forecast unverified/);
 p.run('window.navigator={onLine:true};geoMap.focus={lat:FOCUS_AREAS.kirkwood.lat,lon:FOCUS_AREAS.kirkwood.lon};supplementalState.forecast={failed:false,data:{retrievedAt:'+JSON.stringify(weather.retrievedAt)+',reports:[{id:"kirkwood",name:"Kirkwood",gridElevationFt:8802,narrativeSequenceVerified:true,issuedAt:'+JSON.stringify(weather.updated)+',checkedAt:'+JSON.stringify(weather.retrievedAt)+',periods:'+JSON.stringify([first,later])+'}]}};renderWeather()');
 assert.equal(p.elements.get('weatherTemp').textContent,'28°');
 assert.match(p.elements.get('weatherFocusTitle').textContent,/Kirkwood/);
 p.run('supplementalState.forecast.data.retrievedAt='+JSON.stringify(iso(start-21*minute))+';renderWeather()');
 assert.equal(p.elements.get('weatherTemp').textContent,'—°');
 assert.match(p.elements.get('weatherFocusTitle').textContent,/Kirkwood/);
 assert.doesNotMatch(p.elements.get('weatherOutlook').innerHTML,/Next snow:|No snow in the available/);
});


test('focused map, shared page banner and Weather use the same exact current receipt and period',async()=>{
 const p=page({now:iso(start)});await p.settle();
 const report={id:'kirkwood',name:'Kirkwood',gridElevationFt:8802,narrativeSequenceVerified:true,issuedAt:weather.updated,checkedAt:weather.retrievedAt,periods:[first,later],source:weather.source};
 const feed={retrievedAt:weather.retrievedAt,reports:[report]};
 p.run("geoMap.focus=focusArea('kirkwood');geoMap.focusTab='mountains';window.navigator={onLine:true};window.auditFocusBanner={hidden:false,innerHTML:'',dataset:{pageFocus:'roads'}};document.querySelectorAll=s=>s==='[data-page-focus]'?[window.auditFocusBanner]:[]");
 const redraw=()=>p.run('renderWeather();renderLocalFocus()');
 const map=()=>p.elements.get('localFocusBody').innerHTML,banner=()=>p.run('window.auditFocusBanner.innerHTML');
 const set=(data,failed=false)=>p.run('supplementalState.forecast='+JSON.stringify({data,failed}));
 const rejected=()=>{
  assert.equal(p.elements.get('weatherTemp').textContent,'—°');
  assert.match(map(),/Nearby mountain weather forecast not verified yet/);
  assert.match(banner(),/Nearest mountain forecast currently unverified/);
  assert.doesNotMatch(map(),/Closest mountain weather forecast · Kirkwood/);
  assert.doesNotMatch(banner(),/28°F|40°F/);
 };
 set(feed);redraw();
 assert.equal(p.elements.get('weatherTemp').textContent,'28°');
 assert.match(map(),/Closest mountain weather forecast · Kirkwood/);
 assert.match(map(),/28°F.*40°F.*Checked/);
 assert.match(banner(),/Nearest mountain forecast: Kirkwood.*28°F.*checked/);
 assert.match(banner(),/This Afternoon \(/);
 p.clock.now=start+6*minute;redraw();
 assert.equal(p.elements.get('weatherTemp').textContent,'40°');
 assert.doesNotMatch(map(),/28°F/);
 assert.match(banner(),/40°F/);
 p.clock.now=start;
 for(const f of [
  {...feed,retrievedAt:undefined},
  {...feed,retrievedAt:iso(start-21*minute)},
  {...feed,retrievedAt:iso(start+minute),reports:[{...report,checkedAt:iso(start+minute)}]},
  {...feed,reports:[{...report,checkedAt:undefined}]},
  {...feed,reports:[{...report,checkedAt:iso(start-2*minute)}]},
  {...feed,reports:[report,report]},
  {...feed,reports:[{...report,issuedAt:iso(start+minute)}]},
  {...feed,reports:[{...report,periods:[{...first,endTime:iso(start-minute)}]}]},
  {...feed,reports:[{...report,unavailable:true}]}
 ]){set(f);redraw();rejected()}
 set(feed,true);redraw();rejected();
 set(feed);redraw();
 p.run('window.navigator.onLine=false;noteOffline()');rejected();
 p.run('window.navigator.onLine=true');set(feed);redraw();
 p.clock.now=start+21*minute;p.run('refreshWeatherOnResume()');rejected();
 await p.settle();rejected();
});
