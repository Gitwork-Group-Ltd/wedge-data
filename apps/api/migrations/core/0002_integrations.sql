-- Integrations: every connection that brings data in: APIs, RSS feeds, web pages, and systems that send. Each one is tied to a registry source,
-- so its licence decides what it may do. Credentials are never stored here, only the NAME of
-- the Worker secret that holds one.
CREATE TABLE integrations (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL UNIQUE,
  kind              TEXT NOT NULL CHECK (kind IN ('api','rss','page','push')),  -- push: they send to us
  purpose           TEXT NOT NULL CHECK (purpose IN ('import','compare')),  -- compare: never stored
  source_id         TEXT NOT NULL REFERENCES sources(id),
  url               TEXT,
  auth_type         TEXT NOT NULL DEFAULT 'none' CHECK (auth_type IN ('none','bearer','header')),
  auth_header       TEXT,
  secret_name       TEXT CHECK (secret_name IS NULL OR secret_name GLOB 'INTEGRATION_*'),
  provides          TEXT,
  every_hours       INTEGER NOT NULL DEFAULT 168 CHECK (every_hours BETWEEN 1 AND 8760),
  course_id         TEXT REFERENCES courses(id),                             -- what a page or API is about, if known
  enabled           INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  last_check_at     TEXT,
  last_check_ok     INTEGER CHECK (last_check_ok IN (0,1)),
  last_check_detail TEXT,
  last_run_at       TEXT,
  last_run_ok       INTEGER CHECK (last_run_ok IN (0,1)),
  last_run_detail   TEXT,
  created_by        TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  CHECK (kind = 'push' OR url IS NOT NULL),
  CHECK (purpose = 'import' OR kind = 'api')
);
CREATE INDEX integrations_source ON integrations(source_id);

-- A token issued to an integration can only submit data for that integration's source,
-- and stops working while the integration is off.
ALTER TABLE api_tokens ADD COLUMN integration_id TEXT REFERENCES integrations(id);

-- Things for the agent to read: one row per address per integration.
CREATE TABLE work_items (
  id             TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL REFERENCES integrations(id),
  parent_id      TEXT REFERENCES work_items(id),     -- set when the agent followed a link
  url            TEXT NOT NULL,
  title          TEXT,
  state          TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','reading','done','nothing','failed')),
  attempts       INTEGER NOT NULL DEFAULT 0,
  claimed_by     TEXT,
  claimed_at     TEXT,
  fetched_at     TEXT,
  content_hash   TEXT,                               -- of the last version read, to skip unchanged pages
  page_text      TEXT,                               -- only while being read, to check quotes; then cleared
  detail         TEXT,
  venue_id       TEXT REFERENCES venues(id),         -- what the last reading was about, so a re-read updates
  course_id      TEXT REFERENCES courses(id),        -- the same club and course instead of adding new ones
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (integration_id, url),
  CHECK (page_text IS NULL OR state = 'reading')
);
CREATE INDEX work_items_state ON work_items(state, updated_at);

-- One row per site: spaces out requests and remembers robots.txt for a day.
CREATE TABLE site_visits (
  host         TEXT PRIMARY KEY,
  last_at      TEXT NOT NULL,
  robots       TEXT,
  robots_at    TEXT
);

-- The words a value was read from, shown to the reviewer.
ALTER TABLE claims ADD COLUMN evidence TEXT;

-- Which connection brought a record in. Several connections can share a source.
ALTER TABLE source_records ADD COLUMN integration_id TEXT REFERENCES integrations(id);
CREATE INDEX source_records_integration ON source_records(integration_id);
