import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import worker from '../dist/server/index.js';
import {pageSource} from './page-harness.mjs';
const build='aabbccddeeff',next='123456789abc',later='23456789abcd';
const scope=pageSource.slice(pageSource.indexOf('function createAppBuildTracker('),pageSource.indexOf('function bindAppBuildUpdate('));
const context=vm.createContext({URL,Date,Promise,Error});
const trackerFactory=vm.runInContext(scope+';createAppBuildTracker',context);
function harness({id=build,url='https://ridgepop.com/roads?other=1#lifts/heavenly',read=()=>({build})}={}){
 let n=Date.parse('2026-12-31T23:59:00Z'),online=true,visible=true,calls=0,action=null,replace=null,display=null,reader=read;
 const t=trackerFactory(id,{read:()=>{calls++;return reader()},now:()=>n,online:()=>online,visible:()=>visible,paint:s=>{display={...s}},navigate:u=>{action=u},currentURL:()=>url,replaceURL:u=>{replace=u}});
 return {t,set read(v){reader=v},set visible(v){visible=v},set online(v){online=v},advance:ms=>{n+=ms},get calls(){return calls},get action(){return action},get replaced(){return replace},get display(){return display}};
}
test('served page and /api/version expose identical build, no-store headers, and unique valid release URL',async()=>{
 const expected=readFileSync('dist/build-id.txt','utf8').trim();
 const api=await worker.fetch(new Request('https://ridgepop.com/api/version'),{});
 assert.equal((await api.json()).build,expected);assert.equal(api.headers.get('X-Ridgepop-Build'),expected);assert.match(api.headers.get('Cache-Control'),/no-store/);
 for(const path of ['/', '/roads?rp-build='+expected+'&rp-refresh=1','/weather','/lifts/heavenly']){
  let page=await worker.fetch(new Request('https://ridgepop.com'+path),{});
  if(path!=='/'){assert.equal(page.status,302);const redirect=new URL(page.headers.get('Location'));assert.equal(redirect.pathname,'/');assert.equal(redirect.search,new URL('https://ridgepop.com'+path).search);page=await worker.fetch(new Request(redirect),{})}
  assert.equal(page.status,200);assert.equal(page.headers.get('X-Ridgepop-Build'),expected);assert.match(page.headers.get('Cache-Control'),/no-store/);
  const body=await page.text();assert.match(body,new RegExp('const ridgepopPageBuild="'+expected+'"'));assert.doesNotMatch(body,/__RIDGEPOP_APP_BUILD__/);assert.match(body,/id="appUpdateReload"/);
 }
});
test('new release only notifies; explicit reload rechecks, bypasses stale page URL and preserves route and unrelated query',async()=>{
 const h=harness();await h.t.check();assert.equal(h.display.status,'current');assert.equal(h.action,null);
 h.read=()=>({build:next});h.advance(60001);await h.t.check();assert.equal(h.display.status,'update');assert.equal(h.display.latest,next);assert.equal(h.action,null);
 h.read=()=>({build:later});h.advance(1);assert.equal(await h.t.reload(),true);
 const url=new URL(h.action);assert.equal(url.origin,'https://ridgepop.com');assert.equal(url.pathname,'/roads');assert.equal(url.hash,'#lifts/heavenly');assert.equal(url.searchParams.get('other'),'1');assert.equal(url.searchParams.get('rp-build'),later);assert.ok(url.searchParams.has('rp-refresh'));
 const n=harness({id:later,url:h.action,read:()=>({build:later})});n.t.cleanup();
 const clean=new URL(n.replaced);assert.equal(clean.search,'?other=1');assert.equal(clean.hash,'#lifts/heavenly');
 const wrong=harness({id:build,url:h.action});wrong.t.cleanup();assert.equal(wrong.replaced,null,'old shell must not remove evidence of attempted update');
});
test('offline, malformed result, unreachable and rollback never trigger a reload or assert freshness',async()=>{
 const h=harness({read:()=>({build:next})});await h.t.check();assert.equal(h.display.status,'update');
 h.online=false;h.t.offline();assert.equal(h.display.status,'offline');assert.equal(h.display.latest,next);assert.equal(await h.t.reload(),false);assert.equal(h.action,null);
 h.online=true;h.read=()=>{throw Error('unreachable')};await h.t.check(true);assert.equal(h.display.status,'unavailable');assert.equal(h.display.latest,next);assert.equal(await h.t.reload(),false);
 h.read=()=>({build:'<script>'});await h.t.check(true);assert.equal(h.display.status,'unavailable');
 h.read=()=>({build});assert.equal(await h.t.reload(),false);assert.equal(h.display.status,'current');assert.equal(h.display.latest,build);
 assert.equal(h.action,null);
 const staticCopy=harness({id:'__RIDGEPOP_APP_BUILD__'});await staticCopy.t.check(true);assert.equal(staticCopy.calls,0);
});
test('concurrent reads coalesce, background tab pauses, offline invalidates in-flight response and reconnect wins',async()=>{
 let resolve;const h=harness({read:()=>new Promise(r=>resolve=r)});
 const a=h.t.check(),b=h.t.check();assert.equal(a,b);await Promise.resolve();assert.equal(h.calls,1);
 h.online=false;h.t.offline();assert.equal(h.display.status,'offline');
 h.online=true;h.read=()=>({build:later});await h.t.check(true);assert.equal(h.display.latest,later);
 resolve({build:next});await a;assert.equal(h.display.latest,later);assert.equal(h.display.status,'update');
 h.advance(60001);h.visible=false;await h.t.check();assert.equal(h.calls,2);h.visible=true;await h.t.check();assert.equal(h.calls,3);
});
