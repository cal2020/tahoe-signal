// Independent USGS terrain elevation estimates at exact forecast reference locations.
// Not pavement measurements or surveyed roadway elevations. No recurring source requests.
const locations=[['Daggett Pass',38.976522,-119.888738,7334],['Luther Pass',38.7871,-119.9428,7740]];
const result={startedAt:new Date().toISOString(),scope:'Exact fixed forecast reference point, USGS 3DEP interpolated terrain only, compared with photographed highway elevation signs; not survey or road clearance.',rows:[]};
for(const [name,lat,lon,postedFeet] of locations){
 const url='https://epqs.nationalmap.gov/v1/json?'+new URLSearchParams({x:String(lon),y:String(lat),wkid:'4326',units:'Feet',includeDate:'true'});
 try{
  const res=await fetch(url,{signal:AbortSignal.timeout(15000),headers:{'User-Agent':'Ridgepop reference-elevation audit (bounded read-only)',Accept:'application/json'}});
  const checkedAt=new Date().toISOString();let payload=null;if(res.ok)payload=await res.json();
  result.rows.push({name,lat,lon,postedFeet,url,checkedAt,status:res.status,payload});
  if([403,429].includes(res.status))break;
 }catch(e){result.rows.push({name,lat,lon,postedFeet,url,error:String(e).slice(0,250)});}
}
result.finishedAt=new Date().toISOString();console.log(JSON.stringify(result));
