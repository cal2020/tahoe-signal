import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSnotelCSV,corridorLocation,fetchChainPoints,parseChainText,decodeChainText,fetchScopedCameras,fetchMountainForecasts} from '../worker/observations.js';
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
test('Nevada public list is scoped geographically and does not interpret No Report as clear',async()=>{
 const {parseNevadaRoads,nevadaPublicQuery,fetchNevadaRoads}=await import('../worker/observations.js');
 const make=(roadway,description,primaryCondition='No Report')=>({area:'Reno',roadway,description,primaryCondition,lastUpdated:'12/21/26, 3:11 AM',secondaryConditions:[]});
 const i80=[make('I-80','From California border to Mile Marker WA-5','Chains or Snow Tires Required'),make('I-80','From Keystone Ave (Exit 12) to McCarran Blvd East (Exit 19)'),make('I-80','From McCarran Blvd East (Exit 19) to Mustang (Exit 23)'),make('I-580','From US-50 to I-80')];
 const r=parseNevadaRoads('I-80',{recordsFiltered:i80.length,data:i80});
 assert.equal(r.length,2);assert.equal(r[1].status,'No Report');assert.equal(new URL(nevadaPublicQuery('I-80')).pathname,'/List/GetData/RoadConditions');
 const us50=[make('US-50','From Mile Marker CC-6 to US-395','Chains Required'),make('US-50','From River St (Dayton, Nevada) to Flowery Ave'),make('US-50','From California border to Glenbrook, Nevada')];
 assert.equal(parseNevadaRoads('US-50',{recordsFiltered:us50.length,data:us50}).length,2);
 assert.throws(()=>parseNevadaRoads('US-50',{recordsFiltered:1000,data:us50}));
 const fail=await fetchNevadaRoads(async()=>{throw Error()});assert.ok(fail.groups.every(g=>g.unavailable));
});
test('winter warnings follow current NWS point zone IDs, retain partial coverage, and deduplicate',async()=>{
 const {fetchWinterWarnings}=await import('../worker/observations.js');
 const future=new Date(Date.now()+3600000).toISOString();
 const r=await fetchWinterWarnings(async url=>{assert.match(url,/zone=CAZ[0-9]{3}$/);if(url.endsWith('CAZ999'))throw Error('Unavailable');return {features:[{properties:{id:'1',event:'Winter Storm Warning',expires:future}}]}},[{office:'STO',forecastZone:'CAZ444',name:'Sierra'},{office:'STO',forecastZone:'CAZ445',name:'Sierra 2'},{office:'STO',forecastZone:'CAZ999',name:'Sierra 3'}]);
 assert.equal(r.groups.find(g=>g.office==='STO').alerts.length,1);assert.deepEqual(r.groups.find(g=>g.office==='STO').alerts[0].zones,['CAZ444','CAZ445']);assert.equal(r.groups.find(g=>g.office==='STO').unavailable,true);assert.equal(r.groups.find(g=>g.office==='REV').unavailable,true);
});
test('Hourly depth requires a unique reading at each exact endpoint',()=>{
 const parse=rows=>parseSnotelCSV(csv+'\n'+rows,new Date('2026-12-21T05:35:00Z')).find(s=>s.station===1067);
 const prior='2026-12-20 20:00,25,8,13,4,34,10,27,9,10,3,19,6';
 assert.equal(parse(prior).depthChange1h,2);
 assert.equal(parse(prior).depthChange1hFrom,'2026-12-21T04:00:00.000Z');
 assert.equal(parse(prior.replace(',25,',',29,')).depthChange1h,-2);
 assert.equal(parse(prior.replace('20:00','19:55')).depthChange1h,null);
 assert.equal(parse(prior+'\n'+prior.replace(',25,',',29,')).depthChange1h,null);
 assert.equal(parse(prior.replace('20:00','21:00')).depth,null);
});


test('Heavenly Valley SNOTEL independent exact 1h/24h snowpack windows, not resort snowfall',()=>{
 // USDA station 518 observed Dec 31 1 AM PT; other station columns omitted in this fixture.
 const row=(at,d,w)=>[at,'','',d,w,...Array(8).fill('')].join(',');
 const data=[...ids.map(id=>'# SNOTEL '+id+': source'),header,
  row('2026-12-30 01:00',30,7.8),row('2026-12-31 00:00',49,11.2),row('2026-12-31 01:00',50,11.2)].join('\n');
 const now=new Date('2026-12-31T10:15:00Z'),h=parseSnotelCSV(data,now).find(s=>s.id==='heavenly');
 assert.equal(h.depth,50);assert.equal(h.swe,11.2);assert.equal(h.depthChange1h,1);assert.equal(h.sweChange1h,0);
 assert.equal(h.depthChange24h,20);assert.equal(h.sweChange24h,3.4);
 assert.equal(h.depthChange24hFrom,'2026-12-30T09:00:00.000Z');
 assert.equal(h.sweChange1hFrom,'2026-12-31T08:00:00.000Z');
 assert.equal(h.measuredAt,'2026-12-31T09:00:00.000Z');assert.equal(h.sweMeasuredAt,h.measuredAt);
 assert.equal(h.depthStale,false);assert.equal(h.sweStale,false);
 const missing=parseSnotelCSV(data.replace(row('2026-12-31 01:00',50,11.2),row('2026-12-31 01:00','',11.2)).replace(row('2026-12-31 00:00',49,11.2),row('2026-12-31 00:00','',11.2)).replace(row('2026-12-30 01:00',30,7.8),row('2026-12-30 01:00','',7.8)),now).find(s=>s.id==='heavenly');
 assert.equal(missing.depth,null);assert.equal(missing.depthStale,true);assert.equal(missing.swe,11.2);assert.equal(missing.sweStale,false);
 const dispute=parseSnotelCSV(data+'\n'+row('2026-12-31 01:00',51,11.2),now).find(s=>s.id==='heavenly');
 assert.deepEqual(dispute.depthConflict,[50,51]);assert.equal(dispute.depth,null);assert.equal(dispute.depthChange1h,null);assert.equal(dispute.swe,11.2);
 const oldSwe=parseSnotelCSV(data.replace(row('2026-12-31 01:00',50,11.2),row('2026-12-31 01:00',50,'')).replace(row('2026-12-31 00:00',49,11.2),row('2026-12-31 00:00',49,'')),now).find(s=>s.id==='heavenly');
 assert.equal(oldSwe.depthStale,false);assert.equal(oldSwe.sweStale,true);assert.equal(oldSwe.sweMeasuredAt,'2026-12-30T09:00:00.000Z');
});


// Same-provider Caltrans TXT fallback; fixture uses the official 22-field
// ISO-8859-1 schema, not an independently measured road status.
const chainHeader='indexÿrecordDateÿrecordTimeÿdistrictÿlocationNameÿnearbyPlaceÿlongitudeÿlatitudeÿelevationÿdirectionÿcountyÿrouteÿrouteSuffixÿpostmilePrefixÿpostmileÿalignmentÿmilepostÿinServiceÿstatusDateÿstatusTimeÿstatusÿstatusDescription';
const chainRow=({d=3,id='luther',name='Luther Pass',route='SR-89',lat='38.787944',lon='-119.939680',direction='North',time='02:42:02',status='R-2'}={})=>[id,'2026-12-31',time,d,name,'Markleeville',lon,lat,'7732',direction,'Alpine',route,'','','23.60','','31.03','true','2026-12-28','21:13:54',status,'Official restriction description'].join('ÿ');
const chainText=(...rows)=>[chainHeader,...rows].join('\r\n')+'\r\n';
test('Caltrans text fallback retains actual observation and issue clocks and route scope',async t=>{
 t.mock.method(Date,'now',()=>Date.parse('2026-12-31T10:46:00Z'));
 const r=await fetchChainPoints(async()=>{throw Error('JSON offline')},async url=>{
  if(url.includes('/d10/'))throw Error('district offline');
  assert.match(url,/ccStatusD03\.txt$/);
  return chainText(chainRow(),chainRow({id:'unrelated',route:'SR-32'}));
 });
 assert.equal(r.points.length,1);
 assert.equal(r.points[0].status,'R-2');
 assert.deepEqual(r.points[0].recordTime,{recordDate:'2026-12-31',recordTime:'02:42:02'});
 assert.deepEqual(r.points[0].issueTime,{statusDate:'2026-12-28',statusTime:'21:13:54'});
 assert.match(r.points[0].source,/ccStatusD03\.txt$/);
 assert.equal(r.districts[0].sourceFormat,'text');
 assert.match(r.districts[0].primarySource,/ccStatusD03\.json$/);
 assert.equal(r.districts[1].unavailable,true);
});
test('Caltrans TXT rejects malformed, duplicate, and wrong-district rows',()=>{
 for(const invalid of [chainText(chainRow().split('ÿ').slice(0,-1).join('ÿ')),chainText(chainRow(),chainRow()),chainText(chainRow({d:10})),chainHeader+'\n']){
  assert.throws(()=>parseChainText(invalid,3));
 }
});
test('Fresh primary never replaced; wholly stale primary requires complete fresh matched text',async t=>{
 t.mock.method(Date,'now',()=>Date.parse('2026-12-31T10:46:00Z'));
 const json=(time)=>async url=>{if(url.includes('/d10/'))throw Error();return parseChainText(chainText(chainRow({time,status:'R-2'})),3)};
 let attempts=0;
 const text=async url=>{if(url.includes('/d10/'))throw Error();attempts++;return chainText(chainRow({status:'R-0'}))};
 let r=await fetchChainPoints(json('02:43:02'),text);
 assert.equal(attempts,0);assert.equal(r.points[0].status,'R-2');
 r=await fetchChainPoints(json('01:42:02'),text);
 assert.equal(attempts,1);assert.equal(r.points[0].status,'R-0');assert.equal(r.districts[0].sourceFormat,'text');
 r=await fetchChainPoints(json('01:42:02'),async url=>{if(url.includes('/d10/'))throw Error();return chainText(chainRow({id:'different',status:'R-0'}))});
 assert.equal(r.points[0].status,'R-2');assert.match(r.points[0].source,/\.json$/);
 r=await fetchChainPoints(json('01:42:02'),async url=>{if(url.includes('/d10/'))throw Error();return chainText(chainRow({time:'01:43:02',status:'R-0'}))});
 assert.equal(r.points[0].status,'R-2');assert.match(r.points[0].source,/\.json$/);
});

test('a successfully fetched district with no scoped stations is not complete road coverage',async()=>{
 const r=await fetchChainPoints(async()=>({data:[{}]}),async()=>chainText(chainRow({route:'SR-32'})));
 assert.equal(r.points.length,0);
 assert.ok(r.districts.every(d=>d.unavailable));
});

test('official binary 0xff separators decode across chunk boundaries without UTF-8 replacement',()=>{
 const raw=chainText(...Array.from({length:80},(_,i)=>chainRow({id:'station-'+i})));
 const bytes=Uint8Array.from(raw,ch=>ch.charCodeAt(0));
 assert.ok(bytes.length>8192);
 const decoded=decodeChainText(bytes.buffer);
 assert.equal(decoded,raw);
 assert.equal(parseChainText(decoded,3).data.length,80);
});

test('SR-89 excludes verified Hobart Mills endpoints without discarding the Truckee approach',async()=>{
 const entries=[
  ['Hobart Mills','North',39.397970,-120.187730],
  ['Hobart Mills - ECC only','South',39.397970,-120.187730],
  ['Prosser Dam Road - Truckee','North',39.341420,-120.172420],
  ['Truckee - West River St','South',39.315220,-120.203960]
 ].map(([locationName,direction,latitude,longitude],index)=>({cc:{index:String(index),inService:'true',location:{route:'SR-89',locationName,direction,latitude,longitude},statusData:{status:'R-2'}}}));
 const feed=await fetchChainPoints(async()=>({data:entries}));
 assert.deepEqual([...new Set(feed.points.map(p=>p.name))],['Prosser Dam Road - Truckee','Truckee - West River St']);
});

test('SR-88 includes continuous Pine Grove–Nevada border access rather than isolated Pine Grove',async()=>{
 // Official Caltrans D10 coordinates, Dec 31 06:05:02 PT. Actual Paynesville
 // restriction was R-2; west-of-Pine-Grove Jackson remains out of scope.
 const rows=[
  ['10-AMA-88-23.85-E-02E','PINE GROVE','East',38.407900,-120.650300,'R-0'],
  ['10-AMA-88-26.8-W-02W','RED CORRAL','West',38.415100,-120.611200,'R-0'],
  ['10-AMA-88-27-E-03E','RED CORRAL','East',38.418080,-120.609100,'R-0'],
  ['10-AMA-88-30.1-E-03EA','CEDAR MILL','East',38.434140,-120.561130,'R-0'],
  ['10-AMA-88-31.8-W-03W','BUCKHORN','West',38.443300,-120.536600,'R-0'],
  ['10-AMA-88-32.1-E-04E','BUCKHORN','East',38.445100,-120.531600,'R-0'],
  ['10-ALP-88-22.9-W-18W','PAYNESVILLE','West',38.812600,-119.779130,'R-2'],
  ['10-AMA-88-20-E-01E','6 MILES EO JACKSON','East',38.385300,-120.687600,'R-0']
 ];
 const data=rows.map(([index,locationName,direction,latitude,longitude,status])=>({cc:{index,inService:true,location:{route:'SR-88',locationName,direction,latitude,longitude},statusData:{status}}}));
 const r=await fetchChainPoints(async url=>{if(url.includes('/d3/'))throw Error();return {data}});
 assert.deepEqual(r.points.map(p=>p.id),rows.slice(0,-1).map(p=>p[0]));
 assert.equal(r.points.at(-1).status,'R-2');
 assert.equal(r.points.at(-1).direction,'West');
 const c=await fetchScopedCameras(async url=>{if(url.includes('/d3/'))throw Error();return {data:data.map(({cc})=>({cctv:{location:cc.location,imageData:{static:{currentImageURL:'https://cwwp2.dot.ca.gov/image.jpg'}}}}))}});
 assert.equal(c.cameras.length,7);
});

test('transient checkpoint transport failure can recover after text fallback fails; the original record clock remains unchanged',async t=>{
 t.mock.method(Date,'now',()=>Date.parse('2026-12-31T10:46:00Z'));
 let district3=0,district10=0,text=0;
 const result=await fetchChainPoints(async url=>{
  if(url.includes('/d10/')){district10++;throw Error('Source returned 403')}
  if(++district3===1)throw Error('network timeout');
  return parseChainText(chainText(chainRow()),3);
 },async()=>{text++;throw Error('text server unavailable')});
 assert.equal(district3,2);assert.equal(district10,1);assert.equal(text,2);
 assert.equal(result.points[0].status,'R-2');assert.equal(result.points[0].recordTime.recordTime,'02:42:02');
 assert.equal(result.districts[0].sourceAttempts,2);assert.equal(result.districts[0].unavailable,undefined);
 assert.equal(result.districts[1].unavailable,true);
});

test('Caltrans partial JSON inventory quarantines duplicate IDs and malformed rows but preserves independent current restrictions',async t=>{
 t.mock.method(Date,'now',()=>Date.parse('2026-12-31T10:46:00Z'));
 const good=parseChainText(chainText(chainRow({id:'good',status:'HT'}),chainRow({id:'duplicate',status:'R-0'})),3).data;
 const duplicate=structuredClone(good[1]);duplicate.cc.statusData.status='RC';
 const broken={cc:{...good[0].cc,index:'bad-coordinate',location:{...good[0].cc.location,latitude:''}}};
 let textCalls=0;
 const data=await fetchChainPoints(async url=>url.includes('/d3/')?{data:[...good,duplicate,broken,{}]}:{data:[]},async()=>{textCalls++;throw Error('fallback unavailable')});
 assert.deepEqual(data.points.map(p=>[p.id,p.status]),[['good','HT']]);
 assert.equal(data.districts[0].partial,true);
 assert.equal(data.districts[0].rejected,4);
 assert.equal(data.districts[0].inventoryCount,5);
 assert.equal(data.districts[0].count,1);
 assert.equal(data.districts[0].unavailable,undefined);
 assert.equal(textCalls,1,'do not replace current usable JSON district with alternate');
});
