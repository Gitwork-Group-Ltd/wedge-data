-- The longest set of tees on each card, in yards, so lists can show and sort by it without opening every card.
ALTER TABLE lic_courses ADD COLUMN yards INTEGER;
CREATE TRIGGER lic_courses_yards AFTER INSERT ON lic_courses WHEN NEW.has_card = 1 AND NEW.yards IS NULL BEGIN
  UPDATE lic_courses SET yards = (SELECT CAST(ROUND(MAX(n) * CASE WHEN json_extract(NEW.card_json, '$.unit') = 'metres' THEN 1.0936133 ELSE 1 END) AS INTEGER)
    FROM (SELECT SUM(l.value) AS n FROM json_each(NEW.card_json, '$.tees') t JOIN json_each(t.value, '$.lengths') l WHERE l.key < COALESCE(NEW.holes_count, 18) GROUP BY t.key HAVING COUNT(l.value) >= MAX(9, COALESCE(NEW.holes_count, 18)) AND MIN(l.value) > 0)) WHERE id = NEW.id;
END;
UPDATE lic_courses SET yards = (SELECT CAST(ROUND(MAX(n) * CASE WHEN json_extract(lic_courses.card_json, '$.unit') = 'metres' THEN 1.0936133 ELSE 1 END) AS INTEGER)
    FROM (SELECT SUM(l.value) AS n FROM json_each(lic_courses.card_json, '$.tees') t JOIN json_each(t.value, '$.lengths') l WHERE l.key < COALESCE(lic_courses.holes_count, 18) GROUP BY t.key HAVING COUNT(l.value) >= MAX(9, COALESCE(lic_courses.holes_count, 18)) AND MIN(l.value) > 0)) WHERE has_card = 1;
CREATE INDEX lic_courses_long ON lic_courses(yards) WHERE yards IS NOT NULL;
