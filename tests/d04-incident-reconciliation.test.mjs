import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchChpIncidents,reconcileChpHistory,parseQuickMapIncidents,corroboratedQuickMapFspIds} from '../worker/chp.js';
import {relateNevadaIncidents} from '../worker/incident-links.js';
import {page} from './page-harness.mjs';
import {roadSnapshot,coverageOnly} from '../worker/road-snapshot.js';
const now=Date.parse('2027-01-01T09:20:00Z'), stamp='Jan 1 2027 1:12AM', later='Jan 1 2027 1:13AM';
const type='1182-Trfc Collision-No Inj',mobile='https://m.chp.ca.gov/incident.aspx',xml='https://media.chp.ca.gov/sa_xml/sa.xml',qm='https://quickmap.dot.ca.gov/data/chp-only.kml';
const A={id:'270101TK0081',type,location:'I80 E / Donner Summit',time:stamp};
const B={id:'270101TK0082',type,location:'I80 E / Donner Summit',time:later};
const unrelated={id:'270101GG0082',type:'Traffic Hazard',location:'SR65 N / Lincoln',time:stamp};
const centers={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const mobileRow=x=>'<li><a href="incident.aspx?id='+x.id+'"><h3>'+x.type+'</h3><p>Truckee</p><p>'+x.location+'</p><p>'+x.time+'</p></a></li>';
const mobilePage=(c,rows)=>'<ul><li><h2>Traffic for '+centers[c]+'</h2></li>'+rows.map(mobileRow).join('')+'<li></li></ul><a href="#">Back to Top</a>';
const xmlRow=x=>'<Log ID="'+x.id+'"><Area>"Truckee"</Area><Location>"'+x.location+'"</Location><LogType>"'+x.type+'"</LogType><LogTime>"'+x.time+'"</LogTime>'+ (x.detail?'<details><DetailTime>"Jan 1 2027 1:15AM"</DetailTime><IncidentDetail>"'+x.detail+'"</IncidentDetail></details>':'')+'</Log>';
const xmlPage=rows=>'<State>'+Object.keys(centers).map(c=>'<Dispatch ID="'+c+'">'+(c==='TKCC'?rows.map(xmlRow).join(''):'')+'</Dispatch>').join('')+'</State>';
const placemark=x=>'<Placemark><description><![CDATA[<div>CHP Incident '+x.id+'</div><h2 class="iw-title">'+x.type+'</h2><p class="iw-text">'+x.time+' <br> '+x.location+'</p><p>PRIVATE DISPATCH NOTES NOT EXPOSED</p>]]></description><styleUrl>#full-closure</styleUrl><Point><coordinates>-120.1,39.3,0</coordinates></Point></Placemark>';
const kmlPage=rows=>'<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>CHP Incidents</name>'+[...rows,unrelated].map(placemark).join('')+'</Document></kml>';
async function read(m,x,k,{at=now,history=[],stale=false,malformed=false,modified=null,mobileModified=modified,mobileAge=null,xmlAge=null}={}){
 const f=await fetchChpIncidents(async url=>{
  const headers={Date:new Date(stale&&url===qm?at-60*60000:at).toUTCString()};
  const publication=url===xml?modified:url!==qm?mobileModified:null;if(publication!==null)headers['Last-Modified']=new Date(publication).toUTCString();
  const age=url===xml?xmlAge:url!==qm?mobileAge:null;if(age!==null)headers.Age=String(age);
  if(url===qm)return new Response(malformed?kmlPage(k).replace('</Placemark>',''):kmlPage(k),{headers});
  if(url===xml)return new Response(xmlPage(x),{headers});
  const c=new URL(url).searchParams.get('DispatchId');assert.ok(centers[c]);return new Response(mobilePage(c,c==='TKCC'?m:[]),{headers});
 },at,true,true,{reconcileSources:true});
 return reconcileChpHistory(f,history,at);
}
test('D04 original: one exact collision in three sources; second at same place distinct; one source removal not clearance; first disappears on two complete checks, second remains',async()=>{
 const a=await read([A],[A],[A]);
 assert.equal(a.snapshot.incidents.length,1);assert.equal(a.snapshot.incidents[0].sourceAgreement,'three-presentations');
 assert.deepEqual(a.snapshot.incidents[0].sourceReports.map(r=>[r.presentation,r.state,r.id]),[['CHP mobile','matched',A.id],['CHP dispatch XML','matched',A.id],['Caltrans QuickMap','matched',A.id]]);
 assert.equal(a.snapshot.incidents[0].sourceReports[2].republished,true);
 assert.equal(a.snapshot.quickMapInventory,undefined);assert.doesNotMatch(JSON.stringify(a.snapshot),/PRIVATE DISPATCH NOTES|full-closure/);
 const two=await read([A,B],[A,B],[A,B],{at:now+60000,history:a.history});
 assert.deepEqual(two.snapshot.incidents.map(i=>i.id).sort(),[A.id,B.id]);assert.ok(two.snapshot.incidents.every(i=>i.sourceReports.length===3));
 const oneMissing=await read([B],[A,B],[A,B],{at:now+120000,history:two.history});
 assert.equal(oneMissing.snapshot.incidents.length,2);assert.equal(oneMissing.snapshot.coverage.find(c=>c.center==='TKCC').listingConflict,true);
 const markerOnly=await read([B],[B],[A,B],{at:now+180000,history:oneMissing.history});
 assert.deepEqual(markerOnly.snapshot.incidents.map(i=>i.id),[B.id]);assert.equal(markerOnly.snapshot.priorIncidents[0].quickMapPresence,'still-listed');
 const firstGone=await read([B],[B],[B],{at:now+240000,history:markerOnly.history});
 // Two independently retrieved CHP inventories have omitted A; QuickMap
 // also now omits A. Removing the prior listing never confirms clearance.
 assert.deepEqual(firstGone.snapshot.incidents.map(i=>i.id),[B.id]);assert.equal(firstGone.snapshot.priorIncidents.length,0);
 assert.equal(firstGone.snapshot.incidents[0].sourceAgreement,'three-presentations');
 const rendered=page({now:new Date(now+60000).toISOString()});await rendered.settle();rendered.run('renderChp('+JSON.stringify(two.snapshot)+')');
 const h=rendered.elements.get('mountainIncidents').innerHTML;
 assert.equal((h.match(/data-refresh-anchor="chp-\d/g)||[]).length,2);
 assert.match(h,/3 source presentations · Ticket 270101TK0081/);assert.match(h,/3 source presentations · Ticket 270101TK0082/);
 assert.match(h,/QuickMap republishes CHP/);assert.match(h,/CHP dispatch XML/);assert.match(h,/Caltrans QuickMap/);
 assert.doesNotMatch(h,/three independent|3 separate collisions/);
});
test('a mismatched same-ID timestamp, route, direction or location is disputed, not spliced or counted as another event',async()=>{
 for(const diff of [{time:later},{location:'I80 W / Donner Summit'},{location:'I80 E / Kingvale'},{type:'Traffic Hazard'}]){
  const r=await read([A],[{...A,detail:'#2 LN BLOCKED'}],[{...A,...diff}]);const i=r.snapshot.incidents[0];
  assert.equal(r.snapshot.incidents.length,1);assert.equal(i.sourceAgreement,'disputed');assert.equal(i.sourceReports[2].state,'disputed');assert.equal(i.detail,undefined);
 }
});
test('invalid or outdated QuickMap inventory cannot create active events or clear retained CHP ticket',async()=>{
 const first=await read([A],[A],[A]);
 const stale=await read([],[],[A],{at:now+60000,history:first.history,stale:true});
 assert.equal(stale.snapshot.quickMapCheck.state,'stale');assert.equal(stale.snapshot.incidents.length,0);assert.equal(stale.snapshot.priorIncidents.length,1);
 const bad=await read([],[],[],{at:now+120000,history:stale.history,malformed:true});
 assert.equal(bad.snapshot.quickMapCheck.state,'unverified');assert.equal(bad.snapshot.priorIncidents.length,1);
 const duplicate=parseQuickMapIncidents(kmlPage([A,A]),now);assert.equal(duplicate.status,'partial');assert.equal(duplicate.rows.get(A.id),null);
 const markerOnly=await read([],[],[A]);assert.deepEqual(markerOnly.snapshot.incidents,[]);assert.deepEqual(markerOnly.snapshot.priorIncidents,[]);
});
test('explicit shoulder and numbered lane facts distinct from ramp/connector and mainline holds; no inferred lane count or mainline closure from map icon',async()=>{
 const u=page({now:new Date(now).toISOString()});await u.settle();
 for(const [location,detail,label] of [
  ['I80 E / Donner Summit','RIGHT SHOULDER BLOCKED','Shoulder impact reported · travel lane impact unverified'],
  ['I80 E / Donner Summit','#2 LN BLOCKED','Travel lane impact reported · number of blocked lanes not established'],
  ['I80 E / Donner Summit OFR','#2 LN BLOCKED','Ramp location · mainline impact unverified'],
  ['I80 E / I80 E SR89 N CON','#2 LN BLOCKED','Connector location · mainline impact unverified'],
  ['I80 E / Donner Summit','CALTRANS IS HOLDING TRAFFIC IN BOTH DIRECTIONS ON I-80','Mainline traffic hold reported · clearance unverified']
 ]){
  const a={...A,location,detail};const r=await read([a],[a],[a]);const i=r.snapshot.incidents[0];assert.equal(i.sourceAgreement,'three-presentations');
  assert.equal(u.run('chpImpactLabel('+JSON.stringify(i)+')'),label);
  assert.doesNotMatch(JSON.stringify(i),/"fullClosure"|2 lanes blocked/i);
 }
 const noDetail=await read([A],[A],[A]);assert.equal(u.run('chpImpactLabel('+JSON.stringify(noDetail.snapshot.incidents[0])+')'),'');
});
test('Nevada pair includes third same-publisher map marker only with current matching ID and receipt',()=>{
 const at=new Date(now).toISOString(),callAt=new Date(now-5*60000).toISOString();
 const i={id:'123',route:'I-580',roadway:'I-580',direction:'South',type:'accidentBlockingLanes',location:'Neil Road',starts:callAt,observedAt:at,source:'https://www.nvroads.com/map#Incidents-123',publicMarkerStatus:'matched',publicMarkerSource:'https://www.nvroads.com/map/mapIcons/Incidents',publicMarkerCheckedAt:at};
 const g={route:'I-580',incidentsAt:at,incidents:[i],patrol:{status:'current',listingAt:at,source:'https://roadhazards.nv.gov/',rows:[{route:'I-580',id:'123NHP',type:'Vehicle Accident-Injury',location:'IR580 S / NEIL RD; SB',callAt}]}};
 const links=relateNevadaIncidents(g,now);assert.equal(links.length,1);assert.equal(links[0].marker.id,'123');assert.match(links[0].marker.scope,/no incident observation timestamp or independent collision report/);
 assert.equal(relateNevadaIncidents({...g,incidents:[{...i,publicMarkerCheckedAt:new Date(now-16*60000).toISOString()}]},now)[0].marker,undefined);
 assert.equal(relateNevadaIncidents({...g,incidents:[{...i,publicMarkerStatus:'conflict'}]},now)[0].marker,undefined);
});

test('map-only sighting and elapsed time cannot replace a verified second dispatch absence',async()=>{
 const initial=await read([A],[A],[A]);
 const at=now+20*60000,stamp=new Date(at).toISOString();
 const gap=reconcileChpHistory({retrievedAt:stamp,incidents:[],coverage:[{center:'TKCC',status:'unknown'}],quickMapCheck:{state:'complete',checkedAt:stamp},quickMapInventory:new Map([[A.id,initial.snapshot.incidents[0]]])},initial.history,at);
 assert.equal(gap.snapshot.priorIncidents.length,1);
 assert.equal(gap.snapshot.priorIncidents[0].dispatchAbsentSince,undefined);
 const first=await read([],[],[],{at:at+60000,history:gap.history});
 assert.equal(first.snapshot.priorIncidents.length,1);
 assert.equal(first.snapshot.priorIncidents[0].reconciliationState,'awaiting-second-dispatch-check');
 assert.equal(first.snapshot.priorIncidents[0].dispatchAbsentSince,new Date(at+60000).toISOString());
 const repeated=await read([],[],[],{at:at+60000,history:first.history});
 assert.equal(repeated.snapshot.priorIncidents.length,1);
 const second=await read([],[],[],{at:at+120000,history:repeated.history});
 assert.equal(second.snapshot.priorIncidents.length,0);
});

test('statewide QuickMap verified INFSP, LAFSP, BCFSP and OCFSP tickets do not prevent scoped dispatch reconciliation or create active incidents',async()=>{
 const other={...unrelated,id:'270101INFSP0007'};
 const others=[other,{...other,id:'270101INFSP0006'},{...other,id:'270101LAFSP0001',location:'I110 N / Pacific Coast Hwy Ofr'},{...other,id:'270102BCFSP0001',location:'I80 E / Truckee'},{...other,id:'270102OCFSP0001',location:'I80 E / Truckee'}];
 const listing=parseQuickMapIncidents(kmlPage(others),now);
 assert.equal(listing.status,'complete');assert.equal(listing.listed,6);assert.equal(listing.rejected,0);assert.ok(others.every(x=>listing.rows.get(x.id)?.id===x.id));
 // Do not silently accept unreviewed longer prefixes or duplicate tickets.
 const unknown=parseQuickMapIncidents(kmlPage([{...other,id:'270101ABCDEF0007'}]),now);assert.equal(unknown.status,'partial');assert.equal(unknown.listed,2);assert.equal(unknown.rejected,1);
 const duplicate=parseQuickMapIncidents(kmlPage([other,other]),now);assert.equal(duplicate.status,'partial');assert.equal(duplicate.listed,3);assert.equal(duplicate.rejected,2);
 const initial=await read([A],[A],[A,...others]);
 const first=await read([],[],others,{at:now+60000,history:initial.history});
 assert.equal(first.snapshot.quickMapCheck.state,'complete');assert.equal(first.snapshot.quickMapCheck.listed,6);assert.equal(first.snapshot.quickMapCheck.rejected,0);
 assert.equal(first.snapshot.incidents.length,0);assert.equal(first.snapshot.quickMapCandidates.length,0);
 assert.equal(first.snapshot.priorIncidents[0].reconciliationState,'awaiting-second-dispatch-check');
 const second=await read([],[],others,{at:now+120000,history:first.history});
 assert.equal(second.snapshot.priorIncidents.length,0);
 assert.equal(second.snapshot.incidents.length,0);
});

test('actual Jan 1 QuickMap landmark revision preserves the exact prior ticket header, not a new route fact',async()=>{
 const prior={...A,id:'270101TK0109',type:'1125-Traffic Hazard',location:'0 I80 E'};
 const updated={...prior,location:'EB JWO BLUE CANYON'};
 const initial=await read([prior],[prior],[prior]);
 const changed=await read([],[],[updated],{at:now+60000,history:initial.history});
 assert.deepEqual(changed.snapshot.incidents,[]);
 const item=changed.snapshot.priorIncidents[0];
 assert.equal(item.road,'80');assert.equal(item.direction,'EB');assert.equal(item.location,'0 I80 E');
 assert.equal(item.reconciliationState,'quickmap-disputed');
 assert.deepEqual(item.quickMapDifferences,{fields:['location'],routeOrDirectionUnidentified:true});
 assert.deepEqual(item.quickMapReport,{id:prior.id,checkedAt:new Date(now+60000).toISOString(),reportedAt:initial.snapshot.incidents[0].reportedAt,location:updated.location,type:updated.type,state:'disputed'});
 const u=page({now:new Date(now+60000).toISOString()});await u.settle();u.run('renderChp('+JSON.stringify(changed.snapshot)+')');
 const h=u.elements.get('mountainIncidents').innerHTML;
 assert.match(h,/status unknown.*I-80.*Eastbound.*Traffic hazard/is);
 assert.match(h,/Caltrans QuickMap.*same ticket ID; details differ.*EB JWO BLUE CANYON.*incident time.*Not a confirmed current CHP route report or reopening/s);
 assert.match(h,/https:\/\/quickmap\.dot\.ca\.gov\//);
 assert.match(h,/Different location/);assert.match(h,/road or direction not explicitly identified/);
 assert.doesNotMatch(h,/No matching incidents|PRIVATE DISPATCH NOTES|Find nearby cameras/);
 const stale=await read([],[],[updated],{at:now+120000,history:changed.history,stale:true});
 assert.equal(stale.snapshot.priorIncidents[0].quickMapReport.checkedAt,item.quickMapReport.checkedAt);
});

test('landmark-only CHP ticket remains listed; scope filtering cannot count it as a first or second absence',async()=>{
 const initial=await read([A],[A],[A]);
 const first=await read([],[],[],{at:now+60000,history:initial.history});
 assert.equal(first.snapshot.priorIncidents[0].reconciliationState,'awaiting-second-dispatch-check');
 const landmark={...A,location:'EB JWO BLUE CANYON'};
 const changed=await read([landmark],[landmark],[],{at:now+120000,history:first.history});
 assert.deepEqual(changed.snapshot.incidents,[]);
 const item=changed.snapshot.priorIncidents[0];
 assert.equal(item.reconciliationState,'dispatch-ticket-scope-unverified');
 assert.equal(item.dispatchAbsentSince,undefined);assert.equal(item.missingSince,undefined);assert.equal(item.dispatchAbsenceReceipts,undefined);
 assert.equal(item.quickMapReport,undefined);
 assert.deepEqual(item.dispatchScopeReceipt.presentations,[{center:'TKCC',presentation:'CHP mobile'},{center:'TKCC',presentation:'CHP dispatch XML'}]);
 assert.equal(changed.snapshot.dispatchTicketInventory,undefined);
 assert.ok(changed.snapshot.coverage.every(c=>!Object.hasOwn(c,'ticketIds')));
 assert.doesNotMatch(JSON.stringify(changed.snapshot),new RegExp(unrelated.id));
 const u=page({now:new Date(now+120000).toISOString()});await u.settle();u.run('renderChp('+JSON.stringify(changed.snapshot)+')');
 const h=u.elements.get('mountainIncidents').innerHTML;
 assert.match(h,/CHP last listed ticket 270101TK0081.*route\/location scope unverified/s);
 assert.doesNotMatch(h,/Missing from the scoped CHP listing|No matching incidents/);
 const gone1=await read([],[],[],{at:now+180000,history:changed.history});
 assert.equal(gone1.snapshot.priorIncidents[0].reconciliationState,'awaiting-second-dispatch-check');
 assert.equal(gone1.snapshot.priorIncidents[0].dispatchScopeReceipt,undefined);
 const gone2=await read([],[],[],{at:now+240000,history:gone1.history});
 assert.deepEqual(gone2.snapshot.priorIncidents,[]);
});

test('cached source publications never count as a second CHP absence; newer clock in same source required',async()=>{
 const initial=await read([A],[A],[A],{modified:now});
 const first=await read([],[],[],{at:now+60000,history:initial.history,modified:now+60000});
 assert.equal(first.snapshot.priorIncidents[0].reconciliationState,'awaiting-second-dispatch-check');
 const cached=await read([],[],[],{at:now+120000,history:first.history,modified:now+60000});
 assert.equal(cached.snapshot.priorIncidents[0].reconciliationState,'awaiting-new-dispatch-receipt');
 assert.deepEqual(cached.snapshot.priorIncidents[0].dispatchAbsenceReceipts,first.snapshot.priorIncidents[0].dispatchAbsenceReceipts);
 const older=await read([],[],[],{at:now+180000,history:cached.history,modified:now+30000});
 assert.equal(older.snapshot.priorIncidents[0].reconciliationState,'awaiting-new-dispatch-receipt');
 const fresh=await read([],[],[],{at:now+240000,history:older.history,modified:now+240000});
 assert.equal(fresh.snapshot.priorIncidents.length,0);
 // A legacy absence timestamp cannot serve as a publication receipt.
 const legacy=first.history.map(i=>{const {dispatchAbsenceReceipts,...rest}=i;return rest});
 const migrated=await read([],[],[],{at:now+240000,history:legacy,modified:now+240000});
 assert.equal(migrated.snapshot.priorIncidents.length,1);
});
test('a cached HTTP Date without Last-Modified cannot establish disappearance, and a source change needs its own baseline',async()=>{
 const initial=await read([A],[A],[A]);
 const cached=await read([],[],[],{at:now+60000,history:initial.history,mobileAge:30,xmlAge:30});
 assert.equal(cached.snapshot.priorIncidents[0].dispatchAbsenceReceipts,undefined);
 assert.equal(cached.snapshot.priorIncidents[0].reconciliationState,'awaiting-new-dispatch-receipt');
 const mobile=await read([],[],[],{at:now+120000,history:cached.history,xmlAge:30});
 assert.deepEqual(Object.keys(mobile.snapshot.priorIncidents[0].dispatchAbsenceReceipts),['mobile:responseDate']);
 const xml=await read([],[],[],{at:now+180000,history:mobile.history,mobileAge:30});
 assert.equal(xml.snapshot.priorIncidents[0].reconciliationState,'awaiting-second-dispatch-check');
 assert.deepEqual(Object.keys(xml.snapshot.priorIncidents[0].dispatchAbsenceReceipts).sort(),['mobile:responseDate','xml:responseDate']);
 const next=await read([],[],[],{at:now+240000,history:xml.history,mobileAge:30});
 assert.equal(next.snapshot.priorIncidents.length,0);
});

test('contradictory duplicate CHP ticket headers cannot be resolved by row order or a clean second presentation',async()=>{
 const prior=await read([A,B],[A,B],[A,B]), changed={...A,location:'US50 W / Echo Summit'};
 for(const [mobileRows,xmlRows] of [[[A,changed,B],[A,B]],[[changed,A,B],[A,B]],[[A,B],[A,changed,B]],[[A,B],[changed,A,B]]]){
  const next=await read(mobileRows,xmlRows,[A,B],{at:now+60000,history:prior.history});
  assert.deepEqual(next.snapshot.incidents.map(i=>i.id),[B.id]);
  const center=next.snapshot.coverage.find(c=>c.center==='TKCC');
  assert.equal(center.status,'partial');assert.equal(center.count,1);
  assert.match(center.reason,/Conflicting duplicate/);
  assert.equal(next.snapshot.priorIncidents[0].id,A.id);
  assert.equal(next.snapshot.priorIncidents[0].reconciliationState,'dispatch-ticket-scope-unverified');
  assert.equal(next.snapshot.priorIncidents[0].dispatchAbsentSince,undefined);
  assert.doesNotMatch(JSON.stringify(next.snapshot),/disputedTicketIds|dispatchTicketInventory|PRIVATE DISPATCH NOTES/);
 }
});

test('identical repeated mobile links still describe one ticket; missing XML location is not complete coverage',async()=>{
 const same=await read([A,A],[A],[A]);assert.equal(same.snapshot.coverage[0].status,'ok');
 assert.equal(same.snapshot.incidents.length,1);
 // The scoped XML parser must independently identify uncertainty even with no known route.
 const {parseChpDispatch}=await import('../worker/chp.js');
 const result=parseChpDispatch(xmlPage([A]).replace('<Location>"I80 E / Donner Summit"</Location>',''),now);
 assert.equal(result[0].status,'partial'); assert.deepEqual(result[0].rows,[]);
});

test('the same CHP ticket positively listed with an unverified alternate road scope cannot certify lane impact or two/three matching presentations',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const alternate={...A,location:'I80 E / Sattley',detail:'#2 LN BLOCKED'};
 const baseline=await read([A],[A],[A]);
 const changed=await read([A],[alternate],[A]);
 const i=changed.snapshot.incidents[0];
 assert.equal(changed.snapshot.incidents.length,1);assert.equal(i.id,A.id);assert.equal(i.location,A.location);
 assert.equal(i.sourceAgreement,'scope-unverified');assert.equal(i.detail,undefined);assert.equal(i.point,undefined);
 assert.deepEqual(i.sourceReports.map(r=>[r.presentation,r.state]),[['CHP mobile','matched'],['CHP dispatch XML','scope-unverified'],['Caltrans QuickMap','matched']]);
 const scoped=i.sourceReports.find(r=>r.state==='scope-unverified');assert.equal(scoped.location,null);assert.equal(scoped.type,null);assert.equal(scoped.reportedAt,null);
 assert.doesNotMatch(JSON.stringify(changed.snapshot),/Sattley|#2 LN BLOCKED/);
 const center=changed.snapshot.coverage.find(c=>c.center==='TKCC');
 assert.equal(center.status,'partial');assert.deepEqual(center.ticketScopeUnverified,[A.id]);assert.equal(changed.snapshot.partial,true);
 const h=page({now:new Date(now).toISOString()});await h.settle();h.run('renderChp('+JSON.stringify(changed.snapshot)+')');
 const html=h.elements.get('mountainIncidents').innerHTML;
 assert.match(html,/current road scope and impact unverified/);assert.match(html,/same ticket ID; road scope unverified/);assert.doesNotMatch(html,/Sattley|Find nearby cameras|Lane 2 reported blocked/);
 const fetchedAt=new Date(now).toISOString(),bulletins=[{id:'80',source:'https://roads.dot.ca.gov/',status:'clear',report:'No traffic restrictions are reported.',fetchedAt}],checkpoints={retrievedAt:fetchedAt,points:[]};
 const before=roadSnapshot(bulletins,checkpoints,baseline.snapshot).roads[0],after=roadSnapshot(bulletins,checkpoints,changed.snapshot).roads[0];
 assert.match(after.report,/reported location; road scope and impact unverified/);assert.equal(after.status,'advisory');assert.equal(after.evidence.chpCovered,false);
 assert.equal(coverageOnly(before,after),true,'source uncertainty-only change is not a new physical incident');
 assert.equal(h.run('coverageOnly('+JSON.stringify(before)+','+JSON.stringify(after)+')'),true);
 assert.equal(coverageOnly(before,{...after,report:after.report.replace('Donner Summit','Kingvale')}),false,'a real reported landmark change is not stripped');
 // Either source can be the one that does not establish a scoped header.
 const inverse=await read([alternate],[{...A,detail:'#2 LN BLOCKED'}],[A]);
 assert.equal(inverse.snapshot.incidents[0].sourceAgreement,'scope-unverified');assert.equal(inverse.snapshot.incidents[0].detail,undefined);
 assert.equal(inverse.snapshot.incidents[0].sourceReports[0].state,'scope-unverified');
 // A later complete matching scoped read is not permanently quarantined.
 const recovered=await read([A],[{...A,detail:'#2 LN BLOCKED'}],[A]);
 assert.equal(recovered.snapshot.incidents[0].sourceAgreement,'three-presentations');assert.equal(recovered.snapshot.incidents[0].detail.summary,'Lane 2 reported blocked');
});


test('unfamiliar FSP requires a unique exact matching dispatch Log and never changes Tahoe scope',async()=>{
 const future={...A,id:'270101ZZFSP0001'},other={...future,id:'270101ZZFSP0002'},log=xmlRow(future);
 const roster=(body=log,center='ZZCC')=>xmlPage([]).replace('</State>','<Center ID="CHP"><Dispatch ID="'+center+'">'+body+'</Dispatch></Center></State>');
 const check=source=>parseQuickMapIncidents(kmlPage([future]),now,corroboratedQuickMapFspIds(source));
 assert.equal(check(roster()).status,'complete');
 assert.equal(check(roster()).rejected,0);
 assert.equal(check(roster(xmlRow(other))).rejected,1);
 assert.equal(check(roster(log,'OCCC')).rejected,1);
 assert.equal(check(roster(log+log)).rejected,1);
 assert.equal(check(roster().replace('</Log>','')).rejected,1);
 assert.equal(check(roster().replace(log,'<!--'+log+'-->')).rejected,1);
 assert.equal(check(roster().replace(log,'<![CDATA['+log+']]>')).rejected,1);
 assert.equal(check(roster().replace('</Center>','<Dispatch ID="ZZCC">'+log+'</Dispatch></Center>')).rejected,1);
 assert.equal(check(null).rejected,1);
 const ambiguous=kmlPage([future]).replace('CHP Incident '+future.id,'CHP Incident '+future.id+' CHP Incident '+other.id);
 assert.equal(parseQuickMapIncidents(ambiguous,now,corroboratedQuickMapFspIds(roster())).rejected,1);
 for(const stale of [false,true]){
  const calls=[];
  const result=await fetchChpIncidents(async url=>{
   calls.push(url);
   const headers={Date:new Date(stale&&url===xml?now-901000:now).toUTCString()};
   if(url===xml)return new Response(roster(),{headers});
   if(url===qm)return new Response(kmlPage([future]),{headers});
   const center=new URL(url).searchParams.get('DispatchId');return new Response(mobilePage(center,[]),{headers});
  },now,true,true,{reconcileSources:true});
  assert.equal(result.quickMapCheck.rejected,stale?1:0);
  assert.equal(result.quickMapCheck.state,stale?'partial':'complete');
  assert.equal(calls.filter(url=>url===xml).length,1);
  assert.equal(calls.filter(url=>url===qm).length,1);
  const {snapshot}=reconcileChpHistory(result,[],now);
  assert.equal(snapshot.incidents.length,0);assert.equal(snapshot.quickMapCandidates.length,0);
  assert.doesNotMatch(JSON.stringify(snapshot),/270101ZZFSP0001|PRIVATE DISPATCH NOTES/);
 }
});
