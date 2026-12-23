-- Lets an assistant such as Claude connect by signing in, instead of someone pasting a key into it.
-- Each one gets an ordinary read key behind the scenes, so it's listed and revoked like any other.

CREATE TABLE signin_apps (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,           -- what the app calls itself; anyone can claim any name
  redirect_uris TEXT NOT NULL,           -- JSON list: the only places a sign-in may return to
  created_at    TEXT NOT NULL
);

-- One-time codes, good for two minutes. Only hashes are kept.
CREATE TABLE signin_codes (
  code_hash    TEXT PRIMARY KEY,
  app_id       TEXT NOT NULL REFERENCES signin_apps(id),
  email        TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge    TEXT NOT NULL,
  notes        INTEGER NOT NULL CHECK (notes IN (0,1)),
  expires_at   TEXT NOT NULL
);

-- Who allowed what. The key itself lasts hours and is renewed with the refresh token.
CREATE TABLE signin_grants (
  token_id     TEXT PRIMARY KEY REFERENCES api_tokens(id),
  app_id       TEXT NOT NULL REFERENCES signin_apps(id),
  email        TEXT NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  old_hash     TEXT,                     -- the one before, so reuse of a stolen token shows up
  renewed_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL
);
CREATE INDEX signin_grants_app ON signin_grants(app_id);
CREATE INDEX signin_grants_old ON signin_grants(old_hash);

-- Finding a venue's neighbours, one row of an import at a time.
CREATE INDEX venues_place ON venues(latitude, longitude);
