-- Historique de l'assistant : conversations épinglables, avis (utile / pas utile) sur chaque réponse.
ALTER TABLE assistant_conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE assistant_messages ADD COLUMN feedback INTEGER CHECK (feedback IN (-1, 1));
