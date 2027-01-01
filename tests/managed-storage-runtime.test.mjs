import {datedBulletin} from './caltrans-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {managedStorageEnvironment,SITE_STORAGE_ID} from '../worker/storage-runtime.js';
import {storageControl} from '../worker/storage-control.js';
import site from '../worker/index.js';
const before=globalThis.fetch,base='https://tahoe-signal.escape4242.chatgpt.site';
const migrationId='runtimetest20261206',digest='b'.repeat(64);
const envFor=DB=>({DB,MONITOR_STORAGE_MODE:'sites-managed',MONITOR_SERVICE_TOKEN:'runtime-test-service',BACKGROUND_MONITOR_URL:'https://tahoe-signal-monitor.registration-f01.workers.dev',MONITOR_MIGRATION_ID:migrationId,MONITOR_MIGRATION_DIGEST:digest});
function proof(DB){DB.sql.prepare('INSERT INTO monitor_storage_migration(id,header,state,proof) VALUES(?,?,?,?)').run(migrationId,'{}','promoted',JSON.stringify({migrationId,targetId:SITE_STORAGE_ID,manifestDigest:digest,sourceComplete:true,ledgerVerified:true,credentialContinuityVerified:true}));}
test('an environment flag cannot replace promoted storage proof or create a fresh email budget',async()=>{
 const DB=database();let network=0;globalThis.fetch=async()=>{network++;throw Error('unexpected network')};
 try{await assert.rejects(managedStorageEnvironment({...envFor(DB),MAIL_LEDGER_VERIFIED:true}),/not been verified/);assert.equal(network,0)}finally{globalThis.fetch=before}
});
test('managed public road reads use the verified local archive and never recurse through Cloudflare',async()=>{
 const DB=database();proof(DB);const now=new Date().toISOString();for(const id of ['80','50','88','89','267','28'])DB.sql.prepare('INSERT INTO road_state VALUES(?,?,?,?,?,?,?)').run(id,'h','clear','Local verified report',now,now,'https://roads.dot.ca.gov/');
 const calls=[];globalThis.fetch=async input=>{calls.push(String(input));assert.equal(new URL(input).pathname,'/api/monitor/email-config');return Response.json({configured:true,from:'Tahoe <sender@example.test>',to:'owner@example.test'})};
 try{const r=await site.fetch(new Request(base+'/api/roads'),envFor(DB)),body=await r.json();assert.equal(r.status,200);assert.deepEqual(body.roads.map(r=>r.id),['80','50','88','89','267','28']);assert.ok(body.roads.every(r=>r.report==='Local verified report'));assert.ok(calls.length<=1);const prepared=await managedStorageEnvironment(envFor(DB));assert.equal(prepared.BACKGROUND_MONITOR_URL,'');assert.equal(prepared.MAIL_LEDGER_VERIFIED,true);assert.equal(prepared.RESEND_API_KEY,undefined)}finally{globalThis.fetch=before}
});
test('migration maintenance is disabled outside migrating mode and neither anonymous nor scheduler identity grants import',async()=>{
 const DB={prepare(){throw Error('unauthorized database access')}};
 for(const [mode,authorization,status]of [['sites-managed','Bearer migration-secret',404],['migrating','Bearer existing-service',403],['migrating','',403]]){
 const env={DB,MONITOR_STORAGE_MODE:mode,MONITOR_SERVICE_TOKEN:'existing-service',TAHOE_MIGRATION_TOKEN:'m'.repeat(64),TAHOE_MIGRATION_CREATED_AT:new Date(Date.now()-1000).toISOString(),TAHOE_MIGRATION_EXPIRES_AT:new Date(Date.now()+3600000).toISOString()};
 const r=await storageControl(new Request(base+'/api/private/storage-migration',{method:'POST',headers:{Authorization:authorization},body:'{}'}),env);assert.equal(r.status,status);
 }
});
test('expired maintenance access and browser-origin requests fail before configuration or database work',async()=>{
 const token='m'.repeat(64),env={DB:{prepare(){throw Error('unexpected database')}},MONITOR_STORAGE_MODE:'migrating',TAHOE_MIGRATION_TOKEN:token,TAHOE_MIGRATION_CREATED_AT:new Date(Date.now()-7200000).toISOString(),TAHOE_MIGRATION_EXPIRES_AT:new Date(Date.now()-1000).toISOString()};let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected network')};
 try{for(const headers of [{Authorization:'Bearer '+token},{Authorization:'Bearer '+token,Origin:base}])assert.equal((await storageControl(new Request(base+'/api/private/storage-migration',{method:'POST',headers,body:'{}'}),env)).status,403);assert.equal(calls,0)}finally{globalThis.fetch=before}
});
test('a managed proof outage preserves anonymous sign-in and denies writes without touching storage',async()=>{
 const env=envFor({prepare(){throw Error('managed database temporarily unavailable')}});let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected provider access')};
 try{const anonymous=await site.fetch(new Request(base+'/api/subscription'),env);assert.equal(anonymous.status,200);assert.equal((await anonymous.json()).signedIn,false);for(const path of ['/api/subscription','/api/monitor/run','/api/monitor/test-email','/mcp']){const r=await site.fetch(new Request(base+path,{method:'POST',body:'{}'}),env);assert.equal(r.status,path==='/api/subscription'?401:403)}assert.equal(calls,0)}finally{globalThis.fetch=before}
});
test('public managed road fallback does not depend on proof reads or the email relay',async()=>{
 const env=envFor({prepare(){throw Error('managed database temporarily unavailable')}}),calls=[];
 globalThis.fetch=async input=>{
  const host=new URL(input).hostname;
  calls.push(host==='cwwp2.dot.ca.gov'?host+new URL(input).pathname.match(/\.(json|txt)$/)?.[0]:host);
  if(host!=='roads.dot.ca.gov')return new Response('Unavailable',{status:503});
  return new Response(datedBulletin('[IN THE NORTHERN CALIFORNIA AREA &amp; SIERRA NEVADA] No traffic restrictions are reported for this area.'));
 };
 try{
  const r=await site.fetch(new Request(base+'/api/roads'),env),d=await r.json();
  assert.equal(r.status,200);assert.equal(d.archiveAvailable,false);
  assert.deepEqual(d.roads.map(r=>r.id),['80','50','88','89','267','28']);
  assert.ok(d.roads.every(road=>road.fetchedAt&&road.status==='report'));
  assert.deepEqual(calls.sort(),[...Array(4).fill('cwwp2.dot.ca.gov.json'),...Array(2).fill('cwwp2.dot.ca.gov.txt'),...Array(4).fill('m.chp.ca.gov'),'media.chp.ca.gov','quickmap.dot.ca.gov',...Array(6).fill('roads.dot.ca.gov')]);
 }finally{globalThis.fetch=before}
});
test('proof-only public reads never wait for email configuration even when that relay is down',async()=>{
 const DB=database();proof(DB);let calls=0;globalThis.fetch=async()=>{calls++;throw Error('relay is unavailable')};
 try{const env=await managedStorageEnvironment(envFor(DB),{email:false});assert.equal(env.BACKGROUND_MONITOR_URL,'');assert.equal(env.MAIL_LEDGER_VERIFIED,true);assert.equal(calls,0)}finally{globalThis.fetch=before}
});
test('an authenticated migration still cannot verify a manifest outside the fixed operator plan',async()=>{
 const {storageMigrationAPI}=await import('../worker/storage-migration.js'),token='t'.repeat(64),env={DB:{prepare(){throw Error('off-plan database access')}},TAHOE_MIGRATION_TOKEN:token,TAHOE_MIGRATION_CREATED_AT:new Date(Date.now()-1000).toISOString(),TAHOE_MIGRATION_EXPIRES_AT:new Date(Date.now()+3600000).toISOString()};
 const r=await storageMigrationAPI(new Request(base+'/api/private/storage-migration',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({action:'verify',envelope:{manifest:{migrationId},digest:'c'.repeat(64)}})}),env,{migrationId,manifestDigest:digest});assert.equal(r.status,409);assert.match((await r.json()).error,/Manifest differs/);
});
