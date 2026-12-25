ALTER TABLE `custom_records` ADD `status` text;
--> statement-breakpoint
ALTER TABLE `custom_records` ADD `assignee_id` integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `custom_records_status_idx` ON `custom_records` (`section_key`,`status`);
