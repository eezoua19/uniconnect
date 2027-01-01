# UniConnect

Application des étudiants de l'**Université Jésuite d'Abidjan (UJA) – CERAP** : un **projet étudiant** de *Jeune Riche* (étudiants en informatique), non officiel. Plateforme universitaire numérique, collaborative et centralisée : **16 modules** (dont **UniCommunauté** : fil d'actualité du campus, annuaire des camarades, clubs et associations, entraide), **7 profils**, messagerie temps réel, assistant documentaire/IA **incarné par une mascotte animée (Uni)**, saisie vocale, présences par QR code, carte étudiante vérifiable, administration auditée.

- Langue : français · Public : étudiants, enseignants, responsables administratifs, administrateurs, super administrateurs.
- Pile : **React 19 + TypeScript + Vite** (interface), **Node.js 24 + Express 5 + Socket.IO** (API et temps réel), **SQLite** intégré à Node (`node:sqlite`, mode WAL).
- Aucun service externe n'est requis pour l'essayer. Tout ce qui dépend d'un tiers (SMTP, fournisseur d'IA…) est optionnel et documenté dans [docs/RESTE_A_CONFIGURER.md](docs/RESTE_A_CONFIGURER.md).

## Démarrage rapide

Prérequis : **Node.js ≥ 24** et npm.

```bash
npm run setup     # installe les dépendances, crée la base (migrations) et charge les données de démonstration
npm run dev       # API sur http://localhost:4000 · interface sur http://localhost:5173
```

Ouvrez <http://localhost:5173>. Production locale (un seul port) :

```bash
npm run build && npm start     # http://localhost:4000 (l'API sert aussi l'interface compilée)
```

### Comptes de démonstration

Mot de passe commun (temporaire, réservé à la démonstration) : **`UniConnect2026!`**

| Profil | Identifiant | Particularité |
|---|---|---|
| Étudiant | `etudiant1@demo.uniconnect.ci` (… `etudiant12@`) | SIL-L2 groupe A (1 à 7) / SIL-L3 (8 à 12), licence Systèmes Informatiques et Logiciels |
| Étudiant L3 SIRT | `etudiant13@demo.uniconnect.ci` | **vrai emploi du temps** de la L3 SIRT (semaine du 14 au 19/12/2026) |
| Enseignant | `prof.diarra@demo.uniconnect.ci` · `prof.aka@demo.uniconnect.ci` | |
| Secrétariat de département | `secretariat.gi@demo.uniconnect.ci` | **emplois du temps** des filières du département Génie Informatique uniquement |
| Service communication | `communication@demo.uniconnect.ci` | **annonces officielles** du campus |
| Responsable administratif | `scolarite@demo.uniconnect.ci` · `support@demo.uniconnect.ci` | service Scolarité (résultats, demandes, opportunités) / Support informatique |
| Administrateur | `admin@demo.uniconnect.ci` | **MFA obligatoire** |
| Super administrateur | `super.admin@demo.uniconnect.ci` | **MFA obligatoire** |

À la première connexion d'un administrateur, l'interface affiche un QR code à scanner avec une application d'authentification (Google Authenticator, Authy…), puis demande le code à 6 chiffres.
`npm run seed -w server` remet les données de démonstration à zéro (les comptes réels ne sont pas touchés).

### Créer un vrai Super Administrateur (jamais par inscription publique)

```bash
npm run bootstrap:superadmin -w server -- --email prenom.nom@universite.ci --name "Prénom Nom"
```

Le mot de passe est demandé (ou généré). La MFA est enrôlée à la première connexion. Le nombre de Super Administrateurs est plafonné (`MAX_SUPERADMINS`).

### Supprimer les comptes de démonstration (en gardant les comptes réels)

```bash
npm run purge:demo -w server              # simulation : affiche ce qui serait supprimé, ne change rien
npm run purge:demo -w server -- --apply   # sauvegarde la base, puis supprime
```

Supprime les comptes `@demo.uniconnect.ci` et tout ce qui en dépend (messages, devoirs, présences…), sans toucher aux autres comptes. Refusé s'il ne resterait aucun compte réel (ajouter `--allow-empty` pour forcer). Sur un hébergement sans accès à la console : mettre `PURGE_DEMO_ON_BOOT=true`, redémarrer une fois, puis retirer la variable.

## Commandes

| Commande | Rôle |
|---|---|
| `npm run setup` | Installation + migrations + données de démonstration |
| `npm run dev` | Développement (rechargement automatique) |
| `npm run build` / `npm start` | Compilation de l'interface / serveur de production |
| `npm test` | **409 tests serveur** (400 fonctionnels/sécurité + 9 de performance exécutés seuls) |
| `npm run e2e` | **128 tests de bout en bout** dans un vrai Chrome (aucun téléchargement), base temporaire isolée, dont l'accessibilité (axe) |
| `npm run ai:setup -w server` | Enregistre votre clé Gemini dans `server/.env` (saisie masquée, jamais affichée) |
| `npm run ai:check -w server` | Contrôle l'assistant IA **avec le vrai fournisseur Gemini** (clé requise, voir [docs/IA.md](docs/IA.md)) |
| `npm run lint` | Analyse statique ESLint (hooks React, accessibilité jsx-a11y, TypeScript) : 0 erreur exigée par la CI |
| `npm test -w web` | 21 tests unitaires de l'interface (Vitest + Testing Library) |
| `npm run test:coverage -w server` | Couverture des tests serveur (91 % des lignes au 16/12/2026) |
| `npm run typecheck` | Contrôle TypeScript du serveur (tests inclus) et de l'interface |
| `npm run backup -w server` | Sauvegarde cohérente à chaud, avec empreinte SHA-256 |
| `npm run restore -w server -- <fichier.db>` | Restauration (serveur arrêté, contrôles d'intégrité) |
| `npm run check:prod` | Démarre le serveur en mode **production** et vérifie CSP, en-têtes et cookie de session dans Chrome |
| `node scripts/gen-api-docs.mjs` | Régénère [docs/API.md](docs/API.md) à partir du code |
| `node scripts/check-contrast.mjs` | Vérifie le contraste WCAG AA des couleurs du design |

## Structure

```
server/
  migrations/      schéma SQL versionné (001_init, 002_mail_retry…)
  src/lib/         sécurité, RBAC, audit chaîné, notifications, bus d'événements, fichiers, sauvegarde, e-mail
  src/modules/     un fichier par module (learn, chat, planning, attendance, support…)
  src/integrations.ts   abonnements inter-modules (événement métier → notifications)
  src/cli/         migrate, seed, bootstrap-superadmin, backup, restore
  test/            322 tests (node:test) · e2e/ : 59 tests Playwright (Chrome réel) · test-perf/ : 9 tests de performance, lancés seuls
web/
  src/design/      jetons de design, composants, coquille, styles de modules
  src/components/  composants partagés (UI, icônes, ErrorBoundary)
  src/modules/     une page ou un dossier par module
docs/              architecture, API, sécurité, déploiement, maintenance, démo, tests, auto-évaluation
```

## Documentation

[Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [Sécurité](docs/SECURITE.md) · [Déploiement](docs/DEPLOIEMENT.md) · [Maintenance](docs/MAINTENANCE.md) · [Scénario de démonstration](docs/DEMO.md) · [Rapport de tests](docs/RAPPORT_TESTS.md) · [Auto-évaluation](docs/AUTO_EVALUATION.md) · [Application installable et push](docs/PWA_PUSH.md) · [Changer le logo](docs/IDENTITE_VISUELLE.md) · [Démo en ligne](docs/DEMO_EN_LIGNE.md) · [Hébergement gratuit (Render)](docs/HEBERGEMENT_GRATUIT.md) · [Imports CSV](docs/IMPORT.md) · [Assistant IA (Gemini)](docs/IA.md) · [Reste à configurer](docs/RESTE_A_CONFIGURER.md) · [Établissement : CERAP / UJA](docs/ETABLISSEMENT_CERAP.md) · [Mise en production](docs/MISE_EN_PRODUCTION.md) · [Design system](docs/DESIGN_SYSTEM.md) · [Innovation et automatisations](docs/INNOVATION.md)
