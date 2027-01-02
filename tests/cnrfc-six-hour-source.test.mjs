import test from 'node:test';
import assert from 'node:assert/strict';
import {independentSixHourPublication,compareSixHourReceipts} from '../scripts/audit-cnrfc-six-hour-source.mjs';
const now=Date.parse('2027-01-02T17:15:00Z'),h=3600000;
const header='SXUS56 KRSA 021605\nHYDRSA\nQUALITY CONTROLLED PRECIPITATION SUMMARY\nNATIONAL WEATHER SERVICE / CALIFORNIA-NEVADA RFC / SACRAMENTO CA\n805 AM PST SAT JAN 02 2027\nQC PRECIPITATION ACCUMULATION ENDING 01/02/2027 AT 1200 UTC\nTIMES ARE IN UTC\nPRECIP IN INCHES\n0.00 = NO MEASURABLE AMOUNT\nE    = AMOUNT ESTIMATED\n+    = MISSING (NO DATA AVAILABLE)\n.BR RSA 0101 Z DH18/PPQ/DRH+6/PPQ/DRH+12/PPQ/DRH+18/PPQ/PPD\n';
const rno='RNO   : RENO AIRPORT              Z( 4400): 0.29 / 0.07 / 0.00 / 0.00 / 0.36';
const sac='SAC   : SACRAMENTO EXECUTIVE AIRP Z(   21): 0.07 / 0.02 / 0.00 / 0.00 / 0.09';
const suu='SUU   : TRAVIS AFB                Z(   59): 0.03E/ 0.00 / 0.00E/ 0.00 / 0.03';
const vcb='VCB   : VACAVILLE(ASOS)           Z(  108): 0.00 / 0.00 / 0.00 / 0.00 / 0.00';
// Controlled minimal excerpt of the directly read 2027-01-02 publication.
// The original public URL, retrieval and limits are documented separately.
const fixture='<html><pre>'+header+[rno,sac,suu,vcb].join('\n')+'\n</pre></html>';
const read=(s=fixture,t=now)=>independentSixHourPublication(s,t);
test('HYDRSA independent source replay distinguishes exact six-hour PPQ and PPD windows and limited airport coverage',()=>{
 const x=read();assert.equal(x.status,'quality-source-representation-read');
 assert.equal(x.stationQualified,4);assert.equal(x.stationTotal,7);assert.equal(x.intervalQualified,14);assert.equal(x.intervalTotal,28);
 assert.equal(x.estimated,2);assert.equal(x.missing,0);
 assert.deepEqual(x.omissions.map(o=>o.station),['KEDU','KTRK','KTVL']);
 assert.equal(x.issued,Date.parse('2027-01-02T16:05:00Z'));
 const r=x.rows.find(r=>r.station==='KRNO');
 assert.deepEqual(r.intervals.map(i=>i.end),['2027-01-01T18:00Z','2027-01-02T00:00Z','2027-01-02T06:00Z','2027-01-02T12:00Z'].map(Date.parse));
 assert.deepEqual(r.intervals.map(i=>i.amountIn),[.29,.07,0,0]);
 assert.ok(r.intervals.every(i=>i.end-i.start===6*h&&i.scoreEligible===false));assert.equal(r.daily.end-r.daily.start,24*h);
 assert.equal(r.daily.amountIn,.36);
});
test('HYDRSA estimated zero, missing and measured zero cannot be substituted',()=>{
 const x=read(fixture.replace(suu,suu.replace('0.03E','+')));
 const r=x.rows.find(r=>r.station==='KSUU').intervals;
 assert.deepEqual(r.map(i=>[i.state,i.amountIn,i.nonEstimated]),[['missing',null,false],['no-measurable-precipitation',0,true],['estimated',0,false],['no-measurable-precipitation',0,true]]);
 assert.equal(x.missing,1);assert.equal(x.estimated,1);assert.equal(x.intervalQualified,14);
});
test('HYDRSA wrong clock, rollover header, intervals, future, stale, identity or multiple products fail closed',()=>{
 for(const s of [
 fixture.replace('021605','021604'),fixture.replace('0101 Z','0102 Z'),
 fixture.replace('DH18/PPQ','DH18/PPH'),fixture.replace('DRH+12','DRH+10'),
 fixture.replace('SAT JAN','SUN JAN'),fixture.replace('1200 UTC','0600 UTC'),
 fixture.replace('QUALITY CONTROLLED PRECIPITATION SUMMARY','PROVISIONAL PRECIPITATION SUMMARY'),
 fixture.replace('HYDRSA','FSTPRO'),fixture+fixture,
 fixture.replace('NO MEASURABLE AMOUNT','UNKNOWN AMOUNT'),
 fixture.replace('01/02/2027','02/30/2027')
 ])assert.equal(read(s).status,'quality-source-unqualified',s.slice(0,130));
 assert.equal(read(fixture,Date.parse('2027-01-02T15:55:00Z')).status,'quality-source-unqualified');
 assert.equal(read(fixture,now+48*h).status,'quality-source-unqualified');
});
test('HYDRSA near-name, wrong agency sensor, wrong elevation, duplicate alias and invalid cells do not become airport evidence',()=>{
 for(const bad of [
 rno.replace('RENO AIRPORT','RENO DOWNTOWN'),rno.replace('Z(','G('),
 rno.replace('4400','5600'),rno+'\n'+rno,rno.replace('0.29','-0.29'),rno.replace('0.07','T')
 ]){
 const x=read(fixture.replace(rno,bad));assert.equal(x.stationQualified,3);assert.equal(x.intervalQualified,10);
 assert.equal(x.rows.some(r=>r.station==='KRNO'),false);
 }
 const x=read(fixture.replace('</pre>','TRK : TRUCKEE AIRPORT Z(5900): 0.00/0.00/0.00/0.00/0.00\n</pre>'));
 assert.equal(x.stationQualified,4);assert.equal(x.omissions.find(o=>o.station==='KTRK').reason,'identity-not-qualified');
});
test('HYDRSA representation agreement is separate from source completeness and never scores estimates',()=>{
 const source=read(),app=structuredClone(source);
 const result=compareSixHourReceipts(app,source);
 assert.equal(result.status,'quality-source-representation-agreement');assert.equal(result.matched.length,16);assert.equal(result.sourceCoverageComplete,false);assert.equal(result.sourceNonEstimated,14);
 for(const change of [
 a=>a.issued+=h,a=>a.rows[0].intervals[0].amountIn+=.01,
 a=>a.source='https://example.com',a=>a.rows[2].intervals[2].nonEstimated=true,
 a=>a.rows[0].intervals={},a=>a.rows[0]=null,
 a=>a.rows[2].intervals[2].state='no-measurable-precipitation',
 a=>a.rows[0].intervals[0].scoreEligible=true,a=>a.rows[0].intervals[0].start+=h,
 a=>a.rows.push(structuredClone(a.rows[0])),a=>a.rows[0].intervals.push(structuredClone(a.rows[0].intervals[0])),
 a=>a.rows[0].publisherElevationFt+=10,a=>a.rows.push({station:'KTRK',intervals:[]})
 ]){
 const a=structuredClone(app);change(a);assert.equal(compareSixHourReceipts(a,source).status,'quality-source-agreement-incomplete');
 }
});
