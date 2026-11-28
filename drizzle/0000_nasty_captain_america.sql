CREATE TABLE `road_events` (
	`id` text PRIMARY KEY NOT NULL,
	`road` text NOT NULL,
	`time` text NOT NULL,
	`previous_time` text,
	`old_status` text,
	`new_status` text NOT NULL,
	`old_report` text,
	`report` text NOT NULL,
	`source` text NOT NULL,
	`kind` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `events_time` ON `road_events` (`time`);--> statement-breakpoint
CREATE INDEX `events_road_time` ON `road_events` (`road`,`time`);--> statement-breakpoint
CREATE TABLE `monitor_locks` (
	`name` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `email_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`payload` text NOT NULL,
	`state` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`created` text NOT NULL,
	`first_attempt` text,
	`next_attempt` integer DEFAULT 0 NOT NULL,
	`provider_id` text,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `email_pending` ON `email_outbox` (`state`,`next_attempt`);--> statement-breakpoint
CREATE TABLE `road_state` (
	`road` text PRIMARY KEY NOT NULL,
	`hash` text NOT NULL,
	`status` text NOT NULL,
	`report` text NOT NULL,
	`observed` text NOT NULL,
	`changed` text NOT NULL,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `monitor_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`started` text NOT NULL,
	`finished` text,
	`status` text NOT NULL,
	`detail` text
);
--> statement-breakpoint
CREATE TABLE `monitor_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`roads` text NOT NULL,
	`email_enabled` integer DEFAULT 0 NOT NULL,
	`updated` text NOT NULL
);
