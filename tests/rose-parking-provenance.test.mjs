import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchSnowReports,parseRosePageSnow} from '../worker/snow.js';
import {page} from './page-harness.mjs';
const now='2027-01-01T08:35:00Z',date='December 31, 2026 6:32 pm',xmlURL='https://skirose.com/feed/snow-report-xml',pageURL='https://skirose.com/snow-report/';
const xml=(s='Closed',time=date)=>'<Skirose><Updated_Time>'+time+'</Updated_Time><New_Snow>26-28</New_Snow><Base_Depth>64-80</Base_Depth><Storm_Total>53-58</Storm_Total><Season_Total>178-208</Season_Total><Main_Lot_Parking>Open</Main_Lot_Parking><Winters_Creek_Parking>'+s+'</Winters_Creek_Parking></Skirose>';
const card=(time=date)=>'<div class="weather-card summary-stat">'+[['26-28','New Snow'],['53-58','Storm Total'],['64-80','Base Depth'],['178-208','Season Total']].map(([v,k])=>'<div><h2 class="stat">'+v+'</h2><p class="subtitle">'+k+'</p></div>').join('')+'</div><div class="weather-updated">Updated: '+time+'</div>';
const lot=(name,status)=>'<div class="column column-parking-name"><div class="flexy parking-name"><div class="rose-name">'+name+'</div></div></div><div class="column column-parking-status"><span>'+status+'</span></div>';
const note='<div id="mountain-notes" class="report-block mountain-notes"><div class="report-title pad-12"><h3 class="white">Mountain Notes</h3></div><div class="report-data flexy"><div class="flex-cell pad-12"><p><span>Winters Creek Parking TBD.</span><br />Will depend on NDOT Progress tonight.</p></div></div></div>';
const html=(s='Closed',time=date)=>card(time)+note+lot('Main Lot Parking','Open')+lot('Winters Creek Parking',s);
async function read(x=xml(),h=html()){const f=await fetchSnowReports(async url=>{if(url===xmlURL)return x;if(url===pageURL)return h;throw Error('unavailable')});return f.reports.find(r=>r.id==='rose')}
test('direct Rose Dec 31 shape preserves both lot lists and pending undated road-work dependency',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse(now)});
 const r=await read();
 assert.deepEqual(r.parking,[{name:'Main lot',status:'Open'},{name:'Winters Creek',status:'Closed'}]);
 assert.equal(r.parkingIssuedAt,'2027-01-01T02:32:00.000Z');assert.equal(r.parkingSources.length,2);
 assert.equal(r.parkingNote.issuedAt,null);assert.equal(r.parkingNote.targetDate,null);assert.equal(r.parkingNote.source,pageURL);assert.equal(r.parkingNote.dependsOn,'NDOT progress');
 assert.equal(parseRosePageSnow(card()+ '<!--'+note+lot('Main Lot Parking','Open')+'-->').parkingNote,undefined);
 assert.equal(parseRosePageSnow(html()+lot('Winters Creek Parking','Open')).parking.some(p=>p.name==='Winters Creek'),false);
 const noCard=await read(xml(),note);assert.equal(noCard.parkingNote.state,'pending');assert.equal(noCard.parkingSources[1].unavailable,true);
});
test('same-clock contradictory lot listings preserve both source states without reporting a current reopening',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse(now)});
 const r=await read(xml('Closed'),html('Open'));const lot=r.parking.find(p=>p.name==='Winters Creek');
 assert.equal(lot.status,'Disputed');assert.deepEqual(lot.sourceStates,[{source:xmlURL,status:'Closed'},{source:pageURL,status:'Open'}]);
 const newer=await read(xml('Closed'),html('Open','January 1, 2027 12:30 am'));assert.equal(newer.parking.find(p=>p.name==='Winters Creek').status,'Open');assert.equal(newer.parkingIssuedAt,'2027-01-01T08:30:00.000Z');
 assert.equal(newer.parkingSources[0].parking[1].status,'Closed');
});
test('prior-day or unknown lot report clock never becomes live through retrieval; prior restrictive lot remains a check constraint',async()=>{
 const p=page({now});await p.settle();
 const r={id:'rose',source:xmlURL,issuedAt:'2027-01-01T02:32:00.000Z',observedAt:now,parkingIssuedAt:'2027-01-01T02:32:00.000Z',parkingCheckedAt:now,previousDay:true,parking:[{name:'Main lot',status:'Open'},{name:'Winters Creek',status:'Closed'}],parkingNote:{source:pageURL,lot:'Winters Creek',state:'pending',dependsOn:'NDOT progress',issuedAt:null,targetDate:null,checkedAt:now}};
 p.run('snowFocusFailed=false;snowSnapshot={reports:['+JSON.stringify(r)+']}');
 assert.equal(p.run("tripResortEvidence('rose','winters',dayPlanToday()).selectedFull"),false);
 assert.equal(p.run("tripResortEvidence('rose','winters',dayPlanToday()).unresolvedLot"),true);
 assert.equal(p.run("tripResortEvidence('rose','main',dayPlanToday()).unresolvedLot"),false);
 const h=p.run("tripLatestParking('rose','winters')");
 assert.match(h,/Earlier or unverified listing; current lot status unknown/);assert.match(h,/Report issued/);assert.match(h,/NDOT progress/);assert.match(h,/Note date and time unverified/);assert.match(h,/Not a reopening/);
 assert.match(p.run("tripResortConstraintMarkup('rose','winters',dayPlanToday())"),/verify current parking before driving/);
 p.run("snowSnapshot.reports[0].parkingIssuedAt=null");assert.equal(p.run("tripResortEvidence('rose','winters',dayPlanToday()).lotsCurrent"),false);
 p.run("snowSnapshot.reports[0].parkingIssuedAt=new Date().toISOString();delete snowSnapshot.reports[0].parkingNote");assert.equal(p.run("tripResortEvidence('rose','winters',dayPlanToday()).selectedFull"),true);
 p.run("snowSnapshot.reports[0].parking[1].status='Disputed'");assert.equal(p.run("tripResortEvidence('rose','winters',dayPlanToday()).unresolvedLot"),true);
});
test('actual snow panel renders the written advisory even if numeric forecast widget is absent',async()=>{
 const p=page({now});await p.settle();
 const h={id:'heavenly',source:'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',unavailable:true,stations:[],forecast:{writtenCheck:{status:'no-dated-snowfall',checkedAt:now},advisory:{scope:'resort-commentary',issuedAt:'2027-01-01T00:30:00Z',checkedAt:now,previousDay:true,heavySnowExpected:true}}};
 p.run("state.selectedResort='heavenly';drawSnowReports({reports:["+JSON.stringify(h)+"]})");
 assert.match(p.elements.get('snowReports').innerHTML,/Resort weather and access note/);
 assert.match(p.elements.get('snowReports').innerHTML,/Snow widget unavailable/);
});

test('hourly parking publication change is separate from measured snow and current road status',async t=>{
 const {captureResortHour,latestResortHour}=await import('../worker/ski-day.js'),{database}=await import('./database.mjs');
 const first='2027-01-01T07:08:00Z',second='2027-01-01T08:08:00Z';
 t.mock.timers.enable({apis:['Date'],now:Date.parse(first)});
 const a=await read(xml('Closed'),html('Closed'));
 t.mock.timers.setTime(Date.parse(second));const b=await read(xml('Closed'),html('Open'));
 const db=database(),load=r=>({reports:[r],retrievedAt:r.observedAt});
 await captureResortHour(db,()=>load(a),()=>null,Date.parse(first),()=>Date.parse(first));
 await captureResortHour(db,()=>load(b),()=>null,Date.parse(second),()=>Date.parse(second));
 const receipt=await latestResortHour(db,true),r=receipt.snow.find(x=>x.id==='rose'),cmp=receipt.comparison.rows.find(x=>x.id==='rose').parkingComparison;
 assert.equal(r.parking.find(x=>x.name==='Winters Creek').status,'Disputed');assert.equal(cmp.state,'disputed');assert.equal(cmp.changes.length,1);assert.equal(cmp.changes[0].kind,'same-issue-dispute');assert.equal(receipt.comparison.changes,0);
 const p=page({now:second});await p.settle();const rendered=p.run('wxHourlyRoseParking('+JSON.stringify(receipt)+',true)');
 assert.match(rendered,/Disputed source listing/);assert.match(rendered,/No road reopening or vacancy inferred/);assert.match(rendered,/Closed → Open/);
 p.run('state.latestHourly='+JSON.stringify(receipt)+';state.latestError=false');assert.match(p.run('wxHourlyReceipt()'),/1 lot source-list difference/);
});
