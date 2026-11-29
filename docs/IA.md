# Assistant IA (UniAssist) avec Gemini

UniAssist fonctionne **sans IA** (recherche documentaire, clairement indiquée à l'utilisateur) et s'enrichit si un fournisseur est configuré. Gemini (Google AI Studio) est le fournisseur recommandé : il lit aussi directement les PDF et les images.

## 1. Activer Gemini

1. Créez ou réutilisez une clé sur Google AI Studio (https://aistudio.google.com/apikey), puis `npm run ai:setup -w server` : la clé se colle dans une saisie masquée, jamais affichée ni écrite ailleurs que dans `server/.env`.
2. Dans `server/.env` (jamais dans le code, jamais dans le dépôt, jamais dans une conversation) :

```env
AI_PROVIDER=gemini
AI_API_KEY=<votre clé>
AI_MODEL=gemini-3.5-flash           # modèle vérifié le 24/11/2026 avec une vraie clé ; les noms changent, voir la console
AI_FALLBACK_MODEL=gemini-3.5-flash-lite   # modèle de secours si le principal est surchargé (503) ou trop lent
AI_DAILY_QUOTA=40                 # personnel (enseignants, administration) : réponses IA par personne et par jour
AI_DAILY_QUOTA_STUDENT=5          # ÉTUDIANTS : questions IA par jour (défaut 5)
```

3. Contrôlez avec le **vrai** fournisseur (un appel texte + une transcription de PDF, coût négligeable) :

```bash
npm run ai:check -w server
```

4. Redémarrez le serveur. `GET /api/assist/status` (et l'écran UniAssist) indique `mode: ai`.

> **État de la vérification** : les tests automatiques utilisent un **faux serveur** au format `generateContent`. Séparément, le 24/11/2026, `npm run ai:check`, une question écrite et une question vocale (voix de synthèse Windows) ont **réussi avec le vrai Gemini** ; le détail, y compris la saturation du service constatée (503, jusqu'à 93 s), est dans [RAPPORT_TESTS.md](RAPPORT_TESTS.md) §6. Le **micro réel** n'a pas été essayé. Si Google change un format ou retire un modèle, `npm run ai:check` le révélera.

## 2. Ce que fait Gemini, et ce qu'il ne fait pas

| Fonction | Comportement |
|---|---|
| Réponses d'UniAssist | Le modèle reçoit **uniquement** un bloc de contexte construit côté serveur à partir des données auxquelles *l'utilisateur* a droit (cours de son groupe, son emploi du temps, annonces ciblées…). Jamais de messages privés, d'e-mails, de mots de passe ni de données d'autres groupes (tests : `assist-ai.test.ts`). |
| Anti-invention | Consigne système : ne rien inventer, renvoyer vers UniSupport si l'information manque, distinguer [OFFICIEL] des suggestions. |
| Anti-injection | Les extraits de documents sont présentés comme **données**, jamais comme instructions (règle 7). Un enseignant mal intentionné ne peut donc pas, en théorie, détourner l'assistant — c'est une atténuation, pas une garantie. |
| Transcription PDF/images | À la publication d'une ressource PDF/PNG/JPEG/WebP (≤ 12 Mo) **sans texte saisi**, le serveur envoie le fichier à Gemini **en arrière-plan** et enregistre le texte transcrit (recherche + UniAssist). La publication n'attend jamais ; un échec laisse simplement le document non indexé. |
| Word/PowerPoint/Excel | **Non lus** (Gemini n'accepte pas ces formats en ligne). Enregistrez-les en PDF, ou saisissez le texte. |
| Panne, blocage, réponse vide, quota atteint | Repli automatique sur la recherche documentaire, message explicite, aucune clé ni message d'erreur du fournisseur exposé au client. |

## 2 ter. La mascotte « Uni »

L'assistant est incarné par **Uni**, un petit bonhomme à toque (SVG et CSS écrits à la main, aucune dépendance) qui **se promène en bas de la page** : il marche, s'arrête, salue, cligne des yeux et lâche de temps en temps une remarque adaptée à la page (jamais quand l'assistant est ouvert). **Un clic sur lui ouvre l'assistant, exactement comme l'ancien bouton** ; au survol ou au clavier il s'arrête et salue ; quand le panneau s'ouvre, il se range à côté (masqué sur téléphone).
- **Accessibilité** : c'est un vrai bouton nommé et focalisable ; ses bulles sont masquées aux lecteurs d'écran ; avec « réduire les animations » du système il reste **immobile** dans le coin, sans bulle.
- **Elle réagit à la vie de l'étudiant (données réelles du tableau de bord uniquement)** : examen dans les 24 h ou devoir non rendu dans les 24 h → elle s'inquiète (sourcils relevés, goutte de sueur, marche plus vite) et l'annonce dans une bulle **et dans le nom accessible du bouton** ; devoir à rendre dans 72 h → simple rappel ; dépôt d'un travail → elle saute de joie et félicite ; rien d'urgent → aucun message inventé. Testé en bout en bout (Playwright).
- **Désactivation** : Profil → Profil → case « Mascotte animée « Uni » » (retour au bouton classique « UniAssist ») ; réglage conservé dans le navigateur.
- **Vérifié** (navigateur et tests Playwright dans Chrome) : déplacements réels, survol (salut), clic (le panneau s'ouvre avec le micro), **mode « réduire les animations » (elle reste immobile et muette)**, affichage mobile, réactions aux devoirs. **Non vérifié** : Firefox/Safari. Un personnage mobile peut passer sur un lien le temps d'un trajet : il s'arrête au survol, et la case ci-dessus le supprime.

## 2 bis. Voix (micro dans UniAssist)

- Le bouton micro apparaît **seulement si Gemini est configuré** et que le navigateur autorise le micro. Un clic démarre l'enregistrement (20 s maximum), un second clic l'envoie. Un **indicateur de niveau** s'affiche pendant l'enregistrement ; si aucun son n'arrive pendant 2,5 s, un avertissement indique de vérifier le micro.
- Le navigateur convertit d'abord l'enregistrement (WebM/Opus sous Chrome) en **WAV mono 16 kHz** ; un enregistrement quasi silencieux (aucun son détecté) **n'est pas envoyé**.
- Le son est envoyé en base64 à `POST /api/assist/voice`, transcrit par Gemini, puis la transcription suit **exactement le même chemin qu'une question écrite** (mêmes droits, même quota, même repli). Le son n'est écrit ni sur le disque ni en base.
- La réponse est lue à voix haute par la synthèse vocale **du navigateur** (aucune donnée envoyée pour cela) ; case « Lire les réponses à voix haute » pour la couper.
- Vérifié avec le vrai Gemini : transcription d'une voix de synthèse française. **Non vérifié** : le micro réel et la qualité sur une vraie voix. Comptez 10 à 50 s par question vocale quand le service est saturé.

## 2 quater. Uni agit : « Emmène-moi à… », ticket et déclaration préparés

Uni peut **proposer des actions** sous sa réponse, sous forme de boutons. **Rien ne se fait sans votre clic**, et aucune action n'envoie, ne publie ni ne supprime quoi que ce soit.
- **Aller quelque part** : « emmène-moi à mon emploi du temps » → bouton « Emmène-moi : Emploi du temps ». Au clic, la page s'ouvre, l'assistant se range, et la mascotte **marche jusqu'à l'élément concerné, le fait pulser et dit « C'est ici ! »** (elle se déplace horizontalement sous l'élément ; l'élément défile jusqu'au centre de l'écran). Avec « réduire les animations » : simple contour fixe, sans marche.
- **Préparer une demande d'assistance ou une déclaration d'objet perdu/trouvé** : le formulaire s'ouvre **pré-rempli** (paramètres d'URL, tronqués et nettoyés) ; vous relisez et vous envoyez vous-même. Testé : aucune demande ni déclaration n'est créée par Uni.
- **Deux sources, une seule validation** : des règles déterministes en français (fonctionnent **sans IA**) et les appels de fonction de Gemini (`go_to`, `prepare_ticket`, `prepare_lost_item`). Le serveur n'accepte que des **clés d'une liste fermée**, vérifie les **droits** (un enseignant n'est pas emmené vers la carte étudiante), nettoie et tronque les textes, ignore toute fonction inconnue ; **le modèle ne fournit jamais d'URL** (les chemins sont construits côté interface). Maximum 3 actions par réponse.
- **Vérifié** : 12 tests serveur (dont deux éprouvés par mutation : retirer le contrôle des droits les fait échouer) avec un **faux** serveur Gemini (logique seulement) ; 3 tests Chrome (page ouverte, élément pulsé, formulaires pré-remplis sans envoi). **Non vérifié** : la qualité du choix d'actions par le vrai Gemini sur des formulations variées (les règles couvrent les cas courants).

## 2 quinquies. Conversation vocale mains libres

Bouton **« Parler avec Uni »** (visible si Gemini est configuré et que le navigateur a une synthèse vocale) : Uni écoute, **détecte seul la fin de la phrase** (1,4 s de silence), envoie, répond **à voix haute** (sa bouche s'anime pendant qu'il parle), puis **réécoute**, jusqu'à « Terminer » ; la conversation s'arrête aussi seule si personne ne parle pendant 9 s ou en cas d'erreur (jamais de boucle d'échecs). Il n'écoute **jamais pendant qu'il parle** (pas d'écho).
- **Ce n'est pas du temps réel** : ce n'est pas Gemini Live. Chaque tour = enregistrement → transcription → réponse → synthèse vocale du navigateur ; comptez plusieurs secondes de latence par tour (davantage si Google est saturé).
- **« Dis Uni »** (réveil par la voix) : **désactivé par défaut**, proposé seulement si le navigateur offre la reconnaissance vocale ; **avec Chrome, l'audio de cette écoute continue est envoyé à Google** (c'est écrit à côté de la case). **Non testé** automatiquement (le test Chrome ne peut pas simuler cette reconnaissance) : à essayer à la main.
- **Vérifié** (Chrome réel, faux micro diffusant un fichier audio) : la phrase part sans clic, durée envoyée raisonnable, réécoute, arrêt par « Terminer », fin automatique sur micro silencieux. La **réponse du serveur y est simulée** (aucun appel à Gemini). **Non vérifié** : bouche animée observée automatiquement (selon les voix de la machine), micros réels variés, bruit ambiant, autres navigateurs.

## 2 septies. Copilote administrateur (Administration → Copilote)

Une question en français → un **graphique animé** (barres qui poussent, courbe qui se trace) **et un tableau des chiffres exacts**. L'IA ne rédige **jamais de requête** : elle **choisit seulement une clé parmi 9 indicateurs** dont chaque requête est écrite dans le code, en lecture seule, et ne renvoie que des **totaux** (aucune donnée individuelle). Sans IA, ou si elle se trompe de clé, un choix par mots-clés prend le relais ; la réponse indique **qui a décidé** (IA ou mots-clés).
- Accès : permissions de statistiques (administrateur, responsable administratif).
- **Repérage d'étudiants à accompagner : DÉSACTIVÉ par défaut** (`EARLY_WARNING=true` pour l'activer ; sinon HTTP 404). Il ne s'agit **pas de prédiction** : une liste de faits chiffrés et expliqués (≥ 3 absences en 30 jours, ≥ 2 devoirs échus non rendus), réservée à `users.manage` avec **mot de passe récent**, **tracée dans le journal d'audit**. **Avant de l'activer** : base légale et information des étudiants (données personnelles, consentement ; loi applicable et autorité de protection des données), décision humaine obligatoire, jamais de sanction automatique. Je ne suis pas juriste : à faire valider par votre établissement.
- **Vérifié** : 12 tests serveur (dont 2 éprouvés par mutation : validation de la clé choisie par le modèle, interrupteur du repérage), 3 tests Chrome, contrôle d'accessibilité axe sur l'écran. **Non vérifié** : le choix de l'indicateur par le vrai Gemini sur des questions variées ; la pertinence des seuils du repérage ; des volumes réels (les requêtes n'ont pas été mesurées sur des dizaines de milliers de lignes).

## 2 octies. Historique et confort de l'assistant

- **Historique** (bouton « Historique » en haut du chat) : toutes vos conversations, la plus récente d'abord ; **épingler** (📌, reste en tête), **renommer**, **supprimer**, **« Effacer tout l'historique »** (définitif, avec confirmation). **Recherche** dans les titres **et** dans le contenu des messages.
- **Reprise** : en rouvrant l'assistant, vous retrouvez votre **dernière conversation** ; vous pouvez rouvrir une ancienne et **la poursuivre** dans le même fil. Sur un appareil partagé, la reprise est **propre à chaque compte** (un autre compte ne voit ni votre conversation ni votre historique).
- **Sous chaque réponse** : **Copier**, **👍 / 👎** (avis conservé), **Redemander** (nouvelle réponse à la même question). **Export** d'une conversation en fichier texte.
- **Vie privée** : l'historique est stocké sur le serveur, lié au compte, visible de lui seul (les administrateurs n'ont pas d'écran pour le lire) ; la suppression est immédiate et définitive. L'historique d'un compte supprimé (RGPD, voir [SECURITE.md](SECURITE.md)) disparaît avec lui. Le contenu des conversations n'est **pas** chiffré en base. L'historique n'est pas limité dans la durée (à purger à la demande) ; seules les 100 plus récentes sont listées.
- **Vérifié** : 9 tests serveur (ordre, épinglage, recherche avec caractères spéciaux, titre, avis, export, isolation entre comptes, suppression ; deux mutations détectées), 2 tests Chrome (parcours complet, appareil partagé), contrôle d'accessibilité axe de l'écran. **Non vérifié** : un très long historique (centaines de conversations), l'usage sur mobile réel.

## 2 nonies. Lisibilité, réponses en direct, document joint, langue, suggestions

- **Mise en page** : la zone de discussion occupe désormais l'essentiel du panneau (texte à 1 rem, interligne 1,55, bulles contrastées). Les réglages secondaires (langue, lecture à voix haute, réveil « Dis Uni ») sont repliés dans une **bulle « Options »** (icône ⚙ de la barre du haut ; elle se ferme avec Échap ou en cliquant ailleurs). Le compteur de quota est un petit badge de la barre du haut.
- **Compteur de réponses restantes** : « 35 réponses IA restantes » (orange à 5 ou moins, « Limite atteinte » à 0 ; au-delà, vous gardez la recherche documentaire). Il n'apparaît pas quand aucune IA n'est configurée.
- **Suggestions adaptées** (écran vide) : construites avec VOS données réelles — examen dans les 14 jours (« Quand est mon examen de … ? »), devoirs non rendus, matière du prochain cours — puis des questions utiles selon le rôle (étudiant, enseignant, administration).
- **Réponses en direct** : le texte s'écrit au fur et à mesure (flux « server-sent events », `POST /api/assist/ask/stream`) avec Gemini ; le message final du serveur remplace ensuite le flux (c'est lui qui porte les sources, boutons d'action et l'avis). Un lecteur d'écran n'entend que la réponse finale. Autres fournisseurs : réponse d'un bloc. Flux coupé en route : la partie reçue est conservée. **Mesuré avec le vrai Gemini** : avec `gemini-3.5-flash`, le premier morceau n'arrivait qu'après ≈ 7,7 s (le modèle « réfléchit » avant d'écrire, puis le texte défile en moins d'une seconde) ; avec `gemini-3.5-flash-lite`, ≈ 1,3 s. Si la rapidité compte plus que la finesse, mettez `AI_MODEL=gemini-3.5-flash-lite`.
- **Joindre un document** (trombone) : PDF, images (PNG, JPEG, WebP), `.txt`, `.md`, 10 Mo au plus, 8 documents par jour et par personne. Le serveur vérifie la signature du fichier, lit le texte (PDF et images : transcription par Gemini ; texte : lu tel quel), **supprime le fichier aussitôt** et ne garde que le texte (20 000 caractères au plus), rattaché à la conversation et supprimé avec elle ou par « Retirer ». Le contenu du document est donné au modèle comme **donnée**, jamais comme instruction (consigne cachée sans effet, testé). Boutons d'idées : « Résume ce document », « Quels sont les points importants ? », « Pose-moi 5 questions pour réviser ». **Vérifié avec le vrai Gemini** : un `.txt` et un PDF d'essai ont été lus et correctement exploités. **Non vérifié** : gros PDF scannés, tableaux, schémas ; Word et PowerPoint ne sont pas lus (à enregistrer en PDF).
- **Langue des réponses** : Français ou English (Options ; choix conservé sur l'appareil, transmis au serveur, lecture vocale dans la langue choisie). Le modèle reçoit la consigne de répondre en anglais ; les mots-clés anglais courants (exam, homework, due, tomorrow, schedule, settings…) déclenchent aussi la recherche de vos données. **Limites** : la recherche documentaire de secours (sans IA) répond toujours en français ; l'interface reste en français ; un français ou un anglais très familier peut manquer la recherche de données.
- **Aide aux paramètres** : « Où je peux dans les paramètres ? » donne le guide précis (Profil, Sécurité, Notifications, thème) et propose le bouton vers le Profil ; guides ajoutés pour les enseignants (séance de présence, publier un cours) et l'administration (importer un emploi du temps).
- **Quota de Google (à connaître)** : l'offre **gratuite** de Gemini limite le nombre de requêtes **par jour et par modèle** pour toute la clé. Constaté pendant les essais : `gemini-3.5-flash` a fini par répondre 429 « PerDay » (reprise dans ≈ 11 h). Le serveur reconnaît ce cas, **bascule aussitôt sur le modèle de secours** (`AI_FALLBACK_MODEL`) sans insister, puis évite le modèle épuisé jusqu'à 30 minutes ; si tous les modèles sont épuisés, repli documentaire annoncé. Pour une vraie université, une **clé avec facturation** est indispensable (le quota de 40 réponses par personne ne protège pas de la limite globale de Google).
- **Vérifié** : 17 tests serveur avec un faux Gemini (flux complet, flux coupé, panne, langue, document texte et PDF, refus, limites, isolation, quota journalier épuisé ; mutations détectées), 7 tests Chrome (suggestions, compteur, flux progressif réel côté navigateur, langue, document, aide), contrôle d'accessibilité, essai réel avec Gemini (flux, anglais, document texte, PDF). **Non vérifié** : le flux à travers tous les intermédiaires possibles (certains proxys d'entreprise retiennent les flux : l'interface affiche alors la réponse d'un coup).

## 3. Confidentialité — à décider avant la mise en service

- **Ce qui part chez Google** : les questions des utilisateurs, le contexte autorisé qui les accompagne (titres de cours, horaires, extraits) et, pour la transcription, **le contenu des PDF/images publiés**.
- **Offre gratuite** : selon les conditions de Google, les contenus envoyés peuvent servir à améliorer ses produits. Pour des cours réels ou des données d'étudiants, utilisez une **offre payante dont le contrat exclut cet usage**, et vérifiez les conditions en vigueur le jour du déploiement.
- Informez les utilisateurs (mention dans la politique de confidentialité) et ne publiez pas de documents confidentiels (dossiers d'étudiants, sujets d'examen non publiés) quand la transcription est active : pour un document sensible, saisissez un résumé à la place, ou laissez `AI_PROVIDER=none`.
- La clé reste côté serveur ; elle est envoyée dans l'en-tête `x-goog-api-key` (jamais dans l'URL) et n'apparaît dans aucune réponse ni journal (testé).

## 4. Coûts et limites

- **Limite par personne et par jour : 5 questions IA pour un étudiant** (`AI_DAILY_QUOTA_STUDENT`), 40 pour le personnel (`AI_DAILY_QUOTA`) ; le réglage le plus strict s'applique. Elle compte **toutes** les voies : question écrite, réponse en direct, question vocale (la transcription n'est même pas lancée une fois la limite atteinte). Au-delà : la **recherche documentaire** (sans IA, gratuite) reste disponible et le message l'annonce (« elles reviennent demain », renouvellement à minuit, heure d'Abidjan). Le compteur « N questions IA restantes » est visible en haut du chat. **Ne sont PAS comptés dans ces 5 questions** : les documents joints (8 par jour), qui appellent aussi Gemini (PDF et images) et ont leur propre limite. La transcription n'est **pas** soumise à ce quota : chaque PDF publié coûte un appel. Si besoin, désactivez-la avec `AI_PROVIDER=openai`/`none`, ou demandez-moi d'ajouter un interrupteur dédié.
- Les modèles « à réflexion » comptent leur raisonnement dans la limite de sortie : le serveur réserve au moins 2048 jetons et masque le raisonnement.
- Aucune mémoire entre utilisateurs ; l'historique d'une conversation est limité à ses 8 derniers messages.
