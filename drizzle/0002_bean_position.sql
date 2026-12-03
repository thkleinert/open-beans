ALTER TABLE `bean` ADD `position` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Keep today's shelf order (insertion order) for existing beans.
UPDATE `bean` SET `position` = `id`;
