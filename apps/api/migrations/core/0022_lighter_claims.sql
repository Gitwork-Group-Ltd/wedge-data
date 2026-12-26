-- The free plan counts every row and index entry written, and a scorecard is about 150 claims. Keyed by its
-- proposal, a claim is two writes instead of four. The only thing lost is finding a claim by its id alone.
CREATE TABLE claims_lighter (
  id               TEXT NOT NULL,
  proposal_id      TEXT NOT NULL REFERENCES proposals(id),
  entity_type      TEXT NOT NULL CHECK (entity_type IN ('venue','course','tee_set','hole','hole_tee','equipment_model','equipment_variant')),
  entity_id        TEXT NOT NULL,
  field            TEXT NOT NULL,
  value_json       TEXT NOT NULL,          -- never NULL: missing data is no claim
  unit             TEXT CHECK (unit IS NULL OR unit IN ('yards','metres')),
  source_record_id TEXT NOT NULL REFERENCES source_records(id),
  observed_at      TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','superseded')),
  reviewed_by      TEXT,
  reviewed_at      TEXT,
  review_reason    TEXT,
  created_at       TEXT NOT NULL,
  evidence         TEXT,
  PRIMARY KEY (proposal_id, id)
) WITHOUT ROWID;
INSERT INTO claims_lighter (id, proposal_id, entity_type, entity_id, field, value_json, unit, source_record_id, observed_at, status, reviewed_by, reviewed_at, review_reason, created_at, evidence)
  SELECT id, proposal_id, entity_type, entity_id, field, value_json, unit, source_record_id, observed_at, status, reviewed_by, reviewed_at, review_reason, created_at, evidence FROM claims;
DROP TABLE claims;
ALTER TABLE claims_lighter RENAME TO claims;
CREATE INDEX claims_entity ON claims(entity_id, field);

-- Which holes have which tees. The figures themselves are in the published version, so they aren't kept twice.
CREATE TABLE hole_tees_lighter (
  id          TEXT NOT NULL,
  hole_id     TEXT NOT NULL REFERENCES holes(id),
  tee_set_id  TEXT NOT NULL REFERENCES tee_sets(id),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (hole_id, tee_set_id)
) WITHOUT ROWID;
INSERT INTO hole_tees_lighter (id, hole_id, tee_set_id, created_at) SELECT id, hole_id, tee_set_id, created_at FROM hole_tees;
DROP TABLE hole_tees;
ALTER TABLE hole_tees_lighter RENAME TO hole_tees;
