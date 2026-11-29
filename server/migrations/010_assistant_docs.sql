-- Document joint à une conversation : seul le TEXTE extrait est conservé (le fichier d'origine est supprimé aussitôt),
-- avec la conversation, et disparaît avec elle. Journal des dépôts pour limiter leur nombre par jour et par personne.
ALTER TABLE assistant_conversations ADD COLUMN doc_name TEXT;
ALTER TABLE assistant_conversations ADD COLUMN doc_text TEXT;
CREATE TABLE assistant_attachments (
  id      INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX assistant_attachments_user ON assistant_attachments(user_id, at);
