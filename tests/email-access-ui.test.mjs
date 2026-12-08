import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync('app.html','utf8'),boot=html.split('\n').find(line=>line.startsWith('(()=>{if(typeof URLSearchParams'));
function page(hash,cached=''){
 const storage=new Map(cached?[['tahoeEmailToken',cached]]:[]),calls=[],location={hash},window={fetch:async(...args)=>{calls.push(args);return Response.json({})}},context=vm.createContext({window,location,URLSearchParams,Headers,Response,sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},history:{replaceState:(a,b,hash)=>location.hash=hash}});vm.runInContext(boot,context);return {window,location,storage,calls};
}
test('email management bootstrap removes the private URL and uses explicit bearer access rather than ChatGPT identity',async()=>{
 const token='person-'+'a'.repeat(64)+'.'+(Date.now()+86400000)+'.'+'b'.repeat(64),p=page('#manage='+token);assert.equal(p.location.hash,'#alerts');assert.equal(p.calls.length,0);assert.equal(p.storage.get('tahoeEmailToken'),token);await p.window.fetch('/api/subscription');assert.equal(p.calls[0][1].headers.get('X-Tahoe-Email-Token'),token);assert.equal(p.calls[0][1].headers.get('X-Tahoe-Email-Only'),'1');
});
test('email confirmation waits for the explicit button and malformed management fragments never become request headers',async()=>{
 const p=page('#confirm=private-confirmation-token');assert.equal(p.window.tahoeEmailConfirmation,'private-confirmation-token');assert.equal(p.location.hash,'#alerts');assert.equal(p.calls.length,0);const malformed=page('#manage=invalid%0Aheader');await malformed.window.fetch('/api/subscription');assert.equal(malformed.calls[0][1].headers.has('X-Tahoe-Email-Token'),false);assert.equal(malformed.calls[0][1].headers.get('X-Tahoe-Email-Only'),'1');assert.ok(html.includes('id="signupEmail"'));assert.ok(html.includes('id="confirmEmailAccess"'));assert.ok(!html.includes('Continue with ChatGPT</a>'));
});
