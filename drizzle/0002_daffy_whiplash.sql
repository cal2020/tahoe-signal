ALTER TABLE `road_events` ADD `published` text;--> statement-breakpoint
CREATE INDEX `events_resort_published` ON `road_events` (`road`,`published`);--> statement-breakpoint
ALTER TABLE `monitor_settings` ADD `resorts` text DEFAULT '["heavenly","kirkwood"]' NOT NULL;--> statement-breakpoint
ALTER TABLE `monitor_settings` ADD `resort_kinds` text DEFAULT '["lifts","access","parking"]' NOT NULL;