import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import {page,heavenly} from './page-harness.mjs';
const now='2026-12-25T17:08:00Z',said=amount=>'Snow. Cloudy, with a high near 39. New snow accumulation of '+amount+' possible.';
const period=(name,startTime,temperature,detailedForecast,shortForecast='Snow')=>({name,startTime,endTime:new Date(Date.parse(startTime)+43200000).toISOString(),temperature,temperatureUnit:'F',detailedForecast,shortForecast});
const words=html=>html.replace(/<[^>]+>/g,' ').replace(/&lt;/g,'<').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
test('snow inches lead each forecast row, and nothing below repeats the rows',()=>{
 const app=page({now}),outlook=()=>app.elements.get('weatherOutlook').innerHTML;
 app.run('state.weather='+JSON.stringify({updated:'2026-12-25T11:30:00Z',retrievedAt:now,periods:[period('Tonight','2026-12-26T02:00:00Z',31,said('less than half an inch')),period('Saturday','2026-12-26T14:00:00Z',40,'Partly sunny, with a high near 40.','Partly Sunny'),period('Saturday Night','2026-12-27T02:00:00Z',39,said('3 to 7 inches'))]})+';renderOutlook()');
 const rows=[...outlook().matchAll(/<div class="weather-period">(.*?)<\/div>/g)].map(m=>words(m[1]));
 assert.deepEqual(rows,['Tonight (Dec 25) Snow. Cloudy, with a high near 39. <½ in 31°F','Saturday (Dec 26) Partly sunny, with a high near 40. 40°F','Saturday Night (Dec 26) Snow. Cloudy, with a high near 39. 3–7 in 39°F']);
 assert.match(outlook(),/<strong>3–7 in<\/strong><span>39°F<\/span>/);assert.match(words(outlook()),/Next snow: Tonight \(Dec 25\), <½ in · snow in 2 of 3 forecast periods/);
 assert.doesNotMatch(outlook(),/Snow periods|Above freezing|below freezing|New snow accumulation/);assert.match(outlook(),/NWS issued Dec 25/,'the age of the forecast stays');
});
test('amounts come only from the weather service’s own sentence',()=>{
 const app=page({now}),read=text=>app.run('periodSnow('+JSON.stringify({detailedForecast:text})+')');
 for(const [amount,short] of [['1 to 3 inches','1–3 in'],['10 to 14 inches','10–14 in'],['around one inch','~1 in'],['around 3 inches','~3 in'],['less than half an inch','<½ in'],['less than a half inch','<½ in'],['less than one half inch','<½ in'],['less than one inch','<1 in'],['1 to 2 feet','1–2 feet']])assert.equal(read(said(amount)),short,amount);
 for(const text of ['','Snow likely.','Little or no snow accumulation expected.','New ice accumulation of less than a 0.1 of an inch possible.'])assert.equal(read(text),'',text);
});
const trails=[{id:'t1',name:'Ridge Run',status:'Open',difficulty:'Intermediate'},{id:'t2',name:'Canyon',status:'Closed',difficulty:'Advanced'}];
async function mountainPage(){const app=page({now});app.feeds.lifts=[heavenly(app.run,{2775:'Hold'},{now:Date.parse(now),trails})];await app.open();app.run("navigate('resort/heavenly')");await app.settle();const html=()=>app.elements.get('mountainLiveOps').innerHTML;
 return {app,html,buttons:()=>[...html().matchAll(/<button[^>]*data-watch-kind="(\w+)" data-watch-area="(\w+)" data-watch-point="([^"]*)" data-watch-name="([^"]*)"[^>]*aria-pressed="(\w+)">([^<]*)</g)].map(m=>({kind:m[1],point:m[3],name:m[4],on:m[5]==='true',text:m[6],label:m[0].match(/aria-label="([^"]*)"/)?.[1]}))}}
test('every lift and trail on a mountain page has its own watch button, and the whole-mountain ones say what they watch',async()=>{
 const {app,buttons}=await mountainPage(),lifts=app.feeds.lifts[0].lifts,own=buttons().filter(b=>b.point);
 assert.deepEqual(buttons().filter(b=>!b.point).map(b=>b.text),['Watch all lifts on screen','Watch all terrain on screen']);
 assert.deepEqual(own.filter(b=>b.kind==='lifts').map(b=>b.point),lifts.map(l=>l.id));assert.deepEqual(own.filter(b=>b.kind==='terrain').map(b=>[b.point,b.label]),[['t1','Watch on screen: Heavenly · Ridge Run'],['t2','Watch on screen: Heavenly · Canyon']]);
 assert.equal(new Set(buttons().map(b=>b.label||b.text)).size,buttons().length,'no two buttons read the same');
});
test('a lift watched on the mountain page is the same watch on the lifts page',async()=>{
 const {app,buttons}=await mountainPage(),sky=buttons().find(b=>b.point==='2775');
 app.press({watchKind:sky.kind,watchArea:'heavenly',watchPoint:sky.point,watchName:sky.name});app.run("navigate('resort/heavenly')");await app.settle();
 assert.deepEqual(buttons().filter(b=>b.on).map(b=>[b.point,b.text]),[['2775','Watching on screen']]);assert.deepEqual(JSON.parse(app.storage.get('ts-extraWatches')).map(w=>[w.kind,w.area,w.point]),[['lifts','heavenly','2775']]);
 app.run("navigate('lifts/heavenly')");await app.settle();assert.equal(app.run("extraSelected('lifts','heavenly','2775')"),true);
 app.press({watchKind:'lifts',watchArea:'heavenly',watchPoint:'2775',watchName:sky.name});assert.equal(app.run('extraWatches.length'),0);
});
test('open lift and trail lists stay open when the reports refresh, and close on another mountain',async()=>{
 const {app,html}=await mountainPage(),root=app.elements.get('mountainLiveOps'),lists=()=>[...html().matchAll(/<details class="op-mountain-list"( open)?>/g)].map(m=>!!m[1]);
 assert.deepEqual(lists(),[false,false]);root.querySelectorAll=()=>[{open:true},{open:false}];app.run('renderMountainOperations()');assert.deepEqual(lists(),[true,false]);
 root.dataset.area='kirkwood';app.run('renderMountainOperations()');assert.deepEqual(lists(),[false,false]);
});
// The table of six resorts is wider than a phone. It has its own sideways scroll, and these rules keep it from widening the whole page.
test('the resort snow table scrolls inside its card instead of widening the page on phones and tablets',()=>{
 const css=fs.readFileSync('app.html','utf8').match(/<style>([\s\S]*?)<\/style>/)[1],phone=css.slice(css.indexOf('@media(max-width:720px)'));
 assert.match(css,/\.forecast-table-scroll\{overflow-x:auto;/);assert.match(css,/\.right-stack,\.right-stack>\*\{min-width:0\}/);
 assert.match(phone,/\.right-stack\{display:flex;align-items:stretch\}/);assert.match(css,/\.heading\{align-items:start;flex-wrap:wrap\}/);
});
