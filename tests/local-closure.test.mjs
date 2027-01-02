// A closed connector, ramp or lane is named, so an alert never reads as if the highway itself were closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {database,ownerAllHours} from './database.mjs';
import {page,pageSource,checkpoints} from './page-harness.mjs';
import * as scope from '../worker/road-scope.js';
import {runMonitor,archiveHistory} from '../worker/monitor.js';
import {flushOutbox,subscriberPayload} from '../worker/delivery.js';
import {eventDecision} from '../worker/subscriptions.js';
import {runPushCycle,pushAPI,pushChange,pushSnapshot} from '../worker/push.js';
const {scopedRoadReport,routeStatus}=scope;
// Notices archived from the live Caltrans I-80 report on December 24, 2026.
const trucks='All westbound trucks are required to stop at the brake check area 0.5 mi west of Nyack (Placer Co) - To reduced the risk of brake fires';
const connector='The westbound connector to westbound SR 20 (Nevada Co) is closed - Due to a traffic collision - Motorists are advised to use an alternate route';
const lane='Westbound traffic is reduced to 1 lane at the Jct of SR 20 (Nevada Co) - Due to a traffic collision';
const reopened='The westbound connector to westbound SR 20 (Nevada Co) is reopened at 1108 hrs on 12/24/26',laneBack='Westbound traffic is no longer reduced to 1 lane at the Jct of SR 20 (Nevada Co) at 1108 hrs on 12/24/26';
// The rest is made up. A start time is written the way the archived reopening writes its time.
const timed=(notice,time='1019 hrs on 12/24/26')=>notice.replace(' - Due',' at '+time+' - Due');
const chains='Chains are required on all vehicles except 4-wheel-drive vehicles with snow tires on all 4 wheels from Kingvale to Truckee (Nevada Co)';
const mainline='Is closed from Colfax (Placer Co) to the Nevada State Line - Due to snow',clear='No traffic restrictions are reported for this area.';
const closedWords='westbound SR 20 connector closed',laneWords='westbound I-80 reduced to one lane';
const phrases=[
 ['connector and lane',[connector,lane],closedWords+', '+laneWords],
 ['the archived report',[connector,lane,trucks],closedWords+', '+laneWords+', truck restrictions'],
 ['connector and lane with start times',[timed(connector),timed(lane)],closedWords+', '+laneWords],
 ['connector alone',[connector],closedWords],
 ['connector and chains',[connector,chains],'chain controls, '+closedWords],
 ['connector and held traffic',[connector,'Eastbound traffic is being held at Nyack (Placer Co)'],'traffic held, '+closedWords],
 ['connector and a notice the phrase cannot name',[connector,'There is a high wind advisory in effect from Truckee (Nevada Co) to the Nevada State Line'],closedWords+', other notices'],
 ['lane reduction in the other direction',[connector,'Eastbound traffic is reduced to 1 lane at Nyack (Placer Co)'],closedWords+', eastbound I-80 reduced to one lane'],
 ['connector to another direction',['The westbound connector to southbound SR 89 (Nevada Co) is closed'],'westbound connector to southbound SR 89 closed'],
 ['direction given by the heading',['**For Westbound Traffic:','The connector to SR 20 (Nevada Co) is closed','Traffic is reduced to 1 lane at the Jct of SR 20 (Nevada Co)'],closedWords+', '+laneWords],
 ['no direction or lane stated',['The connector to SR 20 (Nevada Co) is closed'],'connector to SR 20 closed'],
 ['ramp',['The eastbound off-ramp at Kingvale is closed'],'eastbound off-ramp at Kingvale closed'],
 ['generic words in lower case, names as written',[chains,'Ramps are closed at Nyack','Gold Run rest area is closed'],'chain controls, ramps closed at Nyack, Gold Run rest area closed'],
 ['lane reduction over a stretch',[connector,'Westbound traffic is reduced to 1 lane from 2.3 mi east of Gold Run to Baxter (Placer Co)'],closedWords+', '+laneWords],
 ['lane work with hours',[connector,'Westbound traffic is reduced to 1 lane at Nyack (Placer Co) from 0900 hrs to 1500 hrs'],closedWords+', other notices'],
 ['one lane on the connector, not the highway',['The westbound off-ramp at Kingvale is closed','The westbound connector to SR 20 is reduced to 1 lane'],'westbound off-ramp at Kingvale closed, other notices'],
 ['on and off ramps with slashes',['The eastbound/westbound on/off ramps at Kingvale are closed'],'eastbound/westbound on/off ramps at Kingvale closed'],
 ['both directions',['The eastbound and westbound ramps at Kingvale are closed'],'eastbound and westbound ramps at Kingvale closed'],
 ['names that share one noun',['The Donner Summit and Gold Run rest areas are closed'],'Donner Summit and Gold Run rest areas closed'],
 ['routes that share one noun',['The SR 89 and SR 267 ramps are closed'],'SR 89 and SR 267 ramps closed'],
 ['two places in one sentence',['The westbound connector to SR 20 and the off-ramp at Kingvale are closed'],'westbound connector to SR 20 and the off-ramp at Kingvale closed'],
 ['numbered lanes in a list',['The number 1 and 2 lanes are closed at Baxter'],'number 1 and 2 lanes closed at Baxter'],
 ['numbered lanes',['The 2 right lanes are closed at Baxter'],'2 right lanes closed at Baxter'],
 ['rest area',['The Donner Summit rest area is closed until further notice'],'Donner Summit rest area closed'],
 ['expected reopening',[connector+' - Expected to be reopened at 1800 hrs on 12/24/26'],closedWords],
 ['many facilities',[connector,'The eastbound off-ramp at Kingvale is closed','The eastbound on-ramp at Soda Springs is closed','The Donner Summit rest area is closed'],closedWords+', eastbound off-ramp at Kingvale closed, 2 more local closures'],
 ['reopening',[reopened,laneBack],'westbound SR 20 connector reopened, westbound I-80 no longer reduced to one lane'],
 ['reopening while the lane stays reduced',[reopened,lane],laneWords+', westbound SR 20 connector reopened'],
 ['reopening beside chains',[reopened,chains],'chain controls, westbound SR 20 connector reopened'],
];
// Anything not fully understood keeps the general word.
const general=[
 [mainline],[connector,mainline],[mainline,reopened],['Eastbound traffic is closed at Applegate (Placer Co)'],['The highway is closed at the connector to SR 20 (Nevada Co)'],
 ['The westbound connector to SR 20 is closed and westbound I 80 is closed at Nyack'],['All lanes are closed at Truckee (Nevada Co)'],
 [connector,'Is closed from the Jct of US 395 (Mono Co) to the Jct of SR 4 /Monitor Pass/ (Alpine Co) - For the Winter'],
 [reopened,'I 80 is reopened from Colfax to the Nevada State Line at 1108 hrs on 12/24/26'],
 ['The westbound connector to SR 20 is closed to trucks'],['The westbound connector to SR 20 will be closed at 2200 hrs on 12/26/26'],
 ['The westbound off-ramp at Kingvale is closed from 2300 hrs each night to 0500 hrs each morning'],['The westbound off-ramp at Kingvale is closed at 2200 hrs each night'],
 ['The westbound connector to SR 20 is open but the off-ramp at Kingvale is closed'],['The westbound connector to SR 20 is closed and traffic is reduced to 1 lane at Nyack'],
 [lane],[trucks],[chains],[clear],[''],
];
// The road and a ramp can share one sentence. That is a closed road.
const shared=['All lanes and ramps are closed at Truckee (Nevada Co)','Westbound I 80 and the connector to SR 20 are closed at Nyack (Placer Co)','I 80 & all ramps are closed at Truckee','The highway and ramps are closed at Kingvale','All lanes, including ramps, are closed at Truckee','Donner Summit and the Kingvale ramps are closed','I 80 and westbound ramps are closed at Nyack','The eastbound lanes and Kingvale ramps are closed'];
for(const [name,lines,want] of phrases)test('names what is closed: '+name,()=>assert.equal(scope.localRoadPhrase(lines.join('\n'),'I-80'),want));
test('a mainline closure, or wording that is not understood, gets no phrase',()=>{for(const lines of general)assert.equal(scope.localRoadPhrase(lines.join('\n'),'I-80'),'',lines.join(' | '));assert.equal(scope.localRoadPhrase(undefined,'I-80'),'');assert.equal(scope.localRoadPhrase(null,'I-80'),'')});
test('a named place that shares its noun is not a closed highway',()=>{for(const line of ['The Donner Summit and Gold Run rest areas are closed','The SR 89 and SR 267 ramps are closed','Traffic held at Nyack and ramps closed at Kingvale','The shoulder and right lane are closed at Baxter'])assert.equal(routeStatus(line),'advisory',line)});
test('the wording always fits an email subject, which the relay limits to 998 characters on one line',()=>{
 for(const line of ['The westbound off-ramp is closed at '+'Emigrant Gap '.repeat(80),'The '+'long'.repeat(300)+' ramp is closed'])assert.equal(scope.localRoadPhrase(line,'I-80'),'');
 assert.equal(scope.localRoadPhrase('The westbound off-ramp at\r\tKingvale is closed','I-80'),'westbound off-ramp at Kingvale closed');
 const all=['East','West','North','South'].flatMap(d=>[1,2].flatMap(n=>[d+'bound traffic is reduced to '+n+' lanes',d+'bound traffic is no longer reduced to '+n+' lanes'])).concat(Array.from({length:9},(_,i)=>'The eastbound off-ramp '+i+' to Donner Pass Rd is closed at Soda Springs')).join('\n');
 assert.ok(scope.roadSubject({old_status:'closure',new_status:'clear',old_report:all,report:clear},'US-50').length<700);assert.ok(scope.roadSubject({old_status:'clear',new_status:'advisory',old_report:clear,report:all},'US-50').length<700);
});
test('a rewording is never picked for an email, also not in a settings preview',()=>{const road={road:'80',time:new Date().toISOString()},p={roads:['80'],resorts:{}};assert.equal(eventDecision(p,{...road,kind:'change'}).selected,true);assert.equal(eventDecision(p,{...road,kind:'rewording'}).selected,false)});
test('a highway that shares its closure with a ramp stays closed',()=>{for(const line of shared){assert.equal(routeStatus(line),'closure',line);assert.equal(scope.localRoadPhrase(line,'I-80'),'',line)}});
test('the road card gives the same answer as the alerts',()=>{
 const p=page(),pageSays=(text,status)=>p.run('localRoadPhrase('+JSON.stringify(text)+',"I-80",'+JSON.stringify(status)+')');
 for(const lines of [...phrases.map(x=>x[1]),...general,...shared.map(x=>[x])]){const text=lines.join('\n');assert.equal(pageSays(text,routeStatus(text)),scope.localRoadPhrase(text,'I-80'),text)}
 assert.equal(p.run('localRoadPhrase.toString()'),scope.localRoadPhrase.toString().replace('=routeStatus(report)',''),'The page and the worker hold the same rule');
 const worker=readFileSync('worker/road-scope.js','utf8');for(const name of ['localFacility','numberedLane','roadItself','localSubject'])assert.ok(pageSource.includes(worker.match(new RegExp('^const '+name+'=.*$','m'))[0]),name+' is the same in both');
 assert.doesNotMatch(pageSource,/\(\?<[=!]/,'Older Safari versions cannot load a page that uses lookbehind');
});
test('beside a real closure, a connector neither sets the direction on the card nor hides the closure',()=>{
 const p=page(),card=(...lines)=>JSON.parse(p.run('JSON.stringify((r=>({label:roadStatusLabel(r),lines:routeNoticeSummary(r).lines}))('+JSON.stringify({id:'80',status:'closure',report:lines.join('\n')})+'))'));
 assert.equal(card(connector,mainline).label,'Closure reported','Both directions are closed, not only westbound');assert.equal(card(connector,'Eastbound traffic is closed at Applegate (Placer Co)').label,'Eastbound closure');
 assert.match(card(connector,'The westbound off-ramp at Kingvale is closed',mainline).lines[0],/^Closed from Colfax/);
 const chained=JSON.parse(p.run('JSON.stringify(routeNoticeSummary('+JSON.stringify({id:'80',status:'chains',report:[trucks,connector,'The westbound off-ramp at Kingvale is closed',chains].join('\n')})+').lines)'));assert.match(chained[0],/^Chains required/);assert.match(chained[1],/connector/);
});

const heading='[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA]\n';
const refuse=async()=>{throw Error('A replay must not send anything')};
const key=Buffer.alloc(32,7).toString('base64url');
// Runs each report through the recorder, the email text, the push check and the page. No sender is configured and any network call fails the test.
async function replay(steps){
 const network=globalThis.fetch,DB=database(),pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),b64=v=>Buffer.from(v).toString('base64url');
 const env={DB,PUSH_VAPID_PUBLIC:b64(await crypto.subtle.exportKey('raw',pair.publicKey)),PUSH_VAPID_PRIVATE:JSON.stringify(await crypto.subtle.exportKey('jwk',pair.privateKey))};
 const receiver=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),p256dh=b64(await crypto.subtle.exportKey('raw',receiver.publicKey));
 const preferences=ownerAllHours(DB),target=verbosity=>({email:'reader@example.test',preferences:{...preferences,verbosity}}),app=page({now:new Date().toISOString(),chains:checkpoints(new Date().toISOString())}),shown=[];
 DB.sql.prepare("INSERT INTO subscribers(id,email,enabled,preferences,cursor,created,updated) VALUES(?,?,1,?,0,?,?)").run('person-'+'1'.repeat(64),'reader@example.test',JSON.stringify(preferences),'2026-12-01T18:00:00.000Z','2026-12-01T18:00:00.000Z'); // subscribed before email became premium
 globalThis.fetch=refuse;
 try{
  const saved=await pushAPI(new Request('https://site.test/api/push/subscribe',{method:'POST',headers:{'X-Tahoe-Push-Key':key},body:JSON.stringify({subscription:{endpoint:'https://web.push.apple.com/replay',keys:{p256dh,auth:b64(Buffer.alloc(16,1))}},watches:[{kind:'road',road:'80',mode:'any'}]})}),env);assert.equal(saved.status,200);
  let now=Date.now();
  for(const body of steps){
   const scoped=typeof body==='string'?scopedRoadReport('80',heading+body):body,road={id:'80',status:scoped.status,report:scoped.report,source:'https://roads.dot.ca.gov/?roadnumber=80',fetchedAt:new Date().toISOString()},pushed=[],before=DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n;
   DB.sql.exec("UPDATE monitor_runs SET started='2026-01-01T00:00:00Z'");assert.equal((await runMonitor(env,async()=>({roads:[road]}))).state,'ok');
   now+=300001;await runPushCycle(env,async()=>[{road:'80',status:road.status,report:road.report,observed:new Date(now).toISOString()}],now,async(_,sub,payload)=>{pushed.push(payload.body);return {state:'accepted'}},true);
   const event=DB.sql.prepare('SELECT * FROM road_events ORDER BY rowid DESC LIMIT 1').get(),queued=DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n-before,mail=verbosity=>subscriberPayload({ALERT_FROM_EMAIL:'from@example.test'},event,target(verbosity));
   await app.settle();app.run('state.roads=state.roads.map(r=>r.id==="80"?'+JSON.stringify(road)+':{...r,status:"clear",report:"",fetchedAt:"'+road.fetchedAt+'"});renderRoads();globalThis.detail="";modal=(title,html)=>{detail=html};roadDetail("80")');
   const pill=html=>html.match(/<span class="pill[^>]*>([^<]*)<\/span>/)[1],tile=app.elements.get('routeCards').innerHTML.split('<button').find(x=>x.includes('data-road="80"'));
   shown.push({kind:event.kind,queued,pushed,subject:mail('standard').subject.replace('[Ridgepop] ',''),statusLine:mail('full').text.match(/^Status: (.*)$/m)?.[1],brief:mail('brief').text.split('\n')[0],card:tile&&pill(tile),detail:pill(app.run('detail')),tile});
  }
  assert.equal((await flushOutbox(env)).state,'not_configured');assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox WHERE attempts>0').get().n,0);
  return {shown,DB,env};
 }finally{globalThis.fetch=network}
}
test('offline replay: subject, status line, push and card name the connector and never call I-80 closed',async()=>{
 const {shown}=await replay([clear,connector+'\n'+lane,connector+'\n'+chains,reopened+'\n'+laneBack,clear,mainline]);
 assert.deepEqual(shown.map(s=>s.subject),['I-80 · no restrictions (was unknown)','I-80 · '+closedWords+', '+laneWords+' (was no restrictions)','I-80 · chain controls, '+closedWords+' (was advisory)','I-80 · westbound SR 20 connector reopened, westbound I-80 no longer reduced to one lane (was chain controls)','I-80 · no restrictions (was report updated)','I-80 · closure reported (was no restrictions)']);
 for(const s of shown.slice(1)){assert.deepEqual(s.pushed,[s.subject]);assert.equal('I-80 · '+s.statusLine,s.subject);assert.equal(s.brief,'[Ridgepop] '+s.subject);assert.equal(s.queued,2,'The owner and one subscriber')}
 assert.deepEqual(shown.slice(1).map(s=>s.card),['Westbound SR 20 connector closed, westbound I-80 reduced to one lane','Chain controls, westbound SR 20 connector closed','Westbound SR 20 connector reopened, westbound I-80 no longer reduced to one lane','No restrictions','Closure reported']);
 assert.deepEqual(shown.map(s=>s.detail),shown.map(s=>s.card));assert.match(shown[2].tile,/Chains required except 4WD/,'The chain notice stays on the card');
 for(const s of shown.slice(0,5))assert.doesNotMatch([s.subject,s.card,...s.pushed].join(' '),/closure reported|I-80 closed|I-80 reopened/i);
});
test('offline replay: the notice simply disappearing says what ended, not that the highway reopened',async()=>{
 const {shown}=await replay([connector+'\n'+lane,clear]);assert.equal(shown[1].subject,'I-80 · no restrictions (was '+closedWords+', '+laneWords+')');assert.deepEqual(shown[1].pushed,[shown[1].subject]);
});
test('offline replay: a report that was already an advisory still names the connector',async()=>{
 const {shown}=await replay([trucks,[connector,lane,trucks].join('\n'),[reopened,trucks].join('\n')]);
 assert.equal(shown[1].subject,'I-80 · Report updated: '+closedWords+', '+laneWords+', truck restrictions');assert.deepEqual(shown[1].pushed,['I-80 · report updated: '+closedWords+', '+laneWords+', truck restrictions']);
 assert.equal(shown[2].subject,'I-80 · Report updated: westbound SR 20 connector reopened, truck restrictions');assert.equal(shown[2].card,'Westbound SR 20 connector reopened, truck restrictions');
});
test('offline replay: the Sacramento connector stays out of the I-80 and US-50 wording',async()=>{
 const far='The westbound connector to southbound SR 99 /in Sacramento/ (Sacramento Co)\nis closed from 2300 hrs each night to 0500 hrs each morning Sunday thru Thursday thru 12/24/26 - Due to construction';
 const {shown}=await replay([clear,far+'\n'+chains]);assert.equal(shown[1].subject,'I-80 · chain controls (was no restrictions)');assert.deepEqual(shown[1].pushed,[shown[1].subject]);assert.equal(shown[1].card,'Chain controls');
 for(const report of [far+'\n'+chains,far.split('\n')[1]+'\n'+chains]){const r=scopedRoadReport('50',report);assert.equal(r.status,'chains');assert.equal(scope.localRoadPhrase(r.report,'US-50'),'')}
});

test('offline replay: a dropped or reworded start time is kept in history but not sent again',async()=>{
 const start=timed(connector)+'\n'+timed(lane),{shown,DB,env}=await replay([clear,start,start.replaceAll(' at 1019 hrs',' as of 1019 hrs'),connector+'\n'+lane,connector+'\n'+lane]);
 assert.deepEqual(shown.map(s=>s.queued),[0,2,0,0,0]);assert.deepEqual(shown.map(s=>s.pushed.length),[0,1,0,0,0]);
 const rows=DB.sql.prepare('SELECT kind,report,old_report FROM road_events ORDER BY rowid').all();assert.deepEqual(rows.map(r=>r.kind),['baseline','change','rewording','rewording']);
 assert.match(rows[3].old_report,/as of 1019 hrs/);assert.doesNotMatch(rows[3].report,/1019/);assert.equal(DB.sql.prepare("SELECT report FROM road_state WHERE road='80'").get().report,connector+'\n'+lane,'The road card shows the current text');
 const history=await archiveHistory(env,new URL('https://site.test/api/monitor/history?road=80'));assert.equal(history.events.length,4);
});
test('offline replay: removal of an archived duplicate named range does not send email or push',async()=>{
 const notice='Chains are required from Truckee to Gold Run';
 const changed='Chains are required from Truckee to Nyack';
 // Archive the shape written by the previous parser before the correction.
 const {shown,DB}=await replay([{status:'chains',report:notice+'\n'+notice},{status:'chains',report:notice},{status:'chains',report:changed}]);
 assert.deepEqual(shown.map(s=>s.queued),[0,0,2]);
 assert.deepEqual(shown.map(s=>s.pushed.length),[0,0,1]);
 const rows=DB.sql.prepare('SELECT kind,report FROM road_events ORDER BY rowid').all();
 assert.deepEqual(rows.map(r=>r.kind),['baseline','rewording','change']);
 assert.equal(rows[1].report,notice);
 assert.equal(DB.sql.prepare("SELECT report FROM road_state WHERE road='80'").get().report,changed);
});
test('a real change in time, lanes, place, direction or severity still alerts',async()=>{
 const later='2359 hrs on 12/31/99',from=timed(connector)+'\n'+timed(lane),until=connector+' - Expected to be reopened at 1800 hrs on 12/24/26';
 for(const [name,before,after] of [
  ['another start time',from,from.replaceAll('1019 hrs','1130 hrs')],['closed again since the last check',connector,timed(connector,later)],['a start time still ahead at the last check',timed(connector,later),connector],['another day',from,from.replaceAll('12/24/26','12/25/26')],
  ['lanes',from,(connector+'\n'+lane).replace('1 lane','2 lanes')],['place',from,(connector+'\n'+lane).replace('at the Jct of SR 20','at Nyack')],['direction',from,(connector+'\n'+lane).replace('Westbound traffic','Eastbound traffic')],
  ['severity',from,connector+'\n'+lane+'\n'+mainline],['a notice dropped with its time',from,connector],['reopening time moved',until,until.replace('1800','2100')],['reopening time withdrawn',until,connector],
  ['nightly hours','The westbound off-ramp at Kingvale is closed from 2300 hrs to 0500 hrs','The westbound off-ramp at Kingvale is closed from 2100 hrs to 0500 hrs'],
  ['planned closure now without a time','The westbound connector to SR 20 will be closed at 2200 hrs on 12/26/26','The westbound connector to SR 20 will be closed'],
 ]){const {shown}=await replay([before,after]);assert.equal(shown[1].kind,'change',name);assert.equal(shown[1].queued,2,name);assert.equal(shown[1].pushed.length,1,name)}
});
test('offline replay: a start time that was already past at the last check is not news when it is added or comes back',async()=>{
 const {shown}=await replay([clear,connector,timed(connector),connector,timed(connector)]);assert.deepEqual(shown.map(s=>s.queued),[0,2,0,0,0]);assert.deepEqual(shown.map(s=>s.pushed.length),[0,1,0,0,0]);
});
test('start times are compared with the previous check in Pacific time',()=>{
 const same=(before,after,observed)=>scope.sameRoadReport(before,after,observed),at=timed(connector);
 assert.equal(same(connector,at,'2026-12-24T18:20:00Z'),true,'10:20 AM PT is after 1019 hrs');assert.equal(same(connector,at,'2026-12-24T18:18:00Z'),false,'10:18 AM PT is before it');assert.equal(same(at,connector,'2026-12-24T18:18:00Z'),false);
 assert.equal(same(at,connector,undefined),false,'Without a previous check nothing is assumed');assert.equal(same(at,at.replace('1019 hrs','1019  hrs'),undefined),true);
 const own=connector.replace(' - Due',' - Effective 1019 hrs on 12/24/26 - Due');assert.equal(same(own,connector,'2026-12-24T20:00:00Z'),true,'A time in its own segment can go too');assert.equal(same(own,own.replace('1019','1130'),'2026-12-24T20:00:00Z'),false);
 assert.equal(same(at,timed(connector,'1020 hrs on 12/24/26'),'2026-12-24T20:00:00Z'),false,'Another time is a change');assert.equal(same(timed(connector,'919 hrs on 1/5/27'),connector,'2027-01-05T17:20:00Z'),true);
});
test('push baselines saved before this change do not alert again on the same report',()=>{
 const report=[timed(connector),timed(lane),trucks].join('\n'),watch={kind:'road',road:'80',mode:'any'},now=Date.parse('2026-12-24T19:00:00Z'),next=pushSnapshot(watch,{roads:[{road:'80',status:'advisory',report,observed:new Date(now).toISOString()}]},now);
 assert.equal(pushChange(watch,{report:report.replace(/\s+/g,' '),status:'advisory'},next),null);
});
test('offline replay: a second closure is told even when the start time was dropped in between',async()=>{
 const again=timed(connector,'1130 hrs on 12/24/26'),{shown}=await replay([clear,timed(connector),connector,again,connector,again]);
 assert.deepEqual(shown.map(s=>s.queued),[0,2,0,2,0,0]);assert.deepEqual(shown.map(s=>s.pushed.length),[0,1,0,1,0,0]);
});
test('a highway closed including, with or plus its ramps is a closed highway',()=>{for(const words of ['including all ramps','with all ramps','plus ramps','as well as the ramps']){const line='Westbound I 80 '+words+' is closed at Nyack (Placer Co)';assert.equal(routeStatus(line),'closure',line);assert.equal(scope.localRoadPhrase(line,'I-80'),'',line)}});
test('every kind of chain requirement counts, and a chain line is never dropped silently',()=>{
 for(const line of ['Chains or traction devices are required on all vehicles from Kingvale to Truckee (Nevada Co)','Chains or traction tires are required from Kingvale to Truckee','Chains or snow tires are required from Kingvale to Truckee','Chains required from Kingvale to Truckee']){assert.equal(routeStatus(line),'chains',line);assert.equal(scope.localRoadPhrase(connector+'\n'+line,'I-80'),'chain controls, '+closedWords,line)}
 assert.equal(scope.localRoadPhrase(connector+'\nChains are recommended from Kingvale to Truckee','I-80'),closedWords+', chain notice');
 for(const line of ['Chains are no longer required from Kingvale to Truckee','Chains are not required at Nyack'])assert.notEqual(routeStatus(line),'chains',line);assert.equal(scope.localRoadPhrase(connector+'\nChains are no longer required from Kingvale to Truckee','I-80'),closedWords);
});
test('on and off ramps and an exit number stay local',()=>{
 for(const [line,want] of [['The eastbound on and off ramps at Kingvale are closed','eastbound on and off ramps at Kingvale closed'],['The westbound off-ramp at Kingvale, exit 171, is closed','westbound off-ramp at Kingvale (exit 171) closed']]){assert.equal(routeStatus(line),'advisory',line);assert.equal(scope.localRoadPhrase(line,'I-80'),want)}
 for(const line of ['The westbound off-ramp at Kingvale, I 80 is closed','I 80, exit 171, and the ramps are closed'])assert.equal(routeStatus(line),'closure',line);
});
test('a connector on its own line is its own notice, not the end of the one before',()=>{
 const r=scopedRoadReport('80',heading+'**For Westbound Traffic:\nTraffic is reduced to 1 lane at the Jct of SR 20 (Nevada Co)\nThe connector to SR 20 (Nevada Co) is closed');assert.equal(r.status,'advisory');assert.equal(scope.localRoadPhrase(r.report,'I-80'),closedWords+', '+laneWords);
 assert.equal(scopedRoadReport('80',heading+'Motorists at Truckee are advised to use\nthe connector to SR 20').report.split('\n').length,1,'A wrapped sentence stays whole');
});
test('a nightly ramp closure does not give a full closure its direction on the card',()=>{
 const p=page(),r={id:'80',status:'closure',report:'The westbound off-ramp at Kingvale is closed from 2300 hrs to 0500 hrs\nIs closed from Colfax to the Nevada State Line'};assert.equal(routeStatus(r.report),'closure');
 assert.equal(p.run('roadStatusLabel('+JSON.stringify(r)+')'),'Closure reported');assert.match(p.run('routeNoticeSummary('+JSON.stringify(r)+').lines[0]'),/^Closed from Colfax/);
});
test('an area line ends the traffic heading',()=>{
 const body='[IN THE NORTHERN CALIFORNIA AREA]\n**For Eastbound Traffic:\nTraffic is reduced to 1 lane at Nyack (Placer Co)\n[IN THE SIERRA NEVADA]\nThe connector to SR 20 (Nevada Co) is closed',want='connector to SR 20 closed, eastbound I-80 reduced to one lane',p=page();
 const scoped=scopedRoadReport('80',body),pageSays=text=>p.run('localRoadPhrase('+JSON.stringify(text)+',"I-80","advisory")');for(const text of [body,scoped.report]){assert.equal(scope.localRoadPhrase(text,'I-80'),want);assert.equal(pageSays(text),want)}
 assert.equal(scopedRoadReport('80',scoped.report).report,scoped.report,'Reading a stored report again changes nothing');assert.equal(scoped.report.startsWith('['),false);
 assert.doesNotMatch(p.run('routeNoticeSummary('+JSON.stringify({id:'80',status:'advisory',report:scoped.report})+').lines.join("|")'),/Eastbound: The connector|\[/);assert.doesNotMatch(p.run('formatRoadReport('+JSON.stringify(scoped.report)+')'),/\[/);
 assert.equal(scope.sameRoadReport(scoped.report.replace('[IN THE SIERRA NEVADA]\n',''),scoped.report),true,'The area line alone is not news');
});
test('a very long line gets no phrase and is read quickly',()=>{
 const long='The westbound connector to SR 20 is closed - '+'Motorists are advised to use caution and '.repeat(370),fastest=Math.min(...[1,2,3].map(()=>{const t=performance.now();routeStatus(long);scope.localRoadPhrase(long,'I-80');return performance.now()-t}));
 assert.ok(long.length>15000);assert.equal(routeStatus(long),'advisory');assert.equal(scope.localRoadPhrase(long,'I-80'),'');assert.ok(fastest<100,'took '+Math.round(fastest)+' ms');
});
