import {readMigrationProof} from './storage-migration.js';
import {resolveRelayConfiguration} from './scheduler.js';

export const SITE_STORAGE_ID='appgprj_6b0a3802b9f081919b0ebbdfde2cc458/DB';

// The public application and unattended writer share one promoted database.
// A configuration flag alone cannot authorize sending from a fresh ledger.
export async function managedStorageEnvironment(env,{email=true}={}){
 if(env.MONITOR_STORAGE_MODE!=='sites-managed')return env;
 if(!env.DB)throw Error('Managed archive database is not connected');
 const proof=await readMigrationProof(env.DB,{targetId:SITE_STORAGE_ID,migrationId:env.MONITOR_MIGRATION_ID,manifestDigest:env.MONITOR_MIGRATION_DIGEST});
 if(!proof)throw Error('Managed storage migration has not been verified');
 const local={...env,EMAIL_RELAY_URL:env.EMAIL_RELAY_URL||env.BACKGROUND_MONITOR_URL,BACKGROUND_MONITOR_URL:''};
 const configured=email?await resolveRelayConfiguration(local):local;
 return {...configured,BACKGROUND_MONITOR_URL:'',MONITOR_ENGINE:'sites-managed',MAIL_LEDGER_REQUIRED:true,MAIL_LEDGER_VERIFIED:proof.ledgerVerified===true};
}
