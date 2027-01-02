import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {database,ownerAllHours} from './database.mjs';
import {parseLiftFeed,parseRelay,postCategories,recordResortData,resortStatus,resortEmail,fetchResortData,parsePalisadesFeed,parseNorthstarNotices,liftLabel,changedLifts,resortOperationsReceipt,refreshLegacyVailOperation,resortRollbackReceipt} from '../worker/resorts.js';
import {page} from './page-harness.mjs';
import {flushOutbox,monitorAPI,runMonitor} from '../worker/monitor.js';
import {selectedLiftChanges} from '../worker/subscriptions.js';
const fixture=name=>readFileSync('tests/fixtures/'+name+'-lifts.html','utf8');
const cfg={email_enabled:1,roads:'["80"]',resorts:'["heavenly","kirkwood"]',resort_kinds:'["lifts","access","parking"]'};
const lift=()=>({ok:true,...parseLiftFeed(fixture('heavenly'),'heavenly')});
const result=(l=lift(),posts=[])=>({resorts:[{id:'heavenly',observedAt:new Date().toISOString(),lift:l,relay:{ok:true,posts,source:'https://lists.merlins.org/archives/hvconditions/2026-November.txt'}}]});
const post=(id,text)=>({messageId:'<'+id+'@test.invalid>',publishedAt:new Date().toISOString(),text,categories:postCategories(text),source:'https://lists.merlins.org/archives/hvconditions/2026-November.txt',sourceLabel:'Marc Merlin conditions relay'});
test('a resort comparison requires every archived feed and a recent prior sample',async()=>{
 const DB=database(),env={DB},base=Date.now()-20*60000,at=m=>new Date(base+m*60000).toISOString();
 const sample=(m,issue=m,ids=['heavenly','kirkwood','northstar','palisades'])=>({resorts:ids.map(id=>({...result().resorts[0],id,observedAt:at(m),lift:{...lift(),issuedAt:at(issue)}}))});
 assert.equal((await recordResortData(env,sample(0),cfg)).comparisonComplete,false);
 assert.equal((await recordResortData(env,sample(5),cfg)).comparisonComplete,true);
 assert.equal((await recordResortData(env,sample(6,4),cfg)).comparisonComplete,false);
 assert.equal((await recordResortData(env,sample(20),cfg)).comparisonComplete,false);
 assert.equal((await recordResortData(env,sample(21,21,['heavenly']),cfg)).comparisonComplete,false);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});
test('official feeds retain exact statuses and reported lift counts',()=>{let h=parseLiftFeed(fixture('heavenly'),'heavenly'),k=parseLiftFeed(fixture('kirkwood'),'kirkwood');assert.equal(h.total,27);assert.equal(k.total,6);assert.equal(h.lifts[0].status,'Scheduled');assert.throws(()=>parseLiftFeed(fixture('heavenly'),'kirkwood'));assert.throws(()=>parseLiftFeed('<h1>Access denied</h1>','heavenly'))});
test('lift parser handles braces in JSON strings without executing script',()=>{let data={IsSuccessful:true,ResortId:7,Date:new Date().toISOString(),Lifts:[{Id:1,Name:'Lift } name',Status:'Open'}]};let parsed=parseLiftFeed('<script>FR.TerrainStatusFeed = '+JSON.stringify(data)+'; throw Error("must not execute");</script>','heavenly');assert.equal(parsed.open,1)});
test('operations relay preserves source dates and distinguishes roads from uphill access',()=>{let mbox='From test Fri Nov 27 08:00:00 2026\nDate: Fri, 27 Nov 2026 08:00:00 -0800\nMessage-ID: <one@test.invalid>\n\n[2026-11-27 08:00:00] {"Kirkwood Conditions - Parking lot FULL; Meadows Drive road closed":""}|\n';let p=parseRelay(mbox,'https://source.test/archive.txt');assert.equal(p.length,1);assert.equal(p[0].publishedAt,'2026-11-27T16:00:00.000Z');assert.deepEqual(p[0].categories,['parking','access']);assert.deepEqual(postCategories('Uphill access is OPEN'),['operations'])});
test('baseline imports are silent; timestamps and queue wait times cannot create lift alerts',async()=>{let DB=database(),env={DB},l=lift();await recordResortData(env,result(l,[post('old','Chair is open')]),cfg);l.issuedAt=new Date(Date.now()+60000).toISOString();await recordResortData(env,result(l,[post('old','Chair is open')]),cfg);assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='lift-baseline'").get().n,1);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,2)});
test('an older cached copy of a lift page cannot flip statuses or send alerts',async()=>{let DB=database(),env={DB},at=m=>new Date(Date.parse('2026-11-28T16:30:00Z')+m*60000).toISOString();let current=lift();current.lifts[0].status='Open';current.issuedAt=at(0);await recordResortData(env,result(current),cfg);let stale=lift();stale.issuedAt=at(-7);let r=await recordResortData(env,result(stale),cfg);assert.equal(r.changes,0);assert.deepEqual(r.failed,[]);assert.equal(JSON.parse(DB.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly'").get().report).issuedAt,at(0));let fresh=lift();fresh.lifts[0].status='Open';fresh.issuedAt=at(2);await recordResortData(env,result(fresh),cfg);assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='lift-change'").get().n,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);let changed=lift();changed.issuedAt=at(4);await recordResortData(env,result(changed),cfg);assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='lift-change'").get().n,1);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1)});
test('wind and other holds map to shown statuses, and label-only changes do not email',async()=>{let d=JSON.parse(readFileSync('tests/fixtures/palisades.json')),ls=d.Resorts.find(r=>r.Name==='Palisades Tahoe').MountainAreas.flatMap(a=>a.Lifts||[]);let set=(i,v)=>{ls[i].Status=v;delete ls[i].StatusEnglish};set(0,'Wind Hold');set(1,'Wind Closure');set(2,'Mechanical Hold');set(3,'Delayed');set(4,'Patrol Closure');set(5,'Patrol Hold');let p=parsePalisadesFeed(d).lift,by=id=>p.lifts.find(l=>l.id===String(ls[id].Id));assert.equal(by(0).status,'On-Hold');assert.equal(by(1).status,'Closed');assert.equal(by(2).status,'On-Hold');assert.equal(by(3).status,'Unknown');assert.equal(by(4).status,'Closed');assert.equal(by(5).status,'On-Hold');assert.equal(by(0).rawStatus,'Wind Hold');assert.equal(parseLiftFeed(fixture('heavenly').replace('"Status": "Scheduled"','"Status": "OnHold"'),'heavenly').lifts.filter(l=>l.status==='On-Hold').length,1);let DB=database(),env={DB},at=m=>new Date(Date.parse('2026-11-29T17:00:00Z')+m*60000).toISOString();let a=lift();a.issuedAt=at(0);a.lifts[0]={...a.lifts[0],status:'Unknown',rawStatus:'Delayed'};await recordResortData(env,result(a),cfg);let b=lift();b.issuedAt=at(1);b.lifts[0]={...b.lifts[0],status:'Unknown',rawStatus:'Anticipated Weather Impact'};await recordResortData(env,result(b),cfg);assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='lift-change'").get().n,1);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);let c=lift();c.issuedAt=at(2);c.lifts[0]={...c.lifts[0],status:'On-Hold',rawStatus:'Wind Hold'};await recordResortData(env,result(c),cfg);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1)});
test('a lift change and multiple new posts are recorded and queued once each',async()=>{let DB=database(),env={DB};await recordResortData(env,result(),cfg);let l=lift();l.issuedAt=new Date(Date.parse(l.issuedAt)+60000).toISOString();l.lifts[0].status='Open';l.open=1;let ps=[post('p1','Parking lot full'),post('p2','Access road is closed')];await recordResortData(env,result(l,ps),cfg);await recordResortData(env,result(l,ps),cfg);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,3);let e=DB.sql.prepare("SELECT * FROM road_events WHERE kind='lift-change'").get();let mail=resortEmail({ALERT_FROM_EMAIL:'from@test.invalid',ALERT_TO_EMAIL:'owner@test.invalid'},e);assert.match(mail.subject,/Heavenly/);assert.match(mail.text,/Scheduled → Open/);assert.ok(!mail.subject.includes('undefined'))});
test('missing feeds preserve last valid lift snapshot and never infer parking availability',async()=>{let DB=database(),env={DB};await recordResortData(env,result(),cfg);let failed=await recordResortData(env,result({ok:false},[]),cfg);assert.deepEqual(failed.failed,['heavenly:lifts']);let s=await resortStatus(env),h=s.resorts.find(r=>r.id==='heavenly');assert.equal(h.lifts.total,27);assert.equal(h.latestParking,null);assert.equal(h.latestAccess,null)});
test('resort/category preferences persist and disabled categories do not email',async()=>{let DB=database(),env={DB};await recordResortData(env,result(),cfg);await recordResortData(env,result(lift(),[post('ignored','Parking lot full')]),{...cfg,resort_kinds:'["lifts"]'});assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);let request=new Request('https://site.test/api/monitor/settings',{method:'POST',headers:{'oai-authenticated-user-id':'owner','Content-Type':'application/json'},body:JSON.stringify({enabled:true,emailEnabled:true,roads:['80'],resorts:['kirkwood'],resortKinds:['parking']})});let response=await monitorAPI(request,env,async()=>({roads:[]}));assert.equal(response.status,200);let settings=(await response.json()).settings;assert.deepEqual(settings.resorts,['kirkwood']);assert.deepEqual(settings.resortKinds,['parking'])});
test('resort outbox uses the existing idempotent sender and category pause cancels pending',async()=>{let DB=database(),env={DB};ownerAllHours(DB);await recordResortData(env,result(),cfg);await recordResortData(env,result(lift(),[post('p3','Parking lot full')]),cfg);let original=globalThis.fetch,calls=0;Object.assign(env,{RESEND_API_KEY:'test',ALERT_FROM_EMAIL:'from@test.invalid',ALERT_TO_EMAIL:'owner@test.invalid'});globalThis.fetch=async(url,options)=>{calls++;assert.match(JSON.parse(options.body).subject,/Heavenly/);assert.ok(options.headers['Idempotency-Key']);return Response.json({id:'resort-receipt'})};try{await flushOutbox(env);await flushOutbox(env);assert.equal(calls,1);assert.equal(DB.sql.prepare('SELECT state FROM email_outbox').get().state,'accepted')}finally{globalThis.fetch=original}});
test('resort source failure cannot prevent road observations from being archived',async()=>{let DB=database();await runMonitor({DB},async()=>({roads:[{id:'80',status:'clear',report:'No restrictions',fetchedAt:new Date().toISOString(),source:'https://roads.dot.ca.gov/'}]}),async()=>{throw Error('resort down')});assert.equal(DB.sql.prepare("SELECT status FROM road_state WHERE road='80'").get().status,'clear');assert.equal(DB.sql.prepare('SELECT status FROM monitor_runs').get().status,'partial')});
test('public feed adapter keeps official and relay failure independent',async()=>{let r=await fetchResortData(async url=>{if(url.includes('terrain-and-lift-status'))return fixture(url.includes('skiheavenly')?'heavenly':'kirkwood');throw Error('relay down')});assert.ok(r.resorts.filter(r=>['heavenly','kirkwood'].includes(r.id)).every(r=>r.lift.ok&&!r.relay.ok))});

test('Palisades retains lift and lot labels without interpreting zero capacity as full',()=>{let p=parsePalisadesFeed(JSON.parse(readFileSync('tests/fixtures/palisades.json')));assert.equal(p.lift.total,39);assert.equal(p.posts.length,1);assert.deepEqual(p.posts[0].categories,['parking']);assert.match(p.posts[0].text,/Alpine Lots: Open/);assert.ok(!p.posts[0].text.includes('0 spaces'))});
test('Northstar verifies resort identity and distinguishes missing notices from capacity',()=>{assert.equal(parseLiftFeed(fixture('northstar'),'northstar').total,19);assert.throws(()=>parseLiftFeed(fixture('northstar'),'heavenly'));let ps=parseNorthstarNotices(fixture('northstar'));assert.match(ps[0].text,/unknown/);assert.equal(ps[0].publishedAt,null)});
test('operations snapshots record returning states and deduplicate unchanged checks',async()=>{let DB=database(),env={DB},cfg4={...cfg,resorts:'["palisades"]'};let make=(text)=>({resorts:[{id:'palisades',observedAt:new Date().toISOString(),lift:{ok:false},relay:{ok:true,source:'https://source.test',posts:[{snapshot:true,messageId:'lot-'+text,publishedAt:null,text,source:'https://source.test',categories:['parking']}]}}]});await recordResortData(env,make('Open'),cfg4);await recordResortData(env,make('Full'),cfg4);await recordResortData(env,make('Full'),cfg4);await recordResortData(env,make('Open'),cfg4);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,2);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,3)});

test('Palisades keyed road reports retain restriction summaries and chain-only changes',()=>{let d=JSON.parse(readFileSync('tests/fixtures/palisades.json'));d.Resorts[0].Roads={road1:{Name:'Olympic Valley Road',Status:'Open with Restrictions',Summary:'Escort traffic',ChainsRequired:'Yes'}};let first=parsePalisadesFeed(d).posts.find(p=>p.categories.includes('access'));assert.match(first.text,/Escort traffic/);assert.match(first.text,/Chains required: Yes/);d.Resorts[0].Roads.road1.ChainsRequired='No';let next=parsePalisadesFeed(d).posts.find(p=>p.categories.includes('access'));assert.notEqual(first.text,next.text);assert.notEqual(first.messageId,next.messageId)});
test('Northstar verified lift page without legacy alert script has unknown access and parking, not a broken feed',()=>{const noNotice=fixture('northstar').replace(/FR\.sitewideAlertData\s*=\s*[^\n]+;/,'');assert.match(parseNorthstarNotices(noNotice)[0].text,/unknown/);assert.throws(()=>parseNorthstarNotices('<html>blocked</html>'))});

test('Palisades wind holds count as holds and unplaced conditions keep the source wording',()=>{
 const d=JSON.parse(readFileSync('tests/fixtures/palisades.json')),ls=d.Resorts.find(r=>r.Name==='Palisades Tahoe').MountainAreas.flatMap(a=>a.Lifts||[]),wording=['Wind Hold','Wind Hold','Mechanical Hold','Patrol Closure','Windy Conditions','Download Only'];
 for(const l of ls){l.Status='Open';l.StatusEnglish='open'}wording.forEach((w,i)=>{ls[i].Status=w;ls[i].StatusEnglish=w.toLowerCase().replace(' ','_')});
 const p=parsePalisadesFeed(d).lift,by=i=>p.lifts.find(l=>l.id===String(ls[i].Id));
 assert.deepEqual([0,1,2,3,4,5].map(i=>by(i).status),['On-Hold','On-Hold','On-Hold','Closed','Unknown','Unknown']);assert.equal(p.holds,3);assert.equal(liftLabel(by(4)),'Windy Conditions');
 assert.deepEqual(changedLifts([{...by(4),status:'Open',rawStatus:'Open'}],[by(4)]).map(c=>c.before+' → '+c.after),['Open → Windy Conditions']);
});
test('an older cached lift page is not recorded as a change',async()=>{
 const DB=database(),env={DB},at=m=>new Date(Date.parse('2026-12-24T16:30:00Z')+m*60000).toISOString(),current=lift();current.lifts[0].status='Open';current.issuedAt=at(0);await recordResortData(env,result(current),cfg);
 const old=lift();old.issuedAt=at(-7);const r=await recordResortData(env,result(old),cfg);assert.equal(r.changes,0);assert.deepEqual(r.failed,[]);
 const next=lift();next.lifts[0].status='Closed';next.issuedAt=at(2);assert.equal((await recordResortData(env,result(next),cfg)).changes,1);
});
test('an app update that reads old wording better is not a lift change, and real changes still alert',async()=>{
 const at=m=>new Date(Date.parse('2026-12-25T17:00:00Z')+m*60000).toISOString(),mail={ALERT_FROM_EMAIL:'from@test.invalid',ALERT_TO_EMAIL:'owner@test.invalid'};
 const page=(m,...statuses)=>{let html=fixture('heavenly');for(const s of statuses)html=html.replace('"Status": "Scheduled"','"Status": "'+s+'"');return {ok:true,...parseLiftFeed(html,'heavenly'),issuedAt:at(m)}};
 // The version published on December 22 stored "OnHold" as Unknown.
 const stored=()=>{const l=page(0,'OnHold');l.lifts=l.lifts.map(x=>x.rawStatus==='OnHold'?{...x,status:'Unknown'}:x);return l};
 assert.equal(stored().lifts.filter(l=>l.status==='Unknown').length,1);
 const count=(DB,q)=>DB.sql.prepare('SELECT COUNT(*) n FROM '+q).get().n,changes="road_events WHERE kind='lift-change'",text=DB=>resortEmail(mail,DB.sql.prepare('SELECT * FROM '+changes+' ORDER BY rowid DESC').get()).text;
 const quiet=database();await recordResortData({DB:quiet},result(stored()),cfg);
 assert.equal((await recordResortData({DB:quiet},result(page(1,'OnHold')),cfg)).changes,0);assert.equal(count(quiet,changes),0);assert.equal(count(quiet,'email_outbox'),0);
 assert.equal(JSON.parse(quiet.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly'").get().report).holds,1,'the better reading is still stored');
 await recordResortData({DB:quiet},result(page(2,'Open')),cfg);assert.equal(count(quiet,'email_outbox'),1);assert.match(text(quiet),/: On-Hold → Open/);
 // A real change in the same check as the update: only that lift is listed.
 const mixed=database();await recordResortData({DB:mixed},result(stored()),cfg);await recordResortData({DB:mixed},result(page(1,'OnHold','Open')),cfg);
 assert.equal(count(mixed,'email_outbox'),1);assert.equal(text(mixed).match(/ → /g).length,1);assert.match(text(mixed),/: Scheduled → Open/);
 const event=mixed.sql.prepare('SELECT * FROM '+changes).get();assert.equal(selectedLiftChanges(event,'all').length,1,'subscribers see one change too');
});

test('current Pacific month relay can be read without an archive index; cached and non-mbox pages fail independently',async()=>{
 const now=new Date('2027-01-01T04:00:00Z'),url='https://lists.merlins.org/archives/hvconditions/2026-December.txt',mbox='From test Thu Dec 31 19:00:00 2026\nDate: Thu, 31 Dec 2026 19:00:00 -0800\nMessage-ID: <test@source.invalid>\n\nChair wind hold\n';
 let observed=[];
 const fetch=body=>async source=>{observed.push(source);if(source===url)return body;if(source.includes('skiheavenly.com/the-mountain'))return fixture('heavenly');throw Error('Source unavailable')};
 const heavenly=async body=>(await fetchResortData(fetch(body),now)).resorts.find(r=>r.id==='heavenly');
 const fresh=await heavenly(mbox);assert.equal(fresh.relay.ok,true);assert.equal(fresh.relay.posts[0].source,url);assert.equal(fresh.relay.posts[0].publishedAt,'2027-01-01T03:00:00.000Z');assert.ok(fresh.lift.ok);
 assert.equal(observed.includes('https://lists.merlins.org/archives/hvconditions/'),false);
 for(const body of ['<html>Access unavailable</html>',mbox.replaceAll('Thu Dec 31','Mon Nov 30').replaceAll('Thu, 31 Dec','Mon, 30 Nov'),mbox.replaceAll('19:00:00','23:00:00')]){
  const bad=await heavenly(body);assert.equal(bad.relay.ok,false);assert.equal(bad.lift.ok,true);
 }
});
test('older lift reports cannot roll back the last report after a long source outage',async()=>{
 const DB=database(),env={DB},base=Date.now()-60*60000,at=m=>new Date(base+m*60000).toISOString();
 const sample=(observed,issue,status)=>{const l=lift();l.issuedAt=at(issue);l.lifts[0]={...l.lifts[0],status,rawStatus:status};const x=result(l);x.resorts[0].observedAt=at(observed);return x};
 await recordResortData(env,sample(0,0,'Open'),cfg);
 const r=await recordResortData(env,sample(45,-5,'Closed'),cfg);
 assert.equal(r.changes,0);assert.equal(r.comparisonComplete,false);
 let prior=JSON.parse(DB.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly'").get().report);assert.equal(prior.issuedAt,at(0));assert.equal(prior.lifts[0].status,'Open');
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 assert.equal((await recordResortData(env,sample(46,46,'Closed'),cfg)).changes,1);
});
test('recent retrieval does not make a day-old publication current or verify a no-change comparison',async()=>{
 const DB=database(),env={DB},base=Date.now()-2*60000,at=m=>new Date(base+m*60000).toISOString();
 const sample=m=>({resorts:['heavenly','kirkwood','northstar','palisades'].map(id=>({...result().resorts[0],id,observedAt:at(m),lift:{...lift(),issuedAt:at(-1500)}}))});
 await recordResortData(env,sample(0),cfg);assert.equal((await recordResortData(env,sample(1),cfg)).comparisonComplete,false);
 const h=(await resortStatus(env)).resorts.find(r=>r.id==='heavenly');assert.equal(h.liftObservedAt,at(1));assert.equal(h.lifts.issuedAt,at(-1500));assert.equal(h.liftStale,true);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});

test('January relay failure is distinguished from an empty, invalid or wrong-month response; first-party notices keep separate clocks',async()=>{
 const now=new Date('2027-01-01T12:00:00Z'),url='https://lists.merlins.org/archives/hvconditions/2027-January.txt',source='https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
 const pageHTML=fixture('heavenly').replace(/FR\.sitewideAlertData\s*=\s*[^\n]+;/,'')+'\nFR.sitewideAlertData = '+JSON.stringify({SitewideAlert:{TitleAndBody:'<b>Parking lot full.</b> Access road is closed.'}})+';\n';
 const calls=[];
 const h=async(body,html=pageHTML)=>(await fetchResortData(async u=>{calls.push(u);if(u===source)return html;if(u===url){if(body instanceof Error)throw body;return body}throw Error('Source unavailable')},now)).resorts.find(r=>r.id==='heavenly');
 const current='From test Fri Jan 1 02:00:00 2027\nDate: Fri, 1 Jan 2027 02:00:00 -0800\nMessage-ID: <current@source.invalid>\n\nChair wind hold\n';
 const prior='From test Thu Dec 31 19:00:00 2026\nDate: Thu, 31 Dec 2026 19:00:00 -0800\nMessage-ID: <prior@source.invalid>\n\nParking lot full\n';
 for(const [raw,state] of [[Error('Source returned 404'),'source-unavailable'],[Error('Source returned 403'),'source-unavailable'],[Error('private-url?token=secret'),'source-unavailable'],['','empty-archive'],['<html>Access denied</html>','report-invalid'],[prior,'no-current-month-posts']]){
  const r=await h(raw);assert.equal(r.lift.ok,true);assert.equal(r.relay.ok,false);assert.equal(r.relay.check.state,state);assert.equal(r.relay.check.source,url);
  assert.ok(Number.isFinite(Date.parse(r.relay.check.checkedAt)));assert.equal(r.officialNotice.state,'notice-read');assert.equal(r.officialNotice.issuedAt,null);assert.equal(r.officialNotice.checkedAt,r.lift.check.checkedAt);assert.equal(r.officialNotice.source,source);assert.match(r.officialNotice.text,/Parking lot full/);
  assert.doesNotMatch(JSON.stringify(r.relay.check),/private-url|secret/);
 }
 const denied=await h(Error('Source returned 403'));assert.equal(denied.relay.check.transportFailure,'http-status');assert.equal(denied.relay.check.httpStatus,403);
 const fresh=await h(current);assert.equal(fresh.relay.ok,true);assert.equal(fresh.relay.check.state,'report-read');assert.equal(fresh.relay.check.postCount,1);assert.equal(fresh.relay.check.latestPublishedAt,'2027-01-01T10:00:00.000Z');
 const absent=await h(Error('Source returned 404'),fixture('heavenly').replace(/FR\.sitewideAlertData\s*=\s*[^\n]+;/,''));assert.equal(absent.officialNotice.state,'widget-missing');
 const wrong=await h(Error('Source returned 404'),fixture('kirkwood')+'\nFR.sitewideAlertData = '+JSON.stringify({SitewideAlert:{TitleAndBody:'Parking full'}})+';\n');assert.equal(wrong.officialNotice.state,'page-unverified');
 assert.equal(calls.filter(x=>x===source).length,10,'the official page is read once for each check');
 assert.equal(calls.filter(x=>x==='https://lists.merlins.org/archives/hvconditions/2026-December.txt').length,5,'only missing or empty rollover archives get a historical read');
});
test('official alternate notice and failed relay receipt remain visible without replacing historical reports or sending alerts',async()=>{
 const DB=database(),env={DB},now=new Date(),source='https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',month='https://lists.merlins.org/archives/hvconditions/2027-January.txt',at=now.toISOString();
 await recordResortData(env,result(lift(),[post('prior','Historical parking notice')]),cfg);
 const old=DB.sql.prepare("SELECT observed FROM road_state WHERE road='resort:heavenly:relay'").get().observed;
 const r={...result().resorts[0],relay:{ok:false,check:{state:'source-unavailable',source:month,checkedAt:at,transportFailure:'http-status',httpStatus:404,error:'secret'}},officialNotice:{state:'notice-read',source,checkedAt:at,issuedAt:null,text:'Parking lot full. Access road is closed.',categories:['parking','access']}};
 const summary=await recordResortData(env,{resorts:[r]},cfg);
 assert.deepEqual(summary.failed,['heavenly:operations']);assert.equal(summary.comparisonComplete,false);assert.equal(summary.changes,0);assert.equal(DB.sql.prepare("SELECT observed FROM road_state WHERE road='resort:heavenly:relay'").get().observed,old);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 assert.equal(summary.operationsSourceChecks.heavenly.relay.httpStatus,404);assert.doesNotMatch(JSON.stringify(summary.operationsSourceChecks),/secret/);
 DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)').run('ops-check',at,at,'partial',JSON.stringify({resorts:summary}));
 const h=(await resortStatus(env)).resorts.find(x=>x.id==='heavenly');assert.deepEqual(h.operationsSourceCheck,summary.operationsSourceChecks.heavenly);assert.equal(h.relay.observedAt,old);assert.equal(h.latestParking.text,'Historical parking notice');
 const latest=await (await monitorAPI(new Request('https://test/api/monitor/latest'),env,async()=>({roads:[]}))).json();assert.ok(latest.lastRun.resortGaps.includes('heavenly:operations'));assert.deepEqual(latest.lastRun.resortOperationsChecks.heavenly,h.operationsSourceCheck);
 assert.equal(resortOperationsReceipt('heavenly',{relay:{...r.relay.check,source:'https://unknown.invalid'},officialNotice:{...r.officialNotice,source:'https://unknown.invalid'}}),null);
 const p=page();await p.settle();const markup=p.run('resortOperationsSourceMarkup('+JSON.stringify(h.operationsSourceCheck)+')');
 assert.match(markup,/Public operations relay · HTTP 404/);assert.match(markup,/Current relay verification incomplete/);assert.match(markup,/Official sitewide notice/);assert.match(markup,/Publication time not supplied/);assert.match(markup,/Parking lot full/);assert.match(markup,/cannot verify available parking spaces, road passage, or missing relay coverage/);
 DB.sql.close();
});

test('month rollover preserves independently read December history without promoting it or sending any alerts',async()=>{
 const now=new Date('2027-01-01T12:00:00Z'),url='https://lists.merlins.org/archives/hvconditions/2027-January.txt',prev='https://lists.merlins.org/archives/hvconditions/2026-December.txt',source='https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
 const old='From test Thu Dec 31 19:00:00 2026\nDate: Thu, 31 Dec 2026 19:00:00 -0800\nMessage-ID: <prior@source.invalid>\n\nParking lot full at 7 PM\n';
 async function read(at,primary=Error('Source returned 404'),previous=old){
  const calls=[];const data=await fetchResortData(async u=>{calls.push(u);if(u===source)return fixture('heavenly');if(u===url){if(primary instanceof Error)throw primary;return primary}if(u===prev)return previous;throw Error('Source unavailable')},at);
  return {r:data.resorts.find(x=>x.id==='heavenly'),calls};
 }
 const {r,calls}=await read(now);assert.equal(r.relay.ok,false);assert.equal(r.relay.check.httpStatus,404);assert.equal(calls.filter(x=>x===prev).length,1);
 const history=r.relay.check.previousArchive;assert.equal(history.state,'report-read');assert.equal(history.source,prev);assert.equal(history.latestPublishedAt,'2027-01-01T03:00:00.000Z');assert.equal(history.lastText,'Parking lot full at 7 PM');
 const DB=database(),summary=await recordResortData({DB},{resorts:[r]},cfg);
 assert.deepEqual(summary.failed,['heavenly:operations']);assert.equal(summary.comparisonComplete,false);assert.equal(summary.changes,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_state WHERE road='resort:heavenly:relay'").get().n,0);
 assert.deepEqual(summary.operationsSourceChecks.heavenly.relay.previousArchive,history);
 const p=page();await p.settle();const markup=p.run('resortOperationsSourceMarkup('+JSON.stringify(summary.operationsSourceChecks.heavenly)+')');
 assert.match(markup,/Previous month · historical only/);assert.match(markup,/Parking lot full at 7 PM/);assert.match(markup,/does not verify current access/);
 const fake={...r.relay.check,previousArchive:{...history,source:url}};assert.equal(resortOperationsReceipt('heavenly',{relay:fake}).relay.previousArchive,undefined);
 const wrongClock={...r.relay.check,previousArchive:{...history,latestPublishedAt:'2027-01-01T12:00:00Z'}};assert.equal(resortOperationsReceipt('heavenly',{relay:wrongClock}).relay.previousArchive.state,'report-invalid');assert.equal(resortOperationsReceipt('heavenly',{relay:wrongClock}).relay.previousArchive.lastText,undefined);
 for(const state of [403,429,503])assert.ok(!(await read(now,Error('Source returned '+state))).calls.includes(prev));
 assert.ok(!(await read(new Date('2027-01-03T12:00:00Z'))).calls.includes(prev));
 DB.sql.close();
});

test('background monitor genuinely revalidates a rolled-back lift issue with the exact official URL',async()=>{
 const DB=database(),env={DB},base=Date.now()-120000,at=m=>new Date(base+m*1000).toISOString(),source='https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
 const html=(issue,status)=>'FR.TerrainStatusFeed = '+JSON.stringify({IsSuccessful:true,ResortId:7,Date:at(issue),Lifts:[{Id:1,Name:'Chair',Status:status}]})+';\nFR.sitewideAlertData = '+JSON.stringify({SitewideAlert:{TitleAndBody:'Lift report '+status}})+';\n';
 const read=async(issue,observed,status)=>refreshLegacyVailOperation('heavenly',async url=>{assert.equal(url,source);return {text:html(issue,status),observedAt:at(observed)}});
 const sample=x=>({resorts:[{id:'heavenly',observedAt:x.lift.observedAt,lift:x.lift,officialNotice:x.officialNotice,relay:{ok:false}}]});
 const first=await read(0,1,'Open');await recordResortData(env,sample(first),cfg);
 let calls=0;
 const stale=await read(-60,10,'Closed'),fresh=await read(11,12,'Open');
 const r=await runMonitor(env,async()=>({roads:[]}),async()=>sample(stale),async id=>{assert.equal(id,'heavenly');calls++;return fresh});
 assert.equal(calls,1);assert.equal(r.resorts.sourceChecks.heavenly.state,'report-read');assert.equal(r.resorts.sourceChecks.heavenly.rollback.state,'recovered');assert.equal(r.resorts.sourceChecks.heavenly.rollback.firstIssuedAt,at(-60));
 assert.equal(r.resorts.sourceChecks.heavenly.rollback.previousIssuedAt,at(0));assert.equal(r.resorts.sourceChecks.heavenly.rollback.returnedIssuedAt,at(11));
 assert.equal(r.resorts.operationsSourceChecks.heavenly.officialNotice.checkedAt,at(12));assert.match(r.resorts.operationsSourceChecks.heavenly.officialNotice.text,/Open/);
 const row=DB.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly'").get();
 assert.equal(JSON.parse(row.report).issuedAt,at(11));assert.equal(JSON.parse(row.report).lifts[0].status,'Open');
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 const publicStatus=await (await monitorAPI(new Request('https://test/api/monitor/latest'),env,async()=>({roads:[]}))).json();
 assert.deepEqual(publicStatus.lastRun.resortSourceChecks.heavenly.rollback,r.resorts.sourceChecks.heavenly.rollback);
 assert.equal(resortRollbackReceipt({state:'recovered',firstIssuedAt:'bad'}),null);
 DB.sql.close();
});
test('background revalidation rejects an older, conflicting, reused or wrongly scoped receipt without writing an alert',async()=>{
 const base=Date.now()-120000,at=m=>new Date(base+m*1000).toISOString(),source='https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
 const read=async(issue,observed,status)=>refreshLegacyVailOperation('heavenly',async()=>({text:'FR.TerrainStatusFeed = '+JSON.stringify({IsSuccessful:true,ResortId:7,Date:at(issue),Lifts:[{Id:1,Name:'Chair',Status:status}]})+';',observedAt:at(observed)}));
 const sample=x=>({resorts:[{id:'heavenly',observedAt:x.lift.observedAt,lift:x.lift,relay:{ok:false}}]});
 for(const [next,state] of [[await read(-2,12,'Closed'),'still-older'],[await read(0,12,'Closed'),'same-issue-dispute'],[await read(1,10,'Closed'),'unverified'],[{...await read(1,12,'Closed'),source:'https://wrong.invalid/'},'unverified'],[null,'unverified']]){
  const DB=database();await recordResortData({DB},sample(await read(0,1,'Open')),cfg);let calls=0;
  const r=await recordResortData({DB},sample(await read(-4,10,'Closed')),cfg,async()=>{calls++;return next});
  assert.equal(calls,1);assert.equal(r.sourceChecks.heavenly.state,state==='same-issue-dispute'?'same-issue-dispute':'older-response');assert.equal(r.sourceChecks.heavenly.rollback.state,state);assert.equal(r.comparisonComplete,false);
  assert.equal(JSON.parse(DB.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly'").get().report).issuedAt,at(0));assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);DB.sql.close();
 }
});

test('a parking street address is not resort-road access; mixed road restrictions remain independently classified',async()=>{
 const notice="Heavenly Conditions - 11:30 AM | PARKING UPDATE: California Base and Boulder parking lots are full. Parking is available at approved street locations, at 1 College Drive (CA), and at 175 Hwy 50 (Douglas County parking garage) with free shuttle service 'til 5 PM.";
 assert.deepEqual(postCategories(notice),['parking']);
 assert.deepEqual(postCategories('Parking lot closed at 175 Hwy 50'),['parking']);
 assert.deepEqual(postCategories('Parking lot full. Northstar Drive remains closed.'),['parking','access']);
 assert.deepEqual(postCategories('Parking lot full. Kirkwood Meadows Drive is closed.'),['parking','access']);
 const DB=database(),env={DB},old=post('old-address',notice);
 old.categories=['parking','access']; // preserve a legacy archived classification.
 await recordResortData(env,result(lift(),[old]),cfg);
 const h=(await resortStatus(env)).resorts.find(r=>r.id==='heavenly');
 assert.equal(h.latestAccess,null);assert.equal(h.latestParking.text,notice);
 assert.ok(h.posts.some(p=>p.text===notice),'retain the original report');
});

test('same issue contradictory legacy lift report retains baseline, exposes dispute, and queues no transition until a newer baseline',async()=>{
 const DB=database(),env={DB},base=Date.now()-180000,at=m=>new Date(base+m*1000).toISOString(),source='https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
 const sample=(issue,seen,status)=>({resorts:[{id:'heavenly',observedAt:at(seen),lift:{ok:true,issuedAt:at(issue),observedAt:at(seen),open:status==='Open'?1:0,total:1,holds:0,lifts:[{id:'1',name:'Chair',status,rawStatus:status}],check:{state:'report-read',checkedAt:at(seen)}},relay:{ok:false}}]});
 await recordResortData(env,sample(0,1,'Open'),cfg);
 const r=await recordResortData(env,sample(0,2,'Closed'),cfg);
 assert.equal(r.changes,0);assert.equal(r.sourceChecks.heavenly.state,'same-issue-dispute');assert.ok(r.failed.includes('heavenly:lifts'));assert.equal(r.comparisonComplete,false);
 const row=()=>DB.sql.prepare("SELECT report,observed FROM road_state WHERE road='resort:heavenly'").get();
 const original=JSON.parse(row().report);assert.equal(row().observed,at(1));assert.equal(original.lifts[0].status,'Open');assert.equal(original.issueDispute.conflictingLifts[0].status,'Closed');
 const publicRow=(await resortStatus(env)).resorts.find(x=>x.id==='heavenly');assert.equal(publicRow.liftStale,true);assert.equal(publicRow.liftRefreshCheck.state,'same-issue-dispute');
 for(const [seen,status] of [[3,'Open'],[4,'Closed']]){
  await recordResortData(env,sample(0,seen,status),cfg);assert.equal(JSON.parse(row().report).issueDispute.conflictingObservedAt,at(2));assert.equal(row().observed,at(1));
 }
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='lift-change'").get().n,0);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox").get().n,0);
 // The detailed named report must see the same known Vail conflict.
 const {withSkiDay}=await import('../worker/ski-day.js');
 const detailed=await withSkiDay(DB,{reports:[{id:'heavenly',source,issuedAt:at(0),observedAt:at(4),lifts:[{id:'1',name:'Chair',status:'Open'}],terrain:null}],retrievedAt:at(4)},base+5000);
 assert.equal(detailed.reports[0].operationDispute.lifts,true);assert.equal(detailed.reports[0].lifts[0].status,'Unknown');
 const recovered=await recordResortData(env,sample(5,6,'Closed'),cfg);assert.equal(recovered.changes,0);assert.equal(JSON.parse(row().report).issueDispute,undefined);assert.equal((await resortStatus(env)).resorts[0].liftStale,false);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='lift-baseline'").get().n,2);assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox").get().n,0);
 await recordResortData(env,sample(7,8,'Open'),cfg);assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox").get().n,1);
 DB.sql.close();
});

test('same-issue terrain-count disagreement also quarantines the combined legacy receipt; a row reorder alone does not',async()=>{
 const {legacyIssueDispute}=await import('../worker/resorts.js'),base=Date.now()-60000,at=n=>new Date(base+n*1000).toISOString();
 const prev={issuedAt:at(0),lifts:[{id:'1',name:'A',status:'Open'},{id:'2',name:'B',status:'Closed'}],terrain:{open:1,total:2}};
 assert.equal(legacyIssueDispute(prev,{...prev,lifts:[...prev.lifts].reverse()},at(1),at(2)),null);
 const d=legacyIssueDispute(prev,{...prev,terrain:{open:0,total:2}},at(1),at(2));
 assert.equal(d.lifts,false);assert.equal(d.terrain,true);assert.deepEqual(d.conflictingTerrain,{open:0,total:2});
 assert.equal(legacyIssueDispute(prev,{...prev,terrain:null},at(1),at(2)),null);
});

import {RESORTS as CATEGORY_CONFIG,resortRelayObservedAt,resortCategorySourceCheck,mergeResortCategoryReports,resortCategoryReceipts,selectResortCategory} from '../worker/resorts.js';
const catAt=(m=0)=>new Date(Date.UTC(2027,0,1,17,m)).toISOString();
const catSource=CATEGORY_CONFIG.kirkwood.relaySource+'2027-January.txt';
const catPost=(text,kind,issue,checked,id='fixture')=>({messageId:id,eventId:id,publishedAt:issue,observedAt:checked,text,source:catSource,sourceLabel:'Marc Merlin conditions relay',categories:[kind]});
async function catFeed(posts,check,source=catSource,state='report-read'){
 const receipt=await resortCategoryReceipts(posts,check),[latestAccess,latestParking]=await Promise.all(['access','parking'].map(kind=>selectResortCategory(posts,kind,receipt,check)));
 return {id:'kirkwood',posts,latestAccess,latestParking,categorySourceCheck:{source,checkedAt:check,state},relay:state==='report-read'?{source,observedAt:check,latestPublishedAt:posts[0]?.publishedAt||null}:null};
}
test('operations relay keeps its exact independent observed time through source, category and archive; older checks never rewrite the accepted source',async()=>{
 const now=new Date(catAt(4)),reader=async u=>{if(u===CATEGORY_CONFIG.kirkwood.liftSource)return {text:fixture('kirkwood'),observedAt:catAt(4)};throw Error('fixture only')};
 const body='From test Fri Jan 1 09:00:00 2027\nDate: Fri, 1 Jan 2027 09:00:00 -0800\nMessage-ID: <receipt@fixture.invalid>\n\nKirkwood Meadows Drive is closed.\n';
 const get=async checked=>(await fetchResortData(async()=>{throw Error('fixture only')},now,reader,null,async u=>{if(u===catSource)return {text:body,observedAt:checked};throw Error('fixture only')})).resorts.find(r=>r.id==='kirkwood');
 const r=await get(catAt(5));assert.equal(r.relay.ok,true);assert.equal(r.observedAt,catAt(4));assert.equal(r.lift.observedAt,catAt(4));assert.equal(resortRelayObservedAt(r),catAt(5));assert.equal(resortCategorySourceCheck(r).checkedAt,catAt(5));
 const DB=database();await recordResortData({DB},{resorts:[r]},cfg);
 const saved=await resortStatus({DB}),k=saved.resorts.find(x=>x.id==='kirkwood');
 assert.equal(k.relay.observedAt,catAt(5));assert.equal(k.latestAccess.categoryObservedAt,catAt(5));assert.equal(k.posts[0].observedAt,catAt(5));
 const older=await get(catAt(3)),summary=await recordResortData({DB},{resorts:[older]},cfg);
 assert.ok(summary.failed.includes('kirkwood:operations'));assert.equal((await resortStatus({DB})).resorts.find(x=>x.id==='kirkwood').relay.observedAt,catAt(5));
});
test('foreground category merge independently accepts newer access, preserves archived parking and exact closure clearance',async()=>{
 const prior=await catFeed([catPost('Kirkwood Meadows Drive is closed.','access',catAt(0),catAt(2),'road'),catPost('All parking lots are full.','parking',catAt(0),catAt(2),'parking')],catAt(2));
 const fresh=await catFeed([catPost('Kirkwood Meadows Drive is open.','access',catAt(3),catAt(4),'road-open')],catAt(4));
 const r=await mergeResortCategoryReports(prior,fresh,Date.parse(catAt(5)));
 assert.equal(r.latestAccess.text,'Kirkwood Meadows Drive is open.');assert.equal(r.latestAccess.categoryObservedAt,catAt(4));assert.equal(r.latestAccess.earlierCategoryRestriction,undefined);
 assert.equal(r.latestParking.text,'All parking lots are full.');assert.equal(r.latestParking.categoryObservedAt,null);assert.equal(r.latestParking.previousRelayCheckedAt,catAt(2));assert.equal(r.latestParking.retainedFromPreviousRead,true);
 assert.equal(r.posts.find(p=>p.eventId==='road').observedAt,catAt(2));assert.equal(r.posts.length,3);
 const unrelated=await catFeed([catPost('Highway 88 is open.','access',catAt(3),catAt(4),'highway')],catAt(4));
 const withheld=await mergeResortCategoryReports(prior,unrelated,Date.parse(catAt(5)));
 assert.equal(withheld.latestAccess.earlierCategoryRestriction.text,'Kirkwood Meadows Drive is closed.');
});
test('same-issue category conflict remains restrictive after a repeated single copy; failed and older reads do not manufacture current status',async()=>{
 const prior=await catFeed([catPost('Kirkwood Meadows Drive is open.','access',catAt(0),catAt(2),'one')],catAt(2));
 const changed=await catFeed([catPost('Kirkwood Meadows Drive is closed.','access',catAt(0),catAt(4),'two')],catAt(4));
 const now=Date.parse(catAt(5)),disputed=await mergeResortCategoryReports(prior,changed,now);
 assert.equal(disputed.latestAccess.text,'Kirkwood Meadows Drive is closed.');assert.equal(disputed.latestAccess.categoryDisputed,true);assert.equal(disputed.latestAccess.categoryObservedAt,null);
 const repeated=await mergeResortCategoryReports(disputed,await catFeed([catPost('Kirkwood Meadows Drive is open.','access',catAt(0),catAt(5),'three')],catAt(5)),now);
 assert.equal(repeated.latestAccess.categoryDisputed,true);assert.equal(repeated.latestAccess.text,'Kirkwood Meadows Drive is closed.');
 const denied=await mergeResortCategoryReports(prior,await catFeed([],catAt(4),catSource,'source-unavailable'),now);
 assert.equal(denied.latestAccess.categoryObservedAt,null);assert.equal(denied.latestAccess.previousRelayCheckedAt,catAt(2));assert.equal(denied.relay.observedAt,catAt(2));
 const old=await mergeResortCategoryReports(prior,await catFeed([catPost('Kirkwood Meadows Drive is closed.','access',catAt(0),catAt(1))],catAt(1)),now);
 assert.equal(old.latestAccess.categoryObservedAt,catAt(2));assert.equal(old.latestAccess.text,prior.latestAccess.text);
 const wrong=await mergeResortCategoryReports(prior,await catFeed([],catAt(4),'https://example.test/unrelated'),now);
 assert.equal(wrong.latestAccess.categoryObservedAt,catAt(2));
});
test('scheduled category-source failure preserves historical post but withholds a current receipt on a fresh public/archive read',async()=>{
 const DB=database(),old=catAt(2),check=catAt(4);
 const p=catPost('Kirkwood Meadows Drive is closed.','access',catAt(0),old);
 await recordResortData({DB},{resorts:[{id:'kirkwood',observedAt:old,lift:{ok:false},relay:{ok:true,source:catSource,posts:[p],observedAt:old}}]},cfg);
 const summary=await recordResortData({DB},{resorts:[{id:'kirkwood',observedAt:check,lift:{ok:false},relay:{ok:false,check:{state:'source-unavailable',source:catSource,checkedAt:check,httpStatus:403}}}]},cfg);
 await DB.prepare("INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)").bind('category-failed',old,check,'partial',JSON.stringify({resorts:summary})).run();
 const row=(await resortStatus({DB})).resorts.find(x=>x.id==='kirkwood');
 assert.equal(row.categorySourceCheck.state,'source-unavailable');assert.equal(row.categorySourceCheck.checkedAt,check);assert.equal(row.latestAccess.text,p.text);assert.equal(row.latestAccess.categoryObservedAt,null);assert.equal(row.latestAccess.previousRelayCheckedAt,old);
 const ui=page({now:catAt(5)});await ui.settle();
 assert.match(ui.run('categoryReport('+JSON.stringify(row)+',"access")'),/LAST KNOWN POST.*CURRENT STATUS UNVERIFIED.*Prior check/s);
 const expired={latestAccess:{...p,categoryObservedAt:old}};
 const stale=page({now:catAt(20)});await stale.settle();
 assert.match(stale.run('categoryReport('+JSON.stringify(expired)+',"access")'),/CURRENT STATUS UNVERIFIED/);
});

test('contradictory publisher labels cannot create a lift alert or complete comparison on either side of a recovery',async()=>{
 const DB=database(),env={DB},base=Date.now()-180000,at=m=>new Date(base+m*60000).toISOString();
 const make=(m,disputed)=>{const l={...lift(),issuedAt:at(m),observedAt:at(m),check:{state:'report-read',checkedAt:at(m)}};l.lifts[0]={...l.lifts[0],status:disputed?'Unknown':'Open',rawStatus:disputed?'Conflicting official labels: Open / Delayed':'Open',...(disputed?{sourceConflict:true}:{})};return {resorts:[{...result(l).resorts[0],id:'palisades',observedAt:at(m)}]}};
 const settings={...cfg,resorts:'["palisades"]'};
 await recordResortData(env,make(0,false),settings);
 const incident=await recordResortData(env,make(1,true),settings);
 assert.equal(incident.changes,0);assert.equal(incident.comparisonComplete,false);assert.ok(incident.failed.includes('palisades:lifts'));assert.equal(incident.sourceChecks.palisades.state,'report-invalid');
 const recovery=await recordResortData(env,make(2,false),settings);assert.equal(recovery.changes,0);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 const events=DB.sql.prepare("SELECT * FROM road_events WHERE kind='lift-change'").all();for(const event of events)assert.deepEqual(selectedLiftChanges(event,'all'),[]);
});
