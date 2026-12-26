import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
// An iPhone answers every request after a refusal with another refusal until the page is loaded again.
const IPHONE='Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const SAFARI=IPHONE+' Version/26.2 Mobile/15E148 Safari/604.1';
function refusing({wait=0,...device}={}){
 const asked=[];let view;
 device.geolocation={getCurrentPosition(yes,no){asked.push(view?.clock.now);if(view)view.clock.now+=wait;no({code:1})}};
 return {asked,open:options=>view=page({...options,device})};
}
const notice=view=>view.elements.get('globalLocationNotice'),help=view=>view.elements.get('locationHelp');
const words=view=>help(view).innerHTML.replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const tap=view=>view.elements.get('localUsePosition').onclick();

test('After a refusal the next try loads the page again, and only then asks',()=>{
 const session=new Map(),first=refusing(),view=first.open({session});
 assert.equal(first.asked.length,0,'opening the page must not ask for location');
 tap(view);assert.equal(first.asked.length,1);assert.equal(view.reloads.length,0);
 assert.equal(notice(view).hidden,false);assert.equal(help(view).hidden,false);
 tap(view);assert.equal(first.asked.length,1,'a second request on a refused page can only be refused');
 assert.equal(view.reloads.length,1);
 const again=refusing(),fresh=again.open({session,now:'2026-12-24T18:00:03Z'});
 assert.equal(again.asked.length,1,'the fresh page asks once, because of the tap before');
 assert.equal(session.has('tahoeLocationAgain'),false);
 const later=refusing();later.open({session,now:'2026-12-24T18:00:09Z'});
 assert.equal(later.asked.length,0,'an ordinary visit never asks');
 assert.equal(fresh.reloads.length,0);
});
test('The button in the help does the same, and an old mark is not used',()=>{
 const session=new Map(),first=refusing(),view=first.open({session});
 tap(view);assert.match(help(view).innerHTML,/data-location-again/);
 view.press({locationAgain:''});assert.equal(view.reloads.length,1);
 const late=refusing();late.open({session,now:'2026-12-24T18:05:00Z'});
 assert.equal(late.asked.length,0);assert.equal(session.has('tahoeLocationAgain'),false);
});
const HOME={userAgent:IPHONE+' Mobile/15E148',standalone:true};
test('A refused Home Screen app offers the areas and an icon that opens in Safari, not settings that may already be right',()=>{
 const phone=refusing(HOME),view=phone.open();tap(view);
 assert.equal(notice(view).textContent,'Your iPhone refused location for this Home Screen app.');
 assert.match(words(view),/even when every setting is right\. Tap where you are: South Lake Tahoe Truckee Heavenly Kirkwood Northstar Palisades Alpine Meadows Mt\. Rose/);
 assert.match(words(view),/Turn Open as Web App off/);assert.doesNotMatch(words(view),/Privacy & Security/);
 assert.match(words(view),/Phone notifications need the Home Screen app/);
 assert.equal(view.elements.get('locationDialogHelp').innerHTML,help(view).innerHTML);
 view.press({locationArea:'heavenly'});assert.equal(view.run('geoMap.focus.id'),'heavenly');assert.equal(help(view).hidden,true);
});
test('A Home Screen app that was refused leaves the iPhone alone for 24 hours unless asked',()=>{
 const stored=new Map(),first=refusing(HOME),view=first.open({stored:Object.fromEntries(stored)});tap(view);assert.equal(first.asked.length,1);
 tap(view);tap(view);assert.equal(first.asked.length,1,'more taps show the help and ask nothing');assert.equal(view.reloads.length,0);
 const kept=Object.fromEntries(view.storage);
 const evening=refusing(HOME),later=evening.open({stored:kept,now:'2026-12-25T17:59:00Z'});tap(later);
 assert.equal(evening.asked.length,0);assert.equal(help(later).hidden,false);
 later.press({locationAgain:''});assert.equal(later.reloads.length,1,'Ask again still asks');
 const after=refusing(HOME),fresh=after.open({stored:kept,session:later.session,now:'2026-12-25T17:59:03Z'});assert.equal(after.asked.length,1);
 const next=refusing(HOME),day=next.open({stored:Object.fromEntries(fresh.storage),now:'2026-12-26T18:00:00Z'});assert.equal(next.asked.length,0);
 tap(day);assert.equal(next.asked.length,1,'after a quiet day the iPhone may ask again');
});
test('Location that works in a Home Screen app clears the refusal',()=>{
 const device={...HOME,geolocation:{getCurrentPosition(yes){yes({coords:{latitude:38.93,longitude:-119.96,accuracy:20},timestamp:Date.parse('2026-12-26T18:00:00Z')})}}};
 const view=page({device,stored:{tahoeHomeLocationRefused:String(Date.parse('2026-12-24T18:00:00Z'))},now:'2026-12-26T18:00:00Z'});
 tap(view);assert.equal(view.run('geoMap.focus.kind'),'device');assert.equal(view.storage.has('tahoeHomeLocationRefused'),false);
});
test('Safari, another app’s browser and a computer each get advice that fits',()=>{
 const safari=refusing({userAgent:SAFARI}).open();tap(safari);
 assert.match(words(safari),/Safari Websites/);assert.doesNotMatch(words(safari),/Home Screen/);
 const inApp=refusing({userAgent:IPHONE+' Mobile/15E148'}).open();tap(inApp);
 assert.match(words(inApp),/another app’s built-in browser\. Open this page in Safari/);assert.match(words(inApp),/Or tap where you are: South Lake Tahoe/);assert.doesNotMatch(words(inApp),/Safari Websites/);
 const ipad=refusing({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15',platform:'MacIntel',maxTouchPoints:5}).open();tap(ipad);
 assert.equal(notice(ipad).textContent,'Your iPad refused location without asking you.');
 const mac=refusing({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/143.0',platform:'MacIntel',maxTouchPoints:0}).open();tap(mac);
 assert.equal(notice(mac).textContent,'Your browser blocks location for this site.');assert.doesNotMatch(words(mac),/iPhone|iPad|Settings ›/);
});
test('Someone who chose Don’t Allow can simply be asked again, without a list of settings',()=>{
 const view=refusing({userAgent:SAFARI,wait:3000}).open();tap(view);
 assert.equal(notice(view).textContent,'Location permission was not granted.');
 assert.equal(words(view),'Reload and ask again Close');
});
test('Choosing an area or closing the message takes the help away',()=>{
 const view=refusing({userAgent:SAFARI}).open();tap(view);
 view.press({locationDismiss:''});assert.equal(help(view).hidden,true);assert.equal(notice(view).hidden,true);
 const other=refusing({userAgent:SAFARI}).open();tap(other);assert.equal(help(other).hidden,false);
 other.run("setLocalFocus(focusArea('heavenly'))");assert.equal(help(other).hidden,true);assert.equal(help(other).innerHTML,'');
});
