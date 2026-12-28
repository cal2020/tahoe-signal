import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from "./page-harness.mjs";
import {fetchStormBrief} from "../worker/storms.js";
import {publishedSnowRanges,sumPublishedSnowRanges} from '../worker/forecast-ranges.js';

const updateTime='2026-12-28T11:16:00-08:00',now=Date.parse(updateTime)+60000;
const start='2026-12-29T06:00:00-08:00',end='2026-12-31T18:00:00-08:00';
const boundary=i=>new Date(Date.parse(start)+i*12*3600000).toISOString();
const period=(amount,i=0)=>({name:'Period '+i,startTime:boundary(i),endTime:boundary(i+1),
 detailedForecast:'Snow. Winds gusting to 80 mph. New snow accumulation of '+amount+' possible.'});
const ranges=(periods,fields={})=>publishedSnowRanges({updateTime,elevation:{unitCode:'wmoUnit:m',value:2520},periods,...fields},now);
const sum=periods=>sumPublishedSnowRanges(ranges(periods),start,end);

test('Kirkwood area, Dec 28 issuance: only five complete Tue–Thu daytime periods enter the partial forecast',()=>{
 // NWS 4 miles W of Carson Pass, 8268 ft, 11:16 am PST on Dec 28, 2026.
 // https://forecast.weather.gov/MapClick.php?lat=38.6848&lon=-120.0656
 const periods=['3 to 5','19 to 25','16 to 22','17 to 23','15 to 21'].map((v,i)=>period(v+' inches',i));
 const forecast=ranges([period('2 to 4 inches',-1),...periods,{...period('3 to 5 inches',5),detailedForecast:'Snow showers.'}]);
 assert.equal(forecast.periods[1].wording,'New snow accumulation of 3 to 5 inches possible.');
 assert.deepEqual(sumPublishedSnowRanges(forecast,start,end),{
  startTime:start,endTime:end,lowInches:70,highInches:96,periodCount:5,issuedAt:updateTime,gridElevationFt:8268
 });
 assert.equal(sumPublishedSnowRanges(forecast,start,boundary(6)),null);
});

test('decimals, genuine zeros and feet are converted without inventing missing bounds',()=>{
 const forecast=ranges(['0 to 1 inch','1–2 feet','0.25 to 0.5 inches'].map(period));
 assert.deepEqual(forecast.periods.map(p=>[p.lowInches,p.highInches]),[[0,1],[12,24],[0.25,0.5]]);
 assert.equal(sumPublishedSnowRanges(forecast,start,boundary(3)).lowInches,12.25);
});

test('ignore snow levels, ice, storm totals, equivocal language and multiple estimates',()=>{
 const noBounds=['New ice accumulation of 1 to 2 inches possible.','Snow level 6500 feet. Rain 1 to 2 inches.',
 'Total snow accumulation of 12 to 14 inches possible.','Little or no snow accumulation expected.',
 'New snow accumulation of around an inch possible.','New snow accumulation of less than half an inch possible.',
 'New snow accumulation of 5 to 3 inches possible.','New snow accumulation of 5 to 6 inches possible above 8000 ft.',
 'New snow accumulation of 1 to 3 inches possible. New snow accumulation of 4 to 8 inches possible.'];
 const forecast=ranges(noBounds.map((detailedForecast,i)=>({...period('',i),detailedForecast})));
 assert.ok(forecast.periods.every(p=>p.lowInches===null&&p.highInches===null));
 assert.equal(forecast.periods[4].wording,noBounds[4]);
});

test('gaps, overlaps, duplicates, malformed timestamps or a partial edge invalidate the requested sum',()=>{
 const p=Array.from({length:5},(_,i)=>period('2 to 5 inches',i));
 assert.ok(sum(p));
 assert.equal(sum(p.slice(1)),null);
 assert.equal(sum([...p,p[4]]),null);
 for(const edits of [{endTime:boundary(4)},{startTime:boundary(1)},{startTime:'2026-12-29T06:00:00'},{endTime:'2026-11-31T18:00Z'},{detailedForecast:'Snow likely.'}]){
  assert.equal(sum(p.map((v,i)=>i===2?{...v,...edits}:v)),null);
 }
 assert.equal(sumPublishedSnowRanges(ranges(p),'2026-12-29T10:00:00-08:00',end),null);
 assert.equal(sumPublishedSnowRanges(ranges(p),start,'2026-12-31T15:00:00-08:00'),null);
});

test('unknown elevation, future or stale issuance and malformed payloads cannot become a current range',()=>{
 const p=[period('1 to 2 inches')];
 for(const fields of [{elevation:null},{elevation:{value:1234,unitCode:'unknown'}},{updateTime:null},{updateTime:end},{updateTime:'2026-12-26T12:00:00Z'}]){
  assert.equal(sumPublishedSnowRanges(ranges(p,fields),start,boundary(1)),null);
 }
 assert.deepEqual(publishedSnowRanges(null,now),{issuedAt:null,gridElevationFt:null,stale:true,unavailable:true,periods:[]});
});

test('six independent point requests, an Alpine outage and a stale page never manufacture ranges',async()=>{
 const urls=new Set();
 const brief=await fetchStormBrief(async url=>{
  if(!url.endsWith('/forecast'))return {};
  urls.add(url);
  if(url.endsWith('STO/89,85/forecast'))throw Error('Alpine source offline');
  return {properties:{updateTime,elevation:{unitCode:'wmoUnit:m',value:2520},periods:[period('2 to 4 inches')]}};
 },now);
 assert.equal(urls.size,6);
 assert.equal(brief.reports.filter(r=>r.snowRanges.periods.length).length,5);
 const a=page({now:new Date(now).toISOString()});await a.settle();
 a.run('wxState.failed=false;wxState.data='+JSON.stringify(brief));
 const render=id=>a.run("wxRanges(wxState.data.reports.find(r=>r.id==='"+id+"'))");
 assert.match(render('alpine'),/range unavailable/);
 assert.match(render('palisades'),/2–4″/);
 assert.match(render('kirkwood'),/8,268 ft/);
 a.run("wxState.data.retrievedAt='"+new Date(now-16*60000).toISOString()+"'");
 assert.match(render('kirkwood'),/range unavailable/);
});

// Use a synthetic alert whose effective time aligns with an entire point period.
// A continuation can otherwise produce a plausible, incomplete sum.
const forecastPeriods=Array.from({length:5},(_,i)=>period('2 to 4 inches',i));
const issued={status:'Actual',event:'Winter Storm Warning',messageType:'Alert',
 sent:'2026-12-28T01:00:00-08:00',onset:boundary(0),ends:boundary(5),expires:boundary(4),
 parameters:{VTEC:['/O.NEW.KSTO.WS.W.0012.261229T1400Z-270101T0200Z/']}};
const continuation={...issued,messageType:'Update',sent:updateTime,onset:boundary(1),effective:boundary(1),
 parameters:{VTEC:['/O.CON.KSTO.WS.W.0012.000000T0000Z-270101T0200Z/']}};
async function rangeBrief(alert,history=[],point={}){
 const alerts=rows=>({features:rows.map(properties=>({properties}))});
 const brief=await fetchStormBrief(url=>{
  if(url.includes('/alerts/active?'))return alerts([alert]);
  if(url.includes('/alerts?'))return alerts(history);
  if(url.endsWith('/forecast'))return {properties:{updateTime,elevation:{unitCode:'wmoUnit:m',value:2616},periods:forecastPeriods,...point}};
  return {};
 },now);
 return brief.reports[0];
}

test('a verified start permits an exact alert-window sum at the point elevation',async()=>{
 const {event,snowRanges}=await rangeBrief(issued);
 assert.equal(event.startVerified,true);
 assert.deepEqual(snowRanges.eventRange,{startTime:boundary(0),endTime:boundary(5),periodCount:5,lowInches:10,highInches:20,gridElevationFt:8583,issuedAt:updateTime});
});

test('unverified continuation and missing or invalid onset do not turn effective time into an alert total',async()=>{
 for(const alert of [continuation,{...issued,onset:null,effective:boundary(0)},{...issued,onset:'2026-12-29T14:00',effective:boundary(0)}]){
  const {event,snowRanges}=await rangeBrief(alert);
  assert.equal(event.startVerified,false);
  assert.equal(snowRanges.eventRange,null);
  assert.equal(snowRanges.periods[1].lowInches,2);
 }
 const invalidHistory=[{...issued,onset:'2026-12-29T14:00'}, {...issued,parameters:{VTEC:['/O.NEW.KSTO.WS.W.0099.261229T1400Z-270101T0200Z/']}}];
 assert.equal((await rangeBrief(continuation,invalidHistory)).snowRanges.eventRange,null);
});

test('only the matching original alert can restore an unknown start, with the latest verified end retained',async()=>{
 const {event,snowRanges}=await rangeBrief({...continuation,ends:boundary(4)},[issued]);
 assert.equal(event.startVerified,true);
 assert.equal(event.start,boundary(0));
 assert.equal(event.originalEnd,boundary(5));
 assert.equal(snowRanges.eventRange.endTime,boundary(4));
 assert.equal(snowRanges.eventRange.periodCount,4);
 assert.equal(snowRanges.eventRange.highInches,16);
});

test('unusable point fields never gain numbers from a good warning',async()=>{
 for(const bad of [{elevation:{unitCode:'wmoUnit:m',value:'2616'}},{periods:{}},{periods:[...forecastPeriods,null]},
  {periods:[{...forecastPeriods[0],endTime:'2026-12-29T24:00:00Z'},...forecastPeriods.slice(1)]},
  {updateTime:'2026-12-28T11:16:00'}]){
  const {event,snowRanges}=await rangeBrief(issued,[],bad);
  assert.equal(event.startVerified,true);
  assert.equal(snowRanges.eventRange,null);
 }
});

test('one-sided terms remain wording only, and explicit between bounds keep both numbers and source text',()=>{
 const first=period('less than half an inch'),second=period('between 1.5 and 3 inches',1);
 const f=ranges([second,first]);
 assert.equal(f.unavailable,false);
 assert.equal(f.periods[0].wording,'New snow accumulation of less than half an inch possible.');
 assert.equal(f.periods[0].lowInches,null);
 assert.equal(f.periods[0].highInches,null);
 assert.equal(f.periods[1].wording,'New snow accumulation of between 1.5 and 3 inches possible.');
 assert.equal(f.periods[1].lowInches,1.5);
 assert.equal(f.periods[1].highInches,3);
 assert.equal(sumPublishedSnowRanges(f,boundary(0),boundary(2)),null);
});

test('invalid point chronology, elevation or freshness also suppresses individual period ranges',async()=>{
 const first=period('2 to 5 inches'),second=period('1 to 2 inches',1);
 for(const fields of [
  {periods:[first,first]}, {periods:[first,{...second,startTime:'2026-12-29T15:00:00-08:00'}]},
  {periods:[first,null]}, {periods:[period('2 to 5 inches',-4)]},
  {updateTime:'2026-12-27T15:00:00-08:00'}, {elevation:null}, {elevation:{unitCode:'wmoUnit:m',value:-1}}
 ]){
  const {snowRanges}=await rangeBrief(issued,[],fields);
  assert.equal(snowRanges.unavailable,true);
  assert.deepEqual(snowRanges.periods,[]);
  assert.equal(snowRanges.eventRange,null);
 }
});
