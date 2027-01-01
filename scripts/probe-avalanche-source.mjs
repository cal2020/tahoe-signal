// Read-only source diagnostics; not a production agreement test.
const source='https://api.avalanche.org/v2/public/products/map-layer/SAC';
const checkedAt=new Date().toISOString();
try{
 const response=await fetch(source,{cache:'no-store',headers:{Accept:'application/geo+json, application/json','User-Agent':'Ridgepop source audit/1.0 (https://ridgepop.com)'},signal:AbortSignal.timeout(15000)});
 const receipt={source,checkedAt,status:response.status,contentType:response.headers.get('content-type'),responseDate:response.headers.get('date'),age:response.headers.get('age')};
 let data=null;
 if(response.ok){
  const reader=response.body.getReader();let bytes=0;const chunks=[];
  for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>5_000_000){await reader.cancel();throw Error('source body exceeds diagnostic bound')}chunks.push(value)}
  data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 }
 const features=Array.isArray(data?.features)?data.features:[];
 console.log(JSON.stringify({status:response.ok&&data?.type==='FeatureCollection'?'publisher-response-observed':'source-unverified',scope:'Schema and publisher receipt only; not current danger, geometry membership, or production verification.',receipt,featureCount:features.length,features:features.slice(0,15).map(f=>({id:f.id,type:f.type,geometryType:f.geometry?.type,geometrySample:f.geometry?.type==='Polygon'?f.geometry.coordinates?.[0]?.slice(0,2):f.geometry?.coordinates?.[0]?.[0]?.slice(0,2),propertyKeys:Object.keys(f.properties||{}),properties:Object.fromEntries(Object.entries(f.properties||{}).filter(([key])=>['name','center','center_id','timezone','state','center_link','link','danger','danger_level','rating','start_date','end_date','warning'].includes(key)))}))}));
}catch(error){console.log(JSON.stringify({status:'source-unverified',checkedAt,source,reason:error.message}));}
