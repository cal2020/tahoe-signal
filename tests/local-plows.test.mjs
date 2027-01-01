import test from 'node:test';
import assert from 'node:assert/strict';
import {parseLocalPlows,fetchLocalPlows,LOCAL_PLOW_QUERY,LOCAL_PLOW_EXTENT} from '../worker/local-plows.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T01:50:50Z');
const fields=[{name:'OBJECTID',type:'esriFieldTypeOID'},{name:'LastLocationTime',type:'esriFieldTypeDate'}];
const row=(OBJECTID,LastLocationTime)=>({attributes:{OBJECTID,LastLocationTime,VehicleType:'not exposed',private:'not exposed'},geometry:{x:1,y:2}});
const body=features=>({fields,features});
test('Public county map query scopes the published Incline extent and returns only aggregate GPS timestamps',async()=>{
 const u=new URL(LOCAL_PLOW_QUERY);assert.equal(u.searchParams.get('geometry'),LOCAL_PLOW_EXTENT);assert.equal(u.searchParams.get('returnGeometry'),'false');assert.equal(u.searchParams.get('outFields'),'OBJECTID,LastLocationTime');
 const result=await fetchLocalPlows(async url=>{assert.equal(url,LOCAL_PLOW_QUERY);return body([row(1,now-30000),row(2,now-1600000)])},()=>now);
 assert.equal(result.status,'listed');assert.equal(result.listed,2);assert.deepEqual(result.observations,[new Date(now-30000).toISOString(),new Date(now-1600000).toISOString()]);assert.doesNotMatch(JSON.stringify(result),/OBJECTID|geometry|private|VehicleType/);
});
test('Bad, truncated, duplicate, missing identity or schema-changed source responses are not reported as zero equipment',()=>{
 for(const x of [{error:{code:403}},{...body([]),exceededTransferLimit:true},{features:[]},body([row(1,now),row(1,now)]),body([row(null,now)])]){
  const r=parseLocalPlows(x,now);assert.equal(r.status,'unavailable');assert.equal(r.listed,null);
 }
 const partial=parseLocalPlows(body([row(1,now-1),row(2,now+1),row(3,null)]),now);assert.equal(partial.status,'partial');assert.equal(partial.invalid,2);assert.equal(partial.observations.length,1);
 const empty=parseLocalPlows(body([]),now);assert.equal(empty.status,'listed');assert.equal(empty.listed,0);
});
test('Routes offer relevant municipality sources without treating the maps as highway or resort road coverage',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const all=app.run('localPlowMarkup()');assert.match(all,/geotab\.com\/#\/truckee/);assert.match(all,/geotab\.com\/#\/southlaketahoe/);assert.match(all,/washoe\.gov|washoecounty\.gov/);assert.match(all,/do not verify a clear, treated or passable road/);
 const north=app.run("localPlowMarkup('northstar','village',['80','267'])");assert.match(north,/Truckee, CA/);assert.doesNotMatch(north,/South Lake Tahoe, CA/);
 const south=app.run("localPlowMarkup('heavenly','ca',['50'])");assert.match(south,/South Lake Tahoe, CA/);assert.doesNotMatch(south,/Truckee, CA/);
 const stage=app.run("localPlowMarkup('heavenly','stage',['US-50','SR-207'])");assert.equal(stage,'');
 assert.match(app.run("localPlowMarkup('rose','main',['SR-431'])"),/Incline Village/);
 app.run("navigate('roads')");await app.settle();assert.match(app.elements.get('localPlows').innerHTML,/Local snow removal/);
});
test('Foreground receipt labels fresh GPS reports, not snow clearance, and expires both read and observation times',async()=>{
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const data=parseLocalPlows(body([row(1,now-60000),row(2,now-16*60000),row(3,null)]),now);
 const markup=(d,f=false,t=now)=>app.run('localPlowReceiptMarkup('+JSON.stringify(d)+','+f+','+t+')');
 assert.match(markup(data),/1 recent GPS report<\/strong> of 3 listed.*incomplete timestamps/);
 assert.match(markup(data,false,now+5*60000+1),/not verified/);
 assert.match(markup(data,true),/not verified/);assert.match(markup({...data,observations:[new Date(now+1).toISOString()]}),/not verified/);
 assert.match(markup(parseLocalPlows(body([row(1,now-16*60000)]),now)),/0 recent GPS reports.*No recent position verified/);
 assert.match(markup(parseLocalPlows(body([]),now)),/0 recent GPS reports.*No recent position verified/);
});
