import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectDistrict,checkNeighborDistricts,districtUrls} from '../scripts/check-caltrans-neighbor-rwis.mjs';
const station=(index,route,lat,lon,count,district=10)=>({rwis:{index:String(index),location:{district:String(district),route,locationName:'Fixture '+index,latitude:String(lat),longitude:String(lon)},rwisData:{pavementSensorData:{numEssPavementSensors:String(count),essPavementSensorTable:Array.from({length:typeof count==='number'?count:0},()=>({essPavementSensorEntry:{}}))}}}});
test('nearby road surface inventory requires both route and regional location, not station name or district',()=>{
 const r=inspectDistrict({data:[station(1,'SR-88',38.7,-120.1,2),station(2,'SR-89',41,-122,1),station(3,'SR-99',38.7,-120.1,1),station(4,'SR-89',39,-120,0),station(5,'US-50',39,-120,'Not Reported')]},10);
 assert.equal(r.total,5);assert.equal(r.stationsWithPavement,3);assert.equal(r.regionalStations,3);assert.equal(r.regionalWithPavement,1);assert.equal(r.regionalUnknown,1);assert.equal(r.unknownSensorInventory,1);
 assert.deepEqual(r.regional.map(x=>x.index),['1','4','5']);
 assert.equal(r.regional[2].pavementSensors,null);
});
test('invalid district or duplicate station identity cannot substantiate absence',()=>{
 const s=station(1,'SR-88',38.7,-120.1,0);
 for(const body of [{data:[]},{data:[s,s]},{data:[station(1,'SR-88',38.7,-120.1,0,2)]}])assert.throws(()=>inspectDistrict(body,10));
});
test('an invalid feed is distinct from a valid inventory with no sensors; denial stops reads to the same host',async()=>{
 const calls=[];const r=await checkNeighborDistricts({clock:()=>Date.UTC(2027,0,1),fetcher:async url=>{calls.push(url);return url===districtUrls[2]?new Response('{"data":broken}'):new Response('',{status:403})}});
 assert.deepEqual(calls,[districtUrls[2],districtUrls[9]]);
 assert.deepEqual(r.results.map(x=>x.listing),['report-invalid-or-unreadable','source-unavailable','not-read-after-denial']);
 assert.ok(r.results.every(x=>!Object.hasOwn(x,'regionalWithPavement')));
 const ok=await checkNeighborDistricts({fetcher:async url=>new Response(JSON.stringify({data:[station(1,'SR-88',38.7,-120.1,0,Number(Object.keys(districtUrls).find(k=>districtUrls[k]===url)))]}))});
 assert.ok(ok.results.every(x=>x.listing==='read'&&x.regionalWithPavement===0&&x.regionalUnknown===0));
});
