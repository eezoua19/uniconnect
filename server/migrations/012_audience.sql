-- Mesure d'audience respectueuse de la vie privée : un simple compteur de pages vues par jour et par section.
-- Aucune adresse IP, aucun identifiant, aucun cookie, aucun agent utilisateur n'est enregistré : impossible de relier une ligne à une personne.
-- Le navigateur n'envoie un signal qu'après le consentement explicite de la personne (bandeau « Cookies et mesure d'audience »).
CREATE TABLE audience_daily (
  day  TEXT    NOT NULL,            -- AAAA-MM-JJ (UTC)
  path TEXT    NOT NULL,            -- première section de l'adresse seulement, ex. « /planning » (jamais d'identifiant ni de paramètre)
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path)
) WITHOUT ROWID;
