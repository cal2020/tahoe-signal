import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {page,plain} from './page-harness.mjs';
import {stormWindows} from '../worker/storms.js';

const now='2026-12-26T19:30:00Z',asOf=Date.parse(now),ids=['heavenly','kirkwood','northstar','alpine','palisades','rose'];
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const html=readFileSync('app.html','utf8');
const issue='2026-12-26T14:00:00Z',start='2026-12-26T18:00:00.000Z',end='2026-12-27T06:00:00.000Z';
const event={event:'Winter Storm Warning',start,end,startVerified:true,source:'https://api.weather.gov/alerts/active',sent:issue,id:'KREV.WS.W.0011'};
const fields={id:'heavenly',office:'REV',x:37,y:80,gridElevationFt:9193};
const grid=(updated=issue,amount=1)=>({...fields,...stormWindows({elevation:{unitCode:'wmoUnit:m',value:2802.0264},updateTime:updated,snowfallAmount:{uom:'wmoUnit:in',values:Array.from({length:32},(_,i)=>({validTime:new Date(Date.parse(start)+21600000*i).toISOString()+'/PT6H',value:amount}))}},event,asOf)});
const setup=async()=>{const a=page({now});await a.settle();return a};
const set=(a,data)=>a.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:now,reports:data})+';wxRecord(wxState.data);drawDecisionViews()');

test('all desktop entries, More destinations and legacy aliases resolve, with a five-button mobile bar',async()=>{
 const app=await setup();
 const routes=['overview','mountains','lifts','roads','weather','plan','alerts','more'];
 assert.deepEqual([...html.matchAll(/<button[^>]* data-view="(.*?)"/g)].map(m=>m[1]),routes);
 for(const v of [...routes,'history','cameras','sources','blog','today','storms']){
  app.run("navigate('"+v+"')");await app.settle();
  assert.equal(app.run('state.view'),({today:'overview',storms:'weather'})[v]||v);
 }
 assert.match(html,/\.sidebar \.nav\{grid-template-columns:repeat\(5/);
 app.run("window.innerWidth=390;window.testNav=[{dataset:{view:'lifts'}},{dataset:{view:'more'}}].map(x=>({...x,classList:{toggle(){}},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]}}));document.querySelectorAll=s=>s==='.nav button'?window.testNav:[];updateDecisionNav('lifts')");
 assert.equal(app.run("window.testNav[1]['aria-current']"),'page');
 app.run("window.innerWidth=768;updateDecisionNav('lifts')");
 assert.equal(app.run("window.testNav[0]['aria-current']"),'page');
 assert.equal(app.run("window.testNav[1]['aria-current']"),undefined);
});
test('Today and Mountains maintain six separate rows. Resort-to-lifts-to-plan keeps the chosen mountain',async()=>{
 const a=await setup();
 for(const id of ids){
  assert.match(a.elements.get('resortCards').innerHTML,new RegExp('data-go="resort/'+id+'"'));
  a.run("navigate('mountains')");assert.equal(a.elements.get('mountainComparison').hidden,false);
  assert.match(a.elements.get('mountainComparisonRows').innerHTML,new RegExp('data-plan-resort="'+id+'"'));
  a.run("navigate('resort/"+id+"')");assert.equal(a.elements.get('mountainComparison').hidden,true);
  a.run("navigate('lifts');navigate('plan')");
  assert.equal(a.run('tripChoices.area'),id);
 }
 await a.settle();
});
test('pre-warning and prior-day reports stay dated in evidence while new-snow cells stay unknown. Sensors remain separate',async()=>{
 const a=await setup();
 const reading={id:'heavenly',issuedAt:issue,observedAt:now,stations:[{name:'Reporting stake',last24:'0',base:29,sinceLiftsClosed:'1',storm:'0'}]};
 a.run('snowSnapshot={reports:['+JSON.stringify(reading)+']};snowFocusFailed=false;supplementalState.stations={data:{stations:[{id:"heavenly",depthChange24h:17,depth:39,swe:8,elevation:8100,name:"Test SNOTEL",measuredAt:"'+now+'"}]}}');
 set(a,[grid()]);
 assert.equal(a.run("wxMeasured(wxInfo('heavenly'),'last24')"),'—');
 assert.match(text(a.run("sixAreaTable('measured')")),/Before warning · Dec 26, 6:00 AM/);
 const evidence=text(a.run("wxEvidence(wxInfo('heavenly'),'Heavenly')"));
 assert.match(evidence,/Since lifts closed Prior 1″.*24h Prior 0″/);assert.match(evidence,/24h depth change \+17″/);
 assert.doesNotMatch(text(a.run("sixAreaTable('measured')")),/17″/);
 a.run('snowSnapshot.reports[0].issuedAt="'+now+'"');
 assert.match(a.run("wxMeasured(wxInfo('heavenly'),'last24')"),/0″/);
 a.run('snowSnapshot.reports[0].previousDay=true');
 assert.equal(a.run("wxMeasured(wxInfo('heavenly'),'last24')"),'—');
});
test('weather tabs use distinct full, partial, measured and subsequent periods in Pacific time',async()=>{
 const a=await setup();a.run("navigate('weather')");await a.settle();set(a,[grid()]);
 a.press({wxMode:'forecast'});
 const tbl=()=>text(a.elements.get('wxTable').innerHTML);
 assert.match(tbl(),/Original full storm Expected so far \(original\) Measured storm Remaining forecast Next 24h Days 3–7/);
 assert.match(tbl(),/2″ First saved/);assert.match(tbl(),/Partial window 1″ Dec 26, 4:00 PM – 10:00 PM PT/);
 assert.match(tbl(),/Next full period 4″ Dec 26, 4:00 PM – Dec 27, 4:00 PM PT/);
 assert.match(tbl(),/20″ Dec 28, 4:00 PM – Jan 2, 4:00 PM PT/);
 a.press({wxMode:'sequence'});assert.match(tbl(),/Days 2–7 total/);assert.match(tbl(),/24″ Dec 27 4 PM – Jan 2 4 PM PT/);
 a.press({wxMode:'measured'});assert.match(tbl(),/Overnight \/ 12h 24h 48h Storm Depth/);assert.doesNotMatch(tbl(),/20″/);
});
test('original forecast survives refresh and reload and revisions require identical grid, elevation and bounds',async()=>{
 const a=await setup();const old=grid(),revised=grid('2026-12-26T19:00:00Z',2);
 set(a,[old]);set(a,[revised]);set(a,[revised]);
 assert.equal(a.run('wxState.ledger.length'),2);
 const again=page({now,stored:Object.fromEntries(a.storage)});await again.settle();
 const run=(r,w)=>plain(again.run('wxPrevious('+JSON.stringify(r)+','+JSON.stringify(w)+')'));
 assert.equal(again.run('wxOriginal('+JSON.stringify(revised)+').original.inches'),2);
 assert.equal(run(revised,revised.nextStorm).diff,20);
 assert.equal(run({...revised,gridElevationFt:6000},revised.nextStorm),null);
 assert.equal(run({...revised,x:38},revised.nextStorm),null);
 assert.equal(run(revised,{...revised.nextStorm,start:now}),null);
 const fresh=await setup();set(fresh,[revised]);
 assert.equal(fresh.run('wxOriginal(wxState.data.reports[0])'),null);
});
test('point alerts sharing a feed URL never borrow another warning’s time range or show expired bullets',async()=>{
 const a=await setup();
 const w={...event,expires:end,ends:end,description:'Winter details'};
 set(a,[{...grid(),alerts:[w,{...w,event:'Avalanche Warning',description:'Avalanche details',ends:null},{...w,event:'High Wind Warning',expires:issue}]}]);
 const alerts=a.run('wxAlertList()');
 assert.equal((alerts.match(/Dec 26, 10:00 AM – 10:00 PM PT/g)||[]).length,1);
 assert.doesNotMatch(alerts,/High Wind Warning/);
 a.run('wxState.failed=true');assert.match(a.run('wxAlertList()'),/Earlier warning data/);
});
test('lift labels show distinct update times and partial service',async()=>{
 const a=await setup();
 const r={issuedAt:now,observedAt:now,lifts:[{status:'Open'},{status:'Unknown',rawStatus:'Open to Mid-Station Only'},{status:'Hold'}]};
 assert.match(text(a.run("wxLiftCell('alpine',"+JSON.stringify(r)+",true)")),/1 listed open 1 of 3 unverified · running count unknown 1 held · 1 partial 11:30 AM/);
});
test('recent changes include local-only events, visible report details and directional notices. Missing archive time is not a no-change report',async()=>{
 const a=await setup();
 a.run("state.latestError=false;state.latestCheckedAt=Date.now();state.latestObserved=null");
 assert.match(a.run("wxRecent()"),/Waiting for a completed/);
 a.run("coverageChanges=[{text:'Rose',time:new Date().toISOString(),updates:['A','B','C','D','E']}]");
 const m=a.run('wxRecent()');assert.match(m,/On this device/);assert.match(m,/>A<.*>B<.*>C<.*>D<.*>E</);assert.doesNotMatch(m,/<details>/);assert.doesNotMatch(m,/data-compare/);
 const e={road:'80',old_report:'**For Eastbound Traffic:\nChains required',report:'**For Eastbound Traffic:\nChains required\n**For Westbound Traffic:\nChains required'};
 assert.deepEqual(plain(a.run('eventChangeLines('+JSON.stringify(e)+')')),['Westbound · Chains required']);
});
test('a slower map request cannot replace a newer storm grid or flag it unavailable',async()=>{
 const a=await setup();
 for(const ok of [true,false]){
  a.run("geoMap.forecast=null;geoMap.forecastFailed=false;fetch=()=>new Promise(done=>window.finish=done);window.loading=loadMapSnowfall(true);geoMap.forecast={retrievedAt:new Date().toISOString(),reports:[]}");
  a.run("window.finish(Response.json({reports:[1,2,3,4,5,6],retrievedAt:'"+issue+"'},{status:"+(ok?200:503)+"}))");
  await a.run('window.loading');assert.equal(a.run('geoMap.forecast.retrievedAt'),new Date(now).toISOString());assert.equal(a.run('geoMap.forecastFailed'),false);
 }
});
test('radar opens above asynchronous reports and closes when the user leaves Weather',async()=>{
 const a=await setup();a.run("navigate('weather')");await a.settle();
 assert.ok(html.indexOf('id="stormTimeline"')<html.indexOf('id="wxWarnings"'));
 a.run("tsq('#stormTimeline').hidden=false;radarState.playing=true;navigate('roads')");
 assert.equal(a.run('radarState.playing'),false);assert.equal(a.elements.get('stormTimeline').hidden,true);
});
test('stale data cannot populate current grid periods when returning to a suspended tab',async()=>{
 const a=await setup();set(a,[grid()]);assert.equal(a.run("wxInfo('heavenly').freshGrid"),true);
 a.clock.now+=16*60000;
 assert.equal(a.run("wxInfo('heavenly').freshGrid"),false);assert.doesNotMatch(a.run("wxForecastTable(true)"),/20″/);
});
test('camera mile order keeps unknown mileposts last in either direction',async()=>{
 const a=await setup();a.run("state.camFilter='80';state.cameras="+JSON.stringify([['Later','38.02'],['Earlier','3.1'],['Unknown','']].map(([locationName,milepost])=>({location:{locationName,milepost,route:'I-80'},imageData:{static:{currentImageURL:'https://cwwp2.dot.ca.gov/frame.jpg'}}}))));
 for(const [sort,first,second] of [['forward','Earlier','Later'],['reverse','Later','Earlier']]){
  a.elements.get('cameraOrder').value=sort;a.run("renderCameras()");
  const content=text(a.elements.get('cameraGrid').innerHTML);assert.match(content,new RegExp(first+'.*'+second+'.*Unknown'));assert.match(content,/Capture time unverified/);
 }
});
test('remaining total names omitted hours and ignores post-onset and wrong-band originals',async()=>{
 const a=await setup(),r=grid();set(a,[r]);
 const remaining=()=>text(a.run('wxRemaining({freshGrid:true,grid:wxState.data.reports[0]})'));
 assert.match(remaining(),/Not included · Dec 26, 11:30 AM – 4:00 PM PT/);
 const saved=a.run('wxState.ledger[0]');
 a.run('wxState.ledger=[]');
 const original=x=>a.run('wxOriginal('+JSON.stringify({...r,band:'upper',history:[x]})+')');
 assert.equal(original({...saved,band:'upper',issue:now}),null);
 assert.equal(original({...saved,band:'mid'}),null);
 assert.equal(original({...saved,band:'upper'}).original.inches,2);
 a.run('wxState.data.reports[0].alertsUnavailable=true');
 assert.equal(remaining(),'No verified window');
});
