import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseArchive,roadWarnings,archiveURL} from '../worker/road-evidence.js';
import {score} from '../scripts/forecast-skill.mjs';
import {page} from './page-harness.mjs';
const now='2026-12-29T22:30:00Z',ms=Date.parse(now);
test('IEM faults, missing flags, delayed data and suspicious zero Celsius never become a clear road',()=>{
 const header='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
 const rows=parseArchive([header,'CD025,2026-12-29 22:21:00,28,31.999989,Dry,,,,,,','CD043,2026-12-29 21:21:00,38,37.2,Wet,,,,,,','CD029,2026-12-29 22:21:00,28,36,Dry,,,,,,','CD028,2026-12-29 22:33:01,33,35,Dry,,,,,,'].join('\n'),[{name:'Hwy 50 at Echo Summit',reason:'sensor error'}],ms);
 assert.equal(rows.length,3);assert.equal(rows[0].samples.length,0);assert.equal(rows[1].reason,'Caltrans fault');assert.equal(rows[1].samples.length,0);assert.equal(rows[2].reason,'older than 30 minutes');assert.equal(rows[2].samples[0].condition,'Wet');
 assert.equal(new URL(archiveURL(ms)).searchParams.get('tz'),'UTC');
});
test('zone warnings retain Nevada scope and expiry without converting to roadway closures',()=>{
 const row={status:'Actual',geocode:{UGC:['NVZ002']},sent:now,event:'Storm',expires:new Date(ms+60000).toISOString()};
 const feed={features:[{properties:row}]};
 assert.equal(roadWarnings(feed,'SR-431',ms).length,1);assert.deepEqual(roadWarnings(feed,'I-80',ms),[]);assert.deepEqual(roadWarnings(feed,'SR-431',ms+60000),[]);
});
test('lead time scoring uses matching station, elevation, window and prior issues only',()=>{
 const k={id:'rose',band:'base',key:'REV/1/2',elevationFt:8000,station:'Sample',start:now,end:new Date(ms+86400000).toISOString(),source:'test'};
 const observations=[{...k,metric:'newSnowInches',inches:8},{...k,metric:'depth',inches:3}];
 const forecasts=[96,72,24,6].map((h,i)=>({...k,issue:new Date(ms-h*3600000).toISOString(),inches:10-i,low:7,high:9}));
 const r=score({forecasts,observations},ms+86400000);
 assert.deepEqual(r.groups.map(x=>x.bias),[-1,0,1]);assert.equal(r.groups[0].priorMAEOnPairs,0);assert.equal(r.groups[0].hitRate,1);assert.equal(r.groups[0].width,2);assert.equal(r.skipped.length,1);
 assert.equal(score({forecasts:forecasts.map(f=>({...f,station:'other'})),observations},ms+86400000).groups[0].bias,null);
});
test('a 25–40 minute crossing risks a 3 PM return and misses 2:45',async()=>{
 const a=page({now});await a.settle();
 a.run("Object.assign(tripBudget,{startBack:'14:30',transfer:'25',reserve:'15',last:'15:00'})");
 const get=()=>a.run("skiBudget('2026-12-29',['80'])");
 assert.match(get(),/2:55 PM.*3:10 PM.*Possible missed/);a.run("tripBudget.last='14:45'");assert.match(get(),/Too late/);
});
test('a manual delay moves the crossing through the stated closure and suppresses the ski budget',async()=>{
 const a=page({now});await a.settle();
 a.run("tripChoices.departure='2026-12-29T06:00';Object.assign(tripBudget,{closureAt:'08:00',cross:'105',delay:'0'})");
 const get=()=>a.run("skiBudget('2026-12-29',['80'])");
 assert.match(get(),/before your entered closure.*7:45 AM/);a.run("tripBudget.delay='30'");assert.match(get(),/at or after your entered closure.*8:15 AM/);
});
