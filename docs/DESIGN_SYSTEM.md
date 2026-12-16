# Design system d'UniConnect

Ce document décrit le système de design **tel qu'il existe dans le code** (`web/src/design/`). Il ne présente aucun élément qui ne soit pas implémenté. Direction (16/12/2026) : **couleurs de l'Université Jésuite d'Abidjan, bleu marial et blanc**, style énergique mais sobre : beaucoup de blanc, un seul bleu fort pour ce qui compte, de très gros titres. Chaque couleur a un rôle, aucune n'est décorative.

## Fichiers

| Fichier | Contenu |
|---|---|
| `tokens.css` | Variables : typographie, palette, rôles sémantiques clair/sombre, rayons, ombres, espacements, durées |
| `base.css` | Réinitialisation, titres, liens, focus visible, lien d'évitement, `.sr-only` |
| `components.css` | Boutons, champs, cartes, badges, onglets, alertes, tableaux, modales, toasts, squelettes, états vides, progression |
| `shell.css` | Coque (barre latérale, barre haute), authentification, pages publiques et légales, bandeau de consentement, assistant et mascotte |
| `modules.css` | Éléments propres aux modules (tuiles de chiffres, planning, messagerie, présences…) |

## Principes

1. **Une seule couleur d'accent** (bleu marial) pour l'action et l'état actif ; le bleu nuit sert au texte et aux surfaces de marque. Menu latéral blanc, libellés en casse normale (pas de majuscules).
2. **Le texte ne descend jamais sous 12 px** et les cibles tactiles ne font jamais moins de 24 px (contrôlé par `npm run audit:site`).
3. **Contrastes WCAG AA** vérifiés : `node scripts/check-contrast.mjs` (18 paires) et axe-core en clair et en sombre sur les écrans principaux.
4. **Mouvement utile uniquement** : transitions de 120 à 320 ms, aucune animation en boucle décorative, tout est neutralisé par `prefers-reduced-motion`.
5. **Pas de donnée inventée** : les chiffres affichés viennent de l'API ; les données de démonstration sont signalées « [Démo] ».

## Couleurs

| Rôle | Jeton | Valeur |
|---|---|---|
| Bleu nuit (texte, surfaces de marque) | `--navy-900` / `--navy-950` | `#041F48` (barre du site cerap-inades.org) / `#020F24` |
| Fond de page (clair) | `--bg` = `--paper-100` | `#F5F8FD` (blanc bleuté) |
| Carte, menu latéral | `--surface` | `#FFFFFF` (clair), `--navy-900` (sombre) |
| Texte / texte secondaire / discret | `--text`, `--text-muted`, `--text-faint` | `#041F48`, `#46546C`, `#5B6880` |
| Bleu marial (boutons, lien, état actif) | `--accent-700` (bouton), `--accent-600`, `--accent-500` (lien en sombre) | `#1A52B8`, `#1F5FD1`, `#5B9BFF` |
| Succès | `--success-700` sur `--success-100` | `#1E7A52` sur `#E5F6EC` |
| Avertissement | `--warning-700` sur `--warning-100` | `#8F520A` sur `#FBF0DD` |
| Erreur | `--danger-700` sur `--danger-100` | `#93201A` sur `#FBEAE7` |
| Information | `--accent-800` sur `--accent-50` | `#12408F` sur `#F1F6FE` |

Code exact du bleu marial de l'UJA non publié : teinte choisie par défaut, à ajuster si la charte officielle est fournie.

## Accueil étudiant

« Salut Prénom ! » en très gros ; bloc bleu **« En ce moment »** (créneau en cours, barre d'avancement, temps restant, créneau suivant) ; **« Ma semaine »** : une barre par jour, une seule couleur, la durée écrite au-dessus, étiquette « Examen » sous les jours concernés, jour courant en bleu plein, jours passés atténués ; **« Examens à venir »** en liste. Seules animations : les barres montent une fois, la barre d'avancement se remplit (neutralisées par « réduire les animations »).

Le thème sombre redéfinit les rôles (`--bg`, `--surface`, `--text*`, `--border*`, fonds d'état) ; il suit la préférence du système et peut être forcé par l'utilisateur (`data-theme`).

## Typographie

- Titres : **Manrope** (variable), graisses 700 à 800, interlignage serré, `text-wrap: balance`.
- Texte : **Inter** (variable), 15 px (`--fs-body`) ; petit texte 13 px (`--fs-small`).
- Chiffres, heures, codes : **IBM Plex Mono**.
- Échelle : H1 40 px, H2 30 px, H3 22 px, H4 17 px. Les polices sont embarquées (aucun appel à un service de polices tiers).

## Espacements, rayons, ombres

- Espacements : 4, 8, 12, 16, 20, 24, 32, 40, 48 px (`--space-1` à `--space-12`).
- Rayons : 6 px (petits éléments), 10 px (champs, boutons), 16 px (cartes, modales).
- Ombres : trois niveaux faibles (`--shadow-1` à `--shadow-3`) ; une carte au repos n'a pas d'ombre, seulement une bordure.

## Composants (classes et composants React)

| Composant | Où | États couverts |
|---|---|---|
| Bouton `Button` (`primary`, `secondary`, `ghost`, `danger`, tailles `sm`/`md`/`lg`, icône) | `components/ui.tsx` | survol, appui, focus, désactivé, **chargement** |
| Champ `TextField` / `Field` (libellé lié, aide, erreur annoncée) | `components/ui.tsx` | survol, focus, erreur (`aria-invalid`), désactivé |
| Carte `.card` ; tuile de chiffre `.stat-tile` (même hauteur, cliquable) | `components.css`, `modules.css` | survol, focus |
| Badge `Badge` (`success`, `warning`, `danger`, `accent`, `official`, point) | `ui.tsx` | — |
| Onglets `Tabs` | `ui.tsx` | actif, focus |
| Modale `Modal` (piège de focus, Échap, retour du focus) | `ui.tsx` | — |
| Notifications `useToast` (3 types, annoncées aux lecteurs d'écran) | `ui.tsx` | — |
| Chargement `Skeleton`, `ListSkeleton` | `ui.tsx` | — |
| État vide `Empty`, erreur `ErrorBox` (avec « Réessayer ») | `ui.tsx` | — |
| Progression `Progress` (`role="progressbar"`) | `ui.tsx` | — |
| Tableaux `table.table`, tableaux légaux `.legal-table` (défilement horizontal accessible) | `components.css`, `shell.css` | — |

## Mouvement (`motion.css`)

Règles : seulement `transform` et `opacity`, 120 à 450 ms, courbes `--ease-out` et `--ease-spring`, aucune boucle sauf les indicateurs d'attente et l'illustration de la page de connexion. Tout est neutralisé par « réduire les animations » du système **ou** par le réglage UniConnect (`html[data-motion="reduce"]`).

| Animation | Où | Rôle |
|---|---|---|
| Entrée de page (glissement 10 px) | toutes les pages internes | repère le changement de page |
| Apparition en cascade (`.stagger`) | tuiles, cartes de cours, cartes « À faire » | hiérarchie de lecture |
| Chiffres qui montent (`CountUp`) | tuiles du tableau de bord | valeurs **réelles**, lecteurs d'écran : valeur finale seulement |
| Indicateur de page active qui glisse | barre latérale | orientation |
| Groupes repliables | barre latérale | densité, choix mémorisé |
| Barre d'accès rapide qui monte | téléphone | navigation au pouce |
| Barre fine de chargement | haut de l'écran, premier chargement seulement | perception de la vitesse |
| Changement de thème en cercle depuis le bouton | bouton thème | retour visuel (navigateurs compatibles, sinon fondu) |
| Barres de progression qui se remplissent, badges qui rebondissent, toasts avec barre de temps restant | partout | retour d'action |
| Illustration animée (3 cartes abstraites, sans donnée) | page de connexion, ordinateur seulement | présentation du produit |

## Réglages d'affichage personnels (`lib/display.ts`, Profil → Affichage)

Thème (automatique, clair, sombre), taille du texte (100, 112,5 ou 125 %), contraste renforcé, animations réduites. Conservés sur l'appareil, appliqués au démarrage (page de connexion comprise).

## Couleur principale de l'établissement

Réglable par le Super Administrateur (Paramètres). Refusée si le texte blanc des boutons passe sous 5:1 ou si la version éclaircie passe sous 4,5:1 sur le fond bleu nuit du thème sombre (mêmes calculs côté serveur et navigateur). Les nuances (700, 800, 600, 500, 100, 50) sont dérivées de la couleur choisie.

## Ce qui n'est PAS fait (à ne pas présenter comme acquis)

- Pas de catalogue visuel (Storybook ou page de démonstration des composants) : ce document en tient lieu.
- Les pages de gestion et de détail n'ont pas toutes été retravaillées visuellement ; leur cohérence repose sur les composants ci-dessus.
- Interface en anglais : non faite (tous les textes sont en français dans le code ; une traduction complète demande un système de traductions et la relecture de plusieurs centaines de phrases).
- Composants externes : la recherche dans 21st.dev (connecteur disponible, 2 récupérations de code par jour en offre gratuite) a montré que ses composants reposent sur Tailwind, shadcn et framer-motion, absents du projet, et que plusieurs affichent des tendances inventées ; **aucun n'a été intégré**. Les composants existants ont été conservés et corrigés.
