import test from 'node:test';
import assert from 'node:assert/strict';
import {page,mountain,plain} from './page-harness.mjs';

const now='2027-01-02T18:00:00Z';
const issue='2027-01-02T17:59:00Z';
async function setup(){
 const p=page({now,initialHidden:true});
 await p.settle();
 const report=mountain(p.run,'heavenly',{},{now:Date.parse(now),closeTime:'4:00 PM'});
 const snow={id:'heavenly',source:'https://example.invalid/synthetic-snow',issuedAt:issue,observedAt:now,stations:[{name:'Test stake',last24:3}],parking:[{name:'California Lodge',status:'Full'}]};
 const feeds=[{id:'heavenly',latestAccess:{text:'Kingsbury Grade is closed',publishedAt:issue},latestParking:{text:'All parking lots are full',publishedAt:issue}}];
 p.run(`liftView.reports={heavenly:${JSON.stringify(report)}};liftView.selected='heavenly';state.selectedResort='heavenly';accessBases.heavenly='ca';
 snowSnapshot={reports:[${JSON.stringify(snow)}]};snowFocusFailed=false;state.resortFeeds=${JSON.stringify(feeds)};state.resortLoadState='ready';state.latestObserved='${issue}';state.latestCheckedAt='${now}';state.latestError=false;state.latestLoading=false;
 window.navigator=navigator;navigator.onLine=true;wasOffline=false;liftView.filter='Hold';liftView.query='Sky';dayPlan.pick=dayPlanToday();tripChoices.area='heavenly';tripChoices.base='ca';`);
 return {p,report,snow};
}
test('W08/W12 cached named operations, snow, parking and access retain receipts but lose current claims while offline or reconnecting',async()=>{
 const {p,report,snow}=await setup();
 const read=()=>plain(p.run("tripResortEvidence('heavenly','ca',dayPlanToday())"));
 assert.equal(p.run("liftOlder(liftView.reports.heavenly)"),false);
 assert.equal(p.run("snowIsPrior(snowSnapshot.reports[0])"),false);
 assert.equal(read().lotsCurrent,true);assert.equal(read().closedAccess,true);assert.equal(read().full,true);
 p.run("navigator.onLine=false;wasOffline=true;renderLiftTerrain();renderMountainOperations();drawSnowReports(snowSnapshot);");
 assert.equal(p.run("liftOlder(liftView.reports.heavenly)"),true);
 assert.equal(p.run("snowIsPrior(snowSnapshot.reports[0])"),true);
 const retained=read();assert.equal(retained.closedAccess,false);assert.equal(retained.full,false);
 assert.equal(retained.unresolvedAccess,true);assert.equal(retained.unresolvedLot,true);assert.equal(retained.lotsCurrent,false);
 assert.equal(retained.observedAt,now);
 assert.deepEqual(plain(p.run("liftView.reports.heavenly")),report);
 assert.deepEqual(plain(p.run("snowSnapshot.reports[0]")),snow);
 assert.match(p.elements.get('liftSummary').innerHTML,/Last known lift and terrain listing; current status unverified/);
 assert.match(p.elements.get('mountainLiveOps').innerHTML,/Last known lift and terrain listing; current status unverified/);
 assert.match(p.elements.get('snowReports').innerHTML,/last known reports; current conditions unverified/);
 assert.match(p.card(),/Current access unverified · previous published routes only/);
 assert.doesNotMatch(p.card(),/Connected now|>Take /);
 assert.match(p.run("wxLiftCell('heavenly',liftView.reports.heavenly)"),/Prior listing · current lifts unverified/);
 assert.match(p.run("recentCheckStatus()"),/last archived comparison.*Current changes unverified/);
 assert.match(p.run("tripResortConstraintMarkup('heavenly','ca',dayPlanToday())"),/Earlier access restriction; current road passage unverified/);
 assert.equal(p.run("dayPlanBasis('heavenly',dayPlanToday()).mode"),'none');
 assert.equal(p.run("liftView.filter"),'Hold');assert.equal(p.run("liftView.query"),'Sky');assert.equal(p.run("tripChoices.base"),'ca');
 p.run("navigator.onLine=true");assert.equal(read().closedAccess,false);assert.equal(read().unresolvedAccess,true);
 p.run("wasOffline=false;state.resortLoadState='error';snowFocusFailed=true;liftView.reports.heavenly.failedRefresh=true");
 assert.equal(read().closedAccess,false);assert.equal(read().unresolvedAccess,true);assert.equal(read().unresolvedLot,true);
 assert.equal(p.run("liftOlder(liftView.reports.heavenly)"),true);
 p.run(`state.resortLoadState='ready';state.resortFeeds[0].latestAccess={text:'Kingsbury Grade is open',publishedAt:'${now}'};state.resortFeeds[0].latestParking={text:'Some lots have spaces',publishedAt:'${now}'};snowFocusFailed=false;snowSnapshot.reports[0].parking=[{name:'California Lodge',status:'Open'}];snowSnapshot.reports[0].issuedAt='${now}';liftView.reports.heavenly.failedRefresh=false`);
 assert.equal(read().closedAccess,false);assert.equal(read().unresolvedAccess,false);assert.equal(read().unresolvedLot,false);
 assert.equal(p.run("snowIsPrior(snowSnapshot.reports[0])"),false);
});
test('W08/W12 a reconnecting watch cannot emit or move its baseline until the connection read completes',async()=>{
 const {p,report}=await setup();
 const w={kind:'lifts',area:'heavenly',point:String(report.lifts[0].id),name:report.lifts[0].name};
 p.run(`extraWatches=[${JSON.stringify(w)}];watchBaselines={};watchInbox=[];processLiftWatches([liftView.reports.heavenly])`);
 const prior=plain(p.run("watchBaselines"));
 assert.equal(Object.keys(prior).length,1);
 p.run(`wasOffline=true;navigator.onLine=true;liftView.reports.heavenly.issuedAt='${now}';liftView.reports.heavenly.lifts[0].status='Hold';processLiftWatches([liftView.reports.heavenly])`);
 assert.deepEqual(plain(p.run("watchBaselines")),prior);assert.equal(p.run("watchInbox.length"),0);
 p.run("wasOffline=false;processLiftWatches([liftView.reports.heavenly]);processLiftWatches([liftView.reports.heavenly])");
 assert.equal(p.run("watchInbox.length"),1);assert.match(p.run("watchInbox[0].text"),/Open .*→ Hold/);
});

test('W08/W12 pre-disconnect mountain and supplemental reads cannot substitute for the post-reconnect source check',async()=>{
 const {p}=await setup();
 p.run("document.hidden=false;state.view='overview';wasOffline=true;navigator.onLine=true;let releaseOldLift,releaseOldSnow,releaseOldArchive,releaseNew;let freshReads=0;liftView.pending=new Promise(r=>releaseOldLift=r);snowRead=new Promise(r=>releaseOldSnow=r);latestRead=new Promise(r=>releaseOldArchive=r);refreshPublicFeeds=()=>{freshReads++;return new Promise(r=>releaseNew=r)}");
 const recovery=p.run('recoverConnection()');
 await p.settle();assert.equal(p.run('freshReads'),0);assert.equal(p.run('stormTripConnectionReady()'),false);
 p.run('releaseOldLift();liftView.pending=null;releaseOldSnow();snowRead=null');await p.settle();
 assert.equal(p.run('freshReads'),0);
 p.run('releaseOldArchive();latestRead=null');await p.settle();
 assert.equal(p.run('freshReads'),1);assert.equal(p.run('stormTripConnectionReady()'),false);
 p.run('releaseNew()');await recovery;assert.equal(p.run('stormTripConnectionReady()'),true);
});
test('W08/W12 recent background and Nevada road receipts remain prior until the reconnect read completes',async()=>{
 const {p}=await setup();
 const approach={checkedAt:now,previousCheckedAt:issue,restrictionsVerified:true,incidentsVerified:true,comparison:'unchanged'};
 p.run(`state.latestObserved='${now}';state.latestCheckedAt=Date.now();state.latestError=false;state.latestLoading=false;state.latestApproach88=${JSON.stringify(approach)};state.latestStatus='ok';state.latestGaps=[];state.latestResortGaps=[];state.latestComparisonComplete=true;state.latestChangeCount=0`);
 assert.equal(p.run("wxApproach88Quality(state.latestApproach88).comparable"),true);
 assert.equal(p.run("wxNevadaReceiptCurrent(state.latestObserved)"),true);
 p.run('wasOffline=true;navigator.onLine=true');
 assert.equal(p.run("wxApproach88Quality(state.latestApproach88).comparable"),false);
 assert.equal(p.run("wxNevadaReceiptCurrent(state.latestObserved)"),false);
 assert.match(p.run('recentCheckStatus()'),/Current changes unverified/);
 assert.doesNotMatch(p.run('recentCheckStatus()'),/No changes in the verified archive/);
 p.run('wasOffline=false');assert.equal(p.run("wxNevadaReceiptCurrent(state.latestObserved)"),true);
});
