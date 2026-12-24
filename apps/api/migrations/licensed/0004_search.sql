-- Finding a club by its name, town or courses without reading every club. Filled in by the loader's totals step.
CREATE VIRTUAL TABLE lic_search USING fts5(club_id UNINDEXED, words, tokenize='trigram');
INSERT INTO lic_search (club_id, words)
  SELECT k.id, k.norm || ' | ' || lower(COALESCE(k.locality, '')) || ' | ' || COALESCE((SELECT group_concat(lower(c.name), ' | ') FROM lic_courses c WHERE c.club_id = k.id), '') FROM lic_clubs k;
