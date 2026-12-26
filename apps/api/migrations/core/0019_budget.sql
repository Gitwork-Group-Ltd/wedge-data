-- The timers ask these questions hundreds of times a day. Without an index each one read its whole table,
-- which used up the free plan's daily reads by noon on 25 December 2026.
CREATE INDEX course_requests_new ON course_requests(demand_count DESC) WHERE looked_at IS NULL AND decided_by IS NULL;
CREATE INDEX course_requests_ask ON course_requests(demand_count DESC) WHERE found = 'maybe' AND decided_by IS NULL AND ai_at IS NULL;
CREATE INDEX course_requests_suggested ON course_requests(ai_venue_id) WHERE found = 'maybe' AND decided_by IS NULL AND ai_venue_id IS NOT NULL;
CREATE INDEX venue_sorts_part ON venue_sorts(part_of) WHERE part_of IS NOT NULL;
CREATE INDEX review_sorts_pile ON review_sorts(pile, advised_at);
CREATE INDEX work_items_parent ON work_items(parent_id) WHERE parent_id IS NOT NULL;
