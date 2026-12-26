import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync('app.html','utf8');
const helpers=html.slice(html.indexOf('function focusDistance('),html.indexOf('function mapAdvisoriesFor('));
const watch=html.slice(html.indexOf('function newerRegionalWatch('),html.indexOf('function mapAdvisoryMarkup('));
const {focusDistance,focusNearest,geoFocusedViewBox,activeMapAlerts,mapAlertWhat,newerRegionalWatch}=vm.runInNewContext(helpers+watch+'\n({focusDistance,focusNearest,geoFocusedViewBox,activeMapAlerts,mapAlertWhat,newerRegionalWatch})');
test('Focus ranks nearby resorts by actual straight-line distance and excludes invalid coordinates',()=>{
 const center={lat:38.94,lon:-119.98};
 const list=[{id:'northstar',lat:39.274,lon:-120.121},{id:'heavenly',lat:38.929,lon:-119.96},{id:'invalid',lat:null,lon:-120},{id:'kirkwood',lat:38.685,lon:-120.065}];
 assert.equal(focusNearest(list,center)[0].id,'heavenly');
 assert.equal(focusDistance(center,center),0);
 assert.equal(focusNearest(list,center,3).length,1);
 assert.equal(focusDistance(center,list[2]),Infinity);
});
test('Focused map remains inside bounds even near an edge',()=>{
 for(const point of [{x:0,y:0},{x:680,y:620},{x:340,y:310}]){
  const [x,y,w,h]=geoFocusedViewBox(2,point);
  assert.ok(x>=0&&y>=0&&x+w<=680&&y+h<=620);
 }
});
const now=Date.parse('2026-12-22T22:30:00Z');
const window={start:'2026-12-23T00:00:00Z',end:'2026-12-26T00:00:00Z'};
const alert={id:'a',event:'Winter Storm Watch',sent:'2026-12-22T19:07:00Z',onset:'2026-12-25T00:00:00Z',ends:'2026-12-26T00:00:00Z',description:'* WHAT...Snow possible.\n* WHERE...Tahoe'};
test('Newer overlapping watch is marked only for its office and forecast window, without changing forecast totals',()=>{
 const alerts=activeMapAlerts([{office:'REV',label:'Tahoe',alerts:[alert,alert]}],window,now);
 assert.equal(alerts.length,1);
 assert.equal(mapAlertWhat(alert),'Snow possible.');
 assert.equal(newerRegionalWatch({office:'REV',issuedAt:'2026-12-22T18:30:00Z'},window,alerts),true);
 assert.equal(newerRegionalWatch({office:'STO',issuedAt:'2026-12-22T18:30:00Z'},window,alerts),false);
 assert.equal(newerRegionalWatch({office:'REV',issuedAt:'2026-12-22T20:00:00Z'},window,alerts),false);
 assert.equal(activeMapAlerts([{office:'REV',alerts:[alert]}],{...window,end:'2026-12-24T00:00:00Z'},now).length,0);
});
test('Device location is explicitly requested, permission failure is usable, and GPS is not transmitted',()=>{
 const source=html.slice(html.indexOf('function requestLocalPosition('),html.indexOf('const mapStationLabels='));
 const status={},button={},geoMap={locRequest:0};let result;
 const ctx={geoMap,Date,homeLocationQuiet:()=>false,homeScreenApp:()=>false,noteHomeRefusal:()=>{},locationMessage:()=>{},locationRefusal:()=>({message:'Location permission was not granted.',help:''}),tsq:id=>id==='#localFocusStatus'?status:button,navigator:{geolocation:{getCurrentPosition:(yes,no)=>no({code:1})}},setLocalFocus:v=>result=v};
 const fn=vm.runInNewContext(source+'\nrequestLocalPosition',ctx);
 fn();assert.match(status.textContent,/permission was not granted/);assert.equal(button.disabled,false);
 geoMap.locRefused=false; // a fresh page
 ctx.navigator.geolocation.getCurrentPosition=yes=>yes({coords:{latitude:38.94,longitude:-119.98,accuracy:30},timestamp:now});
 fn();assert.equal(result.lat,38.94);assert.equal(result.lon,-119.98);assert.equal(result.accuracy,30);
 assert.doesNotMatch(source,/fetch\(|localStorage|sessionStorage|sendBeacon/);
 assert.match(html,/localUsePosition'\).onclick=requestLocalPosition/);
});

const focusSource=html.slice(html.indexOf('const GEO_BOUNDS='),html.indexOf('function activeMapAlerts('));
function locationHarness(){
 const areaStorage=new Map(),gpsStorage=new Map(),storage=map=>({getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)});
 const geoMap={focus:null};const ctx=vm.createContext({geoMap,localStorage:storage(areaStorage),sessionStorage:storage(gpsStorage),info:{80:{label:'I-80'},50:{label:'US-50'},89:{label:'SR-89'},88:{label:'SR-88'},267:{label:'SR-267'}},Date,Number,Math,Object,JSON,Array});
 vm.runInContext(focusSource,ctx);
 return {geoMap,areaStorage,gpsStorage,run:expr=>vm.runInContext(expr,ctx)};
}
test('App location ranks all six resorts and respects nearby access corridor order without filtering any out',()=>{
 const h=locationHarness();h.run("geoMap.focus=focusArea('northstar')");
 assert.equal(h.run('closestFocusMountain()'),'northstar');
 assert.equal(h.run('rankedFocusMountains().length'),6);
 assert.equal(h.run("focusMountainPairs([['heavenly',1],['northstar',2],['rose',3]])[0][0]"),'northstar');
 assert.equal(h.run("focusRoadOrder([{id:'50'},{id:'80'},{id:'267'},{id:'88'}])[0].id"),'267');
 assert.equal(h.run("focusEventMatch({id:'resort:northstar'})"),true);
 assert.equal(h.run("focusEventMatch({id:'50'})"),false);
 assert.equal(h.run("focusRoadOrder([{id:'50'},{id:'80'},{id:'267'},{id:'88'}]).length"),4);
 h.run("geoMap.focus={kind:'device',lat:37.8,lon:-122.4}");
 assert.equal(h.run('focusRouteIds().length'),0);
 assert.equal(h.run("focusCameraDistance({location:{latitude:39.2,longitude:-120}})"),Infinity);
});
test('App location persists named area only; precise GPS is tab-local, expires, and clears',()=>{
 const h=locationHarness();
 h.run("writeAppFocus(focusArea('south-lake'))");
 assert.equal(h.run('readAppFocus().id'),'south-lake');
 assert.equal(h.gpsStorage.size,0);
 h.run("writeAppFocus({kind:'device',lat:38.9416,lon:-119.9772,at:new Date().toISOString()})");
 assert.equal(h.run('readAppFocus().kind'),'device');
 const publicArea=JSON.parse(h.areaStorage.get('tahoeFocusArea'));assert.equal(publicArea.id,'south-lake');assert.equal(publicArea.fromDevice,true);assert.equal('lat' in publicArea,false);assert.equal('lon' in publicArea,false);
 h.run("writeAppFocus({kind:'device',lat:38.9416,lon:-119.9772,at:new Date(Date.now()-31*60000).toISOString()})");
 assert.equal(h.run('readAppFocus().kind'),'area');assert.equal(h.gpsStorage.size,0);
 h.run('writeAppFocus(null)');assert.equal(h.run('readAppFocus()'),null);assert.equal(h.areaStorage.size,0);
});
test('Location focus appears in shared header and every view, with only visual alert changes',()=>{
 for(const id of ['roads','mountains','lifts','cameras','history','alerts','sources'])assert.match(html,new RegExp('data-page-focus="'+id+'"'));
 assert.match(html,/id="globalLocationPicker"/);assert.match(html,/id="localUsePosition"/);
 assert.match(html,/id="locationDialog"/);
 assert.match(html,/Local|location/);
 const highlight=html.slice(html.indexOf('function highlightAlertChoices'),html.indexOf('function renderGlobalFocus'));
 assert.doesNotMatch(highlight,/\.checked\s*=|fetch\(|applyEmailFollow\(|save\(/);
});
