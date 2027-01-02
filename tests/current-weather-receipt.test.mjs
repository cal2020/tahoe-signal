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
 p.run('window.navigator.onLine=true');set(feed);redraw();rejected();
 p.run('wasOffline=false');redraw();assert.equal(p.elements.get('weatherTemp').textContent,'28°');
 p.clock.now=start+21*minute;p.run('refreshWeatherOnResume()');rejected();
 await p.settle();rejected();
});


test('focused Nevada and map snow receipts are dated references throughout offline and reconnect',async()=>{
 const p=page({now:iso(start)});await p.settle();
 const segment={direction:'Westbound',segment:'Stateline to Spooner Junction',status:'Road Closed',observedAt:weather.retrievedAt};
 const nv={retrievedAt:weather.retrievedAt,groups:[{route:'US-50',segments:[segment]}]};
 const report={id:'heavenly',issuedAt:weather.updated,observedAt:weather.retrievedAt,stations:[{name:'Reporting stake',last24:8}]};
 const forecast={id:'heavenly',name:'Heavenly',issuedAt:weather.updated,windows:[{days:1,start:iso(start+minute),end:iso(start+1441*minute),inches:6}]};
 const station={id:'heavenly',name:'Local snowpack station',depth:24,measuredAt:weather.retrievedAt};
 p.run('window.navigator={onLine:true};wasOffline=false;geoMap.focus=focusArea("heavenly");geoMap.focusTab="roads";snowFocusFailed=false;snowSnapshot='+JSON.stringify({reports:[report]})+
  ';supplementalState.nevada='+JSON.stringify({failed:false,data:nv})+
  ';geoMap.forecastFailed=false;geoMap.forecast={reports:[{...'+JSON.stringify(forecast)+',lat:FOCUS_AREAS.heavenly.lat,lon:FOCUS_AREAS.heavenly.lon}]};supplementalState.stations={failed:false,data:{stations:[{...'+JSON.stringify(station)+',lat:FOCUS_AREAS.heavenly.lat,lon:FOCUS_AREAS.heavenly.lon}]} };renderLocalFocus()');
 const local=()=>p.elements.get('localFocusBody').innerHTML,road=()=>p.elements.get('localRoadDetails').innerHTML;
 const record=(mode)=>plain(p.run('geoMap.pastDays='+Number(mode==='past')+';geoMap.snowDays='+Number(mode==='forecast')+';buildGeoRecords().find(r=>r.area==="heavenly"&&r.kind==='+JSON.stringify(mode==='past'?'pastSnowfall':mode==='forecast'?'snowfall':'station')+')'));
 assert.match(local(),/Westbound · Stateline to Spooner Junction · Road Closed/);
 assert.doesNotMatch(local(),/Earlier notice/);
 assert.equal(record('past').older,false);
 assert.equal(record('forecast').known,true);
 assert.equal(record('depth').older,false);
 p.run('window.navigator.onLine=false;wasOffline=true');
 for(const phase of ['offline','reconnecting']){
  p.run('geoMap.focusTab="roads";renderLocalFocus()');
  for(const markup of [local(),road()]){
   assert.match(markup,/Last known Nevada 511 listings · Current conditions unverified/,phase);
   assert.match(markup,/Westbound · Stateline to Spooner Junction · Unknown · Earlier notice · Road Closed/,phase);
  }
  p.run('geoMap.focusTab="mountains";geoMap.pastDays=1;renderLocalFocus()');
  assert.match(local(),/Last known · Past 1d new snow:<\/strong> Reporting stake: 8″/,phase);
  assert.match(local(),/Current lift status unverified/,phase);
  assert.equal(record('past').known,true,phase);
  assert.equal(record('past').older,true,phase);
  assert.equal(record('forecast').known,false,phase);
  assert.equal(record('depth').known,true,phase);
  assert.equal(record('depth').older,true,phase);
  assert.match(record('depth').label,/Last known · 24″ measured depth/,phase);
  p.run('window.navigator.onLine=true');
 }
 p.run('wasOffline=false;geoMap.focusTab="roads";renderLocalFocus()');
 assert.doesNotMatch(local(),/Last known Nevada 511 listings|Earlier notice/);
 assert.equal(record('forecast').known,true);
 assert.equal(record('past').older,false);
 assert.equal(record('depth').older,false);
 assert.deepEqual(plain(p.run('snowSnapshot.reports[0]')),report);
 assert.deepEqual(plain(p.run('supplementalState.nevada.data.groups[0].segments[0]')),segment);
});
