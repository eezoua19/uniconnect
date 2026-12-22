-- Vie des clubs : chaque club a son fil de publications (texte et photos).
CREATE TABLE club_posts (
  id         INTEGER PRIMARY KEY,
  club_id    INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL DEFAULT '',             -- vide si la publication ne porte que des photos
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX club_posts_club ON club_posts(club_id, id);
CREATE INDEX club_posts_user ON club_posts(user_id, created_at);

CREATE TABLE club_post_photos (
  post_id INTEGER NOT NULL REFERENCES club_posts(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  ord     INTEGER NOT NULL,
  PRIMARY KEY (post_id, file_id)
);
CREATE INDEX club_post_photos_file ON club_post_photos(file_id);
