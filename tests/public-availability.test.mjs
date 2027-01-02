import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const html=readFileSync('app.html','utf8');
const line=start=>html.split('\n').find(line=>line.startsWith(start));

test('unavailable export opens an explanation without a file or a sending request',()=>{
 const dialogs=[];
 const context=vm.createContext({state:{historyAvailable:false},modal:(title,body)=>dialogs.push({title,body}),fetch(){throw Error('Must not send or request history')},Blob(){throw Error('Must not create a file')},document:{createElement(){throw Error('Must not download')}}});
 vm.runInContext([line('function historyCSVRows('),line('function historyCSVText('),line('function exportCSV()')].join('\n'),context);vm.runInContext('exportCSV()',context);
 assert.equal(dialogs.length,1);assert.equal(dialogs[0].title,'History export unavailable');assert.match(dialogs[0].body,/No file was downloaded/);assert.match(dialogs[0].body,/href="\/roads"/);
});

test('export remains an interactive explanation while history is unavailable or loading',()=>{
 for(const available of [undefined,false,true]){
  const button={disabled:true,textContent:''},nodes=new Map();
  const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'all',textContent:'',innerHTML:''});return nodes.get(id)};
  const context=vm.createContext({state:{historyAvailable:available,historyFilter:'all'},tsq:node,tsqa:()=>[button],getEvents:()=>[],eventMarkup:()=>''});
  vm.runInContext(line('function renderHistory()'),context);vm.runInContext('renderHistory()',context);
  assert.equal(button.disabled,false);assert.equal(button.textContent,available===true?'Export CSV':'About history export');
 }
});

test('available export downloads the actual filtered recorded data as escaped CSV',async()=>{
 let file,clicks=0;const notices=[];
 const context=vm.createContext({state:{historyAvailable:true,historyFilter:'80'},tsq:()=>({value:'all'}),getEvents:()=>[{id:'80',time:'2026-12-06T06:00:00Z',from:'clear',to:'chains',text:'Chains, "required"'},{id:'50',time:'2026-12-06T06:00:00Z',to:'clear',text:'Other highway'}],resortLabel:id=>'Highway '+id,Blob,URL:{createObjectURL:b=>{file=b;return 'blob:test'},revokeObjectURL(){}},document:{createElement:()=>({click(){clicks++}})},setTimeout(){},toast:value=>notices.push(value)});
 vm.runInContext([line('function historyCSVRows('),line('function historyCSVText('),line('function exportCSV()')].join('\n'),context);vm.runInContext('exportCSV()',context);
 assert.equal(clicks,1);const csv=await file.text();assert.match(csv,/"Highway 80"/);assert.match(csv,/"Chains, ""required"""/);assert.doesNotMatch(csv,/Other highway/);assert.match(csv,/"event_id","event_kind","source_url","previous_observed_at","scope_id"/);assert.deepEqual(notices,['Activity log exported as CSV']);
});

test('the public history action refreshes live reads while background recording stays owner-only',()=>{
 const history=html.slice(html.indexOf('<section class="view" id="view-history">'),html.indexOf('<section class="view" id="view-alerts">'));
 assert.match(history,/<button[^>]*data-action="refresh"[^>]*>Refresh live reports<\/button>/);
 assert.match(history,/<button[^>]*data-action="monitor"[^>]*hidden[^>]*disabled[^>]*>Record a background check<\/button>/);
 assert.doesNotMatch(history,/<button[^>]*data-action="export"[^>]*disabled/);
});
