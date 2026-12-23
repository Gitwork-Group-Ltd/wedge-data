-- Courses people asked for: whether we have them, and which venue it is.
-- found: held (we have it), maybe (a person should look), provider (our provider covers it, not loaded yet), none.
ALTER TABLE course_requests ADD COLUMN found TEXT CHECK (found IN ('held','maybe','provider','none'));
ALTER TABLE course_requests ADD COLUMN venue_id TEXT;
ALTER TABLE course_requests ADD COLUMN looked_at TEXT;
