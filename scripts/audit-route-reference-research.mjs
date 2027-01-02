// Exact source point metadata only; no pass elevation, current weather or roadway claim.
const points=[["Kingsbury Grade (US-50)",38.967689,-119.936352,"kingsbury"],["Daggett Pass",38.976522,-119.888738,"kingsbury"],["SR-207 Kingsbury",38.9608,-119.846901,"kingsbury"],["Kingsbury Grade (SR-206)",38.928562,-119.839054,"kingsbury"],["Luther Pass",38.7871,-119.9428,"approach88"],["Picketts Junction",38.7794,-119.9191,"approach88"],["Woodfords",38.773676,-119.827173,"approach88"],["SR-88 state line",38.847162,-119.779019,"approach88"],["Minden (US-395)",38.961072,-119.778603,"approach88"]];
const receipt={startedAt:new Date().toISOString(),scope:'One sequential NWS point metadata request per fixed route reference. No forecast/road conditions or surveyed elevation claim.',rows:[]};
let stop=false;
for(const [name,lat,lon,group] of points){
 const url='https://api.weather.gov/points/'+lat.toFixed(4)+','+lon.toFixed(4);
 if(stop){receipt.rows.push({name,group,state:'withheld-after-provider-refusal'});continue}
 try{
  const res=await fetch(url,{signal:AbortSignal.timeout(12000),headers:{'User-Agent':'Ridgepop official route-reference audit (bounded read-only)','Accept':'application/geo+json'}});
  const checkedAt=new Date().toISOString();
  if(!res.ok){receipt.rows.push({name,lat,lon,group,url,http:res.status,checkedAt,retryAfter:res.headers.get('retry-after')});if([403,429].includes(res.status))stop=true;continue}
  const data=await res.json(),p=data.properties||{};
  const valid=['REV','STO','MTR'].includes(p.gridId)&&Number.isInteger(p.gridX)&&Number.isInteger(p.gridY);
  receipt.rows.push({name,lat,lon,group,url,http:res.status,checkedAt,gridId:p.gridId,gridX:p.gridX,gridY:p.gridY,forecastGridData:p.forecastGridData,forecastHourly:p.forecastHourly,state:valid?'point-metadata-matched':'metadata-unverified'});
 }catch(e){receipt.rows.push({name,lat,lon,group,url,state:'unavailable',error:String(e).slice(0,250)});}
 await new Promise(resolve=>setTimeout(resolve,450));
}
receipt.finishedAt=new Date().toISOString();receipt.matched=receipt.rows.filter(r=>r.state==='point-metadata-matched').length;receipt.total=points.length;console.log(JSON.stringify(receipt));
