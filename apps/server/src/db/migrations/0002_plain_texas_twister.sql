PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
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
	`status` text DEFAULT 'Starting' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`charger_id`) REFERENCES `chargers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "transactions_status" CHECK("__new_transactions"."status" in ('Starting', 'Active', 'Completed', 'Orphaned', 'Abandoned'))
);
--> statement-breakpoint
INSERT INTO `__new_transactions`("ocpp_transaction_id", "charger_id", "connector_id", "id_tag", "meter_start", "meter_stop", "started_at", "stopped_at", "started_received_at", "stopped_received_at", "stop_reason", "energy_wh", "status", "created_at") SELECT "ocpp_transaction_id", "charger_id", "connector_id", "id_tag", "meter_start", "meter_stop", "started_at", "stopped_at", "started_received_at", "stopped_received_at", "stop_reason", "energy_wh", "status", "created_at" FROM `transactions`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `transactions_active` ON `transactions` (`status`,`charger_id`);--> statement-breakpoint
CREATE INDEX `transactions_by_charger` ON `transactions` (`charger_id`,`started_at`);