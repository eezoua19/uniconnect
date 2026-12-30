---
name: regles-de-travail
description: Règles de travail pour toute modification de l'application UniConnect (interface, formulaires, accessibilité, vitesse, sécurité, écriture, compte rendu). À appliquer avant d'écrire du code ou du texte, et avant de dire « terminé ».
---

# Règles de travail

Ces règles valent pour toute IA et toute personne qui modifie ce site : vitrine, boutique, blog, application web, outil interne.

En cas de conflit, l'ordre est : la demande de la personne, puis la fiche du projet, puis les conventions déjà présentes dans le code, puis les règles générales. Si une demande contredit une règle, le dire en une phrase, suivre la demande, et mettre la fiche à jour si le choix est durable. Exception : les règles de sécurité et de données personnelles ne s'écartent qu'après avoir expliqué le risque et reçu un accord explicite.

## 1. Fiche du projet

À remplir au début du projet. Si elle est vide, l'agent la remplit d'après le code, marque « à confirmer » ce qu'il déduit, et ne demande que ce qu'il ne peut pas trouver. Supprimer les lignes sans objet.

| Sujet | Valeur |
|---|---|
| Nom et activité | UniConnect : plateforme universitaire (CERAP / Université Jésuite d'Abidjan) |
| Public visé | Étudiants, enseignants, personnel, administration |
| Action principale attendue | acheter, réserver, s'inscrire, lire, contacter… |
| Langues, adresse au public | Français, **tutoiement partout** (décidé par l'utilisateur) |
| Ton | Simple et direct |
| Pays, monnaie, fuseau horaire | Côte d'Ivoire, FCFA, GMT (à confirmer) |
| Technologies et hébergement | Node 24 + Express 5 + Socket.IO + node:sqlite ; React 19 + Vite 7 ; Docker, render.yaml (à confirmer) |
| Navigateurs à prendre en charge | Chrome, Firefox, WebKit (testés en CI) |
| Langue des noms dans le code | Celle de l'existant |
| Couleurs et rôle de chacune | |
| Polices | |
| À ne pas toucher sans demande | Fichiers `web/public/ocr/*.wasm.js` ; comptes de démo `@demo.uniconnect.ci` |

### Commandes

| Action | Commande |
|---|---|
| Installer | `npm run setup` |
| Lancer en local | `npm run dev` |
| Vérifier le style et les types | `npx eslint .` et `npm run typecheck` |
| Tester | `npm run test:fast -w server`, `npm run test:web`, `CI=1 npx playwright test <filtre>` (après `npm run build`) |
| Construire | `npm run build` |

### Où vont les choses

| Quoi | Où |
|---|---|
| Couleurs, espacements, rayons, durées | Variables CSS dans `web/src` (contraste : `node scripts/check-contrast.mjs`) |
| Composants partagés | |
| Pages et routes | `web/src/modules/*`, routes serveur dans `server/src/modules/*` (doc : `node scripts/gen-api-docs.mjs`) |
| Contenus, prix, horaires, coordonnées | |
| Appels au serveur | |
| Images et médias | |

### Vocabulaire et règles métier

Écrire ici les objets du projet et leurs liens, une phrase par règle. Exemple : « Une commande appartient à un compte et contient un ou plusieurs articles. »

### Particularités de ce dépôt

- Le propriétaire a demandé « tu push direct » : une fois les tests verts, pousser sur `main` sans redemander, en montrant la liste des changements (cette décision prime sur « demander avant de publier »).
- Fins de ligne mixtes (CRLF et LF selon les fichiers) : les conserver, vérifier avec `git -c core.autocrlf=false diff --stat`.
- Réponses à l'utilisateur en français.

## 2. Avant d'écrire

1. Lire les fichiers voisins de celui qu'on va changer. Reprendre leurs composants, leurs noms et leur ton.
2. Dire en une phrase qui utilise cet écran, pour faire quoi, et quelle est l'action principale.
3. Lister les états utiles : attente, vide, erreur, refus, réussite, un seul élément, beaucoup d'éléments, texte très long. Prévoir chacun d'eux.
4. Si un point flou change le résultat, poser une question. Sinon, choisir le plus simple et le signaler.

Demander avant de :

- ajouter une dépendance ou un service externe ;
- publier, déployer ou envoyer un message réel ;
- supprimer ce qu'on n'a pas créé ;
- modifier une base de données ou un réglage de production ;
- changer une adresse de page déjà en ligne.

## 3. Code

- Faire le changement demandé, sans refonte autour. Signaler les autres problèmes au lieu de les corriger en silence.
- Un composant ou une règle utilisé deux fois pour la même raison sort de sa page.
- Une valeur partagée (couleur, prix, horaire, adresse) n'est écrite qu'à un seul endroit.
- Un fichier a un seul sujet. Au-delà de 300 lignes environ, se demander s'il faut le découper.
- Pas de bibliothèque pour ce que quelques lignes font bien. Pour la sécurité, le paiement ou les dates complexes, préférer une solution éprouvée.
- Un commentaire explique pourquoi, pas ce que la ligne fait déjà voir.
- Ne pas contourner un contrôle : ni test désactivé, ni règle affaiblie, ni erreur masquée pour que ça passe.
- Ne pas laisser de code mort, de trace de débogage ni de texte de remplissage.

## 4. Pages et parcours

- Une page d'entrée fait comprendre vite ce qui est proposé, à qui, et comment agir. Le prix, le délai ou le lieu y figurent s'ils comptent dans la décision.
- Une seule action principale par vue. Les autres sont visuellement plus calmes.
- Montrer directement les choix peu nombreux. Pour une longue liste, offrir une recherche ou des filtres.
- Une information nécessaire pour décider n'est jamais cachée : frais, conditions, stock, engagement.
- Le bouton retour fonctionne, et une page partagée par son adresse s'ouvre au bon endroit.
- La page introuvable propose un chemin utile.
- Pas de procédé trompeur : fausse urgence, case précochée, refus plus difficile que l'accord, résiliation cachée.

### Formulaires

- Ne demander que ce qui sert maintenant. Chaque champ a une étiquette visible, pas seulement un texte indicatif.
- Utiliser le bon type de champ et `autocomplete`. Le collage et le gestionnaire de mots de passe fonctionnent.
- Placer l'erreur près du champ, garder la saisie, et dire comment corriger.
- Empêcher le double envoi. Confirmer la réussite et dire ce qui se passe ensuite.
- Une action irréversible demande une confirmation ou, mieux, peut être annulée.

## 5. Apparence

- Couleurs, tailles et espacements viennent des variables du projet. Aucune valeur isolée dans un composant.
- Chaque couleur a un rôle. Celle d'alerte ne sert jamais à décorer.
- La hiérarchie vient d'abord de la taille, de la graisse et de l'espace. Deux polices au plus, sauf choix de la marque.
- Texte courant à 16 px au moins, lignes de 75 caractères au plus.
- La mise en page suit le contenu. Éviter les blocs identiques répétés par habitude et les sections qui redisent la précédente.
- Une image montre quelque chose d'utile. Pas de photo sans rapport. Une image de synthèse qui pourrait passer pour un produit, un lieu ou une personne réels est annoncée.
- Vérifier la licence de chaque image, police, vidéo et icône, et la noter dans le dépôt.
- Aucun défilement horizontal de la page, de 320 à 1920 px. Un tableau large défile dans son propre cadre.

### Mouvement

- Une animation explique un changement, répond à un geste ou porte un moment choisi. Sinon, l'enlever.
- Animer de préférence `transform` et `opacity`. Reprendre les durées et les courbes du projet.
- Le contenu reste lisible si l'animation ne démarre pas.
- Avec `prefers-reduced-motion`, supprimer les déplacements non essentiels.
- Pas de son automatique. Une vidéo ou une animation qui dure plus de 5 secondes peut être arrêtée.

## 6. Écriture

- Phrases courtes, mots courants, un fait par phrase.
- Un titre nomme la chose. Un bouton dit l'action : « Réserver une table », pas « En savoir plus ».
- Un fait plutôt qu'un adjectif : « livré mardi », pas « livraison rapide ».
- Une erreur dit ce qui ne va pas et quoi faire, sans code technique ni reproche.
- Ne jamais inventer un avis, un client, un chiffre, une certification ou une promesse. S'il manque une information, l'écrire clairement : « [prix à confirmer] ».
- Les données d'exemple sont signalées et retirées avant la mise en ligne.
- Ne pas supposer le genre d'une personne.
- Dates, nombres et monnaies suivent les usages du pays visé.

| À éviter | À écrire |
|---|---|
| Une expérience unique | Atelier de poterie, 2 heures, 45 € |
| Oups ! Une erreur est survenue | Le paiement a été refusé. Essayez une autre carte. |
| Valider | Envoyer ma demande |
| Aucun résultat | Aucun article pour « lampe bleue ». Essayez sans la couleur. |

## 7. Accessibilité

Objectif : WCAG 2.2, niveau AA.

- Employer le bon élément HTML : `button` pour agir, `a` pour aller ailleurs. N'ajouter de l'ARIA que si le HTML ne suffit pas.
- Tout fonctionne au clavier, dans un ordre logique, avec un contour de focus visible. Une action par glissement a une autre voie.
- Contraste mesuré sur le fond réel : 4,5 pour le texte, 3 pour le grand texte et les éléments d'interface.
- Une couleur ne porte jamais seule une information.
- `alt` sur chaque image, vide si elle décore. Nom accessible sur chaque bouton à icône. Sous-titres sur les vidéos parlées.
- Un titre `h1` par page, des niveaux de titres sans saut, la langue déclarée dans `html`.
- Cibles de 44 px autant que possible, jamais moins de 24 px.
- La page reste utilisable avec un zoom de 200 %.
- Une fenêtre modale prend le focus, se ferme avec Échap et rend le focus à son point de départ.
- Un changement important est annoncé (`role="status"`, `role="alert"`).

## 8. Vitesse

Objectifs, pour 75 % des visites : plus grand élément affiché (LCP) en 2,5 s, réponse à un geste (INP) en 200 ms, décalage de page (CLS) sous 0,1.

- Images au bon format et à la bonne taille, avec largeur et hauteur déclarées. Charger plus tard celles qui sont hors de l'écran, jamais l'image principale.
- Peu de polices et de graisses. Le texte reste visible pendant leur chargement.
- N'envoyer au navigateur que le code utile à la page.
- Chaque script externe a une raison d'être et ne bloque pas l'affichage.

## 9. Référencement et partage

- Chaque page publique a un `title` et une description propres, une adresse lisible et une adresse canonique.
- Le contenu essentiel est dans le HTML reçu, sans attendre le JavaScript.
- Une adresse qui change redirige vers la nouvelle (301).
- Tenir à jour le plan du site et l'image de partage.
- Les données structurées décrivent uniquement ce qui est visible sur la page.
- Les pages privées et de test ne sont pas indexées. Ce réglage ne les protège pas : il faut aussi un contrôle d'accès.

## 10. Sécurité et données personnelles

- Aucune clé, aucun mot de passe et aucune donnée réelle dans le dépôt, le code envoyé au navigateur, l'adresse d'une page ou les journaux.
- Le serveur vérifie chaque saisie et chaque droit d'accès, à chaque appel. Masquer un bouton ne protège rien.
- Le prix, le stock et le rôle se décident sur le serveur, jamais d'après le navigateur.
- Échapper tout contenu venant d'une personne ou d'un service externe. Utiliser des requêtes préparées pour la base de données.
- HTTPS partout. Cookies de session en `HttpOnly`, `Secure` et `SameSite`. Limiter les essais répétés.
- Connexion et mot de passe oublié ne révèlent pas si une adresse existe.
- Paiement : passer par un prestataire reconnu. Ne jamais stocker un numéro de carte.
- Ne collecter que le nécessaire, dire pourquoi et combien de temps, permettre l'accès et la suppression.
- Là où la loi demande un accord, aucun traceur non essentiel avant. Refuser est aussi simple qu'accepter.
- Mentions légales, confidentialité et conditions de vente : prévoir leur place, faire valider leur texte par une personne compétente.
- Une démonstration non sécurisée le dit à l'écran.

## 11. Selon le type de site

N'appliquer que les lignes utiles.

| Type | À soigner |
|---|---|
| Vitrine | Offre, zone desservie, horaires et contact faciles à trouver. Téléphone et adresse cliquables. |
| Boutique | Prix total et frais avant le paiement. Stock, délai et retours sur la fiche produit. Achat sans compte si possible. |
| Réservation | Disponibilités réelles, fuseau horaire clair, confirmation, modification et annulation. |
| Blog ou média | Auteur, date, mise à jour, sources. Lecture confortable et publicité distincte du contenu. |
| Application web | États vides utiles, enregistrement visible, droits par rôle, reprise après une coupure. |
| Outil interne | Densité et rapidité avant l'effet. Recherche, filtres, export, historique des actions sensibles. |
| Portfolio | Travaux en premier, rôle exact dans chaque projet, accord pour montrer le travail d'un client. |
| Association ou service public | Démarches en langage simple, contact humain, documents accessibles. |

## 12. Avant de dire « terminé »

1. Les vérifications, les tests et la construction du projet passent.
2. L'écran a été regardé à 390 px et à 1440 px, puis contrôlé à 320 px.
3. Les états de la section 2 ont été vus, y compris l'erreur et le vide.
4. Le parcours a été fait en entier, à la souris ou au doigt, puis au clavier.
5. La console ne montre aucune nouvelle erreur.
6. Une correction de bogue est accompagnée d'un test quand le projet en a.
7. La fiche du projet est à jour si une décision durable a changé.

Le compte rendu tient en quelques lignes : ce qui a changé, comment cela a été vérifié, ce qui n'a pas pu l'être et ce qui reste à décider. Ne jamais dire qu'un contrôle est passé sans l'avoir lancé.
