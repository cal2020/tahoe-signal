import test from 'node:test';
import assert from 'node:assert/strict';
import {page,checkpoints} from './page-harness.mjs';

const now='2026-12-28T22:19:00Z',old='2026-05-19T19:56:01Z';
async function sources({pavement=null,chains=null,nevada=null,chp=null}={}){
 const app=page({now});await app.settle();
 app.run('geoMap.pavement='+JSON.stringify(pavement)+';state.chp='+JSON.stringify(chp)+';Object.assign(supplementalState,'+JSON.stringify({chains,nevada})+')');
 return {app,show(){
  app.run('renderSourceFreshness()');
  return app.elements.get('sourceFreshness').innerHTML.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
 }};
}

test('a newly retrieved 10-station Caltrans feed with May observations has no current pavement coverage',async()=>{
 const pavement={retrievedAt:now,districts:[{district:3,count:10},{district:10,count:0}],
  points:Array.from({length:10},(_,i)=>({id:String(i+1),observedAt:old,conditions:[],stale:true,unavailable:true}))};
 const {app,show}=await sources({pavement});
 assert.match(show(),/Caltrans pavement sensors 0\/10 pavement stations current · 10 unknown · Unknown for District 10 · retrieved Dec 28/);
 const point={observedAt:now,conditions:['Dry'],stale:false,unavailable:false};
 app.run('geoMap.pavement.points.splice(0,4,...'+JSON.stringify([point,{...point,observedAt:old},{...point,conditions:[],precipitation:'Heavy snow'},{...point,unavailable:true}])+')');
 assert.match(show(),/1\/10 pavement stations current · 9 unknown/);
 app.clock.now+=31*60000;
 assert.match(show(),/0\/10 pavement stations current/);
});

test('Caltrans district outages and stale checkpoint records are distinct from a successful fetch',async()=>{
 const data=checkpoints(now,[{route:'I-80',status:'R-0'},{route:'SR-89',status:'RC'},{route:'US-50',status:'?' }]);
 data.points[0].recordTime={...data.points[0].recordTime,recordDate:'2026-05-19'};
 data.districts[1].unavailable=true;
 const {app,show}=await sources({chains:{data}});
 assert.match(show(),/1\/3 checkpoints current · 2 unknown · Unknown for District 10 · Unknown for I-80, US-50, SR-88, SR-267, SR-28/);
 app.run('supplementalState.chains.failed=true');
 assert.match(show(),/0\/3 checkpoints current · 3 unknown.*refresh failed/);
});

test('a current zero-incident CHP list counts as coverage, but missing and partial dispatch centers do not',async()=>{
 const chp={retrievedAt:now,incidents:[],coverage:['TKCC','SACC','GGCC','STCC'].map(center=>({center,status:'ok',count:0}))};
 const {app,show}=await sources({chp});
 assert.match(show(),/4\/4 dispatch centers current · retrieved/);
 app.run("state.chp.coverage.pop();state.chp.coverage[1].status='partial'");
 assert.match(show(),/2\/4 dispatch centers current · 2 unknown · Unknown for Sacramento, Stockton/);
 app.clock.now+=16*60000;
 assert.match(show(),/0\/4 dispatch centers current · 4 unknown/);
});

test('Nevada coverage requires dated, available segments even if the envelope and stale flags look good',async()=>{
 const segment={status:'Dry',observedAt:now,stale:false};
 const data={retrievedAt:now,groups:[{route:'I-80',segments:[segment,{...segment,status:'No Report'}]},
  {route:'US-50',segments:[{...segment,observedAt:old}]},{route:'SR-431',segments:[{status:'Dry',stale:false}]},
  {route:'SR-207',unavailable:true,segments:[segment]}]};
 const {app,show}=await sources({nevada:{data}});
 assert.match(show(),/3\/7 groups with segment listings · 1\/4 latest-listed segment records recently updated · 1 earlier records retained separately · Current conditions incomplete or unverified: I-80, US-50, NV-431, NV-207, NV-28, I-580, NV-88/);
 app.run('supplementalState.nevada.failed=true');
 assert.match(show(),/3\/7 groups with last-known segment listings · 0\/4 latest-listed segment records recently updated · 1 earlier records retained separately.*refresh failed/);
});

test('recognized special checkpoint codes remain current in source coverage',async()=>{
 const codes=['TTA','TTSD','TTS','R-1M','ROAD CLOSED','ESC','VM','W','TS'];
 const data=checkpoints(now,codes.map((status,i)=>({id:String(i),route:'I-80',name:'Applegate',direction:'East',status})));
 const {show}=await sources({chains:{data}});
 assert.match(show(),/9\/9 checkpoints current/);
});

test('Nevada current coverage and planner agree on omitted, superseded, conflicting and future rows',async()=>{
 const row={status:'No traffic restrictions are reported',observedAt:now,stale:false,sourceStale:false,direction:'Eastbound'};
 const data={retrievedAt:now,groups:[{route:'SR-431',segments:[
  {...row,id:'current',segment:'Current stretch'},
  {...row,id:'retained',segment:'Retained stretch',missingFromLatest:true},
  {...row,id:'superseded',segment:'Superseded stretch',supersededBy:now},
  {...row,id:'conflict',segment:'Conflicting stretch',sourceConflict:['Dry','Road Closed'],constraintReports:['Road Closed']},
  {...row,id:'future',segment:'Future stretch',observedAt:'2026-12-28T22:20:00Z'},
  {...row,id:'stale',segment:'Stale stretch',sourceStale:true}
 ]}]};
 const {app,show}=await sources({nevada:{data}});
 assert.match(show(),/1\/5 latest-listed segment records recently updated · 1 earlier records retained separately/);
 assert.match(show(),/NV-88 · Kirkwood approach No current segment listing/);
 assert.match(app.run('nvHeadline(supplementalState.nevada.data.groups[0],false).label'),/Observe closure.*4 unknown.*1 earlier reports unverified/);
 assert.equal(app.run('nvTodayEvidence(supplementalState.nevada.data.groups[0],false).incomplete'),true);
 assert.equal(app.run('decisionNvRoadEvidence(supplementalState.nevada.data.groups[0],false).recent'),1);
 assert.equal(app.run('decisionNvRoadEvidence(supplementalState.nevada.data.groups[0],false).restrictionsComplete'),false);
 assert.match(app.run('nvRowText(supplementalState.nevada.data.groups[0].segments[4])'),/future.*unknown/);
 assert.match(app.run('nvCoverageText(supplementalState.nevada.data.groups[0],false)'),/1\/5 recently updated/);
});
test('Sources displays six independent snow receipts, missing and shared measurements distinctly',async()=>{
 const {app,show}=await sources();
 app.run('snowFocusFailed=false;snowSnapshot='+JSON.stringify({reports:[
  {id:'kirkwood',source:'https://www.kirkwood.com/',issuedAt:now,observedAt:now,stations:[{name:'Upper',last24:3}]},
  {id:'heavenly',issuedAt:old,observedAt:now,stations:[{name:'Upper',last24:0}]},
  {id:'alpine',issuedAt:now,observedAt:now,stations:[],combinedTotals:{storm:12}},
  {id:'northstar',issuedAt:now,observedAt:now,stations:[]},
  {id:'northstar',issuedAt:now,observedAt:now,stations:[{name:'Upper',last24:5}]},
  {id:'rose',issuedAt:now,observedAt:now,stations:[{name:'Base',base:34}]}
 ]}));
 const words=show();
 assert.equal((words.match(/· official snow report/g)||[]).length,6);
 assert.match(words,/Kirkwood · official snow report Recent official new-snow report received/);
 assert.match(words,/Heavenly · official snow report Older report · current snow unverified/);
 assert.match(words,/Northstar · official snow report Duplicate reports/);
 assert.match(words,/Alpine Meadows · official snow report No separate new-snow measurement.*Shared Palisades totals not counted/);
 assert.match(words,/Palisades · Olympic Valley · official snow report No separate report received/);
 assert.match(words,/Mt. Rose · official snow report No separate new-snow measurement/);
 assert.equal(app.run('sourceSnowReceipts().filter(r=>r.current).length'),1);
});
test('Sources separates all 18 archived forecast checks and never promotes duplicates or a missing band',async()=>{
 const {app,show}=await sources();
 const base={id:'rose',band:'base',checkedAt:now,issuedAt:now,gridState:'ok',warningState:'disputed',pointState:'unavailable'};
 app.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify({targets:[base,{...base,band:'mid'},{...base,band:'mid'},{...base,band:'upper',checkedAt:'2026-12-28T22:25:00Z'}]}));
 const words=show(),html=app.elements.get('sourceFreshness').innerHTML;
 assert.equal((html.match(/class="source-forecast-band"/g)||[]).length,18);
 assert.match(words,/Mt. Rose Base Grid checked · warnings disputed · point forecast unavailable/);
 assert.match(words,/Mid-mountain duplicate receipts · unknown/);
 assert.match(words,/Upper mountain current check unverified/);
});

test('Sources separates mobile CHP, dispatch XML and QuickMap listing receipts without asserting road clearance',async()=>{
 const chp={retrievedAt:now,unavailable:true,partial:true,incidents:[],coverage:['TKCC','SACC','GGCC','STCC'].map(center=>({center,status:'unknown',count:0})),dispatchCheck:{state:'unavailable',checkedAt:now},quickMapCheck:{state:'complete',checkedAt:now,lastModified:now}};
 const {app,show}=await sources({chp});
 const words=show();
 assert.match(words,/CHP traffic incidents 0\/4 dispatch centers current · 4 unknown/);
 assert.match(words,/CHP dispatch XML Source unavailable · Checked Dec 28/);
 assert.match(words,/Caltrans QuickMap incident listing Listing checked · Checked Dec 28.*Source updated Dec 28.*Listing only; road clearance not established.*Republishes CHP/);
 assert.doesNotMatch(words,/4\/4 dispatch centers current|No incidents|All clear/);
 assert.match(app.elements.get('sourceFreshness').innerHTML,/href="https:\/\/quickmap\.dot\.ca\.gov\/"[^>]*><strong>Caltrans QuickMap incident listing/);
 app.run("Object.assign(state.chp.quickMapCheck,{state:'partial',listed:242,count:241,rejected:1})");
 assert.match(show(),/Caltrans QuickMap incident listing Incomplete listing/);
 assert.match(show(),/Receipt: 241\/242 statewide markers parsed · 1 rejected/);
 app.run("state.chp.quickMapCheck.rejected=0");assert.doesNotMatch(show(),/241\/242 statewide markers/);
 app.run("state.chp.quickMapCheck.state='complete';state.chp.quickMapCheck.checkedAt='2026-12-28T22:20:00Z'");
 assert.match(show(),/Caltrans QuickMap incident listing Current listing unverified · Check time unknown/);
 app.run("state.chp.quickMapCheck.checkedAt="+JSON.stringify(now));
 app.clock.now+=16*60000;
 assert.match(show(),/Caltrans QuickMap incident listing Current listing unverified/);
});

test('Sources excludes invalid numeric snow fields and impossible receipt chronology from current coverage',async()=>{
 const {app,show}=await sources();
 const earlier='2026-12-28T22:18:00Z';
 const reports=[
  {id:'kirkwood',issuedAt:now,observedAt:now,stations:[{name:'Upper',last24:3,measurementErrors:['last24']}]},
  {id:'heavenly',issuedAt:now,observedAt:earlier,stations:[{name:'Upper',last24:0}]},
  {id:'northstar',issuedAt:earlier,observedAt:now,stations:[{name:'Upper',last24:3,overnight:2,measurementErrors:['overnight']}]},
  {id:'alpine',issuedAt:earlier,observedAt:now,stations:[{name:'Mid',last24:'Trace'}]},
  {id:'palisades',issuedAt:earlier,observedAt:now,olderResponseAt:'2026-12-28T21:18:00Z',stations:[{name:'Upper',last24:4}]},
  {id:'rose',issuedAt:earlier,observedAt:now,stations:[{name:'Base',last24:2,measurementErrors:['last24']}]}
 ];
 app.run('snowFocusFailed=false;snowSnapshot='+JSON.stringify({reports}));
 const words=show();
 assert.match(words,/Kirkwood · official snow report Invalid new-snow measurement · unverified/);
 assert.match(words,/Heavenly · official snow report Source or check time unverified/);
 assert.match(words,/Northstar · official snow report Recent official new-snow report received · Other new-snow values invalid/);
 assert.match(words,/Alpine Meadows · official snow report Recent official new-snow report received/);
 assert.match(words,/Palisades · Olympic Valley · official snow report Older report · current snow unverified/);
 assert.match(words,/Mt. Rose · official snow report Invalid new-snow measurement · unverified/);
 assert.equal(app.run('sourceSnowReceipts().filter(r=>r.current).length'),2);
 app.run('snowFocusFailed=true');
 assert.match(show(),/Northstar · official snow report Refresh failed · current values unverified/);
 assert.equal(app.run('sourceSnowReceipts().filter(r=>r.current).length'),0);
});

test('All snow views exclude duplicate area reports and keep stale or unverified source checks out of current measurements',async()=>{
 const {app,show}=await sources(),earlier='2026-12-28T22:00:00Z',fresh='2026-12-28T22:18:00Z',future='2026-12-28T22:20:00Z';
 const row=(id,issuedAt,observedAt,last24)=>({id,issuedAt,observedAt,stations:[{name:'Base',last24}]});
 const reports=[row('kirkwood',earlier,now,42),row('kirkwood',earlier,now,0),row('heavenly',earlier,earlier,5),row('northstar',fresh,earlier,7),row('alpine',fresh,future,9),row('palisades',fresh,null,11),row('rose',fresh,now,2)];
 app.run('snowFocusFailed=false;snowSnapshot='+JSON.stringify({reports})+';geoMap.pastDays=1');
 assert.match(show(),/Kirkwood · official snow report Duplicate reports/);
 const table=app.run("sixAreaTable('measured')").replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
 assert.match(table,/Kirkwood Duplicate resort reports · current values unverified/);
 assert.match(table,/Prior 5″/);
 assert.match(table,/Prior 7″/);
 assert.match(table,/Prior 9″/);
 assert.match(table,/Prior 11″/);
 assert.doesNotMatch(table,/42″/);
 assert.equal(app.run("wxInfo('kirkwood').missing"),true);
 assert.equal(app.run("wxInfo('heavenly').old"),true);
 assert.equal(app.run("wxInfo('rose').old"),false);
 assert.equal(app.run("buildGeoRecords().find(r=>r.kind==='pastSnowfall'&&r.area==='kirkwood').known"),false);
 assert.equal(app.run("buildGeoRecords().find(r=>r.kind==='pastSnowfall'&&r.area==='heavenly').older"),true);
 const rows=JSON.parse(app.run("JSON.stringify(snowExportRows().filter(r=>r[3]==='24h'))"));
 assert.deepEqual(rows.find(r=>r[0]==='Kirkwood').slice(4,7),['','missing','duplicate-reports']);
 assert.deepEqual(rows.find(r=>r[0]==='Heavenly').slice(4,7),['5','exact','prior']);
 assert.deepEqual(rows.find(r=>r[0]==='Northstar').slice(4,7),['7','exact','time-unverified']);
 app.run("state.selectedResort='kirkwood';drawSnowReports(snowSnapshot)");
 assert.match(app.elements.get('snowReports').innerHTML,/Duplicate resort reports · current values unverified/);
 app.run("snowSnapshot.reports[5].observedAt="+JSON.stringify(now));
 assert.equal(app.run("wxInfo('palisades').old"),false);
 app.clock.now+=11*60000;
 assert.equal(app.run("wxInfo('palisades').old"),true);
});

test('Sources includes SR-88 roadside weather and exposes empty approach inventory',async()=>{
 const station={name:'NV-88 Test Station',observedAt:now,stale:false};
 const groups=['I-80','US-50','SR-431','SR-207','SR-28','I-580'].map(route=>({route,segments:[],stations:[station],weatherCoverage:{unavailable:false}}));
 const data={retrievedAt:now,groups,approach88:{route:'SR-88',segments:[],stations:[station],weatherCoverage:{unavailable:false}},coverage:{weather:{unavailable:false}}};
 const {app,show}=await sources({nevada:{data}});
 assert.match(show(),/Nevada roadside weather 7\/7 roadside stations current/);
 app.run('supplementalState.nevada.data.approach88.stations=[]');
 assert.match(show(),/Nevada roadside weather 6\/6 roadside stations current · Unknown for NV-88/);
 app.run('supplementalState.nevada.data.coverage.weather.unavailable=true');
 assert.match(show(),/Nevada roadside weather Weather feed unverified/);
});
