-- A second listing of a club we already have. It's kept, out of sight, and its id leads to the one that stays.
ALTER TABLE venues ADD COLUMN merged_into TEXT REFERENCES venues(id);
CREATE INDEX venues_merged ON venues(merged_into) WHERE merged_into IS NOT NULL;
