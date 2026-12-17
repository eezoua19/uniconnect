# Mettre UniConnect en ligne gratuitement (Render + Supabase)

Coût : **0 €**, sans carte bancaire. Deux comptes à créer, tous deux avec votre compte GitHub.

```
navigateur ──https──▶ Render (offre gratuite) : interface + API + messagerie en direct + appels
                          │  copie de la base toutes les 2 min (si elle a changé) et à l'arrêt
                          │  copie de chaque fichier envoyé (photos, statuts, documents)
                          ▼
                     Supabase Storage (1 Go gratuit) : compartiment privé « uniconnect »
```

## Pourquoi cette solution

- **Render** fait tourner le serveur Node tel quel (image Docker du dépôt) : la messagerie en direct (Socket.IO), les appels et les tâches planifiées fonctionnent comme sur votre PC.
- Le disque de l'offre gratuite de Render **s'efface à chaque redémarrage** (mise en veille, nouveau déploiement). Le serveur garde donc une copie de la base SQLite et des fichiers dans **Supabase Storage**, et la recharge au démarrage (`server/src/lib/cloud.ts`).
- **Vercel / Cloudflare** ne conviennent pas sans réécrire le serveur : environ 1 000 accès à la base sont écrits pour un fichier SQLite local, qui n'existe pas dans des fonctions sans état.

## 1. Supabase : le stockage (5 minutes)

1. Allez sur **supabase.com** → **Start your project** → **Continue with GitHub**.
2. **New project** : nom `uniconnect`, un mot de passe de base de données (cliquez sur *Generate a password*, il ne sert pas ici), région **Central EU (Frankfurt)**, offre **Free** → **Create new project**. Attendez 1 à 2 minutes.
3. Menu de gauche **Storage** → **New bucket** : nom `uniconnect`, laissez **Public bucket désactivé** (privé) → **Create**.
4. Toujours dans **Storage**, ouvrez **S3** (ou *Settings → S3 Connection*) :
   - copiez l'**Endpoint** (`https://<projet>.storage.supabase.co/storage/v1/s3`) et la **Region** (ex. `eu-central-1`) ;
   - **New access key** → description `render` → copiez l'**Access key ID** et le **Secret access key**. Le secret ne s'affiche **qu'une fois** : collez-le tout de suite dans un endroit sûr.

## 2. Render : le serveur (10 minutes)

> La PR qui ajoute `render.yaml` doit d'abord être fusionnée dans `main`.

1. Allez sur **render.com** → **Get Started** → **GitHub**.
2. **New +** → **Blueprint** → connectez GitHub et choisissez le dépôt `uniconnect` (si le dépôt n'apparaît pas : *Configure GitHub App* et autorisez-le ; il faut être administrateur du dépôt, sinon demandez au propriétaire).
3. Render lit `render.yaml` et demande les valeurs secrètes :

   | Variable | Valeur |
   |---|---|
   | `S3_ENDPOINT` | l'Endpoint copié chez Supabase |
   | `S3_REGION` | la Region copiée chez Supabase |
   | `S3_BUCKET` | `uniconnect` |
   | `S3_ACCESS_KEY_ID` | l'Access key ID |
   | `S3_SECRET_ACCESS_KEY` | le Secret access key |
   | `FIRST_BOOT_DEMO_PASSWORD` | un mot de passe pour les comptes de démonstration (10 caractères minimum, majuscules, minuscules et chiffres, **pas** `UniConnect2026!`) |

4. **Apply**. La première construction prend environ 5 minutes. Le journal doit afficher `[cloud] aucune copie distante : premier démarrage`, puis le jeu de démonstration, puis `UniConnect — API et temps réel`.
5. Ouvrez l'adresse `https://uniconnect-xxxx.onrender.com` affichée en haut de la page du service. Connectez-vous avec `etudiant13@demo.uniconnect.ci` et le mot de passe choisi à l'étape 3.

**Si le Blueprint n'est pas possible** (dépôt dont vous n'êtes pas administrateur) : **New +** → **Web Service** → **Public Git Repository** → `https://github.com/eezoua19/uniconnect` ; *Language* : **Docker** ; *Region* : **Frankfurt** ; *Instance type* : **Free** ; ajoutez à la main les variables ci-dessus et celles de `render.yaml` (`PORT=4000`, `TRUST_PROXY=1`, `BACKUP_EVERY_HOURS=0`, `ALLOW_REGISTRATION=true`, `REQUIRE_EMAIL_VERIFICATION=true`, `SMTP_URL=json`, et `APP_SECRET` = 48 caractères aléatoires, à ne plus jamais changer). Avec ce mode, chaque mise à jour se déploie avec le bouton **Manual Deploy**.

## 3. Éviter la mise en veille (facultatif, 3 minutes)

Sans visite pendant 15 minutes, Render endort le service ; la visite suivante attend environ une minute. Pour l'éviter :

1. **cron-job.org** → créez un compte gratuit → **Create cronjob**.
2. URL : `https://uniconnect-xxxx.onrender.com/api/health`, toutes les **10 minutes** → **Create**.

Un service éveillé en permanence consomme environ 744 h par mois : c'est sous les 750 h gratuites, **à condition de n'avoir qu'un seul service gratuit** sur le compte Render.

## 4. E-mails : le code de confirmation à l'inscription (10 minutes, gratuit)

À l'inscription, l'étudiant reçoit un **code à 6 chiffres** par e-mail et le saisit pour activer son compte (même chose pour « mot de passe oublié »). Il faut un service d'envoi : **Brevo**, gratuit sans carte bancaire (300 e-mails par jour).

1. Créez un compte sur **brevo.com** (bouton *Sign up free*) et confirmez votre adresse.
2. **Expéditeur** : menu de votre compte (en haut à droite) → **Senders, Domains & Dedicated IPs** → **Senders** → **Add a sender**. Nom : `UniConnect` ; e-mail : votre adresse (Gmail par exemple). Brevo envoie un e-mail de validation : cliquez le lien.
3. **Clé API** : même menu → **SMTP & API** → onglet **API Keys** → **Generate a new API key**, nom `uniconnect-render`. Copiez la clé (elle commence par `xkeysib-`) : elle ne s'affiche qu'une fois.
4. **Render** → service *uniconnect* → **Environment** → **Add Environment Variable** :
   - `BREVO_API_KEY` = la clé copiée ;
   - `MAIL_FROM` = `UniConnect <votre.adresse@gmail.com>` (exactement l'adresse validée à l'étape 2).

   **Save, rebuild, and deploy**. Après le redémarrage, les inscriptions s'ouvrent toutes seules.
5. **Essai** : créez un compte sur le site avec une de vos adresses. Le code arrive en moins d'une minute (regardez aussi dans **Spam** / **Promotions**). En cas de problème, *Administration → onglet E-mails* affiche l'erreur renvoyée par Brevo.

Erreurs courantes :
- `Brevo 401 : … unrecognised IP address` : Brevo bloque les adresses IP inconnues. Menu du compte → **Security** → **Authorised IPs** → désactivez le blocage (les serveurs gratuits de Render changent d'adresse).
- `Brevo 400 : … sender … not valid` : `MAIL_FROM` ne correspond pas à un expéditeur validé (étape 2).
- Un compte Brevo neuf peut être examiné par Brevo avant ses premiers envois : si rien ne part, vérifiez vos e-mails de Brevo.

Sans clé (ou pour couper les e-mails) : supprimez `BREVO_API_KEY`. Les inscriptions se ferment alors d'elles-mêmes ; un administrateur peut toujours créer des comptes.

## Limites à connaître

- **Arrêt brutal** (plantage, coupure chez Render) : l'activité depuis la dernière copie est perdue (au plus `CLOUD_SYNC_SECONDS`, 2 minutes par défaut). Un arrêt normal (veille, redéploiement) fait toujours une dernière copie.
- **Pendant un déploiement**, l'ancienne et la nouvelle version tournent ensemble environ une minute : ce qui est écrit à ce moment-là sur l'ancienne peut être perdu. Déployez quand personne n'utilise le site.
- **Une seule instance** : ne lancez jamais un autre serveur (votre PC par exemple) avec les mêmes variables `S3_*`. Les deux écraseraient la copie l'un de l'autre.
- **Historique** : en plus de la copie courante (`base/uniconnect.db.gz`), le compartiment garde une copie par jour de la semaine (`base/jour-1` à `jour-7`). Pour revenir en arrière : téléchargez-en une depuis Supabase, renommez-la `uniconnect.db.gz`, remplacez la copie courante **service Render suspendu**, puis relancez-le.
- **Supabase met en pause** un projet gratuit inactif pendant une semaine. Le serveur, s'il est éveillé, écrit au moins une copie par jour, ce qui devrait suffire. Si un e-mail de Supabase annonce une pause, ouvrez le projet dans le tableau de bord.
- **E-mails** : Render gratuit bloque les ports SMTP (25, 465, 587) ; les e-mails passent donc par l'API HTTPS de Brevo (section 4). Tant que `BREVO_API_KEY` est vide, aucun e-mail ne part et **les inscriptions restent fermées** (sinon le code n'arriverait jamais). Brevo gratuit : 300 e-mails par jour.
- **Ressources** : l'instance gratuite est petite (processeur partagé, mémoire limitée). Elle suffit pour une démonstration et une classe, pas pour toute l'université.
- **Assistant IA** : ajoutez `AI_PROVIDER=gemini` et `AI_API_KEY=…` dans *Environment* sur Render si vous voulez Uni (voir [IA.md](IA.md)).

## Variables propres à ce mode

| Variable | Rôle |
|---|---|
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | toutes nécessaires pour activer la copie distante ; vides = désactivée (disque local seul) |
| `S3_REGION` | région du compartiment (`auto` par défaut, pour Cloudflare R2) |
| `BREVO_API_KEY`, `MAIL_FROM` | envoi des e-mails par Brevo (section 4) ; vides = aucun e-mail, inscriptions fermées |
| `CLOUD_SYNC_SECONDS` | fréquence de la copie de la base (120 par défaut, 15 minimum) |
| `FIRST_BOOT_DEMO_PASSWORD` | si aucune copie distante n'existe, base créée avec le jeu de démonstration et ce mot de passe ; vide = base vide |
| `RENDER_EXTERNAL_URL` | fournie par Render ; sert d'adresse publique si `PUBLIC_URL` est vide |

Sécurité : si le stockage est configuré mais injoignable (mauvaise clé, compartiment mal nommé, panne), le serveur **refuse de démarrer**. Il ne repart jamais d'une base vide qui écraserait ensuite la bonne copie.
