-- La liste de notifications est triée par id décroissant : sans cet index, SQLite trie dans une table temporaire
-- (coût croissant avec le nombre de notifications d'un utilisateur).
CREATE INDEX notifications_user_id ON notifications(user_id, id DESC);
