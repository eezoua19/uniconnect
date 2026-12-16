// Catalogue des rôles et permissions. Source unique : le seed et le bootstrap s'y réfèrent,
// les attributions effectives restent en base et sont modifiables par le Super Administrateur.

export const ROLES = [
  { code: 'student', name: 'Étudiant', rank: 10, description: 'Accès aux services académiques et à la vie de campus' },
  { code: 'teacher', name: 'Enseignant', rank: 20, description: 'Publication pédagogique, devoirs, présences' },
  { code: 'secretary', name: 'Secrétariat de département', rank: 24, description: 'Emplois du temps des filières de son département' },
  { code: 'communication', name: 'Service communication', rank: 26, description: 'Annonces officielles et actualités du campus' },
  { code: 'officer', name: 'Responsable administratif', rank: 30, description: 'Gestion des services de son périmètre' },
  { code: 'admin', name: 'Administrateur', rank: 40, description: 'Opérations quotidiennes selon les permissions attribuées' },
  { code: 'superadmin', name: 'Super Administrateur', rank: 50, description: 'Gouvernance globale de la plateforme' },
] as const;

export type RoleCode = (typeof ROLES)[number]['code'];

export const PERMISSIONS: { code: string; module: string; description: string; sensitive?: boolean }[] = [
  { code: 'learn.read', module: 'UniLearn', description: 'Consulter les cours et ressources de sa promotion' },
  { code: 'learn.submit', module: 'UniLearn', description: 'Déposer des travaux' },
  { code: 'learn.publish', module: 'UniLearn', description: 'Publier des cours, ressources et devoirs' },
  { code: 'learn.grade', module: 'UniLearn', description: 'Corriger les travaux remis' },
  { code: 'learn.manage', module: 'UniLearn', description: 'Gérer toutes les publications pédagogiques' },
  { code: 'lost.declare', module: 'UniTrouve', description: 'Déclarer des objets perdus ou retrouvés' },
  { code: 'lost.moderate', module: 'UniTrouve', description: 'Modérer les déclarations' },
  { code: 'campus.read', module: 'UniCampus', description: 'Lire le portail officiel' },
  { code: 'campus.publish', module: 'UniCampus', description: 'Publier des actualités et annonces' },
  { code: 'campus.official', module: 'UniCampus', description: 'Publier des communications officielles certifiées' },
  { code: 'chat.use', module: 'UniChat', description: 'Utiliser la messagerie' },
  { code: 'planning.read', module: 'UniPlanning', description: 'Consulter les emplois du temps' },
  { code: 'planning.manage', module: 'UniPlanning', description: 'Créer et modifier les emplois du temps' },
  { code: 'groups.use', module: 'UniGroup', description: 'Créer et rejoindre des groupes de travail' },
  { code: 'assist.use', module: 'UniAssist', description: "Utiliser l'assistant" },
  { code: 'map.read', module: 'UniMap', description: 'Consulter la carte du campus' },
  { code: 'map.manage', module: 'UniMap', description: 'Configurer bâtiments, lieux et cheminements' },
  { code: 'id.own', module: 'UniID', description: 'Disposer d’une carte étudiante numérique' },
  { code: 'id.manage', module: 'UniID', description: 'Émettre, suspendre et renouveler les cartes' },
  { code: 'attendance.check_in', module: 'UniPrésence', description: 'Valider sa présence' },
  { code: 'attendance.manage', module: 'UniPrésence', description: 'Ouvrir des séances et corriger les présences' },
  { code: 'progress.own', module: 'UniProgress', description: 'Suivre sa progression' },
  { code: 'results.publish', module: 'UniProgress', description: 'Publier des résultats officiels', sensitive: true },
  { code: 'events.read', module: 'UniEvents', description: 'Consulter les événements' },
  { code: 'events.register', module: 'UniEvents', description: "S'inscrire aux événements" },
  { code: 'events.organize', module: 'UniEvents', description: 'Organiser des événements et contrôler les accès' },
  { code: 'opportunities.read', module: 'UniOpportunités', description: 'Consulter les opportunités' },
  { code: 'opportunities.submit', module: 'UniOpportunités', description: 'Proposer une opportunité (soumise à validation)' },
  { code: 'opportunities.approve', module: 'UniOpportunités', description: 'Valider les opportunités' },
  { code: 'support.create', module: 'UniSupport', description: 'Créer des demandes administratives' },
  { code: 'support.handle', module: 'UniSupport', description: 'Traiter les demandes de ses services' },
  { code: 'support.supervise', module: 'UniSupport', description: 'Superviser tous les services, affecter et escalader' },
  { code: 'moderation.handle', module: 'Administration', description: 'Traiter les signalements' },
  { code: 'users.read', module: 'Administration', description: 'Consulter les comptes' },
  { code: 'users.manage', module: 'Administration', description: 'Créer, suspendre et réactiver des comptes non administratifs', sensitive: true },
  { code: 'users.manage_admins', module: 'Administration', description: 'Gérer les administrateurs et promotions', sensitive: true },
  { code: 'roles.manage', module: 'Administration', description: 'Modifier les rôles et permissions', sensitive: true },
  { code: 'academic.manage', module: 'Administration', description: "Gérer l'organisation universitaire et les années académiques" },
  { code: 'settings.manage', module: 'Administration', description: 'Configuration générale', sensitive: true },
  { code: 'stats.read', module: 'Administration', description: 'Statistiques de son périmètre' },
  { code: 'stats.global', module: 'Administration', description: 'Statistiques globales' },
  { code: 'audit.read', module: 'Sécurité', description: "Consulter les journaux d'audit", sensitive: true },
  { code: 'security.read', module: 'Sécurité', description: 'Consulter les alertes de sécurité', sensitive: true },
  { code: 'backups.manage', module: 'Sécurité', description: 'Superviser et déclencher les sauvegardes', sensitive: true },
  { code: 'automation.manage', module: 'Administration', description: 'Créer et suivre les automatisations (notifications déclenchées par des événements)' },
  { code: 'ai.configure', module: 'UniAssist', description: "Superviser la configuration de l'IA", sensitive: true },
  { code: 'social.use', module: 'UniCommunauté', description: 'Annuaire des camarades, clubs et entraide' },
  { code: 'clubs.moderate', module: 'UniCommunauté', description: 'Modérer les clubs et les annonces d’entraide' },
];

const COMMON = ['campus.read', 'chat.use', 'planning.read', 'groups.use', 'assist.use', 'map.read', 'events.read', 'events.register', 'opportunities.read', 'lost.declare', 'support.create', 'social.use'];

export const ROLE_DEFAULTS: Record<RoleCode, string[]> = {
  student: [...COMMON, 'learn.read', 'learn.submit', 'id.own', 'attendance.check_in', 'progress.own', 'opportunities.submit'],
  teacher: [...COMMON, 'learn.read', 'learn.publish', 'learn.grade', 'attendance.manage', 'opportunities.submit', 'events.organize'],
  // Emplois du temps : secrétariats de département (limités à leur département). Annonces officielles : service communication.
  secretary: [...COMMON, 'planning.manage'],
  communication: [...COMMON, 'campus.publish', 'campus.official', 'events.organize', 'stats.read'],
  officer: [...COMMON, 'learn.read', 'campus.publish', 'academic.manage', 'support.handle', 'events.organize', 'opportunities.approve', 'stats.read', 'results.publish'],
  admin: [...COMMON, 'learn.read', 'learn.manage', 'users.read', 'users.manage', 'moderation.handle', 'lost.moderate', 'campus.publish', 'events.organize', 'planning.manage', 'map.manage', 'id.manage', 'opportunities.approve', 'support.handle', 'support.supervise', 'stats.read', 'automation.manage', 'clubs.moderate'],
  superadmin: PERMISSIONS.map((p) => p.code),
};
