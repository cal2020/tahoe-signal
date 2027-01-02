import test from 'node:test';
import assert from 'node:assert/strict';
import {scopedRoadReport,scopedReturnReport,routeStatus,roadChangeWords,pacificStamp,sameRoadReport} from '../worker/road-scope.js';
test('US-50 filters fog and retains mountain chains across wrapped lines',()=>{
 const r=scopedRoadReport('50','[IN THE SACRAMENTO VALLEY & THE LAKE TAHOE BASIN]\nChains are required on all vehicles except 4-wheel-drive vehicles with snow\ntires on all 4 wheels from Twin Bridges to Meyers (El Dorado Co)\nPlease research chain control locations as Caltrans is currently working to\nupdate chain control descriptions for consistency with quickmap.dot.ca.gov\nThere is a dense fog advisory in effect from the Jct of I 80\n/in West Sacramento/ to the Yolo/Sacramento Co line - Motorists are advised to\ndrive with caution');
 assert.equal(r.status,'chains');assert.match(r.report,/Twin Bridges to Meyers/);assert.doesNotMatch(r.report,/Sacramento|Yolo|fog|Please research/);
});
test('I-80 retains east and west mountain restrictions, removes far fog and misfiled SR89 segment',()=>{
 const r=scopedRoadReport('80','[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA]\n**For Westbound Traffic:\nWestbound traffic is being held at Truckee (Nevada Co) - Due to spinouts\nChains are required from 5 mi north of the Jct of US 50 to Bliss State Park\nChains are required from Truckee to 3.4 mi east of Gold Run (Placer Co)\n**For Eastbound Traffic:\nEastbound trucks are being screened at Applegate (Placer Co)\nChains are required from Baxter to Truckee\nThere is a dense fog advisory in effect from the Solano/Yolo Co Line to the Yolo/Sacramento Co line');
 assert.equal(r.status,'chains');assert.match(r.report,/Westbound Traffic/);assert.match(r.report,/Eastbound Traffic/);assert.match(r.report,/Applegate/);assert.doesNotMatch(r.report,/Bliss|Solano|Yolo|fog/);
});
test('SR89 excludes far north but retains Tahoe chain segments',()=>{
 const r=scopedRoadReport('89','[IN THE NORTHERN CALIFORNIA AREA]\nChains are required from Bliss State Park (El Dorado Co) to Olympic Valley (Placer Co)\nChains or snow tires are required from 12.2 mi north of Truckee to the Sierra/Plumas Co Line\nChains or snow tires are required from Graeagle to Canyon Dam (Plumas Co)\nChains are required from Alpine/El Dorado Co Line to the Jct of US 50');
 assert.equal(r.status,'chains');assert.match(r.report,/Olympic Valley/);assert.doesNotMatch(r.report,/Plumas|Graeagle/);
});
test('a report containing only outside notices is not a verified clear road',()=>{
 const r=scopedRoadReport('80','[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA]\nThere is a dense fog advisory in effect from Solano to Yolo');
 assert.equal(r.status,'advisory');assert.doesNotMatch(r.report,/Solano|Yolo/);assert.match(r.report,/Check the full official source/);
});
test('wrapped Sacramento connector closure stays scoped out and old archived fragment is quarantined',()=>{
 const notice='The westbound connector to southbound SR 99 /in Sacramento/ (Sacramento Co)\nis closed from 2300 hrs each night to 0500 hrs each morning Sunday thru Thursday thru 12/24/26 - Due to construction - Motorists are advised to use an alternate route';
 const chains='Chains are required on all vehicles except 4-wheel-drive vehicles with snow tires on all 4 wheels from Sly Park to Meyers (El Dorado Co)';
 for(const report of [notice+'\n'+chains,notice.split('\n')[1]+'\n'+chains]){
  const r=scopedRoadReport('50',report);
  assert.equal(r.status,'chains');assert.match(r.report,/Sly Park to Meyers/);assert.doesNotMatch(r.report,/2300 hrs|Sacramento|construction/);
 }
});

// Wording archived from the live Caltrans I-80 report on December 24, 2026.
const trucks='All westbound trucks are required to stop at the brake check area 0.5 mi west of Nyack (Placer Co) - To reduced the risk of brake fires';
const connector='The westbound connector to westbound SR 20 (Nevada Co) is closed - Due to a traffic collision - Motorists are advised to use an alternate route';
const oneLane='Westbound traffic is reduced to 1 lane at the Jct of SR 20 (Nevada Co) - Due to a traffic collision';
test('a closed connector or lane is a restriction, not a closed interstate',()=>{
 assert.equal(routeStatus([connector,oneLane,trucks].join('\n')),'advisory');assert.equal(routeStatus(connector),'advisory');assert.equal(routeStatus(oneLane),'advisory');
 assert.equal(routeStatus([connector,'Chains are required from Baxter to Truckee'].join('\n')),'chains');
});
test('a mainline closure stays urgent, including beside a connector closure',()=>{
 for(const line of ['Is closed from Colfax (Placer Co) to the Nevada State Line - Due to snow','Eastbound traffic is closed at Applegate (Placer Co)','The highway is closed at the connector to SR 20 (Nevada Co)','All lanes are closed at Truckee (Nevada Co)']){assert.equal(routeStatus(line),'closure',line);assert.equal(routeStatus(connector+'\n'+line),'closure',line)}
});
test('resolved notices do not keep a restriction alive',()=>{
 const reopened='The westbound connector to westbound SR 20 (Nevada Co) is reopened at 1108 hrs on 12/24/26',lane='Westbound traffic is no longer reduced to 1 lane at the Jct of SR 20 (Nevada Co) at 1108 hrs on 12/24/26';
 assert.equal(routeStatus(reopened+'\n'+lane),'report');assert.equal(routeStatus([reopened,lane,trucks].join('\n')),'advisory');
});
test('classification is per clause and an uncertain subject stays a closure',()=>{
 for(const [line,status] of [
  ['Westbound I 80 from the SR 89 ramps to Truckee is closed - Due to snow','closure'],
  ['Eastbound traffic from the SR 20 connector to Truckee is closed','closure'],
  ['The westbound connector to SR 20 is closed and westbound I 80 is closed at Nyack','closure'],
  ['US 50 is no longer closed at Meyers but is closed at Twin Bridges','closure'],
  ['The eastbound lanes are closed at Kingvale','closure'],
  ['Chains are no longer required at Baxter but chains are required from Kingvale to Truckee','chains'],
  ['The highway is reopened to one-way controlled traffic','advisory'],
  ['The eastbound off-ramp at Kingvale is closed','advisory'],
  ['The 2 right lanes are closed at Baxter','advisory']])assert.equal(routeStatus(line),status,line);
});
test('alert wording is readable and in Pacific time',()=>{
 assert.equal(roadChangeWords('clear','closure'),'closure reported (was no restrictions)');assert.equal(pacificStamp('2026-12-24T19:12:50.278Z'),'Dec 24, 2026, 11:12 AM PT');assert.equal(pacificStamp(null).includes('1970'),false);
});
test('a reopening time or an ended restriction does not hide a closure or chain control in the same notice',()=>{
 for(const [line,status] of [
  ['Is closed from Colfax (Placer Co) to the Nevada State Line - Due to snow - Expected to be reopened at 1800 hrs','closure'],
  ['Is closed from Kirkwood to the Carson Spur (Alpine Co) for avalanche control, to be reopened at 0700 hrs','closure'],
  ['Eastbound I 80 is closed at Applegate (Placer Co) - Westbound I 80 reopened at 1108 hrs','closure'],
  ['Is closed to all traffic at Echo Summit (El Dorado Co) - Trucks are no longer being held at Placerville','closure'],
  ['Closed to all traffic at Nyack (Placer Co) - Will be reopened after avalanche control','closure'],
  ['The highway is closed at Emerald Bay (El Dorado Co) until reopened by Caltrans','closure'],
  ['SR 89 past the ramp to SR 267 is closed','closure'],
  ['The westbound connector to SR 20 is closed, I 80 is closed at Nyack','closure'],
  ['Is reopened at 0900 hrs - Chains are required on all vehicles from Kingvale to Truckee','chains'],
  ['Chains are required from Kingvale to Truckee, no longer required west of Kingvale','chains'],
  ['Traffic is being held at Nyack - The westbound connector is no longer closed','advisory'],
  ['US 50 is no longer closed at Meyers','report'],
  ['I 80, closed from Colfax to Truckee, is reopened','report'],
  ['Chains are no longer required from Kingvale to Truckee','report']])assert.equal(routeStatus(line),status,line);
});

// Dec 31 pre-dawn Caltrans SR-89 bulletin replay. Identical duplicate
// Luther Pass notices should be displayed once; remote-only roads are not
// Tahoe/Truckee access. These are fixtures, not current road assertions.
test('SR89 excludes explicit north-only notices and retains a segment reaching Truckee',()=>{
 const south='Chains are required from Picketts Jct to 2.7 mi south of the Jct of US 50 (El Dorado Co)';
 const north='Chains are required from Truckee (Nevada Co) to 12.2 mi north of Truckee (Sierra Co)';
 const r=scopedRoadReport('89',['[IN THE NORTHERN CALIFORNIA AREA]',south,south,
  'Is closed northbound to all tractor-semitrailer combinations at Sierraville (Sierra Co) - Due to snow',
  'Chains or snow tires are required from 12.2 mi north of Truckee to Sierraville (Sierra Co)',
  north,'Is closed from Truckee to the Sierra/Plumas Co Line - Due to snow'].join('\n'));
 assert.equal(r.status,'closure');assert.equal(r.report.split(south).length-1,1);
 assert.match(r.report,/from Truckee \(Nevada Co\) to 12.2 mi north/);
 assert.match(r.report,/Is closed from Truckee to the Sierra\/Plumas Co Line/);
 assert.doesNotMatch(r.report,/Sierraville/);assert.equal(r.omitted,2);
});
// Official SR-89 bulletin, Jan 2 at 03:45 PT: the same Luther Pass range
// appeared under Central Sierra and Northern California headings. The
// fixture uses concise equivalent wording, not a current road assertion.
test('identical named physical range across regional headings appears once',()=>{
 const notice='Chains are required from Picketts Jct to US 50 near Luther Pass';
 const c='[IN THE CENTRAL CALIFORNIA AREA & SIERRA NEVADA]',n='[IN THE NORTHERN CALIFORNIA AREA]';
 const closure='Is closed from Emerald Bay to Bliss State Park - Due to snow';
 const r=scopedRoadReport('89',[c,notice,n,closure,notice].join('\n'));
 assert.equal(r.status,'closure');assert.equal(r.report.split(notice).length-1,1);
 assert.match(r.report,/Emerald Bay to Bliss State Park/);
 const directed=scopedRoadReport('89',[c,'**For Northbound Traffic:',notice,n,'**For Southbound Traffic:',notice].join('\n'));
 assert.equal(directed.report.split(notice).length-1,2);
 assert.match(directed.report,/Northbound Traffic/);assert.match(directed.report,/Southbound Traffic/);
 const generic='No traffic restrictions are reported for this area.';
 assert.equal(scopedRoadReport('89',[c,generic,n,generic].join('\n')).report.split(generic).length-1,2);
 const at='2027-01-02T12:00:00Z';
 assert.equal(sameRoadReport([notice,closure,notice].join('\n'),[notice,closure].join('\n'),at),true);
 assert.equal(sameRoadReport([notice,closure,notice].join('\n'),[notice].join('\n'),at),false);
 assert.equal(sameRoadReport(['**For Northbound Traffic:',notice,'**For Southbound Traffic:',notice].join('\n'),['**For Northbound Traffic:',notice].join('\n'),at),false);
 assert.equal(sameRoadReport([notice,notice].join('\n'),'Traction devices are required from Picketts Jct to US 50 near Luther Pass',at),false);
 assert.equal(sameRoadReport([generic,generic].join('\n'),generic,at),false);
});
test('identical notice text retains distinct directions',()=>{
 const notice='Chains are required from Truckee to Tahoe City';
 const r=scopedRoadReport('89',['[IN THE NORTHERN CALIFORNIA AREA]','**For Northbound Traffic:',notice,notice,'**For Southbound Traffic:',notice,notice].join('\n'));
 assert.equal(r.report.split(notice).length-1,2);
 assert.match(r.report,/Northbound Traffic/);assert.match(r.report,/Southbound Traffic/);
});

test('downstream duplicate notices are scoped and retained once per direction',()=>{
 const notice='There is a dense fog advisory from Davis to Vacaville';
 const r=scopedReturnReport('80',['**For Westbound Traffic:',notice,notice,'**For Eastbound Traffic:',notice,notice].join('\n'));
 assert.equal(r.report.split(notice).length-1,2);
 assert.match(r.report,/Westbound Traffic/);assert.match(r.report,/Eastbound Traffic/);
});
