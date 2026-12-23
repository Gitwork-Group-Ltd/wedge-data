-- The hub's own reader, and sorting what people asked for.
-- roster: 1 means every club's own website, taken from the venues list, instead of one address.
ALTER TABLE integrations ADD COLUMN roster INTEGER NOT NULL DEFAULT 0 CHECK (roster IN (0,1));
-- What the AI thinks a request means. Only a suggestion: found and venue_id change when a person decides.
ALTER TABLE course_requests ADD COLUMN ai_venue_id TEXT;
ALTER TABLE course_requests ADD COLUMN ai_at TEXT;
ALTER TABLE course_requests ADD COLUMN decided_by TEXT;
ALTER TABLE course_requests ADD COLUMN decided_at TEXT;
