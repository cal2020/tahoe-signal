import test from 'node:test';
import assert from 'node:assert/strict';
import {page,mountain} from './page-harness.mjs';
import {pushChange,pushSnapshot} from '../worker/push.js';
const now='2026-12-29T01:30:00Z',ms=Date.parse(now),day='2026-12-28';
test('L03: Highlands hotel gondola open after ski chairs stop, current listing remains transport not skiing',async()=>{
 const p=page({now});await p.settle();
 const r=mountain(p.run,'northstar',{'*':'Closed',3570:'Open'},{now:ms,closeTime:'4:00 PM'}),g=r.lifts.find(l=>l.id==='3570');g.closeTime='8:00 PM';
 p.run('liftView.reports.northstar='+JSON.stringify(r)+';liftView.selected="northstar";liftView.attempted=true;dayPlanSeen={};downloadedSkiClosures=[];downloadedSkiPlans=[];');
 assert.match(p.run("northstarTransportLabel('northstar',liftView.reports.northstar)"),/Highlands Gondola Open · Village ↔ Ritz-Carlton transport only · 0 ski lifts listed open/);
 assert.match(p.run("liftRunningSummary(liftView.reports.northstar)"),/1\/.*lifts open.*transport only.*0 ski lifts listed open/);
 assert.equal(p.run("accessFrom('northstar','village',liftView.reports,'any').anyOpen"),false);
 assert.notEqual(p.run("dayPlanBasis('northstar',dayPlanToday()).mode"),'live');
 assert.match(p.run("wxLiftCell('northstar',liftView.reports.northstar)"),/transport only.*0 ski lifts listed open/);
 p.run('renderLiftTerrain()');
 assert.match(p.elements.get('liftSummary').innerHTML,/Opening of this gondola alone does not reopen skiing.*7:45 AM–8 PM PT.*8–11 PM PT.*Actual trips, capacity and last ride not confirmed/);
 assert.match(p.elements.get('liftList').innerHTML,/Transport only · Village ↔ Ritz-Carlton; not ski access/);
 assert.match(p.elements.get('liftSummary').innerHTML,/northstarcalifornia\.com\/explore-the-resort\/about-the-resort\/hours-of-operation/);
});
test('Northstar named transport opening sends only transport update; deep link retains exact lift name, identical snapshots do not alert',()=>{
 const w={kind:'lifts',area:'northstar',point:'3570'},old={__issue:'2026-12-31T17:00:00Z',__ids:{'Highlands Gondola':'3570'},'Highlands Gondola':'Closed'},next={...old,__issue:'2026-12-31T17:05:00Z','Highlands Gondola':'Open'};
 const e=pushChange(w,old,next,ms);assert.match(e.body,/Highlands Gondola \(Village–Ritz transport only, not skiing\): Closed → Open/);
 assert.match(e.url,/Highlands%20Gondola$/);assert.equal(pushChange(w,next,next,ms),null);
 assert.doesNotMatch(e.body,/skiing reopened|skiing open/);
 const ordinary=pushChange({kind:'lifts',area:'northstar'},{__issue:old.__issue,__ids:{'Village Express':'1'},'Village Express':'Closed'},{__issue:next.__issue,__ids:{'Village Express':'1'},'Village Express':'Open'},ms);assert.doesNotMatch(ordinary.body,/transport only/);
});
test('missing status or stale transport report never establishes current lift service; unknown ski states remain unknown',async()=>{
 const p=page({now});await p.settle();
 const r=mountain(p.run,'northstar',{'*':'Closed',3570:'Open',3613:'Unknown'},{now:ms,minutesAgo:200});
 assert.match(p.run("northstarTransportLabel('northstar',"+JSON.stringify(r)+")"),/Prior listing.*0 ski lifts listed open; additional ski lift states unverified/);
 assert.equal(p.run("northstarTransportLabel('heavenly',"+JSON.stringify(r)+")"),'');
});
