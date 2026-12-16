# Architecture de UniConnect

## 1. Vue d'ensemble

```
Navigateur (React 19, Vite)  ──HTTP /api──►  Express 5 ──►  modules (22 fichiers)  ──►  SQLite (node:sqlite, WAL)
        │                                        │                 │
        └────────WebSocket /socket.io────────►  Socket.IO          ├─► bus d'événements ─► integrations.ts ─► notifications
                                                 (même processus)   └─► journal d'audit chaîné
                                       planificateur (60 s) : publications différées, rappels, escalades, envoi des e-mails
```

Un **seul processus Node** sert l'API REST, le temps réel et l'interface compilée. C'est un choix de simplicité d'exploitation (un déploiement, une sauvegarde) adapté à la taille d'un établissement ; ses limites sont en §6.

## 2. Choix techniques et justification

| Sujet | Choix | Pourquoi | Écart avec le cahier des charges |
|---|---|---|---|
| Base de données | **SQLite** (`node:sqlite` intégré à Node 24), WAL, clés étrangères actives | Aucun serveur à installer ni à sécuriser ; transactions ACID ; sauvegarde à chaud (`VACUUM INTO`) ; suffisant pour des milliers d'utilisateurs en mono-instance. PostgreSQL n'était pas disponible sur la machine de développement. | **Oui** : le cahier privilégiait PostgreSQL + Prisma. Le SQL est standard, isolé dans `db.ts` et dans `migrations/` : le portage vers PostgreSQL est un chantier de quelques jours (voir §6), pas une réécriture. |
| Accès aux données | SQL paramétré écrit à la main, jamais de concaténation de valeurs | Aucune injection SQL possible tant que cette règle est tenue ; contrôle total des plans (index vérifiés par `EXPLAIN QUERY PLAN` dans les tests) | Pas d'ORM (Prisma) |
| Interface | React 19 + TypeScript, Vite, React Router 7, TanStack Query | Cache serveur, invalidation par événements temps réel, chargement différé des modules (bundle principal 402 kB, 125 kB gzip) | — |
| Style | **CSS écrit à la main** (jetons CSS, pas de Tailwind) | Identité visuelle propre plutôt qu'un rendu « utilitaire » générique ; thème clair/sombre par variables ; poids minimal (≈ 42 kB de CSS) | **Oui** : Tailwind n'est pas utilisé |
| Validation | Zod côté serveur sur toutes les entrées ; validation côté client en complément | Le client n'est jamais cru | — |
| Temps réel | Socket.IO, authentification par le cookie de session | Reconnexion automatique, salles par utilisateur | Mono-processus : pas d'adaptateur Redis |
| Mots de passe | scrypt (N = 2¹⁵, r = 8, sel 16 octets) | Intégré à Node, résistant au matériel dédié ; comparaison à temps constant | — |
| MFA | TOTP (RFC 6238) implémenté sans dépendance, tolérance ±30 s | Compatible Google Authenticator / Authy | — |

## 3. Modules et responsabilités

Chaque module est un fichier `server/src/modules/<nom>.ts` exposant un `Router`. Les règles d'accès communes (visibilité des cours, des annonces, accès aux fichiers) sont **exportées et réutilisées** par la recherche globale et par UniAssist, ce qui garantit qu'une même règle s'applique partout.

| # | Module | Fichier | Données principales |
|---|---|---|---|
| 1 | UniLearn | `learn.ts` | courses, course_resources (versions), assignments, submissions, favorites |
| 2 | UniTrouve | `lost.ts` | lost_items, lost_item_events, reports |
| 3 | UniCampus | `campus.ts` | announcements (ciblage, programmation), academic_calendar |
| 4 | UniChat (messagerie et statuts 24 h) | `chat.ts`, `status.ts`, `realtime.ts` | conversations, conversation_members, messages, message_reactions, user_blocks, statuses, status_views |
| 5 | UniPlanning | `planning.ts` | timetable_entries, timetable_changes, rooms |
| 6 | UniGroup | `groups.ts` | workgroups, projects, tasks, task_comments, workgroup_activity |
| 7 | UniAssist | `assist.ts` | assistant_conversations, assistant_messages |
| 8 | UniMap | `map.ts` | map_buildings, map_locations, map_nodes, map_edges |
| 9 | UniID | `id.ts` | student_cards, card_verifications |
| 10 | UniPrésence | `attendance.ts` | attendance_sessions, attendance_records |
| 11 | UniProgress | `progress.ts` | goals, official_results, activity_log |
| 12 | UniEvents | `events.ts` | events, event_registrations |
| 13 | UniOffline | `offline.ts` + `web/src/lib/offline.ts` | offline_sync_records (journal d'idempotence) |
| 14 | UniOpportunités | `opportunities.ts` | opportunities, opportunity_alerts |
| 15 | UniSupport | `support.ts` | tickets, ticket_messages, ticket_events, services, service_staff |

Transverses : `auth.ts` (comptes, sessions, MFA), `search.ts`, `notifications.ts`, `files.ts`, `dashboard.ts`, `admin.ts`, `superadmin.ts`.

Base : **80 tables, 34 index, 2 déclencheurs** (mesurés sur la base migrée) (journal d'audit en ajout seul), migrations versionnées dans `server/migrations/` appliquées dans une transaction et tracées dans `schema_migrations`.

## 4. Communication entre modules

Les modules ne s'appellent pas entre eux : ils **publient des faits métier** sur un bus typé (`lib/bus.ts`, 16 événements) et `integrations.ts` (15 abonnés) y réagit. Un abonné en échec n'interrompt jamais l'opération d'origine.

| Fait publié | Réaction |
|---|---|
| `learn.resource_published`, `learn.assignment_created` | notification des seuls étudiants de la filière / niveau / groupe ciblés |
| `learn.submission_graded`, `learn.submission_received` | notification de l'étudiant / de l'enseignant |
| `planning.entry_changed` | notification du groupe concerné et de l'enseignant (priorité haute si annulation) |
| `campus.announcement_published` | notification ciblée ; les annonces programmées sont publiées par le planificateur |
| `lost.status_changed`, `group.*`, `event.*`, `support.*`, `opportunity.approved` | notifications correspondantes ; alertes par type d'opportunité |
| `security.alert` | notification non désactivable à l'utilisateur concerné |

Autres liaisons : UniTrouve → UniChat (`openDirectConversation` avec contexte « objet »), UniAssist → recherche et règles de visibilité des autres modules, UniOffline → rejeu idempotent vers UniProgress, `activity_log` alimenté par UniLearn et lu par UniProgress et les statistiques.

**Idempotence et déduplication** : chaque notification porte une clé (`dedupe_key`, unique par utilisateur) ; chaque message de chat un `client_id` unique par expéditeur ; chaque opération hors ligne un `client_op_id`.

## 5. Sécurité par couches (résumé — détail dans [SECURITE.md](SECURITE.md))

1. **Authentification** : sessions opaques (jeton aléatoire de 256 bits, seul son hachage SHA-256 est stocké), verrouillage progressif, MFA obligatoire pour les rôles sensibles.
2. **Autorisation** : 47 permissions, 7 rôles (dont secrétariat de département et service communication), exceptions individuelles (accorder / retirer). Chaque route déclare sa permission ; les filtres de données (groupe, filière, propriété) sont appliqués **dans la requête SQL**.
3. **Opérations sensibles** : réauthentification de moins de 10 min (HTTP 428), journalisation de niveau « critique ».
4. **Traçabilité** : journal d'audit chaîné (chaque entrée contient le hash de la précédente) + déclencheurs SQL interdisant UPDATE/DELETE.
5. **Fichiers** : extension en liste blanche **et** signature binaire vérifiée, noms aléatoires, accès contrôlé par type de rattachement, en-têtes `nosniff` + CSP `sandbox`.

## 6. Limites connues et trajectoire d'évolution

- **Mono-instance** : SQLite n'admet qu'un écrivain et Socket.IO tient l'état de présence en mémoire. Au-delà d'une instance (haute disponibilité, plusieurs milliers d'utilisateurs simultanés), il faut PostgreSQL et un adaptateur Redis pour Socket.IO. Mesures actuelles : 220 requêtes/s sur le tableau de bord, 100 écritures de messages concurrentes en ≈ 0,3 s (`test-perf/perf.test.ts`).
- **Portage PostgreSQL** : remplacer `db.ts` (API synchrone → asynchrone), convertir les types (`TEXT` ISO → `timestamptz`, `INTEGER` 0/1 → `boolean`), la fonction `unaccent` (extension PG native), `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`, et `json_each` → `unnest`/`jsonb_array_elements`. Les migrations et la logique métier sont conservées.
- **Recherche** : `LIKE` insensible aux accents. Suffisant pour quelques dizaines de milliers de documents ; au-delà, passer à FTS5 (SQLite) ou à `tsvector` (PostgreSQL).
- **Texte des documents** : seuls les documents texte (`.txt`, `.md`) et le texte saisi par l'enseignant sont indexés ; l'extraction du contenu des PDF/Word n'est pas implémentée.
- **Hors ligne (UniOffline)** : trois couches — (1) un **service worker** (`web/public/sw.js`) qui ne met en cache que la coquille statique et les ressources `/assets` hachées, **jamais** `/api` ni `/socket.io` ; (2) un **paquet de données** explicite (emploi du temps, favoris, annonces) stocké localement avec sa date de synchronisation, **effacé à la déconnexion** ; (3) une **file d'opérations** rejouée de façon idempotente au retour du réseau. Limites : seules les pages Planning et Hors-ligne sont préchargées pour un usage sans réseau — les autres pages ont besoin du serveur ; la **logique** du service worker est testée (10 tests, environnement simulé) mais son **enregistrement n'a pas pu être validé dans un vrai navigateur** pendant le développement (le navigateur intégré à l'outil le refuse) : à vérifier dans Chrome/Edge avant la démonstration.
