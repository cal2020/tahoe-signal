import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchPassWeather} from '../worker/pass-weather.js';
import {page,mountain} from './page-harness.mjs';

const now=Date.parse('2026-12-29T01:04:00Z'),hour=3600000;
const stamp=n=>new Date(now-240000+n*hour).toISOString();
const period=n=>({startTime:stamp(n),endTime:stamp(n+1),temperature:32+n,temperatureUnit:'F',shortForecast:'Snow',windSpeed:'15 mph',windDirection:'SW'});
const sample=async({unknown=false,stale=false,duplicate=false}={})=>fetchPassWeather(async url=>{
 const u=new URL(url);
 assert.equal(u.origin,'https://api.weather.gov');
 if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:url.includes('39.3390')?26:31,gridY:76}};
 if(url.includes('/alerts/'))return {features:[{properties:{status:'Actual',onset:stamp(8),ends:stamp(12),expires:stamp(10),event:'Blizzard Warning'}}]};
 if(unknown&&url.includes('/31,'))throw Error('unavailable');
 if(url.endsWith('/forecast/hourly'))return {properties:{updateTime:stamp(stale?-15:-1),elevation:{unitCode:'wmoUnit:m',value:url.includes('/26,')?2153.1072:2446.9344},periods:[period(0),period(1),period(8),...(duplicate?[period(1)]:[])]}};
 return {properties:{updateTime:stamp(-1),windGust:{uom:'wmoUnit:km_h-1',values:[{validTime:stamp(1)+'/PT2H',value:32}]},snowLevel:{uom:'wmoUnit:m',values:[{validTime:stamp(1)+'/PT30M',value:2000}]}}};
},now);

test('the two passes retain separate forecast elevations and only matched hours receive gust and snow level values',async()=>{
 const d=await sample(),[donner,echo]=d.passes;
 assert.equal(donner.elevationFt,7064);assert.equal(echo.elevationFt,8028);
 assert.equal(donner.hours[0].gustMph,null);assert.equal(donner.hours[1].gustMph,20);
 assert.equal(donner.hours[1].snowLevelFt,null);
 assert.equal(echo.warnings[0].event,'Blizzard Warning');
 const partial=await sample({unknown:true});
 assert.equal(partial.passes[1].unavailable,true);assert.equal(partial.passes[1].warnings.length,1);
 assert.equal(partial.passes[0].hours.length,3);
 assert.ok((await sample({stale:true})).passes.every(p=>p.unavailable));
 assert.deepEqual((await sample({duplicate:true})).passes[0].hours.map(h=>h.temperature),['32°F','40°F']);
});
test('Plan compares separate Pacific hours, preserves gaps, and never presents forecast conditions as a route clearance',async()=>{
 const app=page({now:stamp(0)});await app.settle();
 app.run('passPlan.data='+JSON.stringify(await sample())+';passPlan.hours={"80":'+Date.parse(stamp(1))+',"50":'+Date.parse(stamp(8))+'}');
 const card=road=>app.run("passCard('"+road+"',Date.now())");
 assert.match(card('80'),/33°F.*7,064 ft grid.*Gust 20 mph/s);assert.doesNotMatch(card('80'),/Blizzard Warning/);
 assert.match(card('50'),/Blizzard Warning.*40°F.*8,028 ft grid/s);assert.doesNotMatch(card('50'),/safest|safe to leave|all clear/i);
 app.run('passPlan.hours["80"]='+Date.parse(stamp(2)));
 assert.match(card('80'),/Hourly forecast unavailable/);
 app.clock.now+=20*60000;
 assert.doesNotMatch(card('50'),/40°F|Blizzard Warning/);assert.match(card('50'),/Alert coverage incomplete/);
});
test('a failed lift refresh cannot keep recommending a lodge switch or call it live',async()=>{
 const app=page({now:'2026-12-28T19:00:00Z'});
 app.feeds.lifts=[mountain(app.run,'heavenly',{2775:'Hold'},{now:app.clock.now})];
 await app.open('heavenly');
 app.run('liftView.reports.heavenly.failedRefresh=true;renderDayPlan()');
 assert.match(app.words(),/Last known lift status/);assert.doesNotMatch(app.words(),/Switch to|Lift status now/);
});
