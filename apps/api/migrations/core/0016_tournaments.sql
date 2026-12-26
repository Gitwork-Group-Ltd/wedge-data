-- Golf tournaments with where they were played and who won, from Wikidata (CC0).
-- Which venue each belongs to is worked out from the place when it's asked for, so nothing here goes stale as venues are added.
CREATE TABLE tournaments (
  id           TEXT PRIMARY KEY,        -- Wikidata's own id
  name         TEXT NOT NULL,
  series       TEXT,
  year         INTEGER NOT NULL,
  starts_on    TEXT,
  ends_on      TEXT,
  winners      TEXT,
  place        TEXT NOT NULL,
  at_course    INTEGER NOT NULL CHECK (at_course IN (0, 1)),
  country_code TEXT,
  latitude     REAL,
  longitude    REAL,
  data_date    TEXT NOT NULL
) WITHOUT ROWID;
