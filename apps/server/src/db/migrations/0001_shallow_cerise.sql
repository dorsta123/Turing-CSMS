CREATE TABLE `domain_events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`occurred_at` text NOT NULL,
	`recorded_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`charger_id` integer,
	`ocpp_transaction_id` integer,
	`payload` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `domain_events_by_charger` ON `domain_events` (`charger_id`,`seq`);--> statement-breakpoint
CREATE INDEX `domain_events_by_type` ON `domain_events` (`type`,`seq`);--> statement-breakpoint
CREATE TABLE `id_tags` (
	`id_tag` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'Accepted' NOT NULL,
	`label` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "id_tags_status" CHECK("id_tags"."status" in ('Accepted', 'Blocked'))
);
--> statement-breakpoint
CREATE TABLE `meter_values` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ocpp_transaction_id` integer,
	`charger_id` integer NOT NULL,
	`connector_id` integer,
	`sampled_at` text NOT NULL,
	`received_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`measurand` text NOT NULL,
	`phase` text,
	`unit` text,
	`context` text,
	`location` text,
	`value` real NOT NULL,
	FOREIGN KEY (`ocpp_transaction_id`) REFERENCES `transactions`(`ocpp_transaction_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`charger_id`) REFERENCES `chargers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `meter_values_by_transaction` ON `meter_values` (`ocpp_transaction_id`,`sampled_at`);--> statement-breakpoint
CREATE INDEX `meter_values_by_charger` ON `meter_values` (`charger_id`,`sampled_at`);--> statement-breakpoint
CREATE TABLE `transactions` (
	`ocpp_transaction_id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`charger_id` integer NOT NULL,
	`connector_id` integer,
	`id_tag` text,
	`meter_start` integer,
	`meter_stop` integer,
	`started_at` text,
	`stopped_at` text,
	`started_received_at` text,
	`stopped_received_at` text,
	`stop_reason` text,
	`energy_wh` integer,
	`status` text DEFAULT 'Active' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`charger_id`) REFERENCES `chargers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "transactions_status" CHECK("transactions"."status" in ('Active', 'Completed', 'Orphaned'))
);
--> statement-breakpoint
CREATE INDEX `transactions_active` ON `transactions` (`status`,`charger_id`);--> statement-breakpoint
CREATE INDEX `transactions_by_charger` ON `transactions` (`charger_id`,`started_at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_commands` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`charger_id` integer NOT NULL,
	`action` text NOT NULL,
	`request_payload` text NOT NULL,
	`status` text DEFAULT 'Pending' NOT NULL,
	`response_payload` text,
	`error_code` text,
	`error_description` text,
	`onboarding_run_id` text,
	`approved_at` text,
	`approved_by` text,
	`fulfilled_at` text,
	`ocpp_transaction_id` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`resolved_at` text,
	`duration_ms` integer,
	FOREIGN KEY (`charger_id`) REFERENCES `chargers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "commands_status" CHECK("__new_commands"."status" in ('Pending', 'PendingApproval', 'Accepted', 'Rejected', 'TimedOut', 'Fulfilled', 'Error')),
	CONSTRAINT "commands_action_not_blank" CHECK(length(trim("__new_commands"."action")) > 0)
);
--> statement-breakpoint
-- Hand-corrected: drizzle-kit generated this copy selecting the four new
-- columns from the old table, which does not have them. The new columns are
-- omitted from both lists so they take their defaults (null) on existing rows.
INSERT INTO `__new_commands`("id", "charger_id", "action", "request_payload", "status", "response_payload", "error_code", "error_description", "onboarding_run_id", "created_at", "resolved_at", "duration_ms") SELECT "id", "charger_id", "action", "request_payload", "status", "response_payload", "error_code", "error_description", "onboarding_run_id", "created_at", "resolved_at", "duration_ms" FROM `commands`;--> statement-breakpoint
DROP TABLE `commands`;--> statement-breakpoint
ALTER TABLE `__new_commands` RENAME TO `commands`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `commands_by_charger` ON `commands` (`charger_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `commands_by_run` ON `commands` (`onboarding_run_id`);
--> statement-breakpoint
-- Hand-written: drizzle-kit does not generate views. The tall meter_values
-- table is faithful to OCPP's open-ended sampledValue[]; this pivots the two
-- measurands anything actually charts, so callers need no self-join.
CREATE VIEW `meter_readings` AS
SELECT
  `ocpp_transaction_id`,
  `sampled_at`,
  max(CASE WHEN `measurand` = 'Energy.Active.Import.Register' THEN `value` END) AS `energy_wh`,
  max(CASE WHEN `measurand` = 'Power.Active.Import' THEN `value` END) AS `power_w`
FROM `meter_values`
WHERE `phase` IS NULL
GROUP BY `ocpp_transaction_id`, `sampled_at`;
