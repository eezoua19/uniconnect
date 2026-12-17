-- Synchronisation automatique des offres d'emploi.ci via la page publique de l'Agence Emploi Jeunes (17/12/2026).
-- external_id = « aej:<id> » : évite les doublons d'une synchronisation à l'autre.
ALTER TABLE opportunities ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX opportunities_external_id ON opportunities(external_id) WHERE external_id IS NOT NULL;
