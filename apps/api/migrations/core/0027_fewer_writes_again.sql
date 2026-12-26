-- A scorecard page is mostly holes and claims. A hole was three writes and is now one, and a claim was two and is now one.
-- A hole is found by its course, and a claim through the proposals for its venue, course or club, which are already indexed.
CREATE TABLE hole_tees_lighter (
  id          TEXT NOT NULL,
  hole_id     TEXT NOT NULL,               -- holes.id. Both are only ever written together, by the same statement batch
  tee_set_id  TEXT NOT NULL REFERENCES tee_sets(id),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (hole_id, tee_set_id)
) WITHOUT ROWID;
INSERT INTO hole_tees_lighter (id, hole_id, tee_set_id, created_at) SELECT id, hole_id, tee_set_id, created_at FROM hole_tees;
DROP TABLE hole_tees;
ALTER TABLE hole_tees_lighter RENAME TO hole_tees;

CREATE TABLE holes_lighter (
  id         TEXT NOT NULL,
  course_id  TEXT NOT NULL REFERENCES courses(id),
  number     INTEGER NOT NULL CHECK (number >= 1),
  created_at TEXT NOT NULL,
  PRIMARY KEY (course_id, number)
) WITHOUT ROWID;
INSERT INTO holes_lighter (id, course_id, number, created_at) SELECT id, course_id, number, created_at FROM holes;
DROP TABLE holes;
ALTER TABLE holes_lighter RENAME TO holes;

DROP INDEX claims_entity;
