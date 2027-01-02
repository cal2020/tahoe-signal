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
 assert.match(card('80'),/33°F.*7,064 ft forecast elevation.*Gust 20 mph/s);assert.doesNotMatch(card('80'),/Blizzard Warning/);
 assert.match(card('50'),/Blizzard Warning.*40°F.*8,028 ft forecast elevation/s);assert.doesNotMatch(card('50'),/safest|safe to leave|all clear/i);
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

test('Echo Summit nearby elevation comparison is separate and never used as a road estimate',async()=>{
 const read=async(url)=>{
  if(url.includes('/points/'))return {properties:{gridId:'STO',gridX:url.includes('38.8032')?93:94,gridY:69}};
  if(url.includes('/alerts/'))return {features:[]};
  if(url.endsWith('/forecast/hourly'))return {properties:{updateTime:stamp(-1),elevation:{unitCode:'wmoUnit:ft',value:url.includes('/93,')?7818:6457},periods:[{...period(0),temperature:url.includes('/93,')?27:28}]}};
  return {properties:{updateTime:stamp(-1)}};
 };
 const d=await fetchPassWeather(read,now),echo=d.passes[1];
 assert.equal(echo.elevationFt,6457);assert.equal(echo.gridElevationDifferenceFt,-925);
 assert.equal(echo.comparison.elevationFt,7818);assert.equal(echo.comparison.gridElevationDifferenceFt,436);
 assert.equal(echo.hours[0].temperature,'28°F');assert.equal(echo.comparison.hours[0].temperature,'27°F');
 const a=page({now:stamp(0)});await a.settle();a.run('passPlan.data='+JSON.stringify(d));
 assert.match(a.run("passCard('50',Date.now())"),/28°F.*6,457 ft forecast elevation.*Nearby terrain comparison · not the road.*27°F.*7,818 ft forecast elevation/s);
 const failed=await fetchPassWeather(async url=>{if(url.includes('/93,'))throw Error('outage');return read(url)},now);
 assert.equal(failed.passes[1].comparison,null);assert.equal(failed.passes[1].hours[0].temperature,'28°F');
});

import {fetchReturnWeather} from '../worker/pass-weather.js';
test('valley weather uses geographically matched NWS points including MTR, with stale forecasts and missing warnings separate',async()=>{
 const seen=[];
 const d=await fetchReturnWeather(async url=>{
  seen.push(url);
  if(url.includes('/points/'))return {properties:{gridId:url.includes('38.1041')?'MTR':'STO',gridX:url.includes('38.1041')?3:9,gridY:76}};
  if(url.includes('/alerts/')){if(url.includes('38.2494'))throw Error('no alert feed');return {features:url.includes('38.1041')?[{properties:{status:'Actual',onset:stamp(0),ends:stamp(2),expires:stamp(2),event:'Flood Warning'}}]:[]};}
  return {properties:{updateTime:stamp(-1),elevation:{unitCode:'wmoUnit:m',value:0},periods:[{...period(0),temperature:39,shortForecast:'Heavy Rain'}]}};
 },'valley',now);
 assert.deepEqual(d.points.map(p=>p.name),['Sacramento','West Sacramento','Davis','Vacaville','Fairfield','Vallejo']);
 assert.equal(d.points.at(-1).gridId,'MTR/3,76');assert.equal(d.points.at(-1).elevationFt,0);
 assert.equal(d.points.at(-1).warnings[0].event,'Flood Warning');
 assert.equal(d.points[4].incomplete,true);
 assert.equal(d.points[4].hours[0].forecast,'Heavy Rain');
 assert.equal(seen.length,16); // point and alert per location, hourly and raw once per distinct grid
 assert.equal(seen.filter(u=>u.endsWith('/forecast/hourly')).length,2);
 assert.equal(seen.filter(u=>/gridpoints\/[^/]+\/[^/]+$/.test(u)).length,2);
 const a=page({now:stamp(0)});await a.settle();a.run('corridorPlan.data.valley='+JSON.stringify(d));
 const html=a.run('corridorWeatherMarkup(Date.now())');
 assert.match(html,/Vallejo.*Flood Warning.*Heavy Rain.*0 ft grid.*NWS forecast/s);
 assert.match(html,/Fairfield.*Alert coverage incomplete.*Vallejo/s);
 assert.doesNotMatch(html,/safe to leave|road clear/i);
 a.clock.now+=20*60000;
 assert.doesNotMatch(a.run('corridorWeatherMarkup(Date.now())'),/Flood Warning|Heavy Rain/);
 const fail=await fetchReturnWeather(()=>{throw Error('offline')},'50',now);
 assert.deepEqual(fail.points.map(p=>p.name),['Carson City','South Lake Tahoe','Meyers','Kyburz','Placerville']);
 assert.ok(fail.points.every(p=>p.unavailable&&p.incomplete));
 const north=await fetchReturnWeather(()=>null,'80',now);
 assert.deepEqual(north.points.map(p=>p.name),['Reno','Truckee','Tahoe City','Kings Beach','Colfax','Auburn','Roseville']);
});

test('corridor gust and snow level use the exact current grid and only fully matched forecast hours',async()=>{
 const d=await fetchReturnWeather(async url=>{
  if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:url.includes('39.5296')?5:url.includes('39.3279')?6:url.includes('39.1007')?7:8,gridY:76}};
  if(url.includes('/alerts/'))return {features:[]};
  if(url.endsWith('/forecast/hourly'))return {properties:{updateTime:stamp(-1),elevation:{unitCode:'wmoUnit:ft',value:4500},periods:[period(0),period(1)]}};
  if(url.includes('/8,'))throw Error('raw grid unavailable');
  return {properties:{updateTime:stamp(url.includes('/7,')?-15:-1),windGust:{uom:'wmoUnit:km_h-1',values:[{validTime:stamp(0)+'/PT1H',value:0},{validTime:stamp(1)+'/PT1H',value:32}]},snowLevel:{uom:'wmoUnit:m',values:[{validTime:stamp(0)+'/PT30M',value:1000},{validTime:stamp(1)+'/PT1H',value:1500},...(url.includes('/6,')?[{validTime:stamp(1)+'/PT1H',value:2000}]:[])]}}};
 },'80',now);
 const [reno,truckee,colfax,auburn,roseville]=d.points;
 assert.equal(reno.hours[0].gustMph,0);
 assert.equal(reno.hours[0].snowLevelFt,null);
 assert.equal(reno.hours[1].gustMph,20);
 assert.equal(reno.hours[1].snowLevelFt,4921);
 assert.equal(reno.gridIssuedAt,stamp(-1));
 assert.equal(truckee.hours[1].snowLevelFt,null);
 for(const p of [colfax,auburn,roseville]){
  assert.equal(p.gridIssuedAt,null);assert.equal(p.unavailable,false);
  assert.ok(p.hours.every(h=>h.gustMph===null&&h.snowLevelFt===null));
 }
 const a=page({now:new Date(now).toISOString()});await a.settle();
 a.run('corridorPlan.group="80";corridorPlan.hour='+Date.parse(stamp(1))+';corridorPlan.data["80"]='+JSON.stringify(d));
 const html=a.run('corridorWeatherMarkup(Date.now())');
 assert.match(html,/Reno.*Gust 20 mph.*Snow level 4,921 ft.*Gust \/ snow level grid issued.*Exact grid data \(JSON\)/s);
 assert.match(html,/Truckee.*Gust 20 mph.*Snow level unknown.*Colfax/s);
 assert.match(html,/Colfax.*Gust unknown.*Snow level unknown.*Auburn/s);
 assert.match(html,/https:\/\/api\.weather\.gov\/gridpoints\/REV\/5,76/);
});

import {database} from './database.mjs';
import {captureReturnWeatherSweep,latestReturnWeatherSweep,attachReturnWeatherEvidence,compareForegroundReturnWeather} from '../worker/pass-weather.js';
const sweepAt=Date.parse('2026-12-29T04:00:00Z'),sweepLater=sweepAt+2*hour;
const sweepFeed=({gust=32,failed=false,missingGrid=false,issue=sweepAt,gridIssue=issue,qpf=0}={})=>async url=>{
 if(failed)throw Error('source offline');
 if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:22,gridY:50}};
 if(url.includes('/alerts/'))return {features:[]};
 const updateTime=new Date(issue).toISOString(),validTime=new Date(sweepLater).toISOString()+'/PT5H';
 if(url.endsWith('/forecast/hourly'))return {properties:{updateTime,elevation:{unitCode:'wmoUnit:ft',value:7000},periods:Array.from({length:5},(_,i)=>({startTime:new Date(sweepLater+i*hour).toISOString(),endTime:new Date(sweepLater+(i+1)*hour).toISOString(),isDaytime:true,temperature:35,temperatureUnit:'F',shortForecast:'Cloudy',windSpeed:'15 mph',windDirection:'SW',probabilityOfPrecipitation:{unitCode:'wmoUnit:percent',value:10}}))}};
 if(missingGrid)throw Error('grid unavailable');
 return {properties:{updateTime:new Date(gridIssue).toISOString(),windGust:{uom:'wmoUnit:km_h-1',values:[{validTime,value:gust}]},snowLevel:{uom:'wmoUnit:m',values:[{validTime,value:1300}]},quantitativePrecipitation:{uom:'wmoUnit:mm',values:Array.from({length:5},(_,i)=>({validTime:new Date(sweepLater+i*hour).toISOString()+'/PT1H',value:qpf}))}}};
};
test('unattended return weather rotates both passes and all 18 city points, six local, four Mt. Rose and nine approach points in 60 minutes with bounded requests',async()=>{
 const db=database(),seen=new Set();
 for(let i=0;i<60;i++){
  let calls=0;const at=sweepAt+i*60000,feed=sweepFeed();
  const r=await captureReturnWeatherSweep(db,url=>{calls++;return feed(url)},at);
  if(r.state==='not-due'){assert.equal(calls,0);continue}
  assert.equal(r.state,'reported');assert.ok(calls<=7);
  seen.add(r.group+'/'+r.id);
 }
 assert.equal(seen.size,39);
 for(const [group,n] of [['passes',2],['80',7],['50',5],['valley',6],['lake',6],['rose',4],['kingsbury',4],['approach88',5]]){
  const rows=await latestReturnWeatherSweep(db,group,sweepAt+60*60000);
  assert.equal(rows.length,n);assert.ok(rows.every(r=>r.state==='reported'&&r.hours===5&&r.gustHours===5&&r.snowLevelHours===5));
 }
 const expired=await latestReturnWeatherSweep(db,'valley',sweepAt+130*60000);
 assert.ok(expired.every(r=>r.state==='stale'));
 assert.equal(await latestReturnWeatherSweep({prepare(){throw Error('D1 offline')}},'50',sweepAt),null);
});
test('scheduled corridor comparison uses matched windows, preserves same-issue conflicts, and discloses outages',async()=>{
 const db=database(),due=sweepAt+((1+3-Math.floor(sweepAt/60000)%3)%3)*60000;
 const first=await captureReturnWeatherSweep(db,sweepFeed(),due);
 const receipt=async now=>(await latestReturnWeatherSweep(db,first.group,now)).find(r=>r.id===first.id);
 assert.equal((await receipt(due)).comparison.matchedHours,0);
 const second=due+60*60000;
 await captureReturnWeatherSweep(db,sweepFeed({gust:60}),second);
 const r=await receipt(second);
 assert.equal(r.state,'disputed');assert.equal(r.comparison.matchedHours,5);assert.equal(r.comparison.revisedHours,5);
 assert.equal(r.comparison.sameIssueConflicts,5);assert.equal(r.comparison.warningComparison,'same published alerts');
 const third=second+60*60000;
 await captureReturnWeatherSweep(db,sweepFeed({gust:60}),third);
 const retained=await receipt(third);
 assert.equal(retained.state,'disputed');assert.equal(retained.comparison.revisedHours,0);
 const outage=third+60*60000;
 await captureReturnWeatherSweep(db,sweepFeed({failed:true}),outage);
 assert.equal((await receipt(outage)).state,'unavailable');assert.equal((await receipt(outage)).comparison.matchedHours,0);
 const again=outage+60*60000;
 await captureReturnWeatherSweep(db,sweepFeed({missingGrid:true,issue:again}),again);
 const recovered=await receipt(again);
 assert.equal(recovered.state,'disputed');assert.equal(recovered.gustHours,0);assert.equal(recovered.comparison.matchedHours,0);assert.equal(recovered.issueEvidence.gridConflict,true);
 const newIssue=again+60*60000;await captureReturnWeatherSweep(db,sweepFeed({issue:newIssue}),newIssue);
 const resolved=await receipt(newIssue);assert.equal(resolved.state,'reported');assert.equal(resolved.issueEvidence.gridConflict,false);
 const app=page({now:new Date(second).toISOString()});await app.settle();
 const html=app.run('returnWeatherReceipt('+JSON.stringify(r)+')');
 assert.match(html,/Scheduled check.*same-issue forecasts differ.*5\/5 matched hours revised.*known fields only/);
 assert.doesNotMatch(html,/road clear|no material changes/i);
 app.clock.now+=66*60000;
 assert.match(app.run('returnWeatherReceipt('+JSON.stringify(r)+')'),/stale.*comparison unverified/);
});

test('return weather issue high-water marks survive older feeds and constrain foreground pass decisions',async()=>{
 const db=database(),due=sweepAt+((1+60-Math.floor(sweepAt/60000)%60)%60)*60000;
 const first=await captureReturnWeatherSweep(db,sweepFeed({issue:sweepAt}),due);
 const second=due+60*60000;
 await captureReturnWeatherSweep(db,sweepFeed({issue:sweepAt-hour}),second);
 const get=async at=>(await latestReturnWeatherSweep(db,first.group,at)).find(r=>r.id===first.id);
 const older=await get(second);
 assert.equal(older.state,'older-issue');assert.equal(older.comparison.hourlyRollback,true);assert.equal(older.comparison.gridRollback,true);
 assert.equal(older.comparison.matchedHours,0);assert.equal(older.issueEvidence.issuedAt,new Date(sweepAt).toISOString());
 const fixture={road:first.id,gridId:'REV/22,50',elevationFt:7000,issuedAt:new Date(sweepAt-hour).toISOString(),gridIssuedAt:new Date(sweepAt-hour).toISOString(),weatherScreen:{windows:[{start:second,end:second+3*hour}]}};
 const constrained=attachReturnWeatherEvidence({passes:[fixture]},[older],second).passes[0];
 assert.equal(constrained.unavailable,true);assert.equal(constrained.archiveConstraint.hourly,'older-issue');
 assert.deepEqual(constrained.weatherScreen,{windows:[],reason:'forecast-history-unverified'});
 const third=second+60*60000;
 await captureReturnWeatherSweep(db,sweepFeed({issue:third,gridIssue:sweepAt-hour}),third);
 const gridOnly=await get(third);assert.equal(gridOnly.state,'older-issue');assert.equal(gridOnly.comparison.hourlyRollback,false);assert.equal(gridOnly.comparison.gridRollback,true);assert.equal(gridOnly.gustHours,0);
 const newerHourly={...fixture,issuedAt:new Date(third).toISOString()};
 const constrainedGrid=attachReturnWeatherEvidence({passes:[newerHourly]},[gridOnly],third).passes[0];
 assert.equal(constrainedGrid.archiveConstraint.hourly,null);assert.equal(constrainedGrid.archiveConstraint.grid,'older-issue');
 assert.equal(constrainedGrid.unavailable,undefined);assert.equal(constrainedGrid.weatherScreen.reason,'forecast-history-unverified');
 const newer={...newerHourly,gridIssuedAt:new Date(third).toISOString()};
 assert.deepEqual(attachReturnWeatherEvidence({passes:[newer]},[gridOnly],third).passes[0],newer);
 assert.deepEqual(attachReturnWeatherEvidence({passes:[{...fixture,gridId:'REV/23,50'}]},[older],second).passes[0],{...fixture,gridId:'REV/23,50'});
 const app=page({now:new Date(third).toISOString()});await app.settle();
 assert.match(app.run('returnWeatherReceipt('+JSON.stringify(gridOnly)+')'),/older forecast issuance returned/);
 assert.match(app.run('passWindowMarkup('+JSON.stringify(constrainedGrid)+',Date.now())'),/No verified daylight pass window.*newer or disputed forecast issue/i);
});

test('South Lake Tahoe is a distinct US-50 return origin, not the Carson City or Meyers grid',async()=>{
 const requested=[];
 const data=await fetchReturnWeather(async url=>{
   requested.push(url);
   if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:34,gridY:81}};
   if(url.includes('/alerts/'))return {features:[]};
   return {properties:{updateTime:stamp(-1),elevation:{unitCode:'wmoUnit:ft',value:6254},periods:[period(0)]}};
 },'50',now,'South Lake Tahoe');
 assert.deepEqual(data.points.map(p=>p.name),['South Lake Tahoe']);
 assert.equal(data.points[0].gridId,'REV/34,81');
 assert.ok(requested.includes('https://api.weather.gov/points/38.9399,-119.9772'));
 assert.ok(requested.includes('https://api.weather.gov/alerts/active?point=38.9399,-119.9772'));
 assert.equal(requested.length,4);
 const a=page({now:stamp(0)});await a.settle();
 assert.match(a.run('departureMarkup("50",null,Date.now())'),/South Lake Tahoe/);
});

test('hourly QPF only displays exact one-hour accumulation and refuses prorating six-hour totals',async()=>{
 const d=await fetchPassWeather(async url=>{
  if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:26,gridY:76}};
  if(url.includes('/alerts/'))return {features:[]};
  if(url.endsWith('/forecast/hourly'))return {properties:{updateTime:stamp(-1),elevation:{unitCode:'wmoUnit:ft',value:7239},periods:[period(0),period(1),period(8)]}};
  return {properties:{updateTime:stamp(-1),quantitativePrecipitation:{uom:'wmoUnit:mm',values:[{validTime:stamp(0)+'/PT1H',value:2.54},{validTime:stamp(1)+'/PT6H',value:12.7},{validTime:stamp(8)+'/PT1H',value:0}]}}};
 },now,'80');
 assert.deepEqual(d.passes[0].hours.map(h=>h.precipAmountIn),[.1,null,0]);
});
test('Tahoe City and Kings Beach use their own matched NWS point queries, never Truckee or Reno',async()=>{
 const calls=[];
 for(const [name,coords,x] of [['Tahoe City','39.1677,-120.1452',32],['Kings Beach','39.2377,-120.0266',36]]){
  const used=[];const data=await fetchReturnWeather(async url=>{
   calls.push(url);used.push(url);
   if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:x,gridY:81}};
   if(url.includes('/alerts/'))return {features:[]};
   return {properties:{updateTime:stamp(-1),elevation:{unitCode:'wmoUnit:ft',value:6254},periods:[period(0)]}};
  },'80',now,name);
  assert.deepEqual(data.points.map(p=>p.name),[name]);assert.equal(data.points[0].gridId,'REV/'+x+',81');
  assert.ok(used.includes('https://api.weather.gov/points/'+coords));assert.ok(used.includes('https://api.weather.gov/alerts/active?point='+coords));assert.equal(used.length,4);
 }
 assert.equal(calls.length,8);
});


test('exact hourly QPF revisions belong to the raw grid issue, independent of the hourly forecast clock',async()=>{
 const db=database(),due=sweepAt+((1+3-Math.floor(sweepAt/60000)%3)%3)*60000;
 const first=await captureReturnWeatherSweep(db,sweepFeed({qpf:0}),due);
 const second=due+60*60000,receipt=async at=>(await latestReturnWeatherSweep(db,first.group,at)).find(r=>r.id===first.id);
 await captureReturnWeatherSweep(db,sweepFeed({qpf:2.54,gridIssue:second,issue:sweepAt}),second);
 const changed=await receipt(second);
 assert.equal(changed.state,'reported');assert.equal(changed.comparison.revisedHours,5);
 assert.equal(changed.comparison.hourlyConflict,false);assert.equal(changed.comparison.gridConflict,false);
 const third=second+60*60000;
 await captureReturnWeatherSweep(db,sweepFeed({qpf:5.08,gridIssue:second,issue:third}),third);
 const conflict=await receipt(third);
 assert.equal(conflict.state,'disputed');assert.equal(conflict.comparison.hourlyConflict,false);
 assert.equal(conflict.comparison.gridConflict,true);
});

test('foreground same-issue conflict is detected without waiting for another scheduled check; independent products retain their own clocks',async()=>{
 const db=database(),due=sweepAt+((1+3-Math.floor(sweepAt/60000)%3)%3)*60000;
 const first=await captureReturnWeatherSweep(db,sweepFeed({qpf:0}),due);
 const now=due+5*60000;
 const current=first.group==='passes'?await fetchPassWeather(sweepFeed({qpf:2.54}),now,first.id):await fetchReturnWeather(sweepFeed({qpf:2.54}),first.group,now,first.id);
 const getRow=x=>(x.passes||x.points)[0];
 const background=await latestReturnWeatherSweep(db,first.group,now,current),receipt=background.find(r=>r.id===first.id);
 assert.equal(receipt.state,'reported');assert.equal(receipt.foregroundComparison.gridMatched,5);
 assert.equal(receipt.foregroundComparison.hourlyMatched,5);assert.deepEqual(receipt.foregroundComparison.fields,['precipAmountIn']);
 assert.equal(receipt.foregroundComparison.hourlyConflict,false);assert.equal(receipt.foregroundComparison.gridConflict,true);
 const attached=getRow(attachReturnWeatherEvidence(current,background,now));
 assert.equal(attached.unavailable,false);assert.deepEqual(attached.archiveConstraint,{hourly:null,grid:'disputed'});
 assert.equal(attached.archiveIssue.checkedAt,new Date(due).toISOString());
 // A fresh hourly product with a different raw-grid issue is not an equal-issue conflict.
 const fresh=first.group==='passes'?await fetchPassWeather(sweepFeed({qpf:2.54,gridIssue:now}),now,first.id):await fetchReturnWeather(sweepFeed({qpf:2.54,gridIssue:now}),first.group,now,first.id);
 const freshBackground=await latestReturnWeatherSweep(db,first.group,now,fresh);
 assert.equal(freshBackground.find(r=>r.id===first.id).foregroundComparison.gridConflict,false);
 assert.equal(getRow(attachReturnWeatherEvidence(fresh,freshBackground,now)).archiveConstraint,undefined);
 // Same issue but altered hourly forecast must be withheld, even with a new QPF grid.
 const changed=getRow(fresh);changed.hours[0].temperatureF=25;
 const receipt2=await latestReturnWeatherSweep(db,first.group,now,fresh);
 assert.equal(receipt2.find(r=>r.id===first.id).foregroundComparison.hourlyConflict,true);
 const blocked=getRow(attachReturnWeatherEvidence(fresh,receipt2,now));
 assert.equal(blocked.unavailable,true);assert.equal(blocked.archiveConstraint.hourly,'disputed');
 const prior={...getRow(current),checkedAt:new Date(due).toISOString()};
 assert.equal(compareForegroundReturnWeather({...prior,gridId:'STO/11,30'},prior,now),null);
 assert.equal(compareForegroundReturnWeather(prior,prior,due+66*60000),null);
 assert.equal(compareForegroundReturnWeather({...prior,hours:prior.hours.map(h=>({...h,start:h.start+hour/2,end:h.end+hour/2}))},prior,now).gridMatched,0);
 // Public receipts never leak a raw archived forecast or mutate stored evidence.
 assert.equal((await latestReturnWeatherSweep(db,first.group,now)).find(r=>r.id===first.id).foregroundComparison,undefined);
});

test('Mt. Rose highway summit uses independently published road high point, not resort base or the NWS grid elevation',async()=>{
 const data=await fetchReturnWeather(async url=>{
  if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:40,gridY:97}};
  if(url.includes('/alerts/'))return {features:[]};
  if(url.endsWith('/forecast/hourly'))return {properties:{updateTime:stamp(-1),elevation:{unitCode:'wmoUnit:ft',value:8600},periods:[period(0),period(1)]}};
  return {};
 },'rose',now);
 const summit=data.points.find(p=>p.name==='Mt. Rose Highway summit');
 assert.equal(summit.roadElevationFt,8911);assert.equal(summit.gridElevationDifferenceFt,-311);
 assert.equal(summit.elevationSource,'https://fhwaapps.fhwa.dot.gov/bywaysp/byway/2034');
 assert.equal(data.points.find(p=>p.name==='Mt. Rose ski area').roadElevationFt,undefined);
 const absent=(await fetchReturnWeather(()=>null,'rose',now)).points.at(-1);
 assert.equal(absent.roadElevationFt,8911);assert.equal(absent.gridElevationDifferenceFt,null);
});


test('return weather ignores contradictory grid identity and malformed or negative raw metric intervals',async()=>{
 const read=async(kind,url)=>{
  if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:41,gridY:98}};
  if(url.includes('/alerts/'))return {features:[]};
  const id={gridId:'REV',gridX:41,gridY:98};
  if(url.endsWith('/forecast/hourly'))return {properties:{...id,...(kind==='wrong-hourly'?{gridX:40}:{}),updateTime:stamp(-1),elevation:{unitCode:'wmoUnit:ft',value:8200},periods:[period(0),period(1)]}};
  const interval={validTime:stamp(0)+'/PT1H',value:25};
  return {properties:{...id,...(kind==='wrong-grid'?{gridY:97}:{}),updateTime:stamp(-1),windGust:{uom:'wmoUnit:mi_h-1',values:[{...interval,value:kind==='negative'?-1:25},...(kind==='malformed'?[{validTime:'bad',value:26}]:[])]},snowLevel:{uom:'wmoUnit:ft',values:[{...interval,value:4500}]},quantitativePrecipitation:{uom:'wmoUnit:mm',values:[{...interval,value:kind==='negative'?-1:0},...(kind==='malformed'?[{validTime:'bad',value:1}]:[])]}}};
 };
 for(const kind of ['wrong-grid','wrong-hourly','malformed','negative','exact']){
  const [point]=(await fetchReturnWeather(url=>read(kind,url),'rose',now,'Mt. Rose ski area')).points;
  if(kind==='wrong-hourly'){assert.equal(point.unavailable,true);assert.deepEqual(point.hours,[]);continue}
  assert.equal(point.unavailable,false);
  assert.equal(point.hours[0].gustMph,kind==='exact'?25:null);
  assert.equal(point.hours[0].precipAmountIn,kind==='exact'?0:null);
  assert.equal(point.hours[0].snowLevelFt,kind==='wrong-grid'?null:4500);
  assert.equal(point.gridIssuedAt,kind==='wrong-grid'?null:stamp(-1));
 }
});

test('scheduled exact raw-grid recheck preserves same-issue uncertainty until a newer verified issue and blocks route advice',async()=>{
 const db=database(),at=sweepAt+hour,old=at-4*hour,slot=sweepAt;
 const read=(mode,clock=at)=>async(url,format)=>{
  const alternative=format==='jsonld',gridIssue=mode==='recovered'&&alternative?clock:old;
  const raw=await sweepFeed({issue:clock,gridIssue,gust:alternative&&mode==='conflict'?60:32})(url);
  if(url.includes('/gridpoints/')&&!url.endsWith('/forecast/hourly'))return {properties:{...raw.properties,gridId:'REV',gridX:22,gridY:50,elevation:{unitCode:'wmoUnit:ft',value:7000}}};
  return raw;
 };
 const result=await captureReturnWeatherSweep(db,read('conflict'),at,slot);
 assert.equal(result.group,'rose');assert.equal(result.state,'disputed');
 const lookup=async t=>(await latestReturnWeatherSweep(db,'rose',t)).find(r=>r.id===result.id);
 let receipt=await lookup(at);assert.equal(receipt.gridRepresentationCheck.state,'same-issue-grid-conflict');assert.equal(receipt.issueEvidence.gridConflict,true);assert.equal(receipt.gustHours,0);
 const passes=await fetchPassWeather(read('conflict'),at,'80');
 assert.equal(passes.passes[0].weatherScreen.reason,'forecast-history-unverified');
 const p=page({now:new Date(at).toISOString()});await p.settle();
 assert.match(p.run('corridorGridReadNote('+JSON.stringify(passes.passes[0])+')'),/Official grid values disagree at the same issue time/);
 assert.match(p.run('passWindowMarkup('+JSON.stringify(passes.passes[0])+',Date.now())'),/No verified daylight pass window/);
 await captureReturnWeatherSweep(db,read('unchanged',at+60000),at+60000,slot);
 receipt=await lookup(at+60000);assert.equal(receipt.state,'disputed');assert.equal(receipt.issueEvidence.gridConflict,true);
 await captureReturnWeatherSweep(db,read('recovered',at+120000),at+120000,slot);
 receipt=await lookup(at+120000);assert.equal(receipt.state,'reported');assert.equal(receipt.issueEvidence.gridConflict,false);assert.equal(receipt.gridRepresentationCheck.state,'recovered');assert.equal(receipt.gustHours,5);
 db.sql.close();
});

test('foreground recovery revalidates only exact products older than a retained corridor issue, preserves separate clocks and second archive check',async()=>{
 const t=Date.parse('2027-01-02T18:48:00Z'),older=t-7*hour,newer=t-18*60000;
 const id='Mt. Rose Highway summit',gridId='REV/40,97',height=8911;
 const stampAt=x=>new Date(x).toISOString(),periods=[0,1,2].map(i=>({startTime:stampAt(t+i*hour),endTime:stampAt(t+(i+1)*hour),temperature:33+i,temperatureUnit:'F',shortForecast:'Cloudy',windSpeed:'12 mph',windDirection:'W',isDaytime:true,probabilityOfPrecipitation:{unitCode:'wmoUnit:percent',value:10}}));
 const base={gridId:'REV',gridX:40,gridY:97,elevation:{unitCode:'wmoUnit:ft',value:height}},field=(unit,value)=>({uom:unit,values:[{validTime:stampAt(t)+'/PT3H',value}]});
 const evidence={id,issueEvidence:{gridId,elevationFt:height,issuedAt:stampAt(newer),gridIssuedAt:stampAt(newer),hourlyConflict:false,gridConflict:false},checkedAt:stampAt(t-60000)};
 const run=async(mode)=>{
  const calls=[],counts={},backgrounds=[];
  const read=async(url,format)=>{
   calls.push({url,format});if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:40,gridY:97}};if(url.includes('/alerts/')){if(mode==='alert-denied')throw Error('Source returned 429');return {features:[]}}
   const hourly=url.endsWith('/forecast/hourly'),key=hourly?'hourly':'grid',n=counts[key]=(counts[key]||0)+1;
   if(mode==='denied'&&hourly&&n===2)throw Error('Source returned 403');
   const issue=n===1?(mode==='grid-only'&&hourly?newer:older):mode==='unchanged'?older:newer;
   const cell=mode==='wrong-cell'&&n===2?{...base,gridX:41}:base;
   return {properties:{...cell,updateTime:stampAt(issue),...(hourly?{periods}:{windGust:field('wmoUnit:mi_h-1',24),snowLevel:field('wmoUnit:ft',8500)})}};
  };
  const get=async current=>{backgrounds.push(current.points[0].issuedAt);return mode==='lost-history'&&backgrounds.length===2?null:mode==='same-issue-dispute'&&backgrounds.length===2?[{...evidence,foregroundComparison:{hourlyConflict:true}}]:[evidence]};
  const result=await fetchReturnWeather(read,'rose',t,id,get);return {row:result.points[0],counts,calls,backgrounds};
 };
 const recovered=await run('recovered');assert.deepEqual(recovered.counts,{hourly:2,grid:2});assert.equal(recovered.backgrounds.length,2);assert.equal(recovered.row.archiveConstraint,undefined);assert.equal(recovered.row.unavailable,false);assert.equal(recovered.row.archiveRevalidation.state,'recovered');assert.equal(recovered.row.issuedAt,stampAt(newer));assert.equal(recovered.row.gridIssuedAt,stampAt(newer));assert.equal(recovered.row.hours[0].gustMph,24);assert.equal(recovered.calls.at(-1).format,'jsonld');
 const ui=page({now:stampAt(t)});await ui.settle();assert.match(ui.run('corridorGridReadNote('+JSON.stringify(recovered.row)+')'),/Newer exact forecast recovered/);
 for(const mode of ['unchanged','wrong-cell','lost-history','same-issue-dispute','denied']){
  const x=await run(mode);assert.equal(x.row.archiveRevalidation.state,'unresolved',mode);assert.ok(x.row.archiveConstraint,mode);assert.equal(x.row.unavailable,true,mode);
  if(mode==='denied')assert.deepEqual(x.counts,{hourly:2,grid:1});
  if(mode==='lost-history')assert.equal(x.row.issuedAt,stampAt(older));
 }
 // Initial hourly/grid gap has its own bounded recheck; do not stack an
 // archive-driven second recheck for that cell in the same request.
 const one=await run('grid-only');assert.deepEqual(one.counts,{hourly:1,grid:2});assert.equal(one.row.archiveRevalidation,undefined);
 const denied=await run('alert-denied');assert.deepEqual(denied.counts,{});assert.equal(denied.row.unavailable,true);assert.equal(denied.row.archiveRevalidation,undefined);
});
