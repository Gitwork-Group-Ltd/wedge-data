-- One line per job per day: when it last ran, how often, and what it last did. One write per job each time it runs.
CREATE TABLE job_days (
  day      TEXT NOT NULL,
  job      TEXT NOT NULL,
  runs     INTEGER NOT NULL DEFAULT 0,
  busy     INTEGER NOT NULL DEFAULT 0,   -- runs that had something to do
  failed   INTEGER NOT NULL DEFAULT 0,
  ms       INTEGER NOT NULL DEFAULT 0,
  last_at  TEXT NOT NULL,
  last_ok  INTEGER NOT NULL,
  did      TEXT,                         -- the last thing it did, in plain words
  did_at   TEXT,
  PRIMARY KEY (day, job)
) WITHOUT ROWID;
-- Kept for 30 days. `stopped` is 1 when the job itself failed, 0 when it carried on without that part.
CREATE TABLE job_errors (
  id      TEXT PRIMARY KEY,
  job     TEXT NOT NULL,
  at      TEXT NOT NULL,
  message TEXT NOT NULL,
  stopped INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX work_items_failed ON work_items(detail) WHERE state = 'failed';
