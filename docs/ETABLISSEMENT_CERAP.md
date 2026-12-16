# Établissement : CERAP / Université Jésuite d'Abidjan (UJA)

UniConnect est paramétré pour cet établissement. Les informations ci-dessous viennent du **site officiel** (cerap-inades.org), consultées le **25/11/2026**. Rien n'a été complété de mémoire : ce qui n'est pas publié est écrit « non indiqué ».

## Ce qui est réel dans le jeu de démonstration

| Donnée | Valeur | Où |
|---|---|---|
| Nom | Université Jésuite d'Abidjan (UJA) — CERAP (Centre de Recherche et d'Action pour la Paix) | paramètres `institution.name` / `institution.short` |
| Informations légales (pages publiques) | adresse, e-mail et téléphone ci-dessous repris dans `legal.*` ; représentant légal, hébergeur, DPO : **vides** (non publiés) | Super administration → Paramètres |
| Adresse | 15, avenue Jean Mermoz, Cocody, 08 BP 2088 Abidjan 08, Côte d'Ivoire | service « Secrétariat universitaire » (UniSupport) |
| Contacts | secretariat.universitaire@cerap-inades.org · (+225) 27 22 40 47 20 · WhatsApp (+225) 07 09 26 67 66 | idem |
| Domaines et licences | **Sciences Juridiques, Politiques et de l'Administration** : Droit et Éthique, Droit Privé, Droit Public, Sciences Politiques · **Sciences Économiques et de Gestion** : Finance et Comptabilité, Économie, Management des Organisations et des Projets, Marketing et Communication · **Agro-Bachelor** : Filières Agricoles et Agroalimentaires Durables · **Génie Informatique** : Systèmes Informatiques et Logiciels (SIL), Systèmes Informatiques Réseaux et Télécommunications (SIRT) | tables `faculties`, `departments`, `programs` |
| Niveaux | Licence 1 à 3, Master 1 et 2 | table `levels` |

Masters publiés (non chargés dans la base, à ajouter si besoin) : Droit des Affaires, Droit Privé, Droit Public, Économétrie et statistique, MBA Entrepreneuriat et Développement Durable (jour) ; Droits de l'Homme et Action Humanitaire, Relations internationales et diplomatie, Gestion des Conflits et de Paix, Sécurité Internationale et Stratégie, Management des Organisations et des Projets, Gouvernance et RSE, Éthique Économique et Développement Durable, Finance Banque et Assurance, Comptabilité Contrôle et Audit, Gestion des Territoires et Développement Local (soir).

## Éditeur : projet étudiant « Jeune Riche » (16/12/2026)

UniConnect est un **projet étudiant** réalisé par **Jeune Riche** (étudiants en informatique), pas un service officiel de l'UJA. Les pages légales l'indiquent en tête (`legal.notice`) et nomment Jeune Riche comme éditeur. Les coordonnées de l'UJA ne figurent plus dans les informations légales (elles restent dans le service « Secrétariat universitaire »). Représentant légal, adresse, contact et hébergeur de l'éditeur : **à renseigner**.

## Données réelles : emploi du temps L3 SIRT (semaine 13, 14 → 19/12/2026)

Les 15 créneaux de la semaine sont repris tels quels de l'emploi du temps officiel (groupe `SIRT-L3`). Salle non indiquée → « Salle à préciser ». Enseignants (Mme Dembélé, Dr Linda Vallée, Ing. Ouloby) : comptes **suspendus**, servant uniquement à afficher le nom. Examens, devoirs et langue : « Équipe pédagogique L3 SIRT » (compte non nominatif). Hypothèse : « Trait Sign » = « Traitement du signal ».

## Ce qui reste de la démonstration (et est signalé comme tel)

- Les **comptes** `@demo.uniconnect.ci`, les cours, devoirs, notes, présences, messages et l'emploi du temps : **inventés**. Ils sont rattachés à la licence SIL pour avoir un parcours complet à montrer ; les vrais intitulés de cours de la maquette pédagogique de l'UJA **ne sont pas publiés** sur les pages lues.
- Les annonces, événements et offres d'exemple portent le préfixe **« [Démo] »** et ne sont plus marqués comme venant de l'université. Les entreprises citées sont fictives.
- Le **plan du campus** (bâtiments, salles) est un exemple : le vrai plan n'a pas été fourni.
- Le logo officiel du CERAP n'est **pas** installé : il appartient à l'établissement. Le Super Administrateur peut le téléverser (Super administration → Identité visuelle), il s'affichera partout.

## Informations non publiées ou contradictoires (à confirmer auprès du secrétariat)

- **Frais de scolarité** : dans une image ou une page non lue ; **durées**, **horaires du secrétariat** et **calendrier académique 2026-2027** : non indiqués.
- **Date du dernier test d'entrée 2026-2027** : le site donne trois dates différentes selon la page (5 août, 5 septembre et 18 septembre 2026). Aucune n'a été reprise.
- Deux adresses électroniques coexistent sur le site (`info@` et `secretariat.universitaire@`).
- Les pages « Licence » ont 3 pages dont seule la première a été lue ; d'autres filières peuvent exister.
- Pour de vraies données (étudiants, emplois du temps, cours), utiliser les **imports CSV** décrits dans [IMPORT.md](IMPORT.md) à partir des fichiers de la scolarité.

## Sources

- https://cerap-inades.org/ (accueil, coordonnées)
- https://cerap-inades.org/index.php/programmes/universitaires/licence
- https://cerap-inades.org/index.php/programmes/universitaires/master
- https://cerap-inades.org/index.php/autres-actualites/295-ouverture-des-inscriptions-pour-le-dernier-test-d-entree-2026-2027-a-l-uja
