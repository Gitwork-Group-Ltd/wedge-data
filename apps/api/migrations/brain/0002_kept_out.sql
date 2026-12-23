-- Notes an admin has kept out. Matched by id, or by title in lower case, so a sync can't bring them back.
CREATE TABLE kept_out (
  match TEXT PRIMARY KEY,
  by    TEXT NOT NULL,
  at    TEXT NOT NULL
);
