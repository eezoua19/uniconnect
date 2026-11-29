# Éléments restant à configurer ou à décider

Rien ci-dessous n'est nécessaire pour **essayer** UniConnect (`npm run setup && npm run dev`). Tout est nécessaire ou recommandé pour une **mise en service réelle**.

## A. Indispensable avant ouverture aux utilisateurs

> Liste détaillée, état réel de chaque élément (HTTPS, légal, anti-spam, audience) et vérifications à relancer : [MISE_EN_PRODUCTION.md](MISE_EN_PRODUCTION.md). À saisir dans Super administration → Paramètres : **hébergeur, représentant légal, e-mail de contact** (pages Confidentialité et Conditions).

| # | Élément | Qui | Comment |
|---|---|---|---|
| 1 | Hébergement, nom de domaine, **HTTPS** | exploitant | [DEPLOIEMENT.md](DEPLOIEMENT.md) — reverse proxy ; `NODE_ENV=production`, `PUBLIC_URL`, `TRUST_PROXY=1` |
| 2 | Premier **Super Administrateur** + MFA | DSI | `npm run bootstrap:superadmin -w server -- …` puis activation immédiate de la MFA |
| 3 | **Serveur SMTP** | DSI | `SMTP_URL` (sinon réinitialisation de mot de passe et notifications e-mail restent en file locale). Prévoir SPF/DKIM du domaine expéditeur. |
| 4 | **Sauvegardes** planifiées + copie hors site + test de restauration | exploitant | [MAINTENANCE.md](MAINTENANCE.md) §1-2 |
| 5 | **Organisation académique réelle** | scolarité | facultés, départements, filières, niveaux, groupes, matières, salles, année courante (Super administration → Organisation) — supprimer toute donnée de démonstration |
| 6 | **Comptes enseignants et responsables** | administration | créés par un administrateur (Administration → Créer un compte) ; les étudiants s'inscrivent seuls ou sont créés |
| 7 | **Conformité données personnelles** (Côte d'Ivoire : loi 2013-450, ARTCI) | direction / juriste | déclaration ou autorisation du traitement, information des personnes, durées de conservation — voir [SECURITE.md](SECURITE.md) §2 (ce n'est pas un avis juridique) |
| 8 | Vérification du **service worker** dans Chrome/Edge réels | développeur | non validé dans l'outil de développement ; sans lui l'interface ne se charge pas hors ligne |

## B. Recommandé

| # | Élément | Détail |
|---|---|---|
| 9 | **Gemini pour UniAssist** (choix retenu) | Suivre [IA.md](IA.md) : `npm run ai:setup -w server` (clé), puis **`npm run ai:check -w server`**. **Fait et vérifié le 24/11/2026** avec la clé de l'utilisateur (texte, PDF, voix de synthèse). Restent : essayer le **micro réel**, choisir `AI_MODEL`/`AI_FALLBACK_MODEL` selon la disponibilité du jour, et passer en offre payante avant des données réelles. À décider avant : offre payante sans réutilisation des contenus (les questions, le contexte autorisé et les PDF/images publiés sont envoyés à Google). |
| 9b | **`APP_SECRET`** (obligatoire en production) | `openssl rand -base64 48` dans `server/.env`, copie sauvegardée **hors du serveur** (sans elle, les secrets MFA sont illisibles). |
| 10 | **Plan du campus réel** | UniMap : saisir bâtiments, positions sur le plan, allées (nœuds et segments) et, si souhaité, coordonnées GPS. Aucune coordonnée n'est inventée. |
| 11 | **Restriction des inscriptions** | `REGISTRATION_EMAIL_DOMAIN=univ.ci` pour n'accepter que les adresses institutionnelles ; ou `ALLOW_REGISTRATION=false` si les comptes sont importés |
| 12 | **MFA pour d'autres rôles** | `MFA_REQUIRED_ROLES=superadmin,admin,officer` |
| 13 | **Suivi d'erreurs** (Sentry ou équivalent) | non intégré ; les erreurs serveur sont écrites sur la sortie standard (`journalctl`) |
| 14 | **Antivirus des fichiers** (ClamAV) | non intégré — recommandé si les fichiers circulent largement |
| 15 | **Politique de conservation** des messages, cours, résultats | à décider par l'établissement puis à programmer (seules les données techniques sont purgées automatiquement) |
| 16 | **Test d'intrusion** indépendant et `npm audit` | non réalisés |
| 17 | Textes **légaux** (mentions, conditions d'utilisation, politique de confidentialité) | à rédiger et à afficher ; non fournis |

## C. Évolutions identifiées (hors périmètre livré)

- Plusieurs instances : PostgreSQL + adaptateur Redis pour Socket.IO ([ARCHITECTURE.md](ARCHITECTURE.md) §6).
- SSO de l'établissement (CAS, SAML, OIDC) à la place des mots de passe locaux.
- Vérification de l'e-mail à l'inscription (la colonne `email_verified_at` existe mais n'est pas utilisée).
- Export et suppression de ses données par l'utilisateur lui-même.
- Extraction du texte des PDF/Word pour la recherche et UniAssist (aujourd'hui : texte saisi ou fichiers `.txt`/`.md`).
- Notifications push (Web Push), application mobile.
- Tests automatisés de l'interface (Playwright) ; test de charge au-delà d'une instance.
- Import en masse (CSV) des étudiants et des emplois du temps.
- Résultats officiels : saisie à l'unité aujourd'hui ; import par la scolarité à prévoir.
