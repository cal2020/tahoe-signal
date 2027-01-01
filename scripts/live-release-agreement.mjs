import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {PUBLIC_ORIGIN,HOSTING_ORIGIN,LEGACY_ENTRY} from './live-site-origin.mjs';
const options=()=>({signal:AbortSignal.timeout(15000),cache:'no-store',credentials:'omit',headers:{'Cache-Control':'no-cache'}});
const buildPattern=/^[a-f0-9]{12}$/i;
async function readBuild(fetcher,origin){
 const source=origin+'/api/version';
 try{
  const r=await fetcher(source,options());
  if(r.status!==200)return {source,state:'unavailable',httpStatus:r.status,build:null};
  const {build}=await r.json();
  if(!buildPattern.test(String(build??'')))return {source,state:'invalid-build',build:null};
  // /api/version publishes the same ID in its body and the response header.
  if(r.headers.get('X-Ridgepop-Build')!==build)return {source,state:'build-header-mismatch',build};
  if(r.url&&new URL(r.url).origin!==origin)return {source,state:'unexpected-redirect',build};
  return {source,state:'reported',build};
 }catch{return {source,state:'unavailable',build:null}}
}
async function readLegacy(fetcher){
 try{
  const r=await fetcher(LEGACY_ENTRY,{...options(),redirect:'follow'});
  const destination=r.url?new URL(r.url):null;
  return {source:LEGACY_ENTRY,httpStatus:r.status,destination:destination?.origin===PUBLIC_ORIGIN?destination.origin+destination.pathname:null,state:r.status===200&&destination?.origin===PUBLIC_ORIGIN&&destination.pathname==='/'?'redirect-verified':'redirect-unverified'};
 }catch{return {source:LEGACY_ENTRY,state:'unavailable',destination:null}}
}
export async function checkLiveReleaseAgreement({fetcher=fetch,clock=Date.now,expectedBuild=null}={}){
 if(expectedBuild!==null&&!buildPattern.test(String(expectedBuild)))throw Error('Expected build must be a 12-character build ID');
 const attempts=[];let publicRelease,hostingRelease;
 // At most one bounded retry after a valid mismatch in both build IDs, in
 // case a deployment straddled these two reads. Never combine separate pairs.
 for(let attempt=0;attempt<2;attempt++){
  [publicRelease,hostingRelease]=await Promise.all([readBuild(fetcher,PUBLIC_ORIGIN),readBuild(fetcher,HOSTING_ORIGIN)]);
  const same=publicRelease.state==='reported'&&hostingRelease.state==='reported'&&publicRelease.build===hostingRelease.build;
  attempts.push({checkedAt:new Date(clock()).toISOString(),public:publicRelease,hosting:hostingRelease,same});
  if(same||publicRelease.state!=='reported'||hostingRelease.state!=='reported')break;
 }
 const legacy=await readLegacy(fetcher),sameBuild=attempts.at(-1).same;
 const expectedBuildVerified=expectedBuild===null?null:sameBuild&&publicRelease.build===expectedBuild;
 return {status:sameBuild&&legacy.state==='redirect-verified'&&expectedBuildVerified!==false?'release-agreement-verified':'release-agreement-incomplete',scope:'Serving build IDs and legacy HTTP redirect only; source freshness and route passage require independent checks.',checkedAt:new Date(clock()).toISOString(),public:publicRelease,hosting:hostingRelease,sameBuild,expectedBuild,expectedBuildVerified,legacy,attempts};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const args=process.argv.slice(2);
  if(args.length>1||args.some(x=>x!=='--require-build'))throw Error('Unknown release audit option');
  const expectedBuild=args.includes('--require-build')?readFileSync('dist/build-id.txt','utf8').trim():null;
  const result=await checkLiveReleaseAgreement({expectedBuild});console.log(JSON.stringify(result));
  if(result.status!=='release-agreement-verified')process.exitCode=1;
 }catch(error){console.error(error.message);process.exitCode=1}
}
