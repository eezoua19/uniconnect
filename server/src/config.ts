import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

function list(v: string | undefined, fallback: string[]): string[] {
  return v ? v.split(',').map((s) => s.trim()).filter(Boolean) : fallback;
}

export const config = {
  root,
  env: env.NODE_ENV ?? 'development',
  isProd: env.NODE_ENV === 'production',
  port: Number(env.PORT ?? 4000),
  // Render fournit RENDER_EXTERNAL_URL (https://<service>.onrender.com) : utilisée si PUBLIC_URL n'est pas renseignée
  publicUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || 'http://localhost:5173',
  dbPath: env.DATABASE_PATH ?? path.join(root, 'data', 'uniconnect.db'),
  storageDir: env.STORAGE_DIR ?? path.join(root, 'storage'),
  backupDir: env.BACKUP_DIR ?? path.join(root, 'backups'),
  // Seconde destination des sauvegardes, SUR UN AUTRE DISQUE ou un dossier synchronisé (clé USB, disque réseau, dossier cloud). Vide = pas de copie.
  // Sans elle, la perte du disque du serveur emporte aussi les sauvegardes.
  backupCopyDir: env.BACKUP_COPY_DIR ?? '',
  // Sauvegarde automatique toutes les N heures (0 = désactivée ; toujours désactivée en test)
  backupEveryHours: Number(env.BACKUP_EVERY_HOURS ?? 24),
  webDist: path.resolve(root, '..', 'web', 'dist'),
  // Nombre de reverse proxies de confiance devant l'application (0 = exposée directement). NE PAS mettre > 0 sans proxy :
  // un client pourrait alors forger X-Forwarded-For pour contourner la limitation de débit et falsifier l'IP du journal d'audit.
  // Clé de chiffrement au repos des secrets (TOTP). Obligatoire en production ; ne la changez pas sans réenrôler la MFA.
  appSecret: env.APP_SECRET ?? '',
  trustProxy: Number(env.TRUST_PROXY ?? 0),
  // Redirection HTTP → HTTPS. Activée seule en production derrière un proxy de confiance (TRUST_PROXY ≥ 1) et avec PUBLIC_URL en https://.
  // Forçable avec FORCE_HTTPS=true|false. Sans proxy, le serveur ne peut pas savoir si la connexion d'origine était sécurisée.
  forceHttps: env.FORCE_HTTPS !== undefined && env.FORCE_HTTPS !== ''
    ? env.FORCE_HTTPS === 'true'
    : env.NODE_ENV === 'production' && Number(env.TRUST_PROXY ?? 0) > 0 && (env.PUBLIC_URL ?? '').startsWith('https://'),
  sessionDays: Number(env.SESSION_DAYS ?? 7),
  sensitiveSessionHours: Number(env.SENSITIVE_SESSION_HOURS ?? 12),
  mfaRequiredRoles: list(env.MFA_REQUIRED_ROLES, ['superadmin', 'admin']),
  maxSuperadmins: Number(env.MAX_SUPERADMINS ?? 3),
  maxUploadMb: Number(env.MAX_UPLOAD_MB ?? 15),
  // Espace de stockage par personne (Mo) et espace disque libre minimal (Mo) sous lequel les envois sont refusés : un compte (inscriptions
  // ouvertes) ne peut pas remplir le disque à lui seul, et le site ne tombe pas en panne disque pleine.
  userQuotaMb: Number(env.USER_QUOTA_MB ?? 300),
  minFreeDiskMb: Number(env.MIN_FREE_DISK_MB ?? 300),
  // Espace libre (Mo) sous lequel les administrateurs reçoivent une alerte (au moins le double de minFreeDiskMb).
  diskWarnMb: Number(env.DISK_WARN_MB ?? 1000),
  allowRegistration: (env.ALLOW_REGISTRATION ?? 'true') === 'true',
  // Confirmation par e-mail à l'inscription : activée par défaut en production (nécessite un SMTP configuré), désactivée en développement.
  requireEmailVerification: (env.REQUIRE_EMAIL_VERIFICATION || (env.NODE_ENV === 'production' ? 'true' : 'false')) === 'true',
  // Repérage d'étudiants à accompagner (absences / devoirs non rendus) : désactivé par défaut, voir docs/IA.md (réserves juridiques)
  earlyWarning: (env.EARLY_WARNING ?? 'false') === 'true',
  push: {
    enabled: (env.PUSH_ENABLED ?? 'true') === 'true',
    // VAPID exige une adresse de contact (mailto: ou https:) transmise aux services de push : mettez celle de votre établissement
    subject: env.PUSH_CONTACT ?? 'mailto:contact@example.org',
    // hôtes (avec port) autorisés EN PLUS des services de push connus : réservé aux essais locaux, vide par défaut
    extraHosts: (env.PUSH_EXTRA_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  },
  registrationDomain: env.REGISTRATION_EMAIL_DOMAIN ?? '',
  ai: {
    provider: (env.AI_PROVIDER ?? 'none') as 'none' | 'anthropic' | 'openai' | 'gemini',
    apiKey: env.AI_API_KEY ?? '',
    model: env.AI_MODEL ?? '',
    transcribeDailyMax: Number(env.AI_TRANSCRIBE_DAILY_MAX || 100),   // plafond quotidien (tout l'établissement) de PDF/images envoyés à Gemini pour transcription
    fallbackModel: env.AI_FALLBACK_MODEL ?? '',    // modèle plus léger tenté si le principal est surchargé (503) ou trop lent
    baseUrl: env.AI_BASE_URL ?? '',
    dailyQuota: Number(env.AI_DAILY_QUOTA ?? 40),                  // enseignants, administration : réponses IA par personne et par jour
    dailyQuotaStudent: Number(env.AI_DAILY_QUOTA_STUDENT ?? 5),    // étudiants : questions à l'IA par jour (au-delà : recherche documentaire, qui ne coûte rien)
    maxTokens: Number(env.AI_MAX_TOKENS ?? 900),
  },
  // Durées de conservation (jours) des données techniques. Le journal d'audit n'est JAMAIS purgé (ajout seul).
  retention: {
    sessions: Number(env.RETENTION_SESSIONS_DAYS ?? 30),            // sessions expirées ou révoquées
    loginHistory: Number(env.RETENTION_LOGIN_HISTORY_DAYS ?? 365),  // historique de connexion
    readNotifications: Number(env.RETENTION_NOTIFICATIONS_DAYS ?? 180),
    mail: Number(env.RETENTION_MAIL_DAYS ?? 90),                    // e-mails envoyés ou abandonnés
  },
  // Offres d'emploi d'emploi.ci (et autres sites partenaires) reprises de la page publique « Opportunités d'emploi externes »
  // de l'Agence Emploi Jeunes (agenceemploijeunes.ci, agence de l'État ; son robots.txt autorise tout).
  // Toutes les N heures (0 = désactivé ; toujours désactivé en test). Sources : valeurs du filtre « source » de l'AEJ.
  opportunitySync: {
    everyHours: Number(env.OPPORTUNITY_SYNC_HOURS ?? 6),
    sources: list(env.OPPORTUNITY_SYNC_SOURCES, ['emploi.ci']),
    maxPages: Number(env.OPPORTUNITY_SYNC_MAX_PAGES ?? 150),   // 12 offres par page côté AEJ
    delayMs: Number(env.OPPORTUNITY_SYNC_DELAY_MS ?? 2000),     // politesse : une page toutes les 2 s
  },
  smtp: { url: env.SMTP_URL ?? '' },
  // Envoi par l'API HTTP de Brevo (offre gratuite : 300 e-mails / jour) ; prioritaire sur SMTP_URL. Indispensable sur Render gratuit (ports SMTP bloqués).
  brevo: { apiKey: env.BREVO_API_KEY ?? '', baseUrl: env.BREVO_BASE_URL || 'https://api.brevo.com' },
  // Copie distante (compatible S3) de la base et des fichiers, pour les hébergeurs dont le disque s'efface (voir docs/HEBERGEMENT_GRATUIT.md).
  // Les quatre premières valeurs sont toutes nécessaires ; vide = désactivé (disque local seul, comportement habituel).
  cloud: {
    endpoint: env.S3_ENDPOINT ?? '',            // ex. https://<projet>.storage.supabase.co/storage/v1/s3
    region: env.S3_REGION || 'auto',
    bucket: env.S3_BUCKET ?? '',
    accessKeyId: env.S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '',
    syncSeconds: Number(env.CLOUD_SYNC_SECONDS || 120),   // copie de la base toutes les N secondes si elle a changé
  },
  // Premier démarrage d'un hébergement de démonstration (aucune copie distante) : base créée avec le jeu de démonstration,
  // et ce mot de passe donné à tous les comptes @demo.uniconnect.ci. Vide = base vide (créez le Super Administrateur vous-même).
  firstBootDemoPassword: env.FIRST_BOOT_DEMO_PASSWORD ?? '',
  // Mettre PURGE_DEMO_ON_BOOT=true pour supprimer, au prochain démarrage, les comptes @demo.uniconnect.ci (comptes réels conservés).
  // À retirer ensuite. Refusé tant qu'aucun compte réel n'existe.
  purgeDemoOnBoot: (env.PURGE_DEMO_ON_BOOT ?? 'false') === 'true',
  // Appels voix et vidéo (WebRTC, de poste à poste). Le serveur ne relaie que la signalisation, jamais le son ni l'image.
  // STUN : permet de découvrir son adresse publique (sans STUN : appels seulement sur le même réseau). Par défaut : service public de Google,
  // qui voit l'adresse IP des deux participants. Mettez CALL_STUN_URLS= (vide) pour le désactiver, ou indiquez votre propre serveur.
  // TURN : relais nécessaire derrière certains pare-feu / réseaux mobiles (≈ 10 à 20 % des cas). Aucun n'est fourni : à déployer (coturn) ou à louer.
  // Aperçu des liens dans la messagerie : le serveur lit le titre de la page citée (adresses Internet publiques seulement).
  linkPreviews: {
    enabled: (env.LINK_PREVIEWS ?? (env.NODE_ENV === 'test' ? 'false' : 'true')) === 'true',
    allowPrivate: env.NODE_ENV === 'test' && env.LINK_PREVIEWS_LOCAL === 'true',   // tests automatiques seulement
  },
  calls: {
    enabled: (env.CALLS_ENABLED ?? 'true') === 'true',
    stunUrls: list(env.CALL_STUN_URLS === undefined ? undefined : env.CALL_STUN_URLS, ['stun:stun.l.google.com:19302']),
    turnUrls: list(env.CALL_TURN_URLS, []),
    turnUsername: env.CALL_TURN_USERNAME ?? '',
    turnCredential: env.CALL_TURN_CREDENTIAL ?? '',
    ringSeconds: Number(env.CALL_RING_SECONDS ?? 45),
  },
};

export function aiEnabled() {
  return config.ai.provider !== 'none' && !!config.ai.apiKey;
}
