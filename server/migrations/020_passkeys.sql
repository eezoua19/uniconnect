-- Connexion par Face ID, empreinte ou code de l'appareil (WebAuthn / clés d'accès), réservée aux comptes étudiants.
-- Seule la clé PUBLIQUE est conservée : elle ne permet pas de se connecter à la place de la personne.
CREATE TABLE passkeys (
  id           TEXT PRIMARY KEY,                          -- identifiant de la clé d'accès (base64url)
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key   BLOB NOT NULL,
  counter      INTEGER NOT NULL DEFAULT 0,
  transports   TEXT,
  name         TEXT NOT NULL,
  device_type  TEXT,
  backed_up    INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT
);
CREATE INDEX passkeys_user ON passkeys(user_id);
