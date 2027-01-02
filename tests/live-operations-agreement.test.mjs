import test from 'node:test';
import assert from 'node:assert/strict';
import {rosePageFixture,expectedRoseListing} from './rose-page-fixture.mjs';
import {compareOperations,checkLiveOperationsAgreement} from '../scripts/live-operations-agreement.mjs';

const now=Date.parse('2026-12-31T14:46:00Z'),at='2026-12-31T14:44:28.000Z',old='2026-12-31T03:04:00.000Z';
const url=id=>({kirkwood:'https://www.kirkwood.com',heavenly:'https://www.skiheavenly.com',northstar:'https://www.northstarcalifornia.com'}[id]+'/the-mountain/mountain-conditions/terrain-and-lift-status.aspx');
const pal='https://www.palisadestahoe.com/mountain-information/mountain-report',rose='https://skirose.com/feed/snow-report-xml';
const web=id=>'FR.TerrainStatusFeed = '+JSON.stringify({IsSuccessful:true,ResortId:id,Date:'2026-12-31T07:44:28.0000000-07:00',Lifts:[{Id:1,Name:'Chair',Status:'OnHold'}],GroomingAreas:[{Trails:[{Id:2,Name:'Run',TrailType:'Skiing',IsOpen:false}]}]});
const raw={kirkwood:web(9),heavenly:web(7),northstar:web(12),pal:{Resorts:[{Name:'Palisades Tahoe',LastUpdate:'2026-12-31T06:44:28-0800',MountainAreas:[{Name:'Palisades Peak',Lifts:[{Id:3,Name:'P',Status:'Closed'}],Trails:[{Id:4,Name:'Run P',Status:'Closed'}],OpenTrailsCount:0,TotalTrailsCount:1},{Name:'Summit Peak',Lifts:[{Id:5,Name:'A',Status:'Open to Mid-Station Only',StatusEnglish:'open_to_mid_station_only',StatusIcon:'open'}],Trails:[{Id:6,Name:'Run A',Status:'Open'}],OpenTrailsCount:1,TotalTrailsCount:1}]}]},roseHTML:rosePageFixture(),roseXML:'<Skirose><Updated_Time>December 30, 2026 7:04 pm</Updated_Time><Lift_Status><Northwest_Express>SCHED 9:00 AM</Northwest_Express></Lift_Status></Skirose>'};
const row=(id,source,lifts,terrain,issuedAt=at)=>({id,source,lifts,terrain,issuedAt,observedAt:new Date(now).toISOString()});
const make=()=>({retrievedAt:new Date(now).toISOString(),reports:[...['kirkwood','heavenly','northstar'].map(id=>row(id,url(id),[{id:'1',name:'Chair',status:'Hold',rawStatus:'OnHold'}],{open:0,closed:1,unknown:0,total:1,trails:[{id:'2',name:'Run',status:'Closed'}]})),row('palisades',pal,[{id:'3',name:'P',status:'Closed',rawStatus:'Closed',area:'Palisades Peak'}],{open:0,closed:1,unknown:0,total:1,publishedOpen:0,publishedTotal:1,trails:[{id:'4',name:'Run P',status:'Closed',area:'Palisades Peak'}]}),row('alpine',pal,[{id:'5',name:'A',status:'Open',rawStatus:'Open to Mid-Station Only',area:'Summit Peak'}],{open:1,closed:0,unknown:0,total:1,publishedOpen:1,publishedTotal:1,trails:[{id:'6',name:'Run A',status:'Open',area:'Summit Peak'}]}),{...row('rose',rose,[{id:'Northwest Express',name:'Northwest Express',status:'Scheduled',rawStatus:'SCHED 9:00 AM'}],null,old),terrainListing:expectedRoseListing(old)}]});
test('independent six-area operation listing agreement preserves stale Mt. Rose and qualified Alpine service',()=>{
 const r=compareOperations(raw,make(),now);assert.equal(r.status,'operations-listing-agreement-verified');assert.equal(r.matched,6);assert.equal(r.currentMatched,5);
});
test('identical states at different source times do not prove same-issue agreement',()=>{
 const app=make();app.reports[0].issuedAt='2026-12-31T14:45:00.000Z';const r=compareOperations(raw,app,now);
 assert.equal(r.status,'operations-listing-agreement-incomplete');assert.equal(r.areas[0].state,'different-source-issue');assert.equal(r.areas[0].valuesMatch,true);
});
test('held chair cannot count as running, and trackable trail identities must match; Rose cannot acquire invented terrain count',()=>{
 const app=make();app.reports[0].lifts[0].status='Open';app.reports[1].terrain.trails[0].id='not-the-same';app.reports[5].terrain={open:0,total:12};
 const r=compareOperations(raw,app,now);assert.equal(r.matched,3);
 assert.equal(r.areas[0].issues[0].field,'status');assert.equal(r.areas[1].issues[0].state,'missing-or-duplicate-app-record');assert.equal(r.areas[5].issues[0].state,'not-published-by-source');
 const duplicate=raw.kirkwood.replace('"Status":"OnHold"}]','"Status":"OnHold"},{"Id":1,"Name":"Chair","Status":"Open"}]');
 assert.equal(compareOperations({...raw,kirkwood:duplicate},make(),now).areas[0].issues[0].state,'invalid-or-duplicate-official-record');
});
test('missing or invalid official sources cannot pass; transport fixture checks each independent source',async()=>{
 assert.equal(compareOperations({...raw,roseXML:null,roseHTML:null},make(),now).areas[5].state,'official-source-unavailable-or-invalid');
 assert.equal(compareOperations({...raw,kirkwood:raw.kirkwood.replace('2026-12-31','2026-02-30')},make(),now).areas[0].state,'official-source-unavailable-or-invalid');
 const f=async url=>{const p=new URL(url),v=p.pathname==='/api/lift-terrain'?JSON.stringify(make()):p.hostname==='www.kirkwood.com'?raw.kirkwood:p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?raw.northstar:p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-only'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML;return {ok:true,text:async()=>v}};
 assert.equal((await checkLiveOperationsAgreement({fetcher:f,clock:()=>now,wait:async()=>{}})).status,'operations-listing-agreement-verified');
});

test('one complete repeat may resolve a clock-only disagreement, but never by clock tolerance or mixing issues',async()=>{
 let attempts=0,sourceReads=0;const delays=[];const f=async url=>{const p=new URL(url);let v;
 if(p.pathname==='/api/lift-terrain'){attempts++;const app=make();if(attempts===1)app.reports[0].issuedAt='2026-12-31T14:43:00.000Z';v=JSON.stringify(app)}
 else{sourceReads++;v=p.hostname==='www.kirkwood.com'?raw.kirkwood:p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?raw.northstar:p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-only'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML}
 return {ok:true,text:async()=>v}};
 const recovered=await checkLiveOperationsAgreement({fetcher:f,clock:()=>now,wait:async ms=>{delays.push(ms)}});assert.deepEqual(delays,[31000]);assert.equal(attempts,2);assert.equal(sourceReads,14);assert.equal(recovered.status,'operations-listing-agreement-verified');assert.equal(recovered.attempts[0].areas[0].state,'different-source-issue');assert.equal(recovered.attempts[1].matched,6);
 attempts=0;sourceReads=0;const persistent=await checkLiveOperationsAgreement({fetcher:async url=>{if(new URL(url).pathname!=='/api/lift-terrain')return f(url);attempts++;const app=make();app.reports[attempts-1].issuedAt='2026-12-31T14:45:00.000Z';return {ok:true,text:async()=>JSON.stringify(app)}},clock:()=>now,wait:async()=>{}});
 assert.equal(attempts,2);assert.equal(persistent.status,'operations-listing-agreement-incomplete');assert.equal(persistent.attempts[0].matched,5);assert.equal(persistent.attempts[1].matched,4);assert.equal(persistent.matched,4);assert.equal(persistent.areas[0].state,'regressed-within-audit');
});
test('no retries for a changed listing or unavailable source',async()=>{
 for(const bad of ['value','unavailable']){let count=0;
 const r=await checkLiveOperationsAgreement({fetcher:async url=>{const p=new URL(url);if(p.pathname==='/api/lift-terrain'){count++;const app=make();app.reports[0].issuedAt='2026-12-31T14:45:00.000Z';if(bad==='value')app.reports[0].lifts[0].status='Open';return {ok:true,text:async()=>JSON.stringify(app)}}if(bad==='unavailable'&&p.hostname==='www.kirkwood.com')return {ok:false};const v=p.hostname==='www.kirkwood.com'?raw.kirkwood:p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?raw.northstar:p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-only'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML;return {ok:true,text:async()=>v}},clock:()=>now,wait:async()=>{}});assert.equal(r.status,'operations-listing-agreement-incomplete');assert.equal(count,1);assert.equal(r.attempts.length,1)}
});

test('daily Rose listing must match independent HTML and stay separate from current terrain',()=>{
 const a=make();a.reports[5].terrainListing.open=4;assert.equal(compareOperations(raw,a,now).areas[5].state,'listing-mismatch');
 assert.equal(compareOperations({...raw,roseHTML:null},make(),now).areas[5].state,'listing-mismatch');
 const b=make();b.reports[5].terrainListing.issuedAt=old;assert.equal(compareOperations(raw,b,now).areas[5].state,'listing-mismatch');
});

test('known same-issue trail dispute never passes independent gate even if raw retained report matches',()=>{
 const app=make(),r=app.reports.find(r=>r.id==='alpine');
 r.operationDispute={terrain:true,terrainCount:true};
 r.terrain={...r.terrain,sourceConflict:true,reportedOpen:1,reportedClosed:0,reportedUnknown:0,open:0,closed:0,unknown:1,trails:[{...r.terrain.trails[0],sourceConflict:true,reportedStatus:'Open',status:'Unknown'}]};
 const mapped=compareOperations(raw,app,now),a=mapped.areas.find(r=>r.id==='alpine');
 assert.equal(mapped.status,'operations-listing-agreement-incomplete');
 assert.equal(a.state,'source-disputed');assert.equal(a.valuesMatch,false);
 assert.deepEqual(a.issues,[{kind:'operation history',state:'same-issue-dispute'}]);
 r.terrain.trails[0].reportedStatus='Closed';
 assert.ok(compareOperations(raw,app,now).areas.find(r=>r.id==='alpine').issues.some(x=>x.kind==='trail'&&x.field==='status'));
});

test('matching older source copies are not current agreement after a newer issue was observed',()=>{
 const app=make();Object.assign(app.reports[0],{stale:true,olderResponseAt:at,newerIssuedAt:'2026-12-31T14:45:00.000Z'});
 const r=compareOperations(raw,app,now);
 assert.equal(r.status,'operations-listing-agreement-incomplete');
 assert.equal(r.matched,5);assert.equal(r.areas[0].state,'older-response');assert.equal(r.areas[0].appCurrent,false);assert.equal(r.areas[0].valuesMatch,true);
 assert.equal(r.areas[0].newerIssuedAt,'2026-12-31T14:45:00.000Z');
});

test('independent Rose verification reconciles equal explicit schedule clocks without weakening primary raw or distinct-time checks',()=>{
 const same=rosePageFixture('December 30, 2026 7:04 pm',[['Northwest Express','Scheduled to open 9:00 am']]);
 assert.equal(compareOperations({...raw,roseHTML:same},make(),now).matched,6);
 for(const different of ['Scheduled to open 09:30 am','Scheduled to open 9:00 pm','Scheduled to open 25:00 am','Scheduled to open 9:00 am weather permitting']){
  const html=rosePageFixture('December 30, 2026 7:04 pm',[['Northwest Express',different]]);
  assert.equal(compareOperations({...raw,roseHTML:html},make(),now).areas[5].state,'listing-mismatch');
 }
 const a=make();a.reports[5].lifts[0].rawStatus='Scheduled to open 9:00 am';
 assert.equal(compareOperations({...raw,roseHTML:same},a,now).areas[5].state,'listing-mismatch');
});

test('independent comparison rejects an apparently matching older listing after observing a newer publisher issue',async()=>{
 let attempt=0;const highest='2026-12-31T14:45:00.000Z',calls=[];
 const result=await checkLiveOperationsAgreement({fetcher:async (url,options)=>{
  const p=new URL(url);calls.push({cache:options.cache,header:options.headers['cache-control']});
  if(p.pathname==='/api/lift-terrain'){attempt++;return {ok:true,text:async()=>JSON.stringify(make())}}
  const data=p.hostname==='www.kirkwood.com'?(attempt===0?raw.kirkwood.replace('07:44:28.0000000','07:45:00.0000000'):raw.kirkwood):p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?raw.northstar:p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-only'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML;
  return {ok:true,text:async()=>data};
 },clock:()=>now,wait:async()=>{}});
 assert.equal(attempt,2);assert.equal(result.attempts[0].areas[0].sourceAt,highest);
 assert.equal(result.areas[0].state,'regressed-within-audit');
 assert.equal(result.areas[0].priorHighestIssueAt,highest);
 assert.deepEqual(result.areas[0].belowPriorHighestIssue,['sourceAt','appAt']);
 assert.equal(result.matched,5);assert.equal(result.currentMatched,4);assert.equal(result.status,'operations-listing-agreement-incomplete');
 assert.ok(calls.every(x=>x.cache==='no-store'&&x.header==='no-cache'));
});

test('a repeat with different values and older clocks retains the rollback as unverified on both sides',async()=>{
 let attempt=0;
 const result=await checkLiveOperationsAgreement({fetcher:async url=>{
  const p=new URL(url);
  if(p.pathname==='/api/lift-terrain'){attempt++;return {ok:true,text:async()=>JSON.stringify(make())}}
  const content=p.hostname==='www.kirkwood.com'?(attempt===0?raw.kirkwood.replace('07:44:28.0000000','07:45:00.0000000'):raw.kirkwood.replace('07:44:28.0000000','07:43:00.0000000').replace('"OnHold"','"Scheduled"')):p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?raw.northstar:p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-only'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML;
  return {ok:true,text:async()=>content};
 },clock:()=>now,wait:async()=>{}});
 assert.equal(attempt,2);
 const a=result.areas.find(x=>x.id==='kirkwood');
 assert.equal(a.state,'different-source-issue');assert.equal(a.valuesMatch,false);
 assert.equal(a.sourceCurrent,false);assert.equal(a.appCurrent,false);
 assert.equal(a.priorHighestIssueAt,'2026-12-31T14:45:00.000Z');
 assert.deepEqual(a.belowPriorHighestIssue,['sourceAt','appAt']);
 assert.equal(result.attempts[0].areas[0].state,'different-source-issue');
 assert.equal(result.matched,5);assert.equal(result.status,'operations-listing-agreement-incomplete');
});

test('independent issue direction and sanitized transport receipt are retained without qualifying mismatched values as current agreement',async()=>{
 const app=make();app.reports[0].issuedAt='2026-12-31T14:45:00.000Z';
 const a=compareOperations(raw,app,now).areas[0];
 assert.equal(a.issueRelation,'independent-source-older');assert.equal(a.issueDifferenceMs,32000);assert.equal(a.appObservedAt,new Date(now).toISOString());assert.equal(a.state,'different-source-issue');
 const result=await checkLiveOperationsAgreement({fetcher:async url=>{
  const p=new URL(url);if(p.hostname==='www.kirkwood.com')return {ok:false,status:403};
  const v=p.pathname==='/api/lift-terrain'?JSON.stringify(app):p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?raw.northstar:p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-secret'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML;
  return {ok:true,text:async()=>v};
 },clock:()=>now,wait:async()=>{}});
 assert.equal(result.attempts.length,1);assert.equal(result.status,'operations-listing-agreement-incomplete');
 const receipts=result.attempts[0].sourceReceipts;
 assert.equal(receipts.length,8);assert.deepEqual(receipts.find(r=>r.label==='kirkwood'),{label:'kirkwood',startedAt:new Date(now).toISOString(),checkedAt:new Date(now).toISOString(),state:'source-unavailable',httpStatus:403});
 assert.ok(!JSON.stringify(receipts).includes('fixture-secret'));assert.ok(!JSON.stringify(receipts).includes('https://'));
});

test('independent operation comparison discloses bounded HTTP cache age but never treats it as publication evidence',async()=>{
 const app=make();app.reports[0].issuedAt='2026-12-31T14:45:00.000Z';app.reports[0].operationCheck={responseCache:{ageSeconds:400,responseDate:new Date(now-400000).toISOString(),vary:['user-agent','private-header'],secret:'secret'}};
 const reads=[];
 const r=await checkLiveOperationsAgreement({fetcher:async (url,options)=>{
  const p=new URL(url);reads.push({host:p.hostname,accept:options.headers.accept});
  const v=p.pathname==='/api/lift-terrain'?JSON.stringify(app):p.hostname==='www.kirkwood.com'?raw.kirkwood:p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?raw.northstar:p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-secret'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML;
  return new Response(v,{headers:{Date:new Date(now-600000).toUTCString(),Age:'600','Cache-Control':'max-age=900','Vary':'Accept-Encoding, private-header','X-Private':'secret'}});
 },clock:()=>now,wait:async()=>{}});
 assert.equal(r.status,'operations-listing-agreement-incomplete');assert.equal(r.areas[0].state,'different-source-issue');
 assert.deepEqual(r.areas[0].appResponseCache,{responseDate:new Date(now-400000).toISOString(),ageSeconds:400,vary:['user-agent']});
 const source=r.attempts[0].sourceReceipts.find(x=>x.label==='kirkwood');assert.equal(source.responseCache.ageSeconds,600);assert.equal(source.responseCache.maxAgeSeconds,900);assert.deepEqual(source.responseCache.vary,['accept-encoding']);
 assert.ok(reads.some(x=>x.host==='www.kirkwood.com'&&x.accept==='text/html'));
 assert.doesNotMatch(JSON.stringify(r.attempts),/secret|private-header/);
});

test('bounded complete repeat reconciles a real differently timed Vail trail open-to-closed transition without hiding the first comparison',async()=>{
 const newer='2026-12-31T14:45:00.000Z',sourceNew=raw.northstar.replace('07:44:28.0000000','07:45:00.0000000');
 for(const mode of ['recovered','rollback','same-clock','inconsistent-count']){
  let attempts=0,northstarReads=0,delays=[];
  const result=await checkLiveOperationsAgreement({fetcher:async url=>{
   const p=new URL(url);let v;
   if(p.pathname==='/api/lift-terrain'){
    attempts++;const app=make(),n=app.reports.find(r=>r.id==='northstar');
    if(attempts===1){n.terrain.trails[0].status='Open';n.terrain.open=1;n.terrain.closed=0;
     if(mode==='same-clock')n.issuedAt=newer;
     if(mode==='inconsistent-count')n.terrain.closed=1;
    }else if(mode!=='rollback')n.issuedAt=newer;
    v=JSON.stringify(app);
   }else v=p.hostname==='www.kirkwood.com'?raw.kirkwood:p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?(++northstarReads>=2&&mode==='rollback'?raw.northstar:sourceNew):p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-only'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML;
   return {ok:true,text:async()=>v};
  },clock:()=>now,wait:async ms=>delays.push(ms)});
  const first=result.attempts[0].areas.find(a=>a.id==='northstar');
  assert.equal(first.valuesMatch,false);
  assert.equal(first.state,mode==='same-clock'?'listing-mismatch':'different-source-issue');
  assert.ok(first.issues.some(x=>x.kind==='trail'&&x.field==='status'&&x.sourceValue==='Closed'&&x.appValue==='Open'));
  if(mode==='same-clock'||mode==='inconsistent-count'){assert.equal(attempts,1);assert.deepEqual(delays,[]);assert.equal(result.status,'operations-listing-agreement-incomplete');continue}
  assert.equal(attempts,2);assert.deepEqual(delays,[31000]);assert.equal(result.attempts.length,2);
  if(mode==='recovered'){assert.equal(result.status,'operations-listing-agreement-verified');assert.equal(result.areas.find(x=>x.id==='northstar').sourceAt,newer)}
  else{assert.equal(result.status,'operations-listing-agreement-incomplete');assert.equal(result.areas.find(x=>x.id==='northstar').state,'regressed-within-audit')}
 }
});

test('an unrelated same-issue dispute does not suppress a clean scoped Vail clock diagnostic or promote full agreement',async()=>{
 for(const mode of ['resolved','rollback','provider-denial','stale-envelope']){
  let calls=[],appReads=0;const waits=[],firstIssue='2026-12-31T14:45:00.000Z';
  const fetcher=async url=>{
   const p=new URL(url);calls.push(p.hostname+p.pathname);
   if(p.pathname==='/api/lift-terrain'){
    appReads++;const app=make();app.reports.find(a=>a.id==='rose').operationDispute={lifts:true};
    if(appReads===1)app.reports[0].issuedAt=mode==='rollback'?firstIssue:'2026-12-31T14:43:00.000Z';
    if(appReads===2&&mode==='stale-envelope')app.retrievedAt='2026-12-31T10:00:00.000Z';
    return {ok:true,text:async()=>JSON.stringify(app)};
   }
   if(mode==='provider-denial'&&p.hostname==='www.skiheavenly.com')return {ok:false,status:403};
   const v=p.hostname==='www.kirkwood.com'?raw.kirkwood:p.hostname==='www.skiheavenly.com'?raw.heavenly:p.hostname==='www.northstarcalifornia.com'?raw.northstar:p.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture-only'}):p.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):p.pathname==='/snow-report/'?raw.roseHTML:raw.roseXML;
   return {ok:true,text:async()=>v};
  };
  const r=await checkLiveOperationsAgreement({fetcher,clock:()=>now,wait:async ms=>waits.push(ms)});
  assert.equal(r.status,'operations-listing-agreement-incomplete');assert.equal(r.attempts.length,1);
  assert.equal(r.areas.find(a=>a.id==='rose').state,'source-disputed');
  assert.equal(r.areas[0].state,'different-source-issue');
  if(mode==='provider-denial'){assert.equal(appReads,1);assert.equal(r.scopedRecheck,undefined);assert.deepEqual(waits,[]);continue}
  assert.equal(appReads,2);assert.deepEqual(waits,[31000]);assert.equal(r.scopedRecheck.total,1);
  assert.deepEqual(r.scopedRecheck.sourceReceipts.map(x=>x.label),['app-lift-terrain','kirkwood']);
  assert.equal(calls.filter(x=>x.includes('skirose.com')).length,2);assert.equal(calls.filter(x=>x.includes('www.kirkwood.com')).length,2);
  assert.equal(r.scopedRecheck.matched,mode==='resolved'?1:0);
  assert.equal(r.scopedRecheck.areas[0].state,mode==='resolved'?'matched-source':mode==='rollback'?'regressed-within-audit':'app-envelope-unverified');
 }
});

test('same-issue conflicting official Palisades labels cannot be a complete live operations match',()=>{
 const source=structuredClone(raw),app=make(),r=source.pal.Resorts[0].MountainAreas[0].Lifts[0];
 r.Status='Open';r.StatusEnglish='Delayed';
 const lift=app.reports.find(x=>x.id==='palisades').lifts[0];
 Object.assign(lift,{status:'Unknown',rawStatus:'Conflicting official labels: Open / Delayed',sourceConflict:true});
 const result=compareOperations(source,app,now).areas.find(x=>x.id==='palisades');
 assert.equal(result.state,'source-disputed');
 assert.ok(result.issues.some(x=>x.state==='publisher-label-conflict'));
});
