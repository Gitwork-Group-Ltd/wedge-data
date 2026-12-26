-- Scorecards under the Open Database License: yardage-hub's, which is built on OpenStreetMap. They can't go in the core
-- database for the same reason the maps can't, so they sit beside the maps. wedge_id is an id only, no other hub data.
CREATE TABLE open_cards (
  id         TEXT PRIMARY KEY,             -- yardage-hub's own id for the course
  wedge_id   TEXT,
  map_id     TEXT,                         -- the same course in osm_courses, when there is one: way/123
  name       TEXT NOT NULL,
  club       TEXT,                         -- set when the course's own name isn't the club's
  latitude   REAL NOT NULL,
  longitude  REAL NOT NULL,
  holes      INTEGER NOT NULL,
  par        INTEGER,
  card_json  TEXT NOT NULL,                -- {par, si, par_w, si_w, tees: [{name, yards, lengths, pars, ratings}]}
  data_date  TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX open_cards_wedge ON open_cards(wedge_id) WHERE wedge_id IS NOT NULL;
CREATE INDEX open_cards_loose ON open_cards(latitude, longitude) WHERE wedge_id IS NULL;
