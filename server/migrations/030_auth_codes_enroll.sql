-- Nouvel usage des codes à 6 chiffres : activation de la double authentification d'un compte sensible (code envoyé par e-mail).
CREATE TABLE auth_codes_new (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('verify','reset','enroll')),
  code_hash  TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO auth_codes_new(id, user_id, purpose, code_hash, expires_at, attempts, used_at, created_at)
  SELECT id, user_id, purpose, code_hash, expires_at, attempts, used_at, created_at FROM auth_codes;
DROP TABLE auth_codes;
ALTER TABLE auth_codes_new RENAME TO auth_codes;
CREATE INDEX auth_codes_user ON auth_codes(user_id, purpose, created_at);
