# Mise en production d’UniConnect

Ce document dit **ce qui est prêt dans le code** et **ce que vous devez fournir ou décider** avant d’ouvrir le site à de vrais utilisateurs. Rien n’y est présenté comme fait s’il ne l’est pas.

## 1. Réglages obligatoires (variables d’environnement, voir `server/.env.example`)

| Variable | Valeur attendue en production | Pourquoi |
|---|---|---|
| `NODE_ENV` | `production` | Cookies « Secure », CSP stricte, pas de mode dev |
| `PUBLIC_URL` | `https://votre-domaine` (en **https**) | Adresse canonique, plan du site, image de partage, liens des e-mails, redirection HTTPS |
| `TRUST_PROXY` | `1` derrière un proxy HTTPS (Caddy, nginx, Fly.io, Render…) | Sans cela, le serveur ne sait pas si la connexion d’origine était sécurisée |
| `FORCE_HTTPS` | (vide) : actif automatiquement si `NODE_ENV=production`, `TRUST_PROXY≥1` et `PUBLIC_URL` en https | Redirection 308 HTTP → HTTPS, HSTS 1 an |
| `APP_SECRET` | 48 caractères aléatoires (`openssl rand -base64 48`) | Chiffre les secrets de double authentification |
| `SMTP_URL`, `MAIL_FROM` | Un vrai service d’envoi | Les codes à 6 chiffres sont envoyés par e-mail ; sans SMTP, personne ne peut confirmer son compte |
| `DATABASE_PATH`, `STORAGE_DIR`, `BACKUP_DIR` | Chemins sur un **volume persistant** | SQLite et les fichiers déposés ne doivent pas disparaître au redémarrage |
| `AI_PROVIDER`, `AI_API_KEY` | Clé Gemini **payante** si l’assistant est ouvert à tous | Le palier gratuit a des plafonds quotidiens |

Ne lancez jamais `seed` en production (le programme refuse). Créez le premier Super Administrateur avec `npm run bootstrap-superadmin -w server`.

## 2. Informations légales à renseigner (Super administration → Paramètres)

Les pages **Confidentialité**, **Conditions** et **Cookies** sont réelles et décrivent le fonctionnement effectif du site (données, durées lues dans la configuration, présence ou non de l’IA). Elles affichent « non renseigné (à compléter par l’établissement) » tant qu’une information n’a pas été saisie : **rien n’est inventé**. À renseigner :

- organisme éditeur, représentant légal, adresse, e-mail et téléphone de contact ;
- **hébergeur** (nom et pays) ;
- e-mail du délégué à la protection des données (facultatif).

Le jeu de démonstration contient l’adresse, l’e-mail et le téléphone publiés sur cerap-inades.org ; le représentant légal et l’hébergeur restent vides.

**À faire valider par un juriste de l’établissement** avant ouverture : ces textes ne sont pas un avis juridique. Ils citent la loi ivoirienne n° 2013-450 du 19 juin 2013 et l’ARTCI ; si des utilisateurs résident dans l’Union européenne, le RGPD peut aussi s’appliquer et la page devra être complétée (base légale de chaque traitement, durée de conservation du compte, transferts hors UE).

## 3. Nom de domaine

À faire de votre côté (je ne peux ni acheter ni configurer un domaine) :

1. Acheter le domaine ; créer l’enregistrement DNS (A/AAAA ou CNAME) vers l’hébergeur.
2. Laisser l’hébergeur émettre le certificat TLS (Let’s Encrypt, automatique chez Caddy, Fly.io, Render…).
3. Renseigner `PUBLIC_URL` avec ce domaine, redémarrer, puis vérifier : `http://domaine` doit répondre 308 vers `https://domaine`.

## 4. Anti-spam

Mis en œuvre : champ piège invisible + délai minimal de saisie (inscription), limitation de débit (20 tentatives / 15 min / IP), code à 6 chiffres envoyé à l’adresse réelle, réponses identiques que le compte existe ou non. **Limite** : cela arrête les robots qui remplissent le formulaire, pas un attaquant qui appelle l’API directement. Si des abus apparaissent, ajouter un CAPTCHA respectueux de la vie privée (Cloudflare Turnstile ou hCaptcha) : il faut **créer un compte chez le fournisseur et fournir une clé** (je ne peux pas la créer), puis brancher la vérification dans `server/src/lib/antispam.ts`.

## 5. Mesure d’audience

Mise en œuvre sans service tiers : compteur de pages vues par jour et par section, enregistré seulement après consentement, sans adresse IP ni identifiant (table `audience_daily`). Consultation : Super administration → Paramètres. Limite assumée : on compte des pages vues, pas des visiteurs uniques. Si l’établissement veut des statistiques plus fines (provenance, durée), il faudra choisir un outil (Matomo auto-hébergé, Plausible…) et mettre à jour la page Cookies.

## 6. Vérifications à relancer avant chaque mise en ligne

```powershell
npm run typecheck
npm test -w server
npm run build
npm run e2e:only
npm run check:prod
npm audit
```

`npm run check:prod` démarre le vrai serveur en mode production et signale toute violation de la politique de sécurité (CSP), tout cookie de session mal protégé et tout en-tête manquant. Les tests e2e tournent en mode « test » (CSP désactivée) : ce script comble ce trou.

## 7. Ce qui n’est pas vérifié

- Le serveur derrière un vrai proxy HTTPS avec un vrai domaine : la redirection est testée par un test automatique (simulation d’un proxy), pas sur Internet.
- L’image Docker n’a pas été construite sur cette machine.
- L’envoi réel d’e-mails et de notifications push, l’assistant avec une clé payante.
- Les navigateurs autres que Chrome, les vrais téléphones, les lecteurs d’écran.
- La charge au-delà de quelques dizaines d’utilisateurs simultanés (SQLite sur un seul processus).

## Appels voix et vidéo (messagerie)

Les appels 1 à 1 utilisent WebRTC : le serveur ne relaie que la signalisation (Socket.IO), le son et l'image vont de poste à poste.

| Variable | Rôle | Défaut |
|---|---|---|
| `CALLS_ENABLED` | Active ou coupe les appels | `true` |
| `CALL_STUN_URLS` | Serveurs STUN, séparés par des virgules. Vide = aucun (appels seulement sur le même réseau) | `stun:stun.l.google.com:19302` |
| `CALL_TURN_URLS`, `CALL_TURN_USERNAME`, `CALL_TURN_CREDENTIAL` | Serveur relais TURN (coturn ou service loué) | vide |
| `CALL_RING_SECONDS` | Durée de la sonnerie avant « appel manqué » | `45` |

Limites à connaître :
- **Sans TURN**, une partie des appels échoue derrière certains pare-feu ou réseaux mobiles (de l'ordre de 10 à 20 % des cas). Aucun relais n'est fourni : il faut en déployer ou en louer un.
- **Confidentialité** : avec le STUN par défaut (Google), ce service voit l'adresse IP des deux participants. Indiquez votre propre STUN, ou vide pour l'éviter, et mentionnez-le dans la politique de confidentialité.
- **HTTPS obligatoire** (sauf `localhost`) : les navigateurs refusent le micro et la caméra sur une page non sécurisée.
- Appels **1 à 1 uniquement** (pas d'appel de groupe). L'état des appels est en mémoire : un redémarrage du serveur les coupe.
- Les appels ne sont **pas enregistrés**. Seule une trace (« Appel vocal · 3 min 05 s », « manqué », « refusé ») est ajoutée à la conversation.

## Sauvegardes automatiques et copie externe

Le serveur sauvegarde la base toutes les `BACKUP_EVERY_HOURS` heures (24 par défaut, 0 = désactivé). Définissez `BACKUP_COPY_DIR` vers **un autre disque ou un dossier synchronisé** : sans cela, la perte du disque du serveur emporte aussi les sauvegardes. La copie est vérifiée par empreinte SHA-256 ; un échec est enregistré sans bloquer la sauvegarde locale.
