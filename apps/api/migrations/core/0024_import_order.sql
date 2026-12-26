-- Lists that add facts to venues we already have go before lists of new venues.
ALTER TABLE import_batches ADD COLUMN go_first INTEGER NOT NULL DEFAULT 0;
