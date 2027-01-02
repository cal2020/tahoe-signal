import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {rosePageFixture,expectedRoseListing} from './rose-page-fixture.mjs';
import {parseRosePageOperations,parseVailOperations,parsePalOperations,parseRoseOperations,opsStatus,fetchLiftTerrain} from '../worker/lift-terrain.js';
import site from '../dist/server/index.js';
const date=new Date().toISOString();
const vail=(id)=>'<div class="terrain_summary__hours_body">OPEN 9AM - 4PM</div> FR.TerrainStatusFeed = '+JSON.stringify({IsSuccessful:true,ResortId:id,Date:date,Lifts:[{Id:1,Name:'Tram',Status:'OnHold',OpenTime:'09:00',CloseTime:'16:00'},{Id:2,Name:'Gondola',Status:'ClosedForDay'},{Id:3,Name:'Chair',Status:'Scheduled'},{Id:4,Name:'Express',Status:'Open'}],GroomingAreas:[{Name:'California',Trails:[{Id:1,Name:'Trail one',TrailType:'Skiing',IsOpen:true},{Id:2,Name:'Trail two',TrailType:'Skiing',IsOpen:false},{Id:3,Name:'Unknown trail',TrailType:'Skiing',IsGroomed:true}]}]})+';';
test('official Heavenly feed preserves held, closed-for-day, planned and open states with actual hours',()=>{
 const r=parseVailOperations(vail(7),'heavenly');assert.deepEqual(r.lifts.map(x=>x.status),['Hold','Closed for day','Scheduled','Open']);assert.equal(r.hours,'9AM - 4PM');assert.equal(r.lifts[0].openTime,'9:00 AM');assert.equal(r.lifts[0].closeTime,'4:00 PM');assert.equal(r.lifts[1].openTime,null);assert.equal(r.terrain.open,1);assert.equal(r.terrain.closed,1);assert.equal(r.terrain.unknown,1);assert.equal(r.terrain.total,3);assert.throws(()=>parseVailOperations(vail(9),'heavenly'));
});
test('only explicit closed-for-day and hold states are classified as such',()=>{assert.equal(opsStatus('Closed'),'Closed');assert.equal(opsStatus('Anticipated Weather Impact'),'Weather risk');assert.equal(opsStatus('Wind Hold'),'Hold');assert.equal(opsStatus('Patrol Hold'),'Hold');assert.equal(opsStatus('Wind Closure'),'Closed');assert.equal(opsStatus('Patrol Closure'),'Closed');assert.equal(opsStatus('SCHED 9:00 AM'),'Scheduled');assert.equal(opsStatus('nonsense'),'Unknown')});
const pal={Resorts:[{Name:'Palisades Tahoe',LastUpdate:date,MountainAreas:[{Name:'Palisades Peak',Lifts:[{Id:1,Name:'Headwall',StatusEnglish:'open',Hours:{Monday:{Open:'9:00 AM',Close:'4:00 PM'}}}],Trails:[{Id:3,Name:'Run 1',Status:'Open'}],OpenTrailsCount:1,TotalTrailsCount:1},{Name:'Summit Peak',Lifts:[{Id:2,Name:'Summit',StatusEnglish:'anticipated_weather_impact'}],Trails:[{Id:4,Name:'Run 2',Status:'Closed'}],OpenTrailsCount:0,TotalTrailsCount:1}]}]};
test('Palisades Olympic Valley and Alpine have independent lifts, trail counts and day-specific hours',()=>{const [p,a]=parsePalOperations(pal,new Date('2026-12-21T17:00Z'));assert.equal(p.id,'palisades');assert.equal(a.id,'alpine');assert.equal(p.lifts[0].name,'Headwall');assert.equal(p.lifts[0].openTime,'9:00 AM');assert.equal(a.lifts[0].status,'Weather risk');assert.equal(p.terrain.open,1);assert.equal(a.terrain.open,0)});
const rose='<Skirose><Updated_Time>'+date+'</Updated_Time><Lift_Status><Northwest_Express>SCHED 9:00 AM</Northwest_Express><Chuter>Closed</Chuter></Lift_Status><Terrain_Parks><Park>Closed</Park></Terrain_Parks><Chutes_Gates_Status>Closed</Chutes_Gates_Status><Grooming_Report><Groomed>Groomed</Groomed></Grooming_Report></Skirose>';
test('Mt. Rose schedule is parsed but grooming never counts as open trails',()=>{const r=parseRoseOperations(rose);assert.equal(r.lifts[0].status,'Scheduled');assert.equal(r.lifts[0].openTime,'9:00 AM');assert.equal(r.terrain,null);assert.equal(r.zones.length,2)});
test('all six public lift reports are independently accessible even with failed sources and without storage',async()=>{const r=await fetchLiftTerrain(async url=>{if(url.includes('skiheavenly'))return vail(7);if(url.includes('kirkwood'))return vail(9);if(url.includes('northstar'))return vail(12);if(url.includes('v4.mtnfeed'))return JSON.stringify({resortIds:[61],bearerToken:'fixture-only'});if(url.includes('mtnpowder'))return JSON.stringify(pal);throw Error('offline')});assert.equal(r.reports.length,6);assert.equal(r.reports.find(r=>r.id==='rose').unavailable,true);assert.equal(r.reports.find(r=>r.id==='heavenly').lifts.length,4);assert.doesNotMatch(JSON.stringify(r),/fixture-only/)});
test('public lifts route and navigation are direct links, not nested resort sections',async()=>{const r=await site.fetch(new Request('https://site.test/lifts/heavenly'));assert.equal(r.status,302);assert.match(r.headers.get('location'),/#lifts\/heavenly$/);const html=readFileSync('app.html','utf8');assert.match(html,/<nav class="nav"[\s\S]*data-view="lifts"/);assert.match(html,/id="view-lifts"/);assert.match(html,/fetch\('\/api\/lift-terrain'/);const js=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];assert.match(js,/if\(v==='lifts'\)openLiftView\(liftDetail\)/)});

test('missing one ski-area lift inventory does not erase the other',()=>{const fixture=structuredClone(pal);fixture.Resorts[0].MountainAreas=fixture.Resorts[0].MountainAreas.filter(a=>a.Name==='Summit Peak');const [p,a]=parsePalOperations(fixture,new Date('2026-12-21T17:00Z'));assert.equal(p.unavailable,true);assert.equal(a.id,'alpine');assert.ok(a.lifts.length)});

test('Mt. Rose explicit Delay is a published delayed state, never a hold or an opening',()=>{
 const x=parseRoseOperations(rose.replace('<Chuter>Closed</Chuter>','<Chuter>Delay</Chuter>'));
 assert.equal(x.lifts[1].status,'Delayed');assert.equal(x.lifts[1].rawStatus,'Delay');assert.equal(x.lifts[1].openTime,null);
 assert.equal(opsStatus('Opening delayed'),'Delayed');
});

test('Mt. Rose operations retries transient transport once, records actual check, and does not retry invalid HTML or 4xx',async()=>{
 const get=async scenario=>{
  let reads=0;
  const feed=await fetchLiftTerrain(async url=>{
   if(url.endsWith('/feed/snow-report-xml')){reads++;return scenario(reads)}
   throw Error('Source returned 404');
  });
  return {reads,report:feed.reports.find(r=>r.id==='rose')};
 };
 const recovered=await get(n=>{if(n===1)throw Error('timeout');return rose});
 assert.equal(recovered.reads,2);assert.equal(recovered.report.issuedAt,date);assert.equal(recovered.report.operationCheck.state,'report-read');assert.equal(recovered.report.operationCheck.attempts,2);
 assert.equal(recovered.report.operationCheck.checkedAt,recovered.report.observedAt);
 for(const [scenario,expected,reason] of [[()=>{throw Error('Source returned 403')},1,'source-unavailable'],[()=>'<html>service interruption</html>',1,'dated-report-unverified'],[()=>{throw Error('timeout')},2,'source-unavailable']]){
  const r=await get(scenario);assert.equal(r.reads,expected);assert.equal(r.report.unavailable,true);assert.equal(r.report.operationCheck.state,reason);assert.equal(r.report.operationCheck.attempts,expected);
  assert.equal(r.report.lifts,undefined);assert.equal(r.report.issuedAt,undefined);assert.equal(r.report.operationCheck.transportFailure,reason==='dated-report-unverified'?undefined:expected===1?'http-status':'timeout');if(expected===1&&reason==='source-unavailable')assert.equal(r.report.operationCheck.httpStatus,403);
 }
});

test('one scheduled sweep shares the exact official Mt. Rose XML between separately parsed snow and operations, including a single transport repeat',async()=>{
 const {shareHourlyRoseXML}=await import('../worker/lift-terrain.js'),{fetchSnowReports}=await import('../worker/snow.js');
 for(const failFirst of [false,true]){
  let xmlReads=0,htmlReads=0;
  const read=shareHourlyRoseXML(async url=>{
   if(url.endsWith('/feed/snow-report-xml')){
    xmlReads++;if(failFirst&&xmlReads===1)throw Error('timeout');return rose;
   }
   if(url==='https://skirose.com/snow-report/')htmlReads++;
   throw Error('Source returned 404');
  });
  const [snow,ops]=await Promise.all([fetchSnowReports(read),fetchLiftTerrain(read)]);
  const r=snow.reports.find(r=>r.id==='rose'),l=ops.reports.find(r=>r.id==='rose');
  assert.equal(xmlReads,failFirst?2:1);assert.equal(htmlReads,1);
  assert.equal(r.issuedAt,date);assert.equal(l.issuedAt,date);assert.equal(l.lifts[0].status,'Scheduled');
  assert.equal(r.officialSnowSources.length,2);assert.equal(l.operationCheck.attempts,failFirst?2:1);
  assert.equal(r.officialSnowSources[0].attempts,failFirst?2:1);
 }
 let reads=0;const rejected=shareHourlyRoseXML(async url=>{if(url.endsWith('/feed/snow-report-xml')){reads++;throw Error('Source returned 503')}throw Error('Source returned 404')});
 await Promise.all([fetchLiftTerrain(rejected),fetchSnowReports(rejected)]);
 assert.equal(reads,2,'two XML reads only when other URLs are not routed to the fixture');
});

test('hourly coverage preserves source reason after failed Rose transport and leaves closure/operation counts unknown',async()=>{
 const {captureResortHour,latestResortHour}=await import('../worker/ski-day.js'),{database}=await import('./database.mjs'),{page}=await import('./page-harness.mjs');
 const now=Date.parse('2026-12-31T17:10:00Z'),at=new Date(now).toISOString(),db=database();
 const unavailable={id:'rose',source:'https://skirose.com/feed/snow-report-xml',unavailable:true,operationCheck:{state:'source-unavailable',checkedAt:at,attempts:2}};
 const h=await captureResortHour(db,()=>({reports:[]}),()=>({reports:[unavailable],retrievedAt:at}),now,()=>now);
 const l=h.lifts.find(r=>r.id==='rose');assert.equal(l.state,'unavailable');assert.equal(l.lifts,null);assert.equal(l.trails,null);
 assert.deepEqual(l.operationCheck,unavailable.operationCheck);
 assert.deepEqual((await latestResortHour(db)).lifts.find(r=>r.id==='rose').operationCheck,unavailable.operationCheck);
 const p=page({now:at});await p.settle();p.run('state.latestHourly='+JSON.stringify(h)+';state.latestError=false');
 const markup=p.run('wxHourlyReceipt()');assert.match(markup,/Official lift report/);assert.match(markup,/source unavailable/);assert.match(markup,/Dec 31/);
});

test('Mt Rose official page separates explicit access symbols from grooming and unverified trail update time',()=>{
 const html=rosePageFixture(),r=parseRosePageOperations(html);const {checkedAt,...listing}=r.terrainListing;
 assert.deepEqual(listing,expectedRoseListing('2026-12-31T03:04:00.000Z'));assert.equal(r.terrain,null);assert.equal(r.lifts[0].status,'Scheduled');
 assert.equal(parseRosePageOperations(html.replace('<span>Closed</span>','')).terrainListing,null);
 assert.throws(()=>parseRosePageOperations(html.replace('December 30, 2026 7:04 pm','not dated')));
});
test('Mt Rose HTML fallback and same-issued alternate disagreement preserve unknown access',async()=>{
 const page=rosePageFixture('December 30, 2026 7:04 pm',[['Northwest Express','Open'],['Chuter','Closed']]);
 const xml=rose.replace(date,'December 30, 2026 7:04 pm');
 const get=async fail=>(await fetchLiftTerrain(async url=>{if(url.endsWith('/snow-report/'))return page;if(url.endsWith('/snow-report-xml')&&!fail)return xml;throw Error('HTTP 404')})).reports.find(r=>r.id==='rose');
 let r=await get(true);assert.equal(r.lifts[0].status,'Open');assert.equal(r.officialOperationSources[0].state,'source-unavailable');assert.equal(r.terrainListing.total,5);assert.equal(r.terrain,null);
 r=await get(false);assert.equal(r.lifts[0].status,'Unknown');assert.equal(r.lifts[0].sourceConflict,true);assert.equal(r.terrainListing.total,5);assert.equal(r.terrain,null);
});

test('foreground lift inventory, snow report and written operations share exact Mt. Rose retrievals and clocks',async()=>{
 const original=globalThis.fetch;let pageReads=0,xmlReads=0;
 globalThis.fetch=async (input,options)=>{
  const url=String(input);
  if(url==='https://skirose.com/snow-report/'){pageReads++;return new Response(rosePageFixture());}
  if(url.endsWith('/feed/snow-report-xml')){xmlReads++;assert.match(options.headers.Accept,/application\/xml/);return new Response(rose)}
  return new Response('',{status:404});
 };
 try{
  const results=await Promise.all(['/api/lift-terrain','/api/snow','/api/operations-news'].map(path=>site.fetch(new Request('https://site.test'+path))));
  assert.ok(results.every(r=>r.status===200));const [ops,snow]=await Promise.all(results.slice(0,2).map(r=>r.json()));
  const o=ops.reports.find(r=>r.id==='rose'),s=snow.reports.find(r=>r.id==='rose');
  assert.equal(pageReads,1);assert.equal(xmlReads,1);assert.ok(o);assert.ok(s);
  for(const receipt of o.officialOperationSources)assert.equal(receipt.checkedAt,s.officialSnowSources.find(x=>x.source===receipt.source).checkedAt);
  assert.equal(o.terrainListing.checkedAt,o.officialOperationSources.find(x=>x.source.endsWith('/snow-report/')).checkedAt);
 }finally{globalThis.fetch=original;}
});

test('Mt. Rose source budgets allow observed slow responses without extending other resort timeouts or the 25-second foreground deadline',async()=>{
 const {roseReportTransport}=await import('../worker/source-check.js');
 const xml='https://skirose.com/feed/snow-report-xml',html='https://skirose.com/snow-report/',other='https://www.kirkwood.com/report';
 const reads=[];const load=roseReportTransport(async (url,timeout)=>{reads.push([url,timeout]);return 'test'},7000);
 await Promise.all([load(xml),load(html),load(other)]);await Promise.all([load(xml),load(html),load(other)]);
 assert.deepEqual(reads,[[xml,18000],[html,18000],[other,7000],[xml,4000],[html,4000],[other,7000]]);
 assert.throws(()=>load(xml),/budget exhausted/);
 const next=roseReportTransport(async(url,timeout)=>timeout,8000);
 assert.equal(await next(xml),18000);assert.equal(await next(other),8000);
 assert.ok(18000+4000<25000);
});

test('Mt Rose XML and prose schedule spellings reconcile only when the actual opening clock agrees',async()=>{
 const xml=rose.replace(date,'December 30, 2026 7:04 pm');
 const get=async wording=>(await fetchLiftTerrain(async url=>{if(url.endsWith('/snow-report/'))return rosePageFixture('December 30, 2026 7:04 pm',[['Northwest Express',wording],['Chuter','Closed']]);if(url.endsWith('/snow-report-xml'))return xml;throw Error('HTTP 404')})).reports.find(r=>r.id==='rose');
 let r=await get('Scheduled to open 9:00 am');assert.equal(r.lifts[0].status,'Scheduled');assert.equal(r.lifts[0].openTime,'9:00 AM');assert.equal(r.lifts[0].rawStatus,'SCHED 9:00 AM');assert.equal(r.lifts[0].sourceConflict,undefined);
 for(const v of ['Scheduled to open 9:30 am','Scheduled to open 9:00 pm','Scheduled to open 25:00 am','Open','Scheduled to open 9:00 am weather permitting']){
  r=await get(v);assert.equal(r.lifts[0].status,'Unknown');assert.equal(r.lifts[0].sourceConflict,true);assert.equal(r.lifts[0].openTime,null);
 }
});

test('shared Rose receipts coalesce overlap, retain actual source time across short reuse and honor denial without repeated requests',async()=>{
 const {createSharedRoseReader,readRoseSourceReceipt}=await import('../worker/source-check.js');
 const xml='https://skirose.com/feed/snow-report-xml',html='https://skirose.com/snow-report/';
 let now=Date.parse('2026-12-31T17:00:00Z'),calls=[],finish;
 const shared=createSharedRoseReader(async (url,timeout)=>{
  calls.push([url,timeout]);
  if(url===html)throw Error('Source returned 403');
  if(calls.filter(x=>x[0]===xml).length===1)return new Promise(r=>{finish=r});
  return rose;
 },{clock:()=>now});
 const one=shared(xml),two=shared(xml);assert.equal(one,two);
 await Promise.resolve();now+=2000;finish(rose);
 const first=await one;assert.equal(first.observedAt,new Date(now).toISOString());assert.equal(first.attempts,1);
 now+=4000;assert.equal(await shared(xml),first);assert.equal(await shared(xml,{refresh:true}),first);
 assert.equal((await readRoseSourceReceipt(shared,xml,()=>now)).observedAt,first.observedAt);
 now+=1001;const refreshed=await shared(xml,{refresh:true});assert.notEqual(refreshed.observedAt,first.observedAt);assert.equal(await shared(xml),refreshed);
 const denied=await shared(html);assert.equal(denied.ok,false);assert.equal(denied.httpStatus,403);assert.equal(denied.attempts,1);
 now+=16000;const next=await shared(xml);assert.notEqual(next.observedAt,first.observedAt);
 assert.equal(await shared(html,{refresh:true}),denied);
 assert.deepEqual(calls,[[xml,18000],[xml,18000],[html,18000],[xml,18000]]);
 assert.throws(()=>shared('https://example.com/report'),/Unknown Mt. Rose/);
});

test('a shared transient timeout has one two-attempt budget and immutable failure diagnostics for snow and operations',async()=>{
 const {createSharedRoseReader}=await import('../worker/source-check.js'),{fetchSnowReports}=await import('../worker/snow.js');
 let calls=[],now=Date.parse('2026-12-31T17:00:00Z');
 const read=createSharedRoseReader(async (url,timeout)=>{calls.push([url,timeout]);if(url.endsWith('/snow-report/')){now+=1000;throw Error('timeout')}return rose},{clock:()=>now});
 const wrap=url=>url.startsWith('https://skirose.com/')?read(url):Promise.reject(Error('Source returned 404'));
 const [s,o]=await Promise.all([fetchSnowReports(wrap),fetchLiftTerrain(wrap)]);
 const snow=s.reports.find(r=>r.id==='rose').officialSnowSources.find(x=>x.source.endsWith('/snow-report/'));
 const ops=o.reports.find(r=>r.id==='rose').officialOperationSources.find(x=>x.source.endsWith('/snow-report/'));
 assert.equal(snow.transportFailure,'timeout');assert.equal(ops.transportFailure,'timeout');assert.equal(snow.attempts,2);assert.equal(ops.attempts,2);assert.equal(snow.checkedAt,ops.checkedAt);
 assert.deepEqual(calls.filter(x=>x[0].endsWith('/snow-report/')).map(x=>x[1]),[18000,4000]);
});

test('malformed official lift identities never shrink the denominator or create fictitious asset IDs',async()=>{
 const {parseLiftFeed}=await import('../worker/resorts.js');
 const valid={IsSuccessful:true,ResortId:7,Date:date,Lifts:[{Id:1,Name:'Lift A',Status:'Open'}]};
 const html=x=>'FR.TerrainStatusFeed = '+JSON.stringify(x)+';';
 for(const invalid of [{Name:'Lift B',Status:'Closed'},{Id:null,Name:'Lift B'},{Id:'',Name:'Lift B'},{Id:'undefined',Name:'Lift B'},{Id:{},Name:'Lift B'},{Id:2,Name:' '},null]){
  const raw=html({...valid,Lifts:[...valid.Lifts,invalid]});
  assert.throws(()=>parseVailOperations(raw,'heavenly'),/Unverified lift feed/);
  assert.throws(()=>parseLiftFeed(raw,'heavenly'),/Unverified lift feed/);
 }
 const invalid=html({...valid,Lifts:[...valid.Lifts,{Name:'Lift B',Status:'Closed'}]});
 const read=await fetchLiftTerrain(async url=>{if(url.includes('skiheavenly'))return invalid;if(url.includes('northstar'))return vail(12);throw Error('offline')});
 const h=read.reports.find(x=>x.id==='heavenly'),n=read.reports.find(x=>x.id==='northstar');
 assert.equal(h.unavailable,true);assert.equal(h.operationCheck.state,'report-invalid');assert.equal(h.lifts,undefined);assert.equal(n.lifts.length,4);
});

test('malformed named terrain withholds current trail totals independently of valid lifts',async()=>{
 const {parseLiftFeed}=await import('../worker/resorts.js');
 const base={IsSuccessful:true,ResortId:7,Date:date,Lifts:[{Id:1,Name:'Chair',Status:'Open'}]},run={Id:1,Name:'Run A',TrailType:'Skiing',IsOpen:true};
 for(const bad of [{Name:'Run B',TrailType:'Skiing',IsOpen:false},{Id:2,Name:'Run B',IsOpen:false},null]){
  const raw='FR.TerrainStatusFeed = '+JSON.stringify({...base,GroomingAreas:[{Name:'Area',Trails:[run,bad]}]})+';';
  const modern=parseVailOperations(raw,'heavenly'),legacy=parseLiftFeed(raw,'heavenly');
  assert.equal(modern.lifts.length,1);assert.equal(legacy.total,1);assert.equal(modern.terrain,null);assert.equal(legacy.terrain,undefined);assert.match(modern.terrainNote,/counts withheld/);assert.match(legacy.terrainNote,/counts withheld/);
 }
 const raw='FR.TerrainStatusFeed = '+JSON.stringify({...base,GroomingAreas:[{Name:'Area',Trails:[run,{TrailType:'Non-ski'}]}]})+';';
 assert.equal(parseVailOperations(raw,'heavenly').terrain.total,1);
 const local=structuredClone(pal);local.Resorts[0].MountainAreas[0].Trails.push({Name:'Run B',Status:'Closed'});
 const [p,a]=parsePalOperations(local);assert.equal(p.lifts.length,1);assert.equal(p.terrain,null);assert.match(p.terrainNote,/counts withheld/);assert.equal(a.terrain.total,1);
});

test('Palisades invalid Olympic lift inventory leaves valid Alpine report and independent parking evidence available',async()=>{
 const {parsePalisadesFeed,fetchResortData}=await import('../worker/resorts.js');
 const local=structuredClone(pal),resort=local.Resorts[0];resort.MountainAreas[0].Lifts.push({Name:'Missing ID',Status:'Closed'});
 resort.ParkingLots=[{Name:'Alpine Lots',Status:'Open'}];
 const [p,a]=parsePalOperations(local);assert.equal(p.unavailable,true);assert.equal(p.lifts,undefined);assert.equal(a.lifts.length,1);
 const combined=parsePalisadesFeed(local);assert.equal(combined.lift,null);assert.match(combined.posts[0].text,/Alpine Lots: Open/);
 const read=async url=>{if(url.includes('v4.mtnfeed'))return JSON.stringify({resortIds:[61],bearerToken:'fixture-only'});if(url.includes('mtnpowder'))return JSON.stringify(local);throw Error('offline')};
 const [modern,legacy]=await Promise.all([fetchLiftTerrain(read),fetchResortData(read)]);
 const olympic=modern.reports.find(x=>x.id==='palisades'),alpine=modern.reports.find(x=>x.id==='alpine'),both=legacy.resorts.find(x=>x.id==='palisades');
 assert.equal(olympic.operationCheck.state,'report-invalid');assert.equal(alpine.operationCheck.state,'report-read');assert.equal(both.lift.ok,false);assert.equal(both.lift.check.state,'report-invalid');assert.equal(both.relay.ok,true);assert.match(both.relay.posts[0].text,/Alpine Lots: Open/);
 assert.doesNotMatch(JSON.stringify([modern,legacy]),/fixture-only/);
});

test('Palisades contradictory lift and trail labels are never qualified as operating',async()=>{
 const {parsePalisadesFeed}=await import('../worker/resorts.js');
 const d=structuredClone(pal),[ov,al]=d.Resorts[0].MountainAreas;
 ov.Lifts=[
  {Id:1,Name:'Headwall',Status:'Open',StatusEnglish:'Delayed'},
  {Id:5,Name:'KT',Status:'Anticipated Weather Impact',StatusEnglish:'Open'},
  {Id:6,Name:'Funitel',Status:'Open to Mid Station Only',StatusEnglish:'Open',StatusIcon:'open'},
  {Id:7,Name:'Gold Coast',Status:'Open to Mid Station Only',StatusEnglish:'open_to_mid_station_only',StatusIcon:'open'},
  {Id:8,Name:'Other',Status:'Open',StatusEnglish:'Closure under review'}
 ];
 ov.Trails=[{Id:3,Name:'Run 1',Status:'Closed',StatusEnglish:'Open',Grooming:'Yes'}];
 al.Lifts[0]={Id:2,Name:'Summit',Status:'Scheduled',StatusEnglish:'Wind Hold'};
 const [p,a]=parsePalOperations(d),combined=parsePalisadesFeed(d).lift;
 for(const id of ['1','5','6','8','2']){
  const modern=[...p.lifts,...a.lifts].find(x=>x.id===id),legacy=combined.lifts.find(x=>x.id===id);
  assert.equal(modern.status,'Unknown');assert.equal(legacy.status,'Unknown');
  assert.equal(modern.sourceConflict,true);assert.equal(legacy.sourceConflict,true);
  assert.equal(modern.rawStatus,legacy.rawStatus);assert.match(modern.rawStatus,/Conflicting official labels:/);
 }
 assert.equal(p.lifts.find(x=>x.id==='7').status,'Open');
 assert.equal(combined.open,1);assert.equal(combined.holds,0);
 assert.equal(p.terrain.open,0);assert.equal(p.terrain.unknown,1);
 assert.equal(p.terrain.trails[0].sourceConflict,true);
});
