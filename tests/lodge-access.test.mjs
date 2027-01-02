import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseVailOperations} from '../worker/lift-terrain.js';
const html=readFileSync('app.html','utf8'),source=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const block=source.slice(source.indexOf('const accessMaps='),source.indexOf('const accessBases='));
const {accessMaps,accessFrom,accessHeadline}=vm.runInNewContext(block+';({accessMaps,accessFrom,accessHeadline})');
const plain=x=>JSON.parse(JSON.stringify(x));
const liftIds=m=>[...new Set([...m.links.map(l=>l[2]).filter(id=>!Array.isArray(id)),...m.zones.flatMap(z=>z[3]?.lifts||[])])],trailIds=m=>[...new Set(m.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))];
function report(map,lifts={},trails={},hours={}){return {lifts:liftIds(map).map(id=>({id,name:map.names[id]||id,status:lifts[id]||lifts['*']||'Open',openTime:hours[id]?.[0]||null,closeTime:hours[id]?.[1]||null})),terrain:{trails:trailIds(map).map(id=>({id,status:trails[id]||'Open'}))}}}
function from(area,base,lifts,trails,hours){const map=accessMaps[area==='alpine'?'palisades':area],r=report(map,lifts,trails,hours),a=accessFrom(area,base,['alpine','palisades'].includes(area)?{palisades:r,alpine:{lifts:[]}}:{[area]:r});return {...a,by:Object.fromEntries(a.zones.map(z=>[z.node,z])),head:accessHeadline(a)}}
// Lift states archived from Heavenly's own feed at 11:46 and 11:47 AM on December 24, 2026.
const morning={2782:'Closed',2783:'Closed',2784:'Closed'},skyShut={...morning,2775:'Closed'};

test('California Lodge loses Nevada the moment Sky closes, and keeps upper California',()=>{
 const before=from('heavenly','ca',morning),after=from('heavenly','ca',skyShut);
 assert.equal(before.by.east.kind,'yes');assert.match(before.by.east.route,/Powderbowl Express → Sky Express → Skyline Trail$/);assert.match(before.by.east.back,/^Dipper Express → California Trail/);
 assert.equal(after.by.sky.kind,'yes');for(const n of ['east','tam','low']){assert.equal(after.by[n].kind,'no');assert.equal(after.by[n].why,'Sky Express is closed')}
 assert.deepEqual(plain(after.head),{tone:'cut',text:'Sky Express is closed. Cut off: Nevada side, Tamarack and Lower Nevada.'});
});
test('Nevada lodges can still reach California with Sky closed, but are warned there is no way back',()=>{
 for(const base of ['stage','boulder']){const a=from('heavenly',base,skyShut);assert.equal(a.by.sky.kind,'oneway');assert.equal(a.by.sky.back,'Sky Express is closed');assert.equal(a.by.east.kind,'yes');assert.equal(a.by.east.back,'Nevada Trail');assert.equal(a.head.tone,'one')}
 const village=from('heavenly','village',{2775:'Hold'});assert.equal(village.by.sky.kind,'oneway');assert.equal(village.by.sky.back,'Sky Express is on hold');assert.equal(village.by.east.kind,'yes');
});
test('one open alternative keeps access, and only the last closure cuts it',()=>{
 assert.equal(from('heavenly','ca',{2771:'Hold'}).by.east.kind,'yes');
 const both=from('heavenly','ca',{2771:'Hold',2773:'Closed'});assert.equal(both.by.east.kind,'hold');assert.equal(both.head.text.split('. ')[0],'Tram is on hold; Gunbarrel Express is closed');
 for(const closed of [['2842'],['2842','2841']])assert.equal(from('heavenly','stage',Object.fromEntries(closed.map(id=>[id,'Hold']))).by.sky.kind,'yes','Comet, then Olympic, still lead to California');
 assert.equal(from('heavenly','stage',{2842:'Hold',2841:'Hold',2843:'Hold'}).by.sky.kind,'hold');
 assert.equal(from('heavenly','stage',{2842:'Hold',2841:'Hold'}).by.east.idle,'Dipper Express and Comet Express are on hold','Reachable must not hide that nothing runs there');
});
test('a closed connecting trail blocks access even while its lift runs',()=>{const a=from('heavenly','ca',{},{2742:'Closed'});assert.equal(a.by.east.kind,'no');assert.equal(a.by.east.why,'Skyline Trail is listed closed')});
test('planned, weather-flagged, unknown and unlisted lifts are never presented as open',()=>{
 const planned=from('heavenly','ca',{'*':'Scheduled'},{2742:'Closed'});assert.ok(planned.zones.every(z=>z.kind==='planned'),'Tonight’s closed trails do not decide tomorrow');assert.match(planned.head.text,/No ski lifts are open yet/);
 assert.equal(from('palisades','valley',{849:'Weather risk'}).by.alpine.kind,'risk');assert.equal(from('heavenly','ca',{2775:'Unknown'}).by.east.kind,'unsure');
 assert.equal(from('palisades','valley',{588:'Scheduled',587:'Closed',595:'Closed'},{},{588:['9:00 AM','4:00 PM']}).by.gold.why,'Funitel is scheduled for 9:00 AM');
 const map=accessMaps.kirkwood,r=report(map);r.lifts=r.lifts.filter(l=>l.id!=='3189');const a=accessFrom('kirkwood','village',{kirkwood:r}).zones.find(z=>z.node==='back');assert.equal(a.kind,'unsure');assert.equal(a.why,'Caples Crest has no confirmed status');
 assert.equal(accessFrom('heavenly','ca',{}),null);assert.equal(accessFrom('heavenly','nowhere',{heavenly:report(accessMaps.heavenly)}),null);
});
test('Kirkwood backside needs Caples Crest to get in and Iron Horse, with its published close, to get out',()=>{
 const a=from('kirkwood','village',{},{},{3131:['9:00 AM','3:30 PM']});assert.equal(a.by.back.kind,'yes');assert.equal(a.by.back.back,'Iron Horse');assert.equal(a.by.back.backCloses,'3:30 PM');
 assert.equal(from('kirkwood','village',{3186:'Closed'}).by.back.route,'The Reut → Caples Crest');assert.equal(from('kirkwood','village',{3189:'Hold'}).by.back.kind,'hold');assert.equal(from('kirkwood','village',{3131:'Closed'}).by.back.kind,'oneway');
});
test('the evening hotel gondola does not make Northstar look open',()=>{const a=from('northstar','village',{'*':'Closed',3570:'Open'});assert.equal(a.anyOpen,false);assert.equal(a.head.text,'No ski lifts are open right now.');assert.ok(a.zones.every(z=>z.kind==='no'))});
test('Palisades and Alpine share one map across the base-to-base gondola',()=>{
 const shut=from('alpine','valley',{849:'Hold'});assert.deepEqual(plain(shut.zones.map(z=>z.node)),['sherwood','lakeview','alpine']);assert.ok(shut.zones.every(z=>z.kind==='hold'));
 const oneWay=from('palisades','valley',{991:'Closed'});assert.equal(oneWay.by.alpine.kind,'oneway');assert.equal(oneWay.by.alpine.back,'Base to Base Gondola (to Palisades) is closed');assert.equal(oneWay.by.alpine.route,'Base to Base Gondola');
 const upper=from('palisades','valley',{588:'Hold',587:'Closed'});assert.equal(upper.by.gold.kind,'yes');assert.match(upper.by.gold.route,/^Wa She Shu/);
 const season=from('alpine','alpine',{999:'Closed'},Object.fromEntries(['6004','5996','5998','6001'].map(id=>[id,'Closed'])));assert.equal(season.by.sherwood.kind,'no');assert.equal(season.by.sherwood.why,'Sherwood Express is closed');
});
test('the evening plan names what is not planned and what the weather could take away',()=>{
 // Palisades Tahoe's own feed at 6:01 PM on December 24, 2026: Sherwood and Lakeview had not opened yet this season.
 const sched=['588','595','603','604','608','610','589','990'],risk=['587','611','613','849','988','991','997'],shut=['3722','3835','3837','3838','3840','3841','3843','3844','5996','5998','5999','6001','6004','6012','6029','6031','6035','6038','6043'];
 const lifts={'*':'Closed',...Object.fromEntries(sched.map(id=>[id,'Scheduled'])),...Object.fromEntries(risk.map(id=>[id,'Weather risk']))},trails=Object.fromEntries(shut.map(id=>[id,'Closed']));
 const alpine=from('alpine','alpine',lifts,trails),valley=from('palisades','valley',lifts,trails);
 assert.deepEqual(plain(alpine.zones.map(z=>[z.node,z.kind,z.why])),[['sherwood','no','Sherwood Express is closed'],['lakeview','no','Lakeview Chair is closed'],['valley','risk','Base to Base Gondola (to Palisades) is flagged for weather']]);
 assert.equal(alpine.head.text,'No ski lifts are open yet. Not planned: Sherwood and Lakeview.');
 assert.equal(valley.by.shirley.kind,'planned','Its own lifts are planned, so tonight’s closed runs do not rule it out');assert.equal(valley.by.shirley.back,'Shirley Lake Express is flagged for weather');assert.equal(valley.by.shirley.idle,'Granite Chief is flagged for weather');
 const noSky=from('heavenly','stage',{'*':'Scheduled',2775:'Closed'});assert.equal(noSky.by.sky.kind,'planned');assert.equal(noSky.by.sky.back,'Sky Express is closed');
 const fromCa=from('heavenly','ca',{'*':'Scheduled',2775:'Closed'});assert.equal(fromCa.by.east.kind,'no');assert.match(fromCa.head.text,/Not planned: Nevada side, Tamarack and Lower Nevada/);
});
test('Mt. Rose, which publishes no trail status, works from lifts alone',()=>{const r={lifts:['Northwest Express','Zephyr Express','Lakeview Express'].map(id=>({id,name:id,status:id==='Zephyr Express'?'Hold':'Open'})),terrain:null},a=accessFrom('rose','main',{rose:r});assert.equal(a.zones[0].kind,'oneway');assert.equal(a.trailsPublished,false)});

test('every lodge connects to every other area and back when everything runs, and key lifts are named',()=>{
 for(const [id,map] of Object.entries(accessMaps))for(const area of id==='palisades'?['palisades','alpine']:[id])for(const base of Object.keys(map.bases)){const a=from(area,base);assert.ok(a.zones.length,area+base);assert.ok(a.zones.every(z=>z.kind==='yes'),area+' '+base+' '+JSON.stringify(a.zones.filter(z=>z.kind!=='yes')));assert.equal(a.head.tone,a.zones.some(z=>z.missingCutoff)?'wait':'ok')}
 const key=from('heavenly','ca').key.map(k=>k.name);assert.deepEqual(plain(key),['Powderbowl Express','Sky Express']);assert.deepEqual(plain(from('heavenly','stage').key.find(k=>k.id==='2775').strand),['Upper California']);
});
test('every mapped lift and trail id is the one the resort feed uses for that name',()=>{
 const words=s=>new Set(String(s).toLowerCase().replace(/['’]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1&&!['the','express','trail','chair','lift','and','link'].includes(w)));
 const pal=JSON.parse(readFileSync('tests/fixtures/palisades.json')).Resorts.find(r=>r.Name==='Palisades Tahoe').MountainAreas;
 const official={palisades:Object.fromEntries(pal.flatMap(a=>a.Lifts||[]).map(x=>[String(x.Id),x.Name]))};
 for(const id of ['heavenly','kirkwood','northstar']){const r=parseVailOperations(readFileSync('tests/fixtures/'+id+'-lifts.html','utf8'),id);official[id]=Object.fromEntries([...r.lifts,...(r.terrain?.trails||[])].map(x=>[x.id,x.name]))}
 // The recorded Heavenly, Kirkwood and Palisades pages carry few or no trails; these names are from the live feed on December 24, 2026.
 Object.assign(official.heavenly,{2740:'Round-a-Bout',2742:'Skyline trail',2791:'Bonanza',2792:'Boulder Chute',2798:'Crossover',2807:'Nevada Trail',2810:'Olympic Down Hill Lower',2816:"Pepi's",2818:'Ponderosa',2827:'North Bowl Upper',2857:'Silver Spur',2858:'49er',2859:'California Trail Lower',2860:'California Trail Upper',2861:"Sam's Dream",2862:'Tamarack Return',2863:'Von Schmidt Upper',8181:'Cascade'});
 Object.assign(official.kirkwood,{3131:'#3 Iron Horse',3186:'#1 Snowkirk',3189:'#2 Caples Crest',3190:'#4 Sunrise',3112:'Easy Rider',3114:'Herringbone Straight',3138:'Hay Flat',3143:'Home Run to Timber Creek',3152:'Conestoga',3168:'Shotgun',3205:"Jane's Juant",3207:"Up N' Over"});
 Object.assign(official.palisades,{3721:'Mountain Run',3722:'Packers',3724:'Home Run',3782:'To Mountain Run',3811:'Ridge Run',3835:"Atkinson's - 3rd Tree",3837:"Hill's - 2nd Tree",3838:"Marillac's - 5th Tree",3840:'Shirley Bowl',3841:"Standteiner's - 4th Tree",3843:"Reuter's - 6th Tree",3844:"Tomlinson's - 1st Tree",5996:"Nottingham's Notch",5998:'Maid Marian',5999:"Reily's Run",6001:"Ray's Rut",6004:'Sherwood Run',6012:'Scott Meadow',6029:'To Lakeview',6031:'Easy Return Road',6035:'Return Road',6038:'Leisure Lane',6043:'Lakeview to Weasel',6051:'Upper Weasel One'});
 for(const [id,names] of Object.entries(official))for(const key of [...liftIds(accessMaps[id]),...trailIds(accessMaps[id])]){assert.ok(names[key],id+' feed has no '+key+' '+accessMaps[id].names[key]);const a=words(names[key]),b=words(accessMaps[id].names[key]);assert.ok([...b].some(w=>a.has(w)),id+' '+key+': feed says '+names[key]+', map says '+accessMaps[id].names[key])}
});

// The whole page script, with the lift feed answered from the states above.
function page(reports,storageEntries={}){
 const markup=html.slice(0,html.indexOf('<script type="module">')),storage=new Map(Object.entries(storageEntries)),elements=new Map(),make=id=>({id,textContent:'',innerHTML:'',value:({archiveRange:'night',eventKindFilter:'all',alertRoad:'80',alertKind:'any'})[id]||'',hidden:false,checked:false,disabled:false,style:{},dataset:{},classList:{add(){},remove(){},contains:()=>false,toggle(){}},setAttribute(){},addEventListener(){},scrollIntoView(){},focus(){},closest:()=>null});
 for(const m of markup.matchAll(/\bid="([^"]+)"/g))elements.set(m[1],make(m[1]));
 const document={hidden:false,addEventListener(){},querySelector:s=>s.startsWith('#')?elements.get(s.slice(1))||null:null,querySelectorAll:()=>[],createElement:()=>make('new')};
 const context=vm.createContext({document,window:{history:{replaceState(){}},scrollTo(){},addEventListener(){}},location:{hash:'#overview'},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},fetch:async url=>url==='/api/lift-terrain'?Response.json({reports:reports.current,retrievedAt:new Date().toISOString()}):Response.json({},{status:503}),setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,Response,AbortSignal,URL,Blob,Intl,Date,JSON,Object,Array,Set,Map,Number,String,Math,encodeURIComponent});
 vm.runInContext(source,context);return {elements,storage,run:code=>vm.runInContext(code,context),card:()=>elements.get('liftAccess').innerHTML,async settle(){for(let i=0;i<6;i++)await new Promise(setImmediate)}};
}
const live=(lifts,minutesAgo=1)=>[{id:'heavenly',issuedAt:new Date(Date.now()-minutesAgo*60000).toISOString(),observedAt:new Date().toISOString(),source:'https://x.test',...report(accessMaps.heavenly,lifts)}];
test('the lifts page asks for a lodge, remembers it, and flags what changed since the last check',async()=>{
 const reports={current:live(morning)},app=page(reports);await app.settle();app.run("navigate('lifts/heavenly')");await app.settle();
 assert.equal(app.elements.get('liftAccess').hidden,false);assert.match(app.card(),/Which lodge are you starting from/);assert.match(app.card(),/data-access-base="ca"[^>]*aria-pressed="false"/);
 app.run("chooseAccessBase('ca')");assert.equal(JSON.parse(app.storage.get('ts-liftBase')).heavenly,'ca');assert.match(app.card(),/<h3>From California Lodge<\/h3>/);assert.match(app.card(),/Connected now. Last ride unverified/);assert.doesNotMatch(app.card(),/access-change/);
 assert.match(app.elements.get('liftList').innerHTML,/<strong>Sky Express<\/strong>[\s\S]{0,220}Key link from California Lodge/);
 reports.current=live(skyShut);app.run('loadLiftTerrain()');await app.settle();
 assert.match(app.card(),/access-cut">Sky Express is closed\. Cut off: Nevada side/);assert.match(app.card(),/<strong>Nevada side<\/strong>[\s\S]*?Changed by \d+:\d\d [AP]M PT, was Yes[\s\S]*?op-closed">No</);assert.equal(app.elements.get('toast').textContent,'Sky Express is closed. Access from California Lodge changed.');
 app.run("navigate('resort/heavenly')");assert.match(app.elements.get('mountainLiveOps').innerHTML,/access-cut">From California Lodge: Sky Express is closed/);
 app.run("navigate('lifts/heavenly');changeAccessBase()");assert.match(app.card(),/data-access-base="ca" class="active" aria-pressed="true"/);app.run("chooseAccessBase('stage')");assert.match(app.card(),/<h3>From Stagecoach Lodge<\/h3>/);assert.match(app.card(),/access-one">One way right now: Upper California/);app.run("chooseAccessBase('ca')");
 const again=page(reports,Object.fromEntries(app.storage));await again.settle();again.run("navigate('lifts/heavenly')");await again.settle();assert.match(again.card(),/From California Lodge[\s\S]*Cut off: Nevada side/,'The lodge is remembered on the next visit');
 reports.current=live(morning,0);again.run('loadLiftTerrain()');await again.settle();
 assert.match(again.card(),/access-wait">Connected now. Last ride unverified/);assert.match(again.card(),/<strong>Nevada side<\/strong>[\s\S]*?was No<[\s\S]*?op-open">Yes</,'An opening is marked the same way');assert.match(again.elements.get('toast').textContent,/From California Lodge: Connected now. Last ride unverified/);
});
test('an old report is shown as last known, not as current access',async()=>{
 const app=page({current:live({},180)},{'ts-liftBase':'{"heavenly":"stage"}'});await app.settle();app.run("navigate('lifts/heavenly')");await app.settle();
 assert.match(app.card(),/Last known, from/);assert.match(app.card(),/op-neutral">Prior: Yes</);assert.match(app.card(),/Current access unverified · previous published routes only/);assert.doesNotMatch(app.card().split('<details')[0],/Connected now|>Take /);assert.doesNotMatch(app.card().split('<details')[0],/op-open|access-ok/);app.run("navigate('resort/heavenly')");assert.doesNotMatch(app.elements.get('mountainLiveOps').innerHTML,/access-headline/);
});
test('damaged saved choices are ignored',async()=>{for(const bad of ['[]','"ca"','{"heavenly":"nowhere"}','not json']){const app=page({current:live(morning)},{'ts-liftBase':bad,'ts-liftAccessSeen':bad});await app.settle();app.run("navigate('lifts/heavenly')");await app.settle();assert.match(app.card(),/Which lodge are you starting from/);app.run("chooseAccessBase('ca')");assert.match(app.card(),/From California Lodge/)}});

test('a resort delay is not an operating lift or a confirmed closure',()=>{
 const r={lifts:['Northwest Express','Zephyr Express','Lakeview Express'].map(id=>({id,name:id,status:'Delayed',rawStatus:'Delay'})),terrain:null};
 const a=accessFrom('rose','winters',{rose:r});
 assert.equal(a.anyOpen,false);assert.equal(a.scheduled,false);assert.equal(a.zones[0].kind,'unsure');assert.match(a.zones[0].why,/delayed, opening not confirmed/);
 assert.match(accessHeadline(a).text,/Published delays remain unresolved/);
 const mixed=structuredClone(r);mixed.lifts[0].status='Open';mixed.lifts[0].rawStatus='Open';
 const b=accessFrom('rose','main',{rose:mixed});assert.equal(b.zones[0].kind,'oneway');assert.match(b.zones[0].back,/delayed/);
});
