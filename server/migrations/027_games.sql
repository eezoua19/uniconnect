-- Jeux éducatifs : banque de contenus, scores personnels, cartes mémoire espacées, parties à plusieurs.

-- Un « élément » est une question, une affirmation, un terme à définir, une suite à remettre dans l'ordre ou une énigme.
-- Le contenu (payload) est du JSON validé côté serveur selon le type (voir modules/games.ts).
CREATE TABLE game_items (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('qcm','vf','term','order','puzzle')),
  subject     TEXT NOT NULL,
  level       INTEGER NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 3),
  payload     TEXT NOT NULL,
  explanation TEXT,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  starter     INTEGER NOT NULL DEFAULT 0,          -- 1 : contenu de départ fourni avec l'application
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at TEXT
);
CREATE INDEX game_items_kind_subject ON game_items(kind, subject) WHERE archived_at IS NULL;

-- Parties terminées : solo (score déclaré par l'appareil, jamais classé) ou à plusieurs (score calculé par le serveur).
CREATE TABLE game_scores (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game        TEXT NOT NULL,
  subject     TEXT,
  score       INTEGER NOT NULL CHECK (score >= 0),
  max_score   INTEGER NOT NULL CHECK (max_score >= 0),
  multiplayer INTEGER NOT NULL DEFAULT 0,
  rank        INTEGER,                              -- place dans la partie à plusieurs (1 = vainqueur)
  players     INTEGER,
  duration_ms INTEGER,
  played_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX game_scores_user ON game_scores(user_id, played_at);
CREATE INDEX game_scores_multi ON game_scores(multiplayer, played_at);

-- Cartes mémoire à répétition espacée (boîtes de Leitner) : une carte ratée revient vite, une carte sue s'espace.
CREATE TABLE game_card_state (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES game_items(id) ON DELETE CASCADE,
  box     INTEGER NOT NULL DEFAULT 1 CHECK (box BETWEEN 1 AND 5),
  due_at  TEXT NOT NULL,
  seen    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX game_card_due ON game_card_state(user_id, due_at);

INSERT OR IGNORE INTO permissions(code, module, description, sensitive) VALUES
  ('games.play', 'UniJeux', 'Jouer seul ou avec des camarades aux jeux éducatifs', 0),
  ('games.author', 'UniJeux', 'Créer et retirer des contenus de jeux (questions, termes, énigmes)', 0);
INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'games.play';
INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'games.author' WHERE r.code IN ('teacher','officer','admin','superadmin');
