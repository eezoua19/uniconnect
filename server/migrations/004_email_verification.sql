-- Confirmation d'adresse e-mail à l'inscription : un compte « pending » ne peut pas se connecter tant que le lien n'a pas été ouvert.
CREATE TABLE email_verifications (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,            -- seul le hachage SHA-256 du jeton est conservé
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX email_verifications_user ON email_verifications(user_id);
