import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../app.html',import.meta.url),'utf8');
const script=html.slice(html.indexOf('// Site sharing is public-only:'),html.indexOf('// End public sharing.'));
function harness({native,clipboard,reduced=false}={}){
 const listeners={},notices=[],dialogs=[],writes=[],shares=[],particles=[],timerCallbacks=[];
 const element=()=>({style:{setProperty(){}},children:[],append(x){this.children.push(x)},replaceChildren(){this.children=[]},focus(){this.focused=true},select(){this.selected=true}});
 const effects=element(),field=element(),select=element();
 const button={addEventListener(name,fn){listeners[name]=fn}};
 const context=vm.createContext({Date,Math,Infinity,window:{matchMedia:()=>({matches:reduced})},navigator:{
  ...(native?{share:payload=>{shares.push(payload);return native(payload)}}:{}),
  ...(clipboard?{clipboard:{writeText:url=>{writes.push(url);return clipboard(url)}}}:{})
 },location:{href:'https://tahoe-signal.escape4242.chatgpt.site/?token=PRIVATE#alerts'},document:{createDocumentFragment:element,createElement(){const x=element();particles.push(x);return x}},tsq:id=>({'#shareTahoe':button,'#powderEffects':effects,'#publicShareLink':field,'#selectShareLink':select}[id]),toast:msg=>notices.push(msg),modal:(title,body)=>dialogs.push({title,body}),setTimeout:fn=>{timerCallbacks.push(fn);return 1},clearTimeout(){}});
 vm.runInContext(script,context);
 return {listeners,notices,dialogs,writes,shares,particles,effects,field,select,timerCallbacks};
}
test('share is a single accessible global control in the persistent, sticky top bar',()=>{
 assert.equal((html.match(/id="shareTahoe"/g)||[]).length,1);
 assert.match(html,/<header class="topbar">[\s\S]*?<button type="button" id="shareTahoe"[^>]*aria-label="Share Tahoe Signal"/);
 assert.match(html,/\.topbar\{position:sticky;top:0;z-index:30/);
 assert.match(html,/\.share-powder\{[^}]*min-height:48px/);
 assert.match(html,/\.powder-effects\{[^}]*pointer-events:none/);
});
test('native share is invoked immediately with only the public app URL, not account parameters',async()=>{
 const h=harness({native:async()=>{}});
 const promise=h.listeners.click();
 assert.equal(h.shares.length,1);assert.equal(h.shares[0].url,'https://tahoe-signal.escape4242.chatgpt.site/');
 assert.doesNotMatch(JSON.stringify(h.shares),/PRIVATE|token|alerts/);await promise;
 assert.equal(h.writes.length,0);assert.equal(h.dialogs.length,0);
});
test('native cancel does not copy a link or show a dialog',async()=>{
 const h=harness({native:async()=>{throw Object.assign(Error('Cancel'),{name:'AbortError'})},clipboard:async()=>{}});
 await h.listeners.click();assert.equal(h.writes.length,0);assert.equal(h.dialogs.length,0);assert.equal(h.notices.length,0);
});
test('unsupported native sharing or other native failure copies the public URL',async()=>{
 for(const native of [undefined,async()=>{throw Error('Unsupported')}]){const h=harness({native,clipboard:async()=>{}});await h.listeners.click();assert.deepEqual(h.writes,['https://tahoe-signal.escape4242.chatgpt.site/']);assert.match(h.notices[0],/copied/)}
});
test('when clipboard is unavailable, offer a selected public link for manual copy',async()=>{
 const h=harness({clipboard:async()=>{throw Error('Denied')}});await h.listeners.click();
 assert.equal(h.dialogs.length,1);assert.match(h.dialogs[0].body,/https:\/\/tahoe-signal.escape4242.chatgpt.site\//);assert.doesNotMatch(h.dialogs[0].body,/PRIVATE/);assert.equal(h.field.selected,true);assert.equal(typeof h.select.onclick,'function');
});
test('powder is bounded, decorative, cleaned up and does not delay sharing',async()=>{
 const h=harness({native:async()=>{}});h.listeners.pointerdown();assert.equal(h.particles.length,112);assert.equal(h.particles.filter(x=>x.className.endsWith('puff')).length,28);
 await h.listeners.click();assert.equal(h.particles.length,112);assert.equal(h.shares.length,1);h.timerCallbacks[0]();assert.equal(h.effects.children.length,0);
});
test('reduced-motion users still get native sharing with no powder particles',async()=>{
 const h=harness({reduced:true,native:async()=>{}});h.listeners.pointerdown();await h.listeners.click();assert.equal(h.particles.length,0);assert.equal(h.shares.length,1);
});
test('only one native share can be pending at once',async()=>{
 let release;const h=harness({native:()=>new Promise(resolve=>release=resolve)});const first=h.listeners.click();await h.listeners.click();assert.equal(h.shares.length,1);release();await first;
});
