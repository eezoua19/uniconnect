-- Marketplace entre étudiants : activation payante du compte vendeur (mobile money, vérifiée par l'administration) et annonces.
CREATE TABLE market_payments (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operator    TEXT NOT NULL CHECK (operator IN ('orange','mtn','moov','wave')),
  phone       TEXT NOT NULL,
  reference   TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  duration_days INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
  note        TEXT,
  decided_by  INTEGER REFERENCES users(id),
  decided_at  TEXT,
  expires_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Une même référence de transaction ne peut servir qu'une fois (sauf si elle a été refusée pour erreur de saisie)
CREATE UNIQUE INDEX market_payments_ref ON market_payments(operator, reference) WHERE status != 'rejected';
CREATE INDEX market_payments_user ON market_payments(user_id, status);

CREATE TABLE market_listings (
  id            INTEGER PRIMARY KEY,
  seller_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('product','service')),
  title         TEXT NOT NULL,
  description   TEXT NOT NULL,
  category      TEXT NOT NULL,
  price         INTEGER,
  photo_file_id INTEGER REFERENCES files(id),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','sold','archived','removed')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT
);
CREATE INDEX market_listings_status ON market_listings(status, created_at);

INSERT OR IGNORE INTO permissions(code, module, description, sensitive) VALUES
  ('market.use', 'Marketplace', 'Consulter les annonces et proposer des articles ou services', 0),
  ('market.manage', 'Marketplace', 'Activer les comptes vendeurs et retirer des annonces', 1);
INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'market.use';
INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'market.manage' WHERE r.code IN ('admin','superadmin');
