-- Wedge's own business figures and costs. Admins only: never in the Data API, never shown to an AI model.
CREATE TABLE business_figures (
  period  TEXT NOT NULL,             -- 2026-11
  key     TEXT NOT NULL,
  label   TEXT NOT NULL,
  value   REAL NOT NULL,
  unit    TEXT,                      -- GBP, %, or nothing for a count
  so_far  INTEGER NOT NULL DEFAULT 0, -- 1 while the month is still running
  source  TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (period, key)
) WITHOUT ROWID;

CREATE TABLE business_costs (
  id       TEXT PRIMARY KEY,
  date     TEXT NOT NULL,
  what     TEXT NOT NULL,
  category TEXT NOT NULL,
  net      REAL NOT NULL,            -- pounds, before VAT
  vat      REAL NOT NULL DEFAULT 0,
  ref      TEXT,
  source   TEXT NOT NULL,
  added_by TEXT NOT NULL,
  added_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX business_costs_date ON business_costs(date);

-- Clubs named in Wedge's own list, with no specs yet. Where the list came from isn't confirmed, so it stays inside Wedge.
CREATE TABLE named_models (
  id       TEXT PRIMARY KEY,         -- brand and name, folded, so the same club can't be listed twice
  brand    TEXT NOT NULL,
  name     TEXT NOT NULL,
  year     INTEGER,
  category TEXT,                     -- the AI's sort
  asked_at TEXT,
  source   TEXT NOT NULL,
  added_at TEXT NOT NULL
) WITHOUT ROWID;
