-- Finding a venue by name without reading every venue. The free plan stops the hub at five million rows
-- read a day, and a search used to read the whole table. Any three letters in a row can be looked up.
CREATE VIRTUAL TABLE venues_fts USING fts5(normalised_name, locality, content='venues', content_rowid='rowid', tokenize='trigram', columnsize=0);
CREATE VIRTUAL TABLE venues_vocab USING fts5vocab(venues_fts, 'row');
CREATE INDEX venues_name ON venues(normalised_name);

-- How many venues each country has, kept as they change, so no page has to count them.
CREATE TABLE venue_counts (
  status       TEXT NOT NULL,
  country_code TEXT NOT NULL,          -- empty until the country is known
  n            INTEGER NOT NULL,
  PRIMARY KEY (status, country_code)
) WITHOUT ROWID;

CREATE TRIGGER venues_added AFTER INSERT ON venues BEGIN
  INSERT INTO venues_fts(rowid, normalised_name, locality) VALUES (new.rowid, new.normalised_name, new.locality);
  INSERT INTO venue_counts (status, country_code, n) VALUES (new.status, COALESCE(new.country_code, ''), 1) ON CONFLICT DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER venues_renamed AFTER UPDATE OF normalised_name, locality ON venues WHEN old.normalised_name IS NOT new.normalised_name OR old.locality IS NOT new.locality BEGIN
  INSERT INTO venues_fts(venues_fts, rowid, normalised_name, locality) VALUES ('delete', old.rowid, old.normalised_name, old.locality);
  INSERT INTO venues_fts(rowid, normalised_name, locality) VALUES (new.rowid, new.normalised_name, new.locality);
END;
CREATE TRIGGER venues_moved AFTER UPDATE OF status, country_code ON venues WHEN old.status IS NOT new.status OR old.country_code IS NOT new.country_code BEGIN
  UPDATE venue_counts SET n = n - 1 WHERE status = old.status AND country_code = COALESCE(old.country_code, '');
  INSERT INTO venue_counts (status, country_code, n) VALUES (new.status, COALESCE(new.country_code, ''), 1) ON CONFLICT DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER venues_gone AFTER DELETE ON venues BEGIN
  INSERT INTO venues_fts(venues_fts, rowid, normalised_name, locality) VALUES ('delete', old.rowid, old.normalised_name, old.locality);
  UPDATE venue_counts SET n = n - 1 WHERE status = old.status AND country_code = COALESCE(old.country_code, '');
END;

INSERT INTO venue_counts SELECT status, COALESCE(country_code, ''), COUNT(*) FROM venues GROUP BY 1, 2;
INSERT INTO venues_fts(venues_fts) VALUES ('rebuild');
