# Référence de l'API REST — UniConnect

> Fichier **généré automatiquement** par `node scripts/gen-api-docs.mjs` à partir du code des routes. Ne pas modifier à la main.

## Conventions

- Base : `/api` · JSON UTF-8 · authentification par **cookie de session** `uc_session` (HttpOnly, SameSite=Lax).
- **Accès** : « session » = utilisateur connecté (MFA validée pour les rôles sensibles) ; `perm` = permission requise (au moins une de la liste) ; « public » = aucune authentification.
- **Réauth** : l'opération exige une confirmation du mot de passe datant de moins de 10 minutes (HTTP 428 sinon).
- **Erreurs** : `{ "error": { "code", "message", "details" } }` — 400 requête invalide · 401 non authentifié · 403 interdit · 404 introuvable (aussi utilisé pour masquer l'existence d'une ressource non autorisée) · 409 conflit · 422 validation (détail par champ) · 423 compte verrouillé · 428 réauthentification requise · 429 trop de requêtes.
- **Pagination** : `?page=` et `?limit=` (plafonnés côté serveur).
- **Temps réel** : Socket.IO sur `/socket.io` (même cookie). Événements serveur → client : `message`, `read`, `typing`, `presence`, `message_deleted`, `conversation`, `group`, `notification`. Client → serveur : `typing`.

## passkeys

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/auth/passkeys` | session |  |
| POST | `/api/auth/passkeys/register/options` | session | Réauth |
| POST | `/api/auth/passkeys/register/verify` | session |  |
| DELETE | `/api/auth/passkeys/:id` | session | Réauth |
| POST | `/api/auth/passkeys/login/options` | public |  |
| POST | `/api/auth/passkeys/login/verify` | public |  |

## Authentification et compte

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/auth/public-refs` | public |  |
| POST | `/api/auth/register` | public |  |
| POST | `/api/auth/verify-email` | public |  |
| POST | `/api/auth/resend-verification` | public |  |
| POST | `/api/auth/login` | public |  |
| POST | `/api/auth/mfa/enroll-code` | session (vérifiée dans le handler) |  |
| POST | `/api/auth/mfa/setup` | session (vérifiée dans le handler) |  |
| POST | `/api/auth/mfa/verify` | session (vérifiée dans le handler) |  |
| GET | `/api/auth/session` | public |  |
| GET | `/api/auth/me` | session (vérifiée dans le handler) |  |
| POST | `/api/auth/logout` | session (vérifiée dans le handler) |  |
| POST | `/api/auth/reauth` | session | Limité : 20 req / 15 min / IP |
| POST | `/api/auth/forgot` | public |  |
| POST | `/api/auth/reset` | public |  |
| POST | `/api/auth/password` | session |  |
| GET | `/api/auth/sessions` | session |  |
| DELETE | `/api/auth/sessions/:prefix` | session |  |
| GET | `/api/auth/history` | session |  |
| POST | `/api/auth/profile/academic` | session |  |
| POST | `/api/auth/profile/matricule` | session |  |
| PATCH | `/api/auth/profile` | session |  |
| POST | `/api/auth/onboarding` | session |  |
| GET | `/api/auth/notification-prefs` | session |  |
| GET | `/api/auth/notification-settings` | session |  |
| PUT | `/api/auth/notification-settings` | session |  |
| GET | `/api/auth/dnd` | session |  |
| PUT | `/api/auth/dnd` | session |  |
| PUT | `/api/auth/notification-prefs` | session |  |

## UniLearn

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/learn/subjects` | session |  |
| GET | `/api/learn/courses` | perm: `learn.read`, `learn.publish` |  |
| POST | `/api/learn/courses` | perm: `learn.publish` |  |
| PATCH | `/api/learn/courses/:id` | perm: `learn.publish`, `learn.manage` |  |
| DELETE | `/api/learn/courses/:id` | perm: `learn.publish`, `learn.manage` |  |
| GET | `/api/learn/courses/:id` | perm: `learn.read`, `learn.publish` |  |
| POST | `/api/learn/courses/:id/resources` | perm: `learn.publish`, `learn.manage` |  |
| GET | `/api/learn/resources/:id/versions` | perm: `learn.read`, `learn.publish` |  |
| DELETE | `/api/learn/resources/:id` | perm: `learn.publish`, `learn.manage` |  |
| POST | `/api/learn/resources/:id/track` | perm: `learn.read` |  |
| PUT | `/api/learn/resources/:id/favorite` | perm: `learn.read` |  |
| GET | `/api/learn/library` | perm: `learn.read` |  |
| GET | `/api/learn/history` | session |  |
| GET | `/api/learn/recommendations` | perm: `learn.read` |  |
| POST | `/api/learn/courses/:id/assignments` | perm: `learn.publish` |  |
| GET | `/api/learn/assignments` | perm: `learn.read`, `learn.publish` |  |
| GET | `/api/learn/assignments/:id` | perm: `learn.read`, `learn.publish` |  |
| POST | `/api/learn/assignments/:id/submit` | perm: `learn.submit` |  |
| POST | `/api/learn/submissions/:id/grade` | perm: `learn.grade`, `learn.manage` |  |

## UniTrouve

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/lost/meta` | perm: `lost.declare` |  |
| GET | `/api/lost` | perm: `lost.declare` |  |
| POST | `/api/lost` | perm: `lost.declare` |  |
| GET | `/api/lost/:id` | perm: `lost.declare` |  |
| PATCH | `/api/lost/:id/status` | perm: `lost.declare` |  |
| POST | `/api/lost/:id/contact` | perm: `lost.declare` |  |
| POST | `/api/lost/:id/report` | perm: `lost.declare` |  |
| PATCH | `/api/lost/:id/visibility` | perm: `lost.moderate` |  |

## UniCampus

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/campus/announcements` | perm: `campus.read` |  |
| GET | `/api/campus/announcements/audience` | perm: `campus.publish` |  |
| GET | `/api/campus/wall` | perm: `campus.read` |  |
| GET | `/api/campus/announcements/:id` | perm: `campus.read` |  |
| POST | `/api/campus/announcements/:id/read` | perm: `campus.read` |  |
| GET | `/api/campus/announcements/:id/reads` | perm: `campus.publish` |  |
| GET | `/api/campus/announcements/:id/delivery` | perm: `campus.publish` |  |
| POST | `/api/campus/announcements/:id/remind` | perm: `campus.publish` |  |
| POST | `/api/campus/announcements` | perm: `campus.publish` |  |
| PATCH | `/api/campus/announcements/:id` | perm: `campus.publish` |  |
| GET | `/api/campus/stats` | perm: `campus.publish` |  |
| GET | `/api/campus/calendar` | perm: `campus.read` |  |
| POST | `/api/campus/calendar` | perm: `academic.manage` |  |
| GET | `/api/campus/directory` | session |  |

## UniChat

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/chat/call-config` | perm: `chat.use` |  |
| GET | `/api/chat/users` | perm: `chat.use` |  |
| POST | `/api/chat/delivered` | perm: `chat.use` |  |
| GET | `/api/chat/conversations` | perm: `chat.use` |  |
| POST | `/api/chat/conversations` | perm: `chat.use` |  |
| GET | `/api/chat/conversations/:id/messages` | perm: `chat.use` |  |
| POST | `/api/chat/conversations/:id/messages` | perm: `chat.use` |  |
| POST | `/api/chat/conversations/:id/read` | perm: `chat.use` |  |
| POST | `/api/chat/conversations/:id/members` | perm: `chat.use` |  |
| DELETE | `/api/chat/conversations/:id/members/:userId` | perm: `chat.use` |  |
| GET | `/api/chat/search` | perm: `chat.use` |  |
| DELETE | `/api/chat/messages/:id` | perm: `chat.use` |  |
| PUT | `/api/chat/messages/:id/reaction` | perm: `chat.use` |  |
| POST | `/api/chat/messages/:id/report` | perm: `chat.use` |  |
| GET | `/api/chat/blocks` | perm: `chat.use` |  |
| PUT | `/api/chat/blocks/:userId` | perm: `chat.use` |  |

## chatPlus

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| PATCH | `/api/chat/messages/:id` | perm: `chat.use` |  |
| POST | `/api/chat/messages/:id/forward` | perm: `chat.use` |  |
| PUT | `/api/chat/messages/:id/pin` | perm: `chat.use` |  |
| PUT | `/api/chat/messages/:id/star` | perm: `chat.use` |  |
| GET | `/api/chat/starred` | perm: `chat.use` |  |
| GET | `/api/chat/conversations/:id/search` | perm: `chat.use` |  |
| POST | `/api/chat/conversations/:id/polls` | perm: `chat.use` |  |
| PUT | `/api/chat/messages/:id/vote` | perm: `chat.use` |  |
| POST | `/api/chat/messages/:id/poll/close` | perm: `chat.use` |  |
| GET | `/api/chat/conversations/:id/shared` | perm: `chat.use` |  |
| PATCH | `/api/chat/conversations/:id` | perm: `chat.use` |  |
| PUT | `/api/chat/conversations/:id/members/:userId/admin` | perm: `chat.use` |  |
| PUT | `/api/chat/messages/:id/reminder` | perm: `chat.use` |  |
| DELETE | `/api/chat/messages/:id/reminder` | perm: `chat.use` |  |
| GET | `/api/chat/reminders` | perm: `chat.use` |  |
| GET | `/api/chat/conversations/:id/scheduled` | perm: `chat.use` |  |
| POST | `/api/chat/conversations/:id/scheduled` | perm: `chat.use` |  |
| DELETE | `/api/chat/scheduled/:id` | perm: `chat.use` |  |

## UniPlanning

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/planning` | perm: `planning.read` |  |
| GET | `/api/planning/exams` | perm: `planning.read` |  |
| GET | `/api/planning/refs` | perm: `planning.manage` |  |
| POST | `/api/planning/import` | perm: `planning.manage` |  |
| POST | `/api/planning/subjects` | perm: `planning.manage` |  |
| POST | `/api/planning/check` | perm: `planning.manage` |  |
| POST | `/api/planning` | perm: `planning.manage` |  |
| PATCH | `/api/planning/:id` | perm: `planning.manage` |  |
| POST | `/api/planning/:id/cancel` | perm: `planning.manage` |  |
| GET | `/api/planning/:id/history` | perm: `planning.read` |  |
| GET | `/api/planning/export.ics` | perm: `planning.read` |  |

## UniGroup

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/groups` | perm: `groups.use` |  |
| POST | `/api/groups` | perm: `groups.use` |  |
| GET | `/api/groups/:id` | perm: `groups.use` |  |
| PATCH | `/api/groups/:id` | perm: `groups.use` |  |
| POST | `/api/groups/:id/join` | perm: `groups.use` |  |
| POST | `/api/groups/:id/leave` | perm: `groups.use` |  |
| POST | `/api/groups/:id/invite` | perm: `groups.use` |  |
| PATCH | `/api/groups/:id/members/:userId` | perm: `groups.use` |  |
| DELETE | `/api/groups/:id/members/:userId` | perm: `groups.use` |  |
| POST | `/api/groups/:id/posts` | perm: `groups.use` |  |
| POST | `/api/groups/:id/projects` | perm: `groups.use` |  |
| GET | `/api/groups/:id/tasks` | perm: `groups.use` |  |
| POST | `/api/groups/projects/:projectId/tasks` | perm: `groups.use` |  |
| PATCH | `/api/groups/tasks/:id` | perm: `groups.use` |  |
| DELETE | `/api/groups/tasks/:id` | perm: `groups.use` |  |
| GET | `/api/groups/tasks/:id/comments` | perm: `groups.use` |  |
| POST | `/api/groups/tasks/:id/comments` | perm: `groups.use` |  |

## UniAssist

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/assist/status` | perm: `assist.use` |  |
| GET | `/api/assist/conversations` | perm: `assist.use` |  |
| GET | `/api/assist/conversations/:id` | perm: `assist.use` |  |
| PATCH | `/api/assist/conversations/:id` | perm: `assist.use` |  |
| DELETE | `/api/assist/conversations/:id` | perm: `assist.use` |  |
| DELETE | `/api/assist/conversations` | perm: `assist.use` |  |
| POST | `/api/assist/messages/:id/feedback` | perm: `assist.use` |  |
| GET | `/api/assist/conversations/:id/export` | perm: `assist.use` |  |
| POST | `/api/assist/ask` | perm: `assist.use` |  |
| POST | `/api/assist/ask/stream` | perm: `assist.use` |  |
| POST | `/api/assist/attach` | perm: `assist.use` | multipart |
| DELETE | `/api/assist/conversations/:id/document` | perm: `assist.use` |  |
| POST | `/api/assist/voice` | perm: `assist.use` |  |

## copilot

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/copilot/metrics` | perm: `stats.read`, `stats.global` |  |
| GET | `/api/copilot/metric/:key` | perm: `stats.read`, `stats.global` |  |
| POST | `/api/copilot/ask` | perm: `stats.read`, `stats.global` |  |
| GET | `/api/copilot/early-warning` | perm: `users.manage` | Réauth |

## push

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/push/public-key` | session |  |
| GET | `/api/push/status` | session |  |
| POST | `/api/push/subscribe` | session |  |
| POST | `/api/push/unsubscribe` | session |  |
| POST | `/api/push/test` | session |  |

## brand

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/brand` | public |  |
| PUT | `/api/brand/logo` | session | Réauth · rôle superadmin |
| DELETE | `/api/brand/logo` | session | Réauth · rôle superadmin |

## UniMap

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/map` | perm: `map.read` |  |
| GET | `/api/map/route` | perm: `map.read` |  |
| POST | `/api/map/buildings` | perm: `map.manage` |  |
| PATCH | `/api/map/buildings/:id` | perm: `map.manage` |  |
| DELETE | `/api/map/buildings/:id` | perm: `map.manage` |  |
| POST | `/api/map/buildings/:id/locations` | perm: `map.manage` |  |
| POST | `/api/map/paths` | perm: `map.manage` |  |
| DELETE | `/api/map/paths/:id` | perm: `map.manage` |  |
| DELETE | `/api/map/locations/:id` | perm: `map.manage` |  |
| POST | `/api/map/nodes` | perm: `map.manage` |  |
| POST | `/api/map/buildings/:id/report` | perm: `map.read` |  |

## UniID

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/id/card` | perm: `id.own` |  |
| POST | `/api/id/card/report-lost` | perm: `id.own` |  |
| GET | `/api/id/verify/:token` | public | Limité : 30 req / min / IP |
| GET | `/api/id/cards` | perm: `id.manage` |  |
| PATCH | `/api/id/cards/:id` | perm: `id.manage` |  |
| POST | `/api/id/cards/:id/renew` | perm: `id.manage` |  |

## UniPrésence

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/attendance/options` | perm: `attendance.manage` |  |
| POST | `/api/attendance/sessions` | perm: `attendance.manage` |  |
| GET | `/api/attendance/sessions` | perm: `attendance.manage` |  |
| GET | `/api/attendance/sessions/:id` | perm: `attendance.manage` |  |
| GET | `/api/attendance/sessions/:id/code` | perm: `attendance.manage` |  |
| POST | `/api/attendance/check-in` | perm: `attendance.check_in` |  |
| POST | `/api/attendance/sessions/:id/close` | perm: `attendance.manage` |  |
| PUT | `/api/attendance/sessions/:id/students/:studentId` | perm: `attendance.manage` |  |
| GET | `/api/attendance/sessions/:id/export.csv` | perm: `attendance.manage` |  |
| GET | `/api/attendance/me` | perm: `attendance.check_in` |  |

## UniProgress

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/progress` | perm: `progress.own` |  |
| GET | `/api/progress/goals` | perm: `progress.own` |  |
| POST | `/api/progress/goals` | perm: `progress.own` |  |
| PATCH | `/api/progress/goals/:id` | perm: `progress.own` |  |
| DELETE | `/api/progress/goals/:id` | perm: `progress.own` |  |
| POST | `/api/progress/results` | perm: `results.publish` |  |

## UniEvents

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/events` | perm: `events.read` |  |
| POST | `/api/events` | perm: `events.organize` |  |
| GET | `/api/events/:id` | perm: `events.read` |  |
| POST | `/api/events/:id/register` | perm: `events.register` |  |
| POST | `/api/events/:id/cancel-registration` | perm: `events.register` |  |
| GET | `/api/events/:id/ticket.svg` | perm: `events.register` |  |
| POST | `/api/events/:id/check-in` | perm: `events.organize` |  |
| POST | `/api/events/:id/cancel` | perm: `events.organize` |  |

## UniOffline

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/offline/bundle` | session |  |
| POST | `/api/offline/sync` | session |  |

## UniOpportunités

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/opportunities` | perm: `opportunities.read` |  |
| GET | `/api/opportunities/sources` | perm: `opportunities.read` |  |
| GET | `/api/opportunities/sync` | perm: `opportunities.read` |  |
| POST | `/api/opportunities/sync` | perm: `opportunities.approve` |  |
| GET | `/api/opportunities/:id` | perm: `opportunities.read` |  |
| POST | `/api/opportunities` | perm: `opportunities.submit`, `opportunities.approve` |  |
| POST | `/api/opportunities/:id/review` | perm: `opportunities.approve` |  |
| PUT | `/api/opportunities/:id/favorite` | perm: `opportunities.read` |  |
| POST | `/api/opportunities/import` | perm: `opportunities.approve` |  |
| GET | `/api/opportunities/alerts/me` | perm: `opportunities.read` |  |
| PUT | `/api/opportunities/alerts/me` | perm: `opportunities.read` |  |
| DELETE | `/api/opportunities/:id` | perm: `opportunities.approve` |  |

## UniSupport

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/support/services` | perm: `support.create` |  |
| GET | `/api/support` | perm: `support.create` |  |
| POST | `/api/support` | perm: `support.create` |  |
| GET | `/api/support/:id` | perm: `support.create` |  |
| POST | `/api/support/:id/messages` | perm: `support.create` |  |
| PATCH | `/api/support/:id` | perm: `support.handle`, `support.supervise` |  |
| POST | `/api/support/:id/rate` | perm: `support.create` |  |
| GET | `/api/support/stats/overview` | perm: `support.handle`, `support.supervise` |  |

## Recherche globale

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/search` | session |  |

## Notifications

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/notifications` | session |  |
| GET | `/api/notifications/unread-count` | session |  |
| POST | `/api/notifications/:id/read` | session |  |
| POST | `/api/notifications/read-all` | session |  |
| DELETE | `/api/notifications/:id` | session |  |

## Fichiers

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| POST | `/api/files` | session | multipart |
| POST | `/api/files/image` | session | multipart |
| GET | `/api/files/:id/preview` | session |  |
| GET | `/api/files/:id` | session |  |
| GET | `/api/files/limits/info` | session |  |

## Tableaux de bord

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/dashboard` | session |  |

## Administration

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/admin/users` | perm: `users.read` |  |
| GET | `/api/admin/users/:id` | perm: `users.read` |  |
| POST | `/api/admin/users` | perm: `users.manage` | Réauth |
| POST | `/api/admin/users/import-roster` | perm: `users.manage` |  |
| POST | `/api/admin/users/:id/status` | perm: `users.manage` |  |
| POST | `/api/admin/users/:id/reset-password` | perm: `users.manage` | Réauth |
| GET | `/api/admin/moderation` | perm: `moderation.handle` |  |
| POST | `/api/admin/moderation/:id` | perm: `moderation.handle` |  |
| GET | `/api/admin/stats` | perm: `stats.read`, `stats.global` |  |
| GET | `/api/admin/mail-outbox` | perm: `settings.manage` |  |
| GET | `/api/admin/mail-audience` | perm: `mail.broadcast` |  |
| POST | `/api/admin/mail-broadcast` | perm: `mail.broadcast` | Réauth |
| GET | `/api/admin/mail-broadcasts` | perm: `mail.broadcast` |  |
| GET | `/api/admin/mail-broadcasts/:id/messages` | perm: `mail.broadcast` |  |
| POST | `/api/admin/mail-broadcasts/:id/retry` | perm: `mail.broadcast` | Réauth |

## Super administration

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/superadmin/rbac` | perm: `roles.manage` |  |
| PUT | `/api/superadmin/roles/:code/permissions` | perm: `roles.manage` | Réauth |
| PUT | `/api/superadmin/users/:id/permissions` | perm: `roles.manage` | Réauth |
| PUT | `/api/superadmin/users/:id/roles` | perm: `users.manage_admins` | Réauth |
| GET | `/api/superadmin/audit` | perm: `audit.read` |  |
| GET | `/api/superadmin/audit/verify` | perm: `audit.read` |  |
| GET | `/api/superadmin/security/alerts` | perm: `security.read` |  |
| GET | `/api/superadmin/settings` | perm: `settings.manage` |  |
| GET | `/api/superadmin/audience` | perm: `settings.manage` |  |
| PUT | `/api/superadmin/settings` | perm: `settings.manage` |  |
| GET | `/api/superadmin/academic` | perm: `academic.manage` |  |
| POST | `/api/superadmin/academic/:entity` | perm: `academic.manage` |  |
| POST | `/api/superadmin/academic/service/:id/staff` | perm: `academic.manage` |  |
| POST | `/api/superadmin/academic/years` | perm: `academic.manage` | Réauth |
| POST | `/api/superadmin/academic/years/:id/activate` | perm: `academic.manage` | Réauth |
| GET | `/api/superadmin/backups` | perm: `backups.manage` |  |
| POST | `/api/superadmin/backups` | perm: `backups.manage` | Réauth |

## privacy

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/privacy/export` | session |  |
| POST | `/api/privacy/delete-account` | session |  |

## automation

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/automation/meta` | perm: `automation.manage` |  |
| GET | `/api/automation/rules` | perm: `automation.manage` |  |
| POST | `/api/automation/rules` | perm: `automation.manage` |  |
| PUT | `/api/automation/rules/:id` | perm: `automation.manage` |  |
| PATCH | `/api/automation/rules/:id/enabled` | perm: `automation.manage` |  |
| DELETE | `/api/automation/rules/:id` | perm: `automation.manage` |  |
| POST | `/api/automation/rules/:id/preview` | perm: `automation.manage` |  |
| GET | `/api/automation/runs` | perm: `automation.manage` |  |

## social

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/social/people` | perm: `social.use` |  |
| GET | `/api/social/people-filters` | perm: `social.use` |  |
| GET | `/api/social/people/:id` | perm: `social.use` |  |
| PATCH | `/api/social/me` | perm: `social.use` |  |
| GET | `/api/social/clubs` | perm: `social.use` |  |
| GET | `/api/social/clubs/:id` | perm: `social.use` |  |
| POST | `/api/social/clubs` | perm: `social.use` |  |
| PATCH | `/api/social/clubs/:id` | perm: `social.use` |  |
| DELETE | `/api/social/clubs/:id` | perm: `social.use` |  |
| POST | `/api/social/clubs/:id/join` | perm: `social.use` |  |
| POST | `/api/social/clubs/:id/leave` | perm: `social.use` |  |
| POST | `/api/social/clubs/:id/members/:userId/role` | perm: `social.use` |  |
| GET | `/api/social/clubs/:id/posts` | perm: `social.use` |  |
| POST | `/api/social/clubs/:id/posts` | perm: `social.use` |  |
| DELETE | `/api/social/club-posts/:id` | perm: `social.use` |  |
| POST | `/api/social/club-posts/:id/report` | perm: `social.use` |  |
| GET | `/api/social/help` | perm: `social.use` |  |
| POST | `/api/social/help` | perm: `social.use` |  |
| POST | `/api/social/help/:id/close` | perm: `social.use` |  |
| GET | `/api/social/feed` | perm: `social.use` |  |

## games

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/games/subjects` | perm: `games.play` |  |
| GET | `/api/games/items` | perm: `games.play` |  |
| GET | `/api/games/cards` | perm: `games.play` |  |
| POST | `/api/games/cards/:id` | perm: `games.play` |  |
| POST | `/api/games/scores` | perm: `games.play` |  |
| GET | `/api/games/me` | perm: `games.play` |  |
| GET | `/api/games/leaderboard` | perm: `games.play` |  |
| POST | `/api/games/items` | perm: `games.author` |  |
| GET | `/api/games/mine` | perm: `games.author` |  |
| DELETE | `/api/games/items/:id` | perm: `games.author` |  |

## tournaments

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/tournaments` | perm: `games.play` |  |
| POST | `/api/tournaments` | perm: `games.author` |  |
| GET | `/api/tournaments/programs` | perm: `games.author` |  |
| GET | `/api/tournaments/:id` | perm: `games.play` |  |
| DELETE | `/api/tournaments/:id` | perm: `games.author` |  |
| POST | `/api/tournaments/:id/play` | perm: `games.play` |  |
| POST | `/api/tournaments/:id/answer` | perm: `games.play` |  |
| POST | `/api/tournaments/:id/next` | perm: `games.play` |  |

## market

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/market/config` | perm: `market.use` |  |
| PUT | `/api/market/config` | perm: `market.manage` | Réauth |
| POST | `/api/market/payments` | perm: `market.use` |  |
| GET | `/api/market/payments` | perm: `market.manage` |  |
| POST | `/api/market/payments/:id/decide` | perm: `market.manage` |  |
| GET | `/api/market/listings` | perm: `market.use` |  |
| GET | `/api/market/sellers/:id` | perm: `market.use` |  |
| GET | `/api/market/listings/:id` | perm: `market.use` |  |
| POST | `/api/market/listings` | perm: `market.use` |  |
| PATCH | `/api/market/listings/:id` | perm: `market.use` |  |
| POST | `/api/market/listings/:id/status` | perm: `market.use` |  |
| POST | `/api/market/listings/:id/remove` | perm: `market.manage` |  |
| POST | `/api/market/listings/:id/contact` | perm: `market.use` |  |
| POST | `/api/market/listings/:id/report` | perm: `market.use` |  |

## admissions

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/admissions/info` | public |  |
| POST | `/api/admissions/apply` | public |  |
| POST | `/api/admissions/status` | public |  |
| GET | `/api/admissions/config` | perm: `admissions.manage` |  |
| PUT | `/api/admissions/config` | perm: `admissions.manage` | Réauth |
| GET | `/api/admissions` | perm: `admissions.manage` |  |
| PATCH | `/api/admissions/:id` | perm: `admissions.manage` |  |
| DELETE | `/api/admissions/:id` | perm: `admissions.manage` | Réauth |

## status

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/status` | perm: `chat.use` |  |
| POST | `/api/status` | perm: `chat.use` |  |
| POST | `/api/status/:id/view` | perm: `chat.use` |  |
| GET | `/api/status/:id/views` | perm: `chat.use` |  |
| DELETE | `/api/status/:id` | perm: `chat.use` |  |
| POST | `/api/status/:id/reply` | perm: `chat.use` |  |
| POST | `/api/status/:id/report` | perm: `chat.use` |  |

## site

| Méthode | Chemin | Accès | Remarques |
|---|---|---|---|
| GET | `/api/site/legal` | public |  |
| GET | `/api/site/theme` | public |  |
| POST | `/api/site/audience` | public |  |

---
**349 routes** dans les modules — dont 18 publiques (référentiels d'inscription, inscription, connexion, mot de passe oublié, réinitialisation, vérification de carte étudiante). S'y ajoute `GET /api/health` (sonde de disponibilité, sans donnée). Limite globale : 300 requêtes / minute / IP sur `/api`.
