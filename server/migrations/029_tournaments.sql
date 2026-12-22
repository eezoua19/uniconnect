-- Tournois de jeux entre filières : chaque étudiant joue ses manches quand il veut pendant le tournoi, ses points vont à sa filière et à sa promo.
CREATE TABLE tournaments (
  id           INTEGER PRIMARY KEY,
  title        TEXT NOT NULL,
  subject      TEXT,                                 -- NULL : toutes les matières
  questions    INTEGER NOT NULL CHECK (questions BETWEEN 3 AND 20),
  seconds      INTEGER NOT NULL CHECK (seconds BETWEEN 8 AND 60),
  rounds       INTEGER NOT NULL CHECK (rounds BETWEEN 1 AND 5),
  counted      INTEGER NOT NULL CHECK (counted BETWEEN 1 AND 20),   -- meilleurs scores additionnés par équipe
  starts_at    TEXT NOT NULL,
  ends_at      TEXT NOT NULL,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  cancelled_at TEXT,
  start_notified_at TEXT,
  end_notified_at   TEXT,
  CHECK (ends_at > starts_at)
);
CREATE INDEX tournaments_dates ON tournaments(ends_at) WHERE cancelled_at IS NULL;

-- Filières invitées ; aucune ligne : le tournoi est ouvert à toutes.
CREATE TABLE tournament_programs (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  program_id    INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  PRIMARY KEY (tournament_id, program_id)
);

-- Une manche jouée. La filière et le niveau sont ceux du joueur au moment de la manche.
-- Les questions tirées et leurs réponses restent ici, côté serveur.
CREATE TABLE tournament_runs (
  id            INTEGER PRIMARY KEY,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id    INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  level_id      INTEGER NOT NULL REFERENCES levels(id) ON DELETE CASCADE,
  round         INTEGER NOT NULL,
  questions     TEXT NOT NULL,
  idx           INTEGER NOT NULL DEFAULT 0,
  phase         TEXT NOT NULL DEFAULT 'question' CHECK (phase IN ('question','reveal','done')),
  deadline      INTEGER NOT NULL,                    -- millisecondes, horloge du serveur
  choice        INTEGER,
  gained        INTEGER NOT NULL DEFAULT 0,
  score         INTEGER NOT NULL DEFAULT 0,
  started_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tournament_id, user_id, round)
);
CREATE INDEX tournament_runs_user ON tournament_runs(user_id);
