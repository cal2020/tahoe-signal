import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {execFileSync} from 'node:child_process';
import {page} from './page-harness.mjs';
const now='2026-12-25T17:15:00Z',rules=app=>JSON.parse(app.storage.get('ts-rules')||'[]').map(r=>r.road+' '+r.kind),el=(app,id)=>app.elements.get(id);
const listed=app=>[...el(app,'savedRules').innerHTML.matchAll(/<select id="highwayWatch(\d+)"[^>]*>(.*?)<\/select>/g)].map(m=>[m[1],m[2].match(/value="([^"]*)" selected/)?.[1]]);
const choose=(app,road,value)=>el(app,'savedRules').onchange({target:{dataset:{highwayWatch:road},value}});
test('My alerts lists every highway with its own setting, and Off removes it',async()=>{
 const app=page({now,stored:{'ts-rules':JSON.stringify([{road:'80',kind:'closure'},{road:'80',kind:'chains'},{road:'267',kind:'any'}])}});await app.settle();
 assert.deepEqual(listed(app),[['80','chains+closure'],['50','off'],['88','off'],['89','off'],['267','any'],['28','off']],'rules saved by the earlier form are kept');
 choose(app,'80','off');assert.deepEqual(rules(app),['267 any']);choose(app,'50','chains');choose(app,'267','closure');assert.deepEqual(rules(app),['50 chains','267 closure']);
 choose(app,'89','chains+closure');assert.deepEqual(rules(app).slice(-2),['89 chains','89 closure']);app.run('renderRules()');assert.deepEqual(listed(app).map(r=>r[1]),['off','chains','off','chains+closure','closure','off']);
 choose(app,'89','everything');choose(app,'5','any');assert.equal(rules(app).length,4,'unknown roads and settings are ignored');
 assert.deepEqual(app.run('JSON.stringify(pushWatchConfig().filter(w=>w.kind==="road"&&w.road==="89").map(w=>w.mode))'),'["chains","closure"]','phone notifications use the same list');
});
test('the watch button on a highway report starts a watch, and never replaces a more exact one',async()=>{
 const app=page({now,stored:{'ts-rules':JSON.stringify([{road:'50',kind:'chains'}])}});await app.settle();app.press({watch:'88'});assert.deepEqual(rules(app),['50 chains','88 any']);assert.equal(app.run('state.view'),'alerts');app.press({watch:'50'});assert.deepEqual(rules(app),['50 chains','88 any']);
});
const shown=(app,...ids)=>ids.filter(id=>!el(app,id).hidden),signedOut="emailAlertsMode='open';personalSubscription={signedIn:false};personalLoadStatus='ready';state.storageUnavailable=false;state.backgroundUnavailable=false;renderPersonalPreferences()";
test('a browser that is not linked says what is missing and offers the private link first',async()=>{
 const app=page({now});await app.settle();app.run(signedOut);
 assert.equal(el(app,'personalAlertStatus').textContent,'This browser is not linked to your email alerts yet.');assert.deepEqual(shown(app,'personalSignIn','emailAddressField','beginNewSubscription','subscriptionChoices'),['personalSignIn','emailAddressField','beginNewSubscription']);
 el(app,'beginNewSubscription').onclick();assert.match(el(app,'personalAlertStatus').textContent,/Alerts start only after email confirmation/);assert.deepEqual(shown(app,'beginNewSubscription','subscriptionChoices'),['subscriptionChoices']);
});
test('the public copy points to the main site for email choices and phone notifications',async()=>{
 execFileSync(process.execPath,['scripts/build-public.mjs']);const copy=readFileSync('dist/public/index.html','utf8'),main=readFileSync('app.html','utf8');
 assert.match(copy,/<script>window\.tahoePublicCopy=true;/);assert.doesNotMatch(main,/tahoePublicCopy=true/);assert.match(main,/id="emailOnMainSite" hidden><a class="btn" href="https:\/\/tahoe-signal\.escape4242\.chatgpt\.site\/#alerts">/);
 const app=page({now});await app.settle();app.run('window.tahoePublicCopy=true;'+signedOut);assert.match(el(app,'personalAlertStatus').textContent,/kept on the main Tahoe Signal site/);assert.equal(el(app,'emailOnMainSite').hidden,false);assert.match(el(app,'personalSignInHelp').textContent,/on the main site, where you can change them/);
 await app.run('restoreDevicePush()');assert.match(el(app,'notifyWatchStatus').textContent,/Home Screen/);assert.match(el(app,'pushActions').innerHTML,/Set up or test phone alerts/);
});
