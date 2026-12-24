-- Facts the national lists and Wikidata carry. The published version holds them with their source;
-- these copies are only for counting and searching.
ALTER TABLE venues ADD COLUMN holes_total INTEGER;
ALTER TABLE venues ADD COLUMN opened_year INTEGER;
ALTER TABLE venues ADD COLUMN designer TEXT;
ALTER TABLE venues ADD COLUMN driving_range TEXT;

-- Answers that read every row, kept for an hour so opening a page doesn't work them out again.
CREATE TABLE kept_answers (k TEXT PRIMARY KEY, json TEXT NOT NULL, at TEXT NOT NULL) WITHOUT ROWID;
