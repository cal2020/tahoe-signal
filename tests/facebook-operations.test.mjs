import test from 'node:test';
import assert from 'node:assert/strict';
import {withOperatingAccess,withReviewedOperatingAccess} from '../worker/ski-day.js';
import {pushSnapshot} from '../worker/push.js';
import {database} from './database.mjs';
import {page,plain} from './page-harness.mjs';
import worker from '../worker/index.js';
import {facebookPost,facebookOperations,resortPages,captureFacebookOperations} from '../worker/facebook-operations.js';

const now=Date.parse('2027-01-01T09:14:00Z'),stamp='2027-01-01T02:03:00+0000';
const resort=id=>resortPages.find(p=>p.id===id);
const post=(id,message,extra={})=>{
 const p=resort(id);
 return {id:p.pageId+'_123',message,created_time:stamp,permalink_url:'https://www.facebook.com/'+p.handle+'/posts/123',is_published:true,from:{id:p.pageId},...extra};
};
const read=(id,text,extra)=>facebookPost(resort(id),post(id,text,extra),now);
const env=()=>({DB:database(),FACEBOOK_PAGE_ACCESS_TOKEN:'private-test-value'});
const responses=rows=>async url=>Response.json({data:rows.filter(r=>url.includes(r.from.id))});
const session=async()=>{const a=page({now:new Date(now).toISOString()});await a.open('kirkwood');return a};
const apply=(a,facebook)=>a.run('updateOperatingNotices('+JSON.stringify({facebook,closures:facebook.closures})+');renderLiftTerrain()');

test('five verified Facebook Pages cover six distinct ski areas, without claiming unattended checks',async()=>{
 const f=await facebookOperations(null,false,now),a=await session();apply(a,f);
 assert.deepEqual(f.pages.flatMap(p=>p.areas).sort(),['alpine','heavenly','kirkwood','northstar','palisades','rose']);
 assert.equal(new Set(f.pages.map(p=>p.pageId)).size,5);
 for(const p of f.pages){
  assert.equal(p.state,'not-configured');assert.equal(p.successAt,null);
  for(const area of p.areas){
   assert.equal(a.run('operatorPage("'+area+'")'),p.url);
   assert.match(a.run('operationHeadline("'+area+'")'),/Automatic checks off/);
   assert.equal(a.run('operatorFacebook["'+p.id+'"][1]'),p.pageId);
  }
 }
 assert.equal((a.elements.get('operatorFacebookPages').innerHTML.match(/facebook.com/g)||[]).length,5);
 assert.doesNotMatch(a.elements.get('liftOperationsHeadline').innerHTML,/<iframe/);
 a.run('showFacebookTimeline("alpine")');
 assert.match(a.elements.get('modalBody').innerHTML,/facebook.com\/plugins\/page\.php.*palisadestahoe.*timeline/);
});
test('Kirkwood review preserves source, timestamp and lift scope with or without a lift feed',async()=>{
 const f=await facebookOperations(null,false,now),a=await session();apply(a,f);
 assert.equal(f.updates.length,1);assert.equal(f.closures.length,0);
 assert.equal(a.run('todaySkiClosure("kirkwood")'),null);
 assert.match(a.elements.get('todaySkiDay').innerHTML,/Kirkwood · Chair 4.*pfbid0qSfx.*Dec 31, 6:03 PM PT/);
 assert.match(a.elements.get('liftOperationsHeadline').innerHTML,/Thimble Peak.*no reopening date/);
 assert.doesNotMatch(a.run('operationHeadline("heavenly")'),/Thimble Peak/);
 assert.equal((await facebookOperations(null,false,Date.parse(stamp)-1)).updates.length,0);
 assert.equal((await facebookOperations(null,false,now+8*86400000)).updates.length,0);
 const early={id:'kirkwood',source:'https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',observedAt:'2027-01-01T09:11:00Z',operationCheck:{state:'report-read'},issuedAt:'2027-01-01T00:00:00Z',lifts:[{id:'3190',name:'#4 Sunrise',status:'Open'},{id:'3131',name:'Iron Horse',status:'Open'}]};
 a.run('liftView.reports.kirkwood='+JSON.stringify(early));
 assert.deepEqual(plain(a.run('displayLiftReport("kirkwood").lifts.map(l=>l.status)')),['Unknown','Open']);
 assert.deepEqual(plain(a.run('liftView.reports.kirkwood')),early);
 a.run('liftView.reports.kirkwood.issuedAt="2027-01-01T09:10:00Z"');
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Open');
 assert.doesNotMatch(a.run('facebookHighlights()'),/Sunrise/);
 assert.match(a.run('operationHeadline("kirkwood")'),/Earlier notice/);
});
test('the Jan 1 Sunrise schedule cannot override the confirmed damage notice or trigger a scheduled watch',async()=>{
 const facebook=await facebookOperations(null,false,now),a=await session(),at=new Date(now-60000).toISOString();
 const r={id:'kirkwood',source:'https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',operationCheck:{state:'report-read'},issuedAt:at,observedAt:at,lifts:[{id:'3190',name:'#4 Sunrise',status:'Scheduled',closeTime:'3:30 PM'},{id:'3131',name:'#3 Iron Horse',status:'Scheduled'}]};
 const feed=withOperatingAccess({reports:[r]},{facebook},now);
 assert.equal(feed.reports[0].lifts[0].status,'Scheduled');
 assert.equal(feed.reports[0].operatingAccess.liftNotices[0].status,'Closed');
 assert.equal(feed.reports[0].operatingAccess.state,'not-confirmed');
 assert.equal(pushSnapshot({area:'kirkwood',kind:'lifts',point:'3190'},{'lift-terrain':feed},now),null);
 a.run('liftView.reports.kirkwood='+JSON.stringify(r));apply(a,facebook);
 assert.deepEqual(plain(a.run('displayLiftReport("kirkwood").lifts.map(l=>l.status)')),['Closed','Scheduled']);
 const hours=a.run('liftHours(displayLiftReport("kirkwood").lifts[0])');
 assert.match(hours,/Closed per resort update · Lift feed listed Scheduled/);
 assert.doesNotMatch(hours,/3:30 PM/);
 const db=database(),opened={...r,lifts:r.lifts.map(l=>l.id==='3190'?{...l,status:'Open'}:l)};
 const resolved=await withReviewedOperatingAccess(db,{reports:[opened]},{facebook},now);
 assert.equal(resolved.reports[0].operatingAccess.liftNotices,undefined);
 const later=now+86400000*9,current=await facebookOperations(db,false,later);
 assert.equal(current.updates.length,0);assert.equal(current.liftDecisions[0].resolution.kind,'lift-inventory');
 assert.equal(withOperatingAccess({reports:[r]},{facebook:current},later).reports[0].operatingAccess.liftNotices,undefined);
 apply(a,resolved.facebook);a.run('liftView.reports.kirkwood='+JSON.stringify(r));
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Scheduled');
 assert.doesNotMatch(a.run('facebookHighlights()'),/Sunrise/);
});

test('an avalanche while closed yesterday, individual lifts, parking and conditional statements cannot close the resort',()=>{
 for(const text of [
  'Important Operational Update: Yesterday, while Kirkwood was closed due to extreme weather, an avalanche was triggered. Chair 4 sustained damage and will remain closed.',
  'Parking is closed today.', 'Chair 4 is closed today.', 'We may be closed tomorrow.',
  'Kirkwood is closed today except for Timber Creek.', 'Kirkwood is closed today until 10 AM.',
  'Kirkwood will be closed January 2.', 'Kirkwood is closed today. We are reopening at 1 PM.',
  'Kirkwood is closed today?','Kirkwood was closed yesterday.','Heavenly is closed today.'
 ])assert.notEqual(read('kirkwood',text)?.kind,'resort',text);
 const bulletin=read('kirkwood','Yesterday, while Kirkwood was closed, an avalanche ran into the Chair 4 area. Unfortunately, Chair 4 sustained damage during the avalanche, which will remain closed while we assess the lift.');
 assert.deepEqual([bulletin.kind,bulletin.lift,bulletin.status],['lift','4','closed']);
 assert.equal(read('kirkwood','Chair 4 is closed today.').kind,'lift');
 assert.equal(read('kirkwood','Chair 6 is on wind hold.').status,'hold');
 assert.equal(read('kirkwood','Our crew wishes you a happy new year!'),null);
});
test('Pacific dates, scoped decisions, and Alpine-only closures',()=>{
 for(const [id,text,areas] of [
  ['heavenly','Heavenly Mountain will be closed tomorrow due to extreme wind.',['heavenly']],
  ['kirkwood','Kirkwood is closed January 1.',['kirkwood']],
  ['northstar','Northstar California will be closed on 1/1.',['northstar']],
  ['rose','Mt. Rose will remain closed tomorrow.',['rose']],
  ['palisades','Alpine Meadows will be closed tomorrow.',['alpine']],
  ['palisades','Olympic Valley will be closed tomorrow.',['palisades']],
  ['palisades','Both Palisades and Alpine will be closed tomorrow.',['palisades','alpine']]
 ]){
  const x=read(id,text);assert.equal(x?.kind,'resort',text);assert.deepEqual(x.areas,areas);
  assert.equal(x.status,'closed');assert.equal(x.date,'2027-01-01');
 }
 assert.equal(read('kirkwood','We are closed today.').date,'2026-12-31');
 assert.equal(read('palisades','We are closed tomorrow.').kind,'update');
 assert.equal(read('palisades','Palisades Tahoe is closed today.').kind,'update');
});
test('reject spoofed URLs, visitors, unpublished or future posts and unclocked data',()=>{
 const text='We are closed today.';
 for(const extra of [{is_published:false},{is_published:undefined},{from:{id:'123'}},{id:'1223_123'},{created_time:'2027-01-01T12:00:00Z'},{created_time:'2026-12-28T12:00:00Z'},{created_time:'2027-01-01'},
  ...['https://www.facebook.com.evil.test/KirkwoodMtn/posts/1','https://other@www.facebook.com/KirkwoodMtn/posts/123','https://www.facebook.com/Northstar/posts/2','http://www.facebook.com/KirkwoodMtn/posts/2','javascript:alert(1)'].map(permalink_url=>({permalink_url}))])
  assert.equal(read('kirkwood',text,extra),null);
 assert.equal(read('palisades','Parking is limited at Alpine.',{permalink_url:'https://www.facebook.com/reel/1836594147904402/?tracking=1'}).source,'https://www.facebook.com/reel/1836594147904402/');
});
test('scheduled reads are authenticated, isolated and deduplicated, and never leak tokens',async()=>{
 const e=env(),urls=[],closure=post('rose','Mt. Rose will be closed tomorrow.');
 const call=async (url,init)=>{
  urls.push(url);assert.match(url,/^https:\/\/graph\.facebook\.com\/v27\.0\/\d+\/feed/);
  assert.equal(init.headers.Authorization,'Bearer '+e.FACEBOOK_PAGE_ACCESS_TOKEN);
  assert.equal(init.redirect,'error');assert.ok(!url.includes('private-test-value'));
  if(url.includes(resort('heavenly').pageId))return new Response('forbidden',{status:403});
  if(url.includes(resort('northstar').pageId))throw Error('network');
  return Response.json({data:[closure,closure],paging:{next:'private-test-value'}});
 };
 const empty=await captureFacebookOperations({DB:e.DB},now,call);assert.equal(empty.state,'not-configured');assert.equal(urls.length,0);
 const result=await captureFacebookOperations(e,now,call);assert.equal(result.state,'partial');assert.equal(urls.length,5);
 const f=await facebookOperations(e.DB,true,now);
 assert.deepEqual(f.pages.map(p=>p.state),['denied','partial','unavailable','partial','partial']);
 assert.equal(f.closures.length,0);
 assert.ok(f.updates.some(x=>x.publisher==='rose'&&x.status==='closed'));
 assert.doesNotMatch(JSON.stringify([result,f,e.DB.sql.prepare('SELECT * FROM evidence_cache').all()]),/private-test-value/);
});
test('failure, interrupted polling, and a new reopening cannot silently keep a stale closure',async()=>{
 const e=env(),closed=post('heavenly','Heavenly will be closed tomorrow.'),a=await session();
 await captureFacebookOperations(e,now-60000,responses([closed]));
 const first=await facebookOperations(e.DB,true,now-60000);apply(a,first);
 assert.ok(a.run('todaySkiClosure("heavenly")'));
 const stale=await facebookOperations(e.DB,true,now+15*60000);
 assert.equal(stale.closures.length,0);assert.equal(stale.pages[0].state,'stale');
 await captureFacebookOperations(e,now-30000,async()=>{throw Error('offline')});
 const unavailable=await facebookOperations(e.DB,true,now-30000);
 assert.equal(unavailable.closures.length,0);assert.ok(unavailable.updates.some(p=>p.publisher==='heavenly'&&p.previous));
 const reopened=post('heavenly','Heavenly has reopened today.',{created_time:'2027-01-01T09:09:00Z',id:'12029302374_456',permalink_url:'https://www.facebook.com/SkiHeavenly/posts/456'});
 await captureFacebookOperations(e,now,responses([closed,reopened]));
 const next=await facebookOperations(e.DB,true,now);apply(a,next);apply(a,first);
 assert.equal(next.closures.length,0);assert.equal(a.run('todaySkiClosure("heavenly")'),null);
 assert.match(a.run('operationHeadline("heavenly")'),/Reopening reported/);
});
test('both public routes return the same scheduled decision without calling Meta on a public read',async()=>{
 const e=env(),stamp=new Date(Date.now()-3000).toISOString();
 await captureFacebookOperations(e,Date.now(),responses([post('palisades','Alpine is closed today.',{created_time:stamp})]));
 for(const key of ['operations-news','lift-terrain']){
  const r=await worker.fetch(new Request('https://ridgepop.com/api/'+key),e),d=await r.json();
  assert.equal(r.status,200);assert.equal(d.facebook.pages.length,5);
  assert.equal(d.facebook.pages.every(p=>p.state==='checked'),true);
  assert.deepEqual(d.closures.filter(c=>c.facebook).map(c=>c.areas),[['alpine']]);
  if(key==='lift-terrain')assert.equal(d.overall.access.areas.find(a=>a.id==='alpine').state,'closed');
  assert.doesNotMatch(JSON.stringify(d),/private-test-value/);
 }
});

test('reviewed named damage survives exact news expiry without promising today is closed or scheduled',async()=>{
 const boundary=Date.parse('2027-01-08T02:03:00.000Z'),source='https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
 const make=at=>({id:'kirkwood',source,operationCheck:{state:'report-read'},issuedAt:new Date(at-60000).toISOString(),observedAt:new Date(at-60000).toISOString(),lifts:[{id:'3190',name:'#4 Sunrise',status:'Scheduled',openTime:'9:00 AM'},{id:'3131',name:'#3 Iron Horse',status:'Scheduled'}]});
 for(const [at,status] of [[boundary-1,'Closed'],[boundary,'Unknown'],[boundary+86400000,'Unknown']]){
  const facebook=await facebookOperations(null,false,at),r=make(at),feed=await withReviewedOperatingAccess(null,{reports:[r]},{facebook},at);
  assert.equal(facebook.updates.length,at<boundary?1:0);
  assert.equal(feed.reports[0].operatingAccess.liftNotices[0].status,status);
  assert.equal(feed.reports[0].lifts[0].status,'Scheduled');
  assert.equal(feed.overall.access.closed,0);
  assert.equal(pushSnapshot({area:'kirkwood',kind:'lifts',point:'3190'},{'lift-terrain':feed},at),null);
  const a=page({now:new Date(at).toISOString()});await a.open('kirkwood');
  a.run('liftView.reports.kirkwood='+JSON.stringify(feed.reports[0]));apply(a,feed.facebook);
  assert.deepEqual(plain(a.run('displayLiftReport("kirkwood").lifts.map(l=>l.status)')),[status,'Scheduled']);
  if(at>=boundary){assert.match(a.run('facebookHighlights()'),/reopening unverified/i);assert.match(a.run('liftHours(displayLiftReport("kirkwood").lifts[0])'),/Reopening unverified/)}
 }
 const noFeed=await withReviewedOperatingAccess(null,{reports:[]},{facebook:await facebookOperations(null,false,boundary)},boundary);
 assert.equal(noFeed.overall.access.areas.find(a=>a.id==='kirkwood').liftNotices[0].status,'Unknown');
 const db=database(),base=make(boundary),opened={...base,lifts:base.lifts.map(l=>l.id==='3190'?{...l,status:'Open'}:l)};
 for(const invalid of [{...opened,stale:true},{...opened,operationDispute:{lifts:true}},{...opened,operationCheck:{state:'report-invalid'}},{...opened,lifts:[{...opened.lifts[0],rawStatus:'Partial Open'},opened.lifts[1]]},{...base,lifts:[base.lifts[0],{...base.lifts[1],status:'Open'}]}]){
  const feed=await withReviewedOperatingAccess(db,{reports:[invalid]},{facebook:await facebookOperations(db,false,boundary)},boundary);
  assert.equal(feed.facebook.liftDecisions[0].resolution,null);
 }
 const ok=await withReviewedOperatingAccess(db,{reports:[opened]},{facebook:await facebookOperations(db,false,boundary)},boundary);
 assert.equal(ok.facebook.liftDecisions[0].resolution.kind,'lift-inventory');
 assert.equal((await facebookOperations(db,false,boundary+8*86400000)).liftDecisions[0].resolution.kind,'lift-inventory');
});

test('an explicit later same-chair operator reopening is retained even after Meta data expires',async()=>{
 const e=env(),at=now+60000,rows=[post('kirkwood','Chair 4 has reopened today.',{created_time:new Date(now).toISOString()})];
 await captureFacebookOperations(e,at,responses(rows));
 const fresh=await facebookOperations(e.DB,true,at);
 assert.equal(fresh.liftDecisions[0].resolution?.kind,'operator-post');
 const expired=await facebookOperations(e.DB,false,at+9*86400000);
 assert.equal(expired.updates.length,0);
 assert.equal(expired.liftDecisions[0].resolution?.kind,'operator-post');
});
