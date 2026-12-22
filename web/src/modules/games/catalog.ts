import type { I } from '../../components/icons';

export type GameId = 'quiz' | 'vf' | 'cartes' | 'pendu' | 'ordre' | 'mots-meles' | 'mots-croises' | 'code' | 'escape';
export interface GameInfo { id: GameId; title: string; blurb: string; kinds: string[]; icon: keyof typeof I; minutes: string }

export const SOLO: GameInfo[] = [
  { id: 'quiz', title: 'Quiz éclair', blurb: 'Dix questions à choix multiples, un chrono et des bonus de série.', kinds: ['qcm'], icon: 'sparkle', minutes: '3 min' },
  { id: 'vf', title: 'Vrai ou faux', blurb: 'Des affirmations enchaînées, avec une explication après chaque réponse.', kinds: ['vf'], icon: 'check', minutes: '2 min' },
  { id: 'cartes', title: 'Cartes mémoire', blurb: 'Retournez les cartes. Celles que vous ratez reviennent plus souvent.', kinds: ['term'], icon: 'book', minutes: '5 min' },
  { id: 'pendu', title: 'Pendu', blurb: 'Retrouvez un terme du cours lettre par lettre, avec un indice.', kinds: ['term'], icon: 'type', minutes: '4 min' },
  { id: 'ordre', title: 'Remettre dans l’ordre', blurb: 'Replacez les étapes d’une procédure ou d’un algorithme.', kinds: ['order'], icon: 'list', minutes: '3 min' },
  { id: 'mots-meles', title: 'Mots mêlés', blurb: 'Retrouvez les termes cachés dans une grille de lettres.', kinds: ['term'], icon: 'grid', minutes: '5 min' },
  { id: 'mots-croises', title: 'Mots croisés', blurb: 'Une grille générée à partir du vocabulaire d’une matière.', kinds: ['term'], icon: 'edit', minutes: '8 min' },
  { id: 'code', title: 'Code & logique', blurb: 'Petits défis de calcul, de binaire et de logique.', kinds: ['puzzle'], icon: 'cog', minutes: '5 min' },
  { id: 'escape', title: 'Escape game de révision', blurb: 'Cinq cadenas à ouvrir avant la fin du temps.', kinds: ['puzzle', 'qcm'], icon: 'lock', minutes: '8 min' },
];
export const soloInfo = (id: string) => SOLO.find((g) => g.id === id);
