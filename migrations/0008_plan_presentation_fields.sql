-- Persist super-admin plan presentation fields so edits to "Most Popular",
-- badge text, and ideal-for copy survive reloads.

ALTER TABLE plans ADD COLUMN popular INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plans ADD COLUMN badge TEXT;
ALTER TABLE plans ADD COLUMN ideal_for TEXT;
