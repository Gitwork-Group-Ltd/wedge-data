-- Facts about places rather than venues: weather through the year, height above sea level, kitchen ratings.
-- Kept by map square, many places to a row, because the free plan counts rows. The nearest place to a venue is
-- looked up when someone asks, so a venue added tomorrow has them straight away.
CREATE TABLE place_blocks (
  kind   TEXT NOT NULL CHECK (kind IN ('climate','height','hygiene','recalls')),
  block  TEXT NOT NULL,          -- "50,-5": the south-west corner of the square, in degrees. "all" for recalls
  source TEXT NOT NULL,          -- the source's name. Nothing shows until it's approved
  json   TEXT NOT NULL,
  at     TEXT NOT NULL,
  PRIMARY KEY (kind, block)
) WITHOUT ROWID;
