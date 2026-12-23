-- What Wedge knows: wiki pages, meeting notes, releases and documents, searchable in one place.
-- Private to people who sign in and to keys an admin allows. Never part of the Data API.
CREATE TABLE shelves (
  id        TEXT PRIMARY KEY,          -- foundry, github, wedge...
  name      TEXT NOT NULL,
  about     TEXT NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE TABLE notes (
  n          INTEGER PRIMARY KEY,
  id         TEXT NOT NULL UNIQUE,     -- shelf:kind:their id, so sending it again updates it
  shelf      TEXT NOT NULL REFERENCES shelves(id),
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  url        TEXT,
  date       TEXT,
  body       TEXT NOT NULL,
  hash       TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX notes_shelf ON notes(shelf, kind, date);

CREATE VIRTUAL TABLE notes_fts USING fts5(title, body, content='notes', content_rowid='n', tokenize='porter unicode61 remove_diacritics 2');

CREATE TRIGGER notes_added AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, title, body) VALUES (new.n, new.title, new.body);
END;

CREATE TRIGGER notes_removed AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, body) VALUES ('delete', old.n, old.title, old.body);
END;

CREATE TRIGGER notes_changed AFTER UPDATE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, body) VALUES ('delete', old.n, old.title, old.body);
  INSERT INTO notes_fts(rowid, title, body) VALUES (new.n, new.title, new.body);
END;
