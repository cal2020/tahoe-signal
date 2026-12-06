CREATE TABLE IF NOT EXISTS `delivery_schedule` (
 `subscriber_id` text PRIMARY KEY NOT NULL,
 `last_prepared` integer DEFAULT 0 NOT NULL,
 `next_prepare` integer
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `delivery_schedule_due` ON `delivery_schedule` (`next_prepare`,`last_prepared`,`subscriber_id`);
--> statement-breakpoint
INSERT OR IGNORE INTO `delivery_schedule` (`subscriber_id`,`last_prepared`,`next_prepare`)
 SELECT subscriber_id,0,0 FROM email_outbox WHERE state IN ('queued','retry') GROUP BY subscriber_id;
