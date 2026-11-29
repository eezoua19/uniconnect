-- Codes à 6 chiffres à usage unique (confirmation d'adresse e-mail à l'inscription, mot de passe oublié) : remplacent les liens.
-- Seul un condensé du code est conservé. Un code expire au bout de quelques minutes et s'invalide après trop d'essais ratés.
CREATE TABLE auth_codes (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  code_hash  TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX auth_codes_user ON auth_codes(user_id, purpose, created_at);
