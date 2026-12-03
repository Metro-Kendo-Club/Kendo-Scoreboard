ALTER TABLE `matches` ADD `loser_next_match_id` integer REFERENCES matches(id);--> statement-breakpoint
ALTER TABLE `matches` ADD `loser_next_side` text;