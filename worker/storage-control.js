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
 const configured=await resolveRelayConfiguration(env);
 // A successful authenticated response proves that the existing HMAC/service
 // secret still agrees across both hosts. The sender address stays configured
 // on Cloudflare; no provider API key is copied into the Site.
 const continuity=configured.EMAIL_RELAY_CONFIGURED===true&&!!env.MONITOR_SERVICE_TOKEN&&!!env.ALERT_OWNER_EMAIL&&configured.ALERT_TO_EMAIL.toLowerCase()===env.ALERT_OWNER_EMAIL.toLowerCase();
 return storageMigrationAPI(request,env,{
  confirmedFrozen:true,freezeToken:env.TAHOE_MIGRATION_TOKEN,
  sourceId:env.TAHOE_MIGRATION_SOURCE_ID,targetId:SITE_STORAGE_ID,
  migrationId:env.MONITOR_MIGRATION_ID,manifestDigest:env.MONITOR_MIGRATION_DIGEST,
  credentialContinuityVerified:continuity,
  quarantineTargetTables:['monitor_settings','road_state','monitor_runs','monitor_locks','monitor_schema'],
  verificationPagesPerCall:12
 });
}
