CREATE TABLE `charger_config_keys` (
	`charger_id` integer NOT NULL,
	`key` text NOT NULL,
	`value` text,
	`readonly` integer DEFAULT false NOT NULL,
	`read_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`charger_id`, `key`),
	FOREIGN KEY (`charger_id`) REFERENCES `chargers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "config_keys_readonly" CHECK("charger_config_keys"."readonly" in (0, 1)),
	CONSTRAINT "config_keys_key_not_blank" CHECK(length(trim("charger_config_keys"."key")) > 0)
);
--> statement-breakpoint
CREATE TABLE `chargers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`identity` text NOT NULL,
	`auth_key_hash` text NOT NULL,
	`registration_status` text DEFAULT 'Pending' NOT NULL,
	`connection_status` text DEFAULT 'NeverSeen' NOT NULL,
	`vendor` text,
	`model` text,
	`serial_number` text,
	`firmware_version` text,
	`connector_count` integer DEFAULT 1 NOT NULL,
	`heartbeat_interval_s` integer DEFAULT 300 NOT NULL,
	`onboarded_at` text,
	`needs_onboarding` integer DEFAULT false NOT NULL,
	`last_seen_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "chargers_registration_status" CHECK("chargers"."registration_status" in ('Pending', 'Accepted', 'Rejected')),
	CONSTRAINT "chargers_connection_status" CHECK("chargers"."connection_status" in ('NeverSeen', 'Online', 'Offline')),
	CONSTRAINT "chargers_needs_onboarding" CHECK("chargers"."needs_onboarding" in (0, 1)),
	CONSTRAINT "chargers_connector_count" CHECK("chargers"."connector_count" between 1 and 64),
	CONSTRAINT "chargers_heartbeat_interval" CHECK("chargers"."heartbeat_interval_s" between 10 and 86400),
	CONSTRAINT "chargers_identity_not_blank" CHECK(length(trim("chargers"."identity")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chargers_identity_unique` ON `chargers` (`identity`);--> statement-breakpoint
CREATE TABLE `commands` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`charger_id` integer NOT NULL,
	`action` text NOT NULL,
	`request_payload` text NOT NULL,
	`status` text DEFAULT 'Pending' NOT NULL,
	`response_payload` text,
	`error_code` text,
	`error_description` text,
	`onboarding_run_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`resolved_at` text,
	`duration_ms` integer,
	FOREIGN KEY (`charger_id`) REFERENCES `chargers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "commands_status" CHECK("commands"."status" in ('Pending', 'Accepted', 'Rejected', 'TimedOut', 'Error')),
	CONSTRAINT "commands_action_not_blank" CHECK(length(trim("commands"."action")) > 0)
);
--> statement-breakpoint
CREATE INDEX `commands_by_charger` ON `commands` (`charger_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `commands_by_run` ON `commands` (`onboarding_run_id`);--> statement-breakpoint
CREATE TABLE `connectors` (
	`charger_id` integer NOT NULL,
	`connector_number` integer NOT NULL,
	`status` text,
	`error_code` text,
	`info` text,
	`vendor_id` text,
	`vendor_error_code` text,
	`reported_at` text,
	`received_at` text,
	PRIMARY KEY(`charger_id`, `connector_number`),
	FOREIGN KEY (`charger_id`) REFERENCES `chargers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "connectors_status" CHECK("connectors"."status" is null or "connectors"."status" in ('Available', 'Preparing', 'Charging', 'SuspendedEVSE', 'SuspendedEV', 'Finishing', 'Reserved', 'Unavailable', 'Faulted')),
	CONSTRAINT "connectors_number_not_negative" CHECK("connectors"."connector_number" >= 0)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
