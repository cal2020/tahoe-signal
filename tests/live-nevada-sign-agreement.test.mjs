import test from 'node:test';
import assert from 'node:assert/strict';
import {compareNevadaSigns} from '../scripts/live-nevada-sign-agreement.mjs';
const now=Date.parse('2026-12-31T22:40:00Z'),at='2026-12-31T22:38:00.000Z';
const routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580'];
const fernley={DT_RowId:70560,area:'Lyon',status:'Ok',name:'I-80 WB MM0.7 (near Fernley)',direction:'Westbound',lastUpdated:'12/31/26, 2:38 PM',message:'I-80 CLOSED TO ALL TRAFFIC AT STATE LINE EXIT 1'};
const kingsbury={DT_RowId:70567,area:'Douglas',status:'Ok',name:'SR-207 (Kingsbury Grade) WB DO11.0 (near Mottsville)',direction:'Northbound',lastUpdated:fernley.lastUpdated,message:'CHAINS OR 4WD W/ SNOW TIRES REQ',message2:'LARGE TRUCKS NOT ADVISED'};
const source=()=>Object.fromEntries(routes.map(r=>[r,{rows:r==='I-80'?[fernley,{...fernley,DT_RowId:70557,name:'I-80 EB MM21.0 (near Lockwood)',direction:'Eastbound',message:'WINTER DRIVING CONDITIONS REDUCE SPEED'}]:r==='SR-207'?[kingsbury]:[]}]));
const app=()=>({retrievedAt:new Date(now).toISOString(),groups:routes.map(route=>({route,signs:{unavailable:false,sourceHost:'www.nvroads.com',attempts:1,recovered:false,rows:route==='I-80'?[{id:'70560',place:fernley.name,direction:fernley.direction,observedAt:at,phases:[fernley.message]}]:route==='SR-207'?[{id:'70567',place:kingsbury.name,direction:kingsbury.direction,observedAt:at,phases:[kingsbury.message,kingsbury.message2],directionConflict:true,postedDirection:'Westbound'}]:[]}}))});
test('independent sign inventory detects precise westward warning, scope, conflict and verified empty list',()=>{
 const result=compareNevadaSigns(source(),app(),now);assert.equal(result.status,'nevada-sign-listing-agreement-verified');assert.equal(result.matched,2);assert.equal(result.groups['SR-28'].listed,0);assert.equal(result.groups['SR-207'].directionConflicts,1);
});
test('independent source fails omitted signs, inaccurate directions, phases or clocks independently',()=>{
 for(const mutation of [a=>a.groups[0].signs.rows=[],a=>delete a.groups[3].signs.rows[0].directionConflict,a=>a.groups[3].signs.rows[0].phases.reverse(),a=>a.groups[0].signs.rows[0].observedAt='2026-12-31T22:37:00.000Z',a=>a.groups[4].signs.unavailable=true]){
  const a=app();mutation(a);assert.equal(compareNevadaSigns(source(),a,now).status,'nevada-sign-listing-incomplete');
 }
});

test('independent comparison catches the omitted Clearview cross-posted westbound closure message',()=>{
 const r={DT_RowId:70544,area:'Carson City',status:'Ok',name:'I-580 SB MM1.7 (N of Clearview)',direction:'Southbound',lastUpdated:fernley.lastUpdated,message:'US-50 WB CLOSED USE ALT ROUTE'};
 const s=source(),a=app();s['US-50'].rows.push(r);
 assert.equal(compareNevadaSigns(s,a,now).status,'nevada-sign-listing-incomplete');
 a.groups[1].signs.rows.push({id:'70544',place:r.name,direction:r.direction,observedAt:at,phases:[r.message]});
 assert.equal(compareNevadaSigns(s,a,now).status,'nevada-sign-listing-agreement-verified');
});
