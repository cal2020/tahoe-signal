import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';

const now='2026-12-31T18:00:00Z',day='2026-12-31';
const stamp='2026-12-31T17:58:00Z';
const source='https://www.palisadestahoe.com/mountain-information/mountain-report';
const lift=(id,status='Open',closeTime='4:00 PM',extra={})=>({id,name:'Base to Base Gondola '+id,status,closeTime,...extra});
const make=(id,lifts,extra={})=>({id,source,issuedAt:stamp,observedAt:now,lifts,terrain:{trails:[]},...extra});
const full=()=>({palisades:make('palisades',[lift('849')]),alpine:make('alpine',[lift('991')])});
const choice={other:'alpine',mine:'any',skill:'blue',meet:'11:30',leave:'14:30',minutes:'30'};
const evaluate=(p,reports=full(),choices=choice,when=day)=>plain(p.run('regroupEvaluate("palisades","valley",'+JSON.stringify(when)+','+JSON.stringify(choices)+','+JSON.stringify(reports)+')'));
test('W17 expert and intermediate from opposite lodges can compare both directions and return cutoffs',async()=>{
 const p=page({now});await p.settle();
 const got=evaluate(p);
 assert.equal(got.state,'checked');assert.equal(got.returnAt,900);assert.equal(got.checks.length,2);
 assert.deepEqual(got.options.map(o=>[o.at,o.ok]),[['valley',true],['alpine',true]]);
 assert.equal(got.options[0].riders[1].out.steps[0].name,'Base to Base Gondola (to Palisades)');
 assert.equal(got.options[0].riders[1].back.steps[0].name,'Base to Base Gondola (to Alpine)');
 assert.equal(got.options[1].riders[0].back.steps[0].cutoff,960);
 // No inferred transit ability from a scheduled lift, or open status at/after cutoff.
 for(const status of ['Closed','Hold','Scheduled','Unknown','Delayed']){
  const r=full();r.alpine.lifts[0].status=status;
  const next=evaluate(p,r);assert.ok(next.options.every(o=>!o.ok));
  assert.match(JSON.stringify(next.options),new RegExp(status==='Hold'?'on hold':status==='Unknown'?'status unverified':status.toLowerCase()));
 }
 for(const [cut,expected] of [['3:00 PM',false],['3:01 PM',true],[null,false],['9:90 PM',false]]){
  const r=full();r.alpine.lifts[0].closeTime=cut;
  assert.equal(evaluate(p,r).options.find(o=>o.at==='alpine').ok,expected,String(cut));
 }
});
test('W17 stale peer, same-issue dispute, duplicate or partially open lift never verifies crossing',async()=>{
 const p=page({now});await p.settle();
 for(const extra of [{stale:true},{failedRefresh:true},{observedAt:'2026-12-31T17:49:00Z'},{issuedAt:'2026-12-29T18:00:00Z'}]){
  const r=full();Object.assign(r.alpine,extra);assert.equal(evaluate(p,r).state,'unverified');
 }
 assert.equal(evaluate(p,{palisades:full().palisades}).state,'unverified');
 for(const mutate of [r=>r.alpine.operationDispute={lifts:true},r=>r.alpine.lifts.push(lift('991','Closed')),r=>r.alpine.lifts[0].sourceConflict=true,r=>r.alpine.lifts[0].rawStatus='Open to mid-station only']){
  const r=full();mutate(r);assert.ok(evaluate(p,r).options.every(o=>!o.ok));
 }
 assert.equal(evaluate(p,full(),choice,'2027-01-01').state,'unverified');
 assert.equal(evaluate(p,full(),{...choice,meet:'10:10'}).state,'timing');
 assert.equal(evaluate(p,full(),{...choice,leave:'11:00'}).state,'timing');
 assert.equal(evaluate(p,full(),{...choice,minutes:'0'}).state,'input');
 const offline=page({now,device:{onLine:false}});await offline.settle();assert.equal(evaluate(offline).state,'unverified');
});
test('W17 named route respects skill, and an unnamed graph edge is not proof of passage',async()=>{
 const p=page({now});await p.settle();
 const map={names:{x:'Expert Chute',y:'Blue Way'},links:[['a','b',['x']],['b','a',['y']],['a','c',[]],['c','b',[]]]};
 const custom=(skill,from='a',to='b',trails=[{id:'x',name:'Expert Chute',difficulty:'Black',status:'Open'},{id:'y',name:'Blue Way',difficulty:'Blue',status:'Open'}])=>plain(p.run('regroupLeg('+JSON.stringify(map)+',{lifts:new Map(),trails:new Map('+JSON.stringify(trails.map(item=>[item.id,{item}]))+')},'+JSON.stringify(from)+','+JSON.stringify(to)+','+JSON.stringify(skill)+',900)'));
 assert.equal(custom('any').ok,true);assert.equal(custom('blue').ok,false);
 assert.equal(custom('blue','b','a').ok,true);assert.equal(custom('green','b','a').ok,false);
 assert.equal(custom('easy','b','a').ok,false,'Blue without grooming is not an easy-blue guarantee');
 assert.match(custom('any','a','c').reasons[0],/No complete named connection/);
 assert.equal(custom('any','a','b',[{id:'x',status:'Open',difficulty:'Unknown'}]).ok,false);
});
test('W17 Plan control selections and official schedule remain separate from an actual ride',async()=>{
 const p=page({now});await p.settle();
 const set=(key,v)=>p.run('tripWorkspaceChange('+JSON.stringify(key)+','+JSON.stringify(v)+')');
 set('area','palisades');set('base','valley');set('skill','any');
 const initial=p.run("regroupMarkup('palisades','valley',dayPlanDay())");assert.match(initial,/Regroup a split party/);assert.match(initial,/Other starting lodge/);assert.doesNotMatch(initial,/Listed routes fit entered times/);
 for(const [key,v] of [['Other','alpine'],['Skill','blue'],['Meet','11:30'],['Leave','14:30'],['Minutes','30']])assert.equal(set('regroup'+key,v),true,key);
 assert.equal(set('regroupOther','valley'),false);assert.equal(set('regroupMinutes','0'),false);
 p.run('liftView.reports='+JSON.stringify(full()));
 p.run('mountaineerRead.data='+JSON.stringify({kind:'published-service-window',source:'https://www.mountaineertransit.org/schedule',retrievedAt:now,liveServiceConfirmed:false,rideConfirmed:false,seasonStart:'2026-12-05',seasonEnd:'2027-04-18',opens:1020,closes:1380,exception:{date:'2026-12-31',closes:1560}}));
 const markup=()=>p.run("regroupMarkup('palisades','valley',dayPlanDay())");
 assert.equal((markup().match(/Listed routes fit entered times/g)||[]).length,2);
 assert.match(markup(),/Published cross-valley hours: 5:00 PM PT – 2:00 AM PT next day/);
 assert.match(markup(),/Entered outbound window does not fit.*Entered return window does not fit/);
 assert.match(markup(),/no vehicle, seat, wait, road passage or arrival is confirmed/);
 assert.match(markup(),/not a daytime gondola replacement.*contact Palisades Tahoe for alternate transportation/);
 p.run("liftView.reports.alpine.lifts[0].status='Closed'");
 assert.equal((markup().match(/Not verified for both skiers/g)||[]).length,2);
 assert.match(markup(),/Base to Base Gondola \(to Palisades\) · closed/);
 assert.match(markup(),/name|return/i);assert.match(markup(),/value="11:30"/);
 set('regroupMeet','18:00');set('regroupLeave','19:00');
 assert.match(markup(),/Entered outbound window fits.*Entered return window fits/);
 assert.doesNotMatch(markup(),/Listed routes fit entered times/);
 p.run("mountaineerRead.failed=true");assert.match(markup(),/Published window unavailable or older/);
 set('date','2027-01-01');assert.match(markup(),/Choose the other skier/);assert.doesNotMatch(markup(),/value="18:00"/);
});
test('W17 explicit dated resort closure overrides an otherwise open connector fixture',async()=>{
 const closedDay='2026-12-30',closedNow='2026-12-30T18:00:00Z';
 const p=page({now:closedNow});await p.settle();
 const reports=full();
 for(const report of Object.values(reports)){report.issuedAt='2026-12-30T17:58:00Z';report.observedAt=closedNow}
 assert.equal(evaluate(p,reports,choice,closedDay).state,'unverified');
});
