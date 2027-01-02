import test from 'node:test';
import assert from 'node:assert/strict';
import {roadSnapshot,CORRIDOR_NAMES} from '../worker/road-snapshot.js';
import {runMonitor,monitorAPI} from '../worker/monitor.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';

const now=Date.now(),at=offset=>new Date(now+offset*60000).toISOString();
const group=(status='Dry',offset=-2,extra={})=>({route:'SR-88',knownStretches:1,missingStretches:[],source:'https://www.nvroads.com/roadconditions',segments:[{id:'79244',segment:'From California border to US-395',direction:'Westbound',status,lastUpdated:at(offset)}],incidents:[],incidentsAt:at(0),...extra});
const snapshot=(g,readAt=at(0))=>roadSnapshot([],{retrievedAt:readAt,points:[]},{retrievedAt:readAt,incidents:[],coverage:[]},{retrievedAt:readAt,groups:[],approach88:{...g,incidentsAt:readAt}});
const event={id:'88-closure',roadway:'SR-88',direction:'Westbound',location:'Mottsville Lane',lanes:'All lanes closed',description:'Road closed',fullClosure:true,observedAt:at(-1)};
const read=async DB=>(await (await monitorAPI(new Request('https://example.test/api/monitor/latest'),{DB})).json()).lastRun;

test('NV-88 road receipt independently retains fresh closure during missing restriction coverage without promoting the subscriber state',async()=>{
 const DB=database(),data=snapshot(group('No Report',-90,{incidents:[event]}));
 assert.equal(Object.hasOwn(CORRIDOR_NAMES,'nv:SR-88'),true);
 assert.equal(data.roads.filter(r=>r.id==='nv:SR-88').length,1);
 assert.equal(data.roads.find(r=>r.id==='nv:SR-88').status,'unavailable');
 assert.equal(data.roads.some(r=>r.id==='88'),false);
 assert.match(data.coverage.approach88.report,/Closure notice.*Mottsville Lane/);
 assert.equal(data.coverage.approach88.restrictionsVerified,false);
 assert.equal(data.coverage.approach88.incidentsVerified,true);
 await runMonitor({DB},async()=>data);
 const last=await read(DB);
 assert.equal(last.approach88.comparison,'unverified');
 assert.equal(last.approach88.segments[0][1],at(-90));
 assert.equal(last.approach88.status,'closure');
 assert.equal(last.comparisonComplete,false);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE road='nv:SR-88'").get().n,0);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 const p=page({now:at(0)});await p.settle();
 p.run('Object.assign(state,{latestError:false,latestObserved:'+JSON.stringify(last.finished)+',latestApproach88:'+JSON.stringify(last.approach88)+'})');
 const html=p.run('wxApproach88Receipt()');
 assert.match(html,/NV-88 Kirkwood approach.*Closure notice.*Mottsville Lane.*Comparison unverified.*Restrictions unverified/s);
 assert.match(html,/From California border to US-395.*source.*PT/);
 assert.match(html,/href="https:\/\/www.nvroads.com\/roadconditions"/);
 assert.doesNotMatch(html,/No material change|PT PT/);
 p.run('state.latestError=true');assert.equal(p.run('wxApproach88Receipt()'),'');
});

test('NV-88 adjacent comparisons preserve matching evidence and do not infer reopening after source rollback or dispute',async()=>{
 const DB=database();
 const check=async g=>{
  // Keep fixture ordering deterministic without waiting for the cron interval.
  const current=DB.sql.prepare('SELECT COUNT(*) n FROM monitor_runs').get().n;
  DB.sql.prepare("UPDATE monitor_runs SET started=? WHERE id=(SELECT id FROM monitor_runs ORDER BY started DESC LIMIT 1)").run(new Date(now-60000+current).toISOString());
  await runMonitor({DB},async()=>snapshot(g,new Date(now-15000+current*100).toISOString()));return (await read(DB)).approach88;
 };
 assert.equal((await check(group())).comparison,'unverified');
 assert.equal((await check(group())).comparison,'unchanged');
 let change=await check(group('Road Closed',-1));
 assert.equal(change.comparison,'changed');assert.match(change.previousReport,/Dry/);
 change=await check(group('Dry',-1));
 assert.equal(change.comparison,'conflict');assert.match(change.previousReport,/Road Closed/);
 change=await check(group('Dry',-1));assert.equal(change.comparison,'conflict');assert.match(change.previousReport,/Road Closed/);
 assert.equal((await check(group('Dry',-3))).comparison,'unverified');
 assert.equal((await check(group('No Report',-3))).comparison,'unverified');
 assert.equal((await check(group('Dry',-1))).comparison,'unverified');
 assert.equal((await check(group('Dry',-1,{previousIncidents:[event]}))).incidentsVerified,false);
 const restored=await check(group('Dry',-1));assert.equal(restored.comparison,'unverified');
 const east={...group('Dry',-1),segments:[{...group('Dry',-1).segments[0],direction:'Eastbound'}]};
 assert.equal((await check(east)).comparison,'unverified'); // same ID, different direction
 assert.equal((await check(east)).comparison,'unchanged');
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE road='nv:SR-88' AND kind='change'").get().n,1);
 assert.ok(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE road='nv:SR-88' AND kind='baseline'").get().n>=1);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});
