// Shared server forecast calculations mirror the inline planner; parity tests
// compare both implementations. No user location or real-time routing is used.
const stormMinute=60000;
const stormRoutes={
 'north':{groups:['valley','80'],pass:'80',label:'Tahoe City',legs:[['80','valley','east','west'],['80','north','east','west'],['89','north89','south','north']],names:['Vallejo','Fairfield','Vacaville','Davis','West Sacramento','Sacramento','Roseville','Auburn','Colfax','Donner Summit','Truckee','Tahoe City'],fractions:[0,.09,.14,.23,.30,.32,.40,.51,.60,.79,.83,1],coords:[[38.1041,-122.2566],[38.2494,-122.04],[38.3566,-121.9877],[38.5449,-121.7405],[38.5805,-121.5302],[38.5816,-121.4944],[38.7521,-121.288],[38.8966,-121.0769],[39.1007,-120.9533],[39.339,-120.3477],[39.3279,-120.1833],[39.1677,-120.1452]]},
 'kings':{groups:['valley','80'],pass:'80',label:'Kings Beach',legs:[['80','valley','east','west'],['80','north','east','west'],['267','north267','south','north']],names:['Vallejo','Fairfield','Vacaville','Davis','West Sacramento','Sacramento','Roseville','Auburn','Colfax','Donner Summit','Truckee','Kings Beach'],fractions:[0,.09,.14,.23,.30,.32,.40,.51,.60,.79,.83,1],coords:[[38.1041,-122.2566],[38.2494,-122.04],[38.3566,-121.9877],[38.5449,-121.7405],[38.5805,-121.5302],[38.5816,-121.4944],[38.7521,-121.288],[38.8966,-121.0769],[39.1007,-120.9533],[39.339,-120.3477],[39.3279,-120.1833],[39.2377,-120.0266]]},
 'south':{groups:['valley','50'],pass:'50',label:'South Lake Tahoe',legs:[['80','southValley','east','west'],['50','valley','east','west'],['50','south','east','west']],names:['Vallejo','Fairfield','Vacaville','Davis','West Sacramento','Sacramento','Placerville','Kyburz','Echo Summit','Meyers','South Lake Tahoe'],fractions:[0,.09,.15,.24,.32,.34,.56,.73,.87,.92,1],coords:[[38.1041,-122.2566],[38.2494,-122.04],[38.3566,-121.9877],[38.5449,-121.7405],[38.5805,-121.5302],[38.5816,-121.4944],[38.7296,-120.7985],[38.7749,-120.2977],[38.8132,-120.0299],[38.8535,-120.0124],[38.9399,-119.9772]]},
 '80':{groups:['valley','80'],pass:'80',label:'Reno',legs:[['80','valley','east','west'],['80','reno','east','west']],nv:'I-80',names:['Vallejo','Fairfield','Vacaville','Davis','Sacramento','Roseville','Auburn','Colfax','Donner Summit','Truckee','Reno'],fractions:[0,.09,.14,.23,.31,.40,.51,.60,.79,.83,1],coords:[[38.1041,-122.2566],[38.2494,-122.04],[38.3566,-121.9877],[38.5449,-121.7405],[38.5816,-121.4944],[38.7521,-121.288],[38.8966,-121.0769],[39.1007,-120.9533],[39.339,-120.3477],[39.3279,-120.1833],[39.5296,-119.8138]]},
 '50':{groups:['valley','50'],pass:'50',label:'Carson City',legs:[['80','southValley','east','west'],['50','valley','east','west'],['50','carson','east','west']],nv:'US-50',names:['Vallejo','Fairfield','Vacaville','Davis','Sacramento','Placerville','Kyburz','Echo Summit','Meyers','South Lake Tahoe','Carson City'],fractions:[0,.08,.13,.21,.29,.49,.63,.76,.80,.85,1],coords:[[38.1041,-122.2566],[38.2494,-122.04],[38.3566,-121.9877],[38.5449,-121.7405],[38.5816,-121.4944],[38.7296,-120.7985],[38.7749,-120.2977],[38.8132,-120.0299],[38.8535,-120.0124],[38.9399,-119.9772],[39.1638,-119.7674]]}
};
// The route catalog is a fixed reference network, independent of incident status.
// Each edge owns its official road, travel direction and evidence corridor.
// Distances/time weights are schematic only; the user supplies total drive time.
const stormSummitNames=['Donner Summit','Echo Summit','Mt. Rose Highway summit','Daggett Pass','Luther Pass'];
const stormRouteLocations=Object.fromEntries(Object.values(stormRoutes).flatMap(r=>r.names.map((name,i)=>[name,{coords:r.coords[i],group:name==='Donner Summit'||name==='Echo Summit'?'passes':r.groups[0]==='valley'&&stormRoutes.north.names.slice(0,6).includes(name)?'valley':r.pass}])));
Object.assign(stormRouteLocations,{
 // SR-89 at Olympic Valley: Caltrans checkpoint 3-PLA-89-13.52-S-226, not the resort lodge.
 'Olympic Valley':{coords:[39.20212,-120.20086],group:'lake'},
 'Emerald Bay':{coords:[38.9541,-120.1104],group:'lake'},
 'Crystal Bay':{coords:[39.2269,-120.0022],group:'lake'},
 'Incline Village':{coords:[39.2510,-119.9729],group:'lake'},
 'Spooner Junction':{coords:[39.1050,-119.9030],group:'lake'},
 'Washoe Valley':{coords:[39.2500,-119.7980],group:'lake'},
 // Fixed weather references, not the precise junction or parking lot.
 // NDOT RWIS station IDs 46, 44 and 227; resort base forecast reference.
 'South Reno':{coords:[39.44975,-119.77658],group:'rose'},
 'SR-431 Bulls Eye':{coords:[39.33788,-119.86161],group:'rose'},
 'Mt. Rose ski area':{coords:[39.328,-119.885],group:'rose'},
 'Mt. Rose Highway summit':{coords:[39.31163,-119.89983],group:'rose'},
 // Official NDOT route geometry / RWIS reference and Caltrans checkpoint or roadside references.
 // These are forecast sample locations, not surveyed road heights or point-condition receipts.
 'Kingsbury Grade (US-50)':{coords:[38.967689,-119.936352],group:'kingsbury'},
 'Daggett Pass':{coords:[38.976522,-119.888738],group:'kingsbury'},
 'SR-207 Kingsbury':{coords:[38.9608,-119.846901],group:'kingsbury'},
 'Kingsbury Grade (SR-206)':{coords:[38.928562,-119.839054],group:'kingsbury'},
 'Luther Pass':{coords:[38.7871,-119.9428],group:'approach88'},
 'Picketts Junction':{coords:[38.7794,-119.9191],group:'approach88'},
 'Woodfords':{coords:[38.773676,-119.827173],group:'approach88'},
 'SR-88 state line':{coords:[38.847162,-119.779019],group:'approach88'},
 'Minden (US-395)':{coords:[38.961072,-119.778603],group:'approach88'}
});
// [route, scope, forward direction, reverse direction, names, approximate weights]
const stormRouteCorridors=[
 ['80','southValley','east','west',['Vallejo','Fairfield','Vacaville','Davis','West Sacramento','Sacramento'],[20,12,23,15,5]],
 ['80','valley','east','west',['Sacramento','Roseville','Auburn','Colfax'],[24,23,20]],
 ['80','north','east','west',['Colfax','Donner Summit','Truckee'],[42,12]],
 ['80','reno','east','west',['Truckee','Reno'],[37],'I-80'],
 ['89','north89','south','north',['Truckee','Olympic Valley','Tahoe City'],[18,5]],
 ['267','north267','south','north',['Truckee','Kings Beach'],[25]],
 ['28','lake28','east','west',['Tahoe City','Kings Beach'],[18]],
 ['89','west89','south','north',['Tahoe City','Emerald Bay','South Lake Tahoe'],[35,24]],
 ['50','valley','east','west',['Sacramento','Placerville'],[44]],
 ['50','south','east','west',['Placerville','Kyburz','Echo Summit','Meyers','South Lake Tahoe'],[39,25,12,15]],
 ['50','carson','east','west',['South Lake Tahoe','Kingsbury Grade (US-50)','Spooner Junction','Carson City'],[4,19,20],'US-50'],
 ['28','lake28','east','west',['Kings Beach','Crystal Bay'],[5],'SR-28'],
 ['nv','NV-28','east','west',['Crystal Bay','Incline Village'],[9],'SR-28'],
 ['nv','NV-28','south','north',['Incline Village','Spooner Junction'],[22],'SR-28'],
 ['nv','I-580','south','north',['Reno','South Reno','Washoe Valley','Carson City'],[13,13,18],'I-580'],
 ['nv','SR-431','west','east',['South Reno','SR-431 Bulls Eye','Mt. Rose ski area','Mt. Rose Highway summit','Incline Village'],[20,10,7,15],'SR-431'],
 // SR-207 terminates at SR-206. No Mottsville Lane, SR-206 or US-395 shortcut is modeled.
 ['nv','SR-207','east','west',['Kingsbury Grade (US-50)','Daggett Pass','SR-207 Kingsbury','Kingsbury Grade (SR-206)'],[10,14,6],'SR-207'],
 ['89','luther89','south','north',['Meyers','Luther Pass','Picketts Junction'],[13,8]],
 ['88','approach88','east','west',['Picketts Junction','Woodfords','SR-88 state line'],[11,13]],
 ['nv','SR-88','north','south',['SR-88 state line','Minden (US-395)'],[12],'SR-88']
];
function stormPairRoute(origin,destination){
 if(origin===destination||!Object.hasOwn(stormRouteLocations,origin)||!Object.hasOwn(stormRouteLocations,destination))return null;
 // The five familiar corridor presets are retained exactly in both directions.
 const preset=[stormRoutes.north,stormRoutes.kings,stormRoutes.south].find(r=>origin==='Vallejo'&&r.label===destination||destination==='Vallejo'&&r.label===origin);
 if(preset)return {route:preset,direction:origin==='Vallejo'?'east':'west'};
 const edges=stormRouteCorridors.flatMap(([road,scope,forward,back,names,weights,nv])=>weights.flatMap((weight,i)=>[
  {from:names[i],to:names[i+1],road,scope,dir:forward,reverse:back,weight,nv},{from:names[i+1],to:names[i],road,scope,dir:back,reverse:forward,weight,nv}
 ]));
 const queue=[{at:origin,cost:0,edges:[]}],settled=new Set();let path=null;
 while(queue.length){
  queue.sort((a,b)=>a.cost-b.cost||a.at.localeCompare(b.at));const row=queue.shift();
  if(settled.has(row.at))continue;settled.add(row.at);
  if(row.at===destination){path=row;break}
  for(const edge of edges.filter(e=>e.from===row.at&&!settled.has(e.to)))queue.push({at:edge.to,cost:row.cost+edge.weight,edges:[...row.edges,edge]});
 }
 if(!path||!path.edges.length)return null;
 const names=[origin,...path.edges.map(e=>e.to)],coords=names.map(n=>stormRouteLocations[n].coords),fractions=[0];let elapsed=0;
 const legs=[];for(const e of path.edges){
  fractions.push((elapsed+=e.weight)/path.cost);
  const last=legs.at(-1);
  if(last&&last[0]===e.road&&last[1]===e.scope&&last[2]===e.dir&&last[4].nv===e.nv){last[4].to=e.to}
  else legs.push([e.road,e.scope,e.dir,e.reverse,{from:e.from,to:e.to,nv:e.nv}]);
 }
 const pass=names.includes('Donner Summit')?'80':names.includes('Echo Summit')?'50':null;
 return {route:{pair:true,label:destination,names,coords,fractions,legs,pass,groups:[...new Set(names.map(n=>stormRouteLocations[n].group).filter(g=>g!=='passes'))],passes:names.filter(n=>stormSummitNames.includes(n))},direction:'east'};
}
const stormEndpointNames=['Vallejo','Fairfield','Vacaville','Davis','West Sacramento','Sacramento','Roseville','Auburn','Colfax','Truckee','Olympic Valley','Tahoe City','Kings Beach','Crystal Bay','Incline Village','Spooner Junction','Emerald Bay','South Lake Tahoe','Meyers','Kyburz','Placerville','Reno','South Reno','SR-431 Bulls Eye','Mt. Rose ski area','Mt. Rose Highway summit','Washoe Valley','Carson City','Kingsbury Grade (US-50)','Daggett Pass','SR-207 Kingsbury','Kingsbury Grade (SR-206)','Luther Pass','Picketts Junction','Woodfords','SR-88 state line','Minden (US-395)'];
function stormWatchRoute(key,direction){
 if(Object.hasOwn(stormRoutes,key))return stormRoutes[key];
 const match=typeof key==='string'&&key.match(/^pair:([^|]+)\|([^|]+)$/);
 if(!match||direction!=='east'||!stormEndpointNames.includes(match[1])||!stormEndpointNames.includes(match[2]))return null;
 const selection=stormPairRoute(match[1],match[2]);
 return selection?.direction==='east'&&selection.route.pair?selection.route:null;
}
const stormPhaseLabel={lower:'Lower precip',rain:'Rain',mixed:'Rain / possible snow',snow:'Snow / ice',wet:'Precip type unclear',unknown:'Unknown'};
const stormPhaseRank={lower:0,rain:1,wet:2,mixed:3,snow:4,unknown:5};
function stormFreshIssue(value,now){const t=Date.parse(value);return Number.isFinite(t)&&t<=now+5*stormMinute&&now-t<=12*60*stormMinute}
// Additional margin is a conservative screen for a posted highway
// reference corroborated by terrain, not a claimed measurement accuracy.
// Never allow an unsupported reference type or malformed margin to relax it.
function stormReferenceMargin(point){
 if(point?.roadElevationSourceKind==null)return point?.roadElevationMarginFt==null?0:null;
 if(point.roadElevationSourceKind!=='posted-pass-reference'||point.roadElevationMarginFt!==100||
    !Number.isFinite(point.roadElevationFt)||!point.elevationSource||!point.terrainSource||!point.terrainProductETag||
    ![point.terrainCenterFt,point.terrainMinFt,point.terrainMaxFt].every(Number.isFinite)||
    point.terrainMinFt>point.terrainCenterFt||point.terrainCenterFt>point.terrainMaxFt||
    Math.max(Math.abs(point.terrainMinFt-point.roadElevationFt),Math.abs(point.terrainMaxFt-point.roadElevationFt))>100)return null;
 return 100;
}
function stormRoutePoint(point,at,now){
 const unknown={state:'unknown',phase:'unknown',reason:'Hourly forecast unavailable, disputed or stale',warnings:[],alertsKnown:false,hazards:[]};
 if(!point)return unknown;
 // Alert and precipitation coverage are independent. Even if hourly weather
 // is missing, preserve current published alerts that overlap the ETA.
 const alertsKnown=!point.incomplete&&Array.isArray(point.warnings)&&point.warnings.every(w=>Number.isFinite(w.start)&&Number.isFinite(w.expires)&&w.expires>now&&!w.scopeConflict);
 const warnings=(Array.isArray(point.warnings)?point.warnings:[]).filter(w=>Number.isFinite(w.start)&&w.start<=at&&Number.isFinite(w.expires)&&w.expires>now&&(w.end==null?at<w.expires:w.end>at)).map(w=>w.event||'Active alert');
 const alertUncertain=Array.isArray(point.warnings)&&point.warnings.some(w=>w.end==null&&Number.isFinite(w.expires)&&w.expires<=at);
 const base={...unknown,warnings,alertsKnown:alertsKnown&&!alertUncertain,state:warnings.length?'hazard':'unknown'};
 if(point.unavailable||point.archiveConstraint?.hourly||point.comparison?.hourlyConflict||point.comparison?.hourlyRollback||!stormFreshIssue(point.issuedAt,now)){
  const reason=point.archiveConstraint?.hourly==='older-issue'?'Older hourly forecast returned'+(point.archiveIssue?.issuedAt?' · newer issue '+new Date(point.archiveIssue.issuedAt).toISOString():''):point.archiveConstraint?.hourly==='disputed'?'Hourly forecasts differ at the same issue time':base.reason;
  return {...base,reason};
 }
 const hours=point.hours?.filter(h=>h.start<=at&&at<h.end)||[],hour=hours.length===1?hours[0]:null;
 if(!hour||!Number.isFinite(hour.precipChance)||hour.precipChance<0||hour.precipChance>100||!Number.isFinite(hour.temperatureF)||!hour.forecast)return base;
 const gridKnown=stormFreshIssue(point.gridIssuedAt,now)&&!point.archiveConstraint?.grid&&!point.comparison?.gridConflict&&!point.comparison?.gridRollback;
 const h={...hour,gustMph:gridKnown?hour.gustMph:null,snowLevelFt:gridKnown?hour.snowLevelFt:null,precipAmountIn:gridKnown?hour.precipAmountIn:null};
 const words=h.forecast,hasSnow=/snow|sleet|ice pellets|freez|ice|blizzard|wintry/i.test(words),hasRain=/rain|drizzle/i.test(words)||(!hasSnow&&/shower/i.test(words)),wet=hasRain||hasSnow||h.precipChance>30||/precipitation|thunder/i.test(words);
 const elevation=point.roadElevationFt??point.elevationFt;
 const margin=stormReferenceMargin(point);
 const nearSnowLevel=Number.isFinite(h.snowLevelFt)&&Number.isFinite(elevation)&&h.snowLevelFt<=elevation+300+(margin??100);
 const passMismatch=(point.roadElevationFt!=null||point.roadElevationSourceKind!=null)&&(margin===null||!Number.isFinite(point.gridElevationDifferenceFt)||Math.abs(point.gridElevationDifferenceFt)+margin>300);
 const phase=hasSnow?(hasRain?'mixed':'snow'):wet&&(h.temperatureF<=34||nearSnowLevel)?'mixed':hasRain?'rain':wet?'wet':'lower';
 const hazards=[...(h.temperatureF<=34?['Cold / freezing potential']:[]),...(Number.isFinite(h.gustMph)&&h.gustMph>=35?['Strong gusts']:[]),...(/thunder|fog|blizzard|flood/i.test(words)?['Weather hazard']:[]),...(['snow','mixed'].includes(phase)?['Wintry precipitation potential']:[]),...(passMismatch?['Pass elevation mismatch']:[])];
 const state=warnings.length||hazards.length?'hazard':!base.alertsKnown||!gridKnown||!Number.isFinite(h.gustMph)?'unknown':phase==='lower'?'lower':'wet';
 return {state,phase,reason:words+(point.archiveConstraint?.grid?' · '+(point.archiveConstraint.grid==='older-issue'?'Older grid returned':'Same-issue grid values differ')+'; gust, snow level and exact hourly precip unverified':''),hour:h,warnings,alertsKnown:base.alertsKnown,hazards,passMismatch,gridKnown};
}
function stormPhaseCrossing(rows,passName){
 const first=rows.findIndex(r=>r.phase==='rain'),lastRain=rows.findLastIndex(r=>r.phase==='rain');
 if(first<0)return {kind:'none',reason:'No explicit rain segment identified'};
 if(rows.some(r=>r.phase==='unknown'||r.phase==='wet'))return {kind:'unknown',reason:'Missing or unclear precipitation phase'};
 const suffix=rows.slice(lastRain+1);
 const exit=suffix[0];
 if(suffix.length<2||suffix.some(r=>r.phase!=='lower')||rows.slice(first,lastRain+1).some(r=>r.phase==='snow'||r.phase==='mixed'))return {kind:'not-clear',reason:'No sustained lower-precipitation stretch after the last rain point'};
 const pass=rows.find(r=>r.name===passName);
 return {kind:'candidate',rainStart:rows[first],rainEnd:rows[lastRain],exit,passAhead:!!pass&&exit.at<=pass.at,reason:'Rain followed by lower precipitation at downstream reference points; not a confirmed moving rain band'};
}
function stormPassTiming(point,pass,now){
 if(!point||!pass||pass.phase==='unknown'||!Number.isFinite(point.roadElevationFt)||!Number.isFinite(point.gridElevationDifferenceFt))return {kind:'unknown',reason:'Pass grid or elevation not verified'};
 const margin=stormReferenceMargin(point);
 if(margin===null)return {kind:'unknown',reason:'Pass elevation reference or screening margin unverified'};
 if(Math.abs(point.gridElevationDifferenceFt)+margin>300)return {kind:'unknown',reason:'Forecast grid is '+Math.abs(point.gridElevationDifferenceFt)+' ft '+(point.gridElevationDifferenceFt>0?'above':'below')+' the highway reference; '+(margin?'with '+margin+' ft posted-reference margin, ':'')+'exceeds 300 ft limit'};
 // Compare the whole ETA buffer with modeled wintry intervals. A storm
 // already active at the check has no verified onset in the available future
 // hours. A completed modeled wintry spell is not a current overlapping one.
 const hours=(point.hours||[]).filter(h=>h.end>now&&h.start<now+72*3600000).sort((a,b)=>a.start-b.start);
 const windowStart=Math.max(now,pass.at-15*stormMinute),windowEnd=pass.at+15*stormMinute;
 let cursor=now,levelComplete=true,spell=null,priorWintryEnd=null;
 const after=(through,nextOnset=null)=>({kind:'after-wintry',priorWintryEnd,through,nextOnset,levelComplete,reason:'Pass ETA buffer follows a modeled wintry period; roadway condition remains unverified'});
 for(const h of hours){
  if(h.start>cursor||h.end<=cursor||cursor!==now&&h.start!==cursor)return {kind:'unknown',reason:'Hourly pass forecast has a gap or overlapping interval'};
  const p=stormRoutePoint(point,Math.max(h.start,now),now);
  if(p.phase==='unknown'||p.phase==='wet')return {kind:'unknown',reason:'Pass precipitation phase incomplete'};
  if(!p.gridKnown||!Number.isFinite(p.hour?.snowLevelFt))levelComplete=false;
  if(['snow','mixed'].includes(p.phase)){
   if(!spell)spell={onset:h.start>now?h.start:null,currentWintryAt:h.start<=now?now:null};
   const margin=spell.onset===null?null:Math.floor((spell.onset-windowEnd)/stormMinute);
   if(h.start>windowEnd&&margin>0){
    if(priorWintryEnd!==null)return after(cursor,spell.onset);
    return {kind:'before',onset:spell.onset,margin,levelComplete,reason:'Pass ETA + 15 min precedes the modeled wintry hour'};
   }
   if(h.end>windowStart&&h.start<=windowEnd||h.start>windowEnd&&margin===0)
    return {kind:'overlap',...spell,margin,levelComplete,reason:spell.currentWintryAt!==null?'Wintry precipitation is already modeled at check time; earlier onset unknown':'Pass ETA buffer overlaps or is within one minute of a modeled wintry period'};
  }else if(spell){
   priorWintryEnd=h.start;spell=null;
  }
  cursor=h.end;
 }
 if(cursor<windowEnd)return {kind:'unknown',reason:'Pass forecast does not reach ETA'};
 if(priorWintryEnd!==null)return after(cursor);
 return {kind:'no-onset',through:cursor,levelComplete,reason:'No modeled wintry onset in available hours'};
}
// Full-mainline work is a separate decision gate from weather exposure.
// Use the exact highway, reported direction and WGS84 endpoints. Reference
// nodes are approximate; an unmatched location is not evidence of clearance.
function stormClosureContext(route,travel,feed,now){
 const names=route?.names||[],fractions=route?.fractions||[];
 const roadIds={'I-80':'80','US-50':'50','SR-88':'88','SR-89':'89','SR-267':'267','SR-28':'28'};
 const caLegs=(route?.legs||[]).filter(l=>l[0]!=='nv');
 if(!caLegs.length)return {applicable:false,complete:true,matches:[],districts:[]};
 const fresh=t=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=now+120000&&now-Date.parse(t)<=12*stormMinute;
 const required=new Set([3]);
 if(caLegs.some(l=>l[0]==='80')&&names.some(n=>['Vallejo','Fairfield','Vacaville'].includes(n)))required.add(4);
 if(caLegs.some(l=>l[0]==='88'||l[1]==='luther89'))required.add(10);
 const received=fresh(feed?.retrievedAt)&&Array.isArray(feed?.rows)&&Array.isArray(feed?.districts);
 const districts=[...required].sort((a,b)=>a-b).map(id=>{
  const rows=received?feed.districts.filter(d=>d.district===id):[];
  const d=rows.length===1?rows[0]:null;
  return {id,current:!!d&&d.current===true&&fresh(d.issuedAt)&&d.unknown===0};
 });
 const complete=received&&districts.every(d=>d.current);
 const chain=road=>[...new Set(stormRouteCorridors.filter(c=>c[0]===road).flatMap(c=>c[4]))];
 const edges=new Map();
 for(const road of new Set(caLegs.map(l=>l[0]))){
  const nodes=chain(road),c=stormRouteCorridors.find(c=>c[0]===road),legs=caLegs.filter(l=>l[0]===road),parts=[];
  if(c)for(let i=0;i<names.length-1;i++){
   const a=nodes.indexOf(names[i]),b=nodes.indexOf(names[i+1]);
   if(a<0||b<0||a===b)continue;
   const dir=(travel==='east'?a<b:b<a)?c[2]:c[3];
   if(!legs.some(l=>l[travel==='east'?2:3]===dir))continue;
   const f=travel==='east'?fractions[i]:1-fractions[i],g=travel==='east'?fractions[i+1]:1-fractions[i+1];
   if(!Number.isFinite(f)||!Number.isFinite(g))continue;
   parts.push({a,b,f,g,dir});
  }
  edges.set(road,{nodes,parts,dirs:[...new Set(legs.map(l=>l[travel==='east'?2:3]))]});
 }
 const nearest=(nodes,lat,lon)=>{
  if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;
  const ds=nodes.flatMap((name,i)=>{const p=stormRouteLocations[name]?.coords;return p?[{i,km:Math.hypot((p[0]-lat)*111,(p[1]-lon)*87)}]:[]}).sort((a,b)=>a.km-b.km);
  return ds[0]?.km<=3&&(ds.length===1||ds[1].km-ds[0].km>=.5)?ds[0]:null;
 };
 const matches=[];
 // Stale/failed district receipts are not reused as current closure facts.
 // If an available row has a stale clock, preserve it as an unverified
 // candidate, rather than treating a missing transition as a release.
 for(const r of Array.isArray(feed?.rows)?feed.rows:[]){
  const road=Object.hasOwn(roadIds,r?.road)?roadIds[r.road]:null,e=edges.get(road);
  if(!e||r.mainline!==true)continue;
  const raw=String(r.direction||'').toLowerCase().trim(),dirs=['east','west','north','south'].includes(raw)?[raw]:/^(?:east\s*\/\s*west|west\s*\/\s*east)$/.test(raw)?['east','west']:/^(?:north\s*\/\s*south|south\s*\/\s*north)$/.test(raw)?['north','south']:raw==='both'?['east','west','north','south']:null;
  if(dirs&&!e.dirs.some(d=>dirs.includes(d)))continue;
  const parts=e.parts.filter(p=>!dirs||dirs.includes(p.dir));
  const coords=r.coordinates;
  let mapped=false,range=null;
  if(dirs&&parts.length&&Array.isArray(coords)&&coords.length===4){
   const a=nearest(e.nodes,coords[0],coords[1]),b=nearest(e.nodes,coords[2],coords[3]);
   if(a&&b){
    const low=Math.min(a.i,b.i),high=Math.max(a.i,b.i);
    const overlapping=parts.filter(p=>Math.max(Math.min(p.a,p.b),low)<=Math.min(Math.max(p.a,p.b),high));
    if(!overlapping.length&&a.km<=1&&b.km<=1)continue; // exact road/direction; distinct known section
    if(overlapping.length){
     const values=[];
     for(const p of overlapping){
      const lo=Math.max(Math.min(p.a,p.b),low),hi=Math.min(Math.max(p.a,p.b),high);
      // Only endpoint times are interpolated exactly. If the route skips
      // internal reference nodes, use its entire overlapping edge instead.
      if(lo===hi&&(lo===p.a||lo===p.b))values.push(lo===p.a?p.f:p.g);
      else if(Math.abs(p.a-p.b)===1||lo===Math.min(p.a,p.b)&&hi===Math.max(p.a,p.b))values.push(p.f,p.g);
      else values.push(p.f,p.g);
     }
     range=[Math.min(...values),Math.max(...values)];mapped=true;
    }
   }
  }
  if(!range)range=parts.length?[Math.min(...parts.flatMap(p=>[p.f,p.g])),Math.max(...parts.flatMap(p=>[p.f,p.g]))]:[0,1];
  const district=Array.isArray(feed?.districts)?feed.districts.filter(d=>d.district===r.district):[];
  const current=received&&district.length===1&&district[0].current===true&&fresh(district[0].issuedAt)&&fresh(r.recordedAt);
  matches.push({id:String(r.id||''),road:r.road,direction:r.direction,from:r.from,to:r.to,recordedAt:r.recordedAt,scheduledStart:r.scheduledStart,scheduledEnd:r.scheduledEnd,indefinite:r.indefinite===true,status:current?r.status:'unverified',mapped,range});
 }
 return {applicable:true,complete,districts,matches};
}
// Nevada road-event coverage is independent of California lane work and
// of the current restrictions feed. The shared monitor receipt carries its
// own event-list clock; an unavailable 511 source cannot certify a window.
function stormNevadaRouteLegs(route,travel){
 const roads=new Map(),names=route?.names||[],fractions=route?.fractions||[];
 if(!['east','west'].includes(travel))return roads;
 for(const l of route?.legs||[]){
  const nv=l[4]?.nv||(l[0]==='nv'?{'NV-28':'SR-28'}[l[1]]||l[1]:null)||(
   route.nv&&stormRouteCorridors.some(c=>c[0]===l[0]&&c[1]===l[1]&&c[6]===route.nv)?route.nv:null);
  if(!nv)continue;
  if(!roads.has(nv))roads.set(nv,{dirs:new Set(),ranges:[]});
  const r=roads.get(nv),dir=l[travel==='east'?2:3];r.dirs.add(dir);
  for(const c of stormRouteCorridors.filter(c=>c[6]===nv&&c[0]===l[0]&&c[1]===l[1])){
   for(let i=0;i<names.length-1;i++){
    const a=c[4].indexOf(names[i]),b=c[4].indexOf(names[i+1]);
    if(a<0||b<0||a===b||(travel==='east'?a<b:b<a)!==(dir===c[2]))continue;
    const f=travel==='east'?fractions[i]:1-fractions[i],g=travel==='east'?fractions[i+1]:1-fractions[i+1];
    if(Number.isFinite(f)&&Number.isFinite(g))r.ranges.push(f,g);
   }
  }
 }
 if(route?.nv&&!roads.has(route.nv))roads.set(route.nv,{dirs:new Set([travel]),ranges:[]});
 return roads;
}
function stormCombinedClosureContext(route,travel,caFeed,nvFeed,now){
 const ca=stormClosureContext(route,travel,caFeed,now),legs=stormNevadaRouteLegs(route,travel);
 if(!legs.size)return ca;
 const fresh=(t,min)=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=now&&now-Date.parse(t)<=min*stormMinute;
 const direction=v=>{
  const d=String(v||'').trim().toLowerCase();
  if(/^(?:north\s*[/&]\s*south|south\s*[/&]\s*north|east\s*[/&]\s*west|west\s*[/&]\s*east|both directions)$/.test(d))return 'both';
  return ({e:'east',eb:'east',east:'east',eastbound:'east',w:'west',wb:'west',west:'west',westbound:'west',n:'north',nb:'north',north:'north',northbound:'north',s:'south',sb:'south',south:'south',southbound:'south',both:'both'})[d]||'unknown';
 };
 const receipt=nvFeed?.source==='https://www.nvroads.com/list/events/traffic'&&fresh(nvFeed.retrievedAt,15);
 const nevada=[],matches=[...ca.matches];
 const validEvent=(i,road)=>!!i&&i.route===road&&/^\d+$/.test(String(i.id))&&typeof i.location==='string'&&!!i.location.trim()&&/^https:\/\/www\.nvroads\.com\/map#(?:Incidents|Closures|Construction|Roadwork|SpecialEvents|RoadConditions)-\d+$/.test(i.source||'')&&i.source.endsWith('-'+i.id);
 const opposite={east:'west',west:'east',north:'south',south:'north'};
 for(const [road,leg] of legs){
  const groups=Array.isArray(nvFeed?.groups)?nvFeed.groups.filter(g=>g?.route===road):[],g=groups.length===1?groups[0]:null;
  const current=!!(receipt&&g?.complete===true&&fresh(g.incidentsAt,15)&&Array.isArray(g.events)&&g.events.every(i=>validEvent(i,road)));
  nevada.push({road,current,checkedAt:g?.incidentsAt||null});
  const seen=new Map();
  for(const i of Array.isArray(g?.events)?g.events:[])if(i?.source)seen.set(i.source,(seen.get(i.source)||0)+1);
  for(const i of Array.isArray(g?.events)?g.events:[]){
   if(!validEvent(i,road))continue;
   // A definite opposite direction may be excluded, but a different axis
   // on a curved highway is uncertain. Do not invent a precise crossing.
   const d=direction(i.direction);
   if(d!=='both'&&leg.dirs.size===1&&leg.dirs.has(opposite[d]))continue;
   const start=Date.parse(i.starts),end=Date.parse(i.ends);
   const validDates=(!i.starts||Number.isFinite(start))&&(!i.ends||Number.isFinite(end))&&(!Number.isFinite(start)||!Number.isFinite(end)||end>start);
   const knownDirection=d==='both'||leg.dirs.has(d);
   const qualified=current&&seen.get(i.source)===1&&!i.previous&&!i.stale&&!i.disputed&&knownDirection&&validDates&&fresh(i.observedAt,30)&&(!i.scheduled||start>now)&&(!Number.isFinite(end)||end>now);
   const status=!qualified?'unverified':start>now?'planned':'active';
   const range=leg.ranges.length?[Math.min(...leg.ranges),Math.max(...leg.ranges)]:[0,1];
   matches.push({provider:'Nevada 511',source:i.source,id:i.id,road,direction:i.direction,from:i.location,to:i.location,recordedAt:i.observedAt,scheduledStart:i.starts,scheduledEnd:i.ends,indefinite:!Number.isFinite(end),status,mapped:false,range});
  }
 }
 return {applicable:true,complete:ca.complete&&nevada.every(g=>g.current),districts:ca.districts,nevada,matches};
}

function stormClosureScreen(context,departure,duration){
 if(!context)return undefined; // pure weather-only fixtures
 if(!context.applicable)return {state:'not-applicable',withhold:false,items:[],districts:[]};
 const items=context.matches.map(r=>{
  const start=Date.parse(r.scheduledStart),end=Date.parse(r.scheduledEnd);
  const etaStart=departure+Math.round(r.range[0]*duration)*stormMinute,etaEnd=departure+Math.round(r.range[1]*duration)*stormMinute;
  const earliest=etaStart-15*stormMinute,latest=etaEnd+15*stormMinute;
  let state='unverified';
  if(['active','end-unconfirmed'].includes(r.status))state='active';
  else if(r.status==='planned'&&Number.isFinite(start)&&(r.indefinite||Number.isFinite(end)&&end>start)){
   state=latest<start?'before':!r.indefinite&&earliest>=end?'after-estimated-end':'intersects';
  }
  return {...r,etaStart,etaEnd,earliest,latest,state};
 });
 const blocked=items.some(r=>r.state==='active'||r.state==='intersects'),uncertain=!context.complete||items.some(r=>r.state==='unverified'||r.state==='after-estimated-end');
 return {state:blocked?'conflict':uncertain?'unverified':'screened',withhold:blocked||uncertain,items,districts:context.districts,...(context.nevada?{nevada:context.nevada}:{})};
}

function stormRouteScreen(route,points,departure,duration,direction,now=Date.now(),closureContext=null){
 if(!route||!Number.isFinite(departure)||!Number.isFinite(duration)||duration<5||duration>720||!['east','west'].includes(direction))return null;
 const rows=route.names.map((name,i)=>{
  const at=departure+Math.round((direction==='east'?route.fractions[i]:1-route.fractions[i])*duration)*stormMinute;
  const point=points.find(p=>p.name===name),samples=[-15,0,15].map(offset=>stormRoutePoint(point,Math.max(now,at+offset*stormMinute),now));
  const conservative=samples.reduce((a,b)=>stormPhaseRank[b.phase]>stormPhaseRank[a.phase]?b:a,samples[1]);
  const warnings=[...new Set(samples.flatMap(s=>s.warnings))],hazards=[...new Set(samples.flatMap(s=>s.hazards))],alertsKnown=samples.every(s=>s.alertsKnown),windKnown=samples.every(s=>Number.isFinite(s.hour?.gustMph));
  const state=warnings.length||hazards.length?'hazard':samples.some(s=>s.state==='unknown')?'unknown':conservative.phase==='lower'?'lower':'wet';
  return {name,at,...conservative,state,warnings,hazards,alertsKnown,windKnown,peakPop:samples.every(s=>Number.isFinite(s.hour?.precipChance))?Math.max(...samples.map(s=>s.hour.precipChance)):null,daylight:samples.every(s=>s.hour?.daylight===true)?true:samples.some(s=>s.hour?.daylight===false)?false:null};
 }).sort((a,b)=>a.at-b.at);
 const totals={lower:0,rain:0,wet:0,mixed:0,snow:0,unknown:0};
 for(let i=0;i<rows.length;i++){
  const left=i===0?rows[i].at:(rows[i-1].at+rows[i].at)/2,right=i===rows.length-1?rows[i].at:(rows[i].at+rows[i+1].at)/2;
  totals[rows[i].phase]+=(right-left)/stormMinute;
 }
 const counts=Object.fromEntries(Object.keys(totals).map(k=>[k,rows.filter(r=>r.phase===k).length]));
 const weatherUnknown=rows.filter(r=>r.phase==='unknown').length,alertsUnknown=rows.filter(r=>!r.alertsKnown).length;
 const state=rows.some(r=>r.state==='hazard')?'hazard':rows.some(r=>r.state==='unknown')?'unknown':rows.some(r=>r.state==='wet')?'wet':'lower';
 const passes=rows.filter(r=>stormSummitNames.includes(r.name));
 const passTimings=passes.map(pass=>({name:pass.name,eta:pass.at,...stormPassTiming(points.find(p=>p.name===pass.name),pass,now)}));
 // Preserve travel order in the detail list, and use the most restrictive
 // timing for eligibility. A missing later summit cannot be masked by the first.
 const timingRank={overlap:0,unknown:1,'after-wintry':2,before:3,'no-onset':4};
 const timing=[...passTimings].sort((a,b)=>timingRank[a.kind]-timingRank[b.kind]||(a.margin??0)-(b.margin??0))[0]||{kind:'not-applicable',reason:'No monitored highway summit in the selected corridor'};
 return {departure,arrival:departure+duration*stormMinute,rows,state,daylight:rows.every(r=>r.daylight===true)?true:rows.some(r=>r.daylight===false)?false:null,totals,counts,weatherUnknown,alertsUnknown,
  warningCount:rows.filter(r=>r.warnings.length).length,hazardCount:rows.filter(r=>r.hazards.length).length,
  peakPop:rows.every(r=>r.peakPop!==null)?Math.max(...rows.map(r=>r.peakPop)):null,
  crossing:stormPhaseCrossing(rows,passes[0]?.name),passTiming:timing,passTimings,...(closureContext?{closureScreen:stormClosureScreen(closureContext,departure,duration)}:{})};
}
// Lexicographic ranking of weather exposure only: wintry forecast first,
// then unclear/rain zones. No ranking if any checkpoint phase is missing.
function stormRank(results){
 return results.filter(r=>!r.weatherUnknown).sort((a,b)=>(a.totals.snow+a.totals.mixed)-(b.totals.snow+b.totals.mixed)||
  (a.totals.rain+a.totals.wet)-(b.totals.rain+b.totals.wet)||(a.peakPop??101)-(b.peakPop??101)||a.departure-b.departure);
}

// Caltrans current named segment durations can refine time allocation, not
// determine a complete or future travel time. Preserve the entered total.
function stormTripTiming(route,feed,direction,duration,now){
 const fallback={route,used:[],coveredMinutes:0,sourceAt:null};
 const fresh=t=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=now+120000&&now-Date.parse(t)<=15*stormMinute;
 if(!route||!Array.isArray(feed?.rows)||!fresh(feed.checkedAt)||!['east','west'].includes(direction)||!Number.isFinite(duration)||duration<5||duration>720)return fallback;
 // The CWWP feed publishes official route labels; the planner's graph uses
 // internal numeric IDs. A duration can cover only adjacent reference edges
 // on that exact road and travel direction, not a cross-highway interval.
 const officialRoad={'I-80':'80','US-50':'50','SR-88':'88','SR-89':'89','SR-267':'267','SR-28':'28'};
 function coversEdge(road,dir,from,to){
  return stormRouteCorridors.some(([id,scope,out,back,names])=>{
   const x=names.indexOf(from),y=names.indexOf(to);
   return id===road&&x>=0&&y>=0&&x!==y&&(x<y?out:back)===dir;
  });
 }
 const near=(lat,lon)=>{
  if(!Number.isFinite(lat)||!Number.isFinite(lon))return -1;
  const d=route.coords.map(([a,b],i)=>({i,km:Math.hypot((a-lat)*111,(b-lon)*87)})).sort((a,b)=>a.km-b.km);
  return d[0]?.km<=3&&d[1]?.km-d[0].km>=.5?d[0].i:-1;
 };
 const valid=feed.rows.flatMap(r=>{
  const at=Date.parse(r.issuedAt),record=Date.parse(r.recordedAt);
  if(r.state!=='reported'||!Number.isInteger(r.minutes)||r.minutes<=0||r.minutes>99||!Number.isFinite(at)||!Number.isFinite(record)||at>record+120000||!fresh(r.issuedAt)||!fresh(r.recordedAt)||!Array.isArray(r.coordinates)||r.coordinates.length!==4)return [];
  const road=Object.hasOwn(officialRoad,r.road)?officialRoad[r.road]:null,dir=String(r.direction).toLowerCase();
  if(!road||!route.legs.some(l=>l[0]===road&&l[direction==='east'?2:3]===dir))return [];
  const a=near(...r.coordinates.slice(0,2)),b=near(...r.coordinates.slice(2));
  if(a<0||b<0||a===b||(direction==='east'?b<a:b>a))return [];
  const lo=Math.min(a,b),hi=Math.max(a,b);
  for(let i=lo;i<hi;i++){
   const from=route.names[direction==='east'?i:i+1],to=route.names[direction==='east'?i+1:i];
   if(!coversEdge(road,dir,from,to))return [];
  }
  return [{...r,a:lo,b:hi}];
 }).sort((a,b)=>(b.b-b.a)-(a.b-a.a)||Date.parse(b.issuedAt)-Date.parse(a.issuedAt));
 const weights=route.fractions.slice(1).map((f,i)=>f-route.fractions[i]),slots=weights.map(()=>null),used=[];
 for(const r of valid){
  if(slots.slice(r.a,r.b).some(v=>v!==null))continue;
  const w=route.fractions[r.b]-route.fractions[r.a];if(!(w>0))continue;
  for(let i=r.a;i<r.b;i++)slots[i]=r.minutes*weights[i]/w;
  used.push({from:r.from,to:r.to,minutes:r.minutes,issuedAt:r.issuedAt});
 }
 const coveredMinutes=slots.reduce((sum,x)=>sum+(x??0),0),remaining=duration-coveredMinutes,unmatched=weights.reduce((sum,w,i)=>sum+(slots[i]===null?w:0),0);
 if(!used.length||unmatched<=0||remaining<=Math.max(5,duration*.10))return fallback;
 const fractions=[0];for(let i=0;i<slots.length;i++)fractions.push(fractions.at(-1)+(slots[i]??remaining*weights[i]/unmatched)/duration);
 fractions[fractions.length-1]=1;
 return {route:{...route,fractions},used,coveredMinutes,sourceAt:used.map(r=>r.issuedAt).sort().at(-1)};
}

export {stormRoutes,stormRouteScreen,stormRank,stormTripTiming,stormPairRoute,stormWatchRoute,stormEndpointNames};
export function normalizeStormTripWatch(w,now=Date.now()){
 if(!stormWatchRoute(w?.route,w?.direction)||!['east','west'].includes(w.direction)||!Number.isInteger(w.duration)||w.duration<5||w.duration>720||![6,12,24,72].includes(w.horizon)||!Number.isSafeInteger(w.expires)||w.expires>now+72*3600000+60000)throw Error('Invalid storm-window watch');
 if(w.expires<=now)return null;
 return {kind:'storm-trip',route:w.route,direction:w.direction,duration:w.duration,horizon:w.horizon,expires:w.expires};
}
export async function readStormTripArchive(db,now=Date.now()){
 if(!db)return null;
 const result=await db.prepare("SELECT payload FROM evidence_cache WHERE cache_key LIKE 'return-weather-sweep:%' LIMIT 40").bind().all();
 const points=(result.results||[]).flatMap(r=>{try{const p=JSON.parse(r.payload),age=now-Date.parse(p.checkedAt);return age>=-60000&&age<=65*60000?[p]:[]}catch{return []}});
 return {points,checkedAt:now};
}
// Nevada SR-88 is a supplemental approach receipt, not a subscription road.
// Require a fresh, compared archive observation with independent restriction and incident coverage.
function stormApproach88Roads(roads,approach){
 if(!Array.isArray(roads))return [];
 const base=roads.filter(r=>r?.road!=='nv:SR-88'),matches=roads.filter(r=>r?.road==='nv:SR-88');
 if(!approach||approach.restrictionsVerified!==true||approach.incidentsVerified!==true||!['unchanged','changed'].includes(approach.comparison))return base;
 // A new integrated road-state row must agree with the distinct approach
 // receipt. Older deployments have only the separate scoped receipt.
 if(matches.length){
  const r=matches[0],a=approach.nvTripCheck,n=r.nvTripCheck;
  if(matches.length!==1||r.observed!==approach.checkedAt||r.status!==approach.status||typeof r.report!=='string'||!r.report.trim()||r.report!==approach.report||!/^https:\/\/(?:www\.)?nvroads\.com\//.test(r.source||'')||
     !a||!n||!Array.isArray(a.directions)||!Array.isArray(n.directions)||JSON.stringify([...a.directions].sort())!==JSON.stringify([...n.directions].sort())||a.oldestPoint!==n.oldestPoint||a.incidentsAt!==n.incidentsAt)return base;
 }
 return [...base,{road:'nv:SR-88',status:approach.status,observed:approach.checkedAt,nvTripCheck:approach.nvTripCheck}];
}
function stormRoadsVerified(route,travel,roads,now){
 if(!route?.legs?.length||!Array.isArray(roads)||!['east','west'].includes(travel))return false;
 // Forecast improvements require current evidence for every actual leg.
 // Presets traverse the valley too, while a valley-only pair never crosses
 // a summit. An old WB-only CHP subscription cannot certify either direction.
 const fresh=t=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=now+120000&&now-Date.parse(t)<=600000;
 function verified(id,direction){
  const rows=roads.filter(r=>r?.road===id),r=rows[0];
  if(rows.length!==1||!fresh(r.observed))return false;
  // A dry Nevada station or a set of 511 listings cannot certify every segment.
  if(id.startsWith('nv:')){
   const nv=r.nvTripCheck,age=now-Date.parse(nv?.oldestPoint);
   return r.status==='report'&&fresh(nv?.incidentsAt)&&age>=-120000&&age<=1800000&&
    Array.isArray(nv?.directions)&&nv.directions.includes(direction);
  }
  if(!fresh(r.bulletin?.publishedAt)||r.bulletin.checkedAt!==r.observed)return false;
  const check=r.bulletin.tripCheck;
  if(!fresh(check?.chpAt)||!Array.isArray(check.directions)||!check.directions.includes(direction))return false;
  if(id.startsWith('return:')){
   return ['report','advisory'].includes(r.status);
  }
  const age=now-Date.parse(check.oldestPoint);
  return age>=-120000&&age<=1800000&&r.status==='clear'&&!!r.report&&!/closed|traffic held|chains required|unverified|unknown|incomplete|R-[123]\b/i.test(r.report);
 }
 return route.legs.every(([id,scope,out,back,meta])=>{
  const dir=travel==='east'?out:back;
  const ca=['valley','southValley'].includes(scope)?'return:'+id:id;
  return (id==='nv'||verified(ca,dir))&&(!meta?.nv||verified('nv:'+meta.nv,dir));
 })&&(!route.nv||verified('nv:'+route.nv,travel));
}
function stormWindowEligible(s,horizon){
 return !!s&&!s.closureScreen?.withhold&&!s.weatherUnknown&&!s.alertsUnknown&&!s.warningCount&&!s.hazardCount&&['lower','wet'].includes(s.state)&&
  !s.totals.snow&&!s.totals.mixed&&['before','after-wintry','no-onset','not-applicable'].includes(s.passTiming.kind)&&(!s.passTimings||s.passTimings.every(p=>['before','after-wintry','no-onset'].includes(p.kind)))&&(horizon<24||s.daylight===true);
}
export {stormApproach88Roads,stormRoadsVerified,stormWindowEligible,stormClosureContext,stormCombinedClosureContext,stormClosureScreen,stormNevadaRouteLegs};
// Only complete, low-hazard forecast scenarios may generate an improvement
// alert. Current restrictions are independently checked; no future road
// clearance or safe travel claim is inferred from them.
export function stormTripSnapshot(w,feeds,now){
 if(w.expires<=now||!feeds['storm-trip']||!Array.isArray(feeds['storm-trip'].points))return null;
 const route=stormWatchRoute(w.route,w.direction);if(!route)return null;
 const points=feeds['storm-trip'].points;
 if(route.names.some(name=>!points.some(p=>p.name===name)))return null;
 const roadsVerified=stormRoadsVerified(route,w.direction,stormApproach88Roads(feeds.roads,feeds['storm-trip'].approach88),now);
 const timedRoute=stormTripTiming(route,feeds['storm-trip'].travelTimes,w.direction,w.duration,now).route;
 const closureContext=stormCombinedClosureContext(timedRoute,w.direction,feeds['storm-trip'].laneClosures,feeds['storm-trip'].nevadaClosures,now);
 const scenarios=[],step=(w.horizon>=24?60:30)*stormMinute;
 for(let at=Math.ceil((now+15*stormMinute)/step)*step;at<=Math.min(now+w.horizon*3600000,w.expires);at+=step){
  if(w.horizon>=24&&at+w.duration*stormMinute>now+w.horizon*3600000)break;
  scenarios.push(stormRouteScreen(timedRoute,points,at,w.duration,w.direction,now,closureContext));
 }
 const complete=scenarios.filter(s=>s&&!s.weatherUnknown);
 if(!complete.length)return null;
 const candidate=stormRank(complete.filter(s=>stormWindowEligible(s,w.horizon)))[0];
 if(!candidate)return {eligible:false,roadsVerified,checkedAt:now};
 return {eligible:true,roadsVerified,departure:candidate.departure,arrival:candidate.arrival,wet:Math.round(candidate.totals.rain+candidate.totals.wet),wintry:Math.round(candidate.totals.snow+candidate.totals.mixed),checkedAt:now};
}
export function stormTripChange(w,old,next,now){
 if(!old||!next?.eligible||!next.roadsVerified||next.departure<now+15*stormMinute||next.departure>w.expires)return null;
 const improved=!old.eligible||!old.roadsVerified||Number.isFinite(old.wet)&&old.wet-next.wet>=15&&next.wintry<=old.wintry;
 if(!improved)return null;
 const route=stormWatchRoute(w.route,w.direction),label=route?.label||'Tahoe',time=new Date(next.departure).toLocaleString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
 return {body:(route?.pair?route.names[0]+' → '+route.names.at(-1):w.direction==='east'?'Vallejo → '+label:label+' → Vallejo')+' · Forecast window improved: '+time+' PT · '+next.wet+' modeled wet-zone min. Check warnings, chains and closures before departure; not road clearance.',url:'/#plan'};
}
