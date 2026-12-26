CREATE INDEX named_models_ask ON named_models(brand, name) WHERE asked_at IS NULL;
