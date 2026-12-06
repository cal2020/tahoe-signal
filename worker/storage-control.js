import {storageMigrationAPI} from './storage-migration.js';
import {monitorServiceAuthorized,resolveRelayConfiguration} from './scheduler.js';
import {SITE_STORAGE_ID} from './storage-runtime.js';

// Narrow, temporary operator transport. Public requests and the scheduler
// credential cannot authorize private snapshot import or promote a fresh ledger.
export async function storageControl(request,env){
 const fail=(error,status)=>Response.json({error},{status,headers:{'Cache-Control':'private, no-store'}});
 if(env.MONITOR_STORAGE_MODE!=='migrating')return fail('Not found',404);
 if(request.method!=='POST')return fail('Method not allowed',405);
 if(request.headers.has('Origin'))return fail('Browser-origin maintenance requests are denied',403);
 const created=Date.parse(env.TAHOE_MIGRATION_CREATED_AT||''),expires=Date.parse(env.TAHOE_MIGRATION_EXPIRES_AT||'');
 if(!Number.isFinite(created)||!Number.isFinite(expires)||created>Date.now()||expires<=Date.now()||expires-created>24*3600000||created<Date.now()-24*3600000)return fail('Migration access disabled',403);
 if(!monitorServiceAuthorized(request,{MONITOR_SERVICE_TOKEN:env.TAHOE_MIGRATION_TOKEN}))return fail('Forbidden',403);
 let raw;try{const reader=request.body?.getReader(),chunks=[];let bytes=0;if(reader)while(true){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;if(bytes>1800000){await reader.cancel();return fail('Migration page too large',413)}chunks.push(next.value)}const joined=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.byteLength}raw=new TextDecoder().decode(joined)}catch{return fail('Invalid maintenance request',400)}
 let body;try{body=JSON.parse(raw)}catch{return fail('Invalid maintenance request',400)}
 const configured=await resolveRelayConfiguration(env);
 // A successful authenticated response proves that the existing HMAC/service
 // secret still agrees across both hosts. The sender address stays configured
 // on Cloudflare; no provider API key is copied into the Site.
 const readiness={relayConfigured:configured.EMAIL_RELAY_CONFIGURED===true,serviceTokenPresent:!!env.MONITOR_SERVICE_TOKEN,ownerPresent:!!env.ALERT_OWNER_EMAIL,recipientMatches:typeof configured.ALERT_TO_EMAIL==='string'&&typeof env.ALERT_OWNER_EMAIL==='string'&&configured.ALERT_TO_EMAIL.toLowerCase()===env.ALERT_OWNER_EMAIL.toLowerCase(),targetIdPresent:!!SITE_STORAGE_ID};
 const continuity=readiness.relayConfigured&&readiness.serviceTokenPresent&&readiness.ownerPresent&&readiness.recipientMatches;
 if(body?.action==='readiness'){
  const diagnostic=configured.EMAIL_RELAY_DIAGNOSTIC;
  const relayCode=['ok','direct_provider','relay_not_configured','service_token_missing','http_error','invalid_response','sender_not_configured','network_error','timeout','redirect_rejected'].includes(diagnostic?.code)?diagnostic.code:'unknown';
  const relayStatus=Number.isInteger(diagnostic?.status)&&diagnostic.status>=100&&diagnostic.status<=599?diagnostic.status:null;
  return Response.json({ok:true,readiness:{...readiness,relayCode,relayStatus}},{headers:{'Cache-Control':'private, no-store'}});
 }
 return storageMigrationAPI(new Request(request,{body:raw}),env,{
  confirmedFrozen:true,freezeToken:env.TAHOE_MIGRATION_TOKEN,
  sourceId:env.TAHOE_MIGRATION_SOURCE_ID,targetId:SITE_STORAGE_ID,
  migrationId:env.MONITOR_MIGRATION_ID,manifestDigest:env.MONITOR_MIGRATION_DIGEST,
  credentialContinuityVerified:continuity,
  quarantineTargetTables:['monitor_settings','road_state','monitor_runs','monitor_locks','monitor_schema'],
  verificationPagesPerCall:12
 });
}
