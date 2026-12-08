CREATE TABLE `email_access_requests` (
	`request_id` text PRIMARY KEY NOT NULL,
	`subscriber_id` text NOT NULL,
	`email` text NOT NULL,
	`email_hash` text NOT NULL,
	`ip_hash` text NOT NULL,
	`preferences` text NOT NULL,
	`subscribe` integer DEFAULT 0 NOT NULL,
	`created` integer NOT NULL,
	`expires` integer NOT NULL,
	`used` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `email_access_created` ON `email_access_requests` (`created`);--> statement-breakpoint
CREATE INDEX `email_access_address` ON `email_access_requests` (`email_hash`,`created`);--> statement-breakpoint
CREATE INDEX `email_access_ip` ON `email_access_requests` (`ip_hash`,`created`);