-- Nouveaux rôles (décision du 16/12/2026) :
--  · Service communication : seul habilité aux annonces officielles (retiré au responsable administratif / Scolarité).
--  · Secrétariat de département : gère les emplois du temps des filières de SON département (retiré à la Scolarité).
-- Le catalogue complet est resynchronisé par `seed` et `bootstrap` (syncRbac) ; cette migration met à jour une base existante.
INSERT OR IGNORE INTO roles(code, name, description, rank) VALUES
  ('secretary', 'Secrétariat de département', 'Emplois du temps des filières de son département', 24),
  ('communication', 'Service communication', 'Annonces officielles et actualités du campus', 26);

INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p
  WHERE r.code = 'secretary' AND p.code IN ('campus.read','chat.use','planning.read','groups.use','assist.use','map.read','events.read','events.register','opportunities.read','lost.declare','support.create','social.use','planning.manage');

INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p
  WHERE r.code = 'communication' AND p.code IN ('campus.read','chat.use','planning.read','groups.use','assist.use','map.read','events.read','events.register','opportunities.read','lost.declare','support.create','social.use','campus.publish','campus.official','events.organize','stats.read');

DELETE FROM role_permissions
  WHERE role_id = (SELECT id FROM roles WHERE code = 'officer')
    AND permission_id IN (SELECT id FROM permissions WHERE code IN ('campus.official','planning.manage'));
