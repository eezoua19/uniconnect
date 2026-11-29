-- Notifications push (Web Push) : un abonnement par navigateur/appareil. Supprimé à la désinscription, à la déconnexion explicite
-- de l'appareil, ou quand le service de push répond 404/410 (abonnement expiré).
CREATE TABLE push_subscriptions (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  user_agent TEXT,
  failures   INTEGER NOT NULL DEFAULT 0,
  last_ok_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);
