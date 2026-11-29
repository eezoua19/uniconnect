# Importer les données de l'université

Deux imports CSV existent. Les deux suivent la même règle : **vérification d'abord, écriture ensuite, tout ou rien** (une seule ligne fausse ⇒ rien n'est modifié), avec trace dans le journal d'audit.

## 1. Emploi du temps — *Planning → Importer (CSV)*

Permission requise : `planning.manage` (responsable administratif, administrateur…).

| Colonne | Obligatoire | Contenu |
|---|---|---|
| `date` | oui | `AAAA-MM-JJ` ou `JJ/MM/AAAA` |
| `debut`, `fin` | oui | `HH:MM` (heure d'Abidjan) |
| `type` | oui | `CM`, `TD`, `TP` ou `EXAMEN` |
| `matiere` | oui | **code** ou nom exact de la matière |
| `enseignant` | oui | **e-mail** d'un enseignant actif |
| `salle` | oui | code ou nom exact de la salle |
| `groupe` | oui | nom du groupe de l'année en cours |
| `filiere`, `niveau` | si ambigu | pour distinguer deux groupes de même nom |
| `note` | non | remarque affichée sur le créneau |

- Le séparateur `;` ou `,` est détecté ; les fichiers Excel (Windows-1252) sont lus correctement.
- **Vérifications** : formats, existence de la matière/de l'enseignant/de la salle/du groupe, matière cohérente avec la filière et le niveau du groupe, durée ≤ 8 h, **conflits de salle, d'enseignant et de groupe** avec le planning existant **et à l'intérieur du fichier**.
- **Réimport sans risque** : un créneau identique déjà présent est ignoré (« déjà présent »), jamais dupliqué.
- Les étudiants du groupe reçoivent **une seule notification** par groupe (pas une par créneau).
- Limites : 1 000 créneaux et 300 000 caractères par fichier.

## 2. Inscriptions — *Administration → Utilisateurs → Importer les inscriptions (CSV)*

Permission requise : `users.manage`, **et mot de passe récent** pour l'écriture (la vérification à blanc n'en demande pas).

Colonnes : `matricule` (ou `email`), `filiere`, `niveau`, `groupe` (facultatif). Filière et niveau par **code ou nom**.

- Ce fichier **ne crée aucun compte** : les étudiants doivent déjà s'être inscrits. Il leur attribue filière, niveau et groupe, ce qui ouvre leur emploi du temps, leurs cours et les réponses de l'assistant.
- Un compte qui n'est pas un compte **étudiant** est refusé ; un étudiant présent deux fois dans le fichier est signalé.
- Si la filière change sans groupe indiqué, l'ancien groupe devenu incohérent est retiré.
- Limite : 5 000 lignes.

## Ce qui n'est pas couvert
- Import des **notes/résultats** et création **en masse de comptes** (pas implémentés).
- Aucun import n'a été essayé avec un fichier réel de votre université : les tests utilisent des données de démonstration.
