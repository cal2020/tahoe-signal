// Additive upgrades are gated by a durable version marker, not by requests or
// an ephemeral isolate cache alone. Existing events and subscriptions are kept.
const SCHEMA_VERSION='free-safe-v1';
const schemaReady=new WeakSet(),schemaPending=new WeakMap();
export const schemaUpgrades=[
 "CREATE INDEX IF NOT EXISTS `events_operations_order` ON `road_events` (`road`,COALESCE(published,time)) WHERE kind IN ('operations-post','operations-baseline')",
 "CREATE INDEX IF NOT EXISTS `events_recent_visible` ON `road_events` (`time`) WHERE kind <> 'operations-baseline'",
 "CREATE INDEX IF NOT EXISTS `email_attempted_window` ON `email_outbox` (`first_attempt`,`id`) WHERE attempts > 0",
 "CREATE INDEX IF NOT EXISTS `email_queued_order` ON `email_outbox` (`subscriber_id`,`created`,`id`,`event_id`) WHERE state = 'queued' AND attempts = 0",
 "CREATE TABLE IF NOT EXISTS `delivery_schedule` (\n `subscriber_id` text PRIMARY KEY NOT NULL,\n `last_prepared` integer DEFAULT 0 NOT NULL,\n `next_prepare` integer\n)",
 "CREATE INDEX IF NOT EXISTS `delivery_schedule_due` ON `delivery_schedule` (`next_prepare`,`last_prepared`,`subscriber_id`)",
 "INSERT OR IGNORE INTO `delivery_schedule` (`subscriber_id`,`last_prepared`,`next_prepare`)\n SELECT subscriber_id,0,0 FROM email_outbox WHERE state IN ('queued','retry') GROUP BY subscriber_id"
];
export async function ensureMonitorSchema(db,cacheKey=db){
 if(schemaReady.has(cacheKey))return;
 if(schemaPending.has(cacheKey))return schemaPending.get(cacheKey);
 const task=(async()=>{
  const found=await db.batch([
   db.prepare('CREATE TABLE IF NOT EXISTS monitor_schema(version TEXT PRIMARY KEY NOT NULL,applied TEXT NOT NULL)').bind(),
   db.prepare('SELECT version FROM monitor_schema WHERE version=?').bind(SCHEMA_VERSION)
  ]);
  if(!found[1].results?.length)await db.batch([
   ...schemaUpgrades.map(sql=>db.prepare(sql).bind()),
   db.prepare('INSERT OR IGNORE INTO monitor_schema(version,applied) VALUES(?,?)').bind(SCHEMA_VERSION,new Date().toISOString())
  ]);
  schemaReady.add(cacheKey);
 })();
 schemaPending.set(cacheKey,task);
 try{return await task}finally{if(schemaPending.get(cacheKey)===task)schemaPending.delete(cacheKey)}
}
