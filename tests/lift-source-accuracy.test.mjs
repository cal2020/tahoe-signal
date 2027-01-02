import test from 'node:test';
import assert from 'node:assert/strict';
import {parseLiftFeed,RESORTS,parsePalisadesFeed,liftLabel} from '../worker/resorts.js';
import {parseVailOperations,parsePalOperations} from '../worker/lift-terrain.js';
import {northstarWrittenSnow} from '../worker/written-snow.js';

// The Dec 28 page summaries and named inventory counts are real. The markup,
// lift names, individual statuses and IDs are representative test records.
const clock='2026-12-28T11:42:00-08:00';
function page(id,headline,open,total,held,openTrails,totalTrails){
 const Lifts=Array.from({length:total},(_,Id)=>({Id,Name:'Lift '+Id,Status:Id<open?'Open':Id<open+held?'OnHold':'Closed'}));
 const Trails=Array.from({length:totalTrails},(_,Id)=>({Id,Name:'Trail '+Id,IsOpen:Id<openTrails,TrailType:'Skiing'}));
 const feed={ResortId:RESORTS[id].resortId,IsSuccessful:true,Date:clock,Lifts,GroomingAreas:[{Trails}]};
 return headline+'<script>FR.TerrainStatusFeed = '+JSON.stringify(feed)+'</script>';
}
function compare(id,html){
 const live=parseVailOperations(html,id),archive=parseLiftFeed(html,id);
 assert.deepEqual(live.publishedSummary,archive.publishedSummary);
 assert.equal(archive.open,live.lifts.filter(l=>l.status==='Open').length);
 assert.equal(archive.holds,live.lifts.filter(l=>l.status==='Hold').length);
 return archive;
}

test('Heavenly retains 11 running, 11 held and an untimed summary of 22/27 independently',()=>{
 const html=page('heavenly','<b>22</b> / <b>27</b> Lifts Open <a>See Lifts</a> 95/113 trails Open',11,27,11,95,113);
 const r=compare('heavenly',html);
 assert.deepEqual([r.open,r.holds,r.total],[11,11,27]);
 assert.deepEqual(r.publishedSummary,{lifts:{open:22,total:27},trails:{open:95,total:113},issuedAt:null,liftDifference:true,trailDifference:false,matchesOpenPlusHolds:true});
});

test('Kirkwood summary and named inventories disagree even with matching lift numerators',()=>{
 const r=compare('kirkwood',page('kirkwood','10&nbsp;/&nbsp;13 Lifts Open 84&#47;84 trails Open',10,12,2,109,110));
 assert.deepEqual([r.open,r.holds,r.total,r.terrain.open,r.terrain.total],[10,2,12,109,110]);
 assert.deepEqual(r.publishedSummary,{lifts:{open:10,total:13},trails:{open:84,total:84},issuedAt:null,liftDifference:true,trailDifference:true,matchesOpenPlusHolds:false});
});

test('Northstar corroborating operations retain separate dated provisional counts',()=>{
 const r=compare('northstar',page('northstar','13 / 19 Lifts Open 91 / 105 trails Open',13,19,0,91,105));
 assert.equal(r.publishedSummary.liftDifference,false);
 assert.equal(r.publishedSummary.trailDifference,false);
 const narrative='<b>December 28 2026</b> Snowfall in the past 24 hour: 0 inches <h3>Mountain Operations &amp; Terrain</h3> Currently there are 94 of 100 trails and 15 of 20 lifts open. These figures are provisional.';
 const read=text=>northstarWrittenSnow(text,null,Date.parse(clock));
 const n=read(narrative);
 assert.equal(n.reportDate,'2026-12-28');
 assert.equal(n.issuedAt,null);
 assert.equal(n.last24,'0');
 assert.deepEqual(n.operations,{trails:{open:94,total:100},lifts:{open:15,total:20},provisional:true});
 assert.equal(read(narrative.replace('15 of 20','21 of 20')).operations,undefined);
 assert.equal(read(narrative.replace('Mountain Operations','Weather Forecast')).operations,undefined);
 assert.equal(read(narrative.replace('provisional','planned')).operations,undefined);
});

test('missing, hidden, inconsistent and malformed page counts cannot overwrite lift states',()=>{
 for(const headline of ['','1/0 Lifts Open','25/23 Lifts Open','<script>2/2 Lifts Open</script>','<!--1/2 Lifts Open-->','1/2 Lifts Open 2/2 Lifts Open','<template>1/2 Lifts Open</template>','10/12/24 Lifts Open']){
  const r=compare('kirkwood',page('kirkwood',headline,0,2,1,0,0));
  assert.equal(r.publishedSummary,undefined);
  assert.equal(r.open,0);
 }
 const r=compare('kirkwood',page('kirkwood','0/2 Lifts Open 0/2 Lifts Open 3/0 Trails Open',0,2,1,0,0));
 assert.equal(r.publishedSummary.lifts.open,0);
 assert.equal(r.publishedSummary.trails,null);
 assert.equal(r.publishedSummary.liftDifference,false);
});

test('Alpine qualified service counts only with an open icon and keeps its limitations in both inventories',()=>{
 const windy={Id:993,Name:'Kangaroo',Status:'Windy Conditions',StatusEnglish:'windy_conditions',StatusIcon:'open'};
 const partial={Id:990,Name:'Treeline Cirque',Status:'Open to Mid-Station Only',StatusEnglish:'open_to_mid_station_only',StatusIcon:'open'};
 const feed={Resorts:[{Name:'Palisades Tahoe',LastUpdate:clock,MountainAreas:[
  {Name:'Palisades Peak',Lifts:[{Id:602,Name:'Headwall',Status:'Closed'}]},
  {Name:'Summit Peak',Lifts:[windy,partial,{...windy,Id:1,StatusIcon:undefined},{...partial,Id:2,StatusIcon:'closed'},
    {...windy,Id:3,Status:'Wind Hold',StatusEnglish:'wind_hold'},{...windy,Id:4,Status:'Closed',StatusEnglish:'closed'}]}
 ]}]};
 const combined=parsePalisadesFeed(feed).lift,[olympic,alpine]=parsePalOperations(feed);
 assert.deepEqual([combined.open,combined.holds],[2,1]);
 assert.equal(olympic.lifts[0].status,'Closed');
 assert.deepEqual(alpine.lifts.map(l=>l.status),['Open','Open','Unknown','Unknown','Hold','Closed']);
 for(const l of [windy,partial]){
  assert.equal(alpine.lifts.find(x=>x.id===String(l.Id)).rawStatus,l.Status);
  assert.equal(liftLabel(combined.lifts.find(x=>x.id===String(l.Id))),'Open · '+l.Status);
 }
});

test('recognizing previously unclassified Alpine service is silent and a subsequent shutdown still registers',async()=>{
 const {database}=await import('./database.mjs'),{recordResortData}=await import('../worker/resorts.js');
 const DB=database(),cfg={email_enabled:1,resorts:'["palisades"]',resort_kinds:'["lifts"]'};
 // Each actual operational change must have a distinct publisher issue clock.
 let issueSequence=0;
 const check=lift=>{
  const issue=new Date(Date.parse(clock)+60000*issueSequence++).toISOString();
  return recordResortData({DB},{resorts:[{id:'palisades',observedAt:issue,lift:{ok:true,lifts:[lift],issuedAt:issue,open:lift.status==='Open'?1:0,total:1},relay:{ok:true,posts:[],source:RESORTS.palisades.liftSource}}]},cfg);
 };
 const base={id:'990',name:'Treeline Cirque',status:'Unknown',rawStatus:'Open to Mid-Station Only',mountain:'Scott/Lakeview Peak',openTime:null,closeTime:null};
 await check(base);
 assert.equal((await check({...base,status:'Open',qualifiedOpen:true})).changes,0);
 assert.equal(DB.sql.prepare('SELECT count(*) n FROM email_outbox').get().n,0);
 assert.equal((await check({...base,status:'Closed',rawStatus:'Closed'})).changes,1);
});

test('strict operational clocks preserve the official long fractional-second offset and reject unknown or impossible times',async()=>{
 const {operationClock}=await import('../worker/resorts.js');
 assert.equal(operationClock('2026-12-31T07:41:38.7099442-07:00'),'2026-12-31T14:41:38.709Z');
 assert.equal(operationClock('2026-12-31T06:44:28-0800'),'2026-12-31T14:44:28.000Z');
 assert.equal(operationClock('/Date(1798728268000)/'),'2026-12-31T14:44:28.000Z');
 for(const clock of ['2026-12-31','2026-12-31T06:44:28','2026-02-30T06:44:28-0800','2026-12-31T24:00:00Z'])assert.equal(operationClock(clock),null);
 const input=page('heavenly','',1,2,0,1,2).replace(clock,'2026-12-28');
 assert.equal(parseVailOperations(input,'heavenly').issuedAt,null);
 assert.throws(()=>parseLiftFeed(input,'heavenly'),/timestamp unavailable/);
});
test('conflicting duplicate lift and trail records cannot be counted as running or open',()=>{
 const feed={IsSuccessful:true,ResortId:7,Date:clock,Lifts:[{Id:1,Name:'Chair',Status:'Closed'},{Id:1,Name:'Chair',Status:'Open'}],GroomingAreas:[{Trails:[{Id:2,Name:'Trail',TrailType:'Skiing',IsOpen:false},{Id:2,Name:'Trail',TrailType:'Skiing',IsOpen:true}]}]};
 const html=f=>'FR.TerrainStatusFeed = '+JSON.stringify(f);
 const r=parseVailOperations(html(feed),'heavenly');
 assert.equal(r.lifts.length,1);assert.equal(r.lifts[0].status,'Unknown');assert.equal(r.lifts[0].sourceConflict,true);assert.equal(r.terrain.open,0);assert.equal(r.terrain.unknown,1);
 assert.throws(()=>parseLiftFeed(html(feed),'heavenly'),/duplicate lift/);
 feed.Lifts.pop();const archive=parseLiftFeed(html(feed),'heavenly');
 assert.equal(archive.terrain.open,0);assert.equal(archive.terrain.unknown,1);
 const pal={Resorts:[{Name:'Palisades Tahoe',LastUpdate:clock,MountainAreas:[{Name:'Summit Peak',Lifts:[{Id:1,Name:'Chair',Status:'Closed'},{Id:1,Name:'Chair',Status:'Open'}]}]}]};
 assert.equal(parsePalOperations(pal)[1].lifts[0].status,'Unknown');assert.equal(parsePalisadesFeed(pal).lift.lifts[0].status,'Unknown');
});
