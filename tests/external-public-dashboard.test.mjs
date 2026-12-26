import test from 'node:test';
import assert from 'node:assert/strict';
import site from '../worker/index.js';
import fs from 'node:fs';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
const base='https://tahoe-signal.escape4242.chatgpt.site',origin='https://cal2020.github.io';
test('external public reads strip viewer credentials and never expose owner status',async()=>{
 const before=globalThis.fetch;globalThis.fetch=async(url,options)=>{assert.equal(options.headers.has('oai-authenticated-user-id'),false);assert.equal(options.headers.has('oai-authenticated-user-email'),false);return Response.json({email:{recipient:'private@example.test'},settings:{enabled:true}})};
 try{const r=await site.fetch(new Request(base+'/api/monitor/status',{headers:{Origin:origin,'oai-authenticated-user-email':'private@example.test','oai-authenticated-user-id':'owner',Cookie:'private',Authorization:'private'}}),{BACKGROUND_MONITOR_URL:'https://relay.example.test',MONITOR_SERVICE_TOKEN:'test-service',ALERT_OWNER_EMAIL:'private@example.test'});assert.equal(r.headers.get('Access-Control-Allow-Origin'),origin);assert.equal(r.headers.has('Access-Control-Allow-Credentials'),false);const d=await r.json();assert.equal(d.canManage,false);assert.equal(d.email.recipient,undefined)}finally{globalThis.fetch=before}
});
test('external host may preflight email access but cannot perform unauthenticated private writes',async()=>{
 for(const path of ['/api/subscription','/api/monitor/test-email','/api/private/storage-migration']){const r=await site.fetch(new Request(base+path,{method:'POST',headers:{Origin:origin},body:'{}'}));assert.equal(r.headers.has('Access-Control-Allow-Origin'),path==='/api/subscription');assert.notEqual(r.status,200)}
 const r=await site.fetch(new Request(base+'/api/roads',{method:'OPTIONS',headers:{Origin:origin}}));assert.equal(r.status,204);assert.equal(r.headers.get('Access-Control-Allow-Methods'),'GET, HEAD');
});
test('public artifact uses live email endpoints and anonymous reports without a ChatGPT requirement',async()=>{
 execFileSync(process.execPath,['scripts/build-public.mjs']);
 const html=fs.readFileSync('dist/public/index.html','utf8'),script=html.match(/<script>(const nativeFetch=.*?)<\/script>/s)[1],calls=[];
 const context=vm.createContext({window:{fetch:async(...args)=>{calls.push(args);return Response.json({})}},Response,JSON});vm.runInContext(script,context);
 await vm.runInContext("window.fetch('/api/roads')",context);assert.equal(calls[0][0],base+'/api/roads');assert.equal(calls[0][1].credentials,'omit');
 await vm.runInContext("window.fetch('/api/subscription')",context);assert.equal(calls[1][0],base+'/api/subscription');assert.equal(calls[1][1].credentials,'omit');assert.equal(calls.length,2);assert.ok(html.includes('id="signupEmail"'));assert.ok(!html.includes('Continue with ChatGPT</a>'));assert.ok(!html.includes('href="/alerts"'));assert.ok(!html.includes('href="/roads"'));assert.ok(html.includes('id="alerts"'));assert.ok(html.includes('id="overview"'));
 assert.ok(!html.includes('__BLOG_POSTS__'));assert.match(html,/const BLOG_POSTS=\[\{"slug":/);assert.ok(html.includes('<span hidden id="blog"></span>'));
});
