CREATE TABLE `team_members` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`team_id` integer NOT NULL,
	`player_id` integer NOT NULL,
	`position` integer NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_members_team_position_uq` ON `team_members` (`team_id`,`position`);--> statement-breakpoint
CREATE INDEX `team_members_player_idx` ON `team_members` (`player_id`);--> statement-breakpoint
CREATE TABLE `teams` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `teams_division_name_uq` ON `teams` (`division_id`,`name`);--> statement-breakpoint
ALTER TABLE `divisions` ADD `format` text DEFAULT 'individual' NOT NULL;--> statement-breakpoint
ALTER TABLE `divisions` ADD `team_size` integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE `matches` ADD `red_team_id` integer REFERENCES teams(id);--> statement-breakpoint
ALTER TABLE `matches` ADD `white_team_id` integer REFERENCES teams(id);