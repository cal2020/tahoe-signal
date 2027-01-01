import test from 'node:test';
import assert from 'node:assert/strict';
import {comparePavement,directRows} from '../scripts/live-pavement-agreement.mjs';
const now=Date.parse('2026-12-31T21:35:00Z'),stamp='2026-12-31T21:30:00.000Z';
const raw={data:[{rwis:{recordTimestamp:{recordDate:'2026-12-31',recordTime:'13:30:00',recordEpoch:'1798752600'},location:{locationName:'Hwy 80 at Blue Canyon',route:'I-80',latitude:'39.2834',longitude:'-120.7031'},inService:'true',rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'4',essPavementSensorError:'2',essSurfaceTemperature:'16'}}]}}}}]};
const direct=directRows(raw,'json');
const point={stationId:'CD025',name:'Hwy 80 at Blue Canyon',route:'I-80',lat:39.2834,lon:-120.7031,observedAt:stamp,conditions:['Trace moisture'],surfaceF:[34.9],stale:false,unavailable:false};
const check=(p=point,feeds=[{format:'json',rows:direct}],at=now)=>comparePavement({retrievedAt:new Date(at).toISOString(),points:[p]},feeds,at);
test('direct surface value requires exact time, identity, hardware status and current observation',()=>{
 assert.equal(check().currentVerified,1);assert.equal(check().status,'pavement-coverage-incomplete');
 assert.equal(check({...point,surfaceF:[35]}).rows[0].state,'current-source-disagreement');
 assert.equal(check({...point,observedAt:'2026-12-31T21:29:00Z'}).rows[0].state,'newer-source-observation');
 assert.equal(check({...point,hardwareState:{status:'fault'}}).rows[0].state,'unsafe-current-claim');
 assert.equal(check(point,[],now).rows[0].state,'current-source-time-unmatched');
 assert.equal(check(point,undefined,now+60*60000).rows[0].state,'unsafe-current-claim');
 assert.equal(check({...point,unavailable:true,conditions:[],surfaceF:[]},undefined,now+60*60000).rows[0].state,'unavailable-disclosed');
});
test('direct source encodings preserve named station and raw surface data, including empty CSV fields',()=>{
 const h='locationName,route,latitude,longitude,recordDate,recordTime,inService,essSurfaceStatus.1,essPavementSensorError.1,essSurfaceTemperature.1';
 const row='"Hwy 80 at Blue Canyon",I-80,39.2834,-120.7031,2026-12-31,13:30:00,true,4,2,16';
 for(const [format,body] of [['csv',h+'\n'+row],['txt',h.replaceAll(',','\ufffd')+'\n'+row.replaceAll('"','').replaceAll(',','\ufffd')]]){
  const rows=directRows(body,format);assert.equal(rows.length,1);assert.equal(check(point,[{format,rows}]).currentVerified,1);
 }
 const xml='<data><rwis><locationName>Hwy 80 at Blue Canyon</locationName><route>I-80</route><latitude>39.2834</latitude><longitude>-120.7031</longitude><recordDate>2026-12-31</recordDate><recordTime>13:30:00</recordTime><inService>true</inService><essPavementSensorEntry><essSurfaceStatus>4</essSurfaceStatus><essPavementSensorError>2</essPavementSensorError><essSurfaceTemperature>16</essSurfaceTemperature></essPavementSensorEntry></rwis></data>';
 assert.equal(check(point,[{format:'xml',rows:directRows(xml,'xml')}]).currentVerified,1);
});

test('independent audit checks the precise official minute bucket without accepting arbitrary app urls',async()=>{
 const {checkLivePavementAgreement}=await import('../scripts/live-pavement-agreement.mjs');
 const exact='https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.json?t=202612312135';
 const urls=[];
 const fetcher=async url=>{urls.push(url);if(url.endsWith('/api/pavement'))return Response.json({retrievedAt:new Date(now).toISOString(),points:[{...point,source:exact},{source:'https://untrusted.example/?t=202612312135'}]});if(url===exact)return Response.json(raw);return new Response('',{status:503})};
 const result=await checkLivePavementAgreement({fetcher,now});assert.equal(result.currentVerified,1);assert.ok(urls.includes(exact));assert.ok(!urls.some(u=>u.includes('untrusted.example')));
});
