import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {accessBlock,pageSource,plain} from './page-harness.mjs';
const block=pageSource.slice(pageSource.indexOf('const planTrailZones='),pageSource.indexOf('const dayPlanLevels='));
const {accessMaps,accessFrom,planReach,planBackups,planGrade,planRuns,planRunsList,planWeather}=vm.runInNewContext("'use strict';"+accessBlock+block+';({accessMaps,accessFrom,planReach,planBackups,planGrade,planRuns,planRunsList,planWeather})',{Intl,Date});
const backups=(area,base,...rest)=>plain(planBackups(area,base,...rest)),find=(list,lift)=>list.find(k=>k.lift.startsWith(lift));
const lodges=Object.entries(plain(accessMaps)).flatMap(([id,map])=>(id==='palisades'?['palisades','alpine']:[id]).flatMap(area=>Object.keys(map.bases).map(base=>[area,base,map])));
const report=(map,lifts={},trails=[])=>({lifts:[...new Set([...map.links.map(l=>l[2]).filter(id=>!Array.isArray(id)),...map.zones.flatMap(z=>z[3]?.lifts||[])])].map(id=>({id,name:id,status:lifts[id]||lifts['*']||'Open'})),terrain:{trails:[
 ...[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))].filter(id=>!trails.some(t=>t.id===id)).map(id=>({id,status:'Open',difficulty:'Green',area:'connector'})),...trails
]}});

// Can you ski and ride from one place to another? A plain search, written separately from the page's own solver.
const walk=(map,from,runs)=>{const seen=new Set([from]),queue=[from];while(queue.length){const at=queue.pop();for(const [a,b,by] of map.links)if(a===at&&!seen.has(b)&&runs(by)){seen.add(b);queue.push(b)}}return seen};
const areasOf=(area,base,map)=>map.zones.filter(([,,,o])=>!o?.on||o.on===area).map(([node,label,,o])=>({node,label,own:node===base||(o?.hide||[]).includes(base)}));
const reachable=(area,base,map,runs)=>{const from=walk(map,base,runs),home=map.links.some(([a,,by])=>a===base&&!Array.isArray(by)&&!(map.connectors||[]).includes(by)&&runs(by))||map.zones.some(z=>z[0]===base&&(z[3]?.lifts||[]).some(runs));return areasOf(area,base,map).filter(z=>z.own?home:from.has(z.node)&&walk(map,z.node,runs).has(base)).map(z=>z.label)};

test('losing Sky Express costs California Lodge the Nevada side, and the other three lodges still get there',()=>{
 const sky=find(backups('heavenly','ca'),'Sky');assert.deepEqual([sky.lost,sky.all,sky.none,sky.stuck],[['Nevada side','Tamarack','Lower Nevada'],false,false,[]]);
 assert.deepEqual(sky.options.map(o=>o.base).sort(),['boulder','stage','village']);assert.ok(sky.options.every(o=>!o.part&&o.gets.length===3));
});
test('when only the way back is lost, the advice is to stay out of that area, never to change lodge',()=>{
 for(const [area,base,lift,stuck] of [['heavenly','stage','Sky','Upper California'],['heavenly','boulder','Sky','Upper California'],['heavenly','village','Sky','Upper California'],['kirkwood','village','TC Express','Timber Creek'],['kirkwood','village','Iron Horse','Backside'],['rose','main','Zephyr','Slide side'],['rose','winters','Northwest','Main Lodge side'],['palisades','valley','Base to Base Gondola (to Palisades)','Alpine side'],['alpine','alpine','Base to Base Gondola (to Alpine)','Olympic Valley side']]){
  const k=find(backups(area,base),lift);assert.deepEqual([k.lost,k.stuck,k.options,k.none],[[],[stuck],[],false],area+' '+base+' '+lift);
 }
});
test('losing the only lift at a lodge means you cannot get onto the mountain from there',()=>{
 for(const [area,base,lift] of [['heavenly','village','Gondola'],['heavenly','stage','Stagecoach'],['heavenly','boulder','Boulder Chair'],['kirkwood','timber','TC Express'],['rose','winters','Zephyr']])assert.equal(find(backups(area,base),lift).none,true,area+' '+base);
 const rose=find(backups('rose','main'),'Northwest');assert.deepEqual([rose.none,rose.lost,rose.options,rose.elsewhere],[false,['Slide side'],[],['winters']],'Lakeview still runs at Main Lodge');
 for(const [area,base,lift] of [['heavenly','ca','Powderbowl'],['heavenly','boulder','North Bowl']]){const k=find(backups(area,base),lift);assert.deepEqual([k.none,k.all],[false,true],area+' '+base)}
});
test('every plan B on every mountain holds up against a separate search',()=>{
 let checked=0;for(const [area,base,map] of lodges){
  const all=()=>true,had=reachable(area,base,map,all),lifts=[...new Set(map.links.map(l=>l[2]).filter(id=>!Array.isArray(id)))],told=new Map(backups(area,base).map(k=>[k.id,k]));
  for(const id of lifts){const runs=by=>by!==id,left=reachable(area,base,map,runs),gone=had.filter(z=>!left.includes(z)),from=walk(map,base,runs),k=told.get(id),where=area+' '+base+' '+id;if(!k){assert.deepEqual(gone,[],where+' should have been mentioned');continue}
   const own=new Set(areasOf(area,base,map).filter(z=>z.own).map(z=>z.label)),stuck=gone.filter(l=>!own.has(l)&&from.has(areasOf(area,base,map).find(z=>z.label===l).node));assert.deepEqual(k.stuck,stuck,where);assert.deepEqual(k.lost,gone.filter(l=>!own.has(l)&&!stuck.includes(l)),where);
   for(const o of k.options){const gets=reachable(area,o.base,map,runs);assert.notEqual(o.base,base);assert.ok(o.gets.length&&o.gets.every(z=>gets.includes(z)),where+' '+o.base);assert.ok(gets.length>left.length,where+': '+o.base+' must beat staying put');assert.equal(o.total,gets.length);assert.equal(o.part,o.gets.length<k.lost.length);checked++}
   const others=Object.keys(map.bases).filter(b=>b!==base&&reachable(area,b,map,runs).some(z=>k.lost.includes(z)));if(!k.options.length)assert.deepEqual(k.elsewhere,others,where);}
 }
 assert.ok(checked>15,String(checked));assert.deepEqual(backups('heavenly','nowhere'),[]);assert.deepEqual(backups('nowhere','ca'),[]);
});
test('with random closures, holds and shut trails, there-and-back is right and agrees with the lodge card',()=>{
 let seed=20261225,checked=0;const random=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648,states=['Open','Open','Open','Open','Scheduled','Weather risk','Hold','Closed','Closed for day','Unknown'];
 for(const [area,base,map] of lodges)for(let round=0;round<120;round++){
  const status={},trails=[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))].map(id=>({id,area:'x',status:random()<.15?'Closed':'Open'})),ids=[...new Set([...map.links.map(l=>l[2]).filter(id=>!Array.isArray(id)),...map.zones.flatMap(z=>z[3]?.lifts||[])])];for(const id of ids)status[id]=states[Math.floor(random()*states.length)];
  if(!ids.some(id=>status[id]==='Open'&&!(map.connectors||[]).includes(id)))continue;
  const r=report(map,status,trails),reports=area==='palisades'||area==='alpine'?{palisades:r,alpine:r}:{[area]:r},shut=new Set(trails.filter(t=>t.status==='Closed').map(t=>t.id)),runs=by=>Array.isArray(by)?!by.length||!by.every(id=>shut.has(id)):['Open','Scheduled','Weather risk'].includes(status[by]);
  const got=plain(planReach(area,reports)(base)),want=reachable(area,base,map,runs),where=area+' '+base+' '+round;assert.deepEqual(map.zones.filter(z=>got.both.includes(z[0])&&(!z[3]?.on||z[3].on===area)).map(z=>z[1]),want,where);
  const card=plain(accessFrom(area,base,reports)).zones.filter(z=>['yes','planned','risk','oneway'].includes(z.kind)&&z.backTier<=2).map(z=>z.label),own=areasOf(area,base,map).filter(z=>z.own).map(z=>z.label);assert.deepEqual([...card].sort(),want.filter(z=>!own.includes(z)).sort(),where+' lodge card');checked++;
 }
 assert.ok(checked>1200,String(checked));
});
test('before opening, the plan and the lodge card agree on what the resort means to open',()=>{
 let seed=7,checked=0;const random=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648,states=['Scheduled','Scheduled','Scheduled','Weather risk','Hold','Closed'];
 for(const [area,base,map] of lodges)for(let round=0;round<60;round++){
  const status={},trails=[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))].map(id=>({id,area:'x',status:random()<.5?'Closed':'Open'}));for(const id of [...map.links.map(l=>l[2]).filter(id=>!Array.isArray(id)),...map.zones.flatMap(z=>z[3]?.lifts||[])])status[id]??=states[Math.floor(random()*states.length)];
  if(!Object.values(status).some(s=>s==='Scheduled'||s==='Weather risk'))continue;const r=report(map,status,trails),reports=area==='palisades'||area==='alpine'?{palisades:r,alpine:r}:{[area]:r},got=plain(planReach(area,reports)(base)),own=areasOf(area,base,map).filter(z=>z.own).map(z=>z.node);
  assert.deepEqual(got.both.filter(n=>!own.includes(n)).sort(),plain(accessFrom(area,base,reports)).zones.filter(z=>['yes','planned','risk','oneway'].includes(z.kind)&&z.backTier<=2).map(z=>z.node).sort(),area+' '+base+' '+round);checked++;
 }
 assert.ok(checked>600,String(checked));
});
test('a lodge whose own lifts are shut is never offered',()=>{
 const reports={heavenly:report(accessMaps.heavenly,{2774:'Closed',2845:'Closed',2782:'Hold'})},reach=planReach('heavenly',reports);assert.deepEqual([reach('boulder').home,reach('village').home,reach('stage').home],[false,false,true]);
 for(const k of backups('heavenly','ca',reports))assert.ok(!k.options.some(o=>['boulder','village'].includes(o.base)),k.lift);
 const kirkwood={kirkwood:report(accessMaps.kirkwood,{3185:'Closed'})};assert.equal(planReach('kirkwood',kirkwood)('timber').home,false);assert.deepEqual(plain(planReach('kirkwood',kirkwood)('village').there),['timber']);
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
 assert.deepEqual(plain(planRunsList('heavenly','easy',{heavenly:{terrain:{trails:live.trails}}})),[['California',15],['Nevada',11],['Top of Gondola',5]]);
});
test('an alert for another forecast zone in the same office is left out, and gusts are read only from gust wording',()=>{
 const period=text=>({name:'Saturday',startTime:'2026-12-26T06:00:00-08:00',endTime:'2026-12-26T18:00:00-08:00',temperature:30,windSpeed:'10 mph',windDirection:'SW',shortForecast:'Snow',detailedForecast:text}),alert=(event,onset,ends,zones)=>({event,onset,ends,source:'x',...(zones?{zones}:{})});
 const on=(text,alerts=[],zone='CAZ133')=>plain(planWeather('kirkwood','2026-12-26',{reports:[{id:'kirkwood',office:'STO',forecastZone:zone,periods:[period(text)]}],warnings:{groups:[{office:'STO',alerts}]}}));
 const mine=['2026-12-26T04:00:00-08:00','2026-12-26T22:00:00-08:00'];assert.deepEqual(on('Snow.',[alert('Mine',...mine,['CAZ133']),alert('Theirs',...mine,['CAZ136']),alert('Both',...mine,['CAZ136','CAZ133']),alert('No zones given',...mine)]).alerts.map(a=>a.event),['Mine','Both','No zones given']);
 assert.deepEqual(on('Snow.',[alert('Starts at 6 PM','2026-12-26T18:00:00-08:00','2026-12-27T10:00:00-08:00'),alert('Over by 4 AM','2026-12-25T18:00:00-08:00','2026-12-26T04:00:00-08:00'),alert('Starts at 10 PM','2026-12-26T22:00:00-08:00','2026-12-27T10:00:00-08:00')]).alerts.map(a=>a.event),['Starts at 6 PM'],'The drive home counts, the night does not');
 for(const [text,gust] of [['Winds, with gusts as high as 55 mph.',55],['Winds could gust as high as 40 mph.',40],['Wind gusting to 35 mph.',35],['Gusts 30 to 45 mph.',45],['Gusts 30-40 mph.',40],['Gusts between 30 and 40 mph.',40],['Gusty winds. Southwest wind 10 to 20 mph.',null],['Southwest wind 10 to 20 mph.',null]])assert.equal(on(text).gust,gust,text);
});
test('the forecast is picked by time, not by name, and alerts must overlap the day',()=>{
 const real=JSON.parse(readFileSync('tests/fixtures/forecast-evening.json','utf8')),on=day=>plain(planWeather('heavenly',day,real));
 assert.deepEqual([on('2026-12-25').name,on('2026-12-25').temperature,on('2026-12-25').gust,on('2026-12-25').snow,on('2026-12-25').fresh],['Christmas Day',30,55,true,'1 to 3 inches']);assert.deepEqual(on('2026-12-25').alerts.map(a=>a.event),['Winter Weather Advisory']);assert.deepEqual(on('2026-12-26').alerts.map(a=>a.event),['Winter Storm Warning']);assert.deepEqual(on('2026-12-27').alerts,[],'The Sacramento office warning is for other mountains');
 assert.equal(on('2027-01-20'),null);assert.equal(on('2026-12-24'),null,'Only the night is left');for(const bad of [undefined,null,{},{reports:[{id:'heavenly',unavailable:true}]}])assert.equal(planWeather('heavenly','2026-12-25',bad),null);
 const spring={reports:[{id:'heavenly',office:'REV',periods:[{name:'Sunday',startTime:'2027-03-14T06:00:00-07:00',endTime:'2027-03-14T18:00:00-07:00',temperature:40,windSpeed:'10 mph',windDirection:'W',shortForecast:'Sunny',detailedForecast:'Sunny.'}]}]};assert.equal(planWeather('heavenly','2027-03-14',spring).gust,null);assert.equal(planWeather('heavenly','2027-03-13',spring),null);
});
