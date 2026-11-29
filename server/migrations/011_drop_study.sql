-- Le studio de révision a été retiré de la plateforme : on supprime ses tables (vides partout au moment du retrait : la fonction n'avait jamais servi en production).
DROP TABLE IF EXISTS study_attempts;
DROP TABLE IF EXISTS study_cards;
DROP TABLE IF EXISTS study_sets;
