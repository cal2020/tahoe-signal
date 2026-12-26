import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';

const IPHONE='Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const SAFARI=IPHONE+' Version/26.2 Mobile/15E148 Safari/604.1';
const el=(v,id)=>v.elements.get(id);
const dialog=v=>el(v,'locationDialog'),status=v=>el(v,'locationDialogStatus').textContent;
const help=v=>el(v,'locationDialogHelp').innerHTML;
const tap=v=>el(v,'localUsePosition').onclick();
const retry=v=>el(v,'dialogUsePosition').onclick();
const select=(v,value)=>el(v,'localAreaSelect').onchange({target:{value}});
const fix=timestamp=>({coords:{latitude:38.9416,longitude:-119.9772,accuracy:22},timestamp});
function phone(opts={},device={}){
 const calls=[];
 const v=page({...opts,device:{userAgent:SAFARI,geolocation:{getCurrentPosition(yes,no){calls.push({yes,no})}},...device}});
 return Object.assign(v,{calls});
}
function refuse(v){
 tap(v);
 v.calls.at(-1).no({code:1});
 assert.equal(dialog(v).open,true);
 assert.equal(el(v,'localUsePosition').disabled,false);
}
test('On iPhone the explicit retry loads a fresh document once and retains the four-day forecast',()=>{
 const session=new Map(),v=phone({session});
 assert.equal(v.calls.length,0);
 v.run('geoMap.snowDays=4');
 refuse(v);
 assert.match(status(v),/access is blocked/);
 assert.match(help(v),/Website Settings/);
 assert.equal(el(v,'dialogUsePosition').textContent,'Reload & retry');
 assert.equal(v.reloads.length,0);
 retry(v);assert.equal(v.calls.length,1);assert.equal(v.reloads.length,1);
 assert.deepEqual(Object.keys(JSON.parse(session.get('tahoeLocationAgain'))),['at','snowDays','pastDays']);
 const fresh=phone({session,navigation:'reload',now:'2026-12-24T18:00:03Z'});
 assert.equal(fresh.calls.length,1);
 assert.equal(fresh.run('geoMap.snowDays'),4);
 assert.equal(session.has('tahoeLocationAgain'),false);
 fresh.calls[0].yes(fix(fresh.clock.now));
 assert.equal(fresh.run('geoMap.focus.kind'),'device');
 assert.equal(fresh.run('closestFocusMountain()'),'heavenly');
 assert.equal(el(fresh,'localUsePosition').textContent,'Update location');
 assert.equal(dialog(fresh).open,false);
 assert.equal(phone({session,navigation:'reload'}).calls.length,0);
});
test('A second refusal never retries on its own and a manual choice survives a normal visit',()=>{
 const v=phone();v.run('geoMap.pastDays=2');refuse(v);retry(v);
 const fresh=phone({session:v.session,navigation:'reload'});
 assert.equal(fresh.run('geoMap.pastDays'),2);
 fresh.calls[0].no({code:1});
 assert.equal(fresh.calls.length,1);assert.equal(fresh.reloads.length,0);
 select(fresh,'south-lake');
 assert.equal(dialog(fresh).open,false);assert.equal(help(fresh),'');assert.equal(status(fresh),'');
 const later=phone({stored:Object.fromEntries(fresh.storage),session:fresh.session});
 assert.equal(el(later,'globalFocusLabel').textContent,'South Lake Tahoe');
 assert.equal(later.calls.length,0);
});
test('Expired, unrelated and malformed retry markers do not ask on startup',()=>{
 for(const [navigation,now,raw] of [['reload','2026-12-24T18:01:00Z'],['navigate'],['back_forward'],['reload',undefined,'{']]){
  const session=new Map([['tahoeLocationAgain',raw||JSON.stringify({at:Date.parse('2026-12-24T18:00:00Z')})]]);
  const v=phone({session,now,navigation});
  assert.equal(v.calls.length,0);assert.equal(session.has('tahoeLocationAgain'),false);
 }
});
test('No timing guess, duplicate errors or persistent denial after dismissal',()=>{
 for(const wait of [5,3500]){
  const v=phone();tap(v);v.clock.now+=wait;v.calls[0].no({code:1});
  assert.match(help(v),/Website Settings/);
  assert.match(help(v),/Safari Websites/);
  assert.doesNotMatch(help(v)+status(v),/without asking|24 hours|Home Screen/);
  el(v,'closeLocationDialog').onclick();
  assert.equal(dialog(v).open,false);assert.equal(status(v),'');assert.equal(help(v),'');
  assert.doesNotMatch(el(v,'localFocusStatus').textContent,/blocked|refused|permission/i);
  assert.equal(el(v,'globalLocationNotice'),undefined);
 }
});
test('Home Screen and built-in browsers offer Safari with a clean, shareable URL',async()=>{
 for(const standalone of [true,false]){
  const v=phone({},{userAgent:IPHONE+' Mobile/15E148',standalone});
  refuse(v);assert.match(help(v),/Safari/);assert.match(help(v),/Copy site link/);
  if(standalone)assert.match(help(v),/Home Screen/);
  const button={};await el(v,'locationDialogHelp').onclick({target:{closest:()=>button}});
  assert.deepEqual(v.shared,['https://tahoe-signal.escape4242.chatgpt.site/']);
  assert.equal(button.textContent,'Link copied');
 }
});
test('iPad with desktop UA gets mobile help and desktop Chrome can try again on the current page',()=>{
 const ipad=phone({},{userAgent:'Macintosh Version/26 Safari/605',platform:'MacIntel',maxTouchPoints:5});
 refuse(ipad);assert.match(help(ipad),/Safari Websites/);
 const chrome=phone({},{userAgent:'Macintosh Chrome/143 Safari/605',platform:'MacIntel',maxTouchPoints:0});
 refuse(chrome);assert.doesNotMatch(help(chrome),/Safari/);
 retry(chrome);assert.equal(chrome.calls.length,2);assert.equal(chrome.reloads.length,0);
});
test('An embedding policy, insecure page and missing API do not masquerade as a denied prompt',()=>{
 for(const [setup,expected] of [
  ['document.featurePolicy={allowsFeature:()=>false}',/view blocks/],
  ['window.isSecureContext=false',/secure page/],
  ['delete navigator.geolocation',/browser cannot/]
 ]){
  const v=phone();v.run(setup);tap(v);
  assert.match(status(v),expected);assert.equal(v.calls.length,0);
  assert.equal(el(v,'dialogUsePosition').hidden,true);
  select(v,'heavenly');assert.equal(v.run('geoMap.focus.id'),'heavenly');
 }
 const framed=phone();framed.run('window.top={}');refuse(framed);
 assert.match(help(framed),/Copy site link/);assert.equal(el(framed,'dialogUsePosition').hidden,true);
});
test('A late denial or success cannot replace a choice, reopen the dialog or force the next tap to reload',()=>{
 const v=phone();tap(v);tap(v);assert.equal(v.calls.length,1);
 el(v,'globalLocationPicker').onclick();select(v,'northstar');
 v.calls[0].no({code:1});v.calls[0].yes(fix(v.clock.now));
 assert.equal(v.run('geoMap.focus.id'),'northstar');assert.equal(dialog(v).open,false);
 tap(v);assert.equal(v.calls.length,2);assert.equal(v.reloads.length,0);
 v.calls[1].yes(fix(v.clock.now));assert.equal(v.run('geoMap.focus.kind'),'device');
});
test('Closing the dialog cancels a pending request and a stalled request cannot lock controls',()=>{
 const v=phone();el(v,'globalLocationPicker').onclick();retry(v);
 el(v,'closeLocationDialog').onclick();v.calls[0].no({code:1});assert.equal(dialog(v).open,false);
 v.run('setTimeout=(fn,ms)=>{if(ms===30000)window.timeout=fn}');
 tap(v);assert.equal(el(v,'localUsePosition').disabled,true);
 v.run('window.timeout()');assert.match(status(v),/timed out/);
 assert.equal(el(v,'localUsePosition').disabled,false);
 retry(v);assert.equal(v.calls.length,3);v.calls[1].yes(fix(v.clock.now));
 assert.equal(v.run('geoMap.focus'),null);
 v.calls[2].no({code:2});assert.match(status(v),/couldn’t get/);
});
test('Timeout, invalid positions, exceptions and storage failures leave an accessible area picker',()=>{
 const v=phone();tap(v);v.calls[0].no({code:3});assert.match(status(v),/timed out/);
 retry(v);v.calls[1].yes({coords:{latitude:95,longitude:5},timestamp:v.clock.now});assert.match(status(v),/couldn’t get/);
 v.run("navigator.geolocation.getCurrentPosition=()=>{throw {name:'SecurityError'}};sessionStorage.setItem=()=>{throw Error('blocked')}");
 retry(v);assert.match(status(v),/blocked/);retry(v);assert.match(status(v),/After reloading/);
 assert.equal(v.reloads.length,0);retry(v);assert.equal(v.reloads.length,1);
 assert.equal(v.session.has('tahoeLocationAgain'),false);
});
test('A resumed tab or revoked permission drops the precise fix but keeps the nearest named area',()=>{
 for(const reason of ['resume','denied']){
  const v=phone();tap(v);v.calls[0].yes(fix(v.clock.now));
  assert.equal(v.session.has('tahoeFocusGPS'),true);
  if(reason==='resume'){v.clock.now+=31*60000;v.dispatch('visibilitychange')}
  else refuse(v);
  assert.equal(v.session.has('tahoeFocusGPS'),false);
  assert.equal(v.run('geoMap.focus.kind'),'area');
  assert.equal(v.run('geoMap.focus.id'),'south-lake');
  assert.equal(v.run('geoMap.focus.fromDevice'),true);
  assert.doesNotMatch(v.storage.get('tahoeFocusArea'),/lat|lon|38\.94/);
 }
});
