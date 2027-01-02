import test from 'node:test';
import assert from 'node:assert/strict';
import {page,mountain} from './page-harness.mjs';
const now='2027-01-02T13:00:00.000Z',issue='2027-01-02T12:55:00.000Z',close='2027-01-02T00:00:00.000Z',start24='2027-01-01T12:55:00.000Z'; // 5 AM PT, previous day close 4 PM
const source='https://example.test/official-stake',method='Manual measured new snowfall';
const makeSnow=(id,amount,after)=>{const station={name:'Named stake',elevationFt:7000,last24:amount,sinceLiftsClosed:after};const window=(v,start)=>({start,end:issue,issuedAt:issue,source,stationKey:JSON.stringify([station.name,station.elevationFt,null]),quantity:'new-snowfall',unit:'in',evidence:'explicit-publisher-window',method,amount:v});station.measurementWindows={last24:window(amount,start24),sinceLiftsClosed:{...window(after,close),closureAt:close}};return {id,source,issuedAt:issue,observedAt:now,stations:[station]}};
const words=s=>s.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const road=(id,status,report)=>({id,status,report,fetchedAt:now});
const mount=(a,id,status)=>({...mountain(a.run,id,{'*':status},{now:Date.parse(now)}),issuedAt:issue,observedAt:now});
test('W03 5 AM controlled powder call: more post-close snow does not create access or override current wind holds and road closures',async()=>{
 const a=page({now});await a.settle();assert.equal(a.run('dayPlanHour()'),5);
 const deep=mount(a,'kirkwood','Hold');deep.lifts[0].rawStatus='Wind hold';
 const smaller=mount(a,'heavenly','Open');
 a.run(`liftView.reports=${JSON.stringify({kirkwood:deep,heavenly:smaller})};snowFocusFailed=false;snowSnapshot={reports:${JSON.stringify([makeSnow('kirkwood',18,12),makeSnow('heavenly',8,4)])}};state.roads=${JSON.stringify([road('88','closure','Closed at Carson Spur'),road('50','clear','No restrictions')])};dayPlanSeen={}`);
 const timing=words(a.run("snowTimingComparison([['kirkwood','Kirkwood'],['heavenly','Heavenly']])"));assert.match(timing,/Kirkwood received 8″ more since closing than Heavenly/);assert.match(timing,/Kirkwood Named stake 18″ 12″/);assert.match(timing,/Heavenly Named stake 8″ 4″/);
 const comparison=a.run("sixAreaTable('compare')");assert.match(comparison,/1 listed wind-affected/);assert.match(comparison,/Closure|Closed/);assert.match(comparison,/Trail listings are not proof of lift-served access/);
 assert.equal(a.run("dayPlanBasis('kirkwood',dayPlanToday()).mode"),'shut');assert.equal(a.run("dayPlanBasis('heavenly',dayPlanToday()).mode"),'live');assert.match(a.run("tripRoadGate(['88'],'kirkwood')"),/Closure or hold reported/);
 assert.equal(a.run("surfaceContext('heavenly',dayPlanToday())"),'Freeze history unknown.');
 // Same-clock conflict: the reported hold is no longer a current wind count.
 a.run("liftView.reports.kirkwood.lifts[0].sourceConflict=true;liftView.reports.kirkwood.lifts[0].status='Unknown';dayPlanSeen={}");assert.match(a.run("wxWindStatus(wxInfo('kirkwood'))"),/Wind impact unverified/);assert.doesNotMatch(a.run("wxWindStatus(wxInfo('kirkwood'))"),/1 listed wind-affected/);
});
test('W03 prior wind, ambiguous wind mention, duplicate identity and closed area are never counted as qualified current wind stops',async()=>{
 const a=page({now});await a.settle();const wind={id:'1',status:'Hold',rawStatus:'Wind hold'};
 const wrap=lifts=>({id:'kirkwood',issuedAt:issue,observedAt:now,lifts});const read=r=>a.run(`wxWindStatus({id:'kirkwood',lift:${JSON.stringify(r)}})`);
 assert.match(read(wrap([wind])),/1 listed wind-affected/);
 assert.match(read({...wrap([wind]),issuedAt:'2027-01-01T22:00:00Z'}),/1 previously listed wind-affected/);
 for(const rows of [[{...wind,status:'Unknown'}],[{...wind,sourceConflict:true}],[{...wind,relayLiftConflict:{}}],[wind,{...wind}]])assert.match(read(wrap(rows)),/Wind impact unverified/);
 assert.match(read(wrap([{...wind,status:'Open',rawStatus:'Open; wind advisory'}])),/Wind mention · impact unverified/);
 assert.match(read(wrap([{...wind,status:'Weather risk'}])),/Wind mention · impact unverified/);
 assert.match(read({...wrap([wind]),issuedAt:'2027-01-02T13:01:00.000Z'}),/Wind impact unverified/);
 assert.match(read(wrap([wind,{id:'2',status:'Unknown'}])),/total wind impact unknown/);
 a.run(`downloadedSkiClosures=[{date:'2027-01-02',areas:['kirkwood'],text:'Closed for operations',source:'https://www.kirkwood.com/the-mountain/mountain-conditions/lift-and-terrain-status.aspx'}]`);assert.match(read(wrap([wind])),/Dated area closure/);
});

test('W03 last evening report is retained by exact station/source and observed clock; no rolling delta or retrospective fabricated baseline',async()=>{
 const a=page({now});await a.settle();const current=makeSnow('kirkwood',18,12),prior={...makeSnow('kirkwood',10,2),issuedAt:'2027-01-01T22:00:00.000Z',observedAt:'2027-01-02T05:00:00.000Z'};
 const get=p=>{a.run(`snowSnapshot={reports:[${JSON.stringify({...current,previousReport:p})}]};snowFocusFailed=false`);return a.run("wxEveningSnowNote(wxInfo('kirkwood'))")};
 assert.match(get(prior),/Last evening · 10″ 24h new snow · issued Jan 1, 2:00 PM PT · observed Jan 1, 9:00 PM PT.*not snowfall since last night/);
 for(const p of [{...prior,observedAt:'2027-01-02T09:00:00.000Z'},{...prior,source:'https://other.test'},{...prior,stations:[{...prior.stations[0],name:'Different stake'}]},{...prior,observedAt:'2027-01-01T22:30:00.000Z'},{...prior,stations:[{...prior.stations[0],last24:'Disputed'}]}])assert.match(get(p),/matching observed report unavailable/);
 a.run(`snowSnapshot={reports:[${JSON.stringify({...current,previousReport:prior,historicalRevisions:[{issuedAt:prior.issuedAt,latest:prior,earlier:[{...prior,stations:[{...prior.stations[0],last24:3}]}]}]})}]}`);assert.match(a.run("wxEveningSnowNote(wxInfo('kirkwood'))"),/matching observed report unavailable/);
});
