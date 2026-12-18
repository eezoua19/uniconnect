// Génère docs/API.md à partir du code source des routes (aucune saisie manuelle : la doc ne peut pas diverger).
// Usage : node scripts/gen-api-docs.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const app = fs.readFileSync(path.join(root, 'server/src/app.ts'), 'utf8');

// import { router as auth } from './modules/auth.ts'  +  app.use('/api/auth', auth)
const alias = Object.fromEntries([...app.matchAll(/import \{ router as (\w+)(?:, \w+)* \} from '\.\/modules\/(\w+)\.ts'/g)].map((m) => [m[1], m[2]]));
const mounts = [...app.matchAll(/app\.use\('(\/api\/[\w/-]+)', (\w+)\)/g)].map((m) => ({ prefix: m[1], file: alias[m[2]] })).filter((m) => m.file);

const MODULE_NAME = { auth: 'Authentification et compte', learn: 'UniLearn', lost: 'UniTrouve', campus: 'UniCampus', chat: 'UniChat', planning: 'UniPlanning', groups: 'UniGroup', assist: 'UniAssist', map: 'UniMap', id: 'UniID', attendance: 'UniPrésence', progress: 'UniProgress', events: 'UniEvents', offline: 'UniOffline', opportunities: 'UniOpportunités', support: 'UniSupport', search: 'Recherche globale', notifications: 'Notifications', files: 'Fichiers', dashboard: 'Tableaux de bord', admin: 'Administration', superadmin: 'Super administration' };

let total = 0, publicRoutes = 0;
let out = `# Référence de l'API REST — UniConnect\n\n> Fichier **généré automatiquement** par \`node scripts/gen-api-docs.mjs\` à partir du code des routes. Ne pas modifier à la main.\n\n`;
out += `## Conventions\n\n- Base : \`/api\` · JSON UTF-8 · authentification par **cookie de session** \`uc_session\` (HttpOnly, SameSite=Lax).\n- **Accès** : « session » = utilisateur connecté (MFA validée pour les rôles sensibles) ; \`perm\` = permission requise (au moins une de la liste) ; « public » = aucune authentification.\n- **Réauth** : l'opération exige une confirmation du mot de passe datant de moins de 10 minutes (HTTP 428 sinon).\n- **Erreurs** : \`{ "error": { "code", "message", "details" } }\` — 400 requête invalide · 401 non authentifié · 403 interdit · 404 introuvable (aussi utilisé pour masquer l'existence d'une ressource non autorisée) · 409 conflit · 422 validation (détail par champ) · 423 compte verrouillé · 428 réauthentification requise · 429 trop de requêtes.\n- **Pagination** : \`?page=\` et \`?limit=\` (plafonnés côté serveur).\n- **Temps réel** : Socket.IO sur \`/socket.io\` (même cookie). Événements serveur → client : \`message\`, \`read\`, \`typing\`, \`presence\`, \`message_deleted\`, \`conversation\`, \`group\`, \`notification\`. Client → serveur : \`typing\`.\n\n`;

for (const { prefix, file } of mounts) {
  const src = fs.readFileSync(path.join(root, 'server/src/modules', `${file}.ts`), 'utf8');
  const routes = [];
  // middlewares nommés : `const perm = requirePerm('learn.read')` puis `router.get('/x', perm, …)`
  const named = Object.fromEntries([...src.matchAll(/const (\w+) = requirePerm\(([^)]*)\)/g)].map((x) => [x[1], [...x[2].matchAll(/'([^']+)'/g)].map((y) => y[1])]));
  // protection posée sur tout le fichier : `router.use(requirePerm('chat.use'))`
  const whole = [...src.matchAll(/router\.use\(requirePerm\(([^)]*)\)\)/g)].flatMap((x) => [...x[1].matchAll(/'([^']+)'/g)].map((y) => y[1]));
  // un appel de route commence à `router.METHOD(` ; ses middlewares sont listés avant la fonction de rappel
  for (const m of src.matchAll(/router\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2\s*,([^]*?)(?:\(req|async \(req|\(_req|\(req,)/g)) {
    const [, method, , p, mids] = m;
    const perms = [...mids.matchAll(/requirePerm\(([^)]*)\)/g)].flatMap((x) => [...x[1].matchAll(/'([^']+)'/g)].map((y) => y[1]));
    for (const [name, list] of Object.entries(named)) if (new RegExp(`\\b${name}\\b`).test(mids)) perms.push(...list);
    if (!perms.length) perms.push(...whole);
    const notes = [];
    if (/requireRecentReauth/.test(mids)) notes.push('Réauth');
    if (/requireSuperadmin/.test(mids)) notes.push('rôle superadmin');
    if (/authLimiter/.test(mids)) notes.push('Limité : 20 req / 15 min / IP');
    if (/verifyLimiter/.test(mids)) notes.push('Limité : 30 req / min / IP');
    if (/upload\.single/.test(mids)) notes.push('multipart');
    let access = perms.length ? `perm: \`${perms.join('`, `')}\`` : /requireAuth|requireSuperadmin/.test(mids) ? 'session' : 'public';
    if (access === 'public' && /router\.(get|post)\('\/(me|sessions|mfa|logout)/.test(m[0])) access = 'session (vérifiée dans le handler)';
    routes.push({ method: method.toUpperCase(), path: prefix + (p === '/' ? '' : p), access, notes: notes.join(' · ') });
  }
  if (!routes.length) continue;
  out += `## ${MODULE_NAME[file] ?? file}\n\n| Méthode | Chemin | Accès | Remarques |\n|---|---|---|---|\n`;
  for (const r of routes) { out += `| ${r.method} | \`${r.path}\` | ${r.access} | ${r.notes} |\n`; total++; if (r.access === 'public') publicRoutes++; }
  out += '\n';
}
out += `---\n**${total} routes** dans les modules — dont ${publicRoutes} publiques (référentiels d'inscription, inscription, connexion, mot de passe oublié, réinitialisation, vérification de carte étudiante). S'y ajoute \`GET /api/health\` (sonde de disponibilité, sans donnée). Limite globale : 300 requêtes / minute / IP sur \`/api\`.\n`;
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs/API.md'), out);
console.log(`docs/API.md généré : ${total} routes (${publicRoutes} publiques)`);
