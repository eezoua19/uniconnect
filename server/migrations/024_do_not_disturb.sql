-- « Ne pas déranger » choisi par la personne elle-même : deux options indépendantes, toutes deux désactivées par défaut.
--  dnd_manual    : interrupteur manuel (actif tant que la personne ne le coupe pas)
--  dnd_in_class  : automatique pendant ses cours, d'après l'emploi du temps (groupe pour un étudiant, séances pour un enseignant)
ALTER TABLE notification_settings ADD COLUMN dnd_manual       INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notification_settings ADD COLUMN dnd_in_class     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notification_settings ADD COLUMN dnd_allow_urgent INTEGER NOT NULL DEFAULT 1;   -- les urgences et la sécurité du compte passent quand même
ALTER TABLE notification_settings ADD COLUMN dnd_buffer_min   INTEGER NOT NULL DEFAULT 5;   -- marge avant et après chaque cours
