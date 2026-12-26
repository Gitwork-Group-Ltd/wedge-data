-- Ids are made in time order, so the log reads newest first without an index of its own on the time.
-- Every index costs a write a row, and the free plan's daily writes are what hold back how many clubs get read.
DROP INDEX IF EXISTS audit_log_at;
