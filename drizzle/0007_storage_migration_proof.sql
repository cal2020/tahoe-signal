CREATE TABLE `monitor_storage_migration` (
	`id` text PRIMARY KEY NOT NULL,
	`header` text NOT NULL,
	`manifest` text,
	`proof` text,
	`state` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `monitor_storage_migration_pages` (
	`migration_id` text NOT NULL,
	`table_name` text NOT NULL,
	`page_number` integer NOT NULL,
	`digest` text NOT NULL,
	`receipt` text NOT NULL,
	PRIMARY KEY(`migration_id`, `table_name`, `page_number`)
);
