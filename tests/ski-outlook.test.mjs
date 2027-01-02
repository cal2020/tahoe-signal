import test from 'node:test';
import {readFileSync} from 'node:fs';
import {checkCapturedSkiChoice,referenceSkiChoice,compareChoiceDocument} from '../scripts/ski-choice-replay.mjs';
import assert from 'node:assert/strict';
import {skiOutlookGrid,skiOutlookWindows} from '../worker/ski-outlook.js';
import {fetchStormBrief} from '../worker/storms.js';
import {forecastPoints,fetchForecastBand} from '../worker/forecast-history.js';
import {database} from './database.mjs';
import {page,plain} from './page-harness.mjs';
const h=3600000,now=Date.parse('2027-01-01T02:50:00Z'),iso=t=>new Date(t).toISOString();
const start=Date.parse('2026-12-31T12:00:00Z'),end=start+10*24*h;
function rows(value,step=1){return Array.from({length:(end-start)/(step*h)},(_,i)=>({validTime:iso(start+i*step*h)+'/PT'+step+'H',value:typeof value==='function'?value(start+i*step*h):value}))}
const data={updateTime:iso(now-h),elevation:{unitCode:'wmoUnit:m',value:2500},
 temperature:{uom:'wmoUnit:degC',values:rows(-5)},windGust:{uom:'wmoUnit:km_h-1',values:rows(32.18688)},skyCover:{uom:'wmoUnit:percent',values:rows(30)},
 snowLevel:{uom:'wmoUnit:m',values:rows(1200)},snowfallAmount:{uom:'wmoUnit:mm',values:rows(25.4,6)},
 weather:{values:rows([{weather:'snow',coverage:'likely',intensity:'light'}])}};
const report=(band,id,changes={})=>{
 const p={...data,...changes},grid=skiOutlookGrid(p,now,false),r={...forecastPoints(band).find(x=>x.id===id),gridElevationFt:8202,issuedAt:data.updateTime,alerts:[],alertsUnavailable:false,stale:false,unavailable:false,skiOutlook:grid,history:[]};
 return r;
};
// Controlled full-elevation fixtures use synthetic distinct cells and
// increasing heights. Production catalog reuse is exercised separately.
const feeds=({actualCells=false}={})=>Object.fromEntries(['base','mid','upper'].map((b,i)=>[b,{band:b,retrievedAt:iso(now),historyAvailable:true,reports:forecastPoints(b).map((s,j)=>({...report(b,s.id),...(actualCells?{}:{x:200+j*10+i,y:100,gridElevationFt:[6500,8202,9000][i]})}))}]));
// Replay already completed forecast reads, not the unrelated initial 503 startup fetch.
function browser(f,opts={}){const p=page({now:iso(now),initialHidden:true,...opts});p.run('document.hidden=false;wxState.data='+JSON.stringify(f.upper)+';wxState.failed=false;wxBands.base='+JSON.stringify(f.base)+';wxBands.mid='+JSON.stringify(f.mid));return p}
test('ski windows use the next seven Pacific dates, exact ski hours and DST-safe preceding night',()=>{
 const a=skiOutlookWindows(now);assert.equal(a.length,7);assert.equal(a[0].date,'2027-01-01');assert.equal(iso(a[0].dayStart),'2027-01-01T16:00:00.000Z');assert.equal(iso(a[0].dayEnd),'2027-01-02T00:00:00.000Z');
 assert.equal(iso(a[0].snowEnd),'2027-01-01T12:00:00.000Z');assert.equal(a[0].snowEnd-a[0].snowStart,24*h);
 const spring=skiOutlookWindows(Date.parse('2027-03-13T23:00Z'))[0],fall=skiOutlookWindows(Date.parse('2027-11-06T23:00Z'))[0];
 assert.equal(spring.dayStart-spring.nightStart,13*h);assert.equal(fall.dayStart-fall.nightStart,15*h);assert.equal(spring.dayEnd-spring.dayStart,8*h);assert.equal(fall.dayEnd-fall.dayStart,8*h);
});
test('signed temperatures, continuous weather, cloud, gust, snow level and whole snow buckets are computed without prorating',()=>{
 const r=skiOutlookGrid(data,now,false).days[0];assert.deepEqual(r.nightTemperature,{min:23,max:23});assert.deepEqual(r.dayTemperature,{min:23,max:23});assert.deepEqual(r.dayGust,{min:20,max:20});assert.deepEqual(r.morningCloud,{min:30,max:30});assert.deepEqual(r.snowLevel,{min:3937,max:3937});assert.equal(r.snow24.inches,4);assert.deepEqual(r.nightGust,{min:20,max:20});assert.deepEqual(r.nightSnowLevel,{min:3937,max:3937});assert.deepEqual(r.dayWeather,['snow']);assert.equal(r.refreezePossible,false);
 assert.equal(r.snowBuckets.length,1);assert.ok(Date.parse(r.snowBuckets[0].start)<=Date.parse(r.nightStart));assert.ok(Date.parse(r.snowBuckets[0].end)>=Date.parse(r.dayEnd));
 const blank=skiOutlookGrid({...data,snowfallAmount:{...data.snowfallAmount,values:data.snowfallAmount.values.slice(3)}},now,false).days[0];assert.equal(blank.snow24.inches,null);
 const warm=skiOutlookGrid({...data,temperature:{...data.temperature,values:rows(t=>t<Date.parse('2027-01-01T08:00Z')?3:-3)}},now,false).days[0];assert.equal(warm.refreezePossible,true);
});
test('gaps, overlapping incompatible states, nulls, unsupported units and incomplete windows never become dry or calm',()=>{
 const w=skiOutlookWindows(now)[0],ix=data.windGust.values.findIndex(x=>Date.parse(x.validTime.split('/')[0])===w.dayStart),a=data.windGust.values;
 for(const values of [a.filter((_,i)=>i!==ix),[...a,{...a[ix],value:60}],a.map((x,i)=>i===ix?{...x,value:null}:x)]){
  assert.equal(skiOutlookGrid({...data,windGust:{...data.windGust,values}},now,false).days[0].dayGust,null);
 }
 assert.equal(skiOutlookGrid({...data,temperature:{...data.temperature,uom:'degC'}},now,false).days[0].dayTemperature,null);
 assert.deepEqual(skiOutlookGrid({...data,weather:{values:rows([{weather:null,coverage:null,intensity:null}])}},now,false).days[0].dayWeather,[]);
 assert.equal(skiOutlookGrid({...data,weather:{values:rows(null)}},now,false).days[0].dayWeather,null);
 assert.deepEqual(skiOutlookGrid(data,now,true),{days:[]});
});
test('compare all 42 area-days and rank eligible dates deterministically, with distinct backup and exact same dates and bands',()=>{
 const f=feeds(),p=browser(f);p.run("state.locationFocus='heavenly'");
 const model=plain(p.run('wxSkiModel()'));assert.equal(model.rows.length,42);assert.equal(model.ranked.length,42);assert.equal(model.primary.key,'2027-01-01');assert.equal(model.backup.key,'2027-01-02');assert.equal(new Set(model.rows.map(x=>x.id)).size,6);
 const markup=p.run('wxSkiOutlookMarkup()');for(const label of ['Kirkwood','Heavenly','Northstar','Alpine Meadows','Palisades','Mt. Rose','Base','Mid-mountain','Upper mountain','Backup date','42 of 42'])assert.ok(markup.includes(label),label);
 assert.match(markup,/3\/3 distinct forecast cells/);assert.match(markup,/not a road, lift, avalanche or safety clearance/);
 p.run("wxSkiSelectedDate='2027-01-05';wxSkiDatePinned=true");assert.match(p.run('wxSkiOutlookMarkup()'),/value="2027-01-05" selected/);
});
test('qualifying a date needs all three current usable bands; warnings, high gusts, liquid weather, and high snow levels are explicit exclusions',()=>{
 const f=feeds(),d=f.upper.reports[0],base=f.base.reports[1],mid=f.mid.reports[2];d.alerts=[{event:'Blizzard Warning',onset:iso(now),ends:'2027-01-03T12:00:00Z',expires:iso(now+h)}];
 base.skiOutlook.days[0].dayGust.max=50;mid.skiOutlook.days[0].dayWeather=['rain'];
 f.upper.reports[3].skiOutlook.days[0].snowLevel.max=9000;f.upper.reports[4].skiOutlook.days[0].snow24.inches=null;f.base.reports[5].olderResponseAt=iso(now-2*h);
 const p=browser(f),m=plain(p.run('wxSkiModel()')),first=m.rows.filter(x=>x.key==='2027-01-01');
 assert.ok(first.every(x=>!x.eligible));assert.ok(first[0].reasons.some(x=>x.includes('Blizzard Warning')));assert.ok(first[1].reasons.some(x=>x.includes('40 mph')));assert.ok(first[2].reasons.includes('Non-snow weather type listed'));assert.ok(first[3].reasons.some(x=>x.includes('snow level')));assert.ok(first[4].reasons.some(x=>x.includes('24h snow')));assert.ok(first[5].reasons.some(x=>x.includes('disputed')));
 assert.ok(m.primary.key>'2027-01-01');
});
test('missing feed, duplicate dates, stale issue, same-issue conflict and misaligned clocks are never silently ranked',()=>{
 const f=feeds();f.base.retrievedAt=iso(now-20*60000);const p=browser(f);assert.equal(plain(p.run('wxSkiModel()')).ranked.length,0);
 const g=feeds(),x=g.upper.reports[0];x.skiOutlook.days.push(x.skiOutlook.days[0]);g.mid.reports[1].gridDisputes=[{start:iso(now)}];g.base.reports[2].skiOutlook.days[0].dayStart=iso(Date.parse(g.base.reports[2].skiOutlook.days[0].dayStart)+h);
 const b=browser(g),rows=plain(b.run('wxSkiModel()')).rows.filter(x=>x.key==='2027-01-01');assert.equal(rows[0].eligible,false);assert.equal(rows[1].eligible,false);assert.equal(rows[2].eligible,false);
});
test('snow revisions compare same band, grid, exact window and previous issue, including changed event identity',()=>{
 const f=feeds(),r=f.upper.reports[0],w=r.skiOutlook.days[1].snow24;
 const entry={id:r.id,band:r.band,key:[r.office,r.x,r.y,r.gridElevationFt].join('/'),issue:iso(now-3*h),eventId:'different',windows:[{...w,inches:2}]};
 r.history=[entry];const p=browser(f);assert.match(p.run('wxSkiRevision(wxState.data.reports[0],wxState.data.reports[0].skiOutlook.days[1].snow24)'),/Prior 2″ · \+2″/);
 r.history.push({...entry,windows:[{...w,inches:3}]});const b=browser(f);assert.equal(b.run('wxSkiRevision(wxState.data.reports[0],wxState.data.reports[0].skiOutlook.days[1].snow24)'),'Earlier same-window issue disputed');
});
test('forecast band API carries seven dates at the exact source grid, archive persists whole snow windows',async()=>{
 const db=database(),reader=async url=>url.includes('/alerts')?{features:[]}:url.endsWith('/forecast')?null:{properties:data};
 const r=await fetchForecastBand(db,reader,'base',now);
 assert.equal(r.reports.length,6);assert.ok(r.reports.every(x=>x.skiOutlook.days.length===7));
 const first=r.reports[0],w=first.skiOutlook.days[0].snow24;assert.equal(w.inches,4);
 assert.ok(first.history.some(x=>x.windows.some(y=>y.start===w.start&&y.end===w.end&&y.inches===w.inches)));
});

test('independent source verification detects wrong temperatures, missing fields, date mismatch and source issue changes',async()=>{
 const {compareSkiOutlook}=await import('../scripts/live-ski-outlook-agreement.mjs'),point=forecastPoints('upper')[0];
 const raw={properties:{...data,gridId:point.office,gridX:point.x,gridY:point.y}};
 const f=await fetchStormBrief(async url=>url.includes('/alerts')?{features:[]}:url.endsWith('/forecast')?null:raw,now,[point],false);
 const r=f.reports[0],ok=compareSkiOutlook(point,r,raw,now,f.retrievedAt);assert.equal(ok.state,'matched-source');assert.equal(ok.dates.length,7);
 const altered=structuredClone(r);altered.skiOutlook.days[0].dayTemperature.max=99;
 assert.equal(compareSkiOutlook(point,altered,raw,now,f.retrievedAt).dates[0].state,'field-mismatch');
 const misdated=structuredClone(r);misdated.skiOutlook.days[0].dayStart=iso(now+2*h);
 assert.equal(compareSkiOutlook(point,misdated,raw,now,f.retrievedAt).dates[0].state,'clock-mismatch');
 assert.equal(compareSkiOutlook(point,r,{properties:{...raw.properties,updateTime:iso(now)}},now,f.retrievedAt).state,'different-issue');
});

test('a missing current warning with an unresolved earlier official bulletin excludes otherwise qualifying ski dates',()=>{
 const f=feeds(),r=f.upper.reports[0];
 r.alerts=[];r.alertsUnavailable=true;r.zoneAlertCheck={state:'zone-history-unresolved'};
 r.priorSnowWarnings=[{event:'Blizzard Warning',sent:iso(now-4*h),expires:iso(now-h),ends:iso(now+30*h),source:'https://api.weather.gov/alerts/urn:oid:1.2.3.4'}];
 const p=browser(f),m=plain(p.run('wxSkiModel()')),k=m.rows.filter(x=>x.id===r.id);
 assert.equal(k.length,7);assert.ok(k.every(x=>!x.eligible&&!x.complete&&x.reasons.includes('Incomplete warning check')));
 assert.equal(m.ranked.length,35);assert.notEqual(m.primary.id,r.id);assert.match(p.run('wxSkiOutlookMarkup()'),/Incomplete warning check/);
});

test('mountain weather revisions match future grid windows, flag threshold changes, preserve conflicts and never use missing or older inputs',async()=>{
 const {mountainWeatherSnapshot,compareMountainWeather}=await import('../worker/mountain-weather-revisions.js');
 const point=forecastPoints('upper')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 const snapshot=(r,clock,issue=now-h)=>mountainWeatherSnapshot({...r,source,gridRead:{state:'direct'},issuedAt:iso(issue)},iso(clock));
 const a=report('upper',point.id),before=snapshot(a,now),b=structuredClone(a);
 b.skiOutlook.days[1].dayGust={min:39,max:41};
 b.skiOutlook.days[1].dayTemperature={min:31,max:33};
 b.skiOutlook.days[1].snowLevel=null;
 b.skiOutlook.days[1].morningCloud={min:31,max:32};
 b.skiOutlook.days[1].dayWeather=['rain'];
 const next=now+18*60000,after=snapshot(b,next,now);
 const c=compareMountainWeather(after,before,null,iso(next));
 assert.equal(c.state,'partial');assert.deepEqual(c.changes.map(x=>x.field).sort(),['dayGust','dayTemperature','dayWeather']);
 assert.ok(c.changes.every(x=>x.kind==='revision'&&x.source===source&&x.elevationFt===8202));assert.ok(c.missing>0);
 assert.equal(compareMountainWeather({...after,elevationFt:9000},before,null,iso(next)).state,'unverified');
 assert.equal(compareMountainWeather({...after,issuedAt:iso(now-2*h)},before,null,iso(next)).state,'unverified');
 const same=snapshot(b,next),conflict=compareMountainWeather(same,before,null,iso(next));
 assert.equal(conflict.state,'disputed');assert.ok(conflict.conflicts.some(x=>x.field==='morningCloud'));assert.equal(conflict.changes.filter(x=>x.kind==='revision').length,0);
 const repeat=snapshot(b,next+18*60000),still=compareMountainWeather(repeat,same,conflict,iso(next+18*60000));
 assert.equal(still.state,'disputed');assert.ok(still.conflicts.length>0);
 const newer=snapshot(b,next+36*60000,next),resolved=compareMountainWeather(newer,repeat,still,iso(next+36*60000));
 assert.equal(resolved.conflicts.length,0);
 assert.equal(mountainWeatherSnapshot({...a,source,gridRead:{state:'unverified'}},iso(now)),null);
 assert.equal(mountainWeatherSnapshot({...a,source,gridRead:{state:'direct'},olderResponseAt:iso(now-2*h)},iso(now)),null);
 assert.ok(before.rows.every(r=>Date.parse(r.start)>=now&&Date.parse(r.end)>Date.parse(r.start)));
 assert.ok(!before.rows.some(r=>r.date===a.skiOutlook.days[0].date&&r.field==='nightTemperature'));
});

test('natural sweep stores weather snapshots without new fetches; receipt shows exact threshold changes and disputes exclude affected ski date',async()=>{
 const {captureForecastSweep,latestForecastSweep}=await import('../worker/forecast-history.js'), db=database();
 const first=now,second=now+18*60000;
 const reader=(p)=>async url=>url.includes('/alerts')?{features:[]}:url.endsWith('/forecast')?null:{properties:p};
 const a=await captureForecastSweep(db,reader(data),first);
 assert.ok(a.mountainWeatherSnapshot?.rows.length);
 const changed={...data,updateTime:iso(now),windGust:{...data.windGust,values:rows(80)}};
 const b=await captureForecastSweep(db,reader(changed),second);
 assert.equal(a.id,b.id);assert.equal(a.band,b.band);
 assert.ok(b.mountainWeatherComparison.changes.some(x=>x.field==='dayGust'&&x.kind==='revision'));
 const receipt=await latestForecastSweep(db,second),target=receipt.targets.find(r=>r.id===b.id&&r.band===b.band);
 assert.equal(target.mountainWeatherSnapshot,undefined);assert.ok(target.mountainWeatherComparison.compared>0);
 const p=page({now:iso(second)});
 p.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify(receipt));
 const markup=p.run('wxMountainWeatherChanges(state.latestForecastSweep.targets)');
 assert.match(markup,/Mountain weather revisions/);assert.match(markup,/Day gusts: 20 mph → 49.7 mph/);assert.match(markup,/Revised forecast/);assert.match(markup,/1\/18 locations with matched weather fields/);
 const f=feeds(),r=f[b.band].reports.find(x=>x.id===b.id),source=forecastPoints(b.band).find(p=>p.id===b.id);Object.assign(r,{office:source.office,x:source.x,y:source.y,source:b.mountainWeatherSnapshot.source,gridElevationFt:b.mountainWeatherSnapshot.elevationFt,issuedAt:iso(now-h)});
 const w=r.skiOutlook.days[1],key=w.date;
 const dispute={...target.mountainWeatherComparison.changes[0],date:key,start:w.dayStart,end:w.dayEnd,field:'dayGust',kind:'same-issue-dispute',issuedAt:r.issuedAt,previousIssuedAt:r.issuedAt,checkedAt:iso(now),previousCheckedAt:iso(now-15*60000)};
 const view=browser(f);view.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify({targets:[{...target,checkedAt:iso(now),mountainWeatherComparison:{conflicts:[dispute]}}]}));
 assert.match(view.run('JSON.stringify(wxSkiBand('+JSON.stringify(b.id)+','+JSON.stringify(b.band)+','+JSON.stringify(key)+'))'),/Same-issued weather fields disputed/);
});

test('W01 overnight snow level and gusts independently affect the seven-day choice and backup',()=>{
 const f=feeds();
 // The first candidate has safe daytime values, but the preceding night's
 // snow level can reach the upper grid. A different area has high night gusts.
 const high=f.upper.reports[0],wind=f.mid.reports[1],missing=f.base.reports[2],bad=f.base.reports[3],badTiming=f.upper.reports[4];
 high.skiOutlook.days[0].dayWeather=[];high.skiOutlook.days[0].nightSnowLevel={min:7800,max:9000};
 wind.skiOutlook.days[0].nightGust={min:30,max:45};
 missing.skiOutlook.days[0].nightSnowLevel=null;
 bad.skiOutlook.days[0].nightGust={min:-10,max:-5};
 badTiming.skiOutlook.days[0].snowBuckets=[{start:'not a date',end:'not a date'}];
 const p=browser(f),m=plain(p.run('wxSkiModel()')),first=m.rows.filter(x=>x.key==='2027-01-01');
 assert.equal(m.rows.length,42);assert.equal(m.ranked.length,37);
 for(const [r,reason] of [[high,'Overnight snow level can reach this grid elevation'],[wind,'Overnight gust forecast ≥40 mph'],[missing,'Incomplete overnight snow level'],[bad,'Incomplete overnight gust'],[badTiming,'Incomplete snow timing']]){
  const row=first.find(x=>x.id===r.id);assert.equal(row.eligible,false);assert.ok(row.reasons.some(x=>x.includes(reason)),JSON.stringify(row.reasons));
 }
 assert.equal(m.primary.id,first.find(x=>x.eligible).id);assert.notEqual(m.primary.key,m.backup.key);
 assert.match(p.run('wxSkiOutlookMarkup()'),/overnight up to 20 mph/);
 const html=p.run('wxSkiOutlookMarkup()');
 assert.match(html,/Night snow level 7800–9000 ft/);assert.match(html,/Overnight gust forecast ≥40 mph/);
});
test('overnight provider state windows are separate from day and missing night fields cannot become calm or dry',()=>{
 const w=skiOutlookWindows(now)[0],night=t=>t>=w.nightStart&&t<w.dayStart;
 const raw={...data,windGust:{...data.windGust,values:rows(t=>night(t)?72.42048:32.18688)},
  snowLevel:{...data.snowLevel,values:rows(t=>night(t)?2700:1200)}};
 const d=skiOutlookGrid(raw,now,false).days[0];
 assert.deepEqual(d.dayGust,{min:20,max:20});assert.deepEqual(d.nightGust,{min:45,max:45});
 assert.deepEqual(d.snowLevel,{min:3937,max:3937});assert.deepEqual(d.nightSnowLevel,{min:8858.3,max:8858.3});
 const incomplete={...raw,windGust:{...raw.windGust,values:raw.windGust.values.filter(r=>!night(Date.parse(r.validTime.split('/')[0])))}};
 const v=skiOutlookGrid(incomplete,now,false).days[0];assert.equal(v.nightGust,null);assert.deepEqual(v.dayGust,{min:20,max:20});
});
test('overnight revisions compare the same future night window and old snapshots disclose missing newly added fields',async()=>{
 const {mountainWeatherSnapshot,compareMountainWeather}=await import('../worker/mountain-weather-revisions.js');
 const point=forecastPoints('upper')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 const snapshot=(r,clock,issue)=>mountainWeatherSnapshot({...r,source,gridRead:{state:'direct'},issuedAt:iso(issue)},iso(clock));
 const a=report('upper',point.id),b=structuredClone(a),next=now+18*60000;
 b.skiOutlook.days[1].nightGust={min:39,max:42};b.skiOutlook.days[1].nightSnowLevel={min:8100,max:8300};
 const before=snapshot(a,now,now-h),after=snapshot(b,next,now);
 const c=compareMountainWeather(after,before,null,iso(next));
 assert.ok(c.changes.some(r=>r.field==='nightGust'&&r.kind==='revision'&&r.start===b.skiOutlook.days[1].nightStart&&r.end===b.skiOutlook.days[1].dayStart));
 assert.ok(c.changes.some(r=>r.field==='nightSnowLevel'&&r.kind==='revision'));
 const old={...before,rows:before.rows.filter(r=>!['nightGust','nightSnowLevel'].includes(r.field))};
 const missing=compareMountainWeather(after,old,null,iso(next));
 assert.equal(missing.state,'partial');assert.ok(missing.missing>0);
 const same=compareMountainWeather(snapshot(b,next,now-h),before,null,iso(next));assert.equal(same.state,'disputed');
 assert.ok(same.conflicts.some(r=>r.field==='nightGust'));
});
test('combined independent grid audit reuses the same 16 source cells to check all 126 ski date windows, flags incorrect overnight values separately',async()=>{
 const {checkLiveGridAgreement}=await import('../scripts/live-grid-agreement.mjs');
 const raw=url=>{const m=new URL(url).pathname.match(/\/gridpoints\/([A-Z]+)\/(\d+),(\d+)$/);return m?{properties:{...data,gridId:m[1],gridX:+m[2],gridY:+m[3]}}:null};
 const read=async url=>url.includes('/alerts')?{features:[]}:raw(url);
 const db=database(),byPath={};
 for(const [band,path] of [['base','/api/storm-base'],['mid','/api/storm-mid'],['upper','/api/storm-brief']])byPath[path]=await fetchForecastBand(db,read,band,now);
 for(const mutated of [false,true]){
  const feeds=structuredClone(byPath),seen=[];
  if(mutated)feeds['/api/storm-brief'].reports[0].skiOutlook.days[0].nightSnowLevel.max=9999;
  const audit=await checkLiveGridAgreement({origin:'https://fixture.test',clock:()=>now,fetcher:async url=>{
   const u=new URL(url);seen.push(u);
   return Response.json(u.hostname==='fixture.test'?feeds[u.pathname]:raw(url));
  }});
  assert.equal(audit.matched,18);assert.equal(audit.independentGridRequests,16);
  assert.equal(seen.filter(u=>u.hostname==='api.weather.gov').length,16);
  assert.equal(audit.skiOutlook.totalDates,126);assert.equal(audit.skiOutlook.matchedDates,mutated?125:126);
  assert.equal(audit.skiOutlook.status,mutated?'ski-outlook-source-agreement-incomplete':'ski-outlook-source-agreement-verified');
  if(mutated)assert.ok(audit.skiOutlook.targets.flatMap(x=>x.dates).some(d=>d.differences?.includes('nightSnowLevel')));
 }
});

test('ski-day cards put snowfall, issue, temperature and wind first, with source and exact timing one disclosure away',()=>{
 const p=browser(feeds());
 p.run("wxSkiSelectedDate='2027-01-01';wxSkiDatePinned=true");
 const markup=p.run('wxSkiOutlookMarkup()');
 assert.equal((markup.match(/class="wx-ski-reading"/g)||[]).length,18);
 assert.equal((markup.match(/<summary>Snow timing, weather &amp; source<\/summary>/g)||[]).length,18);
 assert.match(markup,/data-refresh-anchor="ski-evidence-kirkwood-base-2027-01-01"/);
 const card=p.run("wxSkiBandMarkup(wxSkiBand('kirkwood','upper','2027-01-01'),[])");
 const split=card.indexOf('<details ');
 assert.ok(split>0);
 const main=card.slice(0,split),evidence=card.slice(split);
 assert.match(main,/24h snowfall forecast/);
 assert.match(main,/4″/);
 assert.match(main,/forecast elevation/);
 assert.match(main,/Issued /);
 assert.match(main,/Ski hours/);
 assert.match(main,/Previous night/);
 assert.match(main,/Gust 20 mph/);
 assert.doesNotMatch(main,/NWS grid|Target coordinates|Forecast snow timing/);
 for(const label of ['Day snow level','Night snow level','Day weather','Night weather','Morning cloud','Same-window revision unavailable','Forecast snow timing','Official forecast evidence','NWS grid','Whole provider buckets, not exact storm onset or observed snowfall.'])assert.ok(evidence.includes(label),label);
 assert.match(markup,/not a road, lift, avalanche or safety clearance/);
 assert.match(markup,/<summary>How ski dates qualify<\/summary>/);
 p.run("wxSkiSelectedDate='2027-01-02';wxSkiDatePinned=true");
 const next=p.run('wxSkiOutlookMarkup()');
 assert.match(next,/data-refresh-anchor="ski-evidence-kirkwood-base-2027-01-02"/);
 assert.doesNotMatch(next,/data-refresh-anchor="ski-evidence-kirkwood-base-2027-01-01"/);
});

test('ski-day compact layout never conceals exclusion reasons or replaces missing snow totals with zero',()=>{
 const f=feeds();
 const high=f.upper.reports[0],missing=f.base.reports[1],stale=f.mid.reports[2];
 high.skiOutlook.days[0].nightGust={min:24,max:45};
 high.skiOutlook.days[0].nightSnowLevel={min:7800,max:9000};
 high.alerts=[{event:'Winter Storm Warning',onset:iso(now),ends:'2027-01-03T12:00:00Z'}];
 missing.skiOutlook.days[0].snow24.inches=null;
 stale.olderResponseAt=iso(now-h);
 const p=browser(f);
 const card=(id,band)=>p.run("wxSkiBandMarkup(wxSkiBand("+JSON.stringify(id)+","+JSON.stringify(band)+",'2027-01-01'),[])");
 const warning=card(high.id,'upper'),main=warning.slice(0,warning.indexOf('<details '));
 assert.match(main,/Winter Storm Warning/);
 assert.match(main,/Overnight gust forecast ≥40 mph/);
 assert.match(main,/Overnight snow level can reach this grid elevation/);
 assert.match(main,/Gust 24–45 mph/);
 const unknown=card(missing.id,'base');
 assert.match(unknown,/Snow total unknown/);
 assert.match(unknown,/Incomplete 24h snow/);
 assert.doesNotMatch(unknown,/<span class="wx-value">0″/);
 const gap=card(stale.id,'mid');
 assert.match(gap,/Forecast unavailable/);
 assert.match(gap,/Current grid unavailable or disputed/);
 assert.doesNotMatch(gap,/24h snowfall forecast/);
});

test('W01 shared grid cells and equal or inverted modeled heights cannot qualify as three elevation forecasts',()=>{
 const f=feeds({actualCells:true});
 // The real 2027-01-01 17:34 UTC independent NWS grid comparison returned
 // these grid IDs/heights; weather fields here are controlled fixtures only.
 const heights={kirkwood:[8268,8268,8583],heavenly:[6352,8146,9193],northstar:[6467,7598,7799],alpine:[7772,8235,8235],palisades:[6283,7385,8599],rose:[7864,9416,9416]};
 for(const [i,band] of ['base','mid','upper'].entries())for(const r of f[band].reports)r.gridElevationFt=heights[r.id][i];
 const p=browser(f),model=plain(p.run('wxSkiModel()'));
 assert.equal(model.rows.length,42);assert.equal(model.ranked.length,21);
 for(const id of ['kirkwood','rose']){
  const rows=model.rows.filter(r=>r.id===id);assert.equal(rows.length,7);
  assert.ok(rows.every(r=>!r.eligible&&!r.complete&&r.distinctCells===2&&r.reasons.includes('Only 2/3 distinct forecast cells; separate elevations unverified')));
 }
 const alpine=model.rows.filter(r=>r.id==='alpine');assert.ok(alpine.every(r=>r.distinctCells===3&&!r.eligible&&r.reasons.includes('Grid elevations do not increase from base through upper; separate elevations unverified')));
 assert.ok(model.ranked.every(r=>['heavenly','northstar','palisades'].includes(r.id)));
 assert.notEqual(model.primary.key,model.backup.key);
 const html=p.run('wxSkiOutlookMarkup()');
 assert.match(html,/21 of 42 area-days qualify/);assert.match(html,/Same grid as Base/);assert.match(html,/Same grid as Mid-mountain/);assert.match(html,/2\/3 distinct forecast cells/);assert.match(html,/Grid elevations do not increase from base through upper/);
 assert.match(html,/Three distinct grid cells with increasing reported elevations/);
 const other=feeds();other.upper.reports[0].gridElevationFt=6000;other.base.reports[1].office='invalid';
 const z=plain(browser(other).run('wxSkiModel()'));
 assert.ok(z.rows.filter(r=>['kirkwood','heavenly'].includes(r.id)).every(r=>!r.eligible));
});

test('W01 disputed snowfall or weather range cannot become a numeric date preference, yet other date rows remain usable',()=>{
 const f=feeds(),high=f.upper.reports[0],wind=f.mid.reports[1];
 high.skiOutlook.days[0].snow24={...high.skiOutlook.days[0].snow24,inches:99,disputed:true};
 wind.skiOutlook.days[0].dayGust={min:0,max:1,disputed:true};
 const p=browser(f),m=plain(p.run('wxSkiModel()')),row=id=>m.rows.find(x=>x.id===id&&x.key==='2027-01-01');
 assert.equal(m.rows.length,42);assert.equal(m.ranked.length,40);
 assert.equal(row(high.id).eligible,false);assert.equal(row(high.id).snow,null);assert.ok(row(high.id).reasons.some(x=>x.includes('24h snow')));
 assert.equal(row(wind.id).eligible,false);assert.ok(row(wind.id).reasons.some(x=>x.includes('day gust')));
 p.run("wxSkiSelectedDate='2027-01-01';wxSkiDatePinned=true");
 const markup=p.run('wxSkiOutlookMarkup()');assert.match(markup,/Disputed snowfall forecast/);assert.doesNotMatch(markup,/99[″]/);
});
test('W01 duplicate area, malformed date collection, future issue or wrong grid and unknown warning inventory cannot rank or crash the comparison',()=>{
 const f=feeds(),ids=f.upper.reports.map(r=>r.id);
 f.base.reports.push({...f.base.reports[0]});
 f.mid.reports[1].skiOutlook.days={};
 f.upper.reports[2].issuedAt=iso(now+60000);
 f.mid.reports[3].source='https://api.weather.gov/gridpoints/REV/1,2';
 f.base.reports[4].alerts=[null];
 const p=browser(f),model=plain(p.run('wxSkiModel()'));
 assert.equal(model.rows.length,42);assert.equal(model.ranked.length,7);
 const first=model.rows.filter(r=>r.key==='2027-01-01');
 assert.ok(first.find(r=>r.id===ids[0]).reasons.some(r=>r.includes('Duplicate area')));
 assert.ok(first.find(r=>r.id===ids[1]).reasons.includes('Exact date window unavailable'));
 assert.ok(first.find(r=>r.id===ids[2]).reasons.includes('Current grid unavailable or disputed'));
 assert.ok(first.find(r=>r.id===ids[3]).reasons.includes('Current grid unavailable or disputed'));
 assert.ok(first.find(r=>r.id===ids[4]).reasons.some(r=>r.includes('warning check')));
 assert.ok(first.find(r=>r.id===ids[5]).eligible);
 assert.match(p.run('wxSkiOutlookMarkup()'),/Unidentified alert.*timing unverified/);
 const g=feeds();g.upper.retrievedAt=iso(now+60000);
 assert.equal(plain(browser(g).run('wxSkiModel()')).ranked.length,0);
});
function observedDispute(f){
 const r=f.upper.reports[0],w=r.skiOutlook.days[0];
 r.source='https://api.weather.gov/gridpoints/'+r.office+'/'+r.x+','+r.y;
 const conflict={kind:'same-issue-dispute',date:w.date,field:'dayGust',start:w.dayStart,end:w.dayEnd,source:r.source,elevationFt:r.gridElevationFt,issuedAt:r.issuedAt,previousIssuedAt:r.issuedAt,checkedAt:iso(now-45*60000),previousCheckedAt:iso(now-55*60000),from:{min:5,max:10},to:{min:25,max:35}};
 return {r,w,target:{id:r.id,band:r.band,checkedAt:iso(now-40*60000),mountainWeatherComparison:{conflicts:[conflict]}}};
}
test('W01 known exact future weather conflict survives a failed/partial monitor receipt and a fresh browser; newer issue recovers and rollback is still disputed',()=>{
 const f=feeds(),{r,w,target}=observedDispute(f),p=browser(f),call='wxSkiBand('+JSON.stringify(r.id)+',"upper",'+JSON.stringify(w.date)+')';
 const assertDisputed=view=>{let b=plain(view.run(call));assert.equal(b.complete,false);assert.ok(b.reasons.some(x=>x.includes('Same-issued weather fields disputed')))};
 p.run('state.latestForecastSweep='+JSON.stringify({targets:[target]})+';state.latestError=false');assertDisputed(p);
 p.run('state.latestError=true');assertDisputed(p);p.run('state.latestForecastSweep={targets:[]};state.latestError=false');assertDisputed(p);
 const stored=Object.fromEntries(p.storage);assert.ok(stored['ts-ski-weather-disputes-v1']);
 const q=browser(f,{stored});q.run('state.latestForecastSweep=null;state.latestError=true');assertDisputed(q);
 q.run('wxState.data.reports[0].issuedAt='+JSON.stringify(iso(now-5*60000)));assert.equal(plain(q.run(call)).complete,true);
 q.run('wxState.data.reports[0].issuedAt='+JSON.stringify(r.issuedAt));assertDisputed(q);
});
test('W01 malformed or different-window conflict cannot disqualify a current date without exact receipt scope',()=>{
 const f=feeds(),{r,w,target}=observedDispute(f);
 const c=target.mountainWeatherComparison.conflicts[0];
 for(const invalid of [{...c,checkedAt:iso(now+h)},{...c,start:iso(Date.parse(c.start)+h)},{...c,source:'https://api.weather.gov/gridpoints/REV/1,2'},{...c,previousIssuedAt:iso(now-3*h)}]){
  const p=browser(f);p.run('state.latestForecastSweep='+JSON.stringify({targets:[{...target,mountainWeatherComparison:{conflicts:[invalid]}}]}));
  assert.equal(plain(p.run('wxSkiBand('+JSON.stringify(r.id)+',"upper",'+JSON.stringify(w.date)+')')).complete,true);
 }
});
test('W01 current weather choices remain suppressed offline, while reconnecting, and until all three band reads settle',async()=>{
 const f=feeds(),p=browser(f);p.run("window.navigator={onLine:true};state.view='history';wxSkiSelectedDate='2027-01-04';wxSkiDatePinned=true");
 assert.equal(plain(p.run('wxSkiModel()')).ranked.length,42);
 p.run('window.navigator.onLine=false;wasOffline=true');
 let m=plain(p.run('wxSkiModel()'));assert.equal(m.ranked.length,0);assert.equal(m.primary,null);assert.ok(m.rows[0].bands[0].w);
 assert.match(p.run('wxSkiOutlookMarkup()'),/Last known forecast · not used to choose a date/);assert.equal(p.run('wxSkiSelectedDate'),'2027-01-04');
 p.run('window.navigator.onLine=true');assert.equal(plain(p.run('wxSkiModel()')).ranked.length,0);
 p.run('wasOffline=false;window.newSkiFeeds='+JSON.stringify(f)+';fetch=async url=>{if(url==="/api/storm-base")return new Promise(resolve=>{window.releaseSkiBase=()=>resolve(Response.json(window.newSkiFeeds.base))});if(url==="/api/storm-mid")return Response.json(window.newSkiFeeds.mid);if(url==="/api/storm-brief")return Response.json(window.newSkiFeeds.upper);return new Response("",{status:503})};window.skiRefresh=loadStormBrief(true)');
 await p.settle();assert.equal(p.run('wxState.busy'),true);assert.equal(plain(p.run('wxSkiModel()')).ranked.length,0);
 p.run('window.releaseSkiBase()');await p.run('window.skiRefresh');assert.equal(p.run('wxState.busy'),false);assert.equal(plain(p.run('wxSkiModel()')).ranked.length,42);assert.equal(p.run('wxSkiSelectedDate'),'2027-01-04');
});
test('W01 pre-disconnect forecast read cannot become the new current evidence after a connection generation changes',async()=>{
 const f=feeds(),p=browser(f);p.run("window.navigator={onLine:true};state.view='history';window.oldSkiFeeds="+JSON.stringify(f)+";fetch=async url=>{if(url==='/api/storm-brief')return new Promise(resolve=>{window.releaseOldUpper=()=>resolve(Response.json(window.oldSkiFeeds.upper))});if(url==='/api/storm-base')return Response.json(window.oldSkiFeeds.base);if(url==='/api/storm-mid')return Response.json(window.oldSkiFeeds.mid);return new Response('',{status:503})};window.oldRead=loadStormBrief(true)");
 await p.settle();p.run("networkGeneration++;wasOffline=true;window.navigator.onLine=false;window.releaseOldUpper()");await p.run('window.oldRead');
 p.run('window.navigator.onLine=true;wasOffline=false');assert.equal(p.run('wxState.failed'),true);assert.equal(plain(p.run('wxSkiModel()')).ranked.length,0);
});

test('W01 a monitor receipt viewed from Today or Plan retains an exact conflict before a later partial sweep or Weather visit',async()=>{
 const f=feeds(),{r,w,target}=observedDispute(f),p=browser(f);
 await p.settle();
 p.run('state.view="plan";window.monitorReply='+JSON.stringify({latest:[],forecastSweep:{targets:[target]}})+';fetch=async url=>url==="/api/monitor/latest"?Response.json(window.monitorReply):new Response("",{status:503})');
 await p.run('loadLatestSignal(true)');
 assert.ok(p.storage.get('ts-ski-weather-disputes-v1'),'receipt persisted without rendering Weather');
 p.run('window.monitorReply={latest:[],forecastSweep:{targets:[]}}');
 await p.run('loadLatestSignal(true)');
 const q=browser(f,{stored:Object.fromEntries(p.storage)});
 const band=plain(q.run('wxSkiBand('+JSON.stringify(r.id)+',"upper",'+JSON.stringify(w.date)+')'));
 assert.equal(band.complete,false);assert.ok(band.reasons.some(x=>x.includes('Same-issued weather fields disputed')));
});
test('W01 an unrelated area or grid in history cannot falsely dispute the current target',()=>{
 const f=feeds(),r=f.upper.reports[0],w=r.skiOutlook.days[1].snow24;
 const make=(id,key,inches)=>({id,band:r.band,key,issue:r.issuedAt,eventId:'event',windows:[{...w,inches}]});
 const grid=[r.office,r.x,r.y,r.gridElevationFt].join('/');
 r.history=[make(r.id,grid,4),make('unrelated',grid,9),make(r.id,'REV/1/2/100',10)];
 let p=browser(f);assert.equal(plain(p.run('wxSkiModel()')).ranked.length,42);
 const conflict=make(r.id,grid,5);conflict.windows[0].start=conflict.windows[0].start.replace('Z','+00:00');conflict.windows[0].end=conflict.windows[0].end.replace('Z','+00:00');r.history.push(conflict);
 p=browser(f);assert.equal(plain(p.run('wxSkiModel()')).ranked.length,35);assert.equal(referenceSkiChoice(controlledChoiceCapture(f)).ranked.length,35);
});
function controlledChoiceCapture(f){
 return {checkedAt:now,accessBlocked:null,feeds:f,targets:Object.values(f).flatMap(feed=>feed.reports.map(r=>({id:r.id,band:r.band,grid:[r.office,r.x,r.y].join('/'),elevationFt:r.gridElevationFt,state:'matched-source',dates:r.skiOutlook.days.map(d=>({date:d.date,state:'matched-source',expected:structuredClone(d)}))})))};
}
test('W01 separately calculate the exact served page choice and date views, detect ranking mutation and reject version mismatch',async()=>{
 const f=feeds(),r=f.upper.reports[0],w=r.skiOutlook.days[2];w.snow24.inches=25;
 f.mid.reports[1].skiOutlook.days[2].nightGust={min:40,max:45};
 const capture=controlledChoiceCapture(f),expected=referenceSkiChoice(capture),build='123456789abc';
 assert.equal(expected.rows.length,42);assert.equal(expected.ranked.length,41);
 assert.equal(expected.primary.id,r.id);assert.equal(expected.primary.key,w.date);assert.notEqual(expected.backup.key,w.date);
 const html=readFileSync('app.html','utf8').replace('__RIDGEPOP_APP_BUILD__',build);
 const replay=async(document=html,after=build)=>checkCapturedSkiChoice({capture,origin:'https://fixture.invalid',buildBefore:build,localCandidate:true,fetcher:async u=>u.endsWith('/api/version')?Response.json({build:after}):new Response(document)});
 const ok=await replay();assert.equal(ok.status,'ski-choice-replay-verified',JSON.stringify(ok));
 assert.equal(ok.matchedRows,42);assert.equal(ok.matchedDateViews,7);assert.equal(ok.realChoiceEvidence,'primary-and-backup-in-captured-inputs');assert.equal(ok.primary,w.date+'|'+r.id);
 const wrong=await replay(html.replace('b.snow-a.snow','a.snow-b.snow'));
 assert.equal(wrong.status,'ski-choice-replay-incomplete');assert.ok(wrong.issues.includes('Eligible ordering differs from independent reference'));
 assert.equal((await replay(html,'ffffffffffff')).status,'ski-choice-replay-incomplete');
 assert.equal((await replay(html.replace(build,'ffffffffffff'))).status,'ski-choice-replay-incomplete');
 capture.targets[0].dates[0].state='field-mismatch';assert.equal(referenceSkiChoice(capture),null);
 assert.equal((await replay()).realChoiceEvidence,undefined);
});

test('W01 exact compiled Worker page, CSP nonce and reported release are replayed with no network or account bindings',async()=>{
 const {default:worker}=await import('../dist/server/index.js'),origin='https://candidate.invalid';
 const calls=[],fetcher=async url=>{const path=new URL(url).pathname;assert.ok(['/','/api/version'].includes(path));calls.push(path);return worker.fetch(new Request(url),{})};
 const build=(await (await fetcher(origin+'/api/version')).json()).build;
 const f=feeds(),capture=controlledChoiceCapture(f);
 const result=await checkCapturedSkiChoice({capture,fetcher,origin,buildBefore:build,localCandidate:true});
 assert.equal(result.status,'ski-choice-replay-verified',JSON.stringify(result));assert.equal(result.pageBuild,build);assert.equal(result.buildAfter,build);assert.equal(result.matchedRows,42);assert.equal(result.matchedDateViews,7);
 assert.deepEqual(calls,['/api/version','/','/api/version']);
});

test('W01 public document replay requires identical trusted compiled markup except response script nonce',async()=>{
 const build='123456789abc',capture=controlledChoiceCapture(feeds()),origin='https://ridgepop.com';
 const ours=readFileSync('app.html','utf8').replace('__RIDGEPOP_APP_BUILD__',build).replace('<script type="module">','<script nonce="local_N0" type="module">');
 const remote=ours.replace('local_N0','remote_N1');
 const check=(html,withTrusted=true)=>checkCapturedSkiChoice({capture,origin,buildBefore:build,fetcher:async u=>u.endsWith('/api/version')?Response.json({build}):new Response(html),trustedPage:withTrusted?async()=>ours:null});
 let r=await check(remote);assert.equal(r.status,'ski-choice-replay-verified',JSON.stringify(r));assert.equal(r.documentAgreement,'byte-match-except-script-nonce');
 r=await check(remote.replace('b.snow-a.snow','a.snow-b.snow'));assert.equal(r.status,'ski-choice-replay-incomplete');assert.equal(r.matchedRows,0);assert.ok(r.issues.some(x=>x.includes('trusted compiled build')));
 r=await check(remote,false);assert.equal(r.status,'ski-choice-replay-incomplete');assert.equal(r.matchedRows,0);
});

test('the application byte comparison isolates only the observed terminal Cloudflare wrapper; any app tampering fails',()=>{
 const ours='<body><script nonce="abc">trusted()</script></body></html>\n';
 const cf='<script nonce="xyz">(function(){function c(){var b=a.contentDocument; b.__CF$cv$params={};b.src="/cdn-cgi/challenge-platform/";}c()})();</script>';
 const wrapped=ours.replace('</body>',cf+'</body>');
 assert.equal(compareChoiceDocument(ours,wrapped),'application-byte-match-hosting-wrapper-unverified');
 assert.equal(compareChoiceDocument(ours,wrapped.replace('trusted()','tampered()')),null);
 assert.equal(compareChoiceDocument(ours,ours.replace('</body>','<script nonce="x">arbitrary()</script></body>')),null);
 assert.equal(compareChoiceDocument(ours,wrapped.replace('</body>','<script nonce="x">other()</script></body>')),null);
 assert.equal(compareChoiceDocument(ours,ours.replace('abc','xyz')),'byte-match-except-script-nonce');
});

test('W01 explains zero qualifying days without inventing a third elevation or counting one reason per band',()=>{
 const f=feeds({actualCells:true});const heights={kirkwood:[8268,8268,8583],heavenly:[6352,8146,9193],northstar:[6467,7598,7799],alpine:[7772,8235,8235],palisades:[6283,7385,8599],rose:[7864,9416,9416]};
 for(const [i,band] of ['base','mid','upper'].entries())for(const r of f[band].reports){r.gridElevationFt=heights[r.id][i];for(const day of r.skiOutlook.days)day.nightGust={min:20,max:45};}
 const p=browser(f),m=plain(p.run('wxSkiModel()')),s=plain(p.run('wxSkiExclusionSummary(wxSkiModel().rows)')),counts=Object.fromEntries(s.reasons.map(r=>[r.id,r.count]));
 assert.equal(m.ranked.length,0);assert.equal(m.primary,null);assert.equal(m.backup,null);assert.equal(s.excluded,42);assert.equal(s.incomplete,21);assert.equal(s.weatherExcluded,21);assert.equal(counts['night-gust'],42);assert.equal(counts['shared-grid'],14);assert.equal(counts['grid-heights'],7);
 const html=p.run('wxSkiOutlookMarkup()');assert.match(html,/Why 42 of 42 area-days do not qualify/);assert.match(html,/42 \/ 42<\/strong> · Overnight gust/);assert.match(html,/14 \/ 42<\/strong> · Forecast levels share a grid cell/);assert.match(html,/A single area-day may have several reasons/);
 f.base.reports[0].olderResponseAt=iso(now-h);const q=browser(f),summary=plain(q.run('wxSkiExclusionSummary(wxSkiModel().rows)')),reasons=Object.fromEntries(summary.reasons.map(r=>[r.id,r.count]));assert.equal(reasons['grid-unavailable'],7);assert.equal(reasons['shared-grid'],7);assert.ok(plain(q.run('wxSkiModel().rows')).filter(r=>r.id==='kirkwood').every(r=>r.geometryState==='missing-evidence'));
 q.run('window.navigator={onLine:false}');assert.match(q.run('wxSkiOutlookMarkup()'),/Current date preferences withheld/);assert.doesNotMatch(q.run('wxSkiOutlookMarkup()'),/Why 42 of 42 area-days/);
});

test('W14 exact three daytime forecast windows separate firm, softening and wetting cues, with cloudy/aspect uncertainty',()=>{
 const w=skiOutlookWindows(now)[0],weatherNone=[{weather:null,coverage:null,intensity:null}],rain=[{weather:'rain',coverage:'likely',intensity:'light'}];
 assert.equal(iso(w.middayEnd),'2027-01-01T22:00:00.000Z');
 const raw={...data,temperature:{uom:'wmoUnit:degF',values:rows(t=>t<w.nightStart?36:t<w.dayStart?(t<w.nightStart+6*h?36:26):t<w.morningEnd?28:t<w.middayEnd?35:40)},skyCover:{uom:'wmoUnit:percent',values:rows(t=>t<w.morningEnd?15:t<w.middayEnd?30:90)},weather:{values:rows(t=>t>=w.middayEnd&&t<w.dayEnd?rain:weatherNone)}};
 const f=feeds(),r=f.base.reports[0],id=r.id;
 r.skiOutlook=skiOutlookGrid(raw,now,false);
 const day=r.skiOutlook.days[0];assert.equal(day.refreezePossible,true);assert.deepEqual(day.morningTemperature,{min:28,max:28});assert.deepEqual(day.middayTemperature,{min:35,max:35});assert.deepEqual(day.afternoonTemperature,{min:40,max:40});assert.deepEqual(day.afternoonCloud,{min:90,max:90});assert.deepEqual(day.afternoonWeather,['rain']);
 const sunny=browser(f),expr='wxSkiBand('+JSON.stringify(id)+',"base","2027-01-01")';
 const s=plain(sunny.run('wxSurfaceOutlook('+expr+')'));assert.equal(s.state,'forecast-inference');
 assert.match(s.antecedent,/thaw then freeze forecast.*Previously wet snow may have firmed/);
 assert.match(s.periods[0].air,/firm\/crusted surface may persist if wet snow froze/);assert.match(s.periods[0].sun,/sun-facing slopes may soften sooner/);
 assert.match(s.periods[1].air,/Above-freezing air.*softening/);assert.match(s.periods[2].moisture,/Liquid precipitation forecast.*wet snow possible/);assert.match(s.periods[2].sun,/Cloudy forecast/);
 const markup=sunny.run('wxSurfaceMarkup('+expr+')');
 assert.match(markup,/Morning · 8–11 AM PT.*28°F.*Midday · 11 AM–2 PM PT.*35°F.*Afternoon · 2–4 PM PT.*40°F/s);
 assert.match(markup,/East-facing slopes can get earlier sun.*west later and north more shade/);assert.match(markup,/No measured snow-surface temperature, moisture, crust, grooming time or aspect-specific softening/);
 const upper=plain(sunny.run('wxSurfaceOutlook(wxSkiBand('+JSON.stringify(id)+',"upper","2027-01-01"))'));assert.equal(upper.periods[1].temperature.max,23);assert.match(upper.periods[1].air,/Air at or below freezing/);
 const cloudy=structuredClone(f);cloudy.base.reports[0].skiOutlook=skiOutlookGrid({...raw,skyCover:{uom:'wmoUnit:percent',values:rows(92)}},now,false);
 assert.match(plain(browser(cloudy).run('wxSurfaceOutlook('+expr+')')).periods[0].sun,/Cloudy forecast; direct-sun contrast may be reduced/);
 // Missing one exact interval does not become dry/calm or a timed prediction.
 const gap=structuredClone(f);gap.base.reports[0].skiOutlook=skiOutlookGrid({...raw,temperature:{...raw.temperature,values:raw.temperature.values.filter(x=>Date.parse(x.validTime.split('/')[0])!==w.morningEnd)}},now,false);
 const partial=plain(browser(gap).run('wxSurfaceOutlook('+expr+')'));assert.equal(partial.state,'partial');assert.equal(partial.periods[1].temperature,null);assert.match(partial.periods[1].air,/no firm\/soft period inferred/);
 const inconsistent=structuredClone(f);inconsistent.base.reports[0].skiOutlook.days[0].middayTemperature.max=100;
 assert.equal(plain(browser(inconsistent).run('wxSurfaceOutlook('+expr+')')).state,'unverified');
 sunny.run('window.navigator={onLine:false};wasOffline=true');assert.equal(plain(sunny.run('wxSurfaceOutlook('+expr+')')).state,'unverified');
});

test('W14 independent source comparison verifies all daytime values and rejects shifted midday boundary',async()=>{
 const {compareSkiOutlook}=await import('../scripts/live-ski-outlook-agreement.mjs'),point=forecastPoints('upper')[0];
 const raw={properties:{...data,gridId:point.office,gridX:point.x,gridY:point.y}};
 const f=await fetchStormBrief(async url=>url.includes('/alerts')?{features:[]}:url.endsWith('/forecast')?null:raw,now,[point],false),r=f.reports[0];
 const check=compareSkiOutlook(point,r,raw,now,f.retrievedAt);
 assert.equal(check.state,'matched-source');assert.ok(['morningTemperature','middayTemperature','afternoonTemperature','middayCloud','afternoonCloud','morningWeather','middayWeather','afternoonWeather'].every(k=>check.dates[0].populated.includes(k)));
 const mutated=structuredClone(r);mutated.skiOutlook.days[0].afternoonCloud.max=44;
 assert.deepEqual(compareSkiOutlook(point,mutated,raw,now,f.retrievedAt).dates[0].differences,['afternoonCloud']);
 const shifted=structuredClone(r);shifted.skiOutlook.days[0].middayEnd=iso(Date.parse(shifted.skiOutlook.days[0].middayEnd)+h);
 assert.equal(compareSkiOutlook(point,shifted,raw,now,f.retrievedAt).dates[0].state,'clock-mismatch');
});

test('W14 same-issued daytime window conflict survives incomplete later receipt; previous schema yields missing evidence',async()=>{
 const {mountainWeatherSnapshot,compareMountainWeather}=await import('../worker/mountain-weather-revisions.js');
 const f=feeds({actualCells:true}),r=f.upper.reports[0],id=r.id,source='https://api.weather.gov/gridpoints/'+r.office+'/'+r.x+','+r.y;
 Object.assign(r,{source,gridRead:{state:'direct'}});
 const checked=now+18*60000,prior=mountainWeatherSnapshot(r,iso(now));
 const changed=structuredClone(r);changed.skiOutlook.days[1].middayCloud={min:80,max:90};
 const cur=mountainWeatherSnapshot(changed,iso(checked)),compare=compareMountainWeather(cur,prior,null,iso(checked));
 assert.equal(compare.state,'disputed');const conflict=compare.conflicts.find(x=>x.field==='middayCloud');assert.ok(conflict);
 assert.equal(conflict.start,changed.skiOutlook.days[1].morningEnd);assert.equal(conflict.end,changed.skiOutlook.days[1].middayEnd);
 const old={...prior,rows:prior.rows.filter(x=>!['morningTemperature','middayTemperature','afternoonTemperature','middayCloud','afternoonCloud','morningWeather','middayWeather','afternoonWeather'].includes(x.field))};
 assert.ok(compareMountainWeather(cur,old,null,iso(checked)).missing>0);
 Object.values(f).forEach(x=>x.retrievedAt=iso(checked));const p=browser(f,{now:iso(checked)});
 p.run('state.latestForecastSweep='+JSON.stringify({targets:[{id,band:'upper',checkedAt:iso(checked),mountainWeatherComparison:compare}]}));
 const expr='wxSkiBand('+JSON.stringify(id)+',"upper","2027-01-02")';
 assert.equal(plain(p.run('wxSurfaceOutlook('+expr+')')).state,'unverified');assert.match(plain(p.run(expr)).reasons.join(' '),/Same-issued weather fields disputed/);
 p.run('state.latestForecastSweep=null');assert.equal(plain(p.run('wxSurfaceOutlook('+expr+')')).state,'unverified');
});
