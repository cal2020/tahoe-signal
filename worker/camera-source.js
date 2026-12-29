// Keep return-route cameras separate from the Tahoe directory. The camera
// layer alone may include these downstream places. Chain scope is unaffected.
export function returnCameraLocation(l){
 const lat=Number(l?.latitude),lon=Number(l?.longitude),county=l?.county;
 if(!Number.isFinite(lat)||!Number.isFinite(lon))return false;
 if(l?.route==='US-50')return ['Yolo','Sacramento','El Dorado'].includes(county)&&lat>=38.49&&lat<=38.78&&lon>=-121.60&&lon<=-120.78;
 if(l?.route!=='I-80')return false;
 if(county==='Solano')return lat>=38.08&&lat<=38.56&&lon>=-122.29&&lon<=-121.65;
 return ['Yolo','Sacramento','Placer'].includes(county)&&lat>=38.48&&lat<=39.04&&lon>=-121.86&&lon<=-120.93;
}
// CHP dispatch labels northern latitudes and western longitudes in unsigned
// millionths of degrees. Only call after matching ID, time, route and direction.
export function cameraDispatchPoint(log){
 const pairs=[...log.split('<LogDetails>')[0].matchAll(/<LATLON>"(\d{8}):(\d{9})"<\/LATLON>/g)];
 if(pairs.length!==1)return;
 const lat=Number(pairs[0][1])/1e6,lon=-Number(pairs[0][2])/1e6;
 if(lat>=38.05&&lat<=39.65&&lon>=-122.30&&lon<=-119.75)return {lat,lon};
}
// Only the return-trip camera view needs downstream Districts 3 and 4.
export async function fetchReturnCameras(fetchJSON){
 const groups=await Promise.all([3,4].map(async district=>{
  const source='https://cwwp2.dot.ca.gov/data/d'+district+'/cctv/cctvStatusD0'+district+'.json';
  try{
   const body=await fetchJSON(source);
   if(!Array.isArray(body?.data)||!body.data.length)throw Error();
   const cameras=body.data.map(x=>x?.cctv||x).filter(c=>returnCameraLocation(c?.location)&&c?.imageData?.static?.currentImageURL)
    .map(({location,inService,imageData})=>({location,inService,imageData:{static:{currentImageURL:imageData.static.currentImageURL}}}));
   return {district,source,cameras,unavailable:!cameras.length};
  }catch{return {district,source,cameras:[],unavailable:true}}
 }));
 return {districts:groups.map(({cameras,...g})=>({...g,count:cameras.length})),cameras:groups.flatMap(g=>g.cameras),retrievedAt:new Date().toISOString()};
}
