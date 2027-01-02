import test from 'node:test';
import assert from 'node:assert/strict';
import {compareRoseReference,checkRoseRoute} from '../scripts/live-rose-route-agreement.mjs';
const now=Date.parse('2027-01-01T16:00:00Z'),hour=3600000,issue=new Date(now-hour).toISOString(),start=new Date(now).toISOString(),end=new Date(now+hour).toISOString();
const point=['Mt. Rose ski area',39.328,-119.885],metadata={properties:{gridId:'REV',gridX:41,gridY:98}};
const hourly={properties:{updateTime:issue,elevation:{unitCode:'wmoUnit:ft',value:8200},periods:[{startTime:start,endTime:end,temperature:27,temperatureUnit:'F',isDaytime:true,shortForecast:'Snow',windDirection:'SW',windSpeed:'10 mph',probabilityOfPrecipitation:{unitCode:'wmoUnit:percent',value:90}}]}};
const grid={properties:{gridId:'REV',gridX:41,gridY:98,updateTime:issue,windGust:{uom:'wmoUnit:mi_h-1',values:[{validTime:start+'/PT1H',value:25}]},snowLevel:{uom:'wmoUnit:ft',values:[{validTime:start+'/PT1H',value:4500}]},quantitativePrecipitation:{uom:'wmoUnit:mm',values:[{validTime:start+'/PT6H',value:6}]}}};
const alerts={features:[]};
const app={name:point[0],lat:point[1],lon:point[2],gridId:'REV/41,98',issuedAt:issue,gridIssuedAt:issue,elevationFt:8200,warnings:[],incomplete:false,hours:[{start:now,end:now+hour,temperatureF:27,daylight:true,forecast:'Snow',wind:'SW 10 mph',precipChance:90,gustMph:25,snowLevelFt:4500,precipAmountIn:null}]};
const compare=(a=app,g=grid,h=hourly,alertsSource=alerts)=>compareRoseReference(point,a,metadata,h,g,alertsSource,now);
test('independent Mt. Rose grid gate requires exact issued hourly and grid values, respects unknown QPF, rejects missing/changed observations',()=>{
 const r=compare();assert.equal(r.state,'matched-source-issue-and-known-fields');assert.equal(r.hourlyMatched,1);assert.equal(r.knownFields,7);assert.equal(r.unknownFields,1);
 assert.equal(compare({...app,issuedAt:start}).state,'different-issue');
 assert.equal(compare({...app,archiveConstraint:{grid:true}}).state,'stale-or-disputed');
 assert.equal(compare({...app,gridId:'REV/40,98'}).state,'grid-mismatch');
 assert.equal(compare({...app,hours:[{...app.hours[0],precipAmountIn:0}]}).state,'hourly-mismatch');
 assert.equal(compare({...app,hours:[]}).state,'hourly-mismatch');
 assert.equal(compare(app,grid,hourly,null).state,'alert-coverage-unverified');
 assert.equal(compare(app,null).state,'source-unavailable');
});

test('highway summit independent gate requires the published road reference, exact grid elevation delta and reports comparability independently',()=>{
 const summit=['Mt. Rose Highway summit',39.31163,-119.89983];
 const road={...app,name:summit[0],lat:summit[1],lon:summit[2],roadElevationFt:8911,elevationSource:'https://fhwaapps.fhwa.dot.gov/bywaysp/byway/2034',gridElevationDifferenceFt:-711};
 const r=compareRoseReference(summit,road,metadata,hourly,grid,alerts,now);
 assert.equal(r.state,'matched-source-issue-and-known-fields');assert.equal(r.gridElevationDifferenceFt,-711);assert.equal(r.passGridComparable,false);
 for(const change of [{roadElevationFt:8200},{gridElevationDifferenceFt:0},{elevationSource:null}])assert.equal(compareRoseReference(summit,{...road,...change},metadata,hourly,grid,alerts,now).state,'road-elevation-mismatch');
});

test('issue mismatch preserves both publication clocks and direction of the mismatch; duplicated app hours cannot pass',()=>{
 const a={...app,issuedAt:new Date(now-2*hour).toISOString(),gridIssuedAt:start};
 const r=compare(a);
 assert.equal(r.state,'different-issue');
 assert.deepEqual(r.issues.hourly,{appAt:a.issuedAt,sourceAt:issue,relation:'app-older'});
 assert.deepEqual(r.issues.grid,{appAt:start,sourceAt:issue,relation:'independent-source-older'});
 assert.equal(compare({...app,hours:[...app.hours,...app.hours]}).state,'duplicate-app-hours');
});
test('different-issue audit preserves bounded app withholding and revalidation evidence without implying recovery',()=>{
 const older=new Date(now-8*hour).toISOString(),r=compare({...app,issuedAt:older,gridIssuedAt:older,unavailable:true,hours:[],officePeerLag:{state:'unresolved',reason:'exact-current-generation-not-verified',peerGrid:'REV/42,98',peerHourlyIssue:issue,recheckHourlyIssue:older,recheckGridIssue:older,arbitrary:'PRIVATE NOTES'},archiveConstraint:{hourly:'older-issue',grid:'disputed',other:'PRIVATE NOTES'},archiveIssue:{issuedAt:issue,gridIssuedAt:issue,checkedAt:start,other:'PRIVATE NOTES'},archiveRevalidation:{state:'unresolved',reason:'cell-recheck-budget-already-used',attempts:[{product:'grid',issue:older,state:'transport-unavailable',requested:true}]}});
 assert.equal(r.state,'different-issue');assert.equal(r.appUnavailable,true);assert.equal(r.appOfficePeerLag.reason,'exact-current-generation-not-verified');assert.equal(r.appOfficePeerLag.recheckHourlyIssue,older);assert.deepEqual(r.appArchiveConstraint,{hourly:'older-issue',grid:'disputed'});assert.deepEqual(r.appArchiveIssue,{issuedAt:issue,gridIssuedAt:issue,checkedAt:start});assert.equal(r.appArchiveRevalidation.attempts[0].state,'transport-unavailable');assert.doesNotMatch(JSON.stringify(r),/PRIVATE NOTES/);
});
test('corridor audit refuses missing or stale app receipt before official reads',async()=>{
 const calls=[],points=[app,...['South Reno','SR-431 Bulls Eye','Mt. Rose Highway summit'].map(name=>({...app,name}))];
 for(const retrievedAt of [null,new Date(now-6*60000).toISOString(),new Date(now+2*60000).toISOString()]){
  calls.length=0;
  const r=await checkRoseRoute({clock:()=>now,origin:'https://candidate.invalid',fetcher:async (u,opts)=>{
   calls.push(u);assert.equal(opts.cache,'no-store');assert.equal(opts.headers['Cache-Control'],'no-cache');
   return Response.json({group:'rose',points,retrievedAt});
  }});
  assert.equal(r.status,'app-retrieval-clock-unverified');assert.equal(r.matched,0);assert.deepEqual(calls,['https://candidate.invalid/api/return-weather-rose']);
 }
});

const corridorPoints=[['South Reno',39.44975,-119.77658],['SR-431 Bulls Eye',39.33788,-119.86161],point,['Mt. Rose Highway summit',39.31163,-119.89983]];
const corridorApp={group:'rose',retrievedAt:start,points:corridorPoints.map(([name,lat,lon])=>({...app,name,lat,lon,...(name==='Mt. Rose Highway summit'?{roadElevationFt:8911,elevationSource:'https://fhwaapps.fhwa.dot.gov/bywaysp/byway/2034',gridElevationDifferenceFt:8200-8911}:{})}))};
const older=new Date(now-2*hour).toISOString(),newer=new Date(now-30*60000).toISOString();
function corridorFetcher(mode,calls){return async(url,opts)=>{
 calls.push({url,accept:opts.headers.Accept});
 if(url.includes('/points/'))return Response.json(metadata);
 if(url.includes('/alerts/'))return Response.json(alerts);
 const isHourly=url.endsWith('/forecast/hourly'),source=isHourly?hourly:grid,rechecking=opts.headers.Accept==='application/geo+json';
 if(rechecking&&mode==='denied')return new Response(null,{status:403});
 const issued=mode==='newer-initial'?newer:!rechecking?older:mode==='still-old'?older:mode==='too-new'?newer:issue;
 const identity=rechecking&&mode==='wrong-grid'?{gridId:'REV',gridX:40,gridY:97}:{};
 return Response.json({properties:{...source.properties,...identity,updateTime:issued}});
}}
test('corridor revalidation compares only a newer exact-cell direct receipt and retains both original clocks',async()=>{
 const calls=[],r=await checkRoseRoute({clock:()=>now,readApp:async()=>corridorApp,fetcher:corridorFetcher('recovers',calls)});
 assert.equal(r.status,'rose-route-agreement-verified');assert.equal(r.matched,4);
 assert.equal(r.independentRequests,24);assert.equal(r.revalidationRequests,8);
 for(const row of r.results)for(const kind of ['hourly','grid']){
  assert.deepEqual(row.sourceReceipts[kind].map(x=>x.issue),[older,issue]);
  assert.equal(row.selectedSourceReceipt[kind].issue,issue);assert.equal(row.issues[kind].relation,'same');
 }
 assert.ok(calls.every(c=>!c.url.includes('cachebust')));
});
test('corridor revalidation cannot pass still older, wrong-cell or newer-than-app representations; newer initial source is never retried',async()=>{
 for(const mode of ['still-old','wrong-grid','too-new','newer-initial']){
  const calls=[],r=await checkRoseRoute({clock:()=>now,readApp:async()=>corridorApp,fetcher:corridorFetcher(mode,calls)});
  assert.equal(r.status,'rose-route-agreement-incomplete');assert.equal(r.matched,0,mode);
  assert.equal(r.revalidationRequests,mode==='newer-initial'?0:8);
  for(const row of r.results)assert.equal(row.issues.hourly.relation,['too-new','newer-initial'].includes(mode)?'app-older':'independent-source-older');
 }
});
test('corridor independent refusal stops further reads and preserves the actual refusal receipt',async()=>{
 const calls=[],r=await checkRoseRoute({clock:()=>now,readApp:async()=>corridorApp,fetcher:corridorFetcher('denied',calls)});
 assert.equal(r.status,'rose-route-agreement-incomplete');assert.equal(r.matched,0);assert.equal(calls.length,5);
 assert.equal(r.revalidationRequests,1);assert.equal(r.accessBlocked.httpStatus,403);
 assert.equal(r.results[0].sourceReceipts.hourly[1].status,403);
 assert.equal(r.results[1].sourceReceipts.metadata.state,'suppressed-after-denial');assert.equal(r.results[1].sourceReceipts.metadata.requested,false);
});
test('corridor audit rejects contradictory hourly grid identity and cannot promote an expired overall app receipt',async()=>{
 assert.equal(compare(app,grid,{properties:{...hourly.properties,gridId:'REV',gridX:40,gridY:98}}).state,'grid-mismatch');
 let time=now;const calls=[],fetcher=corridorFetcher('recovers',calls);
 const r=await checkRoseRoute({clock:()=>time,readApp:async()=>corridorApp,fetcher:async(...args)=>{time+=20000;return fetcher(...args)}});
 assert.equal(r.matched,4);assert.equal(r.receiptFresh,false);assert.equal(r.status,'rose-route-agreement-incomplete');
});
