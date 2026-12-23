-- One row per mapped golf course, with its shapes inline, so hole maps don't need file storage.
-- Derived from OpenStreetMap only (ODbL 1.0, © OpenStreetMap contributors).
CREATE TABLE osm_courses (
  id           TEXT PRIMARY KEY,           -- way/123 or relation/456
  wedge_id     TEXT,                       -- the hub's venue id. An id only, no other hub data
  link_reason  TEXT,
  name         TEXT,
  country_code TEXT,
  latitude     REAL NOT NULL,
  longitude    REAL NOT NULL,
  grade        TEXT NOT NULL CHECK (grade IN ('A','B','C','D')),
  holes        INTEGER NOT NULL,           -- mapped hole lines
  holes_par    INTEGER NOT NULL,           -- of those, how many give a par
  holes_si     INTEGER NOT NULL,           -- and a stroke index
  greens       INTEGER NOT NULL,
  tees         INTEGER NOT NULL,
  holes_json   TEXT NOT NULL,              -- [{n, par, si, course, line}]
  shapes_json  TEXT NOT NULL,              -- {green:[...], tee:[...], fairway:[...], bunker:[...], water:[...], edge:[...]}, encoded polylines
  data_date    TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX osm_courses_wedge ON osm_courses(wedge_id);

CREATE TABLE osm_totals (k TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
