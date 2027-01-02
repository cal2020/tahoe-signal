import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {skiSample,summarizeSkiDay,withSkiDay,captureSkiDay,prepareScheduledOperationFeed,createOperationForegroundMemory} from '../worker/ski-day.js';
import {page} from './page-harness.mjs';
const at=(h,m=0)=>new Date(Date.UTC(2026,11,28,h+8,m)).toISOString();
const live=(time,counts=['Open','Hold','Scheduled','Closed'])=>({id:'heavenly',issuedAt:time,observedAt:time,lifts:counts.map((status,i)=>({status,id:i+'',name:'Chair '+i})),terrain:{open:2,total:3,unknown:0,trails:[]}});
test('daytime, sunset, overnight, no-report and unknown inventory stay distinct',()=>{
 const now=Date.parse(at(13)),r=live(at(13)),s=skiSample(r,now);
 assert.equal(s.lifts.open,1);assert.equal(s.lifts.percent,25);assert.equal(s.trails.percent,67);
 assert.equal(skiSample(live(at(18)),Date.parse(at(18))),null);
 assert.equal(skiSample(live(at(13),['Unknown']),now).lifts,null);
 assert.equal(skiSample(live(at(13),['Hold']),now).lifts.open,0);
 assert.equal(skiSample({...r,issuedAt:at(10)},now),null);
 assert.equal(skiSample({...r,issuedAt:at(14)},now),null);
 assert.equal(summarizeSkiDay([r],[s],Date.parse(at(29))).overall.lifts.open,1);
 assert.equal(summarizeSkiDay([r],[s],Date.parse(at(33))).overall.lifts,null);
});
test('after-hours counts are weighted, dated and visible, without filling missing trails',async()=>{
 const db=database(),now=at(18),reports=['heavenly','kirkwood','northstar','alpine','palisades','rose'].map(id=>({...live(now,['Closed']),id}));
 const d=await withSkiDay(db,{reports,retrievedAt:now},Date.parse(now));
 assert.deepEqual(d.overall.lifts,{open:51,total:104,resorts:6,percent:49});
 assert.deepEqual(d.overall.trails,{open:403,total:624,resorts:5,percent:65});
 assert.equal(d.reports[1].skiDay.latest.lifts.open,10);
 assert.equal(d.reports[1].skiDay.high.lifts.open,11);
 const a=page({now});await a.settle();a.run('Object.assign(liftView,{attempted:true,selected:"kirkwood",archive:true,overall:'+JSON.stringify(d.overall)+',reports:'+JSON.stringify(Object.fromEntries(d.reports.map(r=>[r.id,r])))+'}); renderLiftTerrain()');
 assert.match(a.elements.get('todaySkiDay').innerHTML,/49%.*51\/104.*65%.*403\/624.*5\/6 resorts/);
 assert.match(a.elements.get('liftSummary').innerHTML,/11\/12 lifts · 92%.*109\/110 trails · 99%.*10\/12 lifts/);
 assert.match(a.elements.get('liftComparison').innerHTML,/Daytime high/);
 assert.match(a.run("wxLiftCell('kirkwood',liftView.reports.kirkwood)"),/11\/12.*0 running/);
});
test('scheduled capture works with no open browser and does not overwrite earlier samples',async()=>{
 const db=database(),load=async time=>({retrievedAt:time,reports:[live(time)]}),time=at(11);
 for(let i=0;i<2;i++)assert.equal((await captureSkiDay(db,()=>load(time),Date.parse(time))).count,1);
 assert.equal(db.sql.prepare("SELECT count(*) AS n FROM evidence_cache WHERE cache_key='ski:2026-12-28:0660'").get().n,1);
 assert.equal((await captureSkiDay(db,()=>{throw Error('unwanted fetch')},Date.parse(at(17)))).state,'idle');
 const d=await withSkiDay(null,await load(at(17)),Date.parse(at(17)));
 assert.equal(d.archive,false);assert.equal(d.overall.lifts,null);
});
import {archiveSnowHour,withSnowHistory} from '../worker/ski-day.js';
test('central hourly archive retains sourced zeros and leaves gaps marked unavailable',async()=>{
 const db=database(),r={id:'alpine',source:'https://example.org/alpine',issuedAt:at(6),observedAt:at(7),stations:[{name:'Alpine Base',last24:'0'}]},gap={id:'alpine',unavailable:true,stations:[]};
 for(const [h,report] of [[7,r],[8,gap]])await archiveSnowHour(db,{reports:[report],retrievedAt:at(h)},Date.parse(at(h)));
 const d=await withSnowHistory(db,{reports:[gap]},Date.parse(at(9)));
 assert.equal(d.historyHours,2);assert.equal(d.reports[0].unavailable,true);
 assert.equal(d.reports[0].previousReport.stations[0].last24,'0');
 assert.equal(d.reports[0].previousReport.issuedAt,at(6));
});
test('a daytime closure preserves a dated previous operating-day sample instead of replacing it with today’s zero',()=>{
 const yesterday='2026-12-29T20:00:00Z',today='2026-12-30T20:00:00Z';
 const prior=skiSample({...live(yesterday,['Open','Open','Closed']),id:'alpine'},Date.parse(yesterday));
 const data=summarizeSkiDay([{...live(today,['Closed','Closed','Closed']),id:'alpine'}],[prior],Date.parse(today));
 assert.equal(data.days.alpine.previousOperating.date,'2026-12-29');
 assert.equal(data.days.alpine.previousOperating.lifts.open,2);
 assert.equal(data.days.alpine.shown.lifts.open,0);
});

import {captureResortHour,latestResortHour} from '../worker/ski-day.js';
test('late hourly scheduler captures six separate source states once, with missing and stale reports distinguished from zero snow',async()=>{
 const db=database(),at=Date.parse('2026-12-30T15:12:00Z'),checked=new Date(at).toISOString(),older=new Date(at-14*3600000).toISOString(),future=new Date(at+3600000).toISOString();
 const r=(id,issuedAt=checked,stations=[{name:'Named station',last24:'0'}])=>({id,issuedAt,observedAt:checked,stations,source:'https://example.org/'+id});
 const snow={retrievedAt:checked,reports:[{...r('kirkwood'),forecast:{writtenCheck:{status:'empty',checkedAt:checked}}},r('heavenly',older),r('alpine',future),r('palisades',checked,[{name:'Base',base:'48'}]),{...r('rose'),previousDay:true}]};
 const lifts={retrievedAt:checked,reports:[{...live(checked),id:'kirkwood'},{...live(checked),id:'alpine',terrain:null},{...live(checked,['Unknown']),id:'rose'}]};
 let loads=0;
 const loadSnow=async()=>{loads++;return snow},loadLifts=async()=>{loads++;return lifts};
 assert.equal((await captureResortHour(db,loadSnow,loadLifts,at-7*60000,()=>at)).state,'idle');
 const result=await captureResortHour(db,loadSnow,loadLifts,at,()=>at);
 assert.equal(result.state,'partial');assert.equal(result.snow.length,6);assert.equal(result.lifts.length,6);
 assert.deepEqual(result.snow.map(r=>[r.id,r.state]),[['kirkwood','reported'],['heavenly','stale'],['northstar','missing'],['alpine','time-unverified'],['palisades','not-reported'],['rose','reported']]);
 assert.equal(result.snow.at(-1).previousDay,true);assert.deepEqual(result.snow[0].writtenCheck,{status:'empty',checkedAt:checked});
 assert.equal(result.lifts.find(r=>r.id==='alpine').trails,null);
 assert.equal(result.lifts.find(r=>r.id==='rose').state,'not-reported');
 assert.equal((await captureResortHour(db,loadSnow,loadLifts,at+60000,()=>at+60000)).state,'already-recorded');
 assert.equal(loads,2);
 assert.deepEqual(await latestResortHour(db),result);
 const saved=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='snow:2026-12-30T15'").get().payload);
 assert.equal(saved[0].stations[0].last24,'0');assert.equal(saved[1].stale,true);assert.equal(saved[2].stations.length,0);
 // The next hour records source failures, not a false no-change result.
 const failed=await captureResortHour(db,()=>{throw Error('source down')},()=>{throw Error('source down')},at+3600000,()=>at+3600000);
 assert.equal(failed.state,'partial');assert.equal(failed.snow.filter(r=>r.state==='missing').length,6);
 const app=page({now:checked});await app.settle();
 app.run('state.latestHourly='+JSON.stringify(result));
 const html=app.run('wxHourlyReceipt()');
 assert.match(html,/snow 1\/6 · lifts 2\/6 · terrain 1\/6/);
 assert.match(html,/No text in the resort commentary section/);assert.match(html,/Heavenly · snow stale/);assert.match(html,/Alpine Meadows · snow time unverified/);
 assert.match(html,/not proof of unchanged snowfall or ski-area opening/);
});
import {checkResortCameras} from '../worker/ski-day.js';
test('camera pages and JPEG retrieval stay separate from frame times and measured snowfall',async()=>{
 const db=database(),at=Date.parse('2026-12-31T08:07Z');
 let calls=0,images=0;
 const load=()=>checkResortCameras(url=>{
  calls++;
  if(url.includes('palisades'))return 'relay.ozolio.com/pub.api?cmd=embed';
  if(url.includes('skirose'))throw Error('offline');
  if(url.includes('heavenly'))return 'Snow Stakes //player.brownrice.com/embed/dipper';
  return '//player.brownrice.com/embed/'+(url.includes('kirkwood')?'kirkwood':'northstar')+'snowstake Northstar Snowstake camera is cleared daily at 4:30 p.m.';
 },url=>{
  images++;
  return new Response(url.includes('northstar')?Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCABkAKADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCaiiiuo5QooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD/2Q==','base64'):'error',
   {headers:{'content-type':'image/jpeg',Date:new Date(at).toUTCString()}});
 },()=>at);
 const receipt=await captureResortHour(db,()=>null,()=>null,at,()=>at,load);
 assert.equal(receipt.cameras.length,6);assert.equal(images,2);assert.equal(calls,5);
 assert.deepEqual(receipt.cameras.map(c=>c.listed),[true,true,true,false,true,false]);
 assert.equal(receipt.cameras.find(r=>r.id==='rose').pageState,'unavailable');
 assert.equal(receipt.cameras.find(r=>r.id==='alpine').pageState,'read');
 assert.ok(receipt.cameras.every(r=>r.frameAt===null&&!('inches' in r)));
 assert.equal(receipt.cameras.find(r=>r.id==='northstar').imageEvidence.width,160);
 assert.equal(receipt.cameras.find(r=>r.id==='northstar').imageComparison.state,'not-compared');
 assert.deepEqual((await latestResortHour(db)).cameras,receipt.cameras);
 const p=page({now:new Date(at).toISOString()});await p.settle();
 p.run('state.latestError=false;state.latestHourly='+JSON.stringify(receipt));
 assert.match(p.run("wxCameraNote('northstar')"),/View snow stake.*Stake image received.*4:30 PM PT daily.*snowfall unverified/);
 assert.match(p.run("wxCameraNote('kirkwood')"),/Stake image unavailable/);
 assert.doesNotMatch(p.run("wxCameraNote('heavenly')"),/View snow stake/);
 const hourly=p.run('wxHourlyReceipt()');
 assert.match(hourly,/Resort cameras · 4\/6 listings verified · 1\/2 stake images received/);
 assert.match(hourly,/Alpine Meadows<\/strong>[^]*?camera listing unverified/);
 assert.match(hourly,/Mt\. Rose<\/strong>[^]*?camera page unavailable/);
 assert.match(hourly,/Northstar<\/strong>[^]*?stake image received[^]*?4:30 PM PT daily/);
 assert.match(hourly,/Image receipt does not establish the frame time, calibrated markings, or measured snowfall/);
 assert.equal((hourly.match(/Official webcams/g)||[]).length,6);
 p.run("state.latestHourly.cameras.find(r=>r.id==='northstar').imageComparison={state:'identical-bytes',previousCheckedAt:'2026-12-31T07:07:00Z'}");
 assert.match(p.run("wxCameraNote('northstar')"),/160 × 100 JPEG header checked.*Identical downloaded image.*camera may be frozen/);
 assert.match(p.run('wxHourlyReceipt()'),/Identical downloaded image.*camera may be frozen/);
 p.run("state.latestError=true");
 const oldHour=p.run('wxHourlyReceipt()');
 assert.match(oldHour,/Resort cameras · previous check · current coverage unverified/);
 assert.doesNotMatch(oldHour,/stake image received|4:30 PM PT daily/);
 assert.doesNotMatch(p.run("wxCameraNote('northstar')"),/image received|4:30 PM PT daily/);
 p.run('state.latestError=false;state.latestHourly.cameras.push({...state.latestHourly.cameras[0]});');
 assert.match(p.run('wxHourlyReceipt()'),/3\/6 listings verified/);
 p.run('delete state.latestHourly.cameras');
 assert.match(p.run('wxHourlyReceipt()'),/Hourly resort camera checks not recorded/);
});
test('a full closure yesterday does not erase the last dated day with running lifts at midnight',async()=>{
 const db=database(),sample=async (day,h,states)=>{
  const stamp=new Date(Date.UTC(2026,11,day,h+8)).toISOString();
  return captureSkiDay(db,async()=>({reports:[live(stamp,states)],retrievedAt:stamp}),Date.parse(stamp));
 };
 await sample(28,12,['Open','Open','Open']);
 await sample(29,10,['Open','Open','Hold']);
 await sample(29,12,['Open','Hold','Hold']);
 await sample(30,10,['Closed','Closed','Closed']);
 const atMidnight=Date.parse('2026-12-31T08:01:00Z');
 const read=now=>withSkiDay(db,{reports:[live(new Date(now).toISOString(),['Closed'])]},now);
 const previous=await read(atMidnight),day=previous.reports[0].skiDay;
 assert.equal(day.previousOperating.date,'2026-12-29');
 assert.equal(day.previousOperating.lifts.open,2);
 assert.equal(day.previousOperating.issuedAt,'2026-12-29T18:00:00.000Z');
 assert.equal(day.high.lifts.open,0);
 assert.equal(previous.overall.lifts.open,0);
 assert.equal(previous.overall.distinctLifts.open,0);
 assert.equal((await read(atMidnight+6*86400000)).reports[0].skiDay.previousOperating,null);
});

test('hourly receipt compares matching station fields and named lifts without inventing snow or declaring incomplete sources unchanged',async()=>{
 const db=database(),at=Date.parse('2026-12-30T18:08:00Z'),stamp=t=>new Date(t).toISOString();
 const source='https://example.org/report',area=(id,at,issue,values)=>({id,source,issuedAt:stamp(issue),observedAt:stamp(at),stations:[{name:'Summit station',...values}]}),
  snow=(t,next)=>({retrievedAt:stamp(t),reports:[
   area('kirkwood',t,at,{overnight:next?'0':'4',last24:next?'0':'4',base:'55'}),
   area('heavenly',t,t,{last24:next?'18':'14',last48:'23',base:'34'}),
   area('northstar',t,t,{last24:next?'0.0':'0',base:'55'}),
   ...(next?[]:[area('alpine',t,t,{last24:'16'})])
  ]}),
  lifts=(t,next)=>({reports:[{...live(stamp(t),next?['Hold','Open','Scheduled','Closed']:['Open','Hold','Scheduled','Closed']),id:'kirkwood',source},
   {...live(stamp(t)),id:'heavenly',source,terrain:{open:next?3:2,total:3,unknown:0}}]});
 const capture=(t,next)=>captureResortHour(db,()=>snow(t,next),()=>lifts(t,next),t,()=>t);
 const first=await capture(at,false);
 assert.equal(first.comparison.state,'baseline-missing');
 const second=await capture(at+3600000,true),c=second.comparison;
 assert.equal(c.state,'partial');assert.equal(c.previousCheckedAt,stamp(at));
 assert.equal(c.changes,6);
 const k=c.rows.find(r=>r.id==='kirkwood');
 assert.deepEqual(k.snowChanges.map(x=>[x.field,x.from,x.to,x.kind]),[['overnight','4','0','disputed'],['last24','4','0','disputed']]);
 assert.equal(k.snowComplete,false);
 assert.deepEqual(k.liftChanges.map(x=>[x.name,x.from,x.to]),[['Chair 0','Open','Hold'],['Chair 1','Hold','Open']]);
 assert.equal(k.liftComplete,true);
 assert.equal(c.rows.find(r=>r.id==='heavenly').terrainChange.to,3);
 assert.equal(c.rows.find(r=>r.id==='northstar').snowChanges.length,0);
 assert.equal(c.rows.find(r=>r.id==='alpine').snowComplete,false);
 const app=page({now:stamp(at+3600000)});await app.settle();
 app.run('state.latestError=false;state.latestHourly='+JSON.stringify(second));
 const html=app.run('wxHourlyReceipt()');
 assert.match(html,/6 snow\/lift\/terrain reported changes · comparison incomplete/);
 assert.match(html,/Same report timestamp discrepancy/);
 assert.match(html,/Chair 0 · Open → Hold/);
 app.run('state.latestError=true');
 assert.doesNotMatch(app.run('wxHourlyReceipt()'),/Chair 0 · Open → Hold/);
 const skipped=await capture(at+3*3600000,true);
 assert.equal(skipped.comparison.state,'baseline-missing');
 assert.equal(skipped.comparison.changes,0);
});


test('independent hourly SNOTEL receipt retains fresh SWE when depth is missing and does not create resort snowfall',async()=>{
 const db=database(),now=Date.parse('2026-12-31T10:15:00Z'),stamp=new Date(now).toISOString(),obs='2026-12-31T09:00:00.000Z';
 const s={id:'heavenly',name:'Heavenly Valley',elevation:8540,source:'https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=518&state=CA',depth:null,depthStale:true,swe:11.2,sweMeasuredAt:obs,sweStale:false,sweChange24h:3.4,sweChange24hFrom:'2026-12-30T09:00:00.000Z'};
 let calls=0;const load=()=>{calls++;return {retrievedAt:stamp,stations:[s]}};
 const capture=t=>captureResortHour(db,()=>null,()=>null,t,()=>t,null,null,null,load);
 const r=await capture(now);
 assert.equal(r.snow.filter(v=>v.state==='reported').length,0);
 assert.deepEqual(r.snotel.stations,[s]);assert.deepEqual((await latestResortHour(db)).snotel,r.snotel);
 assert.equal((await capture(now+60000)).state,'already-recorded');assert.equal(calls,1);
 const app=page({now:stamp});await app.settle();
 app.run('state.latestHourly='+JSON.stringify(r));
 const html=app.run('wxHourlyReceipt()');
 assert.match(html,/USDA snowpack · checked/);assert.match(html,/Snowpack depth: Not reported/);
 assert.match(html,/Snow water equivalent: <strong>11.2″/);assert.match(html,/Independent snowpack; not measured new resort snow/);
 assert.doesNotMatch(app.run("stationPack("+JSON.stringify(s)+")"),/Prior observation/);
 const both=app.run("stationPack("+JSON.stringify({...s,depth:50,measuredAt:obs,depthStale:false,sweStale:true,sweMeasuredAt:"2026-12-30T09:00:00.000Z",sweChange24h:null,sweChange24hFrom:null})+")");
 assert.match(both,/Snow water equivalent: <strong>11.2″<\/strong> · Prior observation/);
});


test('hourly check cannot certify unchanged snow when dated Northstar report and undated prose differ',async()=>{
 const db=database(),clock=Date.parse('2026-12-30T15:12Z'),ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
 const w={reportDate:'2026-12-30',last24:'23',narrative:{last24:'3'}};
 const check=(i,conflict)=>{
  const now=clock+i*3600000,stamp=new Date(now).toISOString(),source=id=>'https://example.org/'+id;
  const snow={retrievedAt:stamp,reports:ids.map(id=>({id,source:source(id),issuedAt:stamp,observedAt:stamp,stations:[{name:'Summit',last24:'23'}],...(id==='northstar'&&conflict?{writtenSnow:w}:{})}))};
  const lifts={retrievedAt:stamp,reports:ids.map(id=>({...live(stamp),id,source:source(id)}))};
  return captureResortHour(db,()=>snow,()=>lifts,now,()=>now);
 };
 const first=await check(0,true),second=await check(1,true),resolved=await check(2,false);
 assert.equal(first.state,'partial');assert.equal(second.state,'partial');
 assert.equal(second.snow.find(r=>r.id==='northstar').writtenDifference.dated,'23');
 assert.equal(second.comparison.state,'partial');assert.equal(second.comparison.changes,0);
 assert.equal(second.comparison.rows.find(r=>r.id==='northstar').snowComplete,false);
 assert.equal(resolved.comparison.state,'partial');assert.equal(resolved.state,'ok');
 const app=page({now:second.checkedAt});await app.settle();app.run('state.latestError=false;state.latestHourly='+JSON.stringify(second));
 const html=app.run('wxHourlyReceipt()');assert.match(html,/snow 5\/6/);assert.match(html,/No verified snow, lift or terrain changes · comparison incomplete/);
 assert.match(html,/Dec 30 written 23″ vs undated prose 3″/);
});

test('hourly measured coverage rejects placeholders and keeps known same-stamp revisions disputed even with no prior-hour baseline',async()=>{
 const db=database(),at=Date.parse('2026-12-30T14:12Z'),stamp=t=>new Date(t).toISOString();
 const ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
 const values=['TBD','0','0.0','8–2','4-6',''];
 const feeds=(t,corrected=false)=>({
  retrievedAt:stamp(t),reports:ids.map((id,i)=>({
   id,source:'https://example.org/'+id,issuedAt:stamp(corrected?t:at),observedAt:stamp(t),
   stations:[{name:'Resort station',last24:values[i]}],
   ...(id==='heavenly'&&t===at?{sameStampRevisions:[{issuedAt:stamp(at),stations:[{name:'Resort station',last24:'4'}]}]}:{}),
   ...(id==='northstar'&&t===at?{sameStampRevisions:[{issuedAt:stamp(at),stations:[{name:'Resort station',last24:0}]}]}:{})
  }))
 });
 const run=(t,corrected)=>captureResortHour(db,()=>feeds(t,corrected),()=>({reports:ids.map(id=>({...live(stamp(t)),id,source:'https://example.org/'+id}))}),t,()=>t);
 const first=await run(at,false);
 assert.equal(first.comparison.state,'baseline-missing');
 assert.deepEqual(first.snow.map(r=>r.state),['not-reported','disputed','reported','not-reported','reported','not-reported']);
 assert.equal(first.snow[1].sameStampConflict,true);
 assert.equal(first.snow[2].sameStampConflict,undefined);
 const second=await run(at+3600000,false);
 assert.equal(second.snow[1].state,'disputed');
 assert.equal(second.comparison.rows[1].snowComplete,false);
 assert.equal(second.comparison.rows[1].snowChanges.length,0);
 const third=await run(at+2*3600000,true);
 assert.equal(third.snow[1].state,'reported');
 assert.equal(third.comparison.rows[1].snowComplete,false,'disputed baseline is still incomplete');
 const app=page({now:first.checkedAt});await app.settle();
 app.run('state.latestError=false;state.latestHourly='+JSON.stringify(first));
 const html=app.run('wxHourlyReceipt()');
 assert.match(html,/snow 2\/6/);
 assert.match(html,/Heavenly · snow disputed/);
 assert.match(html,/Same report timestamp discrepancy · snowfall unverified/);
});

test('hourly operations detects canceled and newly scheduled lifts, distinguishes same-issue discrepancies, and disallows an uncertain baseline',async()=>{
 const {compareResortHours}=await import('../worker/ski-day.js');
 const at=Date.parse('2026-12-31T14:00:00Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/lifts';
 const make=(t,issue,statuses,openTime,trailOpen)=>({slot:stamp(t),checkedAt:stamp(t),lifts:[{id:'northstar',source,issuedAt:stamp(issue),observedAt:stamp(t),state:'reported',inventory:statuses.map((status,i)=>({id:String(i),name:'Chair '+i,status,openTime:i===2?openTime:null})),trails:{open:trailOpen,total:10}}]});
 const first=make(at,at,['Closed','Scheduled','Scheduled'],'9:00 AM',0);
 const second=make(at+3600000,at+3600000,['Scheduled','Closed','Scheduled'],'10:00 AM',0);
 let result=compareResortHours(second,[],first,[]),row=result.rows.find(x=>x.id==='northstar');
 assert.deepEqual(row.liftChanges.map(x=>[x.from,x.to,x.field,x.kind]),[['Closed','Scheduled','status','reported-change'],['Scheduled','Closed','status','reported-change'],['9:00 AM','10:00 AM','openTime','reported-change']]);
 assert.equal(row.liftComplete,true);
 second.lifts[0].issuedAt=first.lifts[0].issuedAt;
 second.lifts[0].trails.open=3;
 result=compareResortHours(second,[],first,[]);row=result.rows.find(x=>x.id==='northstar');
 assert.ok(row.liftChanges.every(x=>x.kind==='disputed'));assert.equal(row.liftComplete,false);assert.equal(row.liftDisputed,true);
 assert.equal(row.terrainChange.kind,'disputed');assert.equal(row.terrainComplete,false);assert.equal(row.terrainDisputed,true);
 second.comparison=result;
 const third=make(at+7200000,at,['Scheduled','Closed','Scheduled'],'10:00 AM',3);
 result=compareResortHours(third,[],second,[]);row=result.rows.find(x=>x.id==='northstar');assert.equal(row.liftDisputed,true);assert.equal(row.terrainDisputed,true);assert.equal(row.liftChanges.length,0);assert.equal(row.terrainChange,null);
 third.comparison=result;
 const fresh=make(at+10800000,at+10800000,['Open','Closed','Scheduled'],'10:00 AM',5);
 result=compareResortHours(fresh,[],third,[]);row=result.rows.find(x=>x.id==='northstar');assert.equal(row.liftComplete,false);assert.equal(row.terrainComplete,false);assert.equal(row.liftChanges.length,0);
 const rollback=make(at+14400000,at+3600000,['Scheduled','Closed','Scheduled'],'10:00 AM',0);
 result=compareResortHours(rollback,[],fresh,[]);row=result.rows.find(x=>x.id==='northstar');assert.equal(row.liftRollback.previousIssuedAt,fresh.lifts[0].issuedAt);assert.equal(row.liftComplete,false);
 const ui=page({now:stamp(at+3600000)});await ui.settle();
 ui.run('state.latestError=false;state.latestHourly='+JSON.stringify({...second, snow:[{id:'northstar',state:'missing'}], comparison:second.comparison}));
 const html=ui.run('wxHourlyReceipt()');assert.match(html,/Planned opening/);assert.match(html,/Same report timestamp discrepancy/);
});

test('Northstar same-clock 43 to 40 inch 48h dispute survives a failed hourly check and a fresh browser',async()=>{
 const db=database(),start=Date.parse('2026-12-31T15:08Z'),issue='2026-12-31T14:25:00.000Z',source='https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
 const make=(now,value)=>({retrievedAt:new Date(now).toISOString(),reports:[{id:'northstar',source,issuedAt:issue,observedAt:new Date(now).toISOString(),stations:[{name:'Summit reporting',last24:'17',last48:value}]}]});
 const hourly=(i,value)=>{const now=start+i*3600000;return captureResortHour(db,()=>value==null?null:make(now,value),()=>null,now,()=>now)};
 await hourly(0,'43');
 const changed=await hourly(1,'40');
 assert.equal(changed.snow.find(r=>r.id==='northstar').state,'disputed');
 assert.equal(changed.comparison.rows.find(r=>r.id==='northstar').snowChanges[0].field,'last48');
 await hourly(2,null);
 const recovered=await hourly(3,'40');
 assert.equal(recovered.snow.find(r=>r.id==='northstar').state,'disputed');
 assert.equal(recovered.comparison.rows.find(r=>r.id==='northstar').snowDisputed,true);
 assert.equal(recovered.comparison.rows.find(r=>r.id==='northstar').snowChanges.length,0,'no duplicate transition');
 const fresh=await withSnowHistory(db,make(start+3*3600000,'40'),start+3*3600000);
 const report=fresh.reports[0];
 assert.equal(report.sameStampRevisions.length,1);
 assert.equal(report.sameStampRevisions[0].stations[0].last48,'43');
 const ui=page({now:recovered.checkedAt});await ui.settle();
 assert.equal(ui.run('snowStations('+JSON.stringify(report)+')')[0].last48,'Disputed');
 assert.equal(ui.run('snowRevisionFacts('+JSON.stringify(report)+')').length,1);
});
test('nested same-clock alternate reading and older response remain suspect after missing hours',async()=>{
 const db=database(),start=Date.parse('2026-12-31T15:08Z'),source='https://example.org/heavenly',issue='2026-12-31T14:25:00.000Z';
 const hourly=(i,report)=>{const now=start+i*3600000,observedAt=new Date(now).toISOString();return captureResortHour(db,()=>report?{retrievedAt:observedAt,reports:[{id:'heavenly',source,observedAt,...report}]}:null,()=>null,now,()=>now)};
 const stations=[{name:'Resort station',last24:'0'}];
 await hourly(0,{issuedAt:issue,stations,sameStampRevisions:[{issuedAt:issue,source:'https://example.org/official-xml',alternateSource:true,stations:[{name:'Resort station',last24:'4'}]}]});
 await hourly(1,null);
 const recovered=await hourly(2,{issuedAt:issue,stations});
 assert.equal(recovered.snow[1].state,'disputed');
 assert.equal(recovered.comparison.rows[1].snowChanges.length,0);
 const fresh=await hourly(3,{issuedAt:'2026-12-31T18:00:00Z',stations:[{name:'Resort station',last24:'1'}]});
 assert.equal(fresh.snow[1].state,'reported');
 const afterFresh=await withSnowHistory(db,{reports:[{id:'heavenly',source,issuedAt:'2026-12-31T18:00:00Z',stations:[{name:'Resort station',last24:'1'}]}]},start+3*3600000);
 assert.equal(afterFresh.reports[0].historicalRevisions[0].earlier[0].stations[0].last24,'4');
 assert.equal(afterFresh.reports[0].historicalRevisions[0].earlier[0].alternateSource,true);
 assert.equal(afterFresh.reports[0].historicalRevisions[0].earlier[0].observedAt,null,'do not invent an earlier observation time');
 await hourly(4,null);
 const rollback=await hourly(5,{issuedAt:issue,stations});
 assert.equal(rollback.snow[1].state,'stale');
 assert.equal(rollback.comparison.rows[1].snowRollback.previousIssuedAt,'2026-12-31T18:00:00Z');
 assert.equal(rollback.comparison.rows[1].snowComplete,false);
});

test('partial Mt. Rose status retains known lift and named zone evidence without inventing trail totals',async()=>{
 const db=database(),start=Date.parse('2026-12-31T16:08Z'),source='https://skirose.com/feed/snow-report-xml';
 const hourly=(i,states,zone)=>{const now=start+i*3600000,stamp=new Date(now).toISOString();return captureResortHour(db,()=>null,()=>({retrievedAt:stamp,reports:[{id:'rose',source,issuedAt:stamp,observedAt:stamp,lifts:states.map((status,j)=>({id:String(j),name:['Northwest Express','Zephyr Express','Wizard'][j],status})),zones:[{name:'Chutes gates',status:zone}],terrain:null}]}),now,()=>now)};
 const first=await hourly(0,['Scheduled','Unknown','Closed'],'Closed');
 const r=first.lifts.find(r=>r.id==='rose');
 assert.equal(r.state,'partial');assert.equal(r.lifts,null);assert.equal(r.trails,null);
 assert.equal(r.knownLiftCount,2);assert.equal(r.listedLiftCount,3);assert.equal(r.inventory[1].status,'Unknown');assert.equal(r.zones[0].status,'Closed');
 const second=await hourly(1,['Hold','Open','Closed'],'Open');
 const row=second.comparison.rows.find(r=>r.id==='rose');
 assert.equal(row.liftComplete,false);assert.equal(row.terrainComplete,false);
 assert.deepEqual(row.liftChanges.map(v=>[v.name,v.from,v.to]),[['Northwest Express','Scheduled','Hold']]);
 assert.deepEqual(row.zoneChanges.map(v=>[v.name,v.from,v.to]),[['Chutes gates','Closed','Open']]);
 const ui=page({now:second.checkedAt});await ui.settle();
 ui.run('state.latestError=false;state.latestHourly='+JSON.stringify(first));let html=ui.run('wxHourlyReceipt()');
 assert.match(html,/Mt\. Rose · snow missing[^]*?<strong>Lifts · partial<\/strong>/);assert.match(html,/2\/3 lift states reported.*Zephyr Express unverified/);assert.match(html,/Chutes gates: Closed/);
 ui.run('state.latestHourly='+JSON.stringify(second));html=ui.run('wxHourlyReceipt()');
 assert.match(html,/Chutes gates · terrain zone Closed → Open/);assert.match(html,/comparison incomplete/);
 assert.doesNotMatch(html,/Zephyr Express · Unknown → Open/);
});

test('same-clock operation disputes survive an unavailable hour, preserve named evidence and do not count a recovered reading as a new change',async()=>{
 const db=database(),start=Date.parse('2026-12-31T15:08Z'),source='https://skirose.com/lift-status/',stamp=t=>new Date(t).toISOString();
 const hourly=(i,issue,status,zone,trailCount=2,otherSource=source)=>{
  const now=start+i*3600000;
  const feed=status==null?null:{retrievedAt:stamp(now),reports:[{id:'rose',source:otherSource,issuedAt:stamp(issue),observedAt:stamp(now),lifts:[{id:'nw',name:'Northwest Express',status},{id:'zephyr',name:'Zephyr Express',status:'Scheduled'}],zones:[{name:'Chutes',status:zone}],terrain:{open:trailCount,total:10}}]};
  return captureResortHour(db,()=>null,()=>feed,now,()=>now);
 };
 await hourly(0,start,'Scheduled','Closed');
 await hourly(1,start,null,null);
 const recovered=await hourly(2,start,'Open','Open',3);
 const row=recovered.comparison.rows.find(r=>r.id==='rose'),l=recovered.lifts.find(r=>r.id==='rose');
 assert.equal(recovered.comparison.state,'partial');
 assert.equal(recovered.comparison.changes,0);
 assert.equal(row.liftDisputed,true);assert.equal(row.terrainDisputed,true);
 assert.equal(row.liftComplete,false);assert.equal(row.terrainComplete,false);
 assert.equal(l.state,'disputed');assert.equal(l.inventory[0].status,'Open','raw official report is preserved');
 assert.deepEqual(row.operationConflicts.map(x=>[x.scope,x.name,x.from,x.to]),[['lift','Northwest Express','Scheduled','Open'],['terrain','Chutes','Closed','Open'],['terrain','Trail count','2/10','3/10']]);
 assert.ok(row.operationConflicts.every(x=>x.previousObservedAt===stamp(start)&&x.observedAt===stamp(start+7200000)));
 const next=await hourly(3,start,'Open','Open',3);
 assert.equal(next.lifts.at(-1).state,'stale');assert.equal(next.lifts.at(-1).sameStampConflict,true);assert.equal(next.comparison.changes,0);
 const fresh=await hourly(4,start+14400000,'Scheduled','Closed',2);
 assert.equal(fresh.lifts.at(-1).state,'reported');
 assert.equal(fresh.comparison.rows.at(-1).liftDisputed,undefined);
 await hourly(5,start,null,null);
 const rollback=await hourly(6,start+14400000-60000,'Open','Open',3);
 assert.equal(rollback.lifts.at(-1).state,'stale');assert.equal(rollback.comparison.rows.at(-1).liftRollback.previousIssuedAt,stamp(start+14400000));
 const newSource=await hourly(7,start+21600000,'Open','Open',3,'https://skirose.com/alternate');
 assert.equal(newSource.comparison.rows.at(-1).liftRollback,undefined);
 const ui=page({now:recovered.checkedAt});await ui.settle();
 ui.run('state.latestError=false;state.latestHourly='+JSON.stringify(recovered));
 const html=ui.run('wxHourlyReceipt()');
 assert.match(html,/Mt\. Rose · snow missing[^]*?<strong>Lifts · disputed<\/strong>/);
 assert.match(html,/Northwest Express · Scheduled vs Open · same report time/);
 assert.match(html,/Chutes · Closed vs Open · same report time/);
 assert.match(html,/Trail count · 2\/10 vs 3\/10 · same report time/);
});

test('live operations and operating-day totals withhold same-clock disputed states, preserve the reported values and reject rollback',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:08Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/lifts';
 const feed=(time,issue,states,count)=>({retrievedAt:stamp(time),reports:[{id:'northstar',source,issuedAt:stamp(issue),observedAt:stamp(time),lifts:states.map((status,i)=>({id:String(i),name:'Chair '+i,status})),terrain:{open:count,total:3,unknown:0,trails:[{id:'a',name:'A',status:'Open'},{id:'b',name:'B',status:count===2?'Open':'Closed'},{id:'c',name:'C',status:'Closed'}]}}]});
 // Archive a positive operating observation and an hourly read. The next
 // source response contradicts both under the identical publication time.
 const first=feed(at,at,['Open','Hold'],2);
 await captureSkiDay(db,()=>first,at+2*60000);
 await captureResortHour(db,()=>null,()=>first,at,()=>at);
 const returned=feed(at+5*60000,at,['Closed','Hold'],1);
 const output=await withSkiDay(db,returned,at+5*60000),r=output.reports[0];
 assert.equal(output.operationHistoryHours,1);
 assert.equal(r.operationDispute.lifts,true);assert.equal(r.operationDispute.terrainCount,true);
 assert.equal(r.lifts[0].status,'Unknown');assert.equal(r.lifts[0].reportedStatus,'Closed');assert.equal(r.lifts[1].status,'Hold');
 assert.equal(r.terrain.reportedOpen,1);assert.equal(r.terrain.unknown,1);assert.equal(r.terrain.open,1);assert.deepEqual(r.terrain.trails.map(t=>t.status),['Open','Unknown','Closed']);
 assert.equal(r.skiDay.high,null);assert.equal(output.overall.lifts,null);assert.equal(output.overall.trails,null);
 assert.equal(output.overall.distinctLifts.open,0);
 const ui=page({now:returned.retrievedAt});await ui.settle();
 ui.run('liftView.reports.northstar='+JSON.stringify(r));
 assert.match(ui.run("wxLiftCell('northstar',liftView.reports.northstar)"),/0 listed open.*running count unknown.*Same report time discrepancy/);
 assert.equal(ui.run("trailRatio(liftView.reports.northstar.terrain)"),'1/3 reported · disputed');
 assert.match(ui.run("liftStamp(liftView.reports.northstar)"),/Same report time discrepancy/);
 // A genuinely later publication is a different issue, not a permanent hold.
 const next=feed(at+3600000,at+3600000,['Open','Open'],2);
 await captureResortHour(db,()=>null,()=>next,at+3600000,()=>at+3600000);
 assert.equal((await withSkiDay(db,next,at+3600000)).reports[0].lifts[0].status,'Open');
 const older=feed(at+3660000,at,['Closed','Hold'],1);
 const rolled=(await withSkiDay(db,older,at+3660000)).reports[0];
 assert.equal(rolled.olderResponseAt,stamp(at));assert.equal(rolled.newerIssuedAt,stamp(at+3600000));assert.equal(rolled.stale,true);
 assert.equal(skiSample(rolled,at+3660000),null);
 ui.run('liftView.reports.northstar='+JSON.stringify(rolled));
 assert.equal(ui.run("!!liftOlder(liftView.reports.northstar)"),true);
});

test('between-hour daylight operation correction survives a newer issue and is excluded from operating-day highs',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:00Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/northstar';
 const make=(time,issue,states,trails)=>({retrievedAt:stamp(time),reports:[{id:'northstar',source,issuedAt:stamp(issue),observedAt:stamp(time),lifts:states.map((status,i)=>({id:String(i),name:'Chair '+i,status})),terrain:{open:trails,total:10,unknown:0}}]});
 const first=make(at,at,['Open','Open'],9),second=make(at+300000,at,['Closed','Hold'],2);
 await captureSkiDay(db,()=>first,at);
 const current=await withSkiDay(db,second,at+300000);
 assert.equal(current.operationHistoryHours,0);assert.equal(current.operationSampleCount,1);
 assert.equal(current.reports[0].operationDispute.lifts,true);assert.equal(current.reports[0].lifts[0].reportedStatus,'Closed');assert.equal(current.reports[0].terrain.reportedOpen,2);
 await captureSkiDay(db,()=>second,at+300000);
 const sample=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='ski:2026-12-31:0545'").get().payload)[0];
 assert.equal(sample.lifts,null);assert.equal(sample.trails,null);assert.equal(sample.rawOperations.inventory[0].status,'Closed');assert.equal(sample.rawOperations.sameStampConflict,true);
 const hour=await captureResortHour(db,()=>null,()=>make(at+420000,at,['Closed','Hold'],2),at+420000,()=>at+420000);
 assert.equal(hour.lifts[2].state,'disputed');assert.equal(hour.comparison.rows[2].liftDisputed,true);
 assert.equal(hour.comparison.changes,0);
 const third=make(at+600000,at+600000,['Open','Closed'],3);
 const next=await withSkiDay(db,third,at+600000);
 assert.equal(next.reports[0].operationDispute,undefined);
 assert.equal(next.reports[0].skiDay.high.lifts.open,1);assert.equal(next.reports[0].skiDay.terrainHigh.trails.open,3);
 assert.equal(next.overall.distinctLifts.open,1);
});

test('Alpine trail identities detect equal-count same-clock swaps, even across five-minute samples',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:00Z'),stamp=t=>new Date(t).toISOString(),source='https://www.palisadestahoe.com/mountain-information/mountain-report';
 const feed=(time,issue,states,ids=['6030','6031','6032'],published=2)=>({retrievedAt:stamp(time),reports:[{id:'alpine',source,issuedAt:stamp(issue),observedAt:stamp(time),lifts:[{id:'lift',name:'Summit',status:'Open'}],terrain:{open:states.filter(s=>s==='Open').length,closed:states.filter(s=>s==='Closed').length,unknown:0,total:states.length,publishedOpen:published,publishedTotal:states.length,trails:states.map((status,i)=>({id:ids[i],name:'Trail '+ids[i],status}))}}]});
 const first=feed(at,at,['Open','Closed','Open']);
 const swap=feed(at+300000,at,['Closed','Open','Open']);
 await captureSkiDay(db,()=>first,at);
 const result=await withSkiDay(db,swap,at+300000),r=result.reports[0];
 assert.equal(r.operationDispute.terrainCount,true);
 assert.deepEqual(r.operationDispute.conflicts.filter(x=>x.scope==='trail').map(x=>[x.id,x.from,x.to]),[['6030','Open','Closed'],['6031','Closed','Open']]);
 assert.deepEqual(r.terrain.trails.map(x=>x.status),['Unknown','Unknown','Open']);
 assert.equal(r.terrain.open,1);assert.equal(r.terrain.unknown,2);assert.equal(r.terrain.reportedOpen,2);
 assert.equal(result.overall.trails,null);assert.equal(result.overall.lifts.open,1);
 await captureSkiDay(db,()=>swap,at+300000);
 const sample=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='ski:2026-12-31:0545'").get().payload)[0];
 assert.deepEqual(sample.rawOperations.trailInventory,[['6030','Closed'],['6031','Open'],['6032','Open']]);
 assert.equal(sample.rawOperations.trailDisputed,true);
 const next=feed(at+600000,at+600000,['Closed','Open','Open']);
 const after=await withSkiDay(db,next,at+600000);
 assert.equal(after.reports[0].operationDispute,undefined);assert.equal(after.reports[0].skiDay.terrainHigh.issuedAt,stamp(at+600000));
 // Published aggregate and named inventory are separately retained.
 const aggregate=feed(at+660000,at+600000,['Closed','Open','Open'],undefined,1);
 await captureSkiDay(db,()=>next,at+600000);
 const changed=await withSkiDay(db,aggregate,at+660000);
 assert.equal(changed.reports[0].operationDispute.conflicts[0].field,'published-count');
 assert.deepEqual(changed.reports[0].terrain.trails.map(x=>x.status),['Closed','Open','Open']);
 assert.equal(changed.overall.trails,null);
 const inventory=feed(at+720000,at+600000,['Closed','Open','Open'],['6030','6031','6039']);
 const altered=await withSkiDay(db,inventory,at+720000);
 assert.ok(altered.reports[0].operationDispute.conflicts.some(x=>x.field==='inventory'));
 assert.equal(altered.reports[0].terrain.unknown,3);
});

test('hourly named trail transitions are visible without aggregate or repeated discrepancy duplication',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:08Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/alpine';
 const run=(hour,issue,states,ids=['6030','6031'])=>{
  const now=at+hour*3600000;
  return captureResortHour(db,()=>null,()=>({retrievedAt:stamp(now),reports:[{id:'alpine',source,issuedAt:stamp(issue),observedAt:stamp(now),lifts:[{id:'l',name:'Lift',status:'Open'}],terrain:{open:1,total:2,unknown:0,trails:states.map((status,i)=>({id:ids[i],name:'Trail '+ids[i],status}))}}]}),now,()=>now);
 };
 await run(0,at,['Closed','Open']);
 const change=await run(1,at+3600000,['Open','Closed']);
 const c=change.comparison.rows[3];assert.equal(c.terrainChange,null);assert.equal(c.terrainComplete,true);
 assert.deepEqual(c.trailChanges.map(x=>[x.id,x.kind]),[['6030','reported-change'],['6031','reported-change']]);
 const dispute=await run(2,at+3600000,['Closed','Open']);
 const d=dispute.comparison.rows[3];assert.equal(d.trailDisputed,true);assert.equal(d.terrainComplete,false);assert.equal(d.liftComplete,true);
 const ui=page({now:dispute.checkedAt});await ui.settle();ui.run('state.latestError=false;state.latestHourly='+JSON.stringify(dispute));
 const html=ui.run('wxHourlyReceipt()');
 assert.equal((html.match(/Trail 6030 · trail Open → Closed/g)||[]).length,1);
 assert.doesNotMatch(html,/Trail 6030 · Open vs Closed/);
 const repeat=await run(3,at+3600000,['Closed','Open']);
 assert.equal(repeat.comparison.rows[3].trailDisputed,true);
 assert.equal(repeat.comparison.changes,0);
 const missing=await run(4,at+4*3600000,['Closed','Open'],['6030','9999']);
 assert.equal(missing.comparison.rows[3].terrainComplete,false);
 assert.equal(missing.comparison.rows[3].trailChanges,undefined);
});

test('foreground same-issue trail revisions persist between both scheduled checks and repeated identical reads do not write',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:01Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/alpine';
 const feed=(time,issue,states)=>({retrievedAt:stamp(time),reports:[{id:'alpine',source,issuedAt:stamp(issue),observedAt:stamp(time),lifts:[{id:'1',name:'Summit',status:'Open'}],terrain:{open:1,closed:1,total:2,unknown:0,trails:states.map((status,i)=>({id:String(6030+i),name:'Trail '+(6030+i),status}))}}]});
 const first=feed(at,at,['Open','Closed']),second=feed(at+60000,at,['Closed','Open']);
 const initial=await withSkiDay(db,first,at);
 assert.equal(initial.operationForegroundArchive,'available');assert.equal(initial.reports[0].operationDispute,undefined);
 const readLedger=()=>db.sql.prepare("SELECT payload,observed FROM evidence_cache WHERE cache_key='operation-foreground:v1'").get();
 const same=readLedger();
 await withSkiDay(db,feed(at+30000,at,['Open','Closed']),at+30000);
 assert.deepEqual(readLedger(),same);
 const next=await withSkiDay(db,second,at+60000);
 assert.equal(next.operationHistoryHours,0);assert.equal(next.operationSampleCount,0);
 assert.equal(next.reports[0].operationDispute.terrainCount,true);
 assert.deepEqual(next.reports[0].terrain.trails.map(r=>r.status),['Unknown','Unknown']);
 assert.equal(next.overall.trails,null);
 const hour=await captureResortHour(db,()=>null,()=>feed(at+420000,at,['Closed','Open']),at+420000,()=>at+420000);
 assert.equal(hour.operationForegroundArchive,'available');
 assert.equal(hour.comparison.rows[3].trailDisputed,true);
 assert.equal(hour.comparison.changes,0);
 const third=await withSkiDay(db,feed(at+480000,at+480000,['Open','Closed']),at+480000);
 assert.equal(third.reports[0].operationDispute,undefined);
 assert.equal(third.overall.trails.open,1);
 const stored=JSON.parse(readLedger().payload);
 assert.equal(stored.disputes.length,1);assert.equal(stored.disputes[0].trailDisputed,true);
});

test('out-of-order concurrent foreground reads retain both same-issue observations without false rollback',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:01Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/alpine';
 const feed=(time,status)=>({retrievedAt:stamp(time),reports:[{id:'alpine',source,issuedAt:stamp(at),observedAt:stamp(time),lifts:[{id:'1',name:'Summit',status}]}]});
 // A later source read can finish before a slower earlier request.
 const results=await Promise.all([withSkiDay(db,feed(at+2000,'Open'),at+2000),withSkiDay(db,feed(at+1000,'Hold'),at+2000)]);
 const stored=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='operation-foreground:v1'").get().payload);
 assert.equal(stored.groups[0].rows.length,2);
 assert.equal(stored.groups[0].flags.lifts,true);
 assert.ok(results.some(x=>x.reports[0].operationDispute?.lifts));
 const third=await withSkiDay(db,feed(at+3000,'Open'),at+3000);
 assert.equal(third.reports[0].lifts[0].status,'Unknown');
 assert.equal(third.reports[0].olderResponseAt,undefined);
});

test('bounded foreground variants cannot silently establish a full inventory comparison after compaction',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:01Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/alpine';
 const feed=(time,status)=>({retrievedAt:stamp(time),reports:[{id:'alpine',source,issuedAt:stamp(at),observedAt:stamp(time),lifts:[{id:'1',name:'Summit',status}]}]});
 for(const [i,status] of ['Open','Hold','Closed','Scheduled','Delayed'].entries())await withSkiDay(db,feed(at+i*1000,status),at+i*1000);
 const result=await withSkiDay(db,feed(at+6000,'Open'),at+6000);
 assert.equal(result.reports[0].operationDispute.coverageTruncated,true);
 const saved=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='operation-foreground:v1'").get().payload);
 assert.equal(saved.groups[0].rows.length,4);
 const hour=await captureResortHour(db,()=>null,()=>feed(at+420000,'Open'),at+420000,()=>at+420000);
 assert.equal(hour.comparison.rows[3].operationCoverageTruncated,true);
 assert.equal(hour.comparison.rows[3].liftComplete,false);
});

test('foreground evidence write failure preserves known dispute and exposes unavailable durability',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:01Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/alpine';
 const feed=(time,status)=>({retrievedAt:stamp(time),reports:[{id:'alpine',source,issuedAt:stamp(at),observedAt:stamp(time),lifts:[{id:'1',name:'Summit',status}]}]});
 await withSkiDay(db,feed(at,'Open'),at);
 const readonly={...db,prepare(sql){if(sql.startsWith('UPDATE evidence_cache SET payload=?,observed=?'))throw Error('storage limit');return db.prepare(sql)}};
 const result=await withSkiDay(readonly,feed(at+1000,'Closed'),at+1000);
 assert.equal(result.operationForegroundArchive,'read-only');assert.equal(result.reports[0].lifts[0].status,'Unknown');
 const ui=page({now:stamp(at+1000)});await ui.settle();
 assert.match(ui.run('liftStamp('+JSON.stringify(result.reports[0])+')'),/Between-hour evidence archive read-only/);
});

test('Heavenly foreground 4 to 0 to 4 same-clock readings persist across browsers and hourly capture',async()=>{
 const db=database(),start=Date.parse('2026-12-29T14:43Z'),issue=new Date(start).toISOString(),source='https://www.skiheavenly.com/snow';
 const make=(minute,amount,issuedAt=issue)=>{const observedAt=new Date(start+minute*60000).toISOString();return {retrievedAt:observedAt,reports:[{id:'heavenly',source,issuedAt,observedAt,stations:[{name:'Resort reporting station',overnight:amount,last24:amount}]}]}};
 const read=async(minute,amount,issuedAt)=>withSnowHistory(db,make(minute,amount,issuedAt),start+minute*60000);
 await read(1,'4');
 const before=db.sql.prepare("SELECT payload,observed FROM evidence_cache WHERE cache_key='snow-foreground:v1'").get();
 await read(2,'4');
 assert.deepEqual(db.sql.prepare("SELECT payload,observed FROM evidence_cache WHERE cache_key='snow-foreground:v1'").get(),before,'identical reads do not write again');
 const zero=await read(3,'0');assert.equal(zero.snowForegroundArchive,'available');
 assert.equal(zero.reports[0].sameStampRevisions.length,1);
 assert.equal(zero.reports[0].sameStampRevisions[0].stations[0].last24,'4');
 const now=start+24*60000;
 const hourly=await captureResortHour(db,()=>make(24,'4'),()=>null,now,()=>now);
 assert.equal(hourly.snowForegroundArchive,'available');
 assert.equal(hourly.snow.find(r=>r.id==='heavenly').state,'disputed');
 const fresh=await read(25,'4');const report=fresh.reports[0];
 assert.equal(report.sameStampRevisions.length,1);
 assert.equal(report.sameStampRevisions[0].stations[0].last24,'0');
 assert.equal(report.sameStampRevisions[0].observedAt,make(3,'0').retrievedAt);
 const ui=page({now:fresh.retrievedAt});await ui.settle();
 const facts=ui.run('snowRevisionFacts('+JSON.stringify(report)+')');
 assert.equal(facts.length,2);assert.equal(ui.run('snowStations('+JSON.stringify(report)+')')[0].last24,'Disputed');
 const published=new Date(start+30*60000).toISOString(),newer=await read(31,'2',published);
 assert.equal(newer.reports[0].historicalRevisions[0].earlier.length,1);
 assert.equal(newer.reports[0].sameStampRevisions,undefined);
 const rollback=await read(35,'0');
 assert.equal(rollback.reports[0].newerReport.issuedAt,published);assert.equal(rollback.reports[0].stale,true);
});
test('foreground snow ledger CAS retains simultaneous revisions, with ranges and exact named station identity',async()=>{
 const db=database(),start=Date.parse('2026-12-31T15:00Z'),issuedAt=new Date(start).toISOString();
 const make=(m,storm,name='Summit')=>({reports:[{id:'rose',source:'https://skirose.com/snow-report/',issuedAt,observedAt:new Date(start+m*60000).toISOString(),stations:[{name,storm}]}]});
 await Promise.all([withSnowHistory(db,make(3,'30-32'),start+3*60000),withSnowHistory(db,make(2,'32-34'),start+2*60000)]);
 const result=await withSnowHistory(db,make(4,'30-32'),start+4*60000);
 assert.equal(result.reports[0].sameStampRevisions.length,1);
 assert.equal(result.reports[0].sameStampRevisions[0].stations[0].storm,'32-34');
 const check=start+8*60000;
 const hourly=await captureResortHour(db,()=>make(8,'30–32'),()=>null,check,()=>check);
 assert.equal(hourly.snow.find(r=>r.id==='rose').state,'disputed');
 const other=await withSnowHistory(db,make(9,'2','Base'),start+9*60000);
 const ui=page({now:new Date(start+9*60000).toISOString()});await ui.settle();
 assert.equal(ui.run('snowRevisionFacts('+JSON.stringify(other.reports[0])+')').length,0,'different named station is not a same-station revision');
});
test('snow foreground variant compaction and unavailable writes cannot certify unchanged conditions',async()=>{
 const db=database(),start=Date.parse('2026-12-31T15:00Z'),issuedAt=new Date(start).toISOString();
 const make=(m,n)=>({reports:[{id:'heavenly',source:'https://www.skiheavenly.com/snow',issuedAt,observedAt:new Date(start+m*60000).toISOString(),stations:[{name:'Resort reporting station',last24:String(n)}]}]});
 for(let m=1;m<=6;m++)await withSnowHistory(db,make(m,m),start+m*60000);
 const saved=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='snow-foreground:v1'").get().payload);
 assert.equal(saved.groups[0].rows.length,4);assert.equal(saved.groups[0].truncated,true);
 const fresh=await withSnowHistory(db,make(7,6),start+7*60000);assert.equal(fresh.reports[0].snowCoverageTruncated,true);
 const readonly={...db,prepare(query){const q=db.prepare(query);if(/^UPDATE evidence_cache SET payload=/.test(query))return {bind(){return {run:async()=>{throw Error('readonly')}}}};return q}};
 const failed=await withSnowHistory(readonly,make(8,7),start+8*60000);
 assert.equal(failed.snowForegroundArchive,'read-only');assert.ok(failed.reports[0].sameStampRevisions.length);
 const ui=page({now:new Date(start+8*60000).toISOString()});await ui.settle();
 assert.match(ui.run('writtenSnowMarkup('+JSON.stringify(failed.reports[0])+')'),/Between-hour snow evidence unavailable/);
 assert.match(ui.run('writtenSnowMarkup('+JSON.stringify(fresh.reports[0])+')'),/Some revisions of this snow report could not be retained/);
});

test('snow archive and browser do not create a revision from key order, nulls, or equivalent range formatting',async()=>{
 const db=database(),start=Date.parse('2026-12-31T19:42Z'),issuedAt=new Date(start).toISOString(),source='https://skirose.com/feed/snow-report-xml',alternate='https://skirose.com/snow-report/';
 const a={name:'Official resort snow report',newSnow:'26-28',last24:null,storm:'53-58',base:'64-80',season:'178-208'};
 const b={name:'Official resort snow report',last24:null,newSnow:'26.0–28.0',season:'178-208',base:'64-80',storm:'53 – 58'};
 const raw=(m,stations,revision)=>({reports:[{id:'rose',source,issuedAt,observedAt:new Date(start+m*60000).toISOString(),stations,...(revision?{sameStampRevisions:[{issuedAt,source:alternate,alternateSource:true,stations:[revision]}]}:{})}]});
 const first=await withSnowHistory(db,raw(1,[a],b),start+60000);
 const before=db.sql.prepare("SELECT payload,observed FROM evidence_cache WHERE cache_key='snow-foreground:v1'").get();
 const second=await withSnowHistory(db,raw(2,[b]),start+2*60000);
 assert.deepEqual(db.sql.prepare("SELECT payload,observed FROM evidence_cache WHERE cache_key='snow-foreground:v1'").get(),before);
 assert.equal(first.reports[0].sameStampRevisions,undefined);assert.equal(second.reports[0].sameStampRevisions,undefined);
 const ui=page({now:new Date(start+2*60000).toISOString()});await ui.settle();
 const result=ui.run('retainPriorSnow('+JSON.stringify(raw(2,[b],a).reports[0])+','+JSON.stringify(first.reports)+')');
 assert.equal(result.sameStampRevisions,undefined);
 assert.equal(ui.run('snowRevisionFacts('+JSON.stringify(raw(2,[b],a).reports[0])+')').length,0);
});
test('published trace and less-than amount remain measured qualifiers, not numeric zeros or missing reports',async()=>{
 const db=database(),start=Date.parse('2026-12-31T15:08Z'),issuedAt=new Date(start).toISOString();
 const raw=(m,value)=>({reports:[{id:'heavenly',source:'https://www.skiheavenly.com/snow',issuedAt,observedAt:new Date(start+m*60000).toISOString(),stations:[{name:'Resort reporting station',last24:value}]}]});
 const first=await captureResortHour(db,()=>raw(0,'Trace'),()=>null,start,()=>start);
 assert.equal(first.snow.find(r=>r.id==='heavenly').state,'reported');
 const second=await captureResortHour(db,()=>raw(60,'<0.5'),()=>null,start+3600000,()=>start+3600000);
 assert.equal(second.snow.find(r=>r.id==='heavenly').state,'disputed');
 const row=second.comparison.rows.find(r=>r.id==='heavenly');
 assert.equal(row.snowComplete,false);assert.equal(row.snowChanges[0].from,'Trace');assert.equal(row.snowChanges[0].to,'<0.5');
 const ui=page({now:second.checkedAt});await ui.settle();
 const report=(await withSnowHistory(db,raw(61,'<0.5'),start+61*60000)).reports[0];
 assert.equal(ui.run('snowStations('+JSON.stringify(report)+')')[0].last24,'Disputed');
 assert.match(ui.run('writtenSnowMarkup('+JSON.stringify(report)+')'),/Trace vs latest &lt;0.5″/);
});

test('shared Palisades Tahoe storm total revision is retained and compared once without disputing separate mountain stakes',async()=>{
 const db=database(),start=Date.parse('2026-12-31T19:08Z'),issuedAt=new Date(start).toISOString(),source='https://www.palisadestahoe.com/mountain-information/mountain-report';
 const raw=(m,storm,issue=issuedAt)=>{const observedAt=new Date(start+m*60000).toISOString();return {retrievedAt:observedAt,reports:['palisades','alpine'].map((id,i)=>({id,source,issuedAt:issue,observedAt,stations:[{name:i?'Alpine Base, el. 6950':'Palisades Base, el. 6200',last24:i?'17':'14'}],combinedTotals:{storm:String(storm),season:'176',baseRange:'65–78'}}))}};
 await captureResortHour(db,()=>raw(0,71),()=>null,start,()=>start);
 const between=await withSnowHistory(db,raw(20,73),start+20*60000);
 for(const r of between.reports){
  assert.equal(r.sameStampRevisions,undefined,'individual station readings did not change');
  assert.equal(r.combinedRevisions[0].combinedTotals.storm,'71');
 }
 const now=start+3600000;
 const receipt=await captureResortHour(db,()=>raw(60,73),()=>null,now,()=>now);
 assert.equal(receipt.comparison.sharedSnow.state,'disputed');
 assert.deepEqual(receipt.comparison.sharedSnow.changes.map(c=>[c.field,c.from,c.to]),[['storm','71','73']]);
 assert.equal(receipt.comparison.changes,1,'shared publisher revision printed once, not twice');
 for(const id of ['alpine','palisades']){
  assert.equal(receipt.snow.find(r=>r.id===id).state,'reported','shared total does not dispute separately measured 24h');
  assert.equal(receipt.comparison.rows.find(r=>r.id===id).snowChanges.length,0);
 }
 const ui=page({now:receipt.checkedAt});await ui.settle();
 ui.run('state.latestError=false;state.latestHourly='+JSON.stringify(receipt));
 const html=ui.run('wxHourlyReceipt()');assert.equal((html.match(/Shared Palisades Tahoe totals/g)||[]).length,1);assert.match(html,/Storm total · 71″ → 73″ · same report timestamp discrepancy/);
 assert.equal(ui.run('sharedSnowValue('+JSON.stringify(between.reports[1])+',"storm")'),'Disputed');
 assert.equal(ui.run('snowStations('+JSON.stringify(between.reports[1])+')')[0].last24,'17');
 const failure=await withSnowHistory(db,{reports:['palisades','alpine'].map(id=>({id,source,unavailable:true,stations:[]}))},now+60000);
 for(const r of failure.reports){assert.equal(r.previousReport.combinedTotals.storm,'73');assert.equal(r.previousReport.combinedRevisions[0].combinedTotals.storm,'71')}
 const old=ui.run('retainPriorSnow('+JSON.stringify(failure.reports[1])+',[])');
 assert.equal(old.stale,true);assert.equal(ui.run('sharedSnowValue('+JSON.stringify(old)+',"storm")'),'Disputed');
});

test('public hourly readback joins only the matching archived slot and station report clocks',async()=>{
 const {monitorAPI}=await import('../worker/monitor.js');
 const db=database(),ms=Date.parse('2026-12-31T20:07:00Z'),checked=new Date(ms).toISOString(),issued='2026-12-31T14:00:00Z';
 const fixture='<fixture>';
 const reports=['kirkwood','heavenly','northstar','alpine','palisades','rose'].map((id,i)=>({id,source:'https://example.org/'+id,issuedAt:issued,observedAt:checked,stations:[{name:id==='northstar'?'Summit reporting':fixture,elevationFt:8000,last24:String(i),base:'65',...(id==='rose'?{newSnow:'26-28',last24:null}:{})}]}));
 reports[2].sameStampRevisions=[{issuedAt:issued,observedAt:'2026-12-31T19:00:00Z',stations:[{name:'Summit reporting',elevationFt:8000,last24:'4'}]}];
 const feed={retrievedAt:checked,reports};
 await captureResortHour(db,()=>feed,()=>({reports:[{...live(checked),id:'kirkwood'}],retrievedAt:checked}),ms,()=>ms);
 const read=async()=> (await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB:db})).json()).hourly;
 const h=await read();assert.equal(h.snowMeasurementArchive,'available');
 assert.equal(h.snow[0].stations[0].last24,'0');assert.equal(h.snow[2].sameStampRevisions[0].stations[0].last24,'4');assert.equal(h.snow[5].stations[0].last24,null);
 const a=page({now:checked});await a.settle();a.run('state.latestError=false;state.latestHourly='+JSON.stringify(h));
 const ui=a.run('wxHourlyReceipt()');
 for(const value of ['24h · 0″','Snowpack depth · 65″','New snow (period unspecified) · 26-28″','Disputed · 4″ vs 2″','&lt;fixture&gt;','Raw lift list','not opening confirmation','official resort snow report'])assert.ok(ui.toLowerCase().includes(value.toLowerCase()),value);
 assert.doesNotMatch(ui,/<fixture>|24h · 26-28″/);
 // Poison only a paired archive clock and duplicate one area. The rest of
 // the receipt must remain available; no value is borrowed from another row.
 const row=db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='snow:2026-12-31T20'").get();
 const archived=JSON.parse(row.payload);archived[0].issuedAt='2026-12-31T13:00:00Z';archived.push({...archived[1]});
 db.sql.prepare("UPDATE evidence_cache SET payload=? WHERE cache_key='snow:2026-12-31T20'").run(JSON.stringify(archived));
 const mismatch=await read();assert.equal(mismatch.snowMeasurementArchive,'partial');assert.equal(mismatch.snow[0].measurementArchive,'unverified');assert.equal(mismatch.snow[0].stations,undefined);assert.equal(mismatch.snow[1].measurementArchive,'unverified');assert.equal(mismatch.snow[2].measurementArchive,'matched');
 a.run('state.latestHourly='+JSON.stringify(mismatch));assert.match(a.run('wxHourlyReceipt()'),/Archived measurement values not verified/);assert.doesNotMatch(a.run('wxHourlyReceipt()'),/24h · 0″/);
 // A separate newer archive without a corresponding receipt cannot fill the missing measurements.
 db.sql.prepare("UPDATE evidence_cache SET cache_key='snow:2026-12-31T21' WHERE cache_key='snow:2026-12-31T20'").run();
 const missing=await read();assert.equal(missing.snowMeasurementArchive,'partial');assert.ok(missing.snow.every(r=>r.measurementArchive==='unverified'&&!r.stations));
});

test('a rollback exposes the newer archived lift and trail counts as historical, with exact clocks and dispute handling',async()=>{
 const db=database(),at=Date.parse('2026-12-31T17:01Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/northstar';
 const newIssue=at+300000;
 const feed=(read,issue,states,trailStates)=>({retrievedAt:stamp(read),reports:[{id:'northstar',source,issuedAt:stamp(issue),observedAt:stamp(read),lifts:states.map((status,i)=>({id:String(i),name:'Chair '+i,status})),...(trailStates?{terrain:{open:trailStates.filter(s=>s==='Open').length,total:trailStates.length,unknown:0,trails:trailStates.map((status,i)=>({id:String(i),name:'Run '+i,status}))}}:{})}]});
 await withSkiDay(db,feed(newIssue+1000,newIssue,['Open','Hold'],['Open','Closed','Open']),newIssue+1000);
 const older=feed(newIssue+2000,at,['Closed','Closed'],['Closed','Closed','Open']);
 const r=(await withSkiDay(db,older,newIssue+2000)).reports[0];
 assert.equal(r.issuedAt,stamp(at));assert.equal(r.stale,true);assert.equal(r.olderResponseCheckedAt,stamp(newIssue+2000));assert.deepEqual(r.newerRecordedOperations,{source,issuedAt:stamp(newIssue),observedAt:stamp(newIssue+1000),lifts:{open:1,total:2,percent:50},trails:{open:2,total:3,percent:67},liftDisputed:false,trailDisputed:false});
 const ui=page({now:stamp(newIssue+2000)});await ui.settle();ui.run('liftView.reports.northstar='+JSON.stringify(r));
 assert.match(ui.run("liftStamp(liftView.reports.northstar)"),/Newer archived reading \(not current\): 1\/2 lifts · 2\/3 trails · recorded/);
 assert.match(ui.run("wxLiftCell('northstar',liftView.reports.northstar,true)"),/Older source response.*Newer archived reading \(not current\): 1\/2 lifts · 2\/3 trails/);
 assert.equal(ui.run("!!liftOlder(liftView.reports.northstar)"),true);assert.equal(skiSample(r,newIssue+2000),null);
 await withSkiDay(db,feed(newIssue+3000,newIssue,['Closed','Hold'],['Open','Closed','Open']),newIssue+3000);
 const disputed=(await withSkiDay(db,feed(newIssue+4000,at,['Closed','Closed'],['Closed','Closed','Open']),newIssue+4000)).reports[0];
 assert.equal(disputed.newerRecordedOperations.lifts,null);assert.equal(disputed.newerRecordedOperations.liftDisputed,true);assert.equal(disputed.newerRecordedOperations.trails.open,2);
 await withSkiDay(db,feed(newIssue+5000,newIssue+5000,['Open','Open'],null),newIssue+5000);
 const partial=(await withSkiDay(db,feed(newIssue+6000,at,['Closed','Closed'],['Closed','Closed','Open']),newIssue+6000)).reports[0];
 assert.equal(partial.newerRecordedOperations.lifts.open,2);assert.equal(partial.newerRecordedOperations.trails,null);
});

test('publisher rollback gets one genuine targeted reread; repeated older issue remains stale',async()=>{
 const at=Date.parse('2026-12-31T17:01Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/northstar',db=database();
 const make=(read,issue,status='Closed')=>({id:'northstar',source,issuedAt:stamp(issue),observedAt:stamp(read),lifts:[{id:'a',name:'Chair A',status}]});
 await withSkiDay(db,{reports:[make(at+2000,at+1000,'Open')]},at+2000);
 let calls=0;
 const rolled=make(at+3000,at);
 const failed=await withSkiDay(db,{reports:[rolled]},at+3000,[],async id=>{assert.equal(id,'northstar');calls++;return make(at+4000,at)});
 assert.equal(calls,1);assert.equal(failed.reports[0].olderResponseAt,stamp(at));assert.equal(failed.reports[0].stale,true);assert.equal(failed.reports[0].operationRepair.state,'older-issue');assert.equal(failed.reports[0].operationRepair.attemptObservedAt,stamp(at+4000));
 const recovered=await withSkiDay(db,{retrievedAt:stamp(at+5000),reports:[make(at+5000,at)]},at+5000,[],async id=>{assert.equal(id,'northstar');calls++;return make(at+6000,at+1000,'Open')});
 assert.equal(calls,2);assert.equal(recovered.retrievedAt,stamp(at+6000));assert.equal(recovered.reports[0].issuedAt,stamp(at+1000));assert.equal(recovered.reports[0].observedAt,stamp(at+6000));assert.equal(recovered.reports[0].olderResponseAt,undefined);assert.equal(recovered.reports[0].lifts[0].status,'Open');assert.deepEqual(recovered.reports[0].operationRepair,{state:'recovered',initialIssuedAt:stamp(at),initialObservedAt:stamp(at+5000),requiredIssueAt:stamp(at+1000),attemptIssuedAt:stamp(at+1000),attemptObservedAt:stamp(at+6000)});
});

test('shared Palisades rollback rereads both areas atomically; mismatched issues, missing area or reused receipt never replace either report',async()=>{
 const at=Date.parse('2026-12-31T17:01Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/palisades',db=database();
 const make=(id,read,issue,status='Closed')=>({id,source,issuedAt:stamp(issue),observedAt:stamp(read),lifts:[{id:id+'-chair',name:'Chair',status}]});
 const pair=(read,issue,status)=>['alpine','palisades'].map(id=>make(id,read,issue,status));
 await withSkiDay(db,{reports:pair(at+2000,at+1000,'Open')},at+2000);
 for(const [offset,mode] of [[3000,'missing'],[5000,'different-issue'],[7000,'different-receipt'],[9000,'reused-clock']]){
  const calls=[],r=await withSkiDay(db,{reports:pair(at+offset,at)},at+offset,[],async id=>{
   calls.push(id);if(mode==='missing'&&id==='alpine')return null;
   return make(id,at+offset+(mode==='reused-clock'?0:mode==='different-receipt'&&id==='alpine'?2:1),at+1000+(mode==='different-issue'&&id==='alpine'?100:0),'Open')
  });
  assert.deepEqual(calls.sort(),['alpine','palisades']);assert.ok(r.reports.every(x=>x.stale&&x.olderResponseAt===stamp(at)&&x.issuedAt===stamp(at)));
 }
 const calls=[],r=await withSkiDay(db,{reports:[make('alpine',at+11000,at),make('palisades',at+11000,at+1000,'Open')]},at+11000,[],async id=>{
  calls.push(id);return make(id,at+12000,at+1000,'Open')
 });
 assert.deepEqual(calls.sort(),['alpine','palisades']);assert.ok(r.reports.every(x=>!x.olderResponseAt&&x.issuedAt===stamp(at+1000)&&x.observedAt===stamp(at+12000)&&x.lifts[0].status==='Open'));
});

test('scheduled hourly and daylight consumers share one bounded rollback recovery and archive its actual clocks',async()=>{
 const db=database(),at=Date.parse('2027-01-02T17:10Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/northstar';
 const make=(read,issue,status='Closed')=>({id:'northstar',source,issuedAt:stamp(issue),observedAt:stamp(read),lifts:[{id:'a',name:'Chair A',status}]});
 const feed=(read,issue,status)=>({retrievedAt:stamp(read),reports:[make(read,issue,status)]});
 const prior=feed(at,at-1000,'Open');
 await captureResortHour(db,()=>null,()=>prior,at,()=>at);
 let reads=0,repairs=0,poll;
 const now=at+3600000,initial=feed(now,at-2000,'Closed');
 const load=()=>poll??=Promise.resolve().then(()=>{reads++;return prepareScheduledOperationFeed(db,initial,async id=>{assert.equal(id,'northstar');repairs++;return make(now+1000,now,'Open')})});
 const [hour,day]=await Promise.all([captureResortHour(db,()=>null,load,now,()=>now+1500),captureSkiDay(db,load,now)]);
 assert.equal(reads,1);assert.equal(repairs,1);assert.equal(day.count,1);
 const row=hour.lifts.find(r=>r.id==='northstar');
 assert.equal(row.state,'reported');assert.equal(row.lifts.open,1);assert.equal(row.issuedAt,stamp(now));assert.equal(row.observedAt,stamp(now+1000));
 assert.equal(row.operationRepair.state,'recovered');assert.equal(row.operationRepair.initialIssuedAt,stamp(at-2000));
 const saved=await latestResortHour(db);assert.deepEqual(saved.lifts.find(r=>r.id==='northstar').operationRepair,row.operationRepair);
 assert.equal(initial.reports[0].issuedAt,stamp(at-2000));assert.equal(initial.reports[0].operationRepair,undefined);
 const p=page({now:stamp(now+1500)});await p.settle();p.run('state.latestHourly='+JSON.stringify(hour));
 assert.match(p.run('wxHourlyReceipt()'),/Newer report recovered/);
 const noRollback=feed(now+2000,now,'Open');
 assert.strictEqual(await prepareScheduledOperationFeed(db,noRollback,()=>{throw Error('unexpected retry')}),noRollback);
});
test('scheduled rollback reread that fails or has an older issue remains stale; no invented attempt clock',async()=>{
 const db=database(),at=Date.parse('2027-01-02T17:10Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/northstar';
 const make=(read,issue,status='Closed')=>({id:'northstar',source,issuedAt:stamp(issue),observedAt:stamp(read),lifts:[{id:'a',name:'Chair A',status}]});
 const feed=(read,issue,status)=>({retrievedAt:stamp(read),reports:[make(read,issue,status)]});
 await captureResortHour(db,()=>null,()=>feed(at,at-1000,'Open'),at,()=>at);
 for(const [i,state] of ['source-unavailable','older-issue','no-new-read','invalid-receipt'].entries()){
  const now=at+(i+1)*3600000,raw=feed(now,at-2000),clock=now+1000;
  let calls=0;
  const result=await prepareScheduledOperationFeed(db,raw,async id=>{
   assert.equal(id,'northstar');calls++;
   if(i===0)throw Error('unavailable');
   if(i===1)return make(clock,at-2000);
   if(i===2)return make(now,at-1000);
   return {...make(clock,at-1000),source:'https://example.org/other'};
  });
  assert.equal(calls,1);assert.equal(result.retrievedAt,stamp(now));assert.equal(result.reports[0].issuedAt,stamp(at-2000));assert.equal(result.reports[0].operationRepair.state,state);
  if(i===0||i===3)assert.equal(result.reports[0].operationRepair.attemptObservedAt,null);
  const hour=await captureResortHour(db,()=>null,()=>result,now,()=>clock),r=hour.lifts.find(r=>r.id==='northstar');
  assert.equal(r.state,'stale');assert.equal(r.operationRepair.state,state);assert.equal(hour.comparison.rows.find(r=>r.id==='northstar').liftComplete,false);
 }
});
test('scheduled shared Palisades reread rejects an incomplete pair, without promoting the successful half',async()=>{
 const db=database(),at=Date.parse('2027-01-02T17:10Z'),now=at+3600000,stamp=t=>new Date(t).toISOString(),source='https://example.org/palisades';
 const make=(id,read,issue,status='Closed')=>({id,source,issuedAt:stamp(issue),observedAt:stamp(read),lifts:[{id:id+'-chair',name:'Chair',status}]});
 const pair=(read,issue,status)=>({retrievedAt:stamp(read),reports:['alpine','palisades'].map(id=>make(id,read,issue,status))});
 await captureResortHour(db,()=>null,()=>pair(at,at-1000,'Open'),at,()=>at);
 const calls=[],feed=await prepareScheduledOperationFeed(db,pair(now,at-2000),async id=>{calls.push(id);return id==='alpine'?make(id,now+1000,now,'Open'):null});
 assert.deepEqual(calls.sort(),['alpine','palisades']);assert.equal(feed.retrievedAt,stamp(now));
 assert.ok(feed.reports.every(r=>r.issuedAt===stamp(at-2000)));assert.equal(feed.reports[0].operationRepair.state,'shared-pair-incomplete');assert.equal(feed.reports[1].operationRepair.state,'source-unavailable');
 const hour=await captureResortHour(db,()=>null,()=>feed,now,()=>now+1000);assert.ok(hour.lifts.filter(r=>['alpine','palisades'].includes(r.id)).every(r=>r.state==='stale'));
});

test('L06 same-count lift identity swap: the latest tied peak pairs with its own trails, not an earlier sample',async()=>{
 const at=h=>new Date(Date.UTC(2026,11,30,h+8)).toISOString(),now=at(17);
 const report=(h,open,trails)=>({id:'heavenly',source:'https://example.test/fixture',issuedAt:at(h),observedAt:at(h),lifts:['A','B','C'].map(id=>({id,name:id,status:open.includes(id)?'Open':'Closed'})),terrain:{open:trails,total:100,unknown:0,trails:[]}});
 const earlier=report(9,['A','B'],40),noon=report(12,['B','C'],55),late=report(15,['C'],29),closed=report(17,[],0);
 const history=[earlier,noon,late].map(r=>skiSample(r,Date.parse(r.issuedAt)));
 // Both orderings give the same latest tied peak; the after-hours report
 // remains current but must not overwrite daytime history.
 for(const rows of [history,[...history].reverse()]){
  const data=summarizeSkiDay([closed],rows,Date.parse(now));
  const d=data.days.heavenly;
  assert.equal(d.high.lifts.open,2);assert.equal(d.high.issuedAt,at(12));assert.equal(d.high.trails.open,55);
  assert.equal(d.latest.lifts.open,1);assert.equal(d.latest.trails.open,29);
  assert.equal(data.overall.simultaneous.lifts.at,at(12));
  assert.equal(data.overall.simultaneous.lifts.lifts.open,2);
  assert.equal(data.overall.simultaneous.lifts.trailsAtLiftSample.open,55);
  assert.equal(data.overall.distinctLifts.open,3);
  const p=page({now});await p.settle();
  p.run('Object.assign(liftView,{attempted:true,selected:"heavenly",archive:true,overall:'+JSON.stringify(data.overall)+',reports:'+JSON.stringify({heavenly:{...closed,skiDay:d}})+'});renderSkiSummary()');
  const summary=p.elements.get('todaySkiDay').innerHTML;
  assert.match(summary,/Highest simultaneous lift count.*12:00 PM/s);assert.match(summary,/55\/100.*trails listed open.*same lift-peak sample/s);assert.match(summary,/3 distinct lifts observed open/);
  assert.match(p.run("wxLiftCell('heavenly',liftView.reports.heavenly)"),/2\/3.*0 running/s);
 }
 // An older publication arriving in the same five-minute bucket after
 // the newer issue cannot replace the paired trail amount.
 const lateOld={...history[1],issuedAt:new Date(Date.parse(at(12))-60000).toISOString(),observedAt:new Date(Date.parse(at(12))+60000).toISOString(),trails:{open:41,total:100,percent:41}};
 const outOfOrder=summarizeSkiDay([closed],[...history,lateOld],Date.parse(now));
 assert.equal(outOfOrder.overall.simultaneous.lifts.trailsAtLiftSample.open,55);
 // A different resort with a trail report but no reliable lift count must not
 // inflate the trail count paired with the lift peak.
 const trailOnly={...history[1],id:'kirkwood',lifts:null,trails:{open:70,total:100,percent:70},openLiftIds:[]};
 const both=summarizeSkiDay([closed,{...closed,id:'kirkwood'}],[...history,trailOnly],Date.parse(now));
 assert.equal(both.overall.simultaneous.lifts.trails.open,125);
 assert.equal(both.overall.simultaneous.lifts.trailsAtLiftSample.open,55);
 // With equal total lifts a watched identity still detects A closed and C opened.
 const p=page({now:at(12)});await p.settle();
 p.run('extraWatches=[{kind:"lifts",area:"heavenly",point:"",name:"All lifts"}];watchBaselines={};watchInbox=[]');
 // Sample A+B just before noon and B+C at noon using fresh issue clocks.
 const freshPrior={...earlier,issuedAt:new Date(Date.parse(at(12))-60000).toISOString(),observedAt:at(12)};
 p.run('processLiftWatches(['+JSON.stringify(freshPrior)+']);processLiftWatches(['+JSON.stringify(noon)+'])');
 const events=p.run('JSON.stringify(watchInbox)');
 assert.match(events,/A: Open → Closed/);assert.match(events,/C: Closed → Open/);
});

test('L07 exact two-of-three weighted coverage, inventory-only changes, duplicate names/IDs and renamed assets',async()=>{
 const {compareResortHours}=await import('../worker/ski-day.js');
 const now=at(13),before=at(12),source='https://example.test/lifts';
 const a={...live(now,['Open','Closed']),source,id:'heavenly'};
 const b={...live(now,[...Array(9).fill('Open'),'Closed']),source,id:'kirkwood'};
 const missing={id:'northstar',unavailable:true,source,issuedAt:now,observedAt:now,lifts:[]};
 const result=summarizeSkiDay([a,b,missing],[],Date.parse(now));
 assert.deepEqual(result.overall.lifts,{open:10,total:12,percent:83,resorts:2});
 assert.equal(result.overall.expectedResorts,3);
 const ui=page({now});await ui.settle();
 ui.run('liftView.overall='+JSON.stringify(result.overall)+';renderSkiSummary()');
 assert.match(ui.elements.get('todaySkiDay').innerHTML,/10\/12 · 83\.3% weighted rate · 2\/3 resorts/);
 const row=(report,slot)=>({slot,checkedAt:slot,lifts:[{id:report.id,source:report.source,issuedAt:report.issuedAt,observedAt:report.observedAt,state:'reported',inventory:report.lifts,trails:null}]});
 const old={...a,issuedAt:before,observedAt:before};
 const added={...a,lifts:[...a.lifts,{id:'new',name:'New listed chair',status:'Closed'}]};
 let comparison=compareResortHours(row(added,now),[],row(old,before),[]).rows.find(x=>x.id==='heavenly');
 assert.deepEqual(comparison.liftChanges,[]);
 assert.equal(comparison.liftComplete,false);
 assert.deepEqual(comparison.liftInventoryChanges.map(x=>[x.id,x.field,x.kind]),[['new','added','inventory-change']]);
 assert.equal(skiSample(added,Date.parse(now)).lifts.open,1);
 const renamed={...a,lifts:[{...a.lifts[0],name:'Renamed chair'},a.lifts[1]]};
 comparison=compareResortHours(row(renamed,now),[],row(old,before),[]).rows.find(x=>x.id==='heavenly');
 assert.equal(comparison.liftChanges.length,0);assert.deepEqual(comparison.liftInventoryChanges.map(x=>[x.id,x.field,x.from,x.to]),[['0','renamed','Chair 0','Renamed chair']]);
 const removed={...a,lifts:[a.lifts[0]]};
 comparison=compareResortHours(row(removed,now),[],row(old,before),[]).rows.find(x=>x.id==='heavenly');
 assert.equal(comparison.liftChanges.length,0);assert.equal(comparison.liftInventoryChanges[0].field,'removed');
 const sameName={...a,lifts:a.lifts.map(l=>({...l,name:'Same name'}))};
 assert.equal(skiSample(sameName,Date.parse(now)).lifts.total,2);
 assert.equal(skiSample({...a,lifts:[a.lifts[0],a.lifts[0]]},Date.parse(now)).lifts,null);
 assert.equal(skiSample({...a,lifts:[a.lifts[0],{...a.lifts[1],id:undefined}]},Date.parse(now)).lifts,null);
 // The same connector ID from the same shared operator counts once,
 // while different operators' matching numeric IDs remain distinct.
 const pal={...a,id:'palisades',lifts:[{id:'shared',name:'Connector',status:'Open'},{id:'p',name:'Pali Chair',status:'Closed'}]},alp={...a,id:'alpine',lifts:[{id:'shared',name:'Connector',status:'Open'},{id:'a',name:'Alpine Chair',status:'Open'}]};
 assert.deepEqual(summarizeSkiDay([pal,alp],[],Date.parse(now)).overall.lifts,{open:2,total:3,percent:67,resorts:2});
 const split={...alp,lifts:[{...alp.lifts[0],status:'Closed'},alp.lifts[1]]};
 assert.equal(summarizeSkiDay([pal,split],[],Date.parse(now)).overall.lifts,null,'disputed shared connector is not a count');
 assert.equal(summarizeSkiDay([pal,{...alp,source:'https://another.example/lifts'}],[],Date.parse(now)).overall.lifts.total,4);

 // Same issue changing collection is a dispute, not a new opening.
 const staleAdded={...added,issuedAt:before};
 comparison=compareResortHours(row(staleAdded,now),[],row(old,before),[]).rows.find(x=>x.id==='heavenly');
 assert.equal(comparison.liftDisputed,true);assert.equal(comparison.liftInventoryChanges[0].kind,'disputed');assert.equal(comparison.liftChanges.length,0);
 ui.run('state.latestError=false;state.latestHourly='+JSON.stringify({checkedAt:now,slot:now,snow:[{id:'heavenly',state:'missing'}],lifts:[row(added,now).lifts[0]],comparison:{state:'partial',previousSlot:before,changes:0,rows:[{id:'heavenly',snowChanges:[],liftChanges:[],liftInventoryChanges:[{id:'new',name:'New listed chair',field:'added',kind:'inventory-change',issuedAt:now}]}]}})+';');
 assert.match(ui.run('wxHourlyReceipt()'),/listed in new inventory \(not an opening\)/);
});

test('XML-only Mt Rose refresh exposes the separate previous trail listing from a validated hourly page receipt without promoting access',async()=>{
 const {previousRoseTerrainListing}=await import('../worker/ski-day.js');
 const {rosePageFixture}=await import('./rose-page-fixture.mjs');
 const {parseRosePageOperations}=await import('../worker/lift-terrain.js');
 const now=Date.parse('2026-12-31T18:12:00Z'),checked='2026-12-31T17:08:00.000Z',source='https://skirose.com/snow-report/',db=database();
 const pageReport=parseRosePageOperations(rosePageFixture('December 31, 2026 9:04 am'));
 const listing={...pageReport.terrainListing,checkedAt:checked};
 const row={id:'rose',source,issuedAt:listing.pageIssuedAt,observedAt:checked,state:'partial',terrainListing:listing,officialOperationSources:[{source,state:'report-read',issuedAt:listing.pageIssuedAt,checkedAt:checked}]};
 const receipt={lifts:[row]};
 db.sql.prepare('INSERT OR REPLACE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').run('resort-hour:2026-12-31T17',JSON.stringify(receipt),checked);
 const r={...live(new Date(now).toISOString(),['Open']),id:'rose',source:'https://skirose.com/feed/snow-report-xml',terrain:null,terrainListing:null,officialOperationSources:[{source,state:'source-unavailable',transportFailure:'timeout',attempts:2,checkedAt:new Date(now).toISOString()}]};
 const feed=await withSkiDay(db,{reports:[r],retrievedAt:r.observedAt},now),report=feed.reports[0];
 assert.equal(report.terrain,null);assert.equal(report.terrainListing,null);assert.equal(report.previousTerrainListing.archiveSource,'hourly');
 assert.equal(report.previousTerrainListing.checkedAt,checked);assert.equal(report.previousTerrainListing.open,listing.open);
 assert.equal(report.officialOperationSources[0].state,'source-unavailable');assert.equal(report.skiDay.shown.trails,null);
 assert.equal(previousRoseTerrainListing([{lifts:[{...row,officialOperationSources:[]}]}],now),null);
 assert.equal(previousRoseTerrainListing([{lifts:[{...row,terrainListing:{...listing,open:listing.open+1}}]}],now),null);
 assert.equal(previousRoseTerrainListing([receipt],now+13*3600000),null);
 assert.equal(previousRoseTerrainListing([receipt,{lifts:[{...row,terrainListing:{...listing,trails:listing.trails.map((x,i)=>i?x:{...x,difficulty:x.difficulty==='Green'?'Blue':'Green'})}}]}],now),null);
 const current=await withSkiDay(db,{reports:[{...r,terrainListing:listing}],retrievedAt:r.observedAt},now);
 assert.equal(current.reports[0].previousTerrainListing,undefined);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 p.run('liftView.reports.rose='+JSON.stringify(report));
 const markup=p.run('roseListingMarkup(liftView.reports.rose,true)');
 assert.match(markup,/Previous trail list · current access unverified/);
 assert.match(markup,/Earlier daily grooming list. No current trail report verified/);
 assert.match(markup,/previously listed Open/);
 assert.doesNotMatch(markup,/<summary>\d+\/\d+ listed open/);
 assert.match(p.run('roseOperationSources(liftView.reports.rose)'),/Timed out/);
});

test('isolate-local foreground continuity detects rollback and same-clock disputes without claiming durable history',async()=>{
 const at=Date.parse('2026-12-31T17:01Z'),stamp=t=>new Date(t).toISOString(),source='https://example.org/heavenly',memory=createOperationForegroundMemory();
 const make=(read,issue,status)=>({id:'heavenly',source,issuedAt:stamp(issue),observedAt:stamp(read),lifts:[{id:'a',name:'Chair A',status}]});
 const read=(r,repair=null,mem=memory)=>withSkiDay(null,{reports:[r]},Date.parse(r.observedAt),[],repair,mem);
 const first=await read(make(at+2000,at+1000,'Open'));
 assert.equal(first.archive,false);assert.equal(first.operationForegroundArchive,'unavailable');assert.equal(first.operationForegroundMemory,'isolate-local');assert.equal(first.operationHistoryHours,null);
 let calls=0;
 const rolled=await read(make(at+3000,at,'Closed'),async()=>{calls++;return make(at+4000,at,'Closed')});
 assert.equal(calls,1);assert.equal(rolled.reports[0].olderResponseAt,stamp(at));assert.equal(rolled.reports[0].stale,true);
 const repaired=await read(make(at+5000,at,'Closed'),async()=>make(at+6000,at+1000,'Open'));
 assert.equal(repaired.reports[0].olderResponseAt,undefined);assert.equal(repaired.reports[0].lifts[0].status,'Open');
 const conflict=await read(make(at+7000,at+1000,'Closed'));
 assert.equal(conflict.reports[0].operationDispute.lifts,true);assert.equal(conflict.reports[0].lifts[0].status,'Unknown');
 const isolated=await read(make(at+8000,at,'Closed'),null,createOperationForegroundMemory());
 assert.equal(isolated.reports[0].olderResponseAt,undefined);assert.equal(isolated.operationForegroundArchive,'unavailable');
});

import {RESORTS as LEGACY_OPERATION_SOURCES} from '../worker/resorts.js';
const legacyClock=t=>new Date(t).toISOString();
const legacyAnchor=Date.parse('2026-12-31T17:05:00Z');
function legacyDirect(id,{issue=legacyAnchor-120000,read=legacyAnchor-60000,lifts=[{id:'a',name:'Chair A',status:'Open'}],source=LEGACY_OPERATION_SOURCES[id].liftSource,checkState='report-read',...override}={}){
 return {id,source,issuedAt:legacyClock(issue),observedAt:legacyClock(read),lifts,total:lifts.length,open:lifts.filter(l=>l.status==='Open').length,holds:lifts.filter(l=>l.status==='On-Hold').length,check:{state:checkState,checkedAt:legacyClock(read)},...override};
}
async function saveLegacyDirect(db,report,source=report.source,observed=report.observedAt){
 await db.prepare('INSERT INTO road_state(road,hash,status,report,observed,changed,source) VALUES(?,?,?,?,?,?,?)').bind('resort:'+report.id,'fixture',report.open+'/'+report.total,JSON.stringify(report),observed,observed,source).run();
}
function detailLegacy(id,issue=legacyAnchor-180000,read=legacyAnchor,status='Closed'){
 const source=LEGACY_OPERATION_SOURCES[id==='alpine'?'palisades':id].liftSource;
 return {id,source,issuedAt:legacyClock(issue),observedAt:legacyClock(read),lifts:[{id:'a',name:'Chair A',status}]};
}
test('direct legacy issue floor blocks detailed rollback after a cold start, without inventing detailed counts',async()=>{
 for(const id of ['heavenly','kirkwood','northstar']){
  const db=database(),prior=legacyDirect(id),older=detailLegacy(id);
  await saveLegacyDirect(db,prior);
  let reads=0;
  const result=await withSkiDay(db,{reports:[older]},legacyAnchor,[],async k=>{assert.equal(k,id);reads++;return detailLegacy(id,legacyAnchor-180000,legacyAnchor+1000)});
  const row=result.reports[0];
  assert.equal(reads,1);assert.equal(row.stale,true);assert.equal(row.olderResponseAt,older.issuedAt);assert.equal(row.newerIssuedAt,prior.issuedAt);
  assert.equal(row.newerRecordedOperations,null);assert.equal(result.operationHistoryHours,0);assert.equal(skiSample(row,legacyAnchor),null);
  const recovered=await withSkiDay(db,{reports:[older]},legacyAnchor,[],async k=>{assert.equal(k,id);return detailLegacy(id,legacyAnchor-120000,legacyAnchor+2000,'Open')});
  assert.equal(recovered.reports[0].olderResponseAt,undefined);assert.equal(recovered.reports[0].issuedAt,prior.issuedAt);assert.equal(recovered.reports[0].observedAt,legacyClock(legacyAnchor+2000));
 }
});
test('legacy issue floor does not trust unrelated, shared, malformed, expired, later or disputed evidence',async()=>{
 const id='northstar',source=LEGACY_OPERATION_SOURCES[id].liftSource;
 for(const [label,overrides,rowSource,rowRead] of [
  ['wrong report source',{source:'https://example.test/other'},source],
  ['wrong database source',{},'https://example.test/other'],
  ['shared receipt',{checkState:'shared-receipt'}],
  ['invalid count',{total:2}],
  ['duplicate ID',{lifts:[{id:'a',name:'A',status:'Open'},{id:'a',name:'B',status:'Open'}]}],
  ['mismatched observation',{},source,legacyClock(legacyAnchor-50000)],
  ['different check clock',{check:{state:'report-read',checkedAt:legacyClock(legacyAnchor-30000)}}],
  ['later observation',{read:legacyAnchor+1000}],
  ['expired observation',{read:legacyAnchor-13*3600000,issue:legacyAnchor-13*3600000-60000}],
  ['disputed evidence',{issueDispute:{state:'same-issue-dispute',issuedAt:legacyClock(legacyAnchor-120000),lifts:true,conflictingObservedAt:legacyClock(legacyAnchor-50000)}}]
 ]){
  const db=database(),prior=legacyDirect(id,overrides),older=detailLegacy(id);
  await saveLegacyDirect(db,prior,rowSource??prior.source,rowRead??prior.observedAt);
  let reads=0;
  const r=(await withSkiDay(db,{reports:[older]},legacyAnchor,[],async()=>{reads++;return null})).reports[0];
  // The existing dispute marker is independently preserved and can itself
  // establish a newer issue. It must never reconstruct a count.
  if(label==='disputed evidence'){assert.equal(r.newerRecordedOperations,null);assert.equal(r.stale,true);continue}
  assert.equal(reads,0,label);assert.equal(r.olderResponseAt,undefined,label);
 }
});
test('combined legacy Palisades issue floor requires both named areas and a coherent repair',async()=>{
 const id='palisades',lifts=[{id:'p',name:'P',status:'Open',mountain:'KT Peak'},{id:'a',name:'A',status:'Closed',mountain:'Summit Peak'}];
 const prior=legacyDirect(id,{lifts}),db=database();
 await saveLegacyDirect(db,prior);
 const older=['palisades','alpine'].map(k=>detailLegacy(k));
 const calls=[];
 const result=await withSkiDay(db,{reports:older},legacyAnchor,[],async k=>{calls.push(k);return k==='alpine'?null:detailLegacy(k,legacyAnchor-120000,legacyAnchor+1000,'Open')});
 assert.deepEqual(calls.sort(),['alpine','palisades']);
 assert.ok(result.reports.every(r=>r.stale&&r.newerIssuedAt===prior.issuedAt&&r.newerRecordedOperations===null));
 const good=await withSkiDay(db,{reports:older},legacyAnchor,[],async k=>detailLegacy(k,legacyAnchor-120000,legacyAnchor+2000,'Open'));
 assert.ok(good.reports.every(r=>!r.olderResponseAt&&r.issuedAt===prior.issuedAt));
 const partial=database();await saveLegacyDirect(partial,legacyDirect(id,{lifts:[lifts[0]]}));
 const noFloor=await withSkiDay(partial,{reports:older},legacyAnchor);
 assert.ok(noFloor.reports.every(r=>!r.olderResponseAt));
});
test('five-minute scheduler withholds a detailed operating-day sample behind a direct legacy issue',async()=>{
 const db=database(),id='heavenly';
 await saveLegacyDirect(db,legacyDirect(id));
 const before=db.sql.prepare("SELECT COUNT(*) AS n FROM evidence_cache WHERE cache_key LIKE 'ski:%'").get().n;
 const result=await captureSkiDay(db,async()=>({retrievedAt:legacyClock(legacyAnchor),reports:[detailLegacy(id)]}),legacyAnchor);
 assert.equal(result.state,'unavailable');
 assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM evidence_cache WHERE cache_key LIKE 'ski:%'").get().n,before);
});

test('hourly legacy-source floor prevents a stale detailed report being counted on a cold start or failed reread',async()=>{
 for(const repair of [false,true]){
  const db=database(),id='heavenly',prior=legacyDirect(id),older=detailLegacy(id);
  await saveLegacyDirect(db,prior);
  const feed={retrievedAt:legacyClock(legacyAnchor),reports:[older]};
  let retries=0;
  const chosen=repair?await prepareScheduledOperationFeed(db,feed,async()=>{retries++;return detailLegacy(id,legacyAnchor-180000,legacyAnchor+1000)}):feed;
  const hour=await captureResortHour(db,()=>null,()=>chosen,legacyAnchor+120000,()=>legacyAnchor+121000);
  assert.equal(retries,repair?1:0);
  const row=hour.lifts.find(r=>r.id===id);
  assert.equal(row.state,'stale');assert.equal(row.newerIssuedAt,prior.issuedAt);assert.equal(row.issuedAt,older.issuedAt);
  const c=hour.comparison.rows.find(r=>r.id===id);assert.equal(c.liftComplete,false);assert.equal(c.liftRollback.newerRecordedOperations,null);
  if(repair)assert.equal(row.operationRepair.state,'older-issue');
 }
});
