import test from 'node:test';import assert from 'node:assert/strict';import {compareNarrative} from '../scripts/live-narrative-agreement.mjs';
const clock='2027-01-01T10:35:00Z',issue='2027-01-01T09:00:41Z',source='https://api.weather.gov/gridpoints/STO/94,63/forecast';
const period={startTime:'2027-01-01T14:00:00Z',endTime:'2027-01-02T02:00:00Z',name:'Friday',temperature:23,temperatureUnit:'F',detailedForecast:'Snow'};
const first={...period,name:'Overnight',startTime:'2027-01-01T10:00:00Z',endTime:'2027-01-01T14:00:00Z'};
const raw={properties:{gridId:'STO',gridX:94,gridY:63,elevation:{unitCode:'wmoUnit:ft',value:8802},updateTime:issue,periods:[first,period]}};
const report={id:'kirkwood',office:'STO',x:94,y:63,forecastSource:source,checkedAt:clock,forecastRead:'older-generation-returned',unavailable:true,partialForecast:{state:'matched-future-periods-only',issuedAt:issue,checkedAt:clock,gridElevationFt:8802,periods:[period]}};
test('independent live report comparison separates verified future subset from complete current forecast',()=>{
 const compare=(r=report,f=raw)=>compareNarrative('kirkwood',r,f,clock);
 assert.equal(compare().state,'matched-future-subset');assert.equal(compare().matched,1);
 const live={...report,partialForecast:undefined,unavailable:false,issuedAt:issue,gridElevationFt:8802,periods:[first,period]};assert.equal(compare(live).state,'live-source-matched');
 for(const props of [{...raw.properties,gridY:99},{...raw.properties,elevation:{unitCode:'wmoUnit:ft',value:8800}}])assert.equal(compare(report,{properties:props}).state,'target-unverified');
 assert.equal(compare(report,{properties:{...raw.properties,updateTime:'2027-01-01T09:10:00Z'}}).state,'different-issue');
 assert.equal(compare(report,{properties:{...raw.properties,periods:[first,{...period,detailedForecast:'Rain'}]}}).state,'window-or-content-differs');
 assert.equal(compare(report,{properties:{...raw.properties,periods:[first,period,period]}}).state,'window-or-content-differs');
});
