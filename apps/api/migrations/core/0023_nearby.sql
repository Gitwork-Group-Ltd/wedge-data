-- Places near a course: somewhere to stay, a station, an airport, golf shops and driving ranges. The list of kinds
-- lives in the code now, so a new kind doesn't need a migration.
CREATE TABLE place_blocks_any (
  kind   TEXT NOT NULL,
  block  TEXT NOT NULL,          -- "50,-5": the south-west corner of the square, in degrees. "all" for lists that aren't split up
  source TEXT NOT NULL,          -- the source's name. Nothing shows until it's approved
  json   TEXT NOT NULL,
  at     TEXT NOT NULL,
  PRIMARY KEY (kind, block)
) WITHOUT ROWID;
INSERT INTO place_blocks_any (kind, block, source, json, at) SELECT kind, block, source, json, at FROM place_blocks;
DROP TABLE place_blocks;
ALTER TABLE place_blocks_any RENAME TO place_blocks;
