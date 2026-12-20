-- Dépôts de devoirs faits sans réseau puis envoyés au retour de la connexion : on garde l'heure de l'appareil au moment du dépôt (non vérifiée).
ALTER TABLE submissions ADD COLUMN offline_at TEXT;
