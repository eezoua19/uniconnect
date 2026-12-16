# Logo d'UniConnect

## Logo d'origine : « le U qui relie »
Choisi le 16/12/2026 parmi trois propositions. Un **U bleu marial** (`#4C8DF6`) sur fond **bleu nuit** (`#041F48`), couleurs de l'UJA, dont les deux extrémités sont deux étudiants (points blancs) reliés par un lien en pointillés : UniConnect relie les étudiants du campus. Source vectorielle : `web/public/icons/icon.svg` ; les PNG (`icon-192`, `icon-512`, `maskable-512` avec marge de sécurité, `apple-touch-icon`) et l'image de partage `og-image.png` en sont tirés. Wordmark : « Uni » en marine (blanc sur fond sombre) et « Connect » en bleu marial, Manrope ExtraBold.

# Changer le logo (Super Administrateur)

**Super administration → Identité visuelle** : choisissez une image (PNG, JPEG ou WebP, 512 × 512 px ou plus de préférence), vérifiez l'aperçu, choisissez la couleur de fond de l'icône d'installation, « Appliquer ce logo partout ». Votre **mot de passe est redemandé** et le changement est inscrit au **journal d'audit** (`brand.logo_changed`, gravité « warning »). « Revenir au logo d'origine » rétablit le motif de départ (`brand.logo_reset`).

## Où le logo change
Barre latérale · écran de connexion et d'inscription · écran de chargement · carte étudiante · **onglet du navigateur** (favicon) · **icône d'écran d'accueil iOS** · **icônes d'installation de l'application** (manifest) · **icône des notifications push**. Toutes ces images viennent des mêmes adresses `/icons/icon-192.png`, `icon-512.png`, `maskable-512.png`, `apple-touch-icon.png`, servies avec le logo personnalisé quand il existe (sinon les fichiers d'origine) ; elles sont **revalidées à chaque chargement** (`ETag`), le changement est donc immédiat. Les personnes déjà connectées le voient en rechargeant la page, ou au plus tard dans la minute et au retour sur l'onglet.

## Comment c'est fabriqué, et protégé
- Le **navigateur du Super Administrateur** recadre l'image sans la déformer et fabrique trois PNG carrés : 512 px, 192 px et une version « maskable » (logo réduit à 62 % sur fond uni, pour que les téléphones puissent l'arrondir sans le couper).
- Le **serveur ne fait confiance à rien** : signature PNG, premier bloc `IHDR`, **dimensions exactes**, fin de fichier, **taille maximale** (250 ko pour le 512, 80 ko pour le 192). SVG, JPEG, HTML, texte et PNG tronqués sont refusés (422) ; rien n'est enregistré en cas d'erreur. Les octets ne sont servis qu'en `image/png` avec `X-Content-Type-Options: nosniff` : aucun script ne peut passer par là.
- Réservé au rôle **superadmin** (un administrateur reçoit 403), mot de passe récent exigé (428 sinon).

## Vérifié / non vérifié
- **Vérifié** : 12 tests serveur (accès, validation, diffusion, revalidation 304, remplacement, réinitialisation, audit ; trois mutations détectées) ; test Chrome complet : upload d'une image **rouge non carrée** → le pixel central des icônes servies est rouge pour un **autre compte**, pour un visiteur **non connecté** et dans les icônes du **manifest**, favicon mis à jour, carte étudiante, puis retour à l'original.
- **Non vérifié** : le rendu sur de vrais téléphones (une application **déjà installée** garde souvent l'ancienne icône jusqu'à sa réinstallation : limite des systèmes, pas de l'application) ; le rendu de logos très détaillés ou très clairs sur fond clair ; les e-mails (ils sont en texte, sans logo) ; l'**impression** de la carte étudiante et les documents exportés (aucun ne contient le logo).
- **Limite** : le **nom** de l'application (« UniConnect ») n'est pas modifiable depuis l'interface.

## Curseur

Sur ordinateur (souris), la flèche est bleu nuit, la main sur les éléments cliquables est blanche avec un point bleu marial (`web/public/cursors/`). Un anneau bleu marial suit la souris, grossit sur ce qui se clique et lance une onde au clic (`CursorFx.tsx`). Désactivé sur écran tactile et quand les animations sont réduites (réglage de l'appli ou du système).
