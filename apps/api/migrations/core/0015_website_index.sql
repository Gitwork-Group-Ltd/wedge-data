-- Finding venues that share a website read the whole table once for each one.
CREATE INDEX venues_website ON venues(website) WHERE website IS NOT NULL;
