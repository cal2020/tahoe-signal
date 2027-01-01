import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRelay,recordResortData,resortEmail,resortStatus} from '../worker/resorts.js';
import {database} from './database.mjs';

const source='https://lists.merlins.org/archives/kwconditions/2026-December.txt';
const lines=[
 'Kirkwood Conditions – 2:20 | Lift Update',
 'Chair 6 has been placed on a WIND HOLD with NO ETO.',
 'Holds are reevaluated every 30 minutes.'
];
function readPost(body,id='one'){
 const message=[
  'From test Fri Dec 25 14:20:00 2026',
  'Date: Fri, 25 Dec 2026 14:20:00 -0800',
  'Message-ID: <'+id+'@test.invalid>',
  '',
  '[2026-12-25 14:20:00] '+body+'|'
 ].join('\r\n');
 return parseRelay(message,source)[0];
}

test('Kirkwood relay restores line breaks in plain messages and JSON keys, including missing backslashes',()=>{
 for(const separator of ['n','\n','\r\n','\\n','\\r\\n','\\\\n']){
  const raw=lines.join(separator);
  for(const body of [raw,JSON.stringify({[raw]:''})]){
   const post=readPost(body);
   assert.equal(post.text,lines.join('\n'));
   assert.deepEqual(post.categories,['lifts']);
   assert.equal(post.publishedAt,'2026-12-25T22:20:00.000Z');
   assert.equal(post.source,source);
   assert.equal(JSON.stringify(post).includes('UpdatenChair'),false);
  }
 }
});

test('relay normalizes JSON values before categorizing while preserving normal names, words and paragraphs',()=>{
 const first='Heavenly Conditions – Update',message='MountainView and Northstar remain open. Snow on Main Street. InReach. SignUp.';
 const post=readPost(JSON.stringify({[first]:message+'\\n\\nChair 5 is open.\\r\\nParking lot full.'}));
 assert.equal(post.text,first+'\n'+message+'\n\nChair 5 is open.\nParking lot full.');
 assert.deepEqual(post.categories,['parking','lifts']);
});

test('formatting a previously imported post does not replay it alone or alongside a genuine update',async()=>{
 const DB=database(),cfg={email_enabled:1,resorts:'["kirkwood"]',resort_kinds:'["lifts"]'};
 const save=posts=>recordResortData({DB},{resorts:[{id:'kirkwood',observedAt:'2026-12-25T22:23:00Z',lift:{ok:false},relay:{ok:true,source,posts}}]},cfg);
 const raw=lines.join('n'),corrected=readPost(raw);
 const original={...JSON.parse(JSON.stringify(corrected)),text:raw};
 await save([original]);
 const hash=()=>DB.sql.prepare("SELECT hash FROM road_state WHERE road='resort:kirkwood:relay'").get().hash;
 const before=hash();
 assert.equal((await save([corrected])).changes,0);
 assert.equal(hash(),before);
 const next=readPost(raw.replace('Chair 6','Chair 7'),'two');
 assert.equal((await save([corrected,next])).changes,1);
 assert.equal((await save([corrected,next])).changes,0);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,2);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1);
 const event=DB.sql.prepare("SELECT * FROM road_events WHERE kind='operations-post'").get();
 assert.equal(JSON.parse(event.report).text,lines.join('\n').replace('Chair 6','Chair 7'));
 assert.match(resortEmail({},event).text,/Lift Update\nChair 7 .*NO ETO\.\nHolds/);
});

const escapedPost=String.raw`{\"HeavenlyConditions - 7:00 AM | MTN UPDATE: Good morning, Heavenly! Overnight we received 17\" of fresh snow! Weather at 9000: L24 H28, SW Winds 25-45 MPH, Gusts 53-70 MPH, heavy snow.\":\"\"}`;
const cleanedPost='Heavenly Conditions - 7:00 AM | MTN UPDATE: Good morning, Heavenly! Overnight we received 17" of fresh snow! Weather at 9000: L24 H28, SW Winds 25-45 MPH, Gusts 53-70 MPH, heavy snow.';
test('escaped single-key morning conditions relay preserves inch quote, wind range and identity',async()=>{
 const post=readPost(escapedPost);assert.equal(post.text,cleanedPost);assert.equal(post.categories[0],'operations');
 const DB=database(),cfg={email_enabled:1,resorts:'["heavenly"]',resort_kinds:'["operations"]'};
 const save=posts=>recordResortData({DB},{resorts:[{id:'heavenly',observedAt:'2026-12-31T15:05:00Z',lift:{ok:false},relay:{ok:true,source,posts}}]},cfg);
 const old={...JSON.parse(JSON.stringify(post)),text:escapedPost};await save([old]);
 assert.equal((await save([post])).changes,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 const event=DB.sql.prepare('SELECT * FROM road_events').get();assert.equal(JSON.parse(event.report).text,escapedPost);
 assert.match(resortEmail({},event).text,/received 17" of fresh snow/);assert.doesNotMatch(resortEmail({},event).text,/\\"/);
 const other=readPost(String.raw`{\"Unrelated Conditions\":\"\"}`);assert.equal(other.text,String.raw`{\"Unrelated Conditions\":\"\"}`);
});

test('actual archived single-key malformed wrapper and named boundary separators are display repairs, not new reports',async()=>{
 const malformed='{"'+cleanedPost.replace('Heavenly Conditions','HeavenlyConditions')+'":""}';
 const post=readPost(malformed);assert.equal(post.text,cleanedPost);
 const raw="Kirkwood Conditions - 7:10 | 24hr Snow Total: 22?\nHWY 88 remains CLOSED in BOTH DIRECTIONSnroads.dot.ca.gov/?roadnumber\n88?\nFrcst @ 8,000': Cloudy skies\nsnow. L25, H31. SW winds 30-45mph w/gusts to 70mphnBLIZZARD WARNING IN EFFECT UNTIL 4AM SATURDAYnUphill Access- CLOSED- 209-258-7444ntinyurl.com/KW-LIFT-STATUS";
 const cleaned=readPost(raw).text;
 assert.match(cleaned,/DIRECTIONS\nroads\.dot\.ca\.gov/);
 assert.match(cleaned,/70mph\nBLIZZARD WARNING/);
 assert.match(cleaned,/7444\ntinyurl\.com/);
 assert.match(cleaned,/24hr Snow Total: 22\?/);
 const DB=database(),cfg={email_enabled:1,resorts:'["heavenly"]',resort_kinds:'["operations"]'};
 const save=posts=>recordResortData({DB},{resorts:[{id:'heavenly',observedAt:'2026-12-31T15:05:00Z',lift:{ok:false},relay:{ok:true,source,posts}}]},cfg);
 await save([{...JSON.parse(JSON.stringify(post)),text:malformed}]);
 assert.equal((await save([post])).changes,0);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});


test('double lost newline in relayed road message repairs cached display only, with no false replay',async()=>{
 const raw='Heavenly Conditions reposted - @cityofslt: UPDATE: US-50 IS CLOSED AGAIN DUE TO MULTIPLE SPINOUTS AND AVALANCHE CONTROL. ETO IS 3PM.nnUPDATE: UPPER SKI RUN BLVD IS NOW OPEN. CHAIN CONTROL IS IN EFFECT.';
 const normalized=raw.replace('.nnUPDATE:','.\n\nUPDATE:'),post=readPost(raw,'double');
 assert.equal(post.text,normalized);
 const DB=database(),cfg={email_enabled:1,resorts:'["heavenly"]',resort_kinds:'["access"]'};
 const save=posts=>recordResortData({DB},{resorts:[{id:'heavenly',observedAt:'2026-12-25T22:23:00Z',lift:{ok:false},relay:{ok:true,source,posts}}]},cfg);
 await save([{...JSON.parse(JSON.stringify(post)),text:raw}]);
 const before=DB.sql.prepare("SELECT report FROM road_events").get().report;
 const {resorts}=await resortStatus({DB}),heavenly=resorts.find(r=>r.id==='heavenly');
 assert.equal(heavenly.latestAccess.text,normalized);
 assert.equal(heavenly.posts[0].text,normalized);
 assert.equal((await save([post])).changes,0);
 assert.equal(DB.sql.prepare("SELECT report FROM road_events").get().report,before);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) AS n FROM email_outbox").get().n,0);
 const event=DB.sql.prepare('SELECT * FROM road_events').get();
 assert.match(resortEmail({},event).text,/ETO IS 3PM\.\n\nUPDATE:/);
 assert.match(resortEmail({},event).text,/https:\/\/ridgepop\.com\/#mountains/);
});
