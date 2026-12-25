import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {accessBlock,pageSource,plain} from './page-harness.mjs';
const block=pageSource.slice(pageSource.indexOf('const planTrailZones='),pageSource.indexOf('const dayPlanLevels='));
const {accessMaps,planBackups,planGrade,planRuns,planRunsList,planWeather}=vm.runInNewContext(accessBlock+block+';({accessMaps,planBackups,planGrade,planRuns,planRunsList,planWeather})',{Intl,Date});
const backups=(area,base,...rest)=>plain(planBackups(area,base,...rest)),find=(list,lift)=>list.find(k=>k.lift.startsWith(lift));
const lodges=Object.entries(accessMaps).flatMap(([id,map])=>(id==='palisades'?['palisades','alpine']:[id]).flatMap(area=>Object.keys(map.bases).map(base=>[area,base,map])));
const report=(map,lifts={},trails=[])=>({lifts:[...new Set([...map.links.map(l=>l[2]).filter(id=>!Array.isArray(id)),...map.zones.flatMap(z=>z[3]?.lifts||[])])].map(id=>({id,name:id,status:lifts[id]||lifts['*']||'Open'})),terrain:{trails}});

test('losing Sky Express costs California Lodge the Nevada side, and the other three lodges still get there',()=>{
 const sky=find(backups('heavenly','ca'),'Sky');assert.deepEqual(sky.lost,['Nevada side','Tamarack','Lower Nevada']);assert.equal(sky.all,false);
 for(const base of ['stage','boulder','village'])assert.deepEqual(sky.options.find(o=>o.base===base).gets,['Nevada side','Tamarack','Lower Nevada'],base);
 const back=find(backups('heavenly','stage'),'Sky');assert.deepEqual([back.lost,back.strands],[[],['Upper California']],'From Nevada, Sky is the way home');assert.deepEqual(back.options.map(o=>o.base),['ca'],'A lodge that is stuck the same way is no plan B');
});
test('with live status, a lodge whose own way up is shut is not offered',()=>{
 const reports={heavenly:report(accessMaps.heavenly,{2775:'Closed',2782:'Closed',2784:'Closed',2783:'Closed'})},sky=find(backups('heavenly','ca',reports),'Sky');
 assert.equal(sky.down,true);assert.deepEqual(sky.options.map(o=>o.base).sort(),['boulder','stage']);assert.equal(find(backups('heavenly','ca',reports),'Powderbowl').down,false);
 const night={heavenly:report(accessMaps.heavenly,{'*':'Scheduled',2775:'Closed'})};assert.deepEqual(find(backups('heavenly','ca',night,true),'Sky').options.map(o=>o.base).sort(),['boulder','stage','village']);
});
test('every plan B on every mountain is true when checked by hand-rolled reachability',()=>{
 let checked=0;
 for(const [area,base,map] of lodges)for(const k of backups(area,base)){
  const reach=from=>{const seen=new Set([from]),queue=[from];while(queue.length){const at=queue.pop();for(const [a,b,by] of map.links)if(a===at&&by!==k.id&&!seen.has(b)){seen.add(b);queue.push(b)}}return seen};
  const node=label=>map.zones.find(z=>z[1]===label&&(!z[3]?.on||z[3].on===area)),here=reach(base);
  for(const label of k.lost)assert.ok(!here.has(node(label)[0]),area+' '+base+' '+k.lift+' '+label);for(const label of k.strands)assert.ok(here.has(node(label)[0])&&!reach(node(label)[0]).has(base));
  for(const o of k.options){assert.notEqual(o.base,base);for(const label of o.gets){const z=node(label),own=z[0]===o.base||(z[3]?.hide||[]).includes(o.base);assert.ok(own||reach(o.base).has(z[0])&&reach(z[0]).has(o.base),area+' '+base+' '+k.lift+' → '+o.base+' '+label);checked++}for(const label of o.oneway){const z=node(label);assert.ok(reach(o.base).has(z[0])&&!reach(z[0]).has(o.base));checked++}}
 }
 assert.ok(checked>40,String(checked));assert.deepEqual(backups('heavenly','nowhere'),[]);assert.deepEqual(backups('nowhere','ca'),[]);
});
test('trail wording from every feed is graded, and "Very Difficult" is never an easy run',()=>{
 const grades={green:['Green','Easy','Easiest','Beginner'],blue:['Blue','Intermediate','More Difficult'],hard:['Black','DoubleBlack','Double Blue','Very Difficult','Most Difficult','Advanced','Expert','Extreme']};
 for(const [grade,words] of Object.entries(grades))for(const w of words)assert.equal(planGrade(w),grade,w);for(const w of ['TerrainPark','Terrain Park','Nordic','',null,undefined,'Lift'])assert.equal(planGrade(w),null,String(w));
});
test('runs count only where you can ski and get back, and unknown areas never count',()=>{
 const trail=(area,difficulty,groomed=false,status='Open')=>({area,difficulty,groomed,status}),trails=[trail('California','Green'),trail('California','Blue',true),trail('California','Blue'),trail('Nevada','Green'),trail('Nevada','TerrainPark'),trail('Somewhere new','Green'),trail('California','Green',true,'Closed')],reports={heavenly:report(accessMaps.heavenly,{2775:'Closed',2782:'Closed'},trails)},runs=(base,level)=>plain(planRuns('heavenly',base,level,reports));
 assert.deepEqual([runs('ca','green').open,runs('ca','green').elsewhere],[1,1]);assert.equal(runs('ca','easy').open,2);assert.equal(runs('ca','blue').open,3);assert.equal(runs('ca','any').open,3);assert.deepEqual([runs('stage','green').open,runs('stage','green').elsewhere],[1,1],'California is one way from Nevada with Sky shut');
 assert.deepEqual(plain(planRunsList('heavenly','green',reports)),[['California',1],['Nevada',1]]);assert.equal(planRuns('rose','main','any',{rose:{lifts:[{id:'Northwest Express',name:'x',status:'Open'}],terrain:null}}).published,false);assert.equal(planRuns('heavenly','ca','any',{}).published,false);
 const kirkwood={kirkwood:report(accessMaps.kirkwood,{},[trail('Cross Country Center','Green'),trail('Bowls','Black'),trail('Frontside','Green')])};assert.deepEqual([planRuns('kirkwood','village','any',kirkwood).open,planRuns('kirkwood','village','any',kirkwood).elsewhere],[1,0]);
});
test('every trail area in the recorded feeds maps to a real part of that mountain',()=>{
 const live=JSON.parse(readFileSync('tests/fixtures/heavenly-evening.json','utf8'));for(const area of new Set(live.trails.map(t=>t.area)))assert.ok(planRunsList('heavenly','any',{heavenly:{terrain:{trails:live.trails}}}).some(([name])=>name===area),area);
 assert.deepEqual(plain(planRunsList('heavenly','easy',{heavenly:{terrain:{trails:live.trails}}})),[['California',15],['Nevada',11],['Top of Gondola',6]]);
});
test('the forecast is picked by time, not by name, and alerts must overlap the day',()=>{
 const real=JSON.parse(readFileSync('tests/fixtures/forecast-evening.json','utf8')),on=day=>plain(planWeather('heavenly',day,real));
 assert.deepEqual([on('2026-12-25').name,on('2026-12-25').temperature,on('2026-12-25').gust,on('2026-12-25').snow],['Christmas Day',30,55,true]);assert.deepEqual(on('2026-12-25').alerts.map(a=>a.event),['Winter Weather Advisory']);assert.deepEqual(on('2026-12-26').alerts.map(a=>a.event),['Winter Storm Warning']);assert.deepEqual(on('2026-12-27').alerts,[],'The Sacramento office warning is for other mountains');
 assert.equal(on('2027-01-20'),null);assert.equal(on('2026-12-24'),null,'Only the night is left');for(const bad of [undefined,null,{},{reports:[{id:'heavenly',unavailable:true}]}])assert.equal(planWeather('heavenly','2026-12-25',bad),null);
 const spring={reports:[{id:'heavenly',office:'REV',periods:[{name:'Sunday',startTime:'2027-03-14T06:00:00-07:00',endTime:'2027-03-14T18:00:00-07:00',temperature:40,windSpeed:'10 mph',windDirection:'W',shortForecast:'Sunny',detailedForecast:'Sunny.'}]}]};assert.equal(planWeather('heavenly','2027-03-14',spring).gust,null);assert.equal(planWeather('heavenly','2027-03-13',spring),null);
});
