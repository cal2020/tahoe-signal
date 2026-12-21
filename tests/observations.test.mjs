import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSnotelCSV,corridorLocation,fetchChainPoints,fetchScopedCameras,fetchMountainForecasts} from '../worker/observations.js';
const ids=[1067,518,652,784,834,848];
const header=['Date',...ids.flatMap(()=>['Snow Depth (in)','Snow Water Equivalent (in)'])].join(',');
const csv=ids.map(id=>'#\tSNOTEL '+id+': source').join('\n')+'\n'+header+'\n2026-12-19 21:00,24,8,13,4,34,10,27,9,10,3,19,6\n2026-12-20 21:00,27,9,16,4.8,38,11.4,30,10.7,12,4,24,7.2\n2026-12-20 22:00,99,99,99,99,99,99,99,99,99,99,99,99';
test('SNOTEL explicitly maps column headers and reports depth change, not snowfall; future rows excluded',()=>{
 const r=parseSnotelCSV(csv,new Date('2026-12-21T05:35:00Z'));
 assert.equal(r.length,6);
 assert.equal(r.find(s=>s.id==='rose').depth,38);
 assert.equal(r.find(s=>s.id==='rose').depthChange24h,4);
 assert.equal(r.find(s=>s.id==='alpine').depth,24);
 assert.equal(r.find(s=>s.id==='northstar').depth,12);
 assert.equal(r.find(s=>s.id==='palisades').measuredAt,'2026-12-21T05:00:00.000Z');
 assert.equal(r.find(s=>s.id==='heavenly').stale,false);
 assert.throws(()=>parseSnotelCSV(csv.replace('SNOTEL 652','SNOTEL 111')));
});
test('Missing station readings do not become zero and stale readings are labeled',()=>{
 const r=parseSnotelCSV(csv.replace('38,11.4',',11.4'),new Date('2026-12-21T05:35:00Z')).find(s=>s.id==='rose');
 assert.equal(r.depth,34);assert.equal(r.stale,true);assert.equal(r.depthChange24h,null);assert.equal(r.swe,11.4);
});
test('Scope covers SR88 approach but rejects Sacramento, Bay Area and distant highways',()=>{
 assert.equal(corridorLocation({route:'SR-88',latitude:'38.40774',longitude:'-120.65039',locationName:'133 - EB SR 88 Pine Grove'}),true);
 assert.equal(corridorLocation({route:'SR-88',latitude:'38.235701',longitude:'-121.05158'}),false);
 assert.equal(corridorLocation({route:'I-80',latitude:38.59,longitude:-121.5}),false);
 assert.equal(corridorLocation({route:'SR-89',latitude:40.1,longitude:-120.6}),false);
 assert.equal(corridorLocation({route:'I-80',latitude:39.33,longitude:-120.17}),true);
});
test('Independent districts preserve partial coverage; missing is not clear',async()=>{
 const source=async url=>{if(url.includes('/d10/'))throw Error();return {data:[{cc:{index:'x',location:{route:'I-80',latitude:39.3,longitude:-120.1,locationName:'Truckee'},inService:'true',statusData:{status:'HT'}}}]}};
 const r=await fetchChainPoints(source);
 assert.equal(r.points[0].status,'HT');assert.equal(r.districts[1].unavailable,true);
});
test('Cameras include actual foothill SR88 feed and avoid statewide routes',async()=>{
 const camera={location:{route:'SR-88',latitude:38.40774,longitude:-120.65039,locationName:'Pine Grove'},imageData:{static:{currentImageURL:'https://cwwp2.dot.ca.gov/cam.jpg'}}};
 const r=await fetchScopedCameras(async url=>({data:url.includes('/d10/')?[{cctv:camera}]:[{cctv:{...camera,location:{route:'I-80',latitude:38.5,longitude:-121.5}}}]}));
 assert.equal(r.cameras.length,1);
});
test('Missing NWS forecast remains explicitly unavailable; no invented snowfall',async()=>{
 const r=await fetchMountainForecasts(async()=>{throw Error()});assert.equal(r.reports.length,6);assert.ok(r.reports.every(r=>r.unavailable&&!r.periods));
});
