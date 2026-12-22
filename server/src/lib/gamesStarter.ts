import type { Kind } from './gameItems.ts';

/** Contenu de départ des jeux : des notions de base, vraies et vérifiables. Les enseignants en ajoutent pour leurs cours. */
export interface Starter { kind: Kind; subject: string; level?: number; payload: any; explanation?: string }

const INFO = 'Informatique', BD = 'Bases de données', RES = 'Réseaux', MAT = 'Mathématiques', MET = 'Méthodologie';
const q = (subject: string, text: string, choices: string[], answer: number, explanation?: string): Starter => ({ kind: 'qcm', subject, payload: { q: text, choices, answer }, explanation });
const vf = (subject: string, text: string, answer: boolean, explanation: string): Starter => ({ kind: 'vf', subject, payload: { q: text, answer }, explanation });
const term = (subject: string, t: string, clue: string, definition: string): Starter => ({ kind: 'term', subject, payload: { term: t, clue, definition } });
const order = (subject: string, title: string, steps: string[]): Starter => ({ kind: 'order', subject, payload: { title, steps } });
const puzzle = (subject: string, prompt: string, answers: string[], hint: string, explanation?: string): Starter => ({ kind: 'puzzle', subject, payload: { prompt, answers, hint }, explanation });

export const STARTER: Starter[] = [
  // ── Informatique ──
  q(INFO, 'Que signifie « CPU » ?', ['Central Processing Unit', 'Computer Personal Unit', 'Central Program Utility', 'Control Processing Union'], 0, 'Le processeur exécute les instructions des programmes.'),
  q(INFO, 'Combien de bits contient un octet ?', ['4', '8', '16', '32'], 1, 'Un octet = 8 bits.'),
  q(INFO, 'Quel langage décrit la structure d’une page web ?', ['HTML', 'SQL', 'Python', 'C'], 0, 'HTML décrit la structure ; CSS le style ; JavaScript le comportement.'),
  q(INFO, 'Quelle est la complexité de la recherche dichotomique dans un tableau trié de n éléments ?', ['O(n)', 'O(log n)', 'O(n²)', 'O(1)'], 1, 'On divise l’intervalle de recherche par deux à chaque étape.'),
  q(INFO, 'Quelle structure de données fonctionne en « dernier entré, premier sorti » (LIFO) ?', ['La file', 'La pile', 'L’arbre', 'Le graphe'], 1, 'Dans une pile, on retire d’abord le dernier élément ajouté.'),
  q(INFO, 'Que vaut le nombre binaire 1010 en décimal ?', ['8', '10', '12', '14'], 1, '1×8 + 0×4 + 1×2 + 0×1 = 10.'),
  q(INFO, 'Que fait un compilateur ?', ['Il traduit le code source en code machine avant l’exécution', 'Il exécute un programme ligne par ligne', 'Il corrige automatiquement les erreurs', 'Il stocke les données du programme'], 0),
  q(INFO, 'Laquelle de ces mémoires est volatile (elle s’efface sans courant) ?', ['La RAM', 'Le disque dur', 'Le SSD', 'La clé USB'], 0),
  q(INFO, 'Quelle boucle s’exécute toujours au moins une fois ?', ['for', 'while', 'do … while', 'if'], 2, 'do … while teste la condition après avoir exécuté le corps.'),
  q(INFO, 'Lequel de ces systèmes d’exploitation est libre ?', ['Linux', 'Windows', 'macOS', 'iOS'], 0),
  vf(INFO, 'Un octet contient 8 bits.', true, 'C’est la définition usuelle de l’octet.'),
  vf(INFO, 'Un algorithme doit se terminer après un nombre fini d’étapes.', true, 'Sans cela, ce n’est pas un algorithme au sens classique.'),
  vf(INFO, 'La RAM conserve ses données quand l’ordinateur est éteint.', false, 'La RAM est volatile : elle perd son contenu sans alimentation.'),
  vf(INFO, 'En Python, l’indentation fait partie de la syntaxe.', true, 'Elle délimite les blocs de code.'),
  // ── Bases de données ──
  q(BD, 'Que signifie SQL ?', ['Structured Query Language', 'Simple Question Language', 'Sequential Query Logic', 'System Query Layer'], 0),
  q(BD, 'Quel élément identifie de façon unique chaque ligne d’une table ?', ['La clé primaire', 'La clé étrangère', 'L’index secondaire', 'La vue'], 0),
  q(BD, 'Quelle commande SQL sert à lire des données ?', ['SELECT', 'INSERT', 'UPDATE', 'DELETE'], 0),
  q(BD, 'Quelle clause filtre les lignes d’un SELECT ?', ['WHERE', 'ORDER BY', 'GROUP BY', 'LIMIT'], 0, 'ORDER BY trie, GROUP BY regroupe, LIMIT borne le nombre de lignes.'),
  q(BD, 'Quelle jointure ne garde que les lignes qui ont une correspondance dans les deux tables ?', ['INNER JOIN', 'LEFT JOIN', 'CROSS JOIN', 'FULL JOIN'], 0, 'LEFT JOIN garde aussi les lignes de gauche sans correspondance.'),
  q(BD, 'Dans ACID, que signifie le « A » ?', ['Atomicité', 'Authentification', 'Agrégation', 'Archivage'], 0, 'Une transaction est exécutée en entier ou pas du tout.'),
  q(BD, 'Quelle commande SQL supprime des lignes d’une table ?', ['DELETE', 'DROP', 'REMOVE', 'ERASE'], 0, 'DROP supprime la table elle-même.'),
  vf(BD, 'Une table peut avoir plusieurs clés primaires distinctes.', false, 'Elle n’en a qu’une, éventuellement composée de plusieurs colonnes.'),
  vf(BD, 'Une clé étrangère référence une clé d’une autre table.', true, 'Elle garantit la cohérence entre deux tables.'),
  vf(BD, 'En SQL, NULL est égal à zéro.', false, 'NULL signifie « valeur inconnue ou absente », pas zéro.'),
  vf(BD, 'SELECT DISTINCT supprime les doublons du résultat.', true, 'Seules les lignes identiques sont fusionnées.'),
  // ── Réseaux ──
  q(RES, 'Quel est le port par défaut du protocole HTTPS ?', ['443', '80', '21', '25'], 0, 'Le port 80 est celui de HTTP.'),
  q(RES, 'Quelle version du protocole IP utilise des adresses de 128 bits ?', ['IPv6', 'IPv4', 'ARP', 'ICMP'], 0),
  q(RES, 'À quoi sert le DNS ?', ['À traduire un nom de domaine en adresse IP', 'À chiffrer les échanges', 'À attribuer des adresses IP', 'À filtrer le trafic'], 0),
  q(RES, 'Quel protocole de transport est fiable et orienté connexion ?', ['TCP', 'UDP', 'ICMP', 'ARP'], 0),
  q(RES, 'À quoi sert le DHCP ?', ['À attribuer automatiquement des adresses IP', 'À résoudre les noms de domaine', 'À chiffrer les données', 'À router les paquets'], 0),
  q(RES, 'Combien de couches compte le modèle OSI ?', ['7', '4', '5', '6'], 0),
  q(RES, 'Laquelle de ces adresses IPv4 est privée ?', ['192.168.1.10', '8.8.8.8', '1.1.1.1', '172.217.0.1'], 0, 'Les plages privées : 10.0.0.0/8, 172.16.0.0/12 et 192.168.0.0/16.'),
  q(RES, 'Quel équipement relie des réseaux différents ?', ['Un routeur', 'Un répéteur', 'Un câble', 'Une prise murale'], 0),
  vf(RES, 'HTTP chiffre les échanges par défaut.', false, 'C’est HTTPS (HTTP au-dessus de TLS) qui chiffre.'),
  vf(RES, 'Une adresse MAC identifie une carte réseau.', true, 'Elle est gravée par le fabricant, à l’échelle du réseau local.'),
  vf(RES, 'UDP garantit la livraison des paquets.', false, 'UDP est sans connexion et sans garantie ; c’est TCP qui garantit.'),
  // ── Mathématiques ──
  q(MAT, 'Quelle est la dérivée de x² ?', ['2x', 'x', 'x²', '2'], 0),
  q(MAT, 'Combien vaut 7 × 8 ?', ['56', '54', '48', '64'], 0),
  q(MAT, 'Quelle est la somme des angles d’un triangle ?', ['180°', '90°', '360°', '270°'], 0),
  q(MAT, 'Quelle est la solution de 2x + 6 = 0 ?', ['−3', '3', '0', '−6'], 0),
  q(MAT, 'Que vaut ln(1) ?', ['0', '1', 'e', '−1'], 0),
  q(MAT, 'Que vaut log₂(8) ?', ['3', '2', '4', '8'], 0, '2³ = 8.'),
  q(MAT, 'Quelle est la dérivée de sin(x) ?', ['cos(x)', '−cos(x)', 'sin(x)', '−sin(x)'], 0),
  q(MAT, 'Quelle est la probabilité d’obtenir « face » avec une pièce équilibrée ?', ['1/2', '1/3', '1/4', '1'], 0),
  vf(MAT, 'Un nombre premier a exactement deux diviseurs : 1 et lui-même.', true, 'Par définition ; 1 n’est donc pas premier.'),
  vf(MAT, '1 est un nombre premier.', false, '1 n’a qu’un seul diviseur.'),
  vf(MAT, 'La moyenne de 10 et de 20 est 15.', true, '(10 + 20) / 2 = 15.'),
  // ── Méthodologie ──
  q(MET, 'Qu’est-ce que le plagiat ?', ['Présenter le travail d’un autre comme le sien', 'Citer ses sources', 'Reformuler un texte en citant l’auteur', 'Travailler en groupe'], 0),
  q(MET, 'Que contient une bibliographie ?', ['La liste des sources utilisées', 'Les remerciements', 'Le plan du devoir', 'Les annexes'], 0),
  q(MET, 'Un bon résumé est…', ['Fidèle au texte et plus court', 'Plus long que le texte', 'Un avis personnel sur le texte', 'Une copie de quelques phrases'], 0),
  q(MET, 'En quoi consiste la technique Pomodoro ?', ['25 minutes de travail puis 5 minutes de pause', '2 heures de travail sans pause', '10 minutes de travail puis 1 heure de pause', 'Réviser uniquement la veille'], 0),
  q(MET, 'Que contient notamment l’introduction d’une dissertation ?', ['La problématique', 'La bibliographie', 'Les annexes', 'Les remerciements'], 0),
  vf(MET, 'Citer ses sources permet d’éviter le plagiat.', true, 'Toute idée ou phrase empruntée doit être attribuée à son auteur.'),
  vf(MET, 'Wikipédia est une source de référence finale dans un travail universitaire.', false, 'C’est un bon point de départ, mais on cite les sources primaires qu’elle référence.'),
  // ── Termes (pendu, mots mêlés, mots croisés, cartes mémoire) ──
  term(INFO, 'Algorithme', 'Suite finie d’instructions qui résout un problème', 'Suite finie et non ambiguë d’instructions permettant de résoudre un problème.'),
  term(INFO, 'Variable', 'Case nommée qui contient une valeur', 'Emplacement nommé de la mémoire qui contient une valeur pouvant changer.'),
  term(INFO, 'Boucle', 'Répète un bloc d’instructions', 'Structure de contrôle qui répète un bloc d’instructions.'),
  term(INFO, 'Fonction', 'Bloc de code réutilisable qui porte un nom', 'Bloc de code nommé, qui peut recevoir des paramètres et renvoyer un résultat.'),
  term(INFO, 'Compilateur', 'Traduit un programme en code machine', 'Programme qui traduit le code source d’un langage en code exécutable par la machine.'),
  term(INFO, 'Binaire', 'Système de numération à deux chiffres', 'Système de numération qui n’utilise que les chiffres 0 et 1.'),
  term(INFO, 'Pixel', 'Plus petit point d’une image numérique', 'Plus petit élément d’une image numérique, défini par sa couleur.'),
  term(BD, 'Requête', 'Demande envoyée à une base de données', 'Instruction (souvent en SQL) qui interroge ou modifie une base de données.'),
  term(BD, 'Jointure', 'Combine les lignes de deux tables', 'Opération qui associe les lignes de deux tables à partir d’une valeur commune.'),
  term(BD, 'Index', 'Accélère la recherche dans une table', 'Structure qui accélère la recherche de lignes selon une ou plusieurs colonnes.'),
  term(BD, 'Table', 'Ensemble de lignes et de colonnes', 'Structure qui stocke des données sous forme de lignes (enregistrements) et de colonnes (champs).'),
  term(BD, 'Transaction', 'Suite d’opérations exécutées en bloc', 'Ensemble d’opérations traité comme un tout : il réussit entièrement ou est annulé.'),
  term(RES, 'Protocole', 'Règles d’échange entre machines', 'Ensemble de règles qui définit comment deux machines communiquent.'),
  term(RES, 'Routeur', 'Relie des réseaux entre eux', 'Équipement qui oriente les paquets d’un réseau vers un autre.'),
  term(RES, 'Passerelle', 'Point de sortie d’un réseau local', 'Équipement ou adresse par lequel le trafic d’un réseau local sort vers un autre réseau.'),
  term(RES, 'Paquet', 'Petit bloc de données qui voyage sur un réseau', 'Unité de données découpée puis transmise sur un réseau.'),
  term(MAT, 'Dérivée', 'Mesure la vitesse de variation d’une fonction', 'Nombre qui mesure la variation instantanée d’une fonction en un point.'),
  term(MAT, 'Intégrale', 'Mesure l’aire sous une courbe', 'Outil qui permet de calculer l’aire sous la courbe d’une fonction.'),
  term(MAT, 'Matrice', 'Tableau de nombres', 'Tableau rectangulaire de nombres, organisé en lignes et en colonnes.'),
  term(MAT, 'Vecteur', 'Grandeur avec une direction et une longueur', 'Objet mathématique défini par une direction, un sens et une norme.'),
  term(MET, 'Plagiat', 'Copier sans citer', 'Fait de présenter comme sien le travail ou les idées d’un autre.'),
  term(MET, 'Problématique', 'La question centrale d’un devoir', 'Question centrale à laquelle un travail universitaire cherche à répondre.'),
  term(MET, 'Bibliographie', 'Liste des sources d’un travail', 'Liste des ouvrages et documents utilisés pour rédiger un travail.'),
  // ── Remettre dans l'ordre ──
  order(INFO, 'Résoudre un problème avec un programme', ['Comprendre le problème', 'Concevoir l’algorithme', 'Écrire le code', 'Tester et corriger']),
  order(INFO, 'Cycle de vie d’un logiciel', ['Analyse des besoins', 'Conception', 'Développement', 'Tests', 'Déploiement']),
  order(RES, 'Afficher une page web', ['Saisie de l’adresse', 'Résolution DNS', 'Connexion TCP', 'Envoi de la requête HTTP', 'Affichage de la page']),
  order(MET, 'Rédiger un travail universitaire', ['Délimiter le sujet', 'Rassembler les sources', 'Construire le plan', 'Rédiger', 'Relire et citer les sources']),
  // ── Énigmes de logique et de calcul ──
  puzzle(INFO, 'Combien de valeurs différentes peut-on représenter avec 3 bits ?', ['8'], 'Chaque bit double le nombre de possibilités : 2 × 2 × 2.'),
  puzzle(INFO, 'Écrivez 13 en binaire.', ['1101'], '13 = 8 + 4 + 1.'),
  puzzle(INFO, 'Après « x = 2 ; x = x × 3 + 1 », quelle est la valeur de x ?', ['7'], 'D’abord 2 × 3, puis + 1.'),
  puzzle(INFO, 'Quelle est la valeur de FF en hexadécimal, écrite en décimal ?', ['255'], 'F = 15 ; 15 × 16 + 15.'),
  puzzle(INFO, 'Complétez la suite : 2, 4, 8, 16, …', ['32'], 'Chaque terme est le double du précédent.'),
  puzzle(INFO, 'Combien d’octets contiennent 2 Ko (1 Ko = 1024 octets) ?', ['2048'], '2 × 1024.'),
  puzzle(INFO, 'Quel est le reste de la division de 17 par 5 ?', ['2'], '5 × 3 = 15.'),
  puzzle(RES, 'Combien d’adresses (au total) contient un réseau IPv4 en /24 ?', ['256'], '32 − 24 = 8 bits pour les machines.'),
  puzzle(BD, 'Une table contient 12 lignes. Que renvoie SELECT COUNT(*) FROM table ?', ['12'], 'COUNT(*) compte toutes les lignes.'),
  puzzle(MAT, 'Combien vaut 2 puissance 10 ?', ['1024'], '2⁵ = 32, donc 32 × 32.'),
];
