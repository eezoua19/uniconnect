# Guide de maintenance

## 1. Sauvegarde

**Ce qu'il faut sauvegarder** : la base (`DATABASE_PATH`) **et** le dossier des fichiers (`STORAGE_DIR`) — les métadonnées sont en base, les contenus sur disque. La commande ci-dessous sauvegarde la base ; copiez aussi `STORAGE_DIR` (rsync, snapshot du volume…).

```bash
npm run backup -w server        # sauvegarde cohérente à chaud, avec empreinte SHA-256 (14 dernières conservées)
```

Planification (cron, tous les jours à 02:00) **+ copie hors du serveur** (sans copie externe, un incident disque emporte aussi les sauvegardes) :

```cron
0 2 * * * cd /opt/uniconnect && npm run backup -w server >> /var/log/uniconnect-backup.log 2>&1 && rclone sync /var/backups/uniconnect remote:uniconnect-backups
```

Le Super Administrateur voit les sauvegardes dans **Super administration → Sécurité** (alerte si la dernière réussite a plus de 48 h) et peut en déclencher une (réauthentification + audit).

## 2. Restauration

Serveur **arrêté** (`sudo systemctl stop uniconnect`) :

```bash
npm run restore -w server -- /var/backups/uniconnect/uniconnect-2026-….db
sudo systemctl start uniconnect
```

La commande refuse un fichier qui n'est pas une base SQLite, corrompu (`PRAGMA integrity_check`) ou dont l'empreinte SHA-256 ne correspond plus à celle enregistrée. Elle **copie l'ancienne base** dans `*.before-restore-<date>` avant de la remplacer, puis rejoue les migrations (une sauvegarde plus ancienne est mise à niveau). Restaurez aussi `STORAGE_DIR` à la même date pour que les fichiers correspondent aux métadonnées.

> **Testez la restauration** sur un autre poste au moins une fois par trimestre : une sauvegarde jamais restaurée n'est qu'une hypothèse. Le cycle sauvegarde → sinistre → restauration est couvert par `test/ops.test.ts`, pas par votre environnement réel.

## 3. Migrations de base de données

- Les fichiers `server/migrations/NNN_nom.sql` sont appliqués **dans l'ordre, au démarrage**, chacun dans une transaction, et tracés dans `schema_migrations`.
- Ajoutez un **nouveau** fichier (`003_….sql`) ; ne modifiez **jamais** une migration déjà publiée.
- **Sauvegardez avant** chaque mise à jour contenant une migration.
- Il n'existe pas de migration « descendante » : le retour arrière passe par la restauration.

## 4. Mise à jour de l'application

```bash
sudo -u uniconnect git pull && sudo -u uniconnect npm ci && npm test && npm run build
npm run backup -w server && sudo systemctl restart uniconnect
```

Lancez `npm test` (406 tests) et `npm run e2e` (121 tests dans Chrome) **avant** de redémarrer. `npm audit` et `npm outdated` pour les dépendances. Après une mise à jour de l'interface, les utilisateurs récupèrent la nouvelle version à leur prochaine navigation (`index.html` n'est jamais mis en cache ; les ressources sont hachées).

## 5. Données techniques et conservation

La purge s'exécute automatiquement toutes les 6 heures (voir `RETENTION_*` dans `.env.example`) :

| Donnée | Conservation par défaut |
|---|---|
| Sessions expirées ou révoquées | 30 jours |
| Jetons de réinitialisation expirés | 1 jour |
| Historique de connexion | 365 jours |
| Notifications **lues** | 180 jours (les non lues ne sont jamais supprimées) |
| E-mails envoyés ou abandonnés | 90 jours (ceux en attente ne sont jamais supprimés) |
| **Journal d'audit** | **jamais purgé** (ajout seul, chaîné) |
| Messages, cours, devoirs, présences, résultats | **non purgés automatiquement** : politique à fixer par l'établissement |

## 6. Exploitation courante

| Besoin | Action |
|---|---|
| Surveiller | `GET /api/health` (sonde) ; `journalctl -u uniconnect` ; tableau de bord Super Admin (échecs de connexion, comptes verrouillés, sauvegardes) |
| Vérifier l'intégrité du journal d'audit | Super administration → Journal d'audit → « Vérifier l'intégrité » (une altération indique l'entrée concernée) |
| Débloquer un compte verrouillé | il se déverrouille seul après 15 min ; sinon réinitialisation du mot de passe par un administrateur |
| Mot de passe oublié d'un administrateur | un Super Administrateur le réinitialise ; la MFA perdue se réinitialise par intervention sur la base (`UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE email = …`) **après** vérification d'identité hors ligne |
| Nouvelle année académique | Super administration → Organisation et années → « Nouvelle année » puis « Activer » (l'historique est conservé) |
| E-mails bloqués | Administration → « E-mails (file locale) » ; statut `failed` = 5 échecs (voir `last_error` en base) |
| Espace disque | surveillez `STORAGE_DIR` (fichiers) et la taille de la base ; les fichiers de comptes supprimés ne sont pas nettoyés automatiquement |

## 7. Dépannage

| Symptôme | Cause probable |
|---|---|
| Tout le monde est « limité » (429) derrière le proxy | `TRUST_PROXY` non réglé à `1` (toutes les requêtes semblent venir du proxy) |
| Connexion impossible en HTTPS (cookie non conservé) | `PUBLIC_URL` incorrect ou accès en `http://` alors que `NODE_ENV=production` (cookie `Secure`) |
| Requêtes modifiantes refusées (403 `csrf`) | `PUBLIC_URL` ne correspond pas à l'origine réelle (schéma ou domaine) |
| Messagerie sans temps réel | le proxy ne transmet pas `Upgrade`/`Connection` pour `/socket.io` (repli possible en long-polling, plus lent) |
| Fichiers volumineux refusés | `client_max_body_size` du proxy inférieur à `MAX_UPLOAD_MB` |
| `database is locked` | une seconde instance écrit dans le même fichier : n'exécutez qu'**un** processus serveur |
