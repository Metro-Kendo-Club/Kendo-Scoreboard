ALTER TABLE `courts` ADD `shimpan_json` text;--> statement-breakpoint
ALTER TABLE `matches` ADD `shimpan_json` text;--> statement-breakpoint
ALTER TABLE `players` ADD `is_shimpan` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `tournaments` ADD `shimpan_cho_id` integer REFERENCES players(id) ON DELETE set null;