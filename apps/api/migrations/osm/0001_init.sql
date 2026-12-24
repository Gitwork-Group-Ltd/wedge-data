-- OSM database. Data derived from OpenStreetMap only (ODbL 1.0, © OpenStreetMap contributors).
-- Never joined into the core database. Linked to core courses by id only, through osm_course_links.
-- Everything in osm_features and osm_hole_points is published as an open ODbL dataset.

CREATE TABLE osm_extracts (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,              -- e.g. united-kingdom-latest.osm.pbf
  source_url   TEXT NOT NULL,
  data_date    TEXT NOT NULL,              -- OSM replication timestamp of the extract
  sha256       TEXT NOT NULL,
  loaded_at    TEXT NOT NULL
);

CREATE TABLE osm_features (
  osm_type     TEXT NOT NULL CHECK (osm_type IN ('node','way','relation')),
  osm_id       INTEGER NOT NULL,
  osm_version  INTEGER,
  extract_id   TEXT NOT NULL REFERENCES osm_extracts(id),
  tags_json    TEXT NOT NULL,
  kind         TEXT NOT NULL,              -- golf_course, hole, tee, green, fairway, bunker, water_hazard, pin, other
  hole_ref     TEXT,
  centroid_lat REAL,
  centroid_lon REAL,
  geometry_key TEXT,                       -- R2 key of the GeoJSON geometry
  PRIMARY KEY (osm_type, osm_id)
);
CREATE INDEX osm_features_kind ON osm_features(kind);

-- Which OSM golf_course boundary a feature belongs to.
CREATE TABLE osm_feature_parent (
  osm_type        TEXT NOT NULL,
  osm_id          INTEGER NOT NULL,
  parent_osm_type TEXT NOT NULL,
  parent_osm_id   INTEGER NOT NULL,
  method          TEXT NOT NULL,           -- contains, nearest
  PRIMARY KEY (osm_type, osm_id)
);

CREATE TABLE osm_hole_points (
  parent_osm_type TEXT NOT NULL,
  parent_osm_id   INTEGER NOT NULL,
  hole_ref        TEXT NOT NULL,
  point_kind      TEXT NOT NULL,           -- green_front, green_centre, green_back, tee, pin
  lat             REAL NOT NULL,
  lon             REAL NOT NULL,
  derived_from    TEXT NOT NULL,           -- feature ids used
  PRIMARY KEY (parent_osm_type, parent_osm_id, hole_ref, point_kind)
);

CREATE TABLE osm_coverage (
  parent_osm_type TEXT NOT NULL,
  parent_osm_id   INTEGER NOT NULL,
  grade           TEXT NOT NULL CHECK (grade IN ('A','B','C','D')),
  holes_mapped    INTEGER NOT NULL,
  greens_mapped   INTEGER NOT NULL,
  tees_mapped     INTEGER NOT NULL,
  extract_id      TEXT NOT NULL REFERENCES osm_extracts(id),
  graded_at       TEXT NOT NULL,
  PRIMARY KEY (parent_osm_type, parent_osm_id)
);

-- Crosswalk: ids only, no OSM content. Kept here so core never holds OSM-derived rows.
CREATE TABLE osm_course_links (
  parent_osm_type TEXT NOT NULL,
  parent_osm_id   INTEGER NOT NULL,
  core_course_id  TEXT,
  core_request_id TEXT,
  score           REAL,
  reasons         TEXT,
  status          TEXT NOT NULL DEFAULT 'linked' CHECK (status IN ('linked','unlinked','needs_review')),
  linked_by       TEXT NOT NULL,
  linked_at       TEXT NOT NULL,
  PRIMARY KEY (parent_osm_type, parent_osm_id)
);
