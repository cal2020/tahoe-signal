import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectDistrict,checkNeighborDistricts,districtUrls,districtCsvUrls,inspectDistrictCsv} from '../scripts/check-caltrans-neighbor-rwis.mjs';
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
 assert.deepEqual(calls,[districtUrls[2],districtCsvUrls[2]]);
 assert.deepEqual(r.results.map(x=>x.listing),['source-unavailable','not-read-after-denial','not-read-after-denial']);
 assert.ok(r.results.every(x=>!Object.hasOwn(x,'regionalWithPavement')));
 assert.deepEqual(r.results[0].attempts.map(x=>[x.format,x.listing]),[['json','report-invalid-or-unreadable'],['csv','source-unavailable']]);
 const ok=await checkNeighborDistricts({fetcher:async url=>new Response(JSON.stringify({data:[station(1,'SR-88',38.7,-120.1,0,Number(Object.keys(districtUrls).find(k=>districtUrls[k]===url)))]}))});
 assert.ok(ok.results.every(x=>x.listing==='read'&&x.regionalWithPavement===0&&x.regionalUnknown===0));
});

const csvFields=['index','district','locationName','route','latitude','longitude','numEssPavementSensors',...['essPavementSensorLocation','essSurfaceStatus','essSurfaceTemperature','essPavementSensorError'].flatMap(k=>Array.from({length:8},(_,i)=>k+'.'+(i+1)))];
const csvEscape=v=>'"'+String(v).replaceAll('"','""')+'"';
const csvRecord=(index,district=10,fields={})=>({index,district,locationName:'Station "A", west\nside',route:'SR-88',latitude:38.7,longitude:-120.1,numEssPavementSensors:0,...fields});
const csv=(records,headers=csvFields)=>[headers.join(','),...records.map(r=>headers.map(k=>csvEscape(r[k]??'Not Reported')).join(','))].join('\r\n')+'\r\n';
test('official flat CSV retains exact quoted identity and distinguishes positive, zero and contradictory inventory',()=>{
 const r=inspectDistrictCsv('\uFEFF'+csv([csvRecord(1,10,{numEssPavementSensors:2,'essSurfaceStatus.1':'Wet'}),csvRecord(2),csvRecord(3,10,{'essSurfaceTemperature.3':'30'}),csvRecord(4,10,{numEssPavementSensors:'Not Reported'}),csvRecord(5,10,{latitude:40})]),10);
 assert.equal(r.total,5);assert.equal(r.regionalStations,4);assert.equal(r.regionalWithPavement,1);assert.equal(r.regionalUnknown,2);assert.equal(r.unknownSensorInventory,2);
 assert.equal(r.regional[0].name,'Station "A", west\nside');
 assert.deepEqual(r.regional.map(x=>x.pavementSensors),[2,0,null,null]);
});
test('CSV missing header, duplicate header/identity, invalid quote, wrong district and incomplete records fail closed',()=>{
 const good=csv([csvRecord(1)]);
 for(const body of [csv([csvRecord(1)],csvFields.slice(0,-1)),csv([csvRecord(1)],[...csvFields,'index']),csv([csvRecord(1),csvRecord(1)]),csv([csvRecord(1,2)]),good.replace(/"Not Reported"\r\n$/,'\r\n').replace(/,\r\n$/,'\r\n'),good.replace('"1",','"1"x,'),good.replace('"1",','1"x,'),good+'"\r\n'])assert.throws(()=>inspectDistrictCsv(body,10));
});
test('malformed complete HTTP 200 JSON falls back once to documented CSV and preserves both attempts',async()=>{
 const calls=[];
 const r=await checkNeighborDistricts({fetcher:async(url,init)=>{
  calls.push([url,init.headers.Accept]);const d=Number(Object.keys(districtUrls).find(k=>districtUrls[k]===url||districtCsvUrls[k]===url));
  if(d===10)return url===districtUrls[10]?new Response('{"data":broken}'):new Response(csv([csvRecord(1)]));
  return new Response(JSON.stringify({data:[station(1,'SR-88',38.7,-120.1,0,d)]}));
 }});
 assert.deepEqual(calls,[[districtUrls[2],'application/json'],[districtUrls[9],'application/json'],[districtUrls[10],'application/json'],[districtCsvUrls[10],'text/csv']]);
 assert.equal(r.results[2].format,'csv');assert.equal(r.results[2].regionalWithPavement,0);
 assert.deepEqual(r.results[2].attempts.map(x=>[x.format,x.listing]),[['json','report-invalid-or-unreadable'],['csv','read']]);
});
test('no CSV read follows access denial, transport outage, oversized body or valid zero inventory',async()=>{
 for(const failure of ['denial','transport','oversize']){
  const calls=[];const r=await checkNeighborDistricts({fetcher:async url=>{
   calls.push(url);if(url===districtUrls[2]){
    if(failure==='denial')return new Response('',{status:403});
    if(failure==='transport')throw Error('offline');
    return new Response(' '.repeat(2*1024*1024+1));
   }
   const d=Number(Object.keys(districtUrls).find(k=>districtUrls[k]===url));return new Response(JSON.stringify({data:[station(1,'SR-88',38.7,-120.1,0,d)]}));
  }});
  assert.ok(calls.every(url=>Object.values(districtUrls).includes(url)));assert.equal(calls.length,failure==='denial'?1:3);
  assert.equal(r.results[0].attempts.length,1);assert.equal(r.results[0].listing,failure==='oversize'?'report-invalid-or-unreadable':'source-unavailable');
 }
});
