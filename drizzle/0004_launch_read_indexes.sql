CREATE INDEX `events_operations_order` ON `road_events` (`road`,COALESCE(published,time)) WHERE kind IN ('operations-post','operations-baseline');--> statement-breakpoint
CREATE INDEX `events_recent_visible` ON `road_events` (`time`) WHERE kind <> 'operations-baseline';--> statement-breakpoint
CREATE INDEX `email_attempted_window` ON `email_outbox` (`first_attempt`,`id`) WHERE attempts > 0;