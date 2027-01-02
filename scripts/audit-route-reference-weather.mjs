// One-shot read-only official NWS reference receipt. No app or account writes.
const now=()=>new Date().toISOString();
const rows=[],start=now();
const points=[['Kingsbury Grade (US-50)','36,82',38.9677,-119.9364],['Daggett Pass','38,82',38.9765,-119.8887,7334],['SR-207 Kingsbury','39,81',38.9608,-119.8469],['Kingsbury Grade (SR-206)','39,80',38.9286,-119.8391],['Luther Pass','34,74',38.7871,-119.9428,7740],['Picketts Junction','35,74',38.7794,-119.9191],['Woodfords','38,73',38.7737,-119.8272],['SR-88 state line','41,76',38.8472,-119.7790],['Minden (US-395)','41,81',38.9611,-119.7786]];
async function read(path){
 const url='https://api.weather.gov/'+path,checkedAt=now();
 try{const res=await fetch(url,{headers:{'User-Agent':'Ridgepop one-shot public source audit','Accept':'application/geo+json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(20000)});return {url,checkedAt,http:res.status,date:res.headers.get('date'),body:res.ok?await res.json():null};}
 catch(e){return {url,checkedAt,error:e.name+': '+e.message,body:null};}
}
const stampValid=x=>Number.isFinite(Date.parse(x))&&Date.parse(x)<=Date.now();
for(const [name,cell,lat,lon,roadElevationFt] of points){
 const [hourly,grid,alert]=await Promise.all([read('gridpoints/REV/'+cell+'/forecast/hourly'),read('gridpoints/REV/'+cell),read('alerts/active?point='+lat+','+lon)]);
 const h=hourly.body?.properties,g=grid.body?.properties,alerts=alert.body?.features;
 const ev=h?.elevation,gev=g?.elevation;
 const feet=x=>Number.isFinite(x?.value)&&/^(?:wmoUnit:|uc:)?m$/.test(x?.unitCode)?Math.round(x.value/0.3048):null;
 const hft=feet(ev),gft=feet(gev);
 const parse=({body,...r})=>r;
 const delta=roadElevationFt&&hft!==null?hft-roadElevationFt:null;
 const periods=Array.isArray(h?.periods)?h.periods:[];
 const future=periods.filter(p=>Date.parse(p.endTime)>Date.now()).length;
 rows.push({name,point:[lat,lon],gridId:'REV/'+cell,roadElevationFt:roadElevationFt??null,hourly:{...parse(hourly),issuedAt:h?.updateTime||h?.generatedAt||null,elevation:ev??null,elevationFt:hft,periods:periods.length,futurePeriods:future,first:periods[0]?{start:periods[0].startTime,end:periods[0].endTime,forecast:periods[0].shortForecast}:null},grid:{...parse(grid),issuedAt:g?.updateTime??null,elevation:gev??null,elevationFt:gft,windGustRanges:g?.windGust?.values?.length??null,snowLevelRanges:g?.snowLevel?.values?.length??null,precipRanges:g?.quantitativePrecipitation?.values?.length??null},alerts:{...parse(alert),count:Array.isArray(alerts)?alerts.length:null,events:Array.isArray(alerts)?alerts.map(a=>({event:a.properties?.event,expires:a.properties?.expires})):null},postedReferenceDeltaFt:delta,postedReferenceScreen:delta===null?'not-applicable':hft!==gft?'forecast grid representation differs':Math.abs(delta)+100<=300?'within conservative elevation screen only':'outside conservative elevation screen',issuesValid:stampValid(h?.updateTime||h?.generatedAt)&&stampValid(g?.updateTime)});
}
console.log(JSON.stringify({startedAt:start,finishedAt:now(),scope:'Independent NWS exact cell hourly, grid and point alert source receipts; no candidate deployment, route passage or future outcome proof.',rows}));
