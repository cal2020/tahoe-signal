// Runs the whole page script against made-up or recorded reports, at a chosen moment.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('app.html','utf8');
export const pageSource=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
export const accessBlock=pageSource.slice(pageSource.indexOf('const accessMaps='),pageSource.indexOf('const accessBases='));
export const plain=value=>JSON.parse(JSON.stringify(value));
export function clockAt(iso){const at={now:Date.parse(iso)};return {at,Date:class extends Date{constructor(...args){if(args.length)super(...args);else super(at.now)}static now(){return at.now}}}}
export function page({now='2026-12-24T18:00:00Z',lifts=null,forecast=null,roads=null,nevada=null,chains=null,stored={},session=new Map(),device={},navigation='navigate',posts=null,initialHidden=false,htmlDocument=html}={}){
 const moduleSource=htmlDocument.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];if(!moduleSource)throw Error('Page module missing');
 const scrolls=[],source=posts?moduleSource.replace('"__BLOG_POSTS__"',()=>JSON.stringify(posts)):moduleSource;
 const markup=htmlDocument.slice(0,htmlDocument.indexOf('<script type="module">')),storage=new Map(Object.entries(stored)),elements=new Map(),handlers={},clock=clockAt(now),feeds={lifts,forecast,roads,nevada,chains},shared=[],reloads=[];
 const make=id=>({id,textContent:'',innerHTML:'',value:({archiveRange:'night',eventKindFilter:'all',alertRoad:'80',alertKind:'any'})[id]||'',hidden:false,checked:false,disabled:false,style:{},dataset:{},handlers:{},classList:{add(){},remove(){},contains:()=>false,toggle(){}},setAttribute(){},addEventListener(type,fn){(this.handlers[type]||=[]).push(fn)},scrollIntoView(){},focus(){},closest:()=>null});
 for(const m of markup.matchAll(/\bid="([^"]+)"/g))elements.set(m[1],make(m[1]));
 const dialog=elements.get('locationDialog');
 dialog.open=false;
 dialog.showModal=()=>{dialog.open=true};
 dialog.close=()=>{dialog.open=false};
 const document={hidden:initialHidden,addEventListener(type,fn){(handlers[type]||=[]).push(fn)},querySelector:s=>s.startsWith('#')?elements.get(s.slice(1))||null:null,querySelectorAll:()=>[],createElement:()=>make('new')};
 const context=vm.createContext({document,window:{performance:{getEntriesByType:()=>[{type:navigation}]},history:{replaceState(){}},scrollY:0,scrollTo(to){scrolls.push(to)},addEventListener(){}},location:{hash:'#overview',reload(){reloads.push(clock.at.now)}},sessionStorage:{getItem:k=>session.get(k)??null,setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},navigator:{clipboard:{writeText:async text=>{shared.push(text)}},...device},
  fetch:async url=>url==='/api/lift-terrain'&&feeds.lifts?Response.json({reports:feeds.lifts,retrievedAt:new Date(clock.at.now).toISOString()}):url==='/api/mountain-forecast'&&feeds.forecast?Response.json(feeds.forecast):url==='/api/chain-points'&&feeds.chains?Response.json(feeds.chains):url==='/api/nevada-roads'&&feeds.nevada?Response.json(feeds.nevada):url==='/api/roads'&&feeds.roads?Response.json({roads:feeds.roads,retrievedAt:new Date(clock.at.now).toISOString()}):Response.json({},{status:503}),
  setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,Response,AbortSignal,URL,URLSearchParams,Blob,Intl,Date:clock.Date,JSON,Object,Array,Set,Map,Number,String,Math,encodeURIComponent});
 vm.runInContext("'use strict';"+source,context); // the page is a module, and modules are always strict
 const run=code=>vm.runInContext(code,context),settle=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate)};
 return {elements,storage,session,dispatch:type=>{for(const fn of handlers[type]||[])fn()},feeds,clock:clock.at,shared,reloads,scrolls,run,settle,at({hash,scrollY}){context.location.hash=hash;context.window.scrollY=scrollY},plan:()=>elements.get('dayPlanResults').innerHTML,card:()=>elements.get('liftAccess').innerHTML,
  words:()=>elements.get('dayPlanResults').innerHTML.replace(/<[^>]+>/g,' ').replace(/&#39;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim(),
  async open(area='heavenly'){await settle();run("navigate('lifts/"+area+"')");await settle()},
  press(dataset){const button={id:'',dataset,closest:selector=>selector==='button'||selector.startsWith('button,')?button:null,classList:{toggle(){},contains:()=>false},matches:()=>false};for(const fn of handlers.click||[])fn({target:button,preventDefault(){}})}};
}
// A Caltrans checkpoint report read at one moment, with no controls unless points are given.
export function checkpoints(now,points=['I-80','US-50','SR-88','SR-89','SR-267'].map(route=>({route,name:'Test',direction:'East',status:'R-0'}))){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now)).map(x=>[x.type,x.value]));
 const recordTime={recordDate:p.year+'-'+p.month+'-'+p.day,recordTime:p.hour+':'+p.minute+':'+p.second};
 return {districts:[{district:3,count:1},{district:10,count:1}],points:points.map(x=>({recordTime,...x})),retrievedAt:new Date(now).toISOString()};
}
// A lift report built from the page's own lodge map, every lift open unless said otherwise.
export const heavenly=(run,lifts,options)=>mountain(run,'heavenly',lifts,options);
export function mountain(run,id,lifts={},{minutesAgo=1,now,trails=[],closeTime=null}={}){
 const map=plain(run('accessMaps.'+(id==='alpine'?'palisades':id))),ids=[...new Set([...map.links.map(l=>l[2]).filter(id=>!Array.isArray(id)),...map.zones.flatMap(z=>z[3]?.lifts||[])])];
 return {id,source:'https://x.test',issuedAt:new Date(now-minutesAgo*60000).toISOString(),observedAt:new Date(now).toISOString(),lifts:ids.map(id=>({id,name:map.names[id]||id,area:'',status:lifts[id]||lifts['*']||'Open',openTime:null,closeTime})),terrain:{open:0,closed:0,unknown:0,total:trails.length,trails}};
}
