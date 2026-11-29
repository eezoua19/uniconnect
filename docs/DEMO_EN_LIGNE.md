# Montrer UniConnect à quelqu'un, depuis votre PC (démo en ligne)

Votre PC fait tourner UniConnect ; un **tunnel SSH** (service gratuit localhost.run, rien à installer) lui donne une adresse `https://….lhr.life` que vous pouvez envoyer. Ce n'est **pas un hébergement** : la démo ne fonctionne que tant que votre PC est allumé et que les trois fenêtres ci-dessous restent ouvertes.

```
visiteur ──https──▶ localhost.run ──tunnel SSH──▶ relais (port 4200) ──▶ UniConnect démo (port 4201)
```

## Démarrer (3 terminaux, dans le dossier du projet)

1. `npm run build` (une seule fois, ou après une modification de l'interface)
2. Terminal 1 — l'application de démo : `npm run demo:public` (ajoutez `-- --reset` pour repartir de données neuves)
3. Terminal 2 — le relais : `npm run demo:proxy`
4. Terminal 3 — le tunnel : `ssh -o ServerAliveInterval=30 -R 80:localhost:4200 nokey@localhost.run`
   → la ligne `https://xxxxxxxx.app.lhr.life` est le lien à envoyer.

Vous-même : `http://localhost:4200` sur ce PC (même base que le visiteur).

## Ce qui est isolé et protégé

- **Base séparée** (`.demo-public/`) remplie avec les données de démonstration : **votre compte réel n'y est pas**, votre base `server/data` n'est jamais touchée.
- **Mot de passe commun aléatoire** pour tous les comptes `@demo.uniconnect.ci`, dans `.demo-public/mot-de-passe.txt` (le mot de passe public `UniConnect2026!` est refusé). Donnez-le uniquement à la personne invitée.
- **Inscriptions fermées**, aucun e-mail envoyé, double authentification désactivée pour faciliter la visite (comptes fictifs).
- Le **relais** supprime les en-têtes `X-Forwarded-*` envoyés par le visiteur (il ne peut pas usurper une adresse IP) et indique au serveur que la connexion est en HTTPS ; cookies `Secure`, protection CSRF active.
- **Temps réel vérifié à travers le lien** (deux comptes, message UniChat reçu en ≈ 0,4 s par WebSocket, ≈ 1 s en mode de secours).

## Montrer une nouvelle version sans changer de lien

`npm run build`, puis arrêtez et relancez **seulement** le terminal 1 (`npm run demo:public`). Le relais affiche « UniConnect redémarre… » pendant quelques secondes et la page se recharge seule ; le tunnel et le lien ne changent pas. Les modifications du code **ne sont pas** visibles en direct sans ce redémarrage ; les **données**, elles, le sont (annonces, messages, notifications).

## Limites à connaître

- **Le lien change** si le tunnel s'arrête (PC en veille, coupure réseau, fermeture du terminal 3), et localhost.run peut aussi le **renouveler périodiquement** dans son offre gratuite. Pour une adresse fixe : compte localhost.run avec clé SSH, ou un vrai hébergement (voir [DEPLOIEMENT.md](DEPLOIEMENT.md)).
- **localhost.run voit passer le trafic en clair** (il termine le HTTPS) : n'utilisez ce mode qu'avec les données fictives de la démo, jamais avec de vraies données d'étudiants.
- **Tous les visiteurs ont la même adresse IP** vue du serveur : les limites anti-abus (ex. 20 tentatives de connexion / 15 min) sont partagées entre eux.
- **Assistant IA** : la démo utilise votre clé Gemini de `server/.env` (elle reste sur votre PC) ; les questions des visiteurs partent chez Google et consomment votre quota (40 réponses IA par compte et par jour).
- Le lien « Créer un compte étudiant » reste affiché, mais l'inscription répond « Les inscriptions sont fermées ».
- Débit et latence dépendent de votre connexion ; premier chargement de quelques secondes.
