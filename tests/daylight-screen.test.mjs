import test from 'node:test';
import assert from 'node:assert/strict';
import {screenPassForecast} from '../worker/pass-weather.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T16:00:00Z'),hour=3600000,at=n=>now+n*hour;
const sample=(n,more={})=>({start:at(n),end:at(n+1),daylight:true,temperatureF:36,gustMph:25,precipChance:10,forecast:'Mostly Sunny',...more});
const pass=(hours,extra={})=>({road:'80',issuedAt:new Date(now-60000).toISOString(),gridIssuedAt:new Date(now-60000).toISOString(),gridElevationDifferenceFt:-44,warnings:[],incomplete:false,hours,...extra});
test('only consecutive complete daylight forecast hours qualify, with no assumption of route clearance',()=>{
 const p=pass([sample(0),sample(1,{daylight:false}),sample(2),sample(3),sample(4),sample(5,{temperatureF:31}),sample(7),sample(8)]);
 assert.deepEqual(screenPassForecast(p,now).windows,[{start:at(2),end:at(5)}]);
 const split=screenPassForecast(pass([sample(2),sample(3,{precipChance:null}),sample(4),sample(5)]),now);
 assert.equal(split.windows.length,0);assert.equal(split.unknown,1);
});
test('blizzard warning, missing alert coverage, stale forecast or wrong elevation cannot generate a candidate',()=>{
 const hours=[sample(1),sample(2),sample(3),sample(4),sample(5)];
 const d=screenPassForecast(pass(hours,{warnings:[{event:'Blizzard Warning',start:at(2),end:at(4),expires:at(3)}]}),now);
 assert.equal(d.warningBlocked,2);assert.equal(d.windows.length,0);
 for(const extra of [{incomplete:true},{gridElevationDifferenceFt:-925},{issuedAt:new Date(now-13*hour).toISOString()}])assert.equal(screenPassForecast(pass(hours,extra),now).windows.length,0);
});
test('precipitation, fog, freezing and high gusts are distinct forecast blockers',()=>{
 const p=pass([sample(0,{forecast:'Fog'}),sample(1,{forecast:'Snow Likely'}),sample(2,{temperatureF:32}),sample(3,{gustMph:31}),sample(4,{precipChance:21})]);
 assert.equal(screenPassForecast(p,now).weatherBlocked,5);
});
test('pass screen explicitly distinguishes forecast candidate from a departure or clearance',async()=>{
 const a=page({now:new Date(now).toISOString()});await a.settle();
 const p=pass([sample(1),sample(2),sample(3)]);p.weatherScreen=screenPassForecast(p,now);
 const html=a.run('passWindowMarkup('+JSON.stringify(p)+',Date.now())');
 assert.match(html,/Earliest lower-hazard daylight pass forecast/);assert.match(html,/not official driving limits/);assert.match(html,/cannot establish a departure time or road clearance/);
 a.clock.now+=2*hour;
 assert.doesNotMatch(a.run('passWindowMarkup('+JSON.stringify(p)+',Date.now())'),/Earliest lower-hazard/);
});


test('a cached candidate stops being eligible when the independent gust grid expires, despite a fresh hourly issue',async()=>{
 const a=page({now:new Date(now).toISOString()});await a.settle();
 const p=pass([sample(1),sample(2),sample(3),sample(4)],{gridIssuedAt:new Date(now-12*hour+5*60000).toISOString()});
 p.weatherScreen=screenPassForecast(p,now);
 assert.match(a.run('passWindowMarkup('+JSON.stringify(p)+',Date.now())'),/Earliest lower-hazard daylight/);
 a.clock.now+=6*60000;
 assert.match(a.run('passWindowMarkup('+JSON.stringify(p)+',Date.now())'),/No verified daylight pass window.*Gust grid stale/);
});

test('conditional departure translates the traveler duration to the matched pass window, without inventing road travel times',async()=>{
 const a=page({now:new Date(now).toISOString()});await a.settle();
 const summit=pass([sample(4),sample(5),sample(6),sample(7)]);summit.weatherScreen=screenPassForecast(summit,now);
 const origin={...pass([sample(1),sample(2),sample(3),sample(4),sample(5)]),name:'Reno',elevationFt:4495};
 function calc(p=summit,o=origin,minutes=90){return JSON.parse(a.run('JSON.stringify(departureForecastWindows('+JSON.stringify(p)+','+JSON.stringify(o)+','+JSON.stringify(minutes)+',Date.now()))'))}
 assert.deepEqual(calc(),[{start:at(3),end:at(6),arrival:at(4.5),arrivalEnd:at(7.5)}]);
 for(const minutes of ['',0,45,NaN,Infinity,721])assert.deepEqual(calc(summit,origin,minutes),[]);
 assert.deepEqual(calc(summit,{...origin,incomplete:true}),[]);
 assert.deepEqual(calc(summit,{...origin,gridIssuedAt:new Date(now-13*hour).toISOString()}),[]);
 assert.deepEqual(calc(summit,{...origin,archiveConstraint:{hourly:'older-issue'}}),[]);
 assert.deepEqual(calc(summit,{...origin,hours:[sample(3,{daylight:false}),sample(4,{forecast:'Rain'}),sample(5,{temperatureF:32})]}),[]);
 assert.deepEqual(calc(summit,{...origin,hours:[sample(3),sample(3)]}),[]);
 assert.deepEqual(calc(summit,{...origin,warnings:[{event:'Flood Warning',start:at(3),end:at(6),expires:at(3)}]}),[]);
 assert.deepEqual(calc({...summit,weatherScreen:{windows:[],reason:'elevation-mismatch'}}),[]);
 a.run('passPlan.departure["80"]={origin:"Reno",minutes:"90"}; corridorPlan.data["80"]='+JSON.stringify({retrievedAt:new Date(now).toISOString(),points:[origin]}));
 const markup=a.run('departureMarkup("80",'+JSON.stringify(summit)+',Date.now())');
 assert.match(markup,/Earliest conditional daylight departure forecast/);
 assert.match(markup,/Dec 31 at 11:00 AM PT|Dec 31, 11:00 AM PT/);
 assert.match(markup,/Unverified coverage/);
 assert.match(markup,/Not a recommended departure/);
 a.clock.now+=16*60000;
 assert.doesNotMatch(a.run('departureMarkup("80",'+JSON.stringify(summit)+',Date.now())'),/Earliest conditional daylight departure forecast/);
});
