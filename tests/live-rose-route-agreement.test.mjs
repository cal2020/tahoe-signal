import test from 'node:test';
import assert from 'node:assert/strict';
import {compareRoseReference} from '../scripts/live-rose-route-agreement.mjs';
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
