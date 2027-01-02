CREATE TABLE IF NOT EXISTS `packages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uuid` text NOT NULL,
	`name` text NOT NULL,
	`service_id` integer NOT NULL,
	`sessions` integer NOT NULL,
	`price` integer NOT NULL,
	`valid_days` integer,
	`active` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `packages_uuid_unique` ON `packages` (`uuid`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `patient_packages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uuid` text NOT NULL,
	`patient_id` integer NOT NULL,
	`package_id` integer,
	`name` text NOT NULL,
	`service_id` integer NOT NULL,
	`sessions` integer NOT NULL,
	`used` integer DEFAULT 0 NOT NULL,
	`price` integer NOT NULL,
	`paid` integer DEFAULT 0 NOT NULL,
	`appointment_id` integer,
	`payment_id` integer,
	`purchased_at` integer NOT NULL,
	`expires_at` integer,
	`notes` text,
	`created_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `patient_packages_uuid_unique` ON `patient_packages` (`uuid`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `patient_packages_patient_idx` ON `patient_packages` (`patient_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `package_uses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`patient_package_id` integer NOT NULL,
	`appointment_id` integer,
	`used_at` integer NOT NULL,
	`note` text,
	`created_by` text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `package_uses_pp_idx` ON `package_uses` (`patient_package_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `staff_attendance` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`staff_id` integer NOT NULL,
	`date` text NOT NULL,
	`check_in` text,
	`check_out` text,
	`note` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `staff_attendance_day_unique` ON `staff_attendance` (`staff_id`,`date`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `staff_pay` (
	`staff_id` integer PRIMARY KEY NOT NULL,
	`monthly_salary` integer DEFAULT 0 NOT NULL,
	`hourly_rate` integer DEFAULT 0 NOT NULL,
	`include_commissions` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `staff_advances` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`staff_id` integer NOT NULL,
	`amount` integer NOT NULL,
	`date` text NOT NULL,
	`note` text,
	`payroll_id` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `payroll_payments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`staff_id` integer NOT NULL,
	`month` text NOT NULL,
	`amount` integer NOT NULL,
	`details` text DEFAULT '{}' NOT NULL,
	`expense_id` integer,
	`paid_at` integer NOT NULL,
	`created_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `payroll_staff_month_unique` ON `payroll_payments` (`staff_id`,`month`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `leads` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uuid` text NOT NULL,
	`name` text NOT NULL,
	`phone` text,
	`source` text DEFAULT 'instagram' NOT NULL,
	`interest` text,
	`status` text DEFAULT 'new' NOT NULL,
	`next_follow_up` text,
	`notes` text,
	`history` text DEFAULT '[]' NOT NULL,
	`patient_id` integer,
	`assignee_id` integer,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `leads_uuid_unique` ON `leads` (`uuid`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `leads_status_idx` ON `leads` (`status`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `sms_campaigns` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`filter` text DEFAULT '{}' NOT NULL,
	`text` text NOT NULL,
	`recipients` integer DEFAULT 0 NOT NULL,
	`sent` integer DEFAULT 0 NOT NULL,
	`failed` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'sending' NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL
);
