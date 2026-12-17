# Guide de déploiement

> **Statut honnête** : UniConnect a été développé et vérifié **en local** (Windows, Node 26). **Aucun déploiement sur un serveur réel n'a été réalisé.** Les fichiers de configuration ci-dessous (systemd, Caddy, nginx, Docker) sont des **modèles non testés ici** : validez-les sur un environnement de recette avant la mise en production.
> Ce qui a été éprouvé : le mode `NODE_ENV=production` (CSP stricte, cookies, en-têtes), le serveur unique qui sert l'API + le temps réel + l'interface compilée, les sauvegardes/restaurations, la limitation de débit.

## 1. Ce dont l'application a besoin

| Besoin | Détail |
|---|---|
| Processus **persistant** | Node.js ≥ 24 ; un seul processus (API + Socket.IO + planificateur interne) |
| **WebSocket** | `/socket.io` doit traverser le proxy (en-têtes `Upgrade`/`Connection`) |
| **Disque persistant** | base SQLite (`DATABASE_PATH`), fichiers téléversés (`STORAGE_DIR`), sauvegardes (`BACKUP_DIR`) |
| Tâches planifiées | exécutées **dans** le processus (publications différées, rappels, escalades, e-mails, purge) : aucun cron applicatif à créer ; seule la **sauvegarde** est à planifier |
| HTTPS | assuré par un reverse proxy (l'application ne gère pas TLS) |
| E-mail (optionnel) | serveur SMTP (`SMTP_URL`) |
| IA (optionnelle) | clé d'un fournisseur (`AI_API_KEY`) |

### Compatibilité des hébergeurs

| Type d'hébergement | Verdict | Pourquoi |
|---|---|---|
| **VPS** (OVH, Hetzner, DigitalOcean, Scaleway…) | ✅ recommandé | processus persistant, disque, WebSocket, contrôle total |
| **Conteneur** avec volume persistant (Docker sur VPS, Fly.io, Railway, Render « disk ») | ✅ possible | exige un **volume** monté sur `data/`, `storage/`, `backups/` |
| **Render gratuit** + Supabase Storage (sans disque permanent) | ✅ gratuit, pour une démo | copie distante de la base et des fichiers, rechargée au démarrage ; mise en veille après 15 min sans visite : voir [HEBERGEMENT_GRATUIT.md](HEBERGEMENT_GRATUIT.md) |
| **Vercel / Netlify / Cloudflare Pages** (fonctions sans état) | ❌ **inadapté pour le backend** | pas de processus persistant, pas de WebSocket durable, pas de disque pour SQLite ni pour les fichiers, pas de planificateur interne. Héberger seulement l'interface statique y serait possible mais impose un domaine distinct pour l'API (cookies inter-sites, CSRF, CORS) : **non recommandé et non pris en charge ici**. |
| Hébergement mutualisé PHP | ❌ | pas de Node persistant |

## 2. Procédure type (VPS Ubuntu — non testée ici)

```bash
# 1. Prérequis : Node.js 24 (nvm ou dépôt NodeSource), git, un utilisateur dédié
sudo useradd -r -m -d /opt/uniconnect uniconnect
sudo mkdir -p /var/lib/uniconnect/files /var/backups/uniconnect && sudo chown -R uniconnect: /var/lib/uniconnect /var/backups/uniconnect

# 2. Code et dépendances
sudo -u uniconnect git clone <votre-depot> /opt/uniconnect && cd /opt/uniconnect
sudo -u uniconnect npm ci
sudo -u uniconnect npm run build          # compile l'interface dans web/dist

# 3. Configuration : copiez server/.env.example en server/.env et renseignez au minimum :
#    NODE_ENV=production   PUBLIC_URL=https://uniconnect.universite.ci   TRUST_PROXY=1
#    DATABASE_PATH=/var/lib/uniconnect/uniconnect.db   STORAGE_DIR=/var/lib/uniconnect/files   BACKUP_DIR=/var/backups/uniconnect
#    APP_SECRET=$(openssl rand -base64 48)   ← OBLIGATOIRE : le serveur refuse de démarrer en production sans lui (chiffre les secrets MFA)
#    (+ SMTP_URL, AI_*, MFA_REQUIRED_ROLES… selon vos besoins)  — chmod 600 server/.env

# 4. Base et premier Super Administrateur (JAMAIS le jeu de démonstration en production)
sudo -u uniconnect npm run migrate -w server
sudo -u uniconnect npm run bootstrap:superadmin -w server -- --email vous@universite.ci --name "Prénom Nom"
#    → connectez-vous IMMÉDIATEMENT et activez la MFA (voir SECURITE.md §3, point 7bis)
```

### Service systemd (modèle)

```ini
# /etc/systemd/system/uniconnect.service
[Unit]
Description=UniConnect
After=network.target

[Service]
User=uniconnect
WorkingDirectory=/opt/uniconnect/server
EnvironmentFile=/opt/uniconnect/server/.env
ExecStart=/usr/bin/node src/index.ts
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/uniconnect /var/backups/uniconnect

[Install]
WantedBy=multi-user.target
```

`sudo systemctl enable --now uniconnect` · journaux : `journalctl -u uniconnect -f`.

### Reverse proxy HTTPS

**Caddy** (le plus simple : certificat Let's Encrypt automatique, WebSocket et compression gérés) :

```
uniconnect.universite.ci {
    encode zstd gzip
    reverse_proxy 127.0.0.1:4000
}
```

**nginx** (modèle) :

```nginx
server {
  listen 443 ssl http2;
  server_name uniconnect.universite.ci;
  # ssl_certificate … ssl_certificate_key …   (Let's Encrypt / certbot)
  client_max_body_size 20m;                  # ≥ MAX_UPLOAD_MB
  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;      # écrase toute valeur fournie par le client
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;             # WebSocket (Socket.IO)
    proxy_set_header Connection $connection_upgrade;    # map $http_upgrade $connection_upgrade { default upgrade; '' close; }
    proxy_read_timeout 75s;
  }
}
```

⚠ **`TRUST_PROXY=1` uniquement derrière ce proxy**, et le proxy doit **écraser** `X-Forwarded-For` (comme ci-dessus). Sinon un client peut falsifier son adresse IP.

### Docker (modèle non testé ici : Docker Desktop n'était pas démarré)

```bash
cp server/.env.example .env      # puis éditez (NODE_ENV=production, PUBLIC_URL, TRUST_PROXY=1…)
docker compose up -d --build
docker compose exec -it uniconnect node server/src/cli/bootstrap-superadmin.ts --email vous@universite.ci --name "Prénom Nom"
```

Les volumes `uc-data`, `uc-files`, `uc-backups` conservent base, fichiers et sauvegardes. Placez un reverse proxy HTTPS devant le port 4000.

## 3. Liste de contrôle avant ouverture

- [ ] `NODE_ENV=production`, `PUBLIC_URL` en `https://` exact, `TRUST_PROXY=1` derrière un proxy
- [ ] `APP_SECRET` défini (≥ 32 caractères aléatoires), **sauvegardé séparément de la base** : sans lui, les secrets MFA ne sont plus lisibles et les administrateurs doivent se réenrôler
- [ ] Si l'assistant IA est activé : `npm run ai:check -w server` réussi, et [docs/IA.md](IA.md) lu (confidentialité)
- [ ] `server/.env` en `chmod 600`, **absent** du dépôt (`.gitignore` le couvre)
- [ ] Aucun compte de démonstration (`@demo.uniconnect.ci`) : ne jamais lancer `npm run seed` en production
- [ ] Super Administrateur créé, **MFA activée**, mot de passe fort
- [ ] Sauvegarde planifiée **et copie hors du serveur** ; **une restauration testée** (voir [MAINTENANCE.md](MAINTENANCE.md))
- [ ] SMTP configuré et testé : **indispensable en production** (confirmation d'inscription et réinitialisation de mot de passe). Sans SMTP, personne ne peut s'inscrire ; en dépannage, un administrateur peut activer un compte « en attente » depuis l'administration, ou `REQUIRE_EMAIL_VERIFICATION=false`
- [ ] Coordonnées du campus saisies dans UniMap par l'administration (rien n'est inventé)
- [ ] Organisation académique saisie (facultés, filières, niveaux, groupes, matières, salles, année courante)
- [ ] Pare-feu : seuls 80/443 (et SSH restreint) ouverts ; le port 4000 n'écoute que sur `127.0.0.1` derrière le proxy
- [ ] `npm audit` examiné ; mises à jour de sécurité de l'OS appliquées
- [ ] Déclaration/information RGPD-type effectuées auprès de l'autorité compétente (voir [SECURITE.md](SECURITE.md) §2)
- [ ] Vérifier dans **Chrome/Edge réels** l'enregistrement du service worker (UniOffline) et le mode hors ligne

## 4. Vérifications après déploiement

```bash
curl -s https://uniconnect.universite.ci/api/health                       # {"ok":true,…}
curl -sI https://uniconnect.universite.ci/ | grep -iE "content-security-policy|strict-transport|x-content-type"
```

Puis dans un navigateur : connexion, messagerie en direct entre deux comptes (WebSocket), téléversement d'un PDF, réinitialisation de mot de passe (e-mail reçu), déconnexion.

## 5. Limites de dimensionnement

Une instance, SQLite, mémoire de présence en RAM : adapté à un établissement de quelques milliers d'utilisateurs actifs. Mesures de référence (poste de développement) : ≈ 225 requêtes/s soutenues sur le tableau de bord, 100 écritures de messages concurrentes en ≈ 0,3 s. Au-delà, voir la trajectoire PostgreSQL + Redis dans [ARCHITECTURE.md](ARCHITECTURE.md) §6.
