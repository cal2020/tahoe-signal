// Public Nevada 511 text-report camera directory; not the key-gated developer API.
const origin='https://www.nvroads.com',source=origin+'/cctv';
export const NV_CAMERA_ROUTES=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const idOf=r=>String(r?.id??'');
function cameraRow(r){
 if(r?.state!=='Nevada'||r.region!=='Reno'||!/^\d+$/.test(idOf(r))||typeof r.roadway!=='string')return null;
 const m=/^POINT \((-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\)$/.exec(r.latLng?.geography?.wellKnownText||'');
 if(!m||r.latLng.geography.coordinateSystemId!==4326)return null;
 const lon=Number(m[1]),lat=Number(m[2]),name=r.roadway.trim().replace(/\s+/g,' ');
 // Match the primary road, not a road name mentioned at an intersection. Limit
 // to the west Reno/Tahoe/Carson approaches used by Ridgepop's road groups.
 const match=/^(I|US|SR)[ -]?(80|580|50|431|207|28|88)(?=\b|@)/i.exec(name);
 if(!match||/\b(?:test|training)\b/i.test(name))return null;
 const route=match[1].toUpperCase()+'-'+match[2];
 const bounds={ 'I-80':[39.47,39.56,-120.01,-119.73], 'I-580':[39.12,39.54,-119.86,-119.71], 'US-50':[38.94,39.18,-120.01,-119.76], 'SR-431':[39.24,39.43,-120.01,-119.72], 'SR-207':[38.92,39.00,-119.96,-119.76], 'SR-28':[39.08,39.27,-120.02,-119.88], 'SR-88':[38.84,38.96,-119.83,-119.72] }[route];
 if(!bounds||lat<bounds[0]||lat>bounds[1]||lon<bounds[2]||lon>bounds[3])return null;
 const direction=/^(?:Northbound|Southbound|Eastbound|Westbound|North|South|East|West)$/i.test(r.direction||'')?r.direction:null;
 const id=idOf(r),image=(Array.isArray(r.images)?r.images:[]).find(i=>i?.imageUrl==='/map/Cctv/'+id&&String(i.id)===id);
 const sourceStatus=r.visible===false||image?.disabled===true||image?.blocked===true?'disabled':r.visible===true&&image?.disabled===false&&image?.blocked===false?'listed':'unknown';
 return {id,route,name:name.slice(0,200),lat,lon,direction,sourceStatus,sourceURL:origin+'/map#camera-'+id,imageURL:sourceStatus==='listed'?origin+'/map/Cctv/'+id:null,observedAt:null,imageFreshness:'unknown'};
}
export function normalizeNevadaCameras(rows,retrievedAt){
 const cameras=rows.map(cameraRow).filter(Boolean).sort((a,b)=>NV_CAMERA_ROUTES.indexOf(a.route)-NV_CAMERA_ROUTES.indexOf(b.route)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 return {source,retrievedAt,unavailable:false,directoryComplete:true,scope:'Reno dispatch region, named Tahoe/Reno/Carson approach corridors; test cameras excluded',statewideCount:rows.length,regionCount:rows.filter(r=>r?.region==='Reno').length,groups:NV_CAMERA_ROUTES.map(route=>({route,count:cameras.filter(c=>c.route===route).length})),cameras};
}
export async function fetchNevadaCameras(fetchJSON,clock=()=>Date.now()){
 const failure=()=>({source,checkedAt:new Date(clock()).toISOString(),retrievedAt:null,unavailable:true,directoryComplete:false,statewideCount:null,regionCount:null,groups:NV_CAMERA_ROUTES.map(route=>({route,count:null})),cameras:[]});
 try{
  const page=async start=>{const url=new URL(origin+'/List/GetData/Cameras');url.searchParams.set('query',JSON.stringify({columns:[],order:[],start,length:100,search:{value:''}}));url.searchParams.set('lang','en');return fetchJSON(url.href)};
  const first=await page(0),total=first?.recordsFiltered;
  if(!Number.isSafeInteger(total)||total<1||total>1000||first.recordsTotal!==total)throw Error('Unverified statewide inventory');
  const pages=[first];
  // Bounded parallel batches, with count and ID agreement across all pages.
  for(let start=100;start<total;start+=300){const offsets=[start,start+100,start+200].filter(n=>n<total);pages.push(...await Promise.all(offsets.map(page)))}
  const rows=[],ids=new Set();
  for(const p of pages){if(p?.recordsFiltered!==total||p.recordsTotal!==total||!Array.isArray(p.data)||p.data.length!==Math.min(100,total-rows.length))throw Error('Partial Nevada camera inventory');for(const r of p.data){const id=idOf(r);if(!/^\d+$/.test(id)||ids.has(id)||String(r.DT_RowId??id)!==id)throw Error('Unstable Nevada camera inventory');rows.push(r);ids.add(id)}}
  if(rows.length!==total||!rows.some(r=>r.region==='Reno'))throw Error('Incomplete Nevada camera inventory');
  return normalizeNevadaCameras(rows,new Date(clock()).toISOString());
 }catch{return failure()}
}
