import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync('app.html','utf8').match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const tripSource=source.slice(source.indexOf('function trip()'),source.indexOf('function exportCSV()'));
const savedListSource=source.match(/^function savedList[^\n]+/m)[0];
const checklistHandler=source.slice(source.indexOf("document.addEventListener('change',e=>{if(e.target.dataset.checklist"),source.indexOf("\ntsq('#mapTab')"));
const roadHelpers=source.slice(source.indexOf('const bulletinClockPrefix='),source.indexOf('// Approximate town and resort base'))+'\n'+source.slice(source.indexOf('const roadRecordTimes='),source.indexOf('function roadStatusLabel('));
function harness(storedChecklist,checked=[]){
 let focused=null;const saved=[],handlers={},nodes={tripForm:{},origin:{value:'San Francisco, CA'},destination:{value:'0'},modalBody:{innerHTML:''},closeModal:{focus(){focused='closeModal'}}};
 const context=vm.createContext({supplementalState:{chains:{data:{retrievedAt:'now',points:[{route:'US-50',status:'R-0',recordTime:{}}]}}},mapFresh:()=>true,mapFreshTimestamp:()=>'now',resortReport:()=>'<section>Resort conditions unavailable</section>',modal(){},tsq:selector=>nodes[selector.slice(1)],tsqa:()=>checked.map(id=>({dataset:{checklist:id}})),document:{addEventListener:(event,fn)=>handlers[event]=fn},
  esc:value=>String(value??''),load:(key,fallback)=>{try{return JSON.parse(key==='checklist'?storedChecklist:null)??fallback}catch{return fallback}},save:(key,value)=>saved.push({key,value}),
  state:{roads:[{id:'50',status:'clear',report:'Official road report',source:'https://roads.dot.ca.gov/roadscell.php?roadnumber=50'}]},resorts:[{name:'Heavenly'},{name:'Kirkwood'},{name:'Palisades Tahoe'},{name:'Northstar'}],info:{'50':{label:'US-50'}},labels:{clear:'No restrictions'},encodeURIComponent});
 vm.runInContext(roadHelpers+savedListSource+'\n'+source.match(/^function roadStatusLabel[^\n]+/m)[0]+'\n'+source.match(/^function formatRoadReport[^\n]+/m)[0]+'\n'+tripSource+'\n'+checklistHandler,context);
 return {saved,handlers,focused:()=>focused,brief(){vm.runInContext('trip()',context);nodes.tripForm.onsubmit({preventDefault(){}});return nodes.modalBody.innerHTML}};
}
function checkedIds(html){return [...html.matchAll(/data-checklist="(\d+)" checked/g)].map(m=>Number(m[1]));}
for(const [label,stored] of [['legacy object','{}'],['scalar','7'],['null','null'],['invalid JSON','{broken']]){
 test('trip brief recovers from '+label+' checklist storage',()=>{const h=harness(stored),brief=h.brief();assert.match(brief,/YOUR TRIP BRIEF/);assert.match(brief,/Official road report/);assert.equal([...brief.matchAll(/data-checklist="/g)].length,4);assert.deepEqual(checkedIds(brief),[]);assert.equal(h.focused(),'closeModal','Replacing the form must keep keyboard focus inside the dialog')});
}
test('trip brief retains only valid numeric checklist identifiers',()=>{const h=harness('[0,3,-1,4,1.5,"1",{},null,3]');assert.deepEqual(checkedIds(h.brief()),[0,3]);assert.equal(h.focused(),'closeModal')});
test('checklist changes persist only unique valid checkbox identifiers',()=>{const h=harness('[]',['0','3','-1','4','1.5','abc','','01',' 1','3']);h.handlers.change({target:{dataset:{checklist:'0'}}});assert.equal(h.saved[0].key,'checklist');assert.deepEqual(JSON.parse(JSON.stringify(h.saved[0].value)),[0,3]);h.handlers.change({target:{dataset:{}}});assert.equal(h.saved.length,1)});
