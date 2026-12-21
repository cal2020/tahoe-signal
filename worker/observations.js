// Independent public, keyless sources. These are not replacements for resort measurements.
const AREA_STATIONS=[
 {id:'kirkwood',station:1067,state:'CA',name:'Carson Pass',elevation:8360,lat:38.69,lon:-120.00},
 {id:'heavenly',station:518,state:'CA',name:'Heavenly Valley',elevation:8540,lat:38.92,lon:-119.92},
 {id:'northstar',station:834,state:'CA',name:'Truckee #2 (near Northstar)',elevation:6500,lat:39.30,lon:-120.18},
 {id:'alpine',station:848,state:'CA',name:'Ward Creek #3 (near Alpine)',elevation:6750,lat:39.14,lon:-120.22},
 {id:'palisades',station:784,state:'CA',name:'Palisades Tahoe',elevation:8010,lat:39.19,lon:-120.27},
 {id:'rose',station:652,state:'NV',name:'Mt Rose Ski Area',elevation:8810,lat:39.32,lon:-119.89}
];
const stationLink=s=>'https://wcc.sc.egov.usda.gov/nwcc/site?sitenum='+s.station+'&state='+s.state;
const pacificDate=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const SNOTEL_CSV='https://wcc.sc.egov.usda.gov/reportGenerator/view_csv/customChartReport/hourly/start_of_period/';
function snotelURL(now=new Date()){
 const stations=AREA_STATIONS.map(s=>s.station+':'+s.state+':SNTL').join('|')+'|id=""|name';
 return SNOTEL_CSV+encodeURIComponent(stations)+'/'+pacificDate(new Date(+now-48*3600000))+','+pacificDate(now)+'/SNWD::value,WTEQ::value';
}
const validDecimal=s=>/^\d+(?:\.\d+)?$/.test(String(s??'').trim())?Number(s):null;
export function parseSnotelCSV(csv,now=new Date()){
 // The generator sorts columns by its station ordering, which is printed in the CSV comments.
 const ids=[...csv.matchAll(/^#\s+SNOTEL (\d+):/gm)].map(m=>Number(m[1]));
 const lines=csv.split(/\r?\n/).filter(s=>s&&!s.startsWith('#')),header=(lines.shift()||'').split(',').map(s=>s.trim());
 if(ids.length!==AREA_STATIONS.length||new Set(ids).size!==ids.length||!AREA_STATIONS.every(s=>ids.includes(s.station))||header[0]!=='Date'||header.length!==1+ids.length*2||header.slice(1).some((s,i)=>s!==(i%2?'Snow Water Equivalent (in)':'Snow Depth (in)')))throw Error('Unverified station column layout');
 const rows=lines.map(line=>line.split(',')).filter(row=>row.length===header.length&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(row[0])).map(row=>({at:new Date(row[0].replace(' ','T')+':00-08:00'),row})).filter(r=>Number.isFinite(+r.at)&&+r.at<=+now).sort((a,b)=>+a.at-+b.at);
 return AREA_STATIONS.map(s=>{
 const i=ids.indexOf(s.station)*2+1,measure=(r,j)=>validDecimal(r?.row[j]),last=rows.filter(r=>measure(r,i)!==null).at(-1),swe=rows.filter(r=>measure(r,i+1)!==null).at(-1);
 const prior=last&&rows.find(r=>+r.at===+last.at-24*3600000),value=measure(last,i),before=measure(prior,i);
 return {...s,source:stationLink(s),measuredAt:last?.at.toISOString()||null,depth:value,swe:measure(swe,i+1),sweMeasuredAt:swe?.at.toISOString()||null,depthChange24h:before!==null&&value!==null?value-before:null,stale:!last||+now-+last.at>3*3600000};
 });
}
export async function fetchSnowStations(fetchText){const source=snotelURL();try{return {source,stations:parseSnotelCSV(await fetchText(source)),retrievedAt:new Date().toISOString()}}catch{return {source,stations:AREA_STATIONS.map(s=>({...s,source:stationLink(s),unavailable:true})),retrievedAt:new Date().toISOString(),unavailable:true}}}
const CC_DISTRICTS=[3,10];
function districtFeed(d,type){return 'https://cwwp2.dot.ca.gov/data/d'+d+'/'+type+'/'+type+'StatusD'+String(d).padStart(2,'0')+'.json'}
export function corridorLocation(l){
 const lat=Number(l?.latitude),lon=Number(l?.longitude),route=l?.route;
 if(!Number.isFinite(lat)||!Number.isFinite(lon))return false;
 // Explicit route geography, not a statewide box; includes the mountain approach only.
 return route==='I-80'?lat>=38.99&&lat<=39.62&&lon>=-121.06&&lon<=-119.8:
 route==='US-50'?lat>=38.70&&lat<=39.04&&lon>=-120.86&&lon<=-119.88:
 route==='SR-88'?((lat>=38.47&&lat<=38.88&&lon>=-120.65&&lon<=-119.78)||(/Pine Grove/i.test(l.locationName||'')&&lat>=38.38&&lat<=38.43&&lon>=-120.68&&lon<=-120.62)):
 route==='SR-89'?lat>=38.75&&lat<=39.50&&lon>=-120.35&&lon<=-119.89:
 route==='SR-267'?lat>=39.20&&lat<=39.37&&lon>=-120.23&&lon<=-119.99:
 route==='SR-28'?lat>=39.12&&lat<=39.29&&lon>=-120.18&&lon<=-119.95:false;
}
export async function fetchChainPoints(fetchJSON){
 const groups=await Promise.all(CC_DISTRICTS.map(async d=>{const source=districtFeed(d,'cc');try{const body=await fetchJSON(source);if(!Array.isArray(body.data)||!body.data.length)throw Error();const points=body.data.map(x=>x.cc).filter(c=>c&&String(c.inService)==='true'&&corridorLocation(c.location)&&c.location.route!=='SR-28').map(c=>({id:c.index,route:c.location.route,name:c.location.locationName,direction:c.location.direction,lat:Number(c.location.latitude),lon:Number(c.location.longitude),status:c.statusData?.status||null,description:c.statusData?.statusDescription||null,issueTime:c.statusData?.statusTimestamp||null,recordTime:c.recordTimestamp||null,source}));return {district:d,source,points}}catch{return {district:d,source,unavailable:true,points:[]}}}));
 return {districts:groups.map(({points,...g})=>({...g,count:points.length})),points:groups.flatMap(g=>g.points),retrievedAt:new Date().toISOString()};
}
export async function fetchScopedCameras(fetchJSON){
 const groups=await Promise.all(CC_DISTRICTS.map(async d=>{const source=districtFeed(d,'cctv');try{const body=await fetchJSON(source);if(!Array.isArray(body.data)||!body.data.length)throw Error();return {district:d,source,cameras:body.data.map(x=>x.cctv||x).filter(c=>corridorLocation(c.location)&&c.imageData?.static?.currentImageURL)}}catch{return {district:d,source,unavailable:true,cameras:[]}}}));
 if(groups.every(g=>g.unavailable))throw Error('Camera districts unavailable');
 return {districts:groups.map(({cameras,...g})=>({...g,count:cameras.length})),cameras:groups.flatMap(g=>g.cameras),retrievedAt:new Date().toISOString()};
}
export async function fetchMountainForecasts(fetchJSON){
 const reports=await Promise.all(AREA_STATIONS.map(async s=>{
 const source='https://forecast.weather.gov/MapClick.php?lat='+s.lat+'&lon='+s.lon;
 try{const point=await fetchJSON('https://api.weather.gov/points/'+s.lat.toFixed(4)+','+s.lon.toFixed(4)),p=point.properties||{};if(!/^https:\/\/api\.weather\.gov\/gridpoints\//.test(p.forecast||''))throw Error();const f=(await fetchJSON(p.forecast)).properties;if(!f?.periods?.length||!Number.isFinite(Date.parse(f.updateTime)))throw Error();
 return {...s,source,office:p.gridId,issuedAt:f.updateTime,stale:Date.now()-Date.parse(f.updateTime)>12*3600000,periods:f.periods.filter(p=>Date.parse(p.endTime)>Date.now()).slice(0,4).map(({name,startTime,endTime,temperature,temperatureUnit,windSpeed,windDirection,shortForecast,detailedForecast})=>({name,startTime,endTime,temperature,temperatureUnit,windSpeed,windDirection,shortForecast,detailedForecast}))};
 }catch{return {...s,source,unavailable:true}}
 }));
 return {reports,retrievedAt:new Date().toISOString()};
}
