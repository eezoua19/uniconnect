-- Messagerie : photo et responsables de groupe, sondages anonymes ou à durée limitée, rappels créés depuis un message.

ALTER TABLE polls ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 0;
ALTER TABLE polls ADD COLUMN closes_at TEXT;                           -- fin prévue ; closed_at : fin effective
CREATE INDEX polls_due ON polls(closes_at) WHERE closed_at IS NULL AND closes_at IS NOT NULL;

ALTER TABLE conversations ADD COLUMN avatar_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE conversation_members ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;   -- responsable nommé, en plus du créateur (role = 'owner')

-- Un groupe quitté par son créateur n'avait plus personne pour gérer les membres : le plus ancien membre en devient responsable
UPDATE conversation_members SET role = 'member' WHERE left_at IS NOT NULL AND conversation_id IN (SELECT id FROM conversations WHERE kind = 'group');
UPDATE conversation_members SET is_admin = 1 WHERE rowid IN (
  SELECT (SELECT m.rowid FROM conversation_members m WHERE m.conversation_id = c.id AND m.left_at IS NULL ORDER BY m.joined_at, m.user_id LIMIT 1)
  FROM conversations c WHERE c.kind = 'group' AND NOT EXISTS (SELECT 1 FROM conversation_members o WHERE o.conversation_id = c.id AND o.left_at IS NULL AND o.role = 'owner'));

CREATE TABLE message_reminders (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  remind_at  TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, message_id)
);
CREATE INDEX message_reminders_due ON message_reminders(remind_at);
CREATE INDEX message_reminders_message ON message_reminders(message_id);
