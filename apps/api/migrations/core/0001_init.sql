-- Core database. Proprietary and permitted data only. OSM data lives in a separate database.
-- Conventions: ids are UUIDv7 text; times are ISO-8601 UTC text; missing values are NULL, never 0.
-- Fixture rows carry is_fixture = 1 and are refused by the real read API.


-- ---------------------------------------------------------------- people and tokens
CREATE TABLE users (
  email       TEXT PRIMARY KEY,            -- Cloudflare Access email
  role        TEXT NOT NULL CHECK (role IN ('viewer','reviewer','admin')),
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE api_tokens (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,       -- SHA-256 hex; the token itself is never stored
  scope        TEXT NOT NULL CHECK (scope IN ('pipeline','agent','read_api','osm_loader','intake')),
  created_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  expires_at   TEXT,
  revoked_at   TEXT,
  last_used_at TEXT
);

-- ---------------------------------------------------------------- source registry
CREATE TABLE sources (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL UNIQUE,
  kind              TEXT NOT NULL CHECK (kind IN ('open_data','venue_site','maker_site','user_contributed','provider_reference','osm','fixture')),
  licence           TEXT NOT NULL,
  terms_url         TEXT NOT NULL,
  date_checked      TEXT NOT NULL,
  attribution       TEXT NOT NULL,
  can_store         INTEGER NOT NULL CHECK (can_store IN (0,1)),
  can_redistribute  INTEGER NOT NULL CHECK (can_redistribute IN (0,1)),
  can_use_with_ai   INTEGER NOT NULL CHECK (can_use_with_ai IN (0,1)),
  share_alike       INTEGER NOT NULL CHECK (share_alike IN (0,1)),
  max_cache_days    INTEGER CHECK (max_cache_days IS NULL OR max_cache_days > 0),
  origin            TEXT NOT NULL DEFAULT 'known' CHECK (origin IN ('known','unknown')),
  review_status     TEXT NOT NULL DEFAULT 'unreviewed' CHECK (review_status IN ('unreviewed','approved','rejected')),
  reviewed_by       TEXT,
  reviewed_at       TEXT,
  notes             TEXT,
  created_by        TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  -- ODbL (share-alike) sources can never be marked as redistributable proprietary data here.
  CHECK (NOT (share_alike = 1 AND kind <> 'osm'))
);

CREATE TABLE source_records (
  id               TEXT PRIMARY KEY,
  source_id        TEXT NOT NULL REFERENCES sources(id),
  url              TEXT,
  title            TEXT,
  fetched_at       TEXT NOT NULL,
  content_hash     TEXT,
  r2_key           TEXT,
  contributor_hash TEXT,                   -- salted hash for user-contributed data; never a user id
  metadata_json    TEXT,
  idempotency_key  TEXT NOT NULL UNIQUE,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  is_fixture       INTEGER NOT NULL DEFAULT 0 CHECK (is_fixture IN (0,1))
);
CREATE INDEX source_records_source ON source_records(source_id);

-- Second line of defence: no share-alike (OSM) record may ever enter the core database.
CREATE TRIGGER source_records_no_share_alike
BEFORE INSERT ON source_records
WHEN (SELECT share_alike FROM sources WHERE id = NEW.source_id) = 1
BEGIN
  SELECT RAISE(ABORT, 'share-alike source refused in core database');
END;

-- Fail closed at the database too: unreviewed or non-storable sources cannot get records.
CREATE TRIGGER source_records_source_permitted
BEFORE INSERT ON source_records
WHEN (SELECT review_status FROM sources WHERE id = NEW.source_id) IS NOT 'approved'
  OR (SELECT can_store FROM sources WHERE id = NEW.source_id) IS NOT 1
BEGIN
  SELECT RAISE(ABORT, 'source not approved for storage');
END;

-- ---------------------------------------------------------------- golf entities (published state)
-- These tables hold identity plus the current published values. They are written only by the
-- publish routine, from approved claims. Status 'proposed' means identity exists but nothing is published.
CREATE TABLE venues (
  id              TEXT PRIMARY KEY,
  status          TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','published','retired')),
  name            TEXT,
  normalised_name TEXT,
  country_code    TEXT,
  region          TEXT,
  locality        TEXT,
  latitude        REAL,
  longitude       REAL,
  website         TEXT,
  phone           TEXT,
  is_fixture      INTEGER NOT NULL DEFAULT 0 CHECK (is_fixture IN (0,1)),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX venues_country_name ON venues(country_code, normalised_name);

CREATE TABLE courses (
  id              TEXT PRIMARY KEY,
  venue_id        TEXT NOT NULL REFERENCES venues(id),
  status          TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','published','retired')),
  name            TEXT,
  normalised_name TEXT,
  holes_count     INTEGER,
  par_total       INTEGER,
  course_status   TEXT,
  is_fixture      INTEGER NOT NULL DEFAULT 0 CHECK (is_fixture IN (0,1)),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX courses_venue ON courses(venue_id);
CREATE INDEX courses_name ON courses(normalised_name);

CREATE TABLE course_layouts (
  id          TEXT PRIMARY KEY,
  course_id   TEXT NOT NULL REFERENCES courses(id),
  name        TEXT NOT NULL,
  holes_count INTEGER,
  created_at  TEXT NOT NULL
);

CREATE TABLE tee_sets (
  id            TEXT PRIMARY KEY,
  course_id     TEXT NOT NULL REFERENCES courses(id),
  layout_id     TEXT REFERENCES course_layouts(id),
  key           TEXT NOT NULL,             -- stable key within the course, e.g. 'white-men'
  name          TEXT,
  colour        TEXT,
  gender        TEXT,
  par_total     INTEGER,
  length_total  REAL,
  length_unit   TEXT CHECK (length_unit IS NULL OR length_unit IN ('yards','metres')),
  course_rating REAL,
  slope_rating  INTEGER,
  created_at    TEXT NOT NULL,
  UNIQUE (course_id, key)
);

CREATE TABLE holes (
  id         TEXT PRIMARY KEY,
  course_id  TEXT NOT NULL REFERENCES courses(id),
  layout_id  TEXT REFERENCES course_layouts(id),
  number     INTEGER NOT NULL CHECK (number >= 1),
  par        INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (course_id, number)
);

CREATE TABLE hole_tees (
  id           TEXT PRIMARY KEY,
  hole_id      TEXT NOT NULL REFERENCES holes(id),
  tee_set_id   TEXT NOT NULL REFERENCES tee_sets(id),
  par          INTEGER,
  stroke_index INTEGER,
  length       REAL,
  length_unit  TEXT CHECK (length_unit IS NULL OR length_unit IN ('yards','metres')),
  created_at   TEXT NOT NULL,
  UNIQUE (hole_id, tee_set_id)
);

-- Reversible identity links. Commercial provider ids are not stored until their terms allow it.
CREATE TABLE external_ids (
  id          TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('venue','course','equipment_model')),
  entity_id   TEXT NOT NULL,
  system      TEXT NOT NULL,
  value       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'linked' CHECK (status IN ('linked','unlinked')),
  method      TEXT NOT NULL CHECK (method IN ('auto','manual')),
  score       REAL,
  reasons     TEXT,
  linked_by   TEXT NOT NULL,
  linked_at   TEXT NOT NULL,
  unlinked_by TEXT,
  unlinked_at TEXT,
  unlink_reason TEXT
);
CREATE UNIQUE INDEX external_ids_active ON external_ids(system, value) WHERE status = 'linked';
CREATE INDEX external_ids_entity ON external_ids(entity_type, entity_id);

-- ---------------------------------------------------------------- equipment
-- Values here come only from approved publications. natural_key is identity, so a repeat import
-- finds the same model instead of adding a second one.
CREATE TABLE equipment_models (
  id              TEXT PRIMARY KEY,
  status          TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','published','retired')),
  natural_key     TEXT NOT NULL UNIQUE,      -- brand:category:year:name, as slugs
  brand           TEXT,
  name            TEXT,
  normalised_name TEXT,                      -- brand and name together, for search
  category        TEXT,
  family          TEXT,
  model_year      INTEGER,
  set_makeup      TEXT,
  is_fixture      INTEGER NOT NULL DEFAULT 0 CHECK (is_fixture IN (0,1)),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX equipment_models_name ON equipment_models(normalised_name);

CREATE TABLE equipment_variants (
  id         TEXT PRIMARY KEY,
  model_id   TEXT NOT NULL REFERENCES equipment_models(id),
  key        TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (model_id, key)
);

-- ---------------------------------------------------------------- claims, proposals, reviews
CREATE TABLE proposals (
  id              TEXT PRIMARY KEY,
  root_type       TEXT NOT NULL CHECK (root_type IN ('venue','course','equipment')),
  root_id         TEXT NOT NULL,
  title           TEXT NOT NULL,
  state           TEXT NOT NULL CHECK (state IN ('draft','needs_review','approved','rejected','superseded')),
  created_by      TEXT NOT NULL,           -- 'token:<id>' or an email
  created_via     TEXT NOT NULL CHECK (created_via IN ('pipeline','agent','admin')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at      TEXT NOT NULL,
  submitted_at    TEXT,
  decided_by      TEXT,
  decided_at      TEXT,
  decision_note   TEXT,
  superseded_by   TEXT REFERENCES proposals(id),
  is_fixture      INTEGER NOT NULL DEFAULT 0 CHECK (is_fixture IN (0,1))
);
CREATE INDEX proposals_state ON proposals(state, created_at);
CREATE INDEX proposals_root ON proposals(root_type, root_id);

CREATE TABLE claims (
  id               TEXT PRIMARY KEY,
  proposal_id      TEXT NOT NULL REFERENCES proposals(id),
  entity_type      TEXT NOT NULL CHECK (entity_type IN ('venue','course','tee_set','hole','hole_tee','equipment_model','equipment_variant')),
  entity_id        TEXT NOT NULL,
  field            TEXT NOT NULL,
  value_json       TEXT NOT NULL,          -- never NULL: missing data is no claim
  unit             TEXT CHECK (unit IS NULL OR unit IN ('yards','metres')),
  source_record_id TEXT NOT NULL REFERENCES source_records(id),
  observed_at      TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','superseded')),
  reviewed_by      TEXT,
  reviewed_at      TEXT,
  review_reason    TEXT,
  created_at       TEXT NOT NULL
);
CREATE INDEX claims_proposal ON claims(proposal_id);
CREATE INDEX claims_entity_field ON claims(entity_type, entity_id, field);

-- Warnings acknowledged by a reviewer, with their reason.
CREATE TABLE warning_acks (
  id          TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposals(id),
  code        TEXT NOT NULL,
  path        TEXT NOT NULL,
  reason      TEXT NOT NULL CHECK (length(trim(reason)) >= 3),
  acked_by    TEXT NOT NULL,
  acked_at    TEXT NOT NULL,
  UNIQUE (proposal_id, code, path)
);

-- ---------------------------------------------------------------- publications (immutable)
CREATE TABLE publications (
  id                 TEXT PRIMARY KEY,
  root_type          TEXT NOT NULL CHECK (root_type IN ('venue','course','equipment')),
  root_id            TEXT NOT NULL,
  version            INTEGER NOT NULL CHECK (version >= 1),
  snapshot_json      TEXT NOT NULL,
  snapshot_hash      TEXT NOT NULL,
  proposal_id        TEXT REFERENCES proposals(id),
  rollback_of        TEXT REFERENCES publications(id),  -- set when this version restores an earlier one
  published_by       TEXT NOT NULL,
  published_at       TEXT NOT NULL,
  note               TEXT,
  is_fixture         INTEGER NOT NULL DEFAULT 0 CHECK (is_fixture IN (0,1)),
  UNIQUE (root_type, root_id, version)
);
CREATE INDEX publications_changes ON publications(published_at, id);

CREATE TRIGGER publications_immutable_update
BEFORE UPDATE ON publications
BEGIN
  SELECT RAISE(ABORT, 'publications are immutable');
END;

CREATE TRIGGER publications_immutable_delete
BEFORE DELETE ON publications
BEGIN
  SELECT RAISE(ABORT, 'publications are immutable');
END;

CREATE TABLE published_heads (
  root_type      TEXT NOT NULL,
  root_id        TEXT NOT NULL,
  publication_id TEXT NOT NULL REFERENCES publications(id),
  updated_at     TEXT NOT NULL,
  PRIMARY KEY (root_type, root_id)
);

-- ---------------------------------------------------------------- intake
-- No personal data columns by design: names, emails, user ids and free text are stripped on import.
CREATE TABLE course_requests (
  id                 TEXT PRIMARY KEY,
  external_ref       TEXT UNIQUE,
  requested_name     TEXT NOT NULL,
  normalised_name    TEXT NOT NULL,
  country_code       TEXT,
  location_hint      TEXT,
  demand_count       INTEGER NOT NULL DEFAULT 1 CHECK (demand_count >= 1),
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','exists_needs_mapping','in_research','proposed','published','not_found','blocked','rejected')),
  matched_course_id  TEXT,
  match_score        REAL,
  match_reasons      TEXT,
  first_requested_at TEXT,
  last_requested_at  TEXT,
  is_fixture         INTEGER NOT NULL DEFAULT 0 CHECK (is_fixture IN (0,1)),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX course_requests_demand ON course_requests(status, demand_count DESC);

-- ---------------------------------------------------------------- operations
CREATE TABLE jobs (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  schedule    TEXT,
  cursor_json TEXT,
  updated_at  TEXT NOT NULL
);

CREATE TABLE job_runs (
  id          TEXT PRIMARY KEY,
  job_id      TEXT NOT NULL REFERENCES jobs(id),
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  status      TEXT NOT NULL CHECK (status IN ('running','ok','stopped_limit','failed')),
  processed   INTEGER NOT NULL DEFAULT 0,
  detail      TEXT
);

CREATE TABLE usage_daily (
  day    TEXT NOT NULL,                    -- YYYY-MM-DD UTC
  metric TEXT NOT NULL,                    -- e.g. d1_rows_written, queue_ops, agent_spend_pence
  amount INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);

CREATE TABLE audit_log (
  id          TEXT PRIMARY KEY,
  at          TEXT NOT NULL,
  actor       TEXT NOT NULL,               -- email or 'token:<id>'
  action      TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  detail_json TEXT
);
CREATE INDEX audit_log_entity ON audit_log(entity_type, entity_id, at);
CREATE INDEX audit_log_at ON audit_log(at);

CREATE TRIGGER audit_log_append_only_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;

CREATE TRIGGER audit_log_append_only_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;
