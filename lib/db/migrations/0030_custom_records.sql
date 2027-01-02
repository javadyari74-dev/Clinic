CREATE TABLE IF NOT EXISTS `custom_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uuid` text NOT NULL,
	`section_key` text NOT NULL,
	`patient_id` integer,
	`data` text DEFAULT '{}' NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `custom_records_uuid_unique` ON `custom_records` (`uuid`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `custom_records_section_idx` ON `custom_records` (`section_key`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `custom_records_patient_idx` ON `custom_records` (`patient_id`);
