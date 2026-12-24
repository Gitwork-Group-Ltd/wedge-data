-- A one-line summary and topics for each note, written by the AI. Goes when the note goes; redone when the note changes.
CREATE TABLE note_ai (
  note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  hash    TEXT NOT NULL,
  summary TEXT,
  topics  TEXT NOT NULL,
  at      TEXT NOT NULL
) WITHOUT ROWID;
