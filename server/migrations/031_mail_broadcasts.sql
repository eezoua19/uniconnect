-- Suivi des envois d'e-mails en masse depuis l'administration : un envoi = une ligne, ses messages pointent dessus
CREATE TABLE mail_broadcasts (
  id         INTEGER PRIMARY KEY,
  sender_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  audience   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  recipients INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
ALTER TABLE mail_outbox ADD COLUMN broadcast_id INTEGER REFERENCES mail_broadcasts(id) ON DELETE SET NULL;
-- Référence donnée par le service d'envoi (Brevo / SMTP) quand il accepte le message : preuve qu'il est bien parti
ALTER TABLE mail_outbox ADD COLUMN provider_id TEXT;
CREATE INDEX mail_outbox_broadcast ON mail_outbox(broadcast_id, status);
