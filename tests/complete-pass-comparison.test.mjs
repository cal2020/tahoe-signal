import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T16:00:00Z'),H=3600000,stamp=new Date(now).toISOString();
test('fixed complete pass alternatives use common endpoints, explicit corridors and never change with a closure',async()=>{
 const a=page({now:stamp});await a.settle();
 for(const origin of ['Reno','Carson City','Truckee','Tahoe City','South Lake Tahoe','Incline Village']){
  const paths=['80','50'].map(road=>a.run(`westPassReference(${JSON.stringify(origin)},'${road}')`));
  assert.ok(paths.every(Boolean),origin);
  for(const route of paths){assert.equal(route.names[0],origin);assert.equal(route.names.at(-1),'Vallejo');assert.equal(route.fractions[0],0);assert.equal(route.fractions.at(-1),1);assert.equal(new Set(route.names).size,route.names.length)}
  assert.ok(paths[0].names.includes('Donner Summit'));assert.ok(!paths[0].names.includes('Echo Summit'));
  assert.ok(paths[1].names.includes('Echo Summit'));assert.ok(!paths[1].names.includes('Donner Summit'));
  assert.deepEqual(Array.from(paths[0].names.slice(-6)),Array.from(paths[1].names.slice(-6)));
 }
 const r=a.run("westPassReference('Reno','50')");
 assert.ok(r.names.includes('Washoe Valley'));assert.ok(r.names.includes('Kingsbury Grade (US-50)'));assert.ok(r.groups.includes('kingsbury'));assert.equal(a.run("Object.hasOwn(corridorLabels,'kingsbury')"),true);assert.equal(a.run("Object.hasOwn(corridorLabels,'approach88')"),true);assert.ok(r.legs.some(l=>l[4].nv==='I-580'));
 assert.ok(r.legs.some(l=>l[4].nv==='US-50'));
 assert.ok(a.run("westPassReference('Reno','80').legs.some(l=>l[4].nv==='I-80')"));
 assert.ok(a.run("westPassReference('South Lake Tahoe','80').legs.some(l=>l[1]==='west89')"));
});
test('two estimated arrival profiles retain common downstream warnings, independent unknown Nevada coverage and road blockage',async()=>{
 const a=page({now:stamp});await a.settle();
 a.run(`passTripComparison.origin='Reno';passTripComparison.departure=${now};passTripComparison.minutes={'80':'240','50':'360'}`);
 const names=a.run("Array.from(new Set(['80','50'].flatMap(road=>westPassReference('Reno',road).names)))");
 const points=Array.from(names,n=>({name:n,issuedAt:stamp,gridIssuedAt:stamp,elevationFt:100,unavailable:false,incomplete:false,warnings:n==='Davis'?[{event:'Flood Warning',start:now,end:now+8*H,expires:now+8*H}]:[],hours:Array.from({length:9},(_,i)=>({start:now+i*H,end:now+(i+1)*H,temperatureF:45,precipChance:10,forecast:'Clear',gustMph:10,daylight:true}))}));
 const paths=['80','50'].map(r=>a.run(`stormRouteScreen(westPassReference('Reno','${r}'),${JSON.stringify(points)},${now},${r==='80'?240:360},'east',${now})`));
 assert.ok(paths.every(r=>r.rows.find(p=>p.name==='Davis').warnings.includes('Flood Warning')));
 assert.notEqual(paths[0].rows.find(p=>p.name==='Davis').at,paths[1].rows.find(p=>p.name==='Davis').at);
 assert.equal(paths[0].arrival,now+4*H);assert.equal(paths[1].arrival,now+6*H);
 a.run(`corridorPlan.data.valley={retrievedAt:'${stamp}',points:${JSON.stringify(points)}};supplementalState.nevada.failed=true;state.chp={retrievedAt:'${stamp}',incidents:[{id:'X',road:'80',scope:'return',location:'Davis',direction:'WB',type:'Traffic Collision',reportedAt:'${stamp}'}]}`);
 const html=a.run("westPassComparisonMarkup(Date.now())");
 assert.equal((html.match(/Flood Warning/g)||[]).length,2);
 assert.match(html,/I-580 NV/);assert.match(html,/I-80 NV/);assert.match(html,/Unverified coverage/);assert.match(html,/I-80 · Nevada evidence · Reno → Truckee/);assert.match(html,/I-80 · California evidence · Reno → Truckee/);assert.match(html,/Cross-border reference leg; exact state-line crossing time not calculated/);assert.match(html,/gust evidence incomplete/);
 assert.equal((html.match(/Traffic Collision · Davis · current report, future impact unknown/g)||[]).length,2);
 assert.match(html,/fixed reference highways|Fixed reference highways/);assert.doesNotMatch(html,/recommended route|road cleared|safe to travel/i);
 a.run("passTripComparison.origin='South Lake Tahoe';laneView.data={retrievedAt:new Date(Date.now()).toISOString(),districts:[],rows:[{road:'SR-89',scope:'mountain',direction:'Northbound',from:'Emerald Bay',to:'Tahoe City',mainline:true,seasonal:true,status:'active',recordedAt:new Date(Date.now()).toISOString()}]}");
 const seasonal=a.run("westPassComparisonMarkup(Date.now())");
 assert.match(seasonal,/Seasonal closure/);assert.match(seasonal,/South Lake Tahoe → Emerald Bay → Tahoe City → Olympic Valley → Truckee/);
});
test('removing only I-580 preserves US-50 and I-80 records, and a planned closure overlaps only the matching segment time',async()=>{
 const a=page({now:stamp});await a.settle();
 const groups=['I-80','I-580','US-50'].map((route,i)=>({route,segments:[{segment:route==='I-580'?'Reno to Carson City':route==='I-80'?'Reno to Verdi':'Carson City to Spooner Junction',status:i===0?'Chains or Snow Tires Required':'Clear',observedAt:stamp,direction:route==='I-580'?'Southbound':'Westbound'}],incidentsAt:stamp,incidents:route==='US-50'?[{id:'planned',scheduled:true,fullClosure:true,observedAt:stamp,starts:new Date(now+H).toISOString(),ends:new Date(now+5*H).toISOString(),location:'Spooner Junction',direction:'Westbound'}]:[]}));
 a.run(`supplementalState.nevada={data:{retrievedAt:'${stamp}',groups:${JSON.stringify(groups)}}}`);
 const result=a.run(`stormRouteScreen(westPassReference('Reno','50'),[],${now},360,'east',${now})`);
 const constraints=()=>a.run(`westPassTimedConstraints(westPassReference('Reno','50'),${JSON.stringify(result)})`);
 assert.ok(constraints().some(c=>c.name.startsWith('US-50 ·')&&c.summary.includes('overlaps estimated traversal')));
 a.run("supplementalState.nevada.data.groups=supplementalState.nevada.data.groups.filter(g=>g.route!=='I-580')");
 assert.ok(constraints().some(c=>c.name.startsWith('I-580 ·')&&c.summary.includes('Unverified coverage')));
 assert.ok(constraints().some(c=>c.name.startsWith('US-50 ·')&&c.summary.includes('Planned closure')));
 assert.match(a.run("tripRoadGate(['I-80'])"),/Chains or snow tires|Restrictions or advisories/i);
 const later=a.run(`stormRouteScreen(westPassReference('Reno','50'),[],${now+6*H},360,'east',${now})`);
 assert.ok(!a.run(`westPassTimedConstraints(westPassReference('Reno','50'),${JSON.stringify(later)})`).some(c=>c.summary.includes('overlaps estimated traversal')));
});
