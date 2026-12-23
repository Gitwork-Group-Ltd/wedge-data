-- Licensed database. Data from a provider Wedge pays, kept apart so it can never leak into an export,
-- and so phasing the provider out means deleting this database and nothing else.
-- We may store it and show it inside Wedge's own products. We may not offer it as a dataset, feed or API.

CREATE TABLE lic_clubs (
  id           TEXT PRIMARY KEY,           -- provider:their id
  wedge_id     TEXT NOT NULL,              -- the hub's venue id. Set for every club, whether or not we hold our own data on it yet
  linked       INTEGER NOT NULL DEFAULT 0 CHECK (linked IN (0,1)), -- 1 when hub_core has our own data under wedge_id
  maybe_id     TEXT,                       -- a hub venue it might be, for a person to decide
  name         TEXT NOT NULL,
  norm         TEXT NOT NULL,
  country_code TEXT,
  region       TEXT,
  locality     TEXT,
  latitude     REAL,
  longitude    REAL,
  detail_json  TEXT NOT NULL,              -- address, postcode, website, phone
  updated_at   TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX lic_clubs_wedge ON lic_clubs(wedge_id);
CREATE INDEX lic_clubs_name ON lic_clubs(country_code, norm);

CREATE TABLE lic_courses (
  id           TEXT PRIMARY KEY,           -- provider:their id
  club_id      TEXT NOT NULL,
  name         TEXT,
  holes_count  INTEGER,
  par_total    INTEGER,
  has_card     INTEGER NOT NULL CHECK (has_card IN (0,1)),
  greens       INTEGER NOT NULL DEFAULT 0, -- holes with a green position
  card_json    TEXT NOT NULL,              -- {unit, par:{men,women}, si:{men,women}, tees:[{name,colour,lengths,rating,slope}]}
  points_json  TEXT,                       -- [[hole, poi, location, side, lat, lon], ...]
  problems     TEXT,                       -- what the card check found, or null
  updated_at   TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX lic_courses_club ON lic_courses(club_id);

-- Totals, so a page never has to count every row.
CREATE TABLE lic_totals (k TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
