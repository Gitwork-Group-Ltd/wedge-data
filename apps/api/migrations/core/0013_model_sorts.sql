-- The range each model belongs to, such as every "Example Max" club together. Worked out by the AI from the names alone.
-- Only words that are in the model's own name are kept. It helps people filter, and is never published.
CREATE TABLE model_sorts (
  model_id  TEXT PRIMARY KEY REFERENCES equipment_models(id),
  family    TEXT,
  sorted_at TEXT NOT NULL
) WITHOUT ROWID;
