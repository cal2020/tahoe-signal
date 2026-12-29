import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRelay,recordResortData,resortEmail} from '../worker/resorts.js';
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
