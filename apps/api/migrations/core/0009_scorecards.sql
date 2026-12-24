-- How many golfers sent the same card. The hash only means something next to one card, so it can't follow a person around.
CREATE INDEX source_records_card ON source_records (content_hash) WHERE contributor_hash IS NOT NULL;
