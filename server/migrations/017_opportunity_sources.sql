-- UniOpportunités : chaque offre indique sa source (emploi.ci, sites officiels de l'État…) et la date
-- à laquelle elle a été vérifiée sur cette source (décision de Lionel, 16/12/2026).
ALTER TABLE opportunities ADD COLUMN source TEXT;
ALTER TABLE opportunities ADD COLUMN verified_at TEXT;
CREATE INDEX opportunities_url ON opportunities(url);
