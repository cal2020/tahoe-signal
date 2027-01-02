import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain,mountain} from './page-harness.mjs';
const now='2027-01-02T05:00:00Z'; // Jan 1, 9 PM Pacific; tomorrow Jan 2.
const set=(a,k,v)=>a.run(`tripWorkspaceChange(${JSON.stringify(k)},${JSON.stringify(v)})`);
const pass=(a,k,v)=>a.run(`partyPassChange(${JSON.stringify(k)},${JSON.stringify(v)})`);
const setup=async()=>{const a=page({now});await a.settle();return a};
const fields={origin:'Vallejo, CA',area:'heavenly',base:'ca',date:'2027-01-02',arrival:'08:30',party:'4',skill:'easy',terrain:'groomed'};
const source='https://x.test';
const sample={id:'heavenly',date:'2027-01-01',issuedAt:'2027-01-01T19:00:00Z',observedAt:'2027-01-01T19:01:00Z',source,lifts:{open:8,total:12,percent:67},trails:{open:18,total:24,percent:75},rawOperations:{state:'reported'}};
const report=(a,h=sample)=>({...mountain(a.run,'heavenly',{'*':'Scheduled'},{now:Date.parse(now)}),skiDay:{date:'2027-01-01',high:h}});
const brief=a=>a.run("tripBriefMarkup('heavenly','ca',dayPlanDay())");
test('W02 9 PM controlled replay: dated daytime sample, tomorrow schedule, saved trip, pass and parking constraints, first-ride estimate',async()=>{
 const a=await setup();assert.equal(a.run('dayPlanDay()'),'2027-01-02');
 for(const [k,v] of Object.entries(fields))assert.equal(set(a,k,v),true,k);
 assert.equal(pass(a,'count','2'),true);assert.equal(pass(a,'product:0','epic'),true);assert.equal(pass(a,'product:1','epic-local'),true);assert.equal(pass(a,'confirm:0','yes'),true);
 for(const [k,v] of Object.entries({park:'10',walk:'15',queue:'5',first:'09:00',lot:'yes'}))assert.equal(set(a,k,v),true,k);
 a.feeds.lifts=[report(a)];await a.open('heavenly');
 let html=brief(a);assert.match(html,/Today · 2027-01-01.*Highest verified daytime sample: 8\/12 lifts · 67% · 18\/24 trails listed open · 75%.*Tomorrow · 2027-01-02.*Scheduled only, not running/s);assert.match(html,/Preferred terrain: Groomed runs · Preference only; availability unverified/);
 assert.match(html,/Reserve first|Reserve parking/);assert.match(a.run("skiBudget('2027-01-02',[])"),/Estimated first ride 2027-01-02 9:05 AM PT/);
 assert.equal(a.storage.has('ts-trip-draft-v1'),false);assert.equal(a.run('saveTripDraft()'),true);
 const saved=JSON.parse(a.storage.get('ts-trip-draft-v1'));assert.deepEqual(saved,{version:1,day:'2027-01-02',area:'heavenly',base:'ca',origin:'Vallejo, CA',approach:'west',shore:'',arrival:'08:30',skill:'easy',terrain:'groomed',people:4,products:['epic','epic-local']});
 const b=page({now:'2027-01-02T13:00:00Z',stored:Object.fromEntries(a.storage)});await b.settle();assert.equal(b.run('restoreTripDraft()'),true);assert.equal(b.run('dayPlanDay()'),'2027-01-02');assert.equal(b.run('tripChoices.origin'),'Vallejo, CA');assert.equal(b.run('dayPlan.arrival'),'08:30');assert.equal(b.run('tripChoices.terrain'),'groomed');assert.equal(b.run('dayPlan.level'),'easy');assert.equal(b.run('dayPlan.people'),4);assert.deepEqual(plain(b.run('partyPass.rows')),[{product:'epic',confirm:''},{product:'epic-local',confirm:''}]);assert.ok(Object.values(plain(b.run('tripBudget'))).every(v=>v===''));assert.equal(b.run("effectiveTicket('heavenly','2027-01-02')"),'');assert.doesNotMatch(b.run("skiBudget('2027-01-02',[])"),/Estimated first ride/);
 assert.equal(b.run('clearTripDraft()'),true);assert.equal(b.storage.has('ts-trip-draft-v1'),false);assert.equal(b.run('restoreTripDraft()'),false);
});
test('W02 later dates never borrow today’s actual inventory; wrong date, identity, dispute and future clock stay unknown',async()=>{
 const a=await setup();for(const bad of [{...sample,date:'2026-12-31'},{...sample,id:'rose'},{...sample,source:'https://another.test'},{...sample,observedAt:'2027-01-02T06:00:00Z'},{...sample,rawOperations:{state:'reported',sameStampConflict:true}},{...sample,lifts:{open:8,total:12,percent:99}}]){
  const r=report(a,bad);const html=a.run(`nightBeforeOperations('heavenly','2027-01-02',{mode:'none',text:'Tomorrow schedule not published'},${JSON.stringify(r)})`);assert.match(html,/No verified daytime high/);assert.doesNotMatch(html,/8\/12/);
 }
 assert.equal(a.run(`nightBeforeOperations('heavenly','2027-01-03',{mode:'none',text:'No plan'},${JSON.stringify(report(a))})`),'');
});
test('W02 expired, malformed and unsafe draft inputs are not restored or silently rolled forward',async()=>{
 const a=await setup();for(const [k,v] of Object.entries(fields))assert.equal(set(a,k,v),true,k);assert.equal(a.run('saveTripDraft()'),true);const stored=Object.fromEntries(a.storage),d=JSON.parse(stored['ts-trip-draft-v1']);
 for(const data of [{...d,base:'wrong'},{...d,skill:'none'},{...d,terrain:'unknown'},{...d,arrival:'25:00'},{...d,products:['__proto__']},{...d,shore:'incline'},{...d,people:99}]){const b=page({now,stored:{'ts-trip-draft-v1':JSON.stringify(data)}});await b.settle();assert.equal(b.run('restoreTripDraft()'),false)}
 const b=page({now:'2027-01-03T20:00:00Z',stored});await b.settle();assert.match(b.run('tripDraftMarkup()'),/expired.*data-load-plan disabled/s);assert.equal(b.run('restoreTripDraft()'),false);assert.equal(b.run('clearTripDraft()'),true);
});
