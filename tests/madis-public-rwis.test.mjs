import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {classicHeader,latestMadisFile,checkMadisPublicInterface} from '../scripts/check-madis-public-rwis.mjs';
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
