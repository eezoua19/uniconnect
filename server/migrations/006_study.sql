-- Studio de révision : contenus générés à partir d'une ressource de cours, fiches à répétition espacée, tentatives de quiz.
CREATE TABLE study_sets (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES course_resources(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('summary','flashcards','quiz')),
  title       TEXT NOT NULL,
  content     TEXT NOT NULL,                 -- JSON : éléments déjà vérifiés (citation retrouvée mot pour mot dans la ressource)
  dropped     INTEGER NOT NULL DEFAULT 0,    -- éléments proposés par l'IA puis écartés faute de citation exacte
  model       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX study_sets_user ON study_sets(user_id, created_at);

CREATE TABLE study_cards (
  id        INTEGER PRIMARY KEY,
  set_id    INTEGER NOT NULL REFERENCES study_sets(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  front     TEXT NOT NULL,
  back      TEXT NOT NULL,
  quote     TEXT NOT NULL,
  box       INTEGER NOT NULL DEFAULT 1 CHECK (box BETWEEN 1 AND 5),   -- boîtes de Leitner
  due_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reps      INTEGER NOT NULL DEFAULT 0,
  last_at   TEXT
);
CREATE INDEX study_cards_due ON study_cards(user_id, due_at);

CREATE TABLE study_attempts (
  id         INTEGER PRIMARY KEY,
  set_id     INTEGER NOT NULL REFERENCES study_sets(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score      INTEGER NOT NULL,
  total      INTEGER NOT NULL,
  missed     TEXT NOT NULL,                  -- JSON : indices des questions ratées (sert au quiz adaptatif)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX study_attempts_set ON study_attempts(set_id, created_at);
