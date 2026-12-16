-- Connecter les étudiants : profil public, clubs et associations, entraide.

-- Profil public : une accroche, des compétences et des liens. La visibilité est choisie par la personne :
-- 'campus' (tout utilisateur connecté), 'program' (sa filière seulement) ou 'private' (personne, hors administration habilitée).
ALTER TABLE users ADD COLUMN headline TEXT;
ALTER TABLE users ADD COLUMN skills TEXT NOT NULL DEFAULT '[]';           -- JSON : liste de compétences (au plus 12)
ALTER TABLE users ADD COLUMN links TEXT NOT NULL DEFAULT '{}';            -- JSON : { github, linkedin, site } en http(s)
ALTER TABLE users ADD COLUMN profile_visibility TEXT NOT NULL DEFAULT 'campus' CHECK (profile_visibility IN ('campus','program','private'));

-- Clubs et associations du campus
CREATE TABLE clubs (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  category    TEXT NOT NULL CHECK (category IN ('tech','culture','sport','solidarite','entrepreneuriat','spiritualite','autre')),
  description TEXT NOT NULL,
  contact     TEXT,                          -- lieu ou créneau de rencontre (texte libre)
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at TEXT
);

CREATE TABLE club_members (
  club_id   INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','lead')),
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (club_id, user_id)
);
CREATE INDEX club_members_user ON club_members(user_id);

-- Entraide : « je cherche de l'aide » ou « je peux aider » sur une matière ou un sujet
CREATE TABLE help_posts (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('need','offer')),
  topic       TEXT NOT NULL,
  details     TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at   TEXT
);
CREATE INDEX help_posts_open ON help_posts(status, created_at);

-- Permissions (installations existantes : le seed les resynchronise aussi via lib/rbac.ts)
INSERT INTO permissions(code, module, description, sensitive) VALUES
  ('social.use', 'UniCommunauté', 'Annuaire des camarades, clubs et entraide', 0),
  ('clubs.moderate', 'UniCommunauté', 'Modérer les clubs et les annonces d’entraide', 0)
ON CONFLICT(code) DO NOTHING;
INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'social.use' WHERE r.code IN ('student','teacher','officer','admin','superadmin');
INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'clubs.moderate' WHERE r.code IN ('admin','superadmin');
