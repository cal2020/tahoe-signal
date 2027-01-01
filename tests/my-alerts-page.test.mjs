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
 assert.match(copy,/<script>window\.tahoePublicCopy=true;/);assert.doesNotMatch(main,/tahoePublicCopy=true/);assert.match(main,/id="emailOnMainSite" hidden><a class="btn" href="https:\/\/ridgepop\.com\/#alerts">/);
 const app=page({now});await app.settle();app.run('window.tahoePublicCopy=true;'+signedOut);assert.match(el(app,'personalAlertStatus').textContent,/kept on the main Ridgepop site/);assert.equal(el(app,'emailOnMainSite').hidden,false);assert.match(el(app,'personalSignInHelp').textContent,/on the main site, where you can change them/);
 await app.run('restoreDevicePush()');assert.match(el(app,'notifyWatchStatus').textContent,/Home Screen/);assert.match(el(app,'pushActions').innerHTML,/Set up or test phone alerts/);
});


test('trip and rain background watches visibly separate local choices, server registration, checks and pending cancellation',async()=>{
 const app=page({now});await app.settle();
 const at=Date.parse(now),trip={kind:'storm-trip',route:'pair:Vallejo|Truckee',direction:'east',duration:180,horizon:6,expires:at+6*3600000};
 const rain={kind:'rain-break',area:'vallejo',expires:at+6*3600000};
 app.run('save("stormTripWatches",'+JSON.stringify([trip])+');save("rainBreakWatch",'+JSON.stringify(rain)+');save("pushWatchSyncPending",true);renderStormWatchReceipt();renderRainWatchReceipt()');
 const tripHtml=()=>el(app,'stormBackgroundStatus').innerHTML,rainHtml=()=>el(app,'stormRainWatchStatus').innerHTML,channels=()=>el(app,'channelRows').innerHTML;
 assert.match(tripHtml(),/Vallejo → Truckee/);
 assert.match(tripHtml(),/Entered drive estimate<\/small><b>180 min/);
 assert.match(tripHtml(),/Comparison horizon<\/small><b>6h/);
 assert.match(tripHtml(),/Expires<\/small><b>Dec 25, 3:15 PM PT/);
 assert.match(tripHtml(),/Saved locally · server registration unconfirmed/);
 assert.match(rainHtml(),/Saved locally · server registration unconfirmed/);
 assert.doesNotMatch(tripHtml(),/Server registration confirmed/);
 const response={enabled:true,watchCount:2,stormTrips:[{...trip,lastForecastCheck:new Date(at-60000).toISOString()},{...rain,lastForecastCheck:null}]};
 app.run('save("pushDeviceKey","synthetic-browser-only");save("pushWatchSyncPending",false);devicePushReceipt('+JSON.stringify(response)+')');
 assert.match(tripHtml(),/Server registration confirmed/);assert.match(tripHtml(),/Last forecast check Dec 25, 9:14 AM PT/);
 assert.match(tripHtml(),/Server reply received Dec 25, 9:15 AM PT/);
 assert.match(rainHtml(),/No forecast check recorded in the last server reply/);
 assert.match(channels(),/Trip window<\/th>.*?Registered · delivery unverified/);
 assert.match(channels(),/Vallejo rain break<\/th>/);
 // Local replacement and cancellation are not confirmation of server state.
 app.run('save("stormTripWatches",'+JSON.stringify([{...trip,duration:200}])+');save("rainBreakWatch",null);save("pushWatchSyncPending",true);renderStormWatchReceipt();renderRainWatchReceipt()');
 assert.match(tripHtml(),/200 min/);assert.match(tripHtml(),/Saved locally · server registration unconfirmed/);
 assert.match(tripHtml(),/Earlier server watches · cancellation or replacement unconfirmed/);
 assert.match(rainHtml(),/No active local rain-break watch/);assert.match(rainHtml(),/Earlier server watches · cancellation or replacement unconfirmed/);
 assert.match(channels(),/Trip window<\/th>.*?Change unconfirmed/);
 assert.match(channels(),/Vallejo rain break<\/th>.*?Change unconfirmed/);
 // A later matching acknowledgement removes the prior unmatched registrations.
 app.run('save("pushWatchSyncPending",false);devicePushReceipt('+JSON.stringify({enabled:true,watchCount:1,stormTrips:[{...trip,duration:200,lastForecastCheck:null}]})+')');
 assert.doesNotMatch(tripHtml(),/Earlier server watches/);assert.doesNotMatch(rainHtml(),/Earlier server watches/);
 app.run('pushStatusFailed=true;renderStormWatchReceipt();renderRainWatchReceipt()');
 assert.match(tripHtml(),/Last confirmed registration · current status unverified/);
 assert.match(tripHtml(),/Earlier registration receipts are shown only as history/);
 assert.match(channels(),/Trip window<\/th>.*?Last receipt · unverified/);
 // A negative or malformed disable reply must not make the UI say server removal succeeded.
 app.run('devicePushRequest=async()=>({enabled:true})');
 await app.run('disableDevicePush()');
 assert.equal(app.run('pushEnabled'),true);
 assert.match(el(app,'notifyWatchStatus').textContent,/Server removal not confirmed/);
 assert.doesNotMatch(el(app,'notifyWatchStatus').textContent,/Background push turned off/);
});
test('background service receipt distinguishes a failed, idle, delayed or invalid-clock cycle from device delivery',async()=>{
 const app=page({now});await app.settle();const config={configured:true,lastPoll:now,pollState:'idle'};
 app.run('renderPushServiceStatus('+JSON.stringify(config)+')');
 assert.match(el(app,'pushServiceStatus').textContent,/no active devices/);
 assert.match(el(app,'pushServiceStatus').textContent,/Device delivery requires a separate background test/);
 app.run('renderPushServiceStatus('+JSON.stringify({...config,pollState:'failed',lastPoll:'2026-12-25T17:00:00Z'})+')');
 assert.match(el(app,'pushServiceStatus').textContent,/last cycle failed · delayed/);
 app.run('renderPushServiceStatus('+JSON.stringify({...config,lastPoll:'2026-12-25T19:00:00Z'})+')');
 assert.match(el(app,'pushServiceStatus').textContent,/No valid completed background check reported/);
});
