import {fetchChainPoints} from '../worker/observations.js';
const stamp=()=>new Date().toISOString();
const read=async url=>{
 const res=await fetch(url,{signal:AbortSignal.timeout(20000),headers:{'User-Agent':'Ridgepop route-reference audit (read-only, bounded)',Accept:'application/json'}});
 if(!res.ok)throw Error('HTTP '+res.status);
 const data=await res.json();
 if(data.error)throw Error('GIS '+JSON.stringify(data.error).slice(0,300));
 return data;
};
const base='https://gis.dot.nv.gov/arcgis/rest/services/NevadaRoutes_NDOT_Owned/MapServer/0/query';
const query=params=>base+'?'+new URLSearchParams({...params,f:'json'}).toString();
const fields='OBJECTID,StreetNameAlias,RouteID,RouteNameFull,RMID,CountyCode';
const receipt={at:stamp(),scope:'Official static road geometry and named checkpoint reference points only; not road conditions, travel time, passage or elevation verification.'};
try{
 const listing=await read(query({where:"SystemType='03'",geometry:'-120.1,38.73,-119.65,39.22',geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',outFields:fields,returnGeometry:'false',resultRecordCount:'1000'}));
 if(listing.exceededTransferLimit)throw Error('Incomplete GIS inventory');
 const attrs=listing.features?.map(x=>x.attributes)||[];
 receipt.regionalRouteInventory=attrs;
 const is207=a=>a.RMID===39||/\b0*207\b|Kingsbury Grade/i.test([a.RouteNameFull,a.StreetNameAlias].join(' '));
 const is88=a=>/\b0*88\b|Woodfords (?:Rd|Road)/i.test([a.RouteNameFull,a.StreetNameAlias].join(' '));
 const matched=attrs.filter(a=>is207(a)||is88(a));
 if(matched.length&&matched.length<=40){
  const geometry=await read(query({objectIds:matched.map(a=>a.OBJECTID).join(','),outFields:fields,returnGeometry:'true',outSR:'4326',returnM:'true',returnZ:'false',geometryPrecision:'6'}));
  const nearest=(ps,lat,lon)=>ps.map(([x,y])=>({lon:x,lat:y,km:Math.hypot((y-lat)*111,(x-lon)*87)})).sort((a,b)=>a.km-b.km)[0];
  const rounded=(p)=>p?.slice(0,3);
  receipt.routeGeometry=(geometry.features||[]).map(f=>({attributes:f.attributes,paths:f.geometry?.paths?.map(ps=>({count:ps.length,start:rounded(ps[0]),end:rounded(ps.at(-1)),mid:rounded(ps[Math.floor(ps.length/2)]),nearDaggettPass:nearest(ps,38.976575,-119.888791)}))}));
 }else receipt.geometryUnavailable='Exact named route candidates not found or scope too broad';
}catch(e){receipt.gisError=e.message}
try{
 const rows=await fetchChainPoints(read);
 receipt.caCheckpoints=rows.points.filter(p=>['SR-89','SR-88'].includes(p.route)&&(/Luther|Picketts|Woodfords|Hope Valley|Meyers|Stateline|State Line|Carson Pass|Alpine County/i.test(p.name))).map(({id,route,name,lat,lon,direction})=>({id,route,name,lat,lon,direction}));
 receipt.caDistricts=rows.districts.map(x=>({district:x.district,count:x.count,source:x.source,unavailable:!!x.unavailable}));
}catch(e){receipt.caError=e.message}
try{
 const data=await read('https://rwis.its.nv.gov/RWIS/api/EssFlash/GetLatestByCenterId?id=2');
 const a=data.filter(g=>Array.isArray(g)&&[26,12,58].includes(g[0]?.EssId));
 receipt.ndotReferenceStations=a.map(g=>({id:g[0].EssId,name:g[0].DeviceDescription,lat:g[0].LatitudeInMicroDegs/1e6,lon:g[0].LongitudeInMicroDegs/1e6,consistent:g.every(x=>x.LatitudeInMicroDegs===g[0].LatitudeInMicroDegs&&x.LongitudeInMicroDegs===g[0].LongitudeInMicroDegs)}));
}catch(e){receipt.ndotError=e.message}
receipt.finished=stamp();console.log(JSON.stringify(receipt));
