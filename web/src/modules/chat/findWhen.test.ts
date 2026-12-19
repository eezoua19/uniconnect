import { describe, expect, test } from 'vitest';
import { findWhen } from './chatUtils';

// Samedi 19 décembre 2026, 10 h (heure de l'appareil)
const sent = new Date(2026, 11, 19, 10, 0).toISOString();
const now = new Date(2026, 11, 19, 10, 5);
const at = (text: string, n = now) => {
  const d = findWhen(text, sent, n);
  return d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

describe('heure annoncée dans un message', () => {
  test.each([
    ['Salle C3 à 15h', '2026-12-19 15:00'],
    ['Salle C3 à 15 h 30', '2026-12-19 15:30'],
    ['RDV 15:45 devant la bibliothèque', '2026-12-19 15:45'],
    ['On commence à 8h', '2026-12-20 8:00'],              // 8 h est passé aujourd'hui
    ['Demain 9h30 amphi A', '2026-12-20 9:30'],
    ['Après-demain à 14h', '2026-12-21 14:00'],
    ['Examen lundi 8h', '2026-12-21 8:00'],
    ['Réunion samedi à 9h', '2026-12-26 9:00'],           // ce samedi est entamé
    ['Réunion samedi à 16h', '2026-12-19 16:00'],
    ['À rendre le 22/12', '2026-12-22 8:00'],
    ['Soutenance le 5 janvier à 10h', '2027-1-5 10:00'],
    ['Pause midi', '2026-12-19 12:00'],
    ['Je passe dans 2h', '2026-12-19 12:00'],
    ['Dans 45 minutes', '2026-12-19 10:45'],
  ])('%s', (text, expected) => expect(at(text)).toBe(expected));

  test.each(['Bonjour à tous', '2h de cours', 'Il a dormi pendant 8h', 'Note : 12/20', 'le 31/02', 'https://exemple.ci:8080/a', 'Il a eu 15 hier', ''])('rien à proposer : %s', (text) => expect(at(text)).toBeNull());

  test('compris par rapport au jour du message, et jamais dans le passé', () => {
    expect(at('Demain à 15h', new Date(2026, 11, 20, 9))).toBe('2026-12-20 15:00');
    expect(at('Demain à 15h', new Date(2026, 11, 21, 9))).toBeNull();
  });
});
