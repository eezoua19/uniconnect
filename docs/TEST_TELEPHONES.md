# Contrôle de l'arrière-plan sur de vrais téléphones

Les tests automatiques tournent sur Chrome de bureau. Ce qui suit doit être vérifié **à la main** sur de vrais appareils : un navigateur de test ne peut pas imiter l'économie d'énergie, le verrouillage de l'écran ni les règles de chaque constructeur.

**Matériel minimal** : un Android (Chrome) et un iPhone (Safari, iOS 16.4 ou plus). Deux comptes de démonstration : un étudiant et un enseignant. Un second appareil (ordinateur) pour déclencher les événements.

**Avant de commencer**
1. Ouvrir le site sur le téléphone, se connecter en étudiant.
2. **iPhone** : Partager → « Sur l'écran d'accueil », puis ouvrir UniConnect **depuis cette icône**. Sans cela, iOS n'envoie aucune notification.
3. Profil → Notifications : activer les notifications sur cet appareil et accepter la demande du système.
4. Android : Paramètres → Applications → Chrome (ou UniConnect installée) → Batterie : choisir « Sans restriction » si l'appareil coupe les notifications au bout d'un moment.

| # | Scénario | Comment | Résultat attendu | Android | iPhone |
|---|----------|---------|------------------|---------|--------|
| 1 | Notification, application fermée | Fermer l'application, verrouiller l'écran. Depuis l'ordinateur, envoyer un message à l'étudiant. | La notification s'affiche en moins d'une minute. Un toucher ouvre la conversation. | ☐ | ☐ |
| 2 | Annonce programmée | Depuis la communication, programmer une publication ciblée dans 3 minutes. Fermer l'application. | La notification arrive à l'heure prévue. | ☐ | ☐ |
| 3 | Rappel de cours | Créer (ou déplacer) un cours du groupe de l'étudiant dans 12 minutes. | « Cours dans … min » arrive, une seule fois. | ☐ | ☐ |
| 4 | Rappel de devoir | Un devoir à rendre dans 1 h 30, non rendu. | « Dernières heures pour rendre un devoir » arrive une seule fois. Rendu ? Aucune notification. | ☐ | ☐ |
| 5 | Appel entrant, application fermée | Depuis l'ordinateur, appeler l'étudiant. | La notification d'appel reste affichée avec le bouton « Répondre ». Un toucher ouvre UniConnect et l'appel **sonne** ; répondre établit la communication. | ☐ | ☐ |
| 6 | Appel manqué | Appeler, ne pas répondre. | Notification « Appel manqué » et message « appel manqué » dans la conversation. | ☐ | ☐ |
| 7 | Ne pas déranger | Activer l'interrupteur de la barre du haut, refaire les scénarios 1 et 5. | Aucune notification ni sonnerie. Désactiver : tout revient. | ☐ | ☐ |
| 8 | Devoir hors connexion (application ouverte) | Ouvrir un devoir, passer en mode avion, joindre un fichier, « Garder… ». Désactiver le mode avion. | Le devoir part tout seul, l'enseignant le voit marqué « hors ligne ». | ☐ | ☐ |
| 9 | Devoir hors connexion (application fermée) | Comme 8, mais fermer l'application **avant** de désactiver le mode avion. | **Android** : le devoir part sans rouvrir l'application et une notification « Devoir envoyé » apparaît. **iPhone** : ne partira qu'à la réouverture (limite d'iOS), le vérifier. | ☐ | ☐ |
| 10 | Documents à l'avance | Profil → Hors ligne → « Télécharger mes documents à l'avance », puis mode avion. | Les documents s'ouvrent sans réseau. | ☐ | ☐ |

**Ce qu'il faut noter pour chaque ligne** : le modèle du téléphone, la version du système, le délai réel d'arrivée, et toute notification **absente** ou **en double**.

**Limites connues (pas des bugs)**
- iOS n'envoie pas de notification si l'application n'est pas installée sur l'écran d'accueil, et ne prend pas en charge la synchronisation en arrière-plan.
- Certains constructeurs Android (économie d'énergie agressive) retardent ou suppriment des notifications : c'est un réglage du téléphone.
- Aucun navigateur ne garantit la livraison à 100 %.
- Un appel et les sous-titres exigent l'application ouverte.
- Le serveur gratuit peut dormir : si le scénario 2 arrive en retard, regarder l'hébergement avant de chercher un bug.
