-- What the AI makes of each venue: the kind of place, and whether it belongs to one next door.
-- Only a suggestion until a person accepts it. Never mixed into a venue's own values.
CREATE TABLE venue_sorts (
  venue_id    TEXT PRIMARY KEY REFERENCES venues(id),
  kind        TEXT NOT NULL CHECK (kind IN ('course','range','indoor','mini_golf','shop_or_lessons','other','unsure')),
  part_of     TEXT REFERENCES venues(id),
  sorted_at   TEXT NOT NULL,
  accepted_by TEXT,
  accepted_at TEXT
) WITHOUT ROWID;
CREATE INDEX venue_sorts_kind ON venue_sorts(kind, accepted_at);
