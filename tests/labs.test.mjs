import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const html=fs.readFileSync('app.html','utf8'),labs=fs.readFileSync('labs.html','utf8');
const base='https://tahoe-signal.escape4242.chatgpt.site';
test('one global accessible Labs fold links to the public directory without passing preferences or coordinates',()=>{
  assert.equal((html.match(/class="labs-corner"/g)||[]).length,1);
  assert.match(html,/<div class="app-header">[\s\S]*?<a class="labs-corner" href="https:\/\/tahoe-signal.escape4242.chatgpt.site\/labs\/" aria-label="Explore HuckFinn.ai Labs"/);
  assert.match(html,/\.labs-corner\{[^}]*min-height:44px/);
  assert.match(html,/\.labs-corner::after\{[^}]*clip-path:polygon/);
  assert.match(html,/id="localUsePosition"/);assert.match(html,/id="shareTahoe"/);
});
test('Labs is a standalone public directory with a reciprocal app link and no fake listed apps',()=>{
  assert.match(labs,/<title>Labs — HuckFinn.ai<\/title>/);
  assert.equal((labs.match(/<article class="app"/g)||[]).length,1);
  assert.ok(labs.includes('href="'+base+'/"'));assert.match(labs,/href="https:\/\/huckfinn.ai\/"/);
  assert.match(labs,/The jokes are still satire. The tools aren't./);
  assert.doesNotMatch(labs,/localStorage|sessionStorage|\/api\/|<script/);
});
test('the built worker serves both Labs addresses and HEAD without touching alert data',async()=>{
  execFileSync(process.execPath,['build.mjs']);
  const {default:worker}=await import(pathToFileURL(process.cwd()+'/dist/server/index.js').href);
  for(const path of ['/labs','/labs/']){
    const r=await worker.fetch(new Request(base+path));assert.equal(r.status,200);
    assert.match(r.headers.get('content-type'),/text\/html/);assert.equal(await r.text(),labs);
    const head=await worker.fetch(new Request(base+path,{method:'HEAD'}));assert.equal(head.status,200);assert.equal(await head.text(),'');
  }
  assert.equal((await worker.fetch(new Request(base+'/labs/',{method:'POST'}))).status,405);
});
