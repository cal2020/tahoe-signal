import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
const now='2026-12-30T18:00:00Z';
const make=(road,direction,location,scope='mountain')=>({id:'261230SA'+road+direction,road,direction,location,scope,reportedAt:now,type:'Traffic Hazard'});
const incidents=[
 make('80','EB','Outbound Donner'),
 make('80','WB','Return Applegate','return'),
 make('80','unknown','Direction unknown Truckee'),
 make('50','EB','Eastbound Echo Summit'),
 make('88','WB','Return Carson Spur'),
 make('267','NB','Northstar access')
];
const feed={retrievedAt:now,incidents,coverage:['TKCC','SACC','GGCC','STCC'].map(center=>({center,status:'ok'})),priorIncidents:[{...make('80','EB','Past Auburn'),lastSeenAt:now}]};
test('selected approach shows both directions, unknown direction and old incident on relevant corridors only',async()=>{
 const app=page({now});await app.settle();
 app.run("tripChoices.area='northstar';tripChoices.base='village';useTripOrigin('Vallejo');renderChp("+JSON.stringify(feed)+")");
 const get=()=>app.elements.get('returnIncidents').innerHTML;
 assert.match(get(),/Trip incidents · California/);
 assert.match(get(),/Selected approach: I-80 · SR-267/);
 assert.match(get(),/Both directions/);
 for(const name of ['Outbound Donner','Return Applegate','Direction unknown Truckee','Northstar access','Past Auburn'])assert.match(get(),new RegExp(name));
 assert.doesNotMatch(get(),/Eastbound Echo Summit|Return Carson Spur/);
 assert.match(get(),/not a calculated route/);
 app.run("tripChoices.area='heavenly';tripChoices.base='gondola';renderChpPanels(state.chp,true)");
 assert.match(get(),/Selected approach: US-50/);
 assert.match(get(),/Eastbound Echo Summit/);
 assert.doesNotMatch(get(),/Outbound Donner|Return Applegate/);
});
test('unknown approach retains monitored reports, not a falsely clear route; stale coverage never shows live incidents',async()=>{
 const app=page({now});await app.settle();
 app.run("tripChoices.area='northstar';tripChoices.base='village';useTripOrigin('Unknown Address');renderChp("+JSON.stringify(feed)+")");
 const get=()=>app.elements.get('returnIncidents').innerHTML;
 assert.match(get(),/All monitored California roads/);
 assert.match(get(),/Outbound Donner/);assert.match(get(),/Return Carson Spur/);
 app.run("renderChp(null)");
 assert.match(get(),/CHP feed unavailable or stale/);
 assert.doesNotMatch(get(),/No matching incidents in the available reports/);
 assert.match(get(),/previously reported incidents · status unknown/);
});
test('Reno approach separates western I-80 events and preserves unknown locations and western trips',async()=>{
 const app=page({now});await app.settle();
 const data={...feed,incidents:[...incidents,{...make('80','WB','Monte Vista Ave','return'),area:'Solano'},{...make('80','EB','El Camino Ave','return'),area:'North Sac'}]};
 app.run("tripChoices.area='northstar';tripChoices.base='village';useTripOrigin('Reno');renderChp("+JSON.stringify(data)+")");
 const get=()=>app.elements.get('returnIncidents').innerHTML;
 const [local,west]=get().split('<details data-refresh-anchor="western-chp">');
 assert.match(local,/Direction unknown Truckee/);assert.match(local,/Return Applegate/);assert.doesNotMatch(local,/Monte Vista Ave|El Camino Ave/);
 assert.match(west,/2 outside the eastern approach.*Monte Vista Ave.*El Camino Ave/);
 app.run("useTripOrigin('Vallejo');renderChpPanels(state.chp,true)");
 assert.doesNotMatch(get(),/outside the eastern approach/);assert.match(get(),/Monte Vista Ave/);
});
