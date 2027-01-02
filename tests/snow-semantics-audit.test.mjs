import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {parseVailSnow,parsePalisadesSnow,parseRoseSnow} from '../worker/snow.js';
import {pushSnapshot,pushChange} from '../worker/push.js';
const now='2026-12-31T23:00:00Z',at=Date.parse(now),issue='2026-12-31T22:55:00Z',prior='2026-12-30T22:55:00Z';
const reports=(value,extra={})=>({id:'kirkwood',source:'https://example.test/snow',issuedAt:issue,observedAt:now,stations:[{name:'Base',last24:value,...extra}]});
const sourceHTML=v=>'FR.snowReportSettings = {"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true};\nFR.snowReportData = '+JSON.stringify({LastUpdatedText:'December 31, 2026 2:55 PM',TwentyFourHourSnowfall:{Inches:v}})+';';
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
 for(const [index,[v,status,expected]] of terms.entries()){
  const r={...reports(v),issuedAt:new Date(Date.parse(issue)+index*1000).toISOString()};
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
 const w={kind:'snow',area:'kirkwood'},row=(v,latest=false)=>({__issue:latest?issue:new Date(Date.parse(issue)-60000).toISOString(),'Base 24h snow':v});
 for(const [a,b] of [['Trace','3″'],['<0.5″','3″'],['3″','<0.5″'],['0″','Trace'],['0″','<0.5″'],['0″','1.5″']])assert.equal(pushChange(w,row(a),row(b,true),at),null);
 assert.match(pushChange(w,row('0″'),row('2″',true),at).body,/0″ → 2″/);
});

test('S03 every original meaning of one 24h field survives real headline, map detail, sort, comparison, alert and CSV paths',async()=>{
 const p=page({now});await p.settle();
 const cases=[
  ['0',{},issue,'exact','0″','0','current-report',true],
  ['Trace',{},issue,'trace','Trace','Trace','current-report',false],
  ['<0.5',{},issue,'upper-bound','<0.5″','<0.5','current-report',false],
  ['1–3',{},issue,'range','1–3″','1-3','current-report',true],
  [null,{},issue,'missing','Not published','','current-report',false],
  [null,{measurementErrors:['last24']},issue,'error','Invalid measurement · unverified','','current-report',false],
  ['5',{},prior,'exact','Prior 5″','5','prior',false]
 ];
 const esc=x=>x.replaceAll('<','&lt;');
 for(const [v,meta,stamp,kind,display,exportValue,reportState,ranked] of cases){
  const target={...reports(v,meta),issuedAt:stamp,stations:[{name:'Summit',last24:'80'},{name:'Base',last24:v,...meta}]};
  const other={...reports('2'),id:'heavenly'};
  p.run('snowFocusFailed=false;snowSnapshot={reports:'+JSON.stringify([target,other])+'};geoMap.pastDays=1;geoMap.records=buildGeoRecords()');
  // The actual table row, not just an unrelated amount elsewhere in the page.
  for(const mode of ['today','compare','measured']){
   const html=p.run("sixAreaTable('"+mode+"')"),row=html.match(/<tr><th scope="row">(?:(?!<\/tr>).)*?Kirkwood(?:(?!<\/tr>).)*?<\/tr>/s)?.[0];
   assert.ok(row,mode);
   assert.ok(row.includes(esc(display)),mode+' '+display);
   assert.doesNotMatch(row,/80″/,'headline comparison is the same base station');
  }
  p.run("state.selectedResort='kirkwood';drawSnowReports(snowSnapshot)");
  assert.ok(p.elements.get('snowReports').innerHTML.includes(esc(display)),display);
  const map=plain(p.run("geoMap.records.find(r=>r.kind==='pastSnowfall'&&r.area==='kirkwood')"));
  assert.equal(map.station,'Base');assert.ok(map.label.includes(stamp===prior?'prior report':display.replace('Prior ','')),map.label);
  assert.equal(map.window.kind,kind==='exact'||kind==='range'?'reported':['trace','upper-bound'].includes(kind)?'qualified':kind);
  p.run("showGeoDetail([geoMap.records.findIndex(r=>r.kind==='pastSnowfall'&&r.area==='kirkwood')])");
  assert.ok(p.elements.get('modalBody').innerHTML.includes(esc(display.replace('Prior ',''))));
  const order=plain(p.run("snowOrderedPairs([['kirkwood','K'],['heavenly','H']],'lower').map(x=>x[0])"));
  assert.equal(order[0],ranked?'kirkwood':'heavenly',display);
  const row=plain(p.run("snowExportRows().find(r=>r[0]==='Kirkwood'&&r[1]==='Base'&&r[3]==='24h')"));
  assert.deepEqual(row.slice(4,7),[exportValue,kind,reportState]);assert.equal(row[7],stamp);
  p.run('extraWatches=[{kind:"snow",area:"kirkwood",point:"",name:"Snow"}];watchBaselines={};watchInbox=[];processSnowWatches(snowSnapshot)');
  const fg=plain(p.run('watchBaselines[extraKey(extraWatches[0])]||{}'));
  const bg=pushSnapshot({kind:'snow',area:'kirkwood'},{snow:{reports:[target]}},at)||{};
  assert.equal(fg['Base 24h snow'],bg['Base 24h snow'],display);
  assert.equal(fg['Base 24h snow'],kind==='missing'||kind==='error'||stamp===prior?undefined:display);
  assert.equal(p.run('watchInbox.length'),0);
 }
});
test('S03 station identity and Pacific report freshness prevent false numeric alert comparisons',async()=>{
 const p=page({now});await p.settle();
 const both={...reports('1'),stations:[{name:'Stake',elevationFt:6000,last24:'0'},{name:'Stake',elevationFt:8000,last24:'9'}]};
 const w={kind:'snow',area:'kirkwood'};
 const snapshot=pushSnapshot(w,{snow:{reports:[both]}},at);
 assert.deepEqual(snapshot,{__issue:new Date(issue).toISOString(),'Stake · 6000 ft 24h snow':'0″','Stake · 8000 ft 24h snow':'9″'});
 const moved={...both,issuedAt:now,stations:[{name:'Stake',elevationFt:7000,last24:'12'}]};
 assert.equal(pushChange(w,snapshot,pushSnapshot(w,{snow:{reports:[moved]}},at),at),null);
 assert.equal(pushSnapshot(w,{snow:{reports:[{...both,stations:[both.stations[0],both.stations[0]]}]}},at),null);
 const sameClock={...both,sameStampRevisions:[{issuedAt:issue,stations:[{name:'Stake',elevationFt:6000,last24:'2'}]}]};
 assert.deepEqual(pushSnapshot(w,{snow:{reports:[sameClock]}},at),{__issue:new Date(issue).toISOString(),'Stake · 8000 ft 24h snow':'9″'});
 assert.equal(pushSnapshot(w,{snow:{reports:[{...both,issuedAt:'2026-12-31T07:59:00Z'}]}},Date.parse('2026-12-31T08:10:00Z')),null,'previous Pacific day even without marker');
 assert.equal(pushSnapshot(w,{snow:{reports:[{...both,issuedAt:'2026-12-31T08:10:00Z'}]}},at),null,'older than twelve hours');
});

test('snow watch receipts require unique areas and ordered fresh source clocks; late same-issue or older reports cannot reset either path',async()=>{
 const p=page({now});await p.settle();
 const w={kind:'snow',area:'kirkwood',point:''},stamp=ms=>new Date(ms).toISOString(),read=rows=>pushSnapshot(w,{snow:{reports:rows}},at);
 const old=reports('3'),newer={...reports('7'),issuedAt:stamp(at-60000)};
 p.run('snowFocusFailed=false;extraWatches='+JSON.stringify([w])+';watchBaselines={};watchInbox=[]');
 const run=rows=>p.run('processSnowWatches('+JSON.stringify({reports:rows})+')');
 run([old]);const initial=plain(p.run('watchBaselines'));
 for(const rows of [[old,old],[{...newer,observedAt:null}],[{...newer,observedAt:stamp(at+1)}],[{...newer,issuedAt:stamp(at+1)}],[{...old,observedAt:stamp(at-600001)}],[{...newer,olderResponseAt:old.issuedAt}]]){
  assert.equal(read(rows),null);run(rows);assert.deepEqual(plain(p.run('watchBaselines')),initial);
 }
 run([newer]);assert.equal(p.run('watchInbox.length'),1);
 const current=plain(p.run('watchBaselines'));
 run([old]);run([{...newer,stations:[{name:'Base',last24:'0'}]}]);
 assert.equal(p.run('watchInbox.length'),1);assert.deepEqual(plain(p.run('watchBaselines')),current);
 assert.equal(pushChange(w,read([newer]),read([old]),at),null);
 assert.equal(pushChange(w,read([newer]),read([{...newer,stations:[{name:'Base',last24:'0'}]}]),at),null);
 assert.equal(pushChange(w,{'Base 24h snow':'0″'},read([newer]),at),null,'legacy baseline silently reestablishes');
});
test('direct Mt Rose parking watch requires its own current dated lot report, rejects duplicate or disputed lots',async()=>{
 const p=page({now});await p.settle();
 const w={kind:'parking',area:'rose',point:''},read=rows=>pushSnapshot(w,{snow:{reports:rows}},at);
 const fresh={id:'rose',issuedAt:issue,observedAt:now,parkingIssuedAt:issue,parkingCheckedAt:now,parking:[{name:'Main lot',status:'Open'}]};
 p.run('snowFocusFailed=false;extraWatches='+JSON.stringify([w])+';watchBaselines={};watchInbox=[]');
 const run=rows=>p.run('processSnowWatches('+JSON.stringify({reports:rows})+')');
 for(const rows of [[{...fresh,parkingIssuedAt:null}],[{...fresh,parkingCheckedAt:null}],[{...fresh,parkingIssuedAt:prior}],[{...fresh,parking:[{name:'Main lot',status:'Disputed'}]}],[{...fresh,parking:[...fresh.parking,...fresh.parking]}],[fresh,fresh]]){
  assert.equal(read(rows),null);run(rows);assert.deepEqual(plain(p.run('watchBaselines')),{});
 }
 assert.equal(p.run('parkingReportRecent('+JSON.stringify({...fresh,parkingCheckedAt:null})+')'),false);
 assert.equal(read([fresh])['Main lot'],'Open');run([fresh]);const current=plain(p.run('watchBaselines'));
 const same={...fresh,parking:[{name:'Main lot',status:'Closed'}]};run([same]);assert.deepEqual(plain(p.run('watchBaselines')),current);
 const next={...same,parkingIssuedAt:now};run([next]);assert.equal(p.run('watchInbox.length'),1);
 assert.match(pushChange(w,read([fresh]),read([next]),at).body,/Open → Closed/);
 assert.equal(pushChange(w,read([next]),read([fresh]),at),null);
});
