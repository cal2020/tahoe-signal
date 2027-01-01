import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {classicHeader,classicRecordReader,regionalMadisInventory,latestMadisFile,checkMadisPublicInterface} from '../scripts/check-madis-public-rwis.mjs';
const now=Date.parse('2027-01-01T15:45:00Z');
const u32=n=>{const d=Buffer.alloc(4);d.writeUInt32BE(n);return d};
const ncName=name=>{const b=Buffer.from(name);return Buffer.concat([u32(b.length),b,Buffer.alloc((4-b.length%4)%4)])};
const absent=()=>Buffer.concat([u32(0),u32(0)]);
const dim=(name,n)=>Buffer.concat([ncName(name),u32(n)]);
const att=(key,value)=>Buffer.concat([ncName(key),u32(2),ncName(value)]);
const variable=(name,dimids,type,size,offset,attrs=[])=>Buffer.concat([ncName(name),u32(dimids.length),...dimids.map(u32),...(attrs.length?[u32(12),u32(attrs.length),...attrs]:[absent()]),u32(type),u32(size),u32(offset)]);
function fixture(){
 const prefix=Buffer.concat([Buffer.from([67,68,70,1]),u32(1),u32(10),u32(2),dim('recNum',0),dim('idLen',8),absent(),u32(11),u32(2)]);
 const temp=offset=>variable('roadTemperature',[0],5,4,offset,[att('units','K'),att('long_name','surface temperature')]);
 const id=offset=>variable('stationId',[0,1],2,8,offset);
 const total=prefix.length+temp(0).length+id(0).length;
 return Buffer.concat([prefix,temp(total),id(total+4),Buffer.alloc(12)]);
}
test('MADIS directory probe selects only a real, listed, nonfuture filename with valid calendar time',()=>{
 const html='<a href="20270101_1500.gz">x</a><a href="20270101_1600.gz">Future</a><a href="20270230_1500.gz">Invalid</a><a href="20270101_1400.gz">Earlier</a><a href="https://other.invalid/20270101_1540.gz">Different origin</a>';
 assert.deepEqual(latestMadisFile(html,now),{name:'20270101_1500.gz',nominalAt:'2027-01-01T15:00:00.000Z'});
 assert.equal(latestMadisFile('<a href="20270101_1600.gz">F</a>',now),null);
});
test('bounded netCDF header inspection retains variable names, dimensions and unit metadata without inventing observation values',()=>{
 const b=fixture(),r=classicHeader(b);
 assert.equal(r.version,1);assert.equal(r.records,1);assert.equal(r.variables[0].name,'roadTemperature');
 assert.equal(r.variables[0].attributes.find(a=>a.name==='units').value,'K');
 assert.equal(r.variables[1].name,'stationId');
 assert.throws(()=>classicHeader(b.subarray(0,20)),/truncated-netcdf-header/);
 assert.throws(()=>classicHeader(Buffer.from('not netCDF')),/unsupported-netcdf-format/);
 const corrupt=Buffer.from(b);corrupt[3]=5;assert.throws(()=>classicHeader(corrupt),/unsupported-netcdf-format/);
});
test('read-only source probe fetches only documented public pages and the exact listed file; does not claim usable data or expose hidden values',async()=>{
 const calls=[];
 const fetcher=async(url,opts)=>{
  calls.push(url);assert.equal(opts.redirect,'error');assert.ok(!opts.method||opts.method==='GET');
  if(url.endsWith('/netCDF/'))return new Response('<a href="20270101_1500.gz">Latest</a>');
  if(url.endsWith('/sfcdumpguest.shtml'))return new Response('<form method="get" action="/public/query"><script>secret_script</script><input type="hidden" name="csrf" value="secret_hidden"><input name="nominalTime" value="0"><input type="submit"></form>');
  assert.ok(url.endsWith('/netCDF/20270101_1500.gz'));return new Response(gzipSync(fixture()));
 };
 const r=await checkMadisPublicInterface({fetcher,clock:()=>now});
 assert.equal(r.status,'madis-public-schema-observed');assert.equal(r.recordCount,1);assert.equal(r.gzip,true);assert.equal(calls.length,3);
 assert.match(r.scope,/no road measurement/i);assert.doesNotMatch(JSON.stringify(r),/secret_script|secret_hidden/);
 assert.deepEqual(r.variableNames,['roadTemperature','stationId']);assert.equal(r.guestForm.forms[0].action,'/public/query');
});
test('public directory or file denials are not zero observations or a confirmed schema',async()=>{
 const calls=[];
 const f=async url=>{calls.push(url);if(url.endsWith('/netCDF/'))return new Response('<a href="20270101_1500.gz">Latest</a>');if(url.endsWith('/sfcdumpguest.shtml'))return new Response('',{status:403});return new Response('',{status:403})};
 const r=await checkMadisPublicInterface({fetcher:f,clock:()=>now});
 assert.equal(r.status,'madis-public-file-unavailable');assert.equal(r.fileReceipt.status,403);assert.equal(r.guestReceipt.status,403);assert.equal(r.recordCount,undefined);assert.equal(calls.length,3);
});

function recordedFixture(rows){
 const vars=[
  ['stationId',2,1],['providerId',2,1],['stationName',2,1],['dataProvider',2,1],
  ['latitude',5,0,'degree_north'],['longitude',5,0,'degree_east'],['observationTime',6,0,'seconds since 1970-1-1 00:00:00.0'],
  ['restrictedDataLevel',3,0],['roadTemperature1',5,0,'kelvin'],['roadTemperature1CDD',2,0],['roadTemperature1CQCA',4,0],['roadTemperature1CQCR',4,0],
  ['roadState1',3,0],['roadState1CDD',2,0],['roadState1CQCA',4,0],['roadState1CQCR',4,0]
 ].map(([name,type,textDim,units])=>{
  const bytes=textDim?16:({2:1,3:2,4:4,5:4,6:8})[type];
  return {name,type,dims:textDim?[0,1]:[0],bytes,size:Math.ceil(bytes/4)*4,attrs:units?[att('units',units)]:[]};
 });
 const prefix=Buffer.concat([Buffer.from([67,68,70,1]),u32(rows.length),u32(10),u32(2),dim('recNum',0),dim('textLen',16),absent(),u32(11),u32(vars.length)]);
 let offset=prefix.length+vars.reduce((n,v)=>n+variable(v.name,v.dims,v.type,v.size,0,v.attrs).length,0);
 const records=vars.map(v=>{const b=variable(v.name,v.dims,v.type,v.size,offset,v.attrs);offset+=v.size;return b});
 const body=rows.flatMap(row=>vars.map(v=>{
  const b=Buffer.alloc(v.size),value=row[v.name];
  if(v.type===2){if(value!=null)b.write(String(value),0,v.bytes,'ascii')}
  else if(v.type===3)b.writeInt16BE(value??-9999);
  else if(v.type===4)b.writeInt32BE(value??-9999);
  else if(v.type===5)b.writeFloatBE(value??-9999);
  else b.writeDoubleBE(value??-9999);
  return b;
 }));
 return Buffer.concat([prefix,...records,...body]);
}
const sourceRow=(id,offset,extra={})=>({stationId:id,providerId:'RAW-'+id,stationName:'Test '+id,dataProvider:'CADOT',latitude:39.3,longitude:-120.2,observationTime:(now-offset)/1000,restrictedDataLevel:3,roadTemperature1:269.5,roadTemperature1CDD:'V',roadTemperature1CQCA:7,roadTemperature1CQCR:0,roadState1:6,roadState1CDD:'V',roadState1CQCA:7,roadState1CQCR:0,...extra});
test('record reader respects interleaved record stride, flags, missing codes, clocks and metadata distribution scope',()=>{
 const data=recordedFixture([
  sourceRow('A',600000),sourceRow('A',300000,{roadTemperature1:-9999,roadState1:0}),
  sourceRow('B',300000,{dataProvider:'NVDOT',restrictedDataLevel:2}),sourceRow('C',300000),sourceRow('C',300000,{roadState1:4}),
  sourceRow('D',300000,{longitude:-125}),sourceRow('E',-1000),sourceRow('F',3600000),sourceRow('G',60000,{roadTemperature1CDD:'Z',roadState1CQCR:4})
 ]);
 const h=classicHeader(data),reader=classicRecordReader(data,h);
 assert.equal(reader.read('stationId',2),'B');assert.equal(reader.read('roadTemperature1',0),269.5);assert.equal(reader.read('stationId',8),'G');
 const result=regionalMadisInventory(data,h,now);
 assert.equal(result.regionalRecords,8);assert.equal(result.invalidClock,1);assert.equal(result.stationIdentities,5);assert.equal(result.recent,3);
 assert.equal(result.conflicted,1);assert.equal(result.recentTempFields,2);assert.equal(result.recentStateFields,2);
 assert.equal(result.recentVTempCandidates,1);assert.equal(result.recentVStateCandidates,1);
 assert.equal(result.providers.NVDOT.stationIdentities,1);assert.equal(result.stationMetadataWithheld,1);
 assert.ok(result.stationMetadata.every(r=>r.id!=='B'&&r.id!=='D'&&r.id!=='E'));
 const a=result.stationMetadata.find(r=>r.id==='A');assert.equal(a.temperatureFields,0);assert.equal(a.stateFields,0);
 assert.doesNotMatch(JSON.stringify(result),/269\.5/,'numeric road values must not be republished');
 assert.throws(()=>classicRecordReader(data.subarray(0,-40),h),/truncated-record-data/);
});
test('schema-only success does not fabricate regional inventory for an unrecognized record shape',async()=>{
 const r=await checkMadisPublicInterface({clock:()=>now,fetcher:async url=>url.endsWith('/netCDF/')?new Response('<a href="20270101_1500.gz">Latest</a>'):url.endsWith('/sfcdumpguest.shtml')?new Response(''):new Response(gzipSync(fixture()))});
 assert.equal(r.status,'madis-public-schema-observed');
 assert.equal(r.regionalInventory.status,'regional-source-inventory-unverified');
 assert.equal(r.regionalInventory.stationIdentities,undefined);
 assert.match(r.sha256,/^[a-f0-9]{64}$/);
});
