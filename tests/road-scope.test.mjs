import test from 'node:test';
import assert from 'node:assert/strict';
import {scopedRoadReport} from '../worker/road-scope.js';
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
