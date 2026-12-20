-- Pré-inscription des futurs étudiants : demande déposée sans compte, suivie avec un code de dossier + l'adresse e-mail.
CREATE TABLE preregistrations (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT NOT NULL UNIQUE,
  first_name   TEXT NOT NULL,
  last_name    TEXT NOT NULL,
  email        TEXT NOT NULL,
  phone        TEXT,
  program_id   INTEGER REFERENCES programs(id) ON DELETE SET NULL,
  level_id     INTEGER REFERENCES levels(id) ON DELETE SET NULL,
  message      TEXT,
  status       TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','in_review','accepted','rejected')),
  public_note  TEXT,     -- message de l'administration, visible par la personne qui suit son dossier
  staff_note   TEXT,     -- note interne, jamais visible de la personne
  decided_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at   TEXT,
  consent_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX preregistrations_email ON preregistrations(email);
CREATE INDEX preregistrations_status ON preregistrations(status, created_at);
