# Scénario de démonstration

Mot de passe commun des comptes de démonstration : `UniConnect2026!` (voir le [README](../README.md#comptes-de-démonstration)).
Préparation : créez `server/.env` contenant `PUBLIC_URL=http://localhost:4000` (sinon le QR de la carte étudiante pointe vers le port 5173 du mode développement), puis `npm run seed -w server` (état propre), `npm run build && npm start`, et ouvrez <http://localhost:4000>.
Pour montrer deux personnes en même temps, utilisez **deux profils de navigateur** (ou une fenêtre privée) : la session est un cookie.

> Chaque étape ci-dessous correspond à un comportement **réellement implémenté** et couvert par un test ou une vérification manuelle. Les étapes 5-6 (messagerie), 7-8 (présence) et 9-10 (annonce, événement) montrent que les modules **communiquent** : un événement dans un module produit une notification ciblée dans un autre.

## Les 12 étapes

| # | Qui | Action | Ce que le jury doit voir |
|---|---|---|---|
| 1 | Étudiant `etudiant1@` | Se connecte | Tableau de bord personnel : prochains cours, devoirs à rendre, annonces, documents récents, événements, opportunités. Aucune donnée d'une autre promotion. |
| 2 | Étudiant | **Emploi du temps** → vues Jour / Semaine / Mois / Liste ; export `.ics` | Salles, enseignants ; export calendrier. *Sur téléphone : vue Jour par défaut.* |
| 3 | Étudiant | **UniAssist** (bouton flottant) : « Quand sont mes prochains examens ? » | Réponse construite **uniquement** sur les données réelles de son groupe, sources cliquables, badge « Recherche documentaire » (aucune IA externe n'est branchée). Demandez ensuite un examen inexistant : l'assistant dit qu'il n'a rien trouvé, il n'invente pas. |
| 4 | Étudiant | **Cours** → ouvrir le cours d'Algorithmique → aperçu / téléchargement d'une ressource ; ajouter aux favoris | Ressources par type, versions, favoris, devoir avec échéance. |
| 5 | Étudiant | **Objets perdus** → déclarer un objet (photo possible) | Statuts, historique, aucune coordonnée personnelle exposée. |
| 6 | Étudiant `etudiant2@` (autre profil de navigateur) | Ouvre l'objet → **Contacter via UniChat** | Une conversation s'ouvre, rattachée à l'objet ; le message arrive **en direct** chez le déclarant (WebSocket), avec « écrit… » et accusé de lecture. |
| 7 | Enseignant `prof.diarra@` | **Présences** → ouvrir une séance (créneau de son planning) | Un **QR code + code à 6 caractères qui se renouvellent toutes les 20 s**. Option : code oral supplémentaire. |
| 8 | Étudiant `etudiant1@` | **Présences** → *Valider ma présence* → saisir le code affiché | « Présence validée ». Une seconde tentative ne crée pas de doublon ; un étudiant d'un autre groupe est refusé ; deux comptes sur un même appareil sont **signalés « suspect »** côté enseignant. L'enseignant voit la liste se mettre à jour (actualisation toutes les 5 s), puis clôture (les absents sont enregistrés) et exporte le CSV. |
| 9 | Responsable `scolarite@` | **Campus** → publier un communiqué **officiel** ciblé (filière SIL, niveau L2) | Badge « ✓ Officiel » réservé aux responsables habilités. L'étudiant SIL-L2 reçoit une **notification instantanée** ; un étudiant d'une autre filière ne voit ni l'annonce ni la notification. |
| 10 | Étudiant | **Événements** → s'inscrire au Hackathon | Billet avec QR, places limitées (une inscription de trop est refusée), rappel automatique 24 h avant. Un organisateur (enseignant, ou `admin@` — organisateur du Hackathon, MFA requise) contrôle l'accès par code de billet. |
| 11 | Étudiant puis Responsable `support@` | **Assistance** → créer une demande en choisissant le service **« Support informatique »** (c'est celui de `support@` ; « Scolarité » est traité par `scolarite@`) ; le responsable la traite (note interne invisible du demandeur, statut, réponse) | Numéro de ticket, suivi, notification du service puis du demandeur, escalade automatique si le délai est dépassé, évaluation finale. |
| 12 | Super admin `super.admin@` | Se connecte → **MFA** (scanner le QR) → **Super administration** | Statistiques **réelles**, alertes de sécurité, **journal d'audit chaîné** (« Intégrité vérifiée »), rôles et permissions, sauvegardes. Toute action sensible redemande le mot de passe. |

### Moments « preuve » à ne pas manquer

- **Sécurité visible** : à l'étape 12, ouvrez le journal d'audit : les actions des étapes précédentes (connexions, MFA, publications) y figurent. Cliquez « Vérifier l'intégrité ».
- **Cloisonnement** : reconnectez-vous en `etudiant8@` (SIL-L3) — il ne voit ni les cours, ni le planning, ni l'annonce ciblée de SIL-L2.
- **Hors connexion** (UniOffline) : *Profil → Mode hors connexion → Synchroniser*, coupez le réseau, ouvrez **Emploi du temps** : le dernier planning s'affiche avec la date de synchronisation et l'avertissement « peut avoir changé ». ⚠ L'enregistrement du service worker n'a pas pu être validé dans l'outil de développement : **répétez cette étape dans Chrome ou Edge avant la démonstration**.
- **Carte étudiante** : *Carte étudiante* → le QR se renouvelle toutes les 5 minutes ; ouvrez l'adresse scannée dans un autre navigateur : seul le nom abrégé et la filière sont affichés. Déclarez la carte perdue : le QR devient invalide immédiatement.

## Trame de présentation (5 minutes)

1. **Problème** — Un étudiant jongle entre WhatsApp, e-mails, affichages papier, plateformes de cours et guichets ; l'information officielle se noie ; l'administration n'a ni vision d'ensemble ni traçabilité.
2. **Proposition de valeur** — Un seul espace sécurisé, adapté à chaque profil, où l'information officielle est **identifiable**, ciblée et notifiée, et où chaque action sensible est tracée.
3. **Utilisateurs** — étudiants, enseignants, responsables administratifs, administrateurs, Super Administrateurs (5 profils, 45 permissions).
4. **Innovations** — présence par code **tournant** avec détection d'appareils partagés ; carte étudiante à QR **temporaire** vérifiable côté serveur ; assistant qui **ne répond qu'avec des faits autorisés** et qui sait dire « je ne sais pas » ; détection de conflits d'emploi du temps **en direct** pendant la saisie ; journal d'audit **chaîné** ; modules reliés par des événements métier.
5. **Architecture** — React + Node + SQLite, un seul processus, 80 tables, 234 routes, 369 tests serveur + 59 tests de bout en bout (voir [ARCHITECTURE.md](ARCHITECTURE.md)).
6. **Sécurité** — mots de passe scrypt, MFA, sessions révocables, isolation par groupe vérifiée par tests, anti-énumération mesurée, CSP/CSRF, fichiers contrôlés ([SECURITE.md](SECURITE.md)).
7. **Bénéfices** — étudiant : tout au même endroit ; enseignant : présences et publications en quelques clics ; administration : demandes suivies avec délais et escalade ; direction : statistiques réelles et audit.
8. **Perspectives** — PostgreSQL + Redis pour plusieurs instances, SSO de l'établissement, application mobile, extraction du contenu des PDF pour l'assistant, notifications push.

## Ce qu'il ne faut PAS prétendre pendant la démonstration

- L'assistant n'utilise **pas** d'IA générative tant qu'aucune clé n'est configurée (il l'affiche lui-même).
- Les e-mails ne partent pas sans serveur SMTP (ils s'affichent dans la file de l'administration).
- Le plan du campus et ses allées sont des **données de démonstration** ; en production l'administration saisit les vraies positions.
- Il n'y a pas de déploiement public ni de test de charge au-delà de la mesure locale ([RAPPORT_TESTS.md](RAPPORT_TESTS.md)).
