# Application installable et notifications push

## Installable (PWA)
- `manifest.webmanifest` (nom, couleur, icônes 192/512 et « maskable », raccourcis Emploi du temps et Assistant) + service worker existant (coquille hors ligne, jamais d'API en cache).
- **Android / ordinateur (Chrome, Edge)** : menu du navigateur → « Installer l'application ». **iPhone / iPad** : Safari → Partager → « Sur l'écran d'accueil » ; le push n'y fonctionne **qu'une fois l'application installée** (iOS 16.4 ou plus).
- L'installation exige **HTTPS** (ou `localhost`). Avec la démo en ligne (voir [DEMO_EN_LIGNE.md](DEMO_EN_LIGNE.md)) le lien du tunnel est en HTTPS : installation possible sur un téléphone.
- Les icônes sont celles du logo en vigueur : si le Super Administrateur change le logo (voir [IDENTITE_VISUELLE.md](IDENTITE_VISUELLE.md)), l'icône d'installation et celle des notifications suivent.

## Notifications push (Web Push, VAPID)
- **Activation personnelle** : Profil → Notifications → « Activer sur cet appareil » (le navigateur demande l'autorisation). Un bouton « Envoyer un essai » vérifie que tout fonctionne. Limite : 10 appareils par compte.
- **Mêmes notifications que dans l'application**, selon les catégories choisies ; un push part à chaque notification créée (devoir, annonce officielle, planning…).
- **Vie privée** : le message est **chiffré** de bout en bout (aes128gcm) : Google, Mozilla et Apple le transportent sans le lire. Pour les catégories **messages, demandes, sécurité, objets perdus**, seul le **titre** est envoyé (jamais le contenu), car il s'afficherait sur un écran verrouillé.
- **Appareil partagé** : l'abonnement est **oublié par le serveur à la déconnexion** et l'activation n'est pas reprise par le compte suivant ; l'abonnement suit toujours le dernier compte qui l'a demandé.
- **Nettoyage** : un abonnement expiré (réponse 404/410) est supprimé aussitôt ; un appareil qui échoue 5 fois de suite aussi.
- **Clés VAPID** : générées au premier usage et conservées en base (clé privée chiffrée avec `APP_SECRET`), ou imposées par `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`. **Ne les changez pas** après coup sans prévenir : tous les abonnements deviendraient invalides.
- **Protection SSRF** : l'adresse d'abonnement vient du navigateur ; le serveur n'envoie qu'à des services de push connus (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`), en HTTPS, sans identifiants ni port. Une adresse interne ou inconnue est refusée (422).

## Variables
| Variable | Rôle |
|---|---|
| `PUSH_ENABLED` | `false` désactive tout (défaut `true`) |
| `PUSH_CONTACT` | adresse de contact transmise aux services de push (obligatoire par la norme VAPID), ex. `mailto:informatique@votre-universite.ci` — **à renseigner** |
| `PUSH_EXTRA_HOSTS` | réservé aux essais locaux ; **laisser vide** |

## Ce qui est vérifié, et ce qui ne l'est pas
- **Vérifié** (tests automatiques) : signature VAPID, chiffrement (le test **déchiffre** le message comme un navigateur et lit son contenu), absence de contenu sensible pour les messages, nettoyage des abonnements expirés et des pannes, protection SSRF (13 adresses piégées), appartenance des abonnements, limite d'appareils, désactivation ; dans Chrome : manifest valide, icônes réelles (dimensions lues dans les PNG), enregistrement du service worker, **affichage d'une notification à la réception d'un vrai événement `push`**, liens externes neutralisés (`https://…`, `//…` ramenés à `/`). Deux mutations (filtre SSRF, règle de confidentialité) font échouer les tests.
- **NON vérifié** : **la livraison réelle par les serveurs de Google/Mozilla/Apple.** Chrome « headless » des tests ne peut pas s'abonner (pas d'accès au service de Google) et les tests utilisent un **faux** service de push local. À essayer à la main : ouvrez la démo en ligne sur un vrai téléphone, activez les notifications, appuyez sur « Envoyer un essai ». Aussi non vérifié : le comportement sur iPhone, l'affichage selon les constructeurs Android, les économiseurs de batterie qui retardent les push.
- **Limites** : un push peut arriver avec retard ou jamais (appareil éteint plus de 24 h : durée de vie du message), les notifications ne remplacent pas un canal officiel pour les annonces critiques.
