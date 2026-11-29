-- UniConnect — schéma initial
-- Conventions : dates ISO-8601 UTC (TEXT), booléens INTEGER 0/1, clés étrangères actives.

-- ───────────────────────── Organisation universitaire ─────────────────────────
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE faculties (
  id   INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);

CREATE TABLE departments (
  id         INTEGER PRIMARY KEY,
  faculty_id INTEGER NOT NULL REFERENCES faculties(id) ON DELETE RESTRICT,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL
);

CREATE TABLE programs (
  id            INTEGER PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  description   TEXT
);

CREATE TABLE levels (
  id   INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  ord  INTEGER NOT NULL
);

CREATE TABLE academic_years (
  id         INTEGER PRIMARY KEY,
  label      TEXT NOT NULL UNIQUE,
  starts_on  TEXT NOT NULL,
  ends_on    TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0,1)),
  CHECK (ends_on > starts_on)
);
CREATE UNIQUE INDEX one_current_year ON academic_years(is_current) WHERE is_current = 1;

CREATE TABLE semesters (
  id               INTEGER PRIMARY KEY,
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  label            TEXT NOT NULL,
  starts_on        TEXT NOT NULL,
  ends_on          TEXT NOT NULL,
  UNIQUE (academic_year_id, label)
);

CREATE TABLE class_groups (
  id               INTEGER PRIMARY KEY,
  program_id       INTEGER NOT NULL REFERENCES programs(id) ON DELETE RESTRICT,
  level_id         INTEGER NOT NULL REFERENCES levels(id) ON DELETE RESTRICT,
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE RESTRICT,
  name             TEXT NOT NULL,
  UNIQUE (program_id, level_id, academic_year_id, name)
);

CREATE TABLE subjects (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE RESTRICT,
  level_id   INTEGER NOT NULL REFERENCES levels(id) ON DELETE RESTRICT,
  semester   TEXT,
  credits    INTEGER
);

-- ───────────────────────── Comptes, rôles, permissions ─────────────────────────
CREATE TABLE users (
  id               INTEGER PRIMARY KEY,
  email            TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash    TEXT NOT NULL,
  first_name       TEXT NOT NULL,
  last_name        TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','pending')),
  matricule        TEXT UNIQUE,
  department_id    INTEGER REFERENCES departments(id),
  program_id       INTEGER REFERENCES programs(id),
  level_id         INTEGER REFERENCES levels(id),
  group_id         INTEGER REFERENCES class_groups(id),
  academic_year_id INTEGER REFERENCES academic_years(id),
  avatar_file_id   INTEGER,
  bio              TEXT,
  phone            TEXT,
  show_online      INTEGER NOT NULL DEFAULT 1,
  mfa_secret       TEXT,
  mfa_enabled      INTEGER NOT NULL DEFAULT 0,
  onboarded_at     TEXT,
  email_verified_at TEXT,
  failed_logins    INTEGER NOT NULL DEFAULT 0,
  locked_until     TEXT,
  password_changed_at TEXT,
  last_seen_at     TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX users_cohort ON users(program_id, level_id, group_id);

CREATE TABLE roles (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT,
  rank        INTEGER NOT NULL
);

CREATE TABLE permissions (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  module      TEXT NOT NULL,
  description TEXT NOT NULL,
  sensitive   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE role_permissions (
  role_id       INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE user_roles (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id    INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  granted_by INTEGER REFERENCES users(id),
  granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, role_id)
);

-- Permissions individuelles (périmètre d'un administrateur ou d'un responsable)
CREATE TABLE user_permissions (
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  effect        TEXT NOT NULL DEFAULT 'grant' CHECK (effect IN ('grant','deny')),
  granted_by    INTEGER REFERENCES users(id),
  granted_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, permission_id)
);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,           -- SHA-256 du jeton (le jeton brut n'est jamais stocké)
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at   TEXT NOT NULL,
  last_used_at TEXT,
  ip           TEXT,
  user_agent   TEXT,
  mfa_verified INTEGER NOT NULL DEFAULT 0,
  reauth_at    TEXT,
  revoked_at   TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE login_history (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email      TEXT,
  success    INTEGER NOT NULL,
  reason     TEXT,
  ip         TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX login_history_user ON login_history(user_id, created_at);

CREATE TABLE password_resets (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at    TEXT
);

-- File d'envoi d'e-mails (le transport SMTP est branché si configuré)
CREATE TABLE mail_outbox (
  id         INTEGER PRIMARY KEY,
  to_email   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','dev')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at    TEXT
);

-- ───────────────────────── Transverses ─────────────────────────
CREATE TABLE files (
  id            INTEGER PRIMARY KEY,
  owner_id      INTEGER NOT NULL REFERENCES users(id),
  scope         TEXT NOT NULL,           -- learn, submission, chat, lost, support, group, campus, avatar, event
  scope_id      INTEGER,
  original_name TEXT NOT NULL,
  stored_name   TEXT NOT NULL UNIQUE,
  mime          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  sha256        TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at    TEXT
);
CREATE INDEX files_scope ON files(scope, scope_id);

CREATE TABLE notifications (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category   TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  priority   TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  dedupe_key TEXT,
  read_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX notifications_user ON notifications(user_id, read_at, created_at);

CREATE TABLE notification_prefs (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  in_app   INTEGER NOT NULL DEFAULT 1,
  email    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, category)
);

-- Journal d'audit chaîné (chaque ligne contient le hash de la précédente) et en ajout seul.
CREATE TABLE audit_logs (
  id        INTEGER PRIMARY KEY,
  at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor_id  INTEGER,
  action    TEXT NOT NULL,
  entity    TEXT,
  entity_id TEXT,
  details   TEXT,
  ip        TEXT,
  severity  TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
  prev_hash TEXT NOT NULL,
  hash      TEXT NOT NULL
);
CREATE INDEX audit_logs_action ON audit_logs(action, at);
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs est en ajout seul'); END;
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs est en ajout seul'); END;

-- Journal d'activité pédagogique et d'usage (alimente UniProgress et les statistiques)
CREATE TABLE activity_log (
  id        INTEGER PRIMARY KEY,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module    TEXT NOT NULL,
  action    TEXT NOT NULL,
  entity    TEXT,
  entity_id INTEGER,
  at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX activity_user ON activity_log(user_id, module, at);
CREATE INDEX activity_entity ON activity_log(entity, entity_id);

CREATE TABLE favorites (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity     TEXT NOT NULL,
  entity_id  INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, entity, entity_id)
);

-- Signalements (modération transverse)
CREATE TABLE reports (
  id          INTEGER PRIMARY KEY,
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  entity      TEXT NOT NULL,
  entity_id   INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  resolution  TEXT,
  handled_by  INTEGER REFERENCES users(id),
  handled_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (reporter_id, entity, entity_id)
);

-- Services universitaires (UniCampus, UniSupport, UniMap)
CREATE TABLE services (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT,
  email       TEXT,
  hours       TEXT,
  building_id INTEGER,
  sla_hours   INTEGER NOT NULL DEFAULT 72
);
CREATE TABLE service_staff (
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_lead    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (service_id, user_id)
);

-- ───────────────────────── 01 UniLearn ─────────────────────────
CREATE TABLE courses (
  id          INTEGER PRIMARY KEY,
  subject_id  INTEGER NOT NULL REFERENCES subjects(id),
  teacher_id  INTEGER NOT NULL REFERENCES users(id),
  title       TEXT NOT NULL,
  description TEXT,
  program_id  INTEGER NOT NULL REFERENCES programs(id),
  level_id    INTEGER NOT NULL REFERENCES levels(id),
  group_id    INTEGER REFERENCES class_groups(id),
  semester_id INTEGER REFERENCES semesters(id),
  status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','archived')),
  publish_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX courses_audience ON courses(program_id, level_id, group_id, status);
CREATE INDEX courses_teacher ON courses(teacher_id);

CREATE TABLE course_resources (
  id           INTEGER PRIMARY KEY,
  course_id    INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('cours','td','tp','corrige','support','lien')),
  title        TEXT NOT NULL,
  description  TEXT,
  file_id      INTEGER REFERENCES files(id),
  url          TEXT,
  text_content TEXT,                      -- texte exploitable pour la recherche et UniAssist
  version      INTEGER NOT NULL DEFAULT 1,
  replaces_id  INTEGER REFERENCES course_resources(id),
  is_current   INTEGER NOT NULL DEFAULT 1,
  downloadable INTEGER NOT NULL DEFAULT 1,
  publish_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at   TEXT,
  created_by   INTEGER NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX resources_course ON course_resources(course_id, is_current);

CREATE TABLE assignments (
  id           INTEGER PRIMARY KEY,
  course_id    INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  instructions TEXT,
  file_id      INTEGER REFERENCES files(id),
  due_at       TEXT NOT NULL,
  max_points   REAL NOT NULL DEFAULT 20,
  allow_late   INTEGER NOT NULL DEFAULT 0,
  created_by   INTEGER NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reminded_at  TEXT
);
CREATE INDEX assignments_due ON assignments(due_at);

CREATE TABLE submissions (
  id            INTEGER PRIMARY KEY,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id    INTEGER NOT NULL REFERENCES users(id),
  file_id       INTEGER REFERENCES files(id),
  comment       TEXT,
  attempt       INTEGER NOT NULL DEFAULT 1,
  submitted_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  is_late       INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','graded')),
  grade         REAL,
  feedback      TEXT,
  graded_by     INTEGER REFERENCES users(id),
  graded_at     TEXT,
  UNIQUE (assignment_id, student_id)
);

-- ───────────────────────── 02 UniTrouve ─────────────────────────
CREATE TABLE lost_items (
  id           INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('lost','found')),
  status       TEXT NOT NULL CHECK (status IN ('lost','found','claim','recovered','closed')),
  title        TEXT NOT NULL,
  description  TEXT NOT NULL,
  category     TEXT NOT NULL,
  location     TEXT NOT NULL,
  occurred_on  TEXT NOT NULL,
  photo_file_id INTEGER REFERENCES files(id),
  reporter_id  INTEGER NOT NULL REFERENCES users(id),
  hidden       INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at    TEXT
);
CREATE INDEX lost_items_status ON lost_items(status, kind, created_at);

CREATE TABLE lost_item_events (
  id          INTEGER PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES lost_items(id) ON DELETE CASCADE,
  actor_id    INTEGER NOT NULL REFERENCES users(id),
  from_status TEXT,
  to_status   TEXT NOT NULL,
  note        TEXT,
  at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── 03 UniCampus ─────────────────────────
CREATE TABLE announcements (
  id                INTEGER PRIMARY KEY,
  title             TEXT NOT NULL,
  summary           TEXT,
  body              TEXT NOT NULL,
  category          TEXT NOT NULL CHECK (category IN ('actualite','annonce','communique','examen','inscription','evenement')),
  is_official       INTEGER NOT NULL DEFAULT 0,
  author_id         INTEGER NOT NULL REFERENCES users(id),
  service_id        INTEGER REFERENCES services(id),
  image_file_id     INTEGER REFERENCES files(id),
  publish_at        TEXT NOT NULL,
  expires_at        TEXT,
  target_program_id INTEGER REFERENCES programs(id),
  target_level_id   INTEGER REFERENCES levels(id),
  target_group_id   INTEGER REFERENCES class_groups(id),
  pinned            INTEGER NOT NULL DEFAULT 0,
  archived          INTEGER NOT NULL DEFAULT 0,
  notified_at       TEXT,
  views             INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX announcements_publish ON announcements(archived, publish_at);

CREATE TABLE academic_calendar (
  id                INTEGER PRIMARY KEY,
  academic_year_id  INTEGER NOT NULL REFERENCES academic_years(id),
  title             TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('examen','inscription','vacances','rentree','deliberation','autre')),
  starts_on         TEXT NOT NULL,
  ends_on           TEXT NOT NULL,
  description       TEXT,
  target_program_id INTEGER REFERENCES programs(id),
  target_level_id   INTEGER REFERENCES levels(id),
  created_by        INTEGER REFERENCES users(id)
);

-- ───────────────────────── 04 UniChat ─────────────────────────
CREATE TABLE conversations (
  id              INTEGER PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('direct','group')),
  title           TEXT,
  direct_key      TEXT UNIQUE,            -- "minId:maxId" pour éviter les doublons de conversations privées
  context_entity  TEXT,
  context_id      INTEGER,
  created_by      INTEGER NOT NULL REFERENCES users(id),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_message_at TEXT
);

CREATE TABLE conversation_members (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  joined_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_read_id    INTEGER NOT NULL DEFAULT 0,
  left_at         TEXT,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX conv_members_user ON conversation_members(user_id);

CREATE TABLE messages (
  id              INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       INTEGER NOT NULL REFERENCES users(id),
  body            TEXT,
  file_id         INTEGER REFERENCES files(id),
  client_id       TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at      TEXT,
  UNIQUE (sender_id, client_id)
);
CREATE INDEX messages_conv ON messages(conversation_id, id);

CREATE TABLE user_blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (blocker_id, blocked_id)
);

-- ───────────────────────── 05 UniPlanning ─────────────────────────
CREATE TABLE rooms (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  building_id INTEGER,
  capacity    INTEGER NOT NULL DEFAULT 30,
  kind        TEXT NOT NULL DEFAULT 'salle' CHECK (kind IN ('salle','amphi','labo','salle_info'))
);

CREATE TABLE timetable_entries (
  id          INTEGER PRIMARY KEY,
  subject_id  INTEGER NOT NULL REFERENCES subjects(id),
  teacher_id  INTEGER NOT NULL REFERENCES users(id),
  room_id     INTEGER NOT NULL REFERENCES rooms(id),
  group_id    INTEGER NOT NULL REFERENCES class_groups(id),
  semester_id INTEGER REFERENCES semesters(id),
  kind        TEXT NOT NULL CHECK (kind IN ('CM','TD','TP','EXAMEN')),
  starts_at   TEXT NOT NULL,
  ends_at     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','modified','cancelled')),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (ends_at > starts_at)
);
CREATE INDEX tt_room ON timetable_entries(room_id, starts_at);
CREATE INDEX tt_teacher ON timetable_entries(teacher_id, starts_at);
CREATE INDEX tt_group ON timetable_entries(group_id, starts_at);

CREATE TABLE timetable_changes (
  id       INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES timetable_entries(id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  change   TEXT NOT NULL,
  at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── 06 UniGroup ─────────────────────────
CREATE TABLE workgroups (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  visibility  TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  course_id   INTEGER REFERENCES courses(id),
  owner_id    INTEGER NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE workgroup_members (
  group_id  INTEGER NOT NULL REFERENCES workgroups(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('lead','member')),
  status    TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','invited')),
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE workgroup_posts (
  id         INTEGER PRIMARY KEY,
  group_id   INTEGER NOT NULL REFERENCES workgroups(id) ON DELETE CASCADE,
  author_id  INTEGER NOT NULL REFERENCES users(id),
  body       TEXT,
  file_id    INTEGER REFERENCES files(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE projects (
  id          INTEGER PRIMARY KEY,
  group_id    INTEGER NOT NULL REFERENCES workgroups(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  due_on      TEXT,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE tasks (
  id          INTEGER PRIMARY KEY,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT,
  status      TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','review','done')),
  assignee_id INTEGER REFERENCES users(id),
  due_on      TEXT,
  position    REAL NOT NULL DEFAULT 0,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX tasks_project ON tasks(project_id, status, position);

CREATE TABLE task_comments (
  id         INTEGER PRIMARY KEY,
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id  INTEGER NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE workgroup_activity (
  id       INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES workgroups(id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  action   TEXT NOT NULL,
  details  TEXT,
  at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── 07 UniAssist ─────────────────────────
CREATE TABLE assistant_conversations (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE assistant_messages (
  id              INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content         TEXT NOT NULL,
  sources         TEXT,
  mode            TEXT CHECK (mode IN ('ai','fallback','error')),
  tokens_in       INTEGER,
  tokens_out      INTEGER,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── 08 UniMap ─────────────────────────
CREATE TABLE map_buildings (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('academique','amphi','bibliotheque','restauration','administration','sanitaire','sport','service','residence')),
  description TEXT,
  x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,   -- position sur le plan (unités du plan)
  lat REAL, lng REAL,                                                    -- coordonnées GPS optionnelles, saisies par l'administration
  verified    INTEGER NOT NULL DEFAULT 0,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE map_locations (
  id          INTEGER PRIMARY KEY,
  building_id INTEGER NOT NULL REFERENCES map_buildings(id) ON DELETE CASCADE,
  room_id     INTEGER REFERENCES rooms(id),
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  floor       TEXT,
  description TEXT
);

CREATE TABLE map_nodes (
  id          INTEGER PRIMARY KEY,
  x REAL NOT NULL, y REAL NOT NULL,
  building_id INTEGER REFERENCES map_buildings(id) ON DELETE CASCADE,
  label       TEXT
);
CREATE TABLE map_edges (
  id INTEGER PRIMARY KEY,
  a  INTEGER NOT NULL REFERENCES map_nodes(id) ON DELETE CASCADE,
  b  INTEGER NOT NULL REFERENCES map_nodes(id) ON DELETE CASCADE,
  UNIQUE (a, b)
);

-- ───────────────────────── 09 UniID ─────────────────────────
CREATE TABLE student_cards (
  id               INTEGER PRIMARY KEY,
  user_id          INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  card_number      TEXT NOT NULL UNIQUE,
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','lost','expired')),
  status_reason    TEXT,
  issued_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_on       TEXT NOT NULL,
  token_hash       TEXT UNIQUE,
  token_expires_at TEXT
);

CREATE TABLE card_verifications (
  id      INTEGER PRIMARY KEY,
  card_id INTEGER REFERENCES student_cards(id) ON DELETE CASCADE,
  result  TEXT NOT NULL,
  ip      TEXT,
  at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── 10 UniPrésence ─────────────────────────
CREATE TABLE attendance_sessions (
  id                 INTEGER PRIMARY KEY,
  timetable_entry_id INTEGER REFERENCES timetable_entries(id),
  subject_id         INTEGER NOT NULL REFERENCES subjects(id),
  group_id           INTEGER NOT NULL REFERENCES class_groups(id),
  teacher_id         INTEGER NOT NULL REFERENCES users(id),
  title              TEXT NOT NULL,
  secret             TEXT NOT NULL,
  rotation_seconds   INTEGER NOT NULL DEFAULT 20,
  require_pin        INTEGER NOT NULL DEFAULT 0,
  pin                TEXT,
  opens_at           TEXT NOT NULL,
  closes_at          TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE attendance_records (
  id                INTEGER PRIMARY KEY,
  session_id        INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id        INTEGER NOT NULL REFERENCES users(id),
  status            TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
  method            TEXT NOT NULL CHECK (method IN ('qr','manual')),
  checked_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ip                TEXT,
  device_hash       TEXT,
  flagged           INTEGER NOT NULL DEFAULT 0,
  flag_reason       TEXT,
  corrected_by      INTEGER REFERENCES users(id),
  correction_reason TEXT,
  UNIQUE (session_id, student_id)
);

-- ───────────────────────── 11 UniProgress ─────────────────────────
CREATE TABLE goals (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  target_date TEXT,
  done_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Résultats officiels : alimentés uniquement par la scolarité (aucune saisie étudiante)
CREATE TABLE official_results (
  id          INTEGER PRIMARY KEY,
  student_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id  INTEGER NOT NULL REFERENCES subjects(id),
  semester_id INTEGER REFERENCES semesters(id),
  grade       REAL NOT NULL,
  published_by INTEGER NOT NULL REFERENCES users(id),
  published_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (student_id, subject_id, semester_id)
);

-- ───────────────────────── 12 UniEvents ─────────────────────────
CREATE TABLE events (
  id                    INTEGER PRIMARY KEY,
  title                 TEXT NOT NULL,
  description           TEXT NOT NULL,
  kind                  TEXT NOT NULL CHECK (kind IN ('conference','formation','concours','portes_ouvertes','sport','associatif','culture')),
  location              TEXT NOT NULL,
  starts_at             TEXT NOT NULL,
  ends_at               TEXT NOT NULL,
  capacity              INTEGER,
  registration_deadline TEXT,
  organizer_id          INTEGER NOT NULL REFERENCES users(id),
  status                TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','cancelled')),
  image_file_id         INTEGER REFERENCES files(id),
  reminded_at           TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (ends_at > starts_at)
);
CREATE INDEX events_start ON events(status, starts_at);

CREATE TABLE event_registrations (
  id            INTEGER PRIMARY KEY,
  event_id      INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'registered' CHECK (status IN ('registered','cancelled','attended')),
  ticket_code   TEXT NOT NULL UNIQUE,
  registered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  checked_in_at TEXT,
  UNIQUE (event_id, user_id)
);

-- ───────────────────────── 13 UniOffline ─────────────────────────
CREATE TABLE offline_sync_records (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_op_id TEXT NOT NULL,
  op           TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('applied','rejected','conflict')),
  result       TEXT,
  at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, client_op_id)
);

-- ───────────────────────── 14 UniOpportunités ─────────────────────────
CREATE TABLE opportunities (
  id                INTEGER PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('stage','bourse','concours','formation','emploi')),
  title             TEXT NOT NULL,
  organization      TEXT NOT NULL,
  description       TEXT NOT NULL,
  eligibility       TEXT,
  location          TEXT,
  deadline          TEXT,
  url               TEXT,
  target_program_id INTEGER REFERENCES programs(id),
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  review_note       TEXT,
  submitted_by      INTEGER NOT NULL REFERENCES users(id),
  reviewed_by       INTEGER REFERENCES users(id),
  reviewed_at       TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX opportunities_status ON opportunities(status, deadline);

CREATE TABLE opportunity_alerts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL,
  PRIMARY KEY (user_id, kind)
);

-- ───────────────────────── 15 UniSupport ─────────────────────────
CREATE TABLE tickets (
  id             INTEGER PRIMARY KEY,
  number         TEXT NOT NULL UNIQUE,
  requester_id   INTEGER NOT NULL REFERENCES users(id),
  service_id     INTEGER NOT NULL REFERENCES services(id),
  subject        TEXT NOT NULL,
  description    TEXT NOT NULL,
  priority       TEXT NOT NULL DEFAULT 'normale' CHECK (priority IN ('basse','normale','haute','urgente')),
  status         TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','received','in_progress','waiting','resolved','closed')),
  assignee_id    INTEGER REFERENCES users(id),
  due_at         TEXT NOT NULL,
  escalated      INTEGER NOT NULL DEFAULT 0,
  rating         INTEGER CHECK (rating BETWEEN 1 AND 5),
  rating_comment TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at      TEXT
);
CREATE INDEX tickets_service ON tickets(service_id, status);
CREATE INDEX tickets_requester ON tickets(requester_id);

CREATE TABLE ticket_messages (
  id         INTEGER PRIMARY KEY,
  ticket_id  INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id  INTEGER NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  file_id    INTEGER REFERENCES files(id),
  internal   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE ticket_events (
  id        INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  actor_id  INTEGER NOT NULL REFERENCES users(id),
  action    TEXT NOT NULL,
  details   TEXT,
  at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── Exploitation ─────────────────────────
CREATE TABLE backups (
  id         INTEGER PRIMARY KEY,
  file_name  TEXT NOT NULL,
  size       INTEGER,
  sha256     TEXT,
  status     TEXT NOT NULL CHECK (status IN ('ok','failed')),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
