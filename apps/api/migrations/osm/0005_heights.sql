-- How far each mapped hole climbs or falls, by map square. Worked out from the map's lines, so it lives with the map.
CREATE TABLE osm_heights (block TEXT PRIMARY KEY, json TEXT NOT NULL) WITHOUT ROWID;
