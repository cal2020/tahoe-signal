import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {parseVailSnow,parsePalisadesSnow,parseRoseSnow} from '../worker/snow.js';
import {pushSnapshot,pushChange} from '../worker/push.js';
const now='2026-12-31T23:00:00Z',at=Date.parse(now),issue='2026-12-31T22:55:00Z',prior='2026-12-30T22:55:00Z';
const reports=(value,extra={})=>({id:'kirkwood',source:'https://example.test/snow',issuedAt:issue,observedAt:now,stations:[{name:'Base',last24:value,...extra}]});
const sourceHTML=v=>'FR.snowReportData = '+JSON.stringify({LastUpdatedText:'December 31, 2026 2:55 PM',TwentyFourHourSnowfall:{Inches:v}})+';';
const terms=[['0','exact','0″'],['Trace','trace','Trace'],['<0.5','upper-bound','<0.5″'],['1–3','range','1–3″'],[null,'missing',null],['SENSOR_ERROR','error',null]];
test('S03 publisher parsing retains exact zero, trace, upper bound, range, missing, malformed per-field errors',()=>{
 for(const [v,status] of terms){
  const r=parseVailSnow(sourceHTML(v),'kirkwood'),station=r.stations[0];
  if(status==='error')assert.deepEqual(station.measurementErrors,['last24']);
  else assert.equal(station.measurementErrors,undefined);
  if(['missing','error'].includes(status))assert.equal(station.last24,null);
  else assert.ok(station.last24!=null);
 }
 const pal=parsePalisadesSnow({Resorts:[{Name:'Palisades Tahoe',SnowReport:{LastUpdate:issue,Alpine:{Name:'Alpine Base',Last24HoursIn:'bad'}}}]});
 assert.deepEqual(pal.find(r=>r.id==='alpine').stations[0].measurementErrors,['last24']);assert.equal(pal.find(r=>r.id==='alpine').stations[0].last24,null);
 const rose=parseRoseSnow('<Skirose><Updated_Time>December 31, 2026 2:55 PM</Updated_Time><New_Snow>bad</New_Snow></Skirose>');
 assert.deepEqual(rose.stations[0].measurementErrors,['newSnow']);assert.equal(rose.stations[0].last24,null);
});
test('S03 same report across headline, comparison, past snowfall map, sort, watch and CSV',async()=>{
 const p=page({now});await p.settle();
 const ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
 const make=(id,v,extra={})=>({...reports(v,extra),id});
 const rows=[make(ids[0],'0'),make(ids[1],'Trace'),make(ids[2],'<0.5'),make(ids[3],'1–3'),make(ids[4],null,{measurementErrors:['last24']}),{...make(ids[5],null),issuedAt:prior,previousDay:true}];
 p.run('snowFocusFailed=false;snowSnapshot={reports:'+JSON.stringify(rows)+'};geoMap.pastDays=1');
 let order=plain(p.run("snowOrderedPairs(Object.entries(areaNames),'lower').map(x=>x[0])"));
 assert.deepEqual(order,['kirkwood','alpine','heavenly','northstar','palisades','rose']);
 assert.deepEqual(plain(p.run("snowOrderedPairs(Object.entries(areaNames),'higher').map(x=>x[0])")),['alpine','kirkwood','heavenly','northstar','palisades','rose']);
 const html=p.run("sixAreaTable('measured')");
 assert.match(html,/Sort 24h reports/);assert.match(html,/Export six snow reports CSV/);assert.match(html,/Invalid measurement · unverified/);assert.match(html,/Trace/);assert.match(html,/&lt;0.5″/);
 const map=plain(p.run("buildGeoRecords().filter(r=>r.kind==='pastSnowfall').map(r=>({id:r.area,label:r.label,kind:r.window.kind,known:r.known,older:r.older,display:r.displayValue}))"));
 assert.equal(map.find(r=>r.id==='kirkwood').display,'0″');
 assert.equal(map.find(r=>r.id==='heavenly').display,'Trace');assert.equal(map.find(r=>r.id==='northstar').display,'<0.5″');
 assert.equal(map.find(r=>r.id==='palisades').kind,'error');assert.equal(map.find(r=>r.id==='palisades').known,false);
 const exp=plain(p.run("snowExportRows().filter(r=>r[3]==='24h')"));
 assert.deepEqual(exp.map(r=>r.slice(4,7)),[['0','exact','current-report'],['Trace','trace','current-report'],['<0.5','upper-bound','current-report'],['1-3','range','current-report'],['','error','current-report'],['','missing','prior']]);
 assert.match(p.run('snowReportCSV()'),/"Trace","trace","current-report"/);
 assert.match(p.run('snowReportCSV()'),/"<0.5","upper-bound","current-report"/);
 assert.match(p.run("snowSnapshot.reports[0].stations[0].name='=2+2';snowReportCSV()"),/"'=2\+2"/);
 p.run('extraWatches=[{kind:"snow",area:"kirkwood",point:"",name:"Snow"}];watchBaselines={};watchInbox=[]');
 for(const [v,status,expected] of terms){
  const r=reports(v);
  p.run('snowSnapshot={reports:['+JSON.stringify(r)+']};processSnowWatches(snowSnapshot)');
  const snapshot=plain(p.run("watchBaselines[extraKey(extraWatches[0])]"));
  if(expected)assert.equal(snapshot['Base 24h snow'],expected);
  if(status==='missing'||status==='error')assert.equal(snapshot['Base 24h snow'],'1–3″','no invented zero or alert');
  const push=pushSnapshot({kind:'snow',area:'kirkwood'},{snow:{reports:[r]}},at);
  assert.equal(push?.['Base 24h snow']??null,expected);
 }
 const inbox=plain(p.run('watchInbox'));
 assert.equal(inbox.length,3);assert.match(inbox.at(-1).text,/0″ → Trace/);assert.doesNotMatch(JSON.stringify(inbox),/Trace″/);
 const old={...reports('5'),issuedAt:prior,previousDay:true};
 p.run('snowSnapshot={reports:['+JSON.stringify(old)+']};processSnowWatches(snowSnapshot)');
 assert.match(p.run("sixAreaTable('compare')"),/Prior 5″/);
 assert.equal(plain(p.run("snowExportRows().find(r=>r[0]==='Kirkwood'&&r[3]==='24h')")).slice(4,7).join('|'),'5|exact|prior');
 assert.equal(pushSnapshot({kind:'snow',area:'kirkwood'},{snow:{reports:[old]}},at),null);
 assert.equal(p.run('watchInbox.length'),3);
});
test('background thresholds never turn trace or upper bounds into exact inches',()=>{
 const w={kind:'snow',area:'kirkwood'},row=v=>({'Base 24h snow':v});
 for(const [a,b] of [['Trace','3″'],['<0.5″','3″'],['3″','<0.5″'],['0″','Trace'],['0″','<0.5″'],['0″','1.5″']])assert.equal(pushChange(w,row(a),row(b),at),null);
 assert.match(pushChange(w,row('0″'),row('2″'),at).body,/0″ → 2″/);
});
