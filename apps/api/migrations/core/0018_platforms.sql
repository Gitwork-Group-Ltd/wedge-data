-- Which platform a key was made for, so its setup page can show whether it's working.
ALTER TABLE api_tokens ADD COLUMN platform TEXT;
UPDATE api_tokens SET platform = 'assistants' WHERE id IN (SELECT token_id FROM signin_grants);
