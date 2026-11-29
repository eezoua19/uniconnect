# Innovation : ce qui est fait, ce qui est proposé, ce qui n'est pas fait

Ce document reste honnête : il sépare ce qui **fonctionne et est testé** de ce qui n'est qu'une **idée ou une architecture prévue**.

## 1. Lot réalisé (testé)

| Fonction | Ce qu'elle fait réellement | Où |
|---|---|---|
| **Notifications intelligentes** | Priorité (urgent / normal / secondaire) ; canal push, e-mail et **e-mail groupé quotidien** réglables par catégorie ; **plage de silence** (passe minuit, suit l'heure de l'appareil) ; **plafond de push par heure** ; les urgences et la sécurité passent toujours ; les informations secondaires ne font jamais de push et rejoignent le récapitulatif | `server/src/lib/notify.ts` (`planDelivery`), Profil → Notifications |
| **Moteur d'automatisation** | Règles « quand [événement] (et [condition]) alors prévenir [personne concernée / étudiants d'un groupe / rôle / droit] », avec modèles de texte, essai à blanc, activation, **historique de chaque exécution** (faite, ignorée, échec). Bornes : 1 000 destinataires, 30 exécutions par heure et par règle. Aucune boucle possible (l'action ne publie pas d'événement), idempotent, l'auteur d'une action n'est jamais prévenu de sa propre action, liens internes uniquement, sécurité non automatisable | `server/src/lib/automation.ts`, `server/src/modules/automation.ts`, page Administration → Automatisations |
| **Rapprochement objets perdus / trouvés** | À chaque déclaration, cherche une déclaration opposée encore ouverte (même catégorie, moins de 30 jours, mot significatif commun) et prévient les deux déclarants **sans aucune information personnelle** ; le contact passe par UniChat | `server/src/lib/lostMatch.ts` |
| **Architecture d'événements** | Le bus métier existant accepte désormais un abonné global ; les modules restent découplés (monolithe modulaire, pas de microservices) | `server/src/lib/bus.ts`, `server/src/integrations.ts` |

Vérification : `server/test/smart.test.ts` (18 tests) et `e2e/tests/20-automatisations.spec.ts` (5 parcours dans Chrome). Les tests ont trouvé un vrai défaut pendant le développement (un modèle `{constructor}` affichait du code interne) : corrigé.

Dépendances externes : **aucune**. L'e-mail groupé n'est envoyé que si un SMTP est configuré (`SMTP_URL`), sinon il reste dans la file locale.

## 2. Ce qui existait déjà et n'a pas été refait

Assistant avec historique, quotas, résumé de PDF joints et actions ; UniOffline ; opportunités avec alertes par type ; groupes avec tâches ; notifications push ; rappels de devoirs et d'événements ; UniProgress ; cartes UniID vérifiables.

## 3. Ce qui n'est PAS réalisé dans ce lot (et pourquoi)

| Demande | État | Raison |
|---|---|---|
| Passeport de compétences, CV, portfolio, badges | Non fait | Gros module (modèle de données, vérification par un enseignant, génération de PDF). Proposé en priorité n° 1 ci-dessous |
| Réputation, points, classements | Non fait | Doit reposer sur des contributions **vérifiées** ; à concevoir après le passeport pour ne pas récompenser les clics |
| **Marché universitaire avec paiement** | **Non fait volontairement** | Un paiement réel exige un contrat marchand avec Orange Money, MTN Money ou Wave (accès aux API officielles, non publiques), un cadre juridique et une gestion des litiges. Je ne simule aucun paiement. Voir § 5 |
| Recommandation d'opportunités selon le profil | Non fait | Dépend d'un profil de compétences qui n'existe pas encore |
| Espaces de collaboration avancés (sondages, réunions, suivi des contributions) | Non fait | Les groupes, discussions et tâches existent ; le reste est à ajouter par lots |
| Appels audio et vidéo | Non fait | Prévu dans l'architecture (temps réel Socket.IO déjà en place) mais nécessite un service WebRTC (TURN) payant ou à héberger |
| Analyses étudiants et administration | Non fait | Seule la mesure d'audience anonyme existe (Paramètres). Un tableau de bord d'engagement est proposé ci-dessous |
| Recherche sémantique | Non fait | Nécessite un modèle d'embeddings (service externe payant ou modèle local) ; la recherche actuelle est lexicale et insensible aux accents |

## 4. Dix idées différenciantes

Difficulté : **F** faible (quelques jours), **M** moyenne (1 à 3 semaines), **D** difficile (plus d'un mois ou dépendance externe).

| # | Idée | Problème résolu | Fonctionnement | Public | Diff. | Valeur ajoutée | Intégration réaliste |
|---|---|---|---|---|---|---|---|
| 1 | **Passeport de compétences vérifiable** | Les notes ne disent pas ce qu'un étudiant sait faire | Compétence → preuves (projet, devoir noté, certificat) → validation par un enseignant ou un service ; badge lié aux preuves ; export PDF et page partageable | Étudiants, recruteurs | M | Valorise le réel, jamais sur simple déclaration | Nouvelles tables `skills`, `skill_evidences` ; validation par les droits `learn.grade` ; PDF via le serveur |
| 2 | **Radar d'échéances** | Devoirs, examens, inscriptions et candidatures sont dispersés | Une seule liste triée des échéances de toutes les sources, avec détection des « semaines surchargées » (≥ 3 rendus sur 48 h) | Étudiants | F | Anticipation, moins d'oublis | Agrégation de tables existantes ; aucune nouvelle donnée |
| 3 | **Plan du jour de l'assistant** | « Qu'est-ce que je dois faire aujourd'hui ? » | Synthèse (cours du jour, rendus proches, annonces non lues, messages) générée à partir des données autorisées | Étudiants | F | Valeur quotidienne immédiate | Ajout d'un outil à l'assistant existant (appel de fonctions déjà en place) |
| 4 | **Entraide par matière validée** | Les mêmes questions reviennent chaque semestre | Questions-réponses par cours ; une réponse validée par un enseignant ou 3 pairs reste épinglée et alimente la recherche de l'assistant | Étudiants, enseignants | M | Mémoire collective fiable | Tables `qa_*`, modération existante |
| 5 | **Réservation de salles d'étude** | Pas de lieu pour travailler en groupe | Créneaux de salles libres (emploi du temps + plan UniMap), réservation et pointage QR | Étudiants | M | Usage réel des locaux | Croiser `planning` et `rooms` ; conflit impossible côté serveur |
| 6 | **Mode examen** | Convocation, salle et consignes introuvables le jour J | Page unique par examen : salle, heure, matériel autorisé, itinéraire, rappel le matin | Étudiants | F | Réduit le stress et les retards | Données du planning ; rappel par le moteur d'automatisation |
| 7 | **Attestations en ligne vérifiables** | File d'attente au secrétariat | Demande, validation par la scolarité, PDF signé avec QR contrôlable (la vérification UniID existe) | Étudiants, scolarité | M | Gain de temps massif | Nouveau flux dans UniSupport + PDF ; **dépend du modèle de document de l'UJA** |
| 8 | **Accompagnement bienveillant** | Le décrochage se voit trop tard | Signal discret au responsable de filière (absences répétées, devoirs non rendus) ; l'étudiant voit et peut contester | Étudiants, responsables | M | Prévention | Déjà codé mais **désactivé** (`EARLY_WARNING`) : réserves juridiques dans `docs/IA.md` |
| 9 | **Annuaire des anciens et mentorat** | Peu de lien avec le monde professionnel | Profil d'ancien volontaire, demande de mise en relation modérée | Étudiants, anciens | M | Réseau d'opportunités | Nécessite la liste réelle des anciens de l'établissement |
| 10 | **Covoiturage et transport du campus** | Trajets coûteux et longs | Offres de trajets entre étudiants, sans paiement intégré, signalement et modération | Étudiants | M | Vie quotidienne | Module d'annonces modérées, réutilise `lost`/`opportunities` comme modèle |
| 11 | **Tableau de bord d'engagement (administration)** | La direction pilote à l'aveugle | Utilisateurs actifs, usage des modules, taux de lecture des annonces, délais des demandes — **mesurés**, jamais estimés | Direction | F à M | Décisions fondées | Requêtes sur `sessions`, `notifications`, `tickets`, `audience_daily` |

## 5. Marché universitaire : l'architecture prévue, sans paiement

Position recommandée : **annonces + messagerie + évaluations + modération d'abord, paiement ensuite**.

1. **Annonces** : même modèle que les objets perdus (catégories, photos, statut), avec modération (`moderation.handle`) et signalement déjà en place.
2. **Transaction hors plateforme** au départ : rencontre sur le campus, contact par UniChat ; la plateforme ne touche jamais l'argent.
3. **Évaluations** après transaction déclarée par les deux parties (jamais sans les deux).
4. **Paiement** : une interface `PaymentProvider` (créer un paiement, vérifier un reçu par signature du fournisseur, rembourser) avec une implémentation par opérateur. **Prérequis que je ne peux pas fournir** : contrat marchand, clés API officielles Orange Money / MTN MoMo / Wave, cadre juridique (responsabilité, remboursement, fiscalité), service de litiges. Aucune implémentation factice ne sera livrée.

## 6. Ordre de réalisation conseillé

1. Radar d'échéances + plan du jour (idées 2 et 3) : peu de risque, valeur quotidienne.
2. Passeport de compétences (idée 1), puis recommandation d'opportunités, puis réputation fondée sur des preuves.
3. Tableau de bord d'engagement (idée 11).
4. Attestations en ligne (idée 7), dès que l'UJA fournit ses modèles de documents.
5. Marché : annonces modérées, puis paiement seulement si un contrat opérateur existe.
