CREATE TABLE `subscribers` (
	`id` text PRIMARY KEY NOT NULL,
	`user_key` text,
	`email` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`preferences` text NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`created` text NOT NULL,
	`updated` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`last_scanned` text,
	`last_delivered` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscribers_user_key_unique` ON `subscribers` (`user_key`);--> statement-breakpoint
CREATE INDEX `subscribers_dispatch` ON `subscribers` (`enabled`,`last_scanned`);--> statement-breakpoint
ALTER TABLE `email_outbox` ADD `subscriber_id` text DEFAULT 'owner' NOT NULL;--> statement-breakpoint
ALTER TABLE `email_outbox` ADD `policy_stamp` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `email_subscriber_pending` ON `email_outbox` (`subscriber_id`,`state`,`next_attempt`);