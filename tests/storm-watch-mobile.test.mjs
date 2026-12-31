import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {fetchStormBrief} from '../worker/storms.js';
import {gridForecastPage,SNOW_FORECAST_GRIDS} from '../worker/observations.js';

const now='2026-12-29T22:22:00Z',issuedAt='2026-12-29T21:00:54Z';
const kirkwood=SNOW_FORECAST_GRIDS.find(r=>r.id==='kirkwood');
async function weather(reports=[]){
 const a=page({now});
 await a.settle();
 a.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:now,reports}));
 return a;
}

test('Storm watch separates timestamps, fixes archived lift text and displays all report lines and separates road and resort updates',async()=>{
 const a=await weather();
 const post={categories:['lifts'],text:'Kirkwood Conditions – 2:20 | Lift UpdatenChair 6 has been placed on a WIND HOLD with NO ETO.nHolds are reevaluated every 30 minutes.'};
 const event={id:'post1',road:'resort:kirkwood',kind:'operations-post',time:'2026-12-29T22:20:00Z',report:JSON.stringify(post)};
 const road={time:'2026-12-29T22:15:00Z',serverId:'road1',text:'SR-267 · Chain controls',updates:['R-2 at 2 checkpoints','North','South','Bulletin differs']};
 const html=a.run('state.latestServerEvents=[normaliseEvent('+JSON.stringify(event)+'),'+JSON.stringify(road)+'];wxRecent()');
 assert.match(html,/PT<\/small> <strong>Kirkwood · Lift update/);
 assert.match(html,/Chair 6 has been placed on a WIND HOLD with NO ETO\.\nHolds are reevaluated/);
 assert.doesNotMatch(html,/UpdatenChair|\.nHolds|Kirkwood Conditions/);
 assert.match(html,/PT<\/small> <strong>SR-267/);
 assert.match(html,/Road updates.*R-2 at 2 checkpoints.*North.*South.*Bulletin differs/);assert.match(html,/Resort updates.*Kirkwood/);assert.doesNotMatch(html,/<details>/);
 assert.match(html,/data-compare="post1"/);
});

test('Six areas share an active warning heading but preserve both offices and distinguish watch expiration from hazard end',async()=>{
 const common={event:'Blizzard Warning',sent:issuedAt,ends:'2027-01-02T12:00:00Z',expires:'2026-12-30T13:00:00Z'};
 const reports=SNOW_FORECAST_GRIDS.map(r=>{
  const office=r.office==='STO'?'Sacramento':'Reno';
  const warning={...common,source:'https://api.weather.gov/alerts/'+r.office,headline:'Blizzard Warning by NWS '+office,description:'Details for '+office,onset:r.office==='STO'?'2026-12-29T12:00:00Z':'2026-12-29T18:00:00Z'};
  const watch={...common,event:'Avalanche Watch',description:'Backcountry avalanche watch',ends:null};
  return {...r,alerts:r.office==='STO'?[warning]:[warning,watch]};
 });
 const a=await weather(reports),html=a.run('wxAlertList()');
 assert.equal(html.match(/<summary>Blizzard Warning/g)?.length,1);
 assert.match(html,/All six resort areas.*Until Jan 2, 4:00 AM PT/);
 for(const city of ['Sacramento','Reno'])assert.equal(html.split('Details for '+city).length,2);
 assert.match(html,/Backcountry Avalanche Watch.*Bulletin expires Dec 30, 5:00 AM PT/);
 assert.doesNotMatch(html,/api\.weather\.gov/);
 a.run('wxState.data.reports[0].alerts[0].onset="2026-12-30T16:00:00Z"');
 assert.equal(a.run('wxAlertList()').match(/<summary>Blizzard Warning/g)?.length,2);
 a.run('wxState.data.reports[0].alerts[0].onset=null;wxState.data.reports[0].alerts[0].ends="2027-01-01T12:00:00Z"');
 assert.equal(a.run('wxAlertList()').match(/<summary>Blizzard Warning/g)?.length,2);
});

test('Kirkwood links use the STO 91,62 grid center while keeping the machine data URL as provenance',async()=>{
 const geometry={type:'Polygon',coordinates:[[[-120.0493,38.6452],[-120.0545,38.667],[-120.0824,38.663],[-120.0771,38.6412],[-120.0493,38.6452]]]};
 const properties={gridId:'STO',gridX:91,gridY:62,updateTime:issuedAt,elevation:{unitCode:'wmoUnit:m',value:2616.0984},
  snowfallAmount:{uom:'wmoUnit:in',values:[]},periods:[{startTime:'2026-12-29T22:00:00Z',endTime:'2026-12-30T02:00:00Z',detailedForecast:'New snow accumulation of 5 to 9 inches possible.'}]};
 const feature={geometry,properties};
 const {reports}=await fetchStormBrief(async url=>url.includes('/gridpoints/')?feature:{features:[]},Date.parse(now),[kirkwood],false);
 const [r]=reports;
 assert.equal(r.source,'https://api.weather.gov/gridpoints/STO/91,62');
 assert.equal(r.snowRanges.source,r.source+'/forecast');
 assert.equal(r.gridPointSource,'https://forecast.weather.gov/MapClick.php?lat=38.65410&lon=-120.06582');
 assert.equal(r.snowRanges.gridPointSource,r.gridPointSource);
 assert.notEqual(r.gridPointSource,r.pointSource);
 assert.equal(gridForecastPage(feature,{...kirkwood,x:92}),null);
 assert.equal(gridForecastPage({properties},kirkwood),null);
 assert.equal(gridForecastPage({...feature,geometry:{type:'Polygon',coordinates:[Array(5).fill([-120.06,38.65])]}},kirkwood),null);
 const a=await weather(reports);
 const html=a.run('wxForecastTable(true)+wxForecastTable(false)+wxElevationTable("kirkwood","Kirkwood")');
 assert.match(html,/5–9″/);
 assert.match(html,/8,583 ft forecast elevation/);
 assert.match(html,/MapClick\.php\?lat=38\.65410&amp;lon=-120\.06582/);
 assert.doesNotMatch(html,/api\.weather\.gov/);
});

test('A common unchanged note requires four matching grid windows and a single prior issue',async()=>{
 const date=i=>new Date(Date.parse('2026-12-30T00:00:00Z')+86400000*i).toISOString();
 const windows=[[0,1,40.3],[1,2,23.4],[2,7,50.1],[1,7,73.5]].map(([i,j,inches])=>({start:date(i),end:date(j),inches}));
 const prior={id:'kirkwood',key:'STO/91/62/8583',issue:'2026-12-29T19:16:00Z',eventId:null,windows};
 const r={...kirkwood,issuedAt,gridElevationFt:8583,complete24:windows[0],dailyWindows:windows.slice(0,2),nextStorm:windows[2],days2to7:windows[3],history:[prior]};
 const a=await weather([r]),table=()=>a.run('wxForecastTable(true)');
 const html=table();
 assert.equal(html.match(/unchanged vs/gi)?.length,1);
 for(const w of windows)assert.ok(html.includes(w.inches+'″'));
 a.run('wxState.data.reports[0].history[0].windows[0].inches=41.3');
 assert.doesNotMatch(table(),/Forecast totals unchanged/);
 assert.match(table(),/-1″ vs/);
 a.run('wxState.data.reports[0].history[0].windows[0].start="2026-12-30T06:00:00Z"');
 assert.doesNotMatch(table(),/-1″ vs|Forecast totals unchanged/);
});
test('airport temperature alone does not claim fog or snow',async()=>{
 const app=page({now:'2026-12-30T18:00:00Z'});await app.settle();
 const label=app.run("airportWeatherLabel({temperature:28,mode:'unknown',freezing:true,description:'Weather description unavailable'})");
 assert.equal(label,'South Lake Tahoe Airport · 28°F');
 assert.match(app.run("airportWeatherLabel({temperature:28,mode:'fog'})"),/Fog or mist/);
});
