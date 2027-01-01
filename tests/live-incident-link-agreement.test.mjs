import test from 'node:test';
import assert from 'node:assert/strict';
import {compareIncidentLinks,checkLiveIncidentLinks} from '../scripts/live-incident-link-agreement.mjs';
import {attachNevadaPatrol,parseNevadaPatrol} from '../worker/nevada-patrol.js';
import {parseNVEvents} from '../worker/road-evidence.js';
const now=Date.parse('2027-01-01T02:35:00Z'),at=new Date(now).toISOString(),routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const record=(id='347242',place='Neil Road')=>({DT_RowId:id,roadwayName:'I-580',region:'Reno',state:'Nevada',locationDescription:place,direction:'South',eventSubType:'accidentBlockingLanes',layerName:'Incidents',laneDescription:'2 Left Lanes Closed',description:'Crash blocking lanes. 2 Left Lanes Closed.',lastUpdated:'12/31/26, 6:34 PM',startDate:'12/31/26, 6:28 PM',isFullClosure:false});
const board='<div>Display Last Updated: 12/31/2026 6:34:00 PM</div><table ID="Table1"><tr><td>Total Current Incidents: 1</td></tr><tr>'+['Date','Time','Type','Location','City/County','Roadway Status','CallID','Event Number'].map(x=>'<th>'+x+'</th>').join('')+'</tr><tr>'+['12/31/2026','6:28:30 PM','Vehicle Accident-Injury','IR580 S / NEIL RD; SB','RENO','Possible Delays','26H261161','261202240'].map(x=>'<td>'+x+'</td>').join('')+'</tr></table>';
const app=rows=>{
 const groups=routes.map(route=>({route,incidents:parseNVEvents(rows,now).filter(r=>r.route===route),incidentsAt:at,incidentLinks:[]}));
 return attachNevadaPatrol({retrievedAt:at,groups:groups.slice(0,-1),approach88:groups.at(-1)},parseNevadaPatrol(board,now));
};
test('independent verifier observes positive possible pair in a controlled replay and detects omitted official collision',()=>{
 const rows=[record(),record('347243','Dry Creek')];const good=compareIncidentLinks(rows,board,app(rows),now);
 assert.equal(good.status,'sample-links-matched');assert.equal(good.officialCollisionCount,2);assert.equal(good.reportedLinks.length,1);assert.equal(good.reportedLinks[0].trafficId,'347242');
 const missing=compareIncidentLinks(rows,board,app(rows.slice(0,1)),now);
 assert.equal(missing.status,'incomplete');assert.match(missing.issues.join(' '),/missing or duplicate app collision I-580\|347243/);
 const extra=compareIncidentLinks([],board,app(rows),now);
 assert.equal(extra.status,'incomplete');assert.match(extra.issues.join(' '),/unexpected app collision/);
 const unclassified=compareIncidentLinks([{...record(),roadwayName:'I-80',locationDescription:'Unreviewed landmark'}],board,app([]),now);
 assert.match(unclassified.issues.join(' '),/unclassified official collision/);
});
test('independent live verifier requests unfiltered statewide traffic inventory rather than a Reno text search',async t=>{
 t.mock.method(Date,'now',()=>now);
 const rows=[record()],data=app(rows),requests=[];
 const result=await checkLiveIncidentLinks({fetcher:async url=>{
  const u=new URL(url);requests.push(u);
  if(u.hostname==='roadhazards.nv.gov')return new Response(board);
  if(u.hostname==='ridgepop.com')return Response.json(data);
  assert.equal(JSON.parse(u.searchParams.get('query')).search.value,'');
  return Response.json({recordsFiltered:rows.length,data:rows});
 }});
 assert.equal(result.status,'sample-links-matched');assert.equal(result.officialInventorySize,1);assert.equal(requests.length,3);
});
test('reviewed US-395 named landmarks outside I-580 retain geographic source receipts; new names still require review',()=>{
 const rows=['Big Springs Rd','Golden Valley Road','Unreviewed junction'].map((place,i)=>({...record(String(i),place),roadwayName:'US-395'}));
 const checked=compareIncidentLinks(rows,board,app([]),now);
 assert.equal(checked.reviewedOutside.length,2);
 assert.ok(checked.reviewedOutside.every(x=>x.sources.length&&x.scope.includes('not an exact event coordinate')));
 assert.equal(checked.officialCollisionCount,0);
 assert.ok(checked.issues.includes('unclassified official collision 2'));
 assert.equal(checked.issues.filter(x=>x.includes('unclassified official collision')).length,1);
});

test('stale source-listed collision is checked as a listing but not fresh; retained stale collision absent from source is history',()=>{
 const rows=[{...record('347242','Dry Creek'),lastUpdated:'12/31/26, 3:00 PM'}],data=app(rows);
 const listed=compareIncidentLinks(rows,board,data,now);
 assert.equal(listed.status,'sample-no-link-candidates');assert.equal(listed.officialCollisionCount,1);assert.equal(listed.freshOfficialCollisionCount,0);
 assert.deepEqual(listed.collisionListings,[{route:'I-580',id:'347242',matched:true,fresh:false}]);
 assert.equal(compareIncidentLinks(rows,board,app([]),now).status,'incomplete');
 const retained=compareIncidentLinks([],board,data,now);
 assert.equal(retained.status,'sample-no-link-candidates');assert.equal(retained.retainedHistorical.length,1);
 assert.equal(retained.officialCollisionCount,0);
 data.groups.find(g=>g.route==='I-580').incidents[0].stale=false;
 assert.equal(compareIncidentLinks(rows,board,data,now).status,'incomplete');
 assert.equal(compareIncidentLinks([],board,data,now).status,'incomplete');
});
