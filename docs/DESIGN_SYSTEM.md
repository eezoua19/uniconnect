# Design system d'UniConnect

Ce document décrit le système de design **tel qu'il existe dans le code** (`web/src/design/`). Il ne présente aucun élément qui ne soit pas implémenté. Direction : éditorial sobre × institutionnel contemporain ; chaque couleur a un rôle, aucune n'est décorative.

## Fichiers

| Fichier | Contenu |
|---|---|
| `tokens.css` | Variables : typographie, palette, rôles sémantiques clair/sombre, rayons, ombres, espacements, durées |
| `base.css` | Réinitialisation, titres, liens, focus visible, lien d'évitement, `.sr-only` |
| `components.css` | Boutons, champs, cartes, badges, onglets, alertes, tableaux, modales, toasts, squelettes, états vides, progression |
| `shell.css` | Coque (barre latérale, barre haute), authentification, pages publiques et légales, bandeau de consentement, assistant et mascotte |
| `modules.css` | Éléments propres aux modules (tuiles de chiffres, planning, messagerie, présences…) |

## Principes

1. **Une seule couleur d'accent** (teal) pour l'action et l'état actif ; le marine sert aux surfaces de marque et au texte.
2. **Le texte ne descend jamais sous 12 px** et les cibles tactiles ne font jamais moins de 24 px (contrôlé par `npm run audit:site`).
3. **Contrastes WCAG AA** vérifiés : `node scripts/check-contrast.mjs` (18 paires) et axe-core en clair et en sombre sur les écrans principaux.
4. **Mouvement utile uniquement** : transitions de 120 à 320 ms, aucune animation en boucle décorative, tout est neutralisé par `prefers-reduced-motion`.
5. **Pas de donnée inventée** : les chiffres affichés viennent de l'API ; les données de démonstration sont signalées « [Démo] ».

## Couleurs

| Rôle | Jeton | Valeur |
|---|---|---|
| Surface de marque, barre latérale | `--navy-900` / `--navy-950` | `#0B1A2B` / `#070F1A` |
| Fond de page (clair) | `--bg` = `--paper-100` | `#F6F4EE` |
| Carte | `--surface` | `#FFFFFF` (clair), `--navy-900` (sombre) |
| Texte / texte secondaire / discret | `--text`, `--text-muted`, `--text-faint` | `#0B1A2B`, `#4B4F57`, `#626872` |
| Accent (boutons principaux, lien, état actif) | `--accent-700` (bouton), `--accent-600` (lien), `--accent-500` | `#0F6B63`, `#14847A`, `#1C9D90` |
| Succès | `--success-700` sur `--success-100` | `#1E7A52` sur `#E5F6EC` |
| Avertissement | `--warning-700` sur `--warning-100` | `#8F520A` sur `#FBF0DD` |
| Erreur | `--danger-700` sur `--danger-100` | `#93201A` sur `#FBEAE7` |
| Information | `--accent-800` sur `--accent-50` | `#0A4B45` sur `#F0F9F7` |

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

## Ce qui n'est PAS fait (à ne pas présenter comme acquis)

- Pas de catalogue visuel (Storybook ou page de démonstration des composants) : ce document en tient lieu.
- Les pages de gestion et de détail n'ont pas toutes été retravaillées visuellement ; leur cohérence repose sur les composants ci-dessus.
- Composants externes : la recherche dans 21st.dev (connecteur disponible, 2 récupérations de code par jour en offre gratuite) a montré que ses composants reposent sur Tailwind, shadcn et framer-motion, absents du projet, et que plusieurs affichent des tendances inventées ; **aucun n'a été intégré**. Les composants existants ont été conservés et corrigés.
