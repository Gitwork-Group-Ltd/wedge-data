-- Bulk imports: thousands of venues from one source, checked and approved by a person as one list.
-- Rows wait here untouched until then. Nothing in this table is served.
CREATE TABLE import_batches (
  id               TEXT PRIMARY KEY,
  source_id        TEXT NOT NULL REFERENCES sources(id),
  source_record_id TEXT NOT NULL REFERENCES source_records(id),
  title            TEXT NOT NULL,
  file_hash        TEXT NOT NULL UNIQUE,                 -- the same file can't be sent twice
  state            TEXT NOT NULL CHECK (state IN ('uploading','needs_review','publishing','done','rejected')),
  parts            INTEGER NOT NULL CHECK (parts >= 1),
  venues           INTEGER NOT NULL DEFAULT 0,
  published        INTEGER NOT NULL DEFAULT 0,
  linked           INTEGER NOT NULL DEFAULT 0,           -- already in the hub under another id, so only the id was linked
  held             INTEGER NOT NULL DEFAULT 0,           -- might be a venue we already have: a person decides
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  decided_by       TEXT,
  decided_at       TEXT,
  note             TEXT
);

CREATE TABLE import_parts (
  batch_id  TEXT NOT NULL REFERENCES import_batches(id),
  part      INTEGER NOT NULL,
  rows_json TEXT NOT NULL,
  held_json TEXT,                                        -- rows left for a person, with the venue each one resembles
  done      INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),
  PRIMARY KEY (batch_id, part)
);

ALTER TABLE venues ADD COLUMN address TEXT;
ALTER TABLE venues ADD COLUMN postcode TEXT;
