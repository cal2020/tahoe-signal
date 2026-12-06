CREATE INDEX IF NOT EXISTS `events_operations_order` ON `road_events` (`road`,COALESCE(published,time)) WHERE kind IN ('operations-post','operations-baseline');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `events_recent_visible` ON `road_events` (`time`) WHERE kind <> 'operations-baseline';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `email_attempted_window` ON `email_outbox` (`first_attempt`,`id`) WHERE attempts > 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `email_queued_order` ON `email_outbox` (`subscriber_id`,`created`,`id`,`event_id`) WHERE state = 'queued' AND attempts = 0;
