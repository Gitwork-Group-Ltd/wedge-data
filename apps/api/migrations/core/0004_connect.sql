-- Linking other platforms: direct imports without the AI agent, and telling others when something is published.

-- How this API's records become ours. When set, the hub imports it directly and the agent isn't involved.
ALTER TABLE integrations ADD COLUMN mapping_json TEXT;
-- Where a run that needs several pages has got to. Null when none is under way.
ALTER TABLE integrations ADD COLUMN sync_json TEXT;

-- Venues already here that a list brought up to date.
ALTER TABLE import_batches ADD COLUMN changed INTEGER NOT NULL DEFAULT 0;

-- A read key may also search Wedge's own notes. Off unless an admin says so.
ALTER TABLE api_tokens ADD COLUMN notes INTEGER NOT NULL DEFAULT 0 CHECK (notes IN (0,1));
-- A key that sends notes in can only write to its own shelf.
ALTER TABLE api_tokens ADD COLUMN shelf TEXT;

-- Platforms told about each publication. The cursor is the last one they accepted, so nothing is
-- missed while a platform is down and nothing needs a queue.
CREATE TABLE hooks (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  url         TEXT NOT NULL,
  style       TEXT NOT NULL DEFAULT 'events' CHECK (style IN ('events','slack')),
  roots       TEXT NOT NULL,                       -- JSON list: venue, course, equipment
  enabled     INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  key_version INTEGER NOT NULL DEFAULT 1,          -- the signing key is worked out from this, never stored
  cursor      TEXT NOT NULL,
  failures    INTEGER NOT NULL DEFAULT 0,
  next_try_at TEXT,
  last_at     TEXT,
  last_ok     INTEGER CHECK (last_ok IN (0,1)),
  last_detail TEXT,
  sent        INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
