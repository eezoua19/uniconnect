# Auto-évaluation sur 100

> Cette note est **une auto-évaluation** : son auteur n'est pas neutre. Elle reflète uniquement ce qui a été **réellement exécuté et mesuré** (voir [RAPPORT_TESTS.md](RAPPORT_TESTS.md)). Elle n'atteint **pas** l'objectif de 90/100 fixé par le cahier des charges ; les raisons et le chemin pour y arriver sont détaillés ci-dessous. Une évaluation indépendante (jury, audit externe, utilisateurs réels) est recommandée.

## Note : **82 / 100** (76 au 26/11/2026, réévaluée le 16/12/2026)

| Critère | Note | Barème |
|---|---:|---:|
| Identité visuelle et design | **12** | 15 |
| Expérience utilisateur | **12** | 15 |
| Fonctionnalités | **18** | 20 |
| Architecture logicielle | **13** | 15 |
| Sécurité | **12** | 15 |
| Performance | **6** | 10 |
| Responsive et accessibilité | **4** | 5 |
| Tests et documentation | **5** | 5 |
| **Total** | **82** | **100** |

## Justification détaillée

### Identité visuelle et design — 12/15
**Acquis** : une identité propre et cohérente aux couleurs de l'UJA (bleu nuit `#041F48`, bleu marial `#1F5FD1`, ambre `#FFB020` pour les examens ; Manrope pour les titres, Inter pour l'interface, IBM Plex Mono pour les données), des jetons de design en variables CSS, thème clair/sombre, composants écrits à la main (boutons, champs, badges fonctionnels, modales accessibles, tableaux, états vides/erreur/chargement), des compositions propres à certains modules (carte étudiante, grille d'emploi du temps, Kanban, plan du campus), contrastes WCAG AA **calculés** sur 18 paires. Pas de dégradé violet/bleu ni de gabarit SaaS générique.
**Acquis (16/12/2026)** : logo « le U qui relie » choisi parmi trois propositions ([IDENTITE_VISUELLE.md](IDENTITE_VISUELLE.md)), tableau de bord étudiant au style « booster » (bandeau « En ce moment », graphique « Ma semaine », examens à venir), curseur animé sur ordinateur. En-têtes de page « booster » sur toutes les pages (gros titre, surtitre à la couleur d'accent) et fil d'actualité du campus en frise colorée par type.
**Faiblesses** : aucune illustration ni imagerie ; **graphiques rudimentaires** (histogramme d'activité et barres de progression, pas de bibliothèque de visualisation) ; animations limitées (entrée de page, modales, toasts, squelettes) — **pas d'animation des graphiques ni de transitions entre modules** malgré la partie 7 ; **le thème sombre n'a pas été inspecté visuellement** ; plusieurs écrans n'ont été vus qu'en structure, pas en capture ; aucune validation du design par de vrais utilisateurs.

### Expérience utilisateur — 12/15
**Acquis (16/12/2026)** : cartes vides du tableau de bord qui proposent une suite ; tableau de bord étudiant qui résume l'entraide et les clubs.
**Acquis** : visite de bienvenue adaptée au rôle, tableau de bord par profil, recherche globale (Ctrl+K) respectueuse des droits, centre de notifications temps réel, messagerie avec envoi optimiste et nouvel essai, détection des conflits d'emploi du temps **pendant la saisie**, repli hors ligne signalé, déconnexion sûre (confirmation si des modifications ne sont pas synchronisées), retour automatique à la connexion si la session expire, messages d'erreur par champ, états vides explicites.
**Faiblesses** : aucun test d'utilisabilité ; écrans d'administration denses et sobres ; accès au clavier du Kanban partiel ; parcours mobile vérifié sur quelques pages seulement ; interface en français uniquement (conforme au cahier, mais sans internationalisation).

### Fonctionnalités — 18/20

**UniCommunauté (16/12/2026)**, la réponse à « une appli pour connecter les étudiants » : profil public (accroche, compétences, liens GitHub/LinkedIn, visibilité campus / filière / personne), annuaire « Camarades » filtrable par filière, niveau et compétence avec bouton « Écrire », clubs et associations (création, adhésion, responsables, passation, fermeture), entraide « je cherche de l'aide / je peux aider » avec mise en relation par la messagerie. Jamais d'e-mail, de téléphone ni de matricule ; un blocage masque aussi le profil ; export et suppression de compte couvrent ces données. 13 tests serveur et 4 tests de bout en bout. **Vie des clubs (22/12/2026)** : chaque club a son fil (texte et jusqu'à 4 photos), avec suppression par l'auteur ou un responsable et signalement à la modération. **Limites** : ni commentaires ni réactions dans le fil des clubs ; aucun essai avec de vrais étudiants.

**Ajouts récents hors IA** : application installable et notifications push (chiffrées, vie privée respectée, protection SSRF ; **livraison réelle non vérifiée**, voir [PWA_PUSH.md](PWA_PUSH.md)), logo modifiable par le Super Administrateur et répercuté partout ([IDENTITE_VISUELLE.md](IDENTITE_VISUELLE.md)), démo publiable depuis le PC ([DEMO_EN_LIGNE.md](DEMO_EN_LIGNE.md)).
**Ajouts de cette session (voir [IA.md](IA.md))** : Uni propose des actions (aller à une page, préparer un ticket ou une déclaration, sans jamais rien envoyer), conversation vocale mains libres, copilote administrateur (l'IA ne fait que choisir un indicateur d'une liste fermée), démo publiable depuis le PC. **Limites honnêtes** : la qualité pédagogique du studio sur de vrais cours n'est pas évaluée ; le choix d'actions/d'indicateurs par le vrai Gemini n'est pas testé sur des formulations variées ; « Dis Uni » n'est pas testé ; la voix mains libres n'est pas du temps réel (pas Gemini Live) ; +1 seulement car ces ajouts reposent sur des tests avec faux fournisseur et aucun essai d'utilisateurs réels.
**Acquis** : les **15 modules** sont opérationnels de bout en bout (API, base réelle, interface, notifications, permissions, tests), 220 routes, cinq profils avec permissions modifiables, statistiques issues de données réelles, aucun contenu simulé présenté comme réel (l'assistant dit lui-même qu'il n'utilise pas d'IA tant qu'aucune clé n'est configurée).
**Manques** : texte des documents Word/PowerPoint/Excel (non lu ; les PDF et images sont transcrits **uniquement si Gemini est configuré**, voir [IA.md](IA.md)) ; import CSV des **résultats/notes** (l'emploi du temps et les inscriptions sont désormais importables, voir [IMPORT.md](IMPORT.md)) ; vérification de l'e-mail à l'inscription ; notifications push ; vue calendrier des tâches de groupe sous forme de liste par jour (pas de grille) ; pas d'éditeur graphique du plan (positions saisies en nombres) ; images d'annonces/événements acceptées par l'API mais sans interface de téléversement ; **assistant IA et transcription testés contre un faux serveur Gemini uniquement : à valider avec `npm run ai:check -w server` et une vraie clé** ; **service worker non validé dans un vrai navigateur** ; transport SMTP testé seulement contre un serveur inexistant et un transport factice.

### Architecture logicielle — 13/15
**Acquis (16/12/2026)** : analyse statique ESLint (TypeScript, hooks React, accessibilité jsx-a11y) bloquante dans la CI ; image Docker construite et démarrée par la CI (sonde de santé) avec un `.dockerignore` ; mises à jour de dépendances proposées chaque semaine par Dependabot ; couverture des tests serveur mesurée (91 % des lignes, 81 % des branches).
**Acquis** : modules séparés, couche d'accès aux données isolée, migrations versionnées transactionnelles, règles de visibilité réutilisées par la recherche et l'assistant, bus d'événements typé qui découple les modules, configuration par variables d'environnement, choix justifiés et **écarts assumés** documentés ([ARCHITECTURE.md](ARCHITECTURE.md)).
**Faiblesses** : **SQLite et un seul processus au lieu de PostgreSQL** demandé (portage décrit mais non réalisé) ; pas d'ORM ; serveur en TypeScript **non strict** (`strict: false`, nombreux `any`) — dette de typage ; fichiers de modules longs ; pas de spécification OpenAPI lisible par machine (le document d'API est généré mais textuel). **L'intégration continue tourne sur GitHub** depuis le 16/12/2026 (types, tests, contrastes, doc d'API, build, 128 tests de bout en bout, contrôle de production, `npm audit`) et passe sur `main`.

### Sécurité — 12/15
**Acquis** : voir [SECURITE.md](SECURITE.md). Mesures nombreuses, **chacune vérifiée par un test** et, pour les principales, par mutation. La vérification adversariale a révélé et fait corriger **sept failles réelles** (énumération de comptes, XSS persistant, IP forgeable, CSRF non défendu, injection CSV, cache de fichier privé par le service worker, session périmée affichée comme valide).
**Faiblesses** : aucun test d'intrusion indépendant (l'analyse de dépendances `npm audit` est à 0 vulnérabilité connue au 24/11/2026 ; la clé de chiffrement des secrets TOTP reste dans l'environnement du serveur) ; pas d'antivirus sur les fichiers ; premier enrôlement MFA « au premier arrivé » ; pas de chiffrement au repos de la base ni des fichiers (seuls les secrets TOTP sont chiffrés) ; le fait que **sept failles aient existé avant d'être trouvées** invite à penser qu'il en reste.

### Performance — 6/10
**Acquis** : mesures réelles et reproductibles (tableau de bord ≈ 5 ms par requête, ≈ 225 req/s, 100 écritures concurrentes sans perte), plans d'exécution vérifiés (un index manquant a été trouvé et ajouté), compression, découpage du code (126 kB gzip pour le noyau), ressources hachées à cache longue durée.
**Faiblesses** : **pas de Lighthouse lui-même** (les indicateurs FCP/LCP/CLS sont mesurés par `npm run audit:site` sur un téléphone simulé : LCP 2,8–3,2 s et blocage 320–580 ms sur les pages connectées, donc **au-dessus des seuils « bons »**), aucun test de charge réaliste ni sur appareil modeste ou connexion lente (exigés en partie 17) ; SQLite synchrone dans un seul thread ; aucun cache côté serveur ; un test de latence a dû être rendu tolérant au bruit de la machine.

### Responsive et accessibilité — 4/5
**Acquis** : mise en page adaptative, navigation mobile (tiroir, voile, Échap), lien d'évitement, repère `<main>`, titres, libellés et noms accessibles vérifiés automatiquement sur 8 pages, contrastes AA calculés, `prefers-reduced-motion`, gestion du focus au changement de page.
**Acquis (nouveau)** : contrôle automatique **axe-core (WCAG 2.0/2.1 A et AA)** sur 14 écrans (publics et connectés, thème clair et sombre, menu et panneau de l'assistant ouverts) : **0 défaut sérieux ou critique** après correction de 9 défauts réels qu'il a révélés (contrastes des liens et du thème sombre, noms accessibles, menu sans rôle `menuitem`, barres de progression sans nom, liens distingués par la seule couleur). **Faiblesses** : un outil automatique ne détecte qu'une partie des défauts ; **aucun test au lecteur d'écran** ; navigation clavier vérifiée seulement sur la connexion ; mobile vérifié en émulation sur quelques pages ; navigateurs autres que Chromium non testés.

### Tests et documentation — 5/5
**Acquis** : plus de 380 tests serveur (voir [RAPPORT_TESTS.md](RAPPORT_TESTS.md) pour le nombre exact) (sécurité, temps réel, exploitation, imports, performance), éprouvés par mutation ; rapport de tests, API générée depuis le code, guides d'installation, de déploiement, de maintenance, de démonstration, liste de ce qui reste à configurer, documentation des limites.
**Acquis (nouveau)** : **128 tests de bout en bout Playwright dans un vrai Chrome** (connexion, inscription avec confirmation, parcours de toutes les pages des cinq rôles, navigation répétée, assistant, mascotte y compris « réduire les animations », imports CSV, réactions d'Uni aux devoirs, accessibilité), sur une base temporaire isolée. **Faiblesses** : Chrome en local, et Firefox et WebKit sur une sélection de parcours en CI ; la CI GitHub les exécute à chaque PR depuis le 16/12/2026 ; les guides de déploiement et le Dockerfile n'ont pas été exécutés sur un vrai serveur ; ces tests n'appellent pas Gemini (vérifié à part par `npm run ai:check`).

## Audit de mise en production (26/11/2026)

**Acquis** : pages Confidentialité, Conditions et Cookies réelles (alimentées par la configuration et par les informations légales saisies par le Super Administrateur, « non renseigné » tant qu'elles manquent), bandeau de consentement avec choix modifiable, mesure d'audience sans donnée personnelle ni service tiers, 404 réelle, `robots.txt`, `sitemap.xml`, balises de partage et image 1200×630, redirection HTTPS et HSTS (derrière un proxy de confiance), anti-spam, validation navigateur + serveur, vérification en mode production (`npm run check:prod`). Détail et limites : [MISE_EN_PRODUCTION.md](MISE_EN_PRODUCTION.md) et [RAPPORT_TESTS.md](RAPPORT_TESTS.md) § 6 ter.

**Non acquis, à dire sans détour** : textes légaux non relus par un juriste ; hébergeur, représentant légal et DPO non renseignés ; pas de CAPTCHA (compte fournisseur nécessaire) ; HTTPS vérifié par simulation de proxy, pas sur un vrai domaine ; performance du tableau de bord sur téléphone modeste encore au-dessus du seuil de 200 ms de blocage ; Lighthouse non exécuté ; tests limités à Chrome.

## « Qu'est-ce qui pourrait encore être critiqué par un jury international ? »

1. *« Où sont les graphiques, l'animation, la marque ? »* — le design est sobre et cohérent mais peu spectaculaire.
2. *« Pourquoi SQLite et pas PostgreSQL ? »* — décision documentée, mais le passage à plusieurs instances n'est pas fait.
3. *« Avez-vous testé avec de vrais utilisateurs, un lecteur d'écran, Safari, un téléphone ? »* — non.
4. *« L'IA est-elle réelle ? »* — le branchement est testé contre un faux fournisseur ; aucune clé réelle n'a été utilisée.
5. *« Le hors-ligne fonctionne-t-il vraiment ? »* — la logique et le repli applicatif sont vérifiés ; l'enregistrement du service worker dans un vrai navigateur ne l'est pas.
6. *« Avez-vous fait auditer la sécurité ? »* — non ; les tests maison ont trouvé sept failles, un audit externe en trouverait probablement d'autres.
7. *« Est-ce déployé ? »* — non.

## Améliorations réalisées pendant la vérification (réévaluation en continu)

La note a été recalculée à chaque tour : elle aurait été sensiblement plus haute **avant** la vérification adversariale, mais fondée sur des failles non vues. Les principales corrections sont dans [RAPPORT_TESTS.md §5](RAPPORT_TESTS.md#5-défauts-découverts-par-la-vérification-puis-corrigés).

## Chemin vers 90/100 (par priorité, gains estimés)

| Chantier | Gain estimé |
|---|---:|
| Design : identité de marque, illustrations, bibliothèque de graphiques animés, transitions entre modules, QA du thème sombre | +4 |
| Fonctionnalités : extraction Word/PowerPoint, imports CSV, push, vraie vue calendrier, éditeur de plan | +3 |
| Architecture : PostgreSQL + Redis, TypeScript strict côté serveur, OpenAPI, intégration continue | +3 |
| Sécurité : test d'intrusion externe, antivirus, gestion de clés (KMS) | +2 |
| Performance : budgets Lighthouse, test de charge réaliste, cache serveur, test sur appareil modeste | +3 |
| Accessibilité et responsive : audit lecteur d'écran, clavier exhaustif, matrice navigateurs/appareils | +2 |
| Tests : exécuter la CI sur un vrai dépôt, Firefox/Safari | +0 (note déjà au maximum, mais la robustesse réelle reste à prouver) |
| **Total potentiel** | **≈ +18 → ≈ 90** |

Aucun de ces chantiers n'est une réécriture : l'architecture actuelle les permet (voir [ARCHITECTURE.md §6](ARCHITECTURE.md#6-limites-connues-et-trajectoire-dévolution)).
