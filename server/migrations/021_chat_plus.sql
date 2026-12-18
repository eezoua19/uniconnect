-- Messagerie : sondages, messages épinglés, mentions, modification, transfert, favoris, messages programmés, aperçu des liens.

ALTER TABLE messages ADD COLUMN edited_at TEXT;
ALTER TABLE messages ADD COLUMN forwarded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN mentions TEXT;                         -- JSON : identifiants des membres cités avec @
ALTER TABLE messages ADD COLUMN link_url TEXT;                         -- premier lien du message (aperçu : table link_previews)

CREATE TABLE polls (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  question   TEXT NOT NULL,
  multiple   INTEGER NOT NULL DEFAULT 0,
  closed_at  TEXT
);
CREATE TABLE poll_options (
  id         INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES polls(message_id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  label      TEXT NOT NULL
);
CREATE INDEX poll_options_message ON poll_options(message_id, position);
CREATE TABLE poll_votes (
  option_id  INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (option_id, user_id)
);

CREATE TABLE message_pins (
  message_id      INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  pinned_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX message_pins_conv ON message_pins(conversation_id);

CREATE TABLE message_stars (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, message_id)
);

CREATE TABLE scheduled_messages (
  id              INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT NOT NULL,
  send_at         TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX scheduled_messages_due ON scheduled_messages(send_at);
CREATE INDEX scheduled_messages_user ON scheduled_messages(user_id, conversation_id);

CREATE TABLE link_previews (
  url         TEXT PRIMARY KEY,
  title       TEXT,                        -- NULL : page illisible, pas d'aperçu
  description TEXT,
  fetched_at  TEXT NOT NULL
);
