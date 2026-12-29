// Offline, authenticated maintenance tooling. Never expose this module on public routes.
// Snapshots contain private subscriber/receipt data; callers must stream them privately.
const FORMAT='tahoe-storage-v1';
const APP_TABLES=['evidence_cache','push_devices','push_poll','email_access_requests','delivery_schedule','email_outbox','monitor_locks','monitor_runs','monitor_schema','monitor_settings','road_events','road_state','subscribers'];
const REQUIRED=['email_outbox','monitor_locks','monitor_runs','monitor_settings','road_events','road_state','subscribers'];
const JOURNALS=['tahoe_migrations','d1_migrations','__drizzle_migrations','__appgarden_migrations'];
const INTERNAL='monitor_storage_migration';
const PAGES='monitor_storage_migration_pages';
const q=s=>'"'+String(s).replaceAll('"','""')+'"';
const canonical=x=>JSON.stringify(x);
const encoder=new TextEncoder();
const decimal=x=>{if(!/^-?(0|[1-9][0-9]*)$/.test(String(x)))throw Error('Invalid SQLite integer');return String(x)};
const equal=(a,b)=>canonical(a)===canonical(b);
const all=async(db,sql,args=[])=>{const r=await db.prepare(sql).bind(...args).all();if(r.success===false)throw Error('Database read failed');return r.results||[]};
const first=async(db,sql,args=[])=>await db.prepare(sql).bind(...args).first();
const statement=(db,sql,args=[])=>db.prepare(sql).bind(...args);
async function hash(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(canonical(value))))].map(b=>b.toString(16).padStart(2,'0')).join('')}
function maintenance(options){if(options?.confirmedFrozen!==true||!options?.freezeToken||!options?.sourceId)throw Error('Explicit writer/sender freeze and source identity required')}
function id(value){if(!/^[a-z0-9]{8,32}$/.test(value||''))throw Error('Migration ID must be 8–32 lowercase letters/digits');return value}
function stage(migrationId,table){return '__tahoe_stage_'+id(migrationId)+'_'+table}
function backup(migrationId,table){return '__tahoe_backup_'+id(migrationId)+'_'+table}
function sourceArchive(migrationId,table){return '__tahoe_source_'+id(migrationId)+'_'+table}
function cloneTable(sql,name){
 const match=/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|\w+)\s*(\([\s\S]+)$/i.exec(sql||'');
 if(!match||/\b(WITHOUT\s+ROWID|REFERENCES|GENERATED)\b/i.test(sql))throw Error('Unsupported table definition requires explicit migration review');
 return 'CREATE TABLE '+q(name)+' '+match[1];
}
export async function inspectStorage(db,{additionalTables=[],requireApplication=true}={}){
 const known=new Set([...APP_TABLES,...JOURNALS,...additionalTables]);
 const entries=await all(db,"SELECT name,sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name");
 const unknown=entries.filter(t=>!known.has(t.name)&&t.name!==INTERNAL&&!/^__tahoe_(?:stage|backup|source)_[a-z0-9]{8,32}_/.test(t.name)&&t.name!==PAGES);
 if(unknown.length)throw Error('Unreviewed tables: '+unknown.map(t=>t.name).join(','));
 for(const name of requireApplication?REQUIRED:[])if(!entries.some(t=>t.name===name))throw Error('Missing source table: '+name);
 const triggers=await all(db,"SELECT name FROM sqlite_schema WHERE type='trigger'");
 if(triggers.length)throw Error('Triggers require explicit migration review');
 // Host migration journals stay canonical on the target. They may not have
 // implicit rowids and must never be cloned or renamed during app promotion.
 const tables=[];const selected=entries.filter(t=>known.has(t.name)&&(requireApplication||!JOURNALS.includes(t.name)));
 for(let offset=0;offset<selected.length;offset+=12){
  const chunk=selected.slice(offset,offset+12),queries=[];
  for(const t of chunk){cloneTable(t.sql,'validation');queries.push(statement(db,'PRAGMA table_info('+q(t.name)+')'),statement(db,"SELECT name,sql FROM sqlite_schema WHERE type='index' AND tbl_name=? AND sql IS NOT NULL ORDER BY name",[t.name]),statement(db,'SELECT CAST(COUNT(*) AS TEXT) count,CAST(MIN(rowid) AS TEXT) first,CAST(MAX(rowid) AS TEXT) last FROM '+q(t.name)))}
  const result=await db.batch(queries);
  for(let i=0;i<chunk.length;i++){
   const columns=(result[i*3].results||[]).map(c=>({name:c.name,type:c.type,notnull:c.notnull,dflt_value:c.dflt_value,pk:c.pk}));
   if(columns.some(c=>['rowid','_rowid_','oid'].includes(c.name.toLowerCase())))throw Error('Shadowed SQLite rowid unsupported');
   tables.push({...chunk[i],columns,indexes:result[i*3+1].results||[],...result[i*3+2].results[0]});
  }
 }
 return tables;
}
function selectColumns(columns){return columns.flatMap((c,i)=>['typeof('+q(c.name)+') AS '+q('t'+i),"CASE typeof("+q(c.name)+") WHEN 'integer' THEN CAST("+q(c.name)+" AS TEXT) WHEN 'real' THEN printf('%!.17g',"+q(c.name)+") WHEN 'blob' THEN hex("+q(c.name)+') ELSE '+q(c.name)+' END AS '+q('v'+i)]).join(',')}
async function readPage(db,table,cursor,limit,physical=table.name){
 const args=[];let where='';if(cursor!==null){where=' WHERE rowid>CAST(? AS INTEGER)';args.push(decimal(cursor))}args.push(limit);
 const rows=await all(db,'SELECT CAST(rowid AS TEXT) AS sequence,'+selectColumns(table.columns)+' FROM '+q(physical)+where+' ORDER BY rowid LIMIT ?',args);
 return rows.map(r=>({rowid:decimal(r.sequence),cells:table.columns.map((_,i)=>[r['t'+i],r['v'+i]])}));
}
function validRow(row,table){
 decimal(row.rowid);if(!Array.isArray(row.cells)||row.cells.length!==table.columns.length)throw Error('Column count mismatch');
 for(const [type,value] of row.cells){if(!['null','integer','real','text','blob'].includes(type))throw Error('Invalid SQLite type');if(type==='null'&&value!==null)throw Error('Invalid null');if(type==='integer')decimal(value);if(type==='real'&&(!Number.isFinite(Number(value))||typeof value!=='string'))throw Error('Invalid real');if(['text','blob'].includes(type)&&typeof value!=='string')throw Error('Invalid text/blob');if(type==='blob'&&!/^(?:[0-9A-F]{2})*$/.test(value))throw Error('Invalid blob')}
}
async function tableReceipt(db,table,pageRows,physical=table.name){
 let cursor=null,pages=0,count=0,chain=await hash({table:table.name,columns:table.columns});
 while(true){const rows=await readPage(db,table,cursor,pageRows,physical);if(!rows.length)break;for(const row of rows)validRow(row,table);chain=await hash({previous:chain,rows});count+=rows.length;pages++;cursor=rows.at(-1).rowid}
 return {name:table.name,count:String(count),last:cursor,pages,digest:chain};
}
// No total-row cap. Whole rows/pages are hashed; exhaustion/errors never produce a complete manifest.
export async function* exportStorage(db,options){
 maintenance(options);const migrationId=id(options.migrationId),pageRows=options.pageRows??50,maxPageBytes=options.maxPageBytes??1500000;
 if(!Number.isInteger(pageRows)||pageRows<1||pageRows>200)throw Error('Invalid page size');
 const tables=await inspectStorage(db,options);
 const active=await first(db,'SELECT name FROM monitor_locks WHERE expires>? LIMIT 1',[Date.now()]);if(active)throw Error('Active source lease; wait for frozen writers to finish');
 if(options.normalization)await verifyNormalization(db,options.normalization,options.sourceId);
 const header={format:FORMAT,migrationId,sourceId:options.sourceId,freezeHash:await hash(options.freezeToken),pageRows,tables,rowidProvenance:options.normalization||{mode:'original-source-rowids'}};
 yield {type:'header',header};
 const receipts=[];
 for(const table of tables){
  let cursor=null,number=0,count=0,chain=await hash({table:table.name,columns:table.columns});
  while(true){const rows=await readPage(db,table,cursor,pageRows);if(!rows.length)break;for(const row of rows)validRow(row,table);if(encoder.encode(canonical(rows)).length>maxPageBytes)throw Error('Page exceeds transport limit; restart with smaller pageRows or an explicitly reviewed byte limit');
   const page={migrationId,table:table.name,number,after:cursor,rows};const digest=await hash(page);yield {type:'page',page,digest};chain=await hash({previous:chain,rows});count+=rows.length;number++;cursor=rows.at(-1).rowid;
  }
  const receipt={name:table.name,count:String(count),last:cursor,pages:number,digest:chain};
  if(receipt.count!==table.count||receipt.last!==table.last)throw Error('Source changed during export');receipts.push(receipt);
 }
 // A second complete pass detects in-place edits, including frozen outbox receipt changes.
 for(let i=0;i<tables.length;i++)if(!equal(receipts[i],await tableReceipt(db,tables[i],pageRows)))throw Error('Source changed during export verification');
 const inventory=await inspectStorage(db,options);if(!equal(tables,inventory))throw Error('Source schema/inventory changed');
 const manifest={format:FORMAT,migrationId,sourceId:options.sourceId,headerDigest:await hash(header),tables:receipts,sourceComplete:true};
 yield {type:'manifest',manifest,digest:await hash(manifest)};
}
async function transfer(db,migrationId){return await first(db,'SELECT * FROM '+q(INTERNAL)+' WHERE id=?',[id(migrationId)])}
export async function beginImport(db,header,options){
 maintenance(options);id(header.migrationId);if(header.format!==FORMAT||header.sourceId!==options.sourceId||header.freezeHash!==await hash(options.freezeToken))throw Error('Snapshot identity/freeze mismatch');
 if(header.tables.some(t=>!APP_TABLES.includes(t.name)&&!JOURNALS.includes(t.name)&&!(options.additionalTables||[]).includes(t.name)))throw Error('Unreviewed import table');
 for(const required of REQUIRED)if(!header.tables.some(t=>t.name===required))throw Error('Incomplete application inventory');
 await first(db,'SELECT id FROM '+q(INTERNAL)+' LIMIT 1');await first(db,'SELECT migration_id FROM '+q(PAGES)+' LIMIT 1');
 const old=await transfer(db,header.migrationId);if(old){if(old.header!==canonical(header))throw Error('Migration ID reused for a different snapshot');return {resumed:true,state:old.state}}
 const statements=header.tables.map(t=>statement(db,cloneTable(t.sql,stage(header.migrationId,t.name))));
 statements.push(statement(db,'INSERT INTO '+q(INTERNAL)+'(id,header,state) VALUES(?,?,?)',[header.migrationId,canonical(header),'staging']));
 await db.batch(statements);return {resumed:false,state:'staging'};
}
function bindCell([type,value]){if(type==='blob'){const bytes=new Uint8Array(value.length/2);for(let i=0;i<bytes.length;i++)bytes[i]=parseInt(value.slice(i*2,i*2+2),16);return bytes}return value}
export async function importPage(db,envelope){
 const {page,digest}=envelope;if(await hash(page)!==digest)throw Error('Page digest mismatch');const record=await transfer(db,page.migrationId);if(!record||record.state!=='staging')throw Error('Import is not staging');
 const header=JSON.parse(record.header),table=header.tables.find(t=>t.name===page.table);if(!table||!Number.isSafeInteger(page.number)||page.number<0||!Array.isArray(page.rows)||!page.rows.length||page.rows.length>header.pageRows)throw Error('Invalid page');
 const previous=await first(db,'SELECT digest,receipt FROM "monitor_storage_migration_pages" WHERE migration_id=? AND table_name=? AND page_number=?',[page.migrationId,page.table,page.number]);
 if(previous){if(previous.digest!==digest)throw Error('Conflicting page retry');return {replayed:true}}
 const last=await first(db,'SELECT page_number,receipt FROM "monitor_storage_migration_pages" WHERE migration_id=? AND table_name=? ORDER BY page_number DESC LIMIT 1',[page.migrationId,page.table]);
 if((last?last.page_number+1:0)!==page.number||(last?JSON.parse(last.receipt).last:null)!==page.after)throw Error('Out-of-order page');
 let cursor=page.after===null?null:BigInt(decimal(page.after));const writes=[];
 for(const row of page.rows){validRow(row,table);if(cursor!==null&&BigInt(row.rowid)<=cursor)throw Error('Unordered rowids');cursor=BigInt(row.rowid);
  const expressions=row.cells.map(([type])=>type==='integer'?'CAST(? AS INTEGER)':type==='real'?'CAST(? AS REAL)':'?');
  writes.push(statement(db,'INSERT INTO '+q(stage(page.migrationId,table.name))+'(rowid,'+table.columns.map(c=>q(c.name)).join(',')+') SELECT CAST(? AS INTEGER),'+expressions.join(',')+' WHERE EXISTS(SELECT 1 FROM '+q(INTERNAL)+' WHERE id=? AND state=?)',[row.rowid,...row.cells.map(bindCell),page.migrationId,'staging']));
 }
 const receipt={last:page.rows.at(-1).rowid,count:page.rows.length};writes.push(statement(db,'INSERT INTO "monitor_storage_migration_pages" SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM '+q(INTERNAL)+' WHERE id=? AND state=?)',[page.migrationId,page.table,page.number,digest,canonical(receipt),page.migrationId,'staging']));
 const committed=await db.batch(writes);if(committed.at(-1).meta?.changes!==1)throw Error('Import is not staging');return {replayed:false,count:page.rows.length};
}
// Re-read actual staged rows, not merely submitted page receipts. This also detects tampering.
export async function verifyImport(db,envelope,options){
 maintenance(options);const {manifest,digest}=envelope;if(await hash(manifest)!==digest||manifest.sourceComplete!==true)throw Error('Incomplete/corrupt manifest');
 const record=await transfer(db,manifest.migrationId);if(!record||record.state!=='staging')throw Error('Import is not staging');const header=JSON.parse(record.header);
 if(manifest.headerDigest!==await hash(header)||manifest.sourceId!==options.sourceId||header.freezeHash!==await hash(options.freezeToken)||manifest.tables.length!==header.tables.length)throw Error('Manifest identity mismatch');
 for(let i=0;i<header.tables.length;i++){const table=header.tables[i],actual=await tableReceipt(db,table,header.pageRows,stage(header.migrationId,table.name));if(!equal(actual,manifest.tables[i]))throw Error('Staged table verification failed: '+table.name)}
 const eventStage=q(stage(header.migrationId,'road_events')),subscriberStage=q(stage(header.migrationId,'subscribers'));
 const bad=await first(db,'SELECT id FROM '+subscriberStage+' WHERE cursor<0 OR cursor>COALESCE((SELECT MAX(rowid) FROM '+eventStage+'),0) LIMIT 1');if(bad)throw Error('Subscriber cursor outside preserved event sequence');
 await db.batch([statement(db,'UPDATE '+q(INTERNAL)+' SET manifest=?,state=? WHERE id=? AND state=?',[canonical({manifest,digest}),'verified',header.migrationId,'staging'])]);
 return {verified:true,manifestDigest:digest,tables:manifest.tables.map(({name,count})=>({name,count}))};
}
// All target state must be contained. The sole rowid exception is an audited,
// caught-up event frontier with no native private state; original rows stay backed up.
async function assessTarget(db,migrationId){
 const record=await transfer(db,migrationId);if(!record)throw Error('Unknown migration');const header=JSON.parse(record.header),existing=await inspectStorage(db,{requireApplication:false});const issues=[];let nativeEventReconciliation=null;
 const provenance=header.rowidProvenance,normalization=provenance?.receipt,verifiedManifest=record.manifest?JSON.parse(record.manifest):null;
 const normalized=record.state==='verified'&&normalization?.mode==='caught-up-frontier-normalized'&&normalization.profiles?.length===1&&header.tables.find(t=>t.name==='subscribers')?.count==='1'&&provenance.digest===await hash(normalization)&&verifiedManifest?.manifest?.headerDigest===await hash(header)&&verifiedManifest.digest===await hash(verifiedManifest.manifest);
 const privateEmpty=['subscribers','email_outbox','delivery_schedule'].every(name=>existing.find(t=>t.name===name)?.count==='0');
 for(const target of existing.filter(t=>!JOURNALS.includes(t.name))){const source=header.tables.find(t=>t.name===target.name);if(!source){if(target.count!=='0')issues.push({table:target.name,reason:'target-only table data'});continue}if(target.columns.some(c=>!source.columns.some(s=>s.name===c.name&&s.type.toUpperCase()===c.type.toUpperCase()))){issues.push({table:target.name,reason:'column mismatch'});continue}
  // Explicit BINARY avoids a future NOCASE collation treating changed text as equal.
  const matches=target.columns.map(c=>'typeof(s.'+q(c.name)+')=typeof(t.'+q(c.name)+') AND (s.'+q(c.name)+' COLLATE BINARY IS t.'+q(c.name)+' COLLATE BINARY)').join(' AND ');
  const sameColumns=equal(target.columns.map(c=>[c.name,c.type.toUpperCase()]),source.columns.map(c=>[c.name,c.type.toUpperCase()]));
  if(target.name==='road_events'&&normalized&&privateEmpty&&sameColumns&&BigInt(target.count)<=1000n&&BigInt(target.count)>0n){
   const mapping=await all(db,'SELECT t.id AS eventId,CAST(t.rowid AS TEXT) AS originalRowid,CAST(s.rowid AS TEXT) AS importedRowid FROM '+q(target.name)+' t LEFT JOIN '+q(stage(migrationId,target.name))+' s ON s.id COLLATE BINARY=t.id COLLATE BINARY AND '+matches+' ORDER BY t.rowid LIMIT 1001');
   const missing=mapping.find(row=>row.importedRowid===null);
   if(missing||String(mapping.length)!==target.count){issues.push({table:target.name,reason:'unmerged target record',...(missing?{rowid:missing.originalRowid}:{})});continue}
   const mode='native-event-id-contained-after-caught-up-normalization';
   nativeEventReconciliation={mode,count:mapping.length,sourceNormalizationDigest:provenance.digest,mappingDigest:await hash({mode,mapping}),mapping,retainedBackup:backup(migrationId,target.name)};
   continue;
  }
  const row=await first(db,'SELECT CAST(t.rowid AS TEXT) sequence FROM '+q(target.name)+' t WHERE NOT EXISTS(SELECT 1 FROM '+q(stage(migrationId,target.name))+' s WHERE s.rowid=t.rowid AND '+matches+') LIMIT 1');if(row)issues.push({table:target.name,reason:'unmerged target record',rowid:row.sequence});
 }
 return {issues,nativeEventReconciliation};
}
export async function targetConflicts(db,migrationId){return (await assessTarget(db,migrationId)).issues}

export async function promoteImport(db,migrationId,options){
 maintenance(options);if(options.credentialContinuityVerified!==true||!options.targetId)throw Error('Credential continuity and target identity required');
 const record=await transfer(db,migrationId);if(!record||record.state!=='verified')throw Error('Verified import required');const header=JSON.parse(record.header),envelope=JSON.parse(record.manifest);
 if(header.sourceId!==options.sourceId||header.freezeHash!==await hash(options.freezeToken))throw Error('Promotion identity mismatch');
 // Verify again immediately before promotion; writers must remain frozen until completion.
 if(options.stagingLockedAfterVerification!==true)for(let i=0;i<header.tables.length;i++)if(!equal(envelope.manifest.tables[i],await tableReceipt(db,header.tables[i],header.pageRows,stage(migrationId,header.tables[i].name))))throw Error('Verified staging data changed');
 const assessment=await assessTarget(db,migrationId),conflicts=assessment.issues;
 const quarantine=options.quarantineTargetTables||[];
 if(quarantine.some(t=>!['monitor_runs','road_state','monitor_settings','monitor_locks','monitor_schema',...JOURNALS].includes(t)))throw Error('History, subscriptions and mail may not be quarantined instead of reconciled');
 const unresolved=conflicts.filter(c=>!quarantine.includes(c.table));if(unresolved.length)throw Error('Unmerged target records prevent promotion: '+unresolved.map(x=>x.table).join(','));
 const existing=await inspectStorage(db,{requireApplication:false}),writes=[];
 for(const table of existing.filter(t=>!JOURNALS.includes(t.name))){for(const index of table.indexes)writes.push(statement(db,'DROP INDEX '+q(index.name)));writes.push(statement(db,'ALTER TABLE '+q(table.name)+' RENAME TO '+q(backup(migrationId,table.name))))}
 for(const table of header.tables){const journal=JOURNALS.includes(table.name);writes.push(statement(db,'ALTER TABLE '+q(stage(migrationId,table.name))+' RENAME TO '+q(journal?sourceArchive(migrationId,table.name):table.name)));if(!journal)for(const index of table.indexes)writes.push(statement(db,index.sql))}
 const proof={format:FORMAT,migrationId,sourceId:header.sourceId,targetId:options.targetId,manifestDigest:envelope.digest,rowidProvenance:header.rowidProvenance,nativeEventReconciliation:assessment.nativeEventReconciliation,sourceComplete:true,ledgerVerified:true,credentialContinuityVerified:true,sourceJournalArchives:header.tables.filter(t=>JOURNALS.includes(t.name)).map(t=>sourceArchive(migrationId,t.name)),quarantinedTargetTables:conflicts.filter(c=>quarantine.includes(c.table)).map(c=>c.table),promotedAt:new Date().toISOString()};
 writes.push(statement(db,'UPDATE '+q(INTERNAL)+' SET state=?,proof=? WHERE id=? AND state=?',['promoted',canonical(proof),migrationId,'verified']));
 await db.batch(writes);return proof;
}
export async function readMigrationProof(db,{targetId,migrationId,manifestDigest}={}){
 if(!targetId||!migrationId||!manifestDigest)return null;
 try{const row=await first(db,'SELECT proof FROM '+q(INTERNAL)+' WHERE id=? AND state=?',[id(migrationId),'promoted']);if(!row)return null;const proof=JSON.parse(row.proof);return proof.sourceComplete===true&&proof.ledgerVerified===true&&proof.credentialContinuityVerified===true&&proof.targetId===targetId&&proof.manifestDigest===manifestDigest?proof:null}catch{return null}
}

// Exceptional SQL-dump recovery: preserve a proved 'everything consumed' boundary,
// not fictitious original rowids. This only mutates an offline reconstruction.
export async function normalizeCaughtUpDump(db,options){
 maintenance(options);
 const attest=options.frontierAudit;
 if(options.reconstructedCopy!==true||!/^([a-f0-9]{64})$/.test(options.officialExportSha256||'')||!attest||attest.allEventWritersUseObservationTime!==true||attest.noDelayedOrManualBackfillAfterBoundary!==true||attest.allRecoveredEventsCommittedBeforeBoundary!==true||attest.sourceFrozenBeforeFinalExport!==true||attest.cursorInitializedAtEventFrontier!==true)throw Error('Explicit scoped frontier audit and original export digest required');
 const inventory=await inspectStorage(db),eventTable=inventory.find(t=>t.name==='road_events');
 const profiles=await all(db,'SELECT id,created,updated,CAST(cursor AS TEXT) cursor FROM subscribers ORDER BY id');
 if(profiles.length!==1)throw Error('Scoped normalization requires exactly one audited profile');
 const boundary=profiles[0].created,boundaryMs=Date.parse(boundary);if(!Number.isFinite(boundaryMs)||new Date(boundaryMs).toISOString()!==boundary)throw Error('Invalid profile creation boundary');
 const minimumMarginMs=options.minimumCompletedRunMarginMs??600000;if(!Number.isSafeInteger(minimumMarginMs)||minimumMarginMs<600000)throw Error('Completed-run margin must be at least ten minutes');
 const unfinished=await first(db,"SELECT id FROM email_outbox WHERE state NOT IN ('accepted','included') OR provider_id IS NULL OR length(trim(provider_id))=0 LIMIT 1");if(unfinished)throw Error('Pending, held or uncertain mail prevents scoped normalization');
 if(BigInt(decimal(profiles[0].cursor))<BigInt(eventTable.count))throw Error('Original cursor cannot prove recovered frontier');
 let cursor=null,chain=await hash({table:eventTable.name,columns:eventTable.columns,mode:'reconstructed-rowids'}),latest=null,count=0;
 const timeColumn=eventTable.columns.findIndex(c=>c.name==='time');
 while(true){const rows=await readPage(db,eventTable,cursor,100);if(!rows.length)break;for(const row of rows){const [type,time]=row.cells[timeColumn],ms=Date.parse(time);if(type!=='text'||!Number.isFinite(ms)||new Date(ms).toISOString()!==time||ms>boundaryMs-minimumMarginMs)throw Error('An event does not precede the proven completed-run boundary');if(!latest||time>latest)latest=time}chain=await hash({previous:chain,rows});count+=rows.length;cursor=rows.at(-1).rowid}
 const newCursor=cursor||'0';
 const receipt={format:FORMAT,mode:'caught-up-frontier-normalized',sourceId:options.sourceId,officialExportSha256:options.officialExportSha256,eventCount:String(count),eventDigest:chain,latestObservation:latest,profileCreated:boundary,profileUpdated:profiles[0].updated,minimumCompletedRunMarginMs:minimumMarginMs,profiles:[{id:profiles[0].id,originalCursor:profiles[0].cursor,normalizedCursor:newCursor}],audit:{...attest},normalizedAt:new Date().toISOString()};
 const digest=await hash(receipt);
 await db.batch([statement(db,'UPDATE subscribers SET cursor=CAST(? AS INTEGER) WHERE id=? AND CAST(cursor AS TEXT)=?',[newCursor,profiles[0].id,profiles[0].cursor])]);
 return {receipt,digest};
}

async function verifyNormalization(db,normalization,sourceId){
 const r=normalization.receipt;
 if(await hash(r)!==normalization.digest||r.sourceId!==sourceId||r.mode!=='caught-up-frontier-normalized')throw Error('Normalization receipt mismatch');
 const table=(await inspectStorage(db)).find(t=>t.name==='road_events');let cursor=null,count=0,chain=await hash({table:table.name,columns:table.columns,mode:'reconstructed-rowids'});
 while(true){const rows=await readPage(db,table,cursor,100);if(!rows.length)break;chain=await hash({previous:chain,rows});count+=rows.length;cursor=rows.at(-1).rowid}
 const profiles=await all(db,'SELECT id,created,updated,CAST(cursor AS TEXT) cursor FROM subscribers ORDER BY id');
 const unfinished=await first(db,"SELECT id FROM email_outbox WHERE state NOT IN ('accepted','included') OR provider_id IS NULL OR length(trim(provider_id))=0 LIMIT 1");
 if(unfinished||chain!==r.eventDigest||String(count)!==r.eventCount||profiles.length!==r.profiles.length||profiles.some((p,i)=>p.id!==r.profiles[i].id||p.cursor!==r.profiles[i].normalizedCursor||p.created!==r.profileCreated||p.updated!==r.profileUpdated))throw Error('Normalized frontier changed before export');
}

// Root supplies the fixed source/target/freeze plan. Client JSON cannot override it.
// This temporary transport is inert without an unexpired owner-only credential.
export async function storageMigrationAPI(request,env,plan){
 const deny=(status,error)=>Response.json({error},{status,headers:{'Cache-Control':'no-store'}});
 if(new URL(request.url).pathname!=='/api/private/storage-migration')return deny(404,'Not found');
 if(request.method!=='POST')return deny(405,'Method not allowed');
 const token=env.TAHOE_MIGRATION_TOKEN,created=Date.parse(env.TAHOE_MIGRATION_CREATED_AT),expires=Date.parse(env.TAHOE_MIGRATION_EXPIRES_AT),now=Date.now();
 if(typeof token!=='string'||token.length<32||!Number.isFinite(created)||!Number.isFinite(expires)||created>now||expires<=now||expires-created>86400000||created<now-86400000)return deny(403,'Migration access disabled');
 const expected='Bearer '+token,provided=request.headers.get('Authorization')||'';let diff=expected.length^provided.length;for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^(provided.charCodeAt(i)||0);if(diff)return deny(403,'Forbidden');
 if(request.headers.has('Origin'))return deny(403,'Browser-origin migration requests denied');
 try{
  const declared=Number(request.headers.get('Content-Length'));if(Number.isFinite(declared)&&declared>1800000)return deny(413,'Migration page too large');
  const reader=request.body?.getReader(),chunks=[];let bytes=0;if(reader)while(true){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;if(bytes>1800000){await reader.cancel();return deny(413,'Migration page too large')}chunks.push(chunk.value)}
  const joined=new Uint8Array(bytes);let position=0;for(const chunk of chunks){joined.set(chunk,position);position+=chunk.byteLength}const body=JSON.parse(new TextDecoder().decode(joined));const db=env.DB;
  const suppliedId=body.action==='begin'?body.header?.migrationId:body.action==='page'?body.envelope?.page?.migrationId:body.action==='verify'?body.envelope?.manifest?.migrationId:plan.migrationId;
  if(suppliedId!==plan.migrationId)return deny(409,'Migration ID differs from the fixed plan');
  if(body.action==='verify'&&body.envelope?.digest!==plan.manifestDigest)return deny(409,'Manifest differs from the fixed plan');
  let result;
  if(body.action==='begin')result=await beginImport(db,body.header,plan);
  else if(body.action==='page')result=await importPage(db,body.envelope);
  else if(body.action==='verify')result=await verifyImportStep(db,body.envelope,plan);
  else if(body.action==='conflicts')result=await targetConflicts(db,plan.migrationId);
  else if(body.action==='promote')result=await promoteImport(db,plan.migrationId,{...plan,stagingLockedAfterVerification:true});
  else if(body.action==='proof')result=await readMigrationProof(db,{targetId:plan.targetId,migrationId:plan.migrationId,manifestDigest:plan.manifestDigest});
  else return deny(400,'Unknown migration action');
  return Response.json({ok:true,result},{headers:{'Cache-Control':'no-store'}});
 }catch(error){return deny(409,error.message||'Migration rejected')}
}

// Bounded native-Worker verifier. Import pages are locked once verification starts.
// Subsequent calls resume the durable hash cursor, never OFFSET/re-scan old pages.
export async function verifyImportStep(db,envelope,options){
 maintenance(options);const {manifest,digest}=envelope;if(await hash(manifest)!==digest||manifest.sourceComplete!==true)throw Error('Incomplete/corrupt manifest');
 const record=await transfer(db,manifest.migrationId);if(!record||!['staging','verifying','verified'].includes(record.state))throw Error('Import is not staging/verifying');const header=JSON.parse(record.header);
 if(manifest.headerDigest!==await hash(header)||manifest.sourceId!==options.sourceId||header.freezeHash!==await hash(options.freezeToken)||manifest.tables.length!==header.tables.length)throw Error('Manifest identity mismatch');
 if(record.state!=='staging'&&record.manifest!==canonical(envelope))throw Error('Conflicting verification manifest');
 if(record.state==='verified')return {verified:true,manifestDigest:digest};
 let progress=record.state==='verifying'?JSON.parse(record.proof):{tableIndex:0,cursor:null,pages:0,count:'0',chain:null};
 if(record.state==='staging'){await db.batch([statement(db,'UPDATE '+q(INTERNAL)+' SET manifest=?,proof=?,state=? WHERE id=? AND state=?',[canonical(envelope),canonical(progress),'verifying',manifest.migrationId,'staging'])]);const locked=await transfer(db,manifest.migrationId);if(locked.manifest!==canonical(envelope))throw Error('Conflicting verification manifest');if(locked.state==='verified')return {verified:true,manifestDigest:digest};progress=JSON.parse(locked.proof)}
 const maxPages=options.verificationPagesPerCall??12;if(!Number.isInteger(maxPages)||maxPages<1||maxPages>16)throw Error('Invalid verification work budget');let reads=0;
 while(progress.tableIndex<header.tables.length&&reads<maxPages){
  const table=header.tables[progress.tableIndex];if(progress.chain===null)progress.chain=await hash({table:table.name,columns:table.columns});
  const rows=await readPage(db,table,progress.cursor,header.pageRows,stage(header.migrationId,table.name));reads++;
  if(rows.length){progress.chain=await hash({previous:progress.chain,rows});progress.count=String(BigInt(progress.count)+BigInt(rows.length));progress.pages++;progress.cursor=rows.at(-1).rowid}
  else{const actual={name:table.name,count:progress.count,last:progress.cursor,pages:progress.pages,digest:progress.chain};if(!equal(actual,manifest.tables[progress.tableIndex]))throw Error('Staged table verification failed: '+table.name);progress={tableIndex:progress.tableIndex+1,cursor:null,pages:0,count:'0',chain:null}}
 }
 const complete=progress.tableIndex===header.tables.length;
 if(complete){const bad=await first(db,'SELECT id FROM '+q(stage(header.migrationId,'subscribers'))+' WHERE cursor<0 OR cursor>COALESCE((SELECT MAX(rowid) FROM '+q(stage(header.migrationId,'road_events'))+'),0) LIMIT 1');if(bad)throw Error('Subscriber cursor outside preserved event sequence')}
 await db.batch([statement(db,'UPDATE '+q(INTERNAL)+' SET proof=?,state=? WHERE id=? AND state=?',[complete?null:canonical(progress),complete?'verified':'verifying',manifest.migrationId,'verifying'])]);
 return {verified:complete,manifestDigest:digest,tablesVerified:progress.tableIndex,totalTables:header.tables.length,reads};
}
