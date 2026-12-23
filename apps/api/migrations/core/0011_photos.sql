-- Opening times, as the club or an open list words them.
ALTER TABLE venues ADD COLUMN opening_hours TEXT;

-- Freely licensed photos of a venue. Only the address, credit and licence are kept, never the picture.
CREATE TABLE venue_photos (
  id          TEXT PRIMARY KEY,
  venue_id    TEXT NOT NULL REFERENCES venues(id),
  source_id   TEXT NOT NULL REFERENCES sources(id),
  url         TEXT NOT NULL,
  page_url    TEXT NOT NULL,
  title       TEXT NOT NULL,
  author      TEXT,
  licence     TEXT NOT NULL,
  licence_url TEXT,
  hidden_by   TEXT,
  found_at    TEXT NOT NULL,
  UNIQUE (venue_id, page_url)
) WITHOUT ROWID;
