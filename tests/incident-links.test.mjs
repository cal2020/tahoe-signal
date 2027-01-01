import test from 'node:test';
import assert from 'node:assert/strict';
import {relateNevadaIncidents} from '../worker/incident-links.js';
import {attachNevadaPatrol} from '../worker/nevada-patrol.js';
import {parseNVEvents} from '../worker/road-evidence.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T02:35:00Z'),iso=t=>new Date(t).toISOString(),at=iso(now);
const traffic=(id='347242',place='Neil Road',extra={})=>parseNVEvents([{DT_RowId:id,roadwayName:'I-580',region:'Reno',state:'Nevada',locationDescription:place,direction:'South',eventSubType:'accidentBlockingLanes',layerName:'Incidents',laneDescription:'2 Left Lanes Closed',description:'Crash blocking lanes. 2 Left Lanes Closed.',lastUpdated:'12/31/26, 6:34 PM',startDate:'12/31/26, 6:28 PM',isFullClosure:false,...extra}],now)[0];
const row=(id='26H261161',point='NEIL RD',extra={})=>({route:'I-580',id,type:'Vehicle Accident-Injury',location:'IR580 S / '+point+'; SB',area:'RENO',eventNumber:'261202240',roadwayStatus:'Possible Delays',callAt:iso(now-7*60000+30000),...extra});
const patrol=(rows,extra={})=>({source:'https://roadhazards.nv.gov/',status:'current',listingAt:iso(now-60000),checkedAt:at,total:rows.length,rows,...extra});
const feed=(incidents,rows,extra={})=>attachNevadaPatrol({retrievedAt:at,groups:[{route:'I-580',incidents,incidentsAt:at,segments:[],...extra}]},patrol(rows)).groups[0];
test('two distinct publishers and a same-publisher developer point retain provenance; a nearby second crash is not merged or cleared',()=>{
 const first={...traffic(),lat:39.48,lon:-119.8,pointSource:'Nevada 511 event'},second=traffic('347243','Dry Creek'),a=row(),b=row('26H261162','DRY CREEK');
 const before=feed([first,second],[a,b]);assert.equal(before.incidents.length,2);assert.equal(before.patrol.rows.length,2);
 assert.deepEqual(before.incidentLinks.map(l=>[l.trafficId,l.patrolId]),[[first.id,a.id],[second.id,b.id]]);
 assert.equal(before.incidentLinks[0].samePublisherLocation,'Nevada 511 developer event point (not an independent incident report)');
 assert.equal(before.incidentLinks[0].trafficSource,first.source);assert.equal(before.incidentLinks[0].patrolSource,patrol([]).source);
 // First crash's 511 report gone, but dispatch still lists it: no clearance.
 const missing=feed([second],[a,b],{previousIncidents:[{...first,stale:true,prior:true}]});
 assert.deepEqual(missing.incidentLinks.map(l=>l.trafficId),[second.id]);
 assert.deepEqual(missing.patrol.rows.map(r=>r.id),[a.id,b.id]);
 // Dispatch no longer lists first call either. Earlier 511 report remains
 // historical only; nearby second event stays current with both source IDs.
 const after=feed([second],[b],{previousIncidents:[{...first,stale:true,prior:true}]});
 assert.deepEqual(after.incidents.map(i=>i.id),[second.id]);assert.equal(after.previousIncidents[0].stale,true);assert.deepEqual(after.incidentLinks.map(l=>l.trafficId),[second.id]);
});
test('two collisions at the same junction/time are ambiguous; neither is merged or arbitrarily assigned',()=>{
 const a=traffic(),b=traffic('347243'),p=row(),q=row('26H261162');
 for(const pair of [feed([a,b],[p]),feed([a],[p,q]),feed([a,b],[p,q]),feed([a],[p],{previousIncidents:[{...b,stale:true,prior:true}]})])assert.deepEqual(pair.incidentLinks,[]);
});
test('reject mismatched direction, junction, event type, highway, location qualifier, ramp and timing',()=>{
 const a=traffic(),p=row();
 for(const r of [
  {...p,location:'IR580 N / NEIL RD; NB'}, {...p,location:'IR580 S / NEIL RD; NB'}, {...p,location:'IR580 S / DRY CREEK'},
  {...p,type:'Motorist Assist'}, {...p,location:'IR80 S / NEIL RD'}, {...p,location:'IR580 S / NEIL RD; #2'},
  {...p,location:'IR580 S / NEIL RD RAMP'}, {...p,location:'IR580 S / NEAR NEIL RD'}, {...p,callAt:iso(now-13*60000)}
 ])assert.deepEqual(feed([a],[r]).incidentLinks,[]);
 for(const i of [{...a,type:'trafficAlert'},{...a,direction:'Both'},{...a,starts:undefined},{...a,ramp:true},{...a,scheduled:true},{...a,roadway:'US-395'}])assert.deepEqual(feed([i],[p]).incidentLinks,[]);
});
test('source freshness required, with no link from a stale board, stale event, future clock or expired traffic check',()=>{
 const a=traffic(),p=row(),g=feed([a],[p]);
 for(const candidate of [
  {...g,patrol:{...g.patrol,status:'stale'}},{...g,patrol:{...g.patrol,listingAt:iso(now-11*60000)}},
  {...g,patrol:{...g.patrol,listingAt:iso(now+1000)}},{...g,incidentsAt:iso(now-16*60000)},
  {...g,incidents:[{...a,stale:true}]},{...g,incidents:[{...a,observedAt:iso(now-31*60000)}]}
 ])assert.deepEqual(relateNevadaIncidents(candidate,now),[]);
});
test('selected Plan exposes all dispatch records, possible link IDs, independent source links and no other corridor',async()=>{
 const first=traffic(),second=traffic('347243','Dry Creek'),a=row(),b=row('26H261162','DRY CREEK'),g=feed([first,second],[a,b]);
 const ui=page({now:at});await ui.settle();ui.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:at,groups:[g]})+'}');
 const html=ui.run("nvTripIncidentsMarkup(['I-580'],true)");
 assert.match(html,/Possible same collision.*2 report pair/);assert.match(html,/Nevada 511 #347242 · Patrol call 26H261161/);assert.match(html,/Nevada 511 #347243 · Patrol call 26H261162/);
 assert.match(html,/Travel lane impact reported · Crash blocking lanes/);assert.match(html,/Highway Patrol dispatch.*2 regional route listing/);assert.match(html,/not confirmed by a match/);assert.match(html,/https:\/\/roadhazards.nv.gov\//);
 assert.doesNotMatch(ui.run("nvTripIncidentsMarkup(['SR-431'],true)"),/26H261161|NEIL RD/);
 const stale=page({now:iso(now+11*60000)});await stale.settle();stale.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:at,groups:[g]})+'}');
 assert.doesNotMatch(stale.run("nvTripIncidentsMarkup(['I-580'],true)"),/Possible same collision/);
});
test('explicit impact scopes are shown separately without inventing number of lanes or interpreting shoulder as mainline',async()=>{
 const ui=page({now:at});await ui.settle();
 const label=v=>ui.run('nvImpactScope('+JSON.stringify(v)+')');
 assert.equal(label({lanes:'Right shoulder closed, travel lanes open'}),'Shoulder impact reported');
 assert.equal(label({lanes:'Right lane blocked'}),'Travel lane impact reported');
 assert.equal(label({location:'Neil Road connector',ramp:true,lanes:'All lanes closed'}),'Connector impact');
 assert.equal(label({location:'Neil Rd off ramp',ramp:true}),'Ramp impact');
 assert.equal(label({fullClosure:true}),'Mainline closure reported');
 assert.equal(label({laneConflict:true,fullClosure:true}),'Conflicting impact reports');
 assert.equal(label({vehicleOnly:true}),'Vehicle-specific restriction');
 assert.equal(label({description:'Possible delays'}),'');
});
