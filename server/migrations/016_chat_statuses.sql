-- Messagerie enrichie (accusés de réception, réponses, réactions) et statuts éphémères de 24 h.

-- Accusé « reçu » : dernier message arrivé sur un appareil de la personne (distinct de « lu »)
ALTER TABLE conversation_members ADD COLUMN last_delivered_id INTEGER NOT NULL DEFAULT 0;
UPDATE conversation_members SET last_delivered_id = last_read_id;

-- Statuts : un texte sur fond coloré ou une photo, visibles 24 h par les contacts (ou la promo)
CREATE TABLE statuses (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('text','image')),
  body       TEXT,                                   -- texte du statut, ou légende de la photo
  bg         TEXT NOT NULL DEFAULT 'marial',          -- fond d'un statut texte (palette fermée)
  file_id    INTEGER REFERENCES files(id),
  audience   TEXT NOT NULL DEFAULT 'contacts' CHECK (audience IN ('contacts','promo')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX statuses_user ON statuses(user_id, expires_at);
CREATE INDEX statuses_expiry ON statuses(expires_at);

CREATE TABLE status_views (
  status_id INTEGER NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
  viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (status_id, viewer_id)
);

-- Réponse à un message, ou à un statut (le statut peut avoir expiré : on garde alors une mention neutre)
ALTER TABLE messages ADD COLUMN reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN status_id INTEGER REFERENCES statuses(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN status_preview TEXT;   -- extrait du statut au moment de la réponse

-- Réactions : une seule par personne et par message
CREATE TABLE message_reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (message_id, user_id)
);
