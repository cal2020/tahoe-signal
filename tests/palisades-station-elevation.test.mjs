import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePalisadesSnow,embeddedSnowStationElevation,snowStationIdentity,snowStationsFingerprint,snowStationWatchLabel} from '../worker/snow.js';
import {captureResortHour,archiveSnowHour,withSnowHistory} from '../worker/ski-day.js';
import {pushSnapshot,pushChange} from '../worker/push.js';
import {database} from './database.mjs';
import {page,plain} from './page-harness.mjs';

const time='2027-01-02T19:28:00.000Z',at=Date.parse(time),issue='2027-01-02T09:30:23-0800';
const names=["Palisades Base, el. 6200'","Palisades Mid-Mountain, el. 8000'","Palisades Siberia Crest, el. 8700'","Alpine Base, el. 6950'","Alpine Mid-Mountain, el. 8120'","Alpine Summit, el. 8543'"];
const feet=[6200,8000,8700,6950,8120,8543],amounts=[2,7,null,6,7,null],threeDays=[31,50,null,40,50,null],depths=[86,89,null,85,89,null];
const rows=names.map((Name,i)=>({Name,Last24HoursIn:amounts[i]??'--',Last48HoursIn:'--',Last72HoursIn:threeDays[i]??'--',BaseIn:depths[i]??'--'}));
const report={Resorts:[{Name:'Palisades Tahoe',SnowReport:{LastUpdate:issue,...Object.fromEntries(rows.map((s,i)=>['Station'+i,s]))}}]};
const reports=()=>parsePalisadesSnow(report).map(r=>({...r,observedAt:time}));
const legacy=rs=>rs.map(r=>({...r,stations:r.stations.map(({elevationFt,...s})=>s)}));
test('actual Jan 2 paired mountain publisher station names expose explicitly qualified elevation and separate 72h amounts',()=>{
 const rs=reports(),stations=rs.flatMap(r=>r.stations);
 assert.deepEqual(rs.map(r=>r.id),['palisades','alpine']);
 assert.deepEqual(stations.map(s=>s.name),names);
 assert.deepEqual(stations.map(s=>s.elevationFt),feet);
 assert.deepEqual(stations.map(s=>s.last24),amounts.map(n=>n==null?null:String(n)));
 assert.deepEqual(stations.map(s=>s.last72),threeDays.map(n=>n==null?null:String(n)));
 assert.ok(stations.every(s=>s.last48===null));
 for(const name of ['Alpine Base, el. 6950','Palisades Base, el. 2140 m','Alpine 8120','Palisades Base, el. 8700 feet approx','Alpine Base, el. 69500 ft','Stake, el. 6950 ft'])assert.equal(embeddedSnowStationElevation({name}),null,name);
 for(const name of ['Alpine Base, el. 6950 ft','Alpine Base, el. 6950 feet','Alpine Base, el. 6950′'])assert.equal(embeddedSnowStationElevation({name}),6950,name);
});
test('new elevation metadata is not a different station, revised snowfall or snow watch transition',async()=>{
 const rs=reports(),old=legacy(rs);
 for(let i=0;i<rs.length;i++){
  assert.equal(snowStationsFingerprint(rs[i].stations),snowStationsFingerprint(old[i].stations));
  for(let j=0;j<rs[i].stations.length;j++){
   const n=rs[i].stations[j],o=old[i].stations[j];
   assert.equal(snowStationIdentity(n),snowStationIdentity(o));assert.equal(snowStationWatchLabel(n),snowStationWatchLabel(o));
   assert.notEqual(snowStationIdentity({...n,elevationFt:n.elevationFt+10}),snowStationIdentity(o));
  }
  const w={kind:'snow',area:rs[i].id,point:''},before=pushSnapshot(w,{snow:{reports:old}},at),after=pushSnapshot(w,{snow:{reports:rs}},at);
  assert.ok(before);assert.deepEqual(after,before);assert.equal(pushChange(w,before,after,at),null);
 }
 const db=database(),first=at-20*60000;
 await archiveSnowHour(db,{reports:old.map(r=>({...r,observedAt:new Date(first).toISOString()})),retrievedAt:new Date(first).toISOString()},first);
 const archive=await withSnowHistory(db,{reports:rs,retrievedAt:time},at);
 for(const r of archive.reports)assert.equal(r.sameStampRevisions,undefined);
 const changed=structuredClone(rs[0].stations);changed[0].last24='3';assert.notEqual(snowStationsFingerprint(changed),snowStationsFingerprint(rs[0].stations));
});
test('storm scorecards and CSV show 72h and explicit elevations on both current and older saved reports',async()=>{
 const p=page({now:time});await p.settle();
 for(const rs of [reports(),legacy(reports())]){
  p.run('snowFocusFailed=false;snowSnapshot='+JSON.stringify({reports:rs}));
  const csv=plain(p.run("snowExportRows().filter(r=>r[3]==='72h'&&/^(Palisades|Alpine) /.test(r[1]))"));
  assert.equal(csv.length,6);
  for(const station of csv){const i=names.indexOf(station[1]);assert.ok(i>=0);assert.equal(station[2],feet[i]);assert.equal(station[4],threeDays[i]==null?'':String(threeDays[i]));}
  const c=p.run("wxStormStation({...wxInfo('alpine'),station:snowSnapshot.reports[1].stations[0]},'9:30 AM PT')");
  assert.match(c,/Separate 72h report/);assert.match(c,/40″/);assert.doesNotMatch(c,/Separate 48h report/);assert.doesNotMatch(c,/6,?950 ft/);
 }
 const s={name:names[0],elevationFt:6300};assert.equal(p.run('snowStationElevation('+JSON.stringify(s)+')'),null);assert.match(p.run('snowStationElevationNote('+JSON.stringify(s)+')'),/Conflicting/);
});

test('hourly resort comparison does not announce a new snowfall report due to redundant elevation metadata',async()=>{
 const db=database(),start=Date.parse('2027-01-02T18:08:00Z'),end=start+3600000;
 const input=(rs,t)=>({reports:rs.map(r=>({...r,observedAt:new Date(t).toISOString()})),retrievedAt:new Date(t).toISOString()});
 await captureResortHour(db,()=>input(legacy(reports()),start),()=>null,start,()=>start);
 const receipt=await captureResortHour(db,()=>input(reports(),end),()=>null,end,()=>end);
 for(const id of ['alpine','palisades']){
  assert.equal(receipt.comparison.rows.find(r=>r.id===id).snowChanges.length,0);
  assert.equal(receipt.snow.find(r=>r.id===id).state,'reported');
 }
});
