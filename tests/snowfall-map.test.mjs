import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stormWindows,stormProviderIntervals} from '../worker/storms.js';
import {quantitativeSnowfallWindows,fetchSnowfallGridForecasts} from '../worker/observations.js';
const now=Date.parse('2026-12-22T22:35:00Z'),start=Date.parse('2026-12-23T00:00:00Z');
const values=Array.from({length:28},(_,i)=>({validTime:new Date(start+i*21600000).toISOString()+'/PT6H',value:25.4}));
const grid={updateTime:'2026-12-22T21:00:00Z',elevation:{unitCode:'wmoUnit:m',value:2802.0264},snowfallAmount:{uom:'wmoUnit:mm',values}};
test('NWS forecast windows total complete six-hour intervals, using a common start and actual grid elevation',()=>{
 const r=quantitativeSnowfallWindows(grid,now);
 assert.equal(r.gridElevationFt,9193);
 assert.deepEqual(r.windows.map(w=>w.inches),[4,8,12,16,20,24,28]);
 assert.equal(r.windows[6].start,'2026-12-23T00:00:00.000Z');
 assert.equal(r.windows[6].end,'2026-12-30T00:00:00.000Z');
});
test('Missing, null, overlapping, unsupported and stale grid data cannot become zero or a complete total',()=>{
 const calc=(values,patch={})=>quantitativeSnowfallWindows({...grid,...patch,snowfallAmount:{...grid.snowfallAmount,values}},now);
 assert.equal(calc(values.slice(0,25)).windows[6].inches,null);
 assert.equal(calc(values.slice(0,25)).windows[6].partialInches,25);
 assert.equal(calc(values.filter((_,i)=>i!==2)).windows[0].inches,null);
 assert.equal(calc(values.map((v,i)=>i===0?{...v,value:null}:v)).windows[0].inches,null);
 assert.equal(calc([...values,values[0]]).windows[0].inches,4,'exact duplicate counts once');
 assert.equal(calc([...values,{...values[0],value:12.7}]).windows[0].inches,null,'conflicting overlaps stay unknown');
 assert.equal(calc(values,{updateTime:'2026-12-21T21:00:00Z'}).windows[0].inches,null);
 assert.equal(quantitativeSnowfallWindows({...grid,snowfallAmount:{...grid.snowfallAmount,uom:'unknown'}},now).windows[0].inches,null);
 assert.equal(calc(values.map(v=>({...v,value:0}))).windows[0].inches,0);
 assert.equal(calc([{validTime:new Date(start-21600000).toISOString()+'/PT12H',value:25.4},...values.slice(1)]).windows[0].inches,null);
});
test('six separately identified NWS locations and direct sources, including when one source fails',async()=>{
 const result=await fetchSnowfallGridForecasts(async url=>{if(url.endsWith('37,80'))throw Error();return {properties:grid}},now);
 assert.equal(result.reports.length,6);
 assert.equal(result.reports.find(r=>r.id==='heavenly').unavailable,true);
 assert.equal(result.reports.find(r=>r.id==='alpine').source,'https://api.weather.gov/gridpoints/STO/89,85');
 assert.equal(result.reports.find(r=>r.id==='palisades').source,'https://api.weather.gov/gridpoints/STO/88,87');
});
const html=fs.readFileSync('app.html','utf8');
const layout=vm.runInNewContext(html.slice(html.indexOf('function layoutGeoSnow('),html.indexOf('function renderGeoMap()'))+'\nlayoutGeoSnow');
test('all six close snow badges stay separate and inside the map on desktop and narrow screens',()=>{
 const p=[['kirkwood',476,470],['heavenly',555,350],['northstar',434,185],['alpine',393,245],['palisades',384,231],['rose',560,180]].map(([area,x,y])=>({area,x,y}));
 const roads=[{x:400,y:205},{x:430,y:240},{x:470,y:360},{x:390,y:275},{x:500,y:410}];
 for(const scale of [1,1.16]){
  const out=layout(p,roads,{x:0,y:0,width:680,height:620},scale);
  assert.equal(out.length,6);
  for(const a of out){
   assert.ok(a.x>=73*scale&&a.x<=680-73*scale&&a.y>=38*scale&&a.y<=620-57*scale);
   for(const b of out.filter(r=>r!==a))assert.ok(Math.abs(a.x-b.x)>=153*scale||Math.abs(a.y-b.y)>=102*scale);
   assert.equal(a.anchorX,a.report.x);assert.equal(a.anchorY,a.report.y);
  }
 }
});
test('map offers depth and each cumulative day independently, with explicit forecast freshness and source',()=>{
 for(let i=0;i<=7;i++)assert.match(html,new RegExp('data-snow-days="'+i+'"'));
 assert.match(html,/\/api\/snowfall-forecast/);
 assert.match(html,/NWS quantitative forecast · not measured snowfall/);
 assert.match(html,/geo-snow-link/);
});
const pastWindows=vm.runInNewContext(html.slice(html.indexOf('function comparedSnowValue('),html.indexOf('function snowStationsFingerprint('))+html.slice(html.indexOf('function snowFieldStatus('),html.indexOf('let snowReportSort='))+html.slice(html.indexOf('function pastSnowRange('),html.indexOf('function buildGeoRecords()'))+'\npastSnowWindows');
test('past snow uses exact official rolling windows and never depth or storm totals',()=>{
 const w=pastWindows({last24:'0',last48:'23',last7:'23',base:'70',storm:'99'});
 assert.equal(w[0].kind,'reported');assert.equal(w[0].display,'0″');
 assert.equal(w[1].display,'23″');assert.equal(w[6].display,'23″');
 for(const j of [2,3,4,5]){assert.equal(w[j].kind,'bounded');assert.equal(w[j].display,'≈23″')}
 const missing=pastWindows({last24:'1-2',storm:'14-17',base:'55'});
 assert.equal(missing[0].display,'1–2″');assert.ok(missing.slice(1).every(x=>x.kind==='missing'));
 const noReport=pastWindows({last24:null,last48:'',last7:'N/A',storm:'5',base:'10'});
 assert.ok(noReport.every(x=>x.kind==='missing'));
});
test('past snow bounds use only same-station, nested cumulative windows; contradictions prevent inferences',()=>{
 const w=pastWindows({last24:'4',last72:'12',last7:'25'});
 assert.equal(w[1].display,'4–12″');assert.equal(w[4].display,'12–25″');
 assert.equal(w[2].kind,'reported');
 const inconsistent=pastWindows({last24:'21',last48:'3',last7:'25'});
 assert.equal(inconsistent[2].kind,'missing');
 assert.equal(pastWindows({last24:'5–2'})[0].kind,'error');
 assert.equal(pastWindows({last4:'12',last5:'13',last6:'14'})[4].display,'13″');
});
test('past buttons are distinct from forecast and preserve unavailable states and report time',()=>{
 for(let i=1;i<=7;i++)assert.match(html,new RegExp('data-past-days="'+i+'"'));
 assert.match(html,/geoMap\.pastDays=0;geoMap\.snowDays=Number/);
 assert.match(html,/geoMap\.snowDays=0;geoMap\.pastDays=Number/);
 assert.match(html,/Official resort new snowfall · report-relative rolling windows/);
 assert.match(html,/not a separately measured/);
 assert.match(html,/Source updated /);
});

test('each daily forecast uses its own exact window, independently of missing earlier data',()=>{const r=quantitativeSnowfallWindows({...grid,snowfallAmount:{...grid.snowfallAmount,values:values.filter((_,i)=>i!==1).map((v,i)=>({...v,value:i>=3?50.8:25.4}))}},now);assert.equal(r.dailyWindows[0].inches,null);assert.equal(r.dailyWindows[1].inches,8);assert.equal(r.dailyWindows[1].start,'2026-12-24T00:00:00.000Z');assert.equal(r.dailyWindows[1].end,'2026-12-25T00:00:00.000Z');});

test('F03 exact rolling gap and complete cumulative window coverage, with no interpolation',()=>{
 const r=quantitativeSnowfallWindows({...grid,snowfallAmount:{...grid.snowfallAmount,values:values.slice(0,5).filter((_,i)=>i!==2)}},now);
 assert.equal(r.windows[0].inches,null);assert.deepEqual(r.windows[0].coverage,{windowHours:24,coveredHours:18,missingHours:6,knownInches:3,gaps:[{start:new Date(start+12*3600000).toISOString(),end:new Date(start+18*3600000).toISOString()}]});
 assert.equal(r.dailyWindows[1].inches,null);assert.equal(r.dailyWindows[1].coverage.windowHours,24);assert.equal(r.dailyWindows[1].coverage.coveredHours,6);
 for(let i=1;i<7;i++){const w=r.windows[i];assert.equal(w.coverage.windowHours,24*(i+1));assert.equal(w.coverage.coveredHours,24);assert.equal(w.coverage.knownInches,4);assert.equal(w.inches,null);}
 assert.equal(r.dailyWindows[6].coverage.coveredHours,0);assert.equal(r.dailyWindows[6].coverage.knownInches,null);
});


test('malformed snowfall inventory cannot be dropped to publish a complete total or archive intervals',async()=>{
 for(const bad of [{validTime:'not-a-time',value:12},{validTime:values[0].validTime,value:-1},{validTime:values[0].validTime},{validTime:values[0].validTime,value:'10'},null,{validTime:values[0].validTime.replace('PT6H','PT999999999999999H'),value:1}]){
  const raw={...grid,snowfallAmount:{...grid.snowfallAmount,values:[...values,bad]}};
  const summary=quantitativeSnowfallWindows(raw,now);
  assert.equal(summary.stale,true);assert.ok(summary.windows.every(w=>w.inches===null&&w.partialInches===null));
  assert.deepEqual(stormProviderIntervals(raw),[]);assert.deepEqual(stormWindows(raw,null,now).intervals,[]);
 }
 const result=await fetchSnowfallGridForecasts(async url=>({properties:{...grid,...(url.endsWith('37,80')?{gridId:'REV',gridX:36,gridY:80}:{})}}),now);
 assert.equal(result.reports.find(r=>r.id==='heavenly').unavailable,true);
});