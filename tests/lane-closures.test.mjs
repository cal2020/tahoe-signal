import test from 'node:test';
import assert from 'node:assert/strict';
import {parseLaneClosures,fetchLaneClosures,laneClosureScope} from '../worker/lane-closures.js';
const now=Date.parse('2026-12-31T08:30:00Z'),t=String(now/1000);
function record({id='1',route='I-80',county='Nevada',lat=39.32,lon=-120.36,facility='Mainline',type='Full',started='true',ended='false',cancelled='false',age=0,end=now+3600000,start=now-3600000,actual=start,reason='Snow Removal',delay='Not Reported'}={}){
 const p=prefix=>({[prefix+'Route']:route,[prefix+'County']:county,[prefix+'Latitude']:String(lat),[prefix+'Longitude']:String(lon),[prefix+'NearbyPlace']:'Site',[prefix+'LocationName']:'Location'});
 return {lcs:{index:id,recordTimestamp:{recordEpoch:String(now/1000-age*60)},location:{travelFlowDirection:'West',begin:p('begin'),end:p('end')},closure:{facility,typeOfClosure:type,typeOfWork:reason,estimatedDelay:delay,closureTimestamp:{closureStartEpoch:String(start/1000),closureEndEpoch:String(end/1000),isClosureEndIndefinite:'false'},code1097:{isCode1097:started,code1097Timestamp:{code1097Epoch:String(actual/1000)}},code1098:{isCode1098:ended},code1022:{isCode1022:cancelled}}}};
}
const parse=(...data)=>parseLaneClosures({data},3,now);
test('started full mainline, ramp, planned, overdue and stale records remain distinct',()=>{
 const d=parse(record(),record({id:'ramp',facility:'Rest Area'}),record({id:'plan',started:'false'}),record({id:'overdue',end:now-60000}),record({id:'stale',age:60}),record({id:'ended',ended:'true'}),record({id:'cancelled',cancelled:'true'}));
 assert.deepEqual(d.rows.map(r=>[r.id,r.mainline,r.status]),[['1',true,'active'],['ramp',false,'active'],['plan',true,'planned'],['overdue',true,'end-unconfirmed'],['stale',true,'stale']]);
 assert.equal(d.rows[0].delay,null);assert.equal(d.rows[0].direction,'West');
});
test('keep only report highway and actual Tahoe or return corridor geography',()=>{
 const d=parse(record({id:'valley',county:'Solano',lat:38.15,lon:-122.18}),record({id:'bay',county:'Contra Costa',lat:38.05,lon:-122.25}),record({id:'south89',route:'SR-89',county:'Alpine',lat:38.63,lon:-119.92}),record({id:'88',route:'SR-88',county:'Amador',lat:38.56,lon:-120.27}),record({id:'surface',facility:'Surface Street'}));
 assert.deepEqual(d.rows.map(r=>[r.id,r.scope]),[['valley','return'],['88','mountain']]);
 assert.equal(laneClosureScope({route:'I-80',county:'Solano',lat:38.1,lon:-122.4}),null);
});
test('expired planned schedule and unknown start cannot prove reopening or closure',()=>{
 const d=parse(record({id:'not-started',started:'false',end:now-60000}),record({id:'missing',started:null}),record({id:'unknown-start',actual:NaN}));
 assert.deepEqual(d.rows,[]);assert.equal(d.unknown,2);
});
test('missing and stale district listing never counts as current coverage',async()=>{
 const d=await fetchLaneClosures(async url=>url.includes('/d3/')?{data:[record()]}:url.includes('/d4/')?{data:[]}:({data:[record({age:60})]}),now);
 assert.deepEqual(d.districts.map(x=>x.current),[true,false,false]);assert.equal(d.rows.length,2);
});

test('exact same-highway endpoints preserve official coordinates for route timing; mismatched highway does not',()=>{
 const one=record(),two=record({id:'2'});two.lcs.location.end.endRoute='US-50';
 const rows=parse(one,two).rows;
 assert.deepEqual(rows.find(r=>r.id==='1').coordinates,[39.32,-120.36,39.32,-120.36]);
 assert.equal(rows.find(r=>r.id==='2').coordinates,undefined);
});
