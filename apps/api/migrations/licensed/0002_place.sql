-- Finds the provider's unmatched clubs around a venue we've just added.
CREATE INDEX lic_clubs_place ON lic_clubs(latitude, longitude) WHERE linked = 0;
