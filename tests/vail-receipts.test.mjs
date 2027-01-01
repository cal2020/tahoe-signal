import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {database} from './database.mjs';
import {RESORTS,parseLiftFeed,fetchResortData,recordResortData,resortStatus} from '../worker/resorts.js';
import {fetchLiftTerrain} from '../worker/lift-terrain.js';
import {recordVailReceipts,readRecentVailReceipts,VAIL_RECEIPT_KEY} from '../worker/vail-receipts.js';
const t=Date.parse('2026-12-31T23:50:00Z'),at=n=>new Date(t+n).toISOString();
const html=(id,issue)=>readFileSync('tests/fixtures/'+id+'-lifts.html','utf8').replace(/("Date"\s*:\s*)"[^"]+"/,'$1"'+issue+'"');
const source=RESORTS.heavenly.liftSource;
const sample=(observed=1000,issued=0)=>({id:'heavenly',source,observedAt:at(observed),report:parseLiftFeed(html('heavenly',at(issued)),'heavenly')});
const fail=async()=>{throw Error('Source returned 526')};
const cfg={email_enabled:1,resorts:'["heavenly"]',resort_kinds:'["lifts"]'};
test('modern verified raw report persists a strict legacy receipt; a separate failed reader keeps the exact clock and failure',async()=>{
 const DB=database(),clock=t+3000;
 const modern=await fetchLiftTerrain(fail,async url=>{if(url===source)return {text:html('heavenly',at(0)),observedAt:at(1000)};return fail()},rows=>recordVailReceipts(DB,rows,clock));
 const r=modern.reports.find(r=>r.id==='heavenly'),stored=await readRecentVailReceipts(DB,clock);
 assert.equal(stored.length,1);assert.deepEqual(stored[0],sample());assert.equal(r.observedAt,stored[0].observedAt);
 const legacy=await fetchResortData(fail,new Date(clock),fail,()=>readRecentVailReceipts(DB,clock));
 const h=legacy.resorts.find(r=>r.id==='heavenly');assert.equal(h.lift.ok,true);assert.equal(h.lift.issuedAt,r.issuedAt);assert.equal(h.lift.observedAt,r.observedAt);assert.equal(h.lift.check.state,'shared-receipt');assert.equal(h.lift.check.httpStatus,526);
 assert.equal(h.relay.ok,false);assert.ok(legacy.resorts.filter(r=>r.id!=='heavenly').every(r=>!r.lift.ok));
 const saved=await recordResortData({DB},legacy,cfg);assert.equal(saved.sourceChecks.heavenly.state,'shared-receipt');assert.ok(saved.failed.includes('heavenly:lifts'));assert.equal(saved.comparisonComplete,false);
 const again=await recordResortData({DB},legacy,cfg);assert.equal(again.changes,0);assert.equal(again.sourceChecks.heavenly.state,'reused-receipt');assert.equal(again.comparisonComplete,false);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 const read=(await resortStatus({DB})).resorts.find(x=>x.id==='heavenly');assert.equal(read.liftObservedAt,at(1000));assert.equal(read.liftCheck.state,'shared-receipt');
});
test('expired, invalid, wrong-source, future or unverifiable reports cannot be reused; report-invalid is not hidden',async()=>{
 const DB=database(),clock=t+3000;assert.equal(await recordVailReceipts(DB,[sample()],clock),true);
 assert.deepEqual(await readRecentVailReceipts(DB,t+601001),[]);
 const invalid=await fetchResortData(fail,new Date(clock),async url=>url===source?{text:'invalid report',observedAt:at(2000)}:fail(),()=>readRecentVailReceipts(DB,clock));
 assert.equal(invalid.resorts[0].lift.ok,false);assert.equal(invalid.resorts[0].lift.check.state,'report-invalid');
 const wrong=sample();wrong.source='https://different.example/';
 assert.equal(await recordVailReceipts(DB,[wrong],clock),false);assert.equal(await recordVailReceipts(DB,[sample(120000,0)],clock),false);
 const malformed=sample();malformed.report.total++;assert.equal(await recordVailReceipts(DB,[malformed],clock),false);
 assert.deepEqual(await readRecentVailReceipts(DB,clock),[sample()]);
 const unusable={prepare(){throw Error('storage unavailable')}};assert.deepEqual(await readRecentVailReceipts(unusable,clock),[]);assert.equal(await recordVailReceipts(unusable,[sample()],clock),false);
});
test('two same-issue conflicting receipts quarantine that issue until a newer actual issue; old cached copy cannot roll back',async()=>{
 const DB=database(),clock=t+10000,conflict=sample(2000);
 conflict.report.lifts[0]={...conflict.report.lifts[0],status:conflict.report.lifts[0].status==='Open'?'Closed':'Open',rawStatus:conflict.report.lifts[0].status==='Open'?'Closed':'Open'};
 conflict.report.open=conflict.report.lifts.filter(l=>l.status==='Open').length;conflict.report.holds=conflict.report.lifts.filter(l=>l.status==='On-Hold').length;
 await recordVailReceipts(DB,[sample()],clock);await recordVailReceipts(DB,[conflict],clock);assert.deepEqual(await readRecentVailReceipts(DB,clock),[]);
 await recordVailReceipts(DB,[sample(3000)],clock);assert.deepEqual(await readRecentVailReceipts(DB,clock),[]);
 const newIssue=sample(5000,4000);await recordVailReceipts(DB,[newIssue],clock);
 await recordVailReceipts(DB,[sample(9000,0)],clock);await recordVailReceipts(DB,[sample(4500,4200)],clock);assert.deepEqual(await readRecentVailReceipts(DB,clock),[newIssue]);
 const late={...conflict,observedAt:at(4500),report:{...conflict.report,issuedAt:at(4000)}};await recordVailReceipts(DB,[late],clock);
 assert.deepEqual(await readRecentVailReceipts(DB,clock),[],'Late conflicting same-issue evidence also quarantines the receipt');
});
test('CAS serializes interleaved different-resort writes without dropping one observation',async()=>{
 const DB=database(),clock=t+10000,k={id:'kirkwood',source:RESORTS.kirkwood.liftSource,observedAt:at(3000),report:parseLiftFeed(html('kirkwood',at(1000)),'kirkwood')};
 assert.deepEqual(await Promise.all([recordVailReceipts(DB,[sample()],clock),recordVailReceipts(DB,[k],clock)]),[true,true]);
 assert.deepEqual((await readRecentVailReceipts(DB,clock)).map(r=>r.id),['heavenly','kirkwood']);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM evidence_cache WHERE cache_key=?').get(VAIL_RECEIPT_KEY).n,1);
});
test('deployed handler wiring works across separate worker module instances, with real parsed fixture bytes and no archive clock advancement',async()=>{
 const DB=database(),stamp=new Date(Date.now()-1000).toISOString(),first=(await import('../dist/server/index.js?vail-receipt-writer')).default,second=(await import('../dist/server/index.js?vail-receipt-reader')).default,original=globalThis.fetch;
 const env={DB,BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'fixture'};
 globalThis.fetch=async url=>{
  if(String(url)===source)return new Response(html('heavenly',stamp));
  return new Response('',{status:526});
 };
 try{
  const d=await (await first.fetch(new Request('https://site.test/api/lift-terrain'),env)).json(),modern=d.reports.find(r=>r.id==='heavenly');
  assert.equal(modern.issuedAt,stamp);assert.equal((await readRecentVailReceipts(DB)).length,1);
  globalThis.fetch=async url=>new URL(url).hostname==='backend.test'?Response.json({resorts:[{id:'heavenly',lifts:null,liftStale:true,posts:[{id:'old-access',text:'Retained'}]}]}):new Response('',{status:526});
  const d2=await (await second.fetch(new Request('https://site.test/api/monitor/resorts'),env)).json(),legacy=d2.resorts.find(r=>r.id==='heavenly');
  assert.equal(legacy.liftObservedAt,modern.observedAt);assert.equal(legacy.lifts.issuedAt,modern.issuedAt);assert.equal(legacy.liftStale,false);assert.equal(legacy.liftCheck.state,'shared-receipt');assert.equal(legacy.liftCheck.httpStatus,526);assert.equal(legacy.posts[0].id,'old-access');assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_state").get().n,0);
 }finally{globalThis.fetch=original}
});

test('a quarantined shared report already archived is retained but not current',async()=>{
 const DB=database(),now=Date.now(),stamp=new Date(now-2000).toISOString(),seen=new Date(now-1000).toISOString(),report=parseLiftFeed(html('heavenly',stamp),'heavenly');
 const r={id:'heavenly',source,observedAt:seen,report};await recordVailReceipts(DB,[r],now);
 const legacy=await fetchResortData(fail,new Date(now),fail,()=>readRecentVailReceipts(DB,now));await recordResortData({DB},legacy,cfg);
 let publicRow=(await resortStatus({DB})).resorts[0];assert.equal(publicRow.liftStale,false);
 const changed=structuredClone(r);changed.observedAt=new Date(now).toISOString();changed.report.lifts[0].status=changed.report.lifts[0].status==='Open'?'Closed':'Open';changed.report.lifts[0].rawStatus=changed.report.lifts[0].status;changed.report.open=changed.report.lifts.filter(l=>l.status==='Open').length;changed.report.holds=changed.report.lifts.filter(l=>l.status==='On-Hold').length;
 await recordVailReceipts(DB,[changed],now);
 publicRow=(await resortStatus({DB})).resorts[0];assert.equal(publicRow.liftStale,true);assert.equal(publicRow.lifts.issuedAt,stamp);assert.equal(publicRow.liftObservedAt,seen);assert.equal(publicRow.liftRefreshCheck.state,'shared-receipt-unverified');
});
