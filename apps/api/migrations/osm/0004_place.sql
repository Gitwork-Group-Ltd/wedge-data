-- A new venue of ours looks for the map of its course here, whether or not a provider lists the club.
CREATE INDEX osm_courses_loose ON osm_courses(latitude, longitude) WHERE wedge_id IS NULL;
