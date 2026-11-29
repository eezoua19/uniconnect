-- Notifications intelligentes : canal push et regroupement (digest) par catégorie, plages de silence, plafond horaire.
ALTER TABLE notification_prefs ADD COLUMN push   INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notification_prefs ADD COLUMN digest INTEGER NOT NULL DEFAULT 0;   -- 1 = un seul e-mail récapitulatif par jour au lieu d'un e-mail par notification

CREATE TABLE notification_settings (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  quiet_from       TEXT,                       -- « HH:MM » : début de la plage de silence (pas de push), heure locale = UTC + utc_offset_min
  quiet_to         TEXT,
  utc_offset_min   INTEGER NOT NULL DEFAULT 0,
  push_max_per_hour INTEGER NOT NULL DEFAULT 6
);

ALTER TABLE notifications ADD COLUMN pushed_at  TEXT;   -- poussée sur les appareils
ALTER TABLE notifications ADD COLUMN emailed_at TEXT;   -- envoyée par e-mail (immédiat ou récapitulatif)
CREATE INDEX notifications_push_recent ON notifications(user_id, pushed_at);

-- Automatisations : règles « quand [événement métier] alors [notifier] », configurables par l'administration et entièrement tracées.
CREATE TABLE automation_rules (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  event       TEXT NOT NULL,                   -- événement du bus métier (voir server/src/lib/automation.ts)
  conditions  TEXT NOT NULL DEFAULT '[]',      -- JSON : [{ field, op: 'eq'|'neq'|'contains', value }]
  audience    TEXT NOT NULL,                   -- JSON : { type: 'concerned'|'students'|'role'|'permission', ... }
  category    TEXT NOT NULL,
  title_tpl   TEXT NOT NULL,
  body_tpl    TEXT,
  link_tpl    TEXT,
  priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX automation_rules_event ON automation_rules(event, enabled);

CREATE TABLE automation_runs (
  id         INTEGER PRIMARY KEY,
  rule_id    INTEGER NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  event      TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('done','skipped','failed')),
  recipients INTEGER NOT NULL DEFAULT 0,
  detail     TEXT,
  at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX automation_runs_rule ON automation_runs(rule_id, at);
