-- Where each waiting change stands after the hub's own checks, and what the AI suggests when a person has to choose.
-- Worked out again whenever the change, its source or what's published moves on. Nothing here is ever published.
CREATE TABLE review_sorts (
  proposal_id  TEXT PRIMARY KEY REFERENCES proposals(id),
  pile         TEXT NOT NULL CHECK (pile IN ('ready','look')),
  reasons_json TEXT NOT NULL,
  advice_json  TEXT,
  advised_at   TEXT,
  sorted_at    TEXT NOT NULL
) WITHOUT ROWID;
