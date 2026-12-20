import { describe, expect, test } from 'vitest';
import { chunks } from './speech';
import { dayReading } from '../modules/dashboard/Dashboard';

describe('lecture à voix haute', () => {
  test('découpe par phrases sans dépasser la taille maximale et sans rien perdre', () => {
    const text = 'Première phrase. Deuxième phrase plus longue ! Troisième ? ' + 'mot '.repeat(120);
    const parts = chunks(text, 80);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 80)).toBe(true);
    expect(parts.join(' ').replace(/\s+/g, ' ')).toContain('Première phrase.');
    expect(chunks('   ')).toEqual([]);
  });
  test('« Lire ma journée » : cours du jour seulement, annulés exclus, horaire modifié signalé', () => {
    const week = [
      { subject: 'Algorithmique', room: 'R1', room_name: 'Salle 1', status: 'scheduled', starts_at: '2031-03-10T08:00:00Z', ends_at: '2031-03-10T10:00:00Z' },
      { subject: 'Réseaux', room: 'R2', room_name: 'Salle 2', status: 'modified', starts_at: '2031-03-10T10:30:00Z', ends_at: '2031-03-10T12:00:00Z' },
      { subject: 'Annulé', room: 'R3', status: 'cancelled', starts_at: '2031-03-10T13:00:00Z', ends_at: '2031-03-10T14:00:00Z' },
      { subject: 'Demain', room: 'R1', status: 'scheduled', starts_at: '2031-03-11T08:00:00Z', ends_at: '2031-03-11T10:00:00Z' },
    ];
    const t = dayReading(week, '2031-03-10T07:00:00Z');
    expect(t).toContain('2 cours');
    expect(t).toContain('Algorithmique, salle Salle 1');
    expect(t).toContain('10 heures 30');
    expect(t).toContain('horaire modifié');
    expect(t).not.toContain('Annulé'); expect(t).not.toContain('Demain');
    expect(dayReading([], '2031-03-10T07:00:00Z')).toMatch(/aucun cours/);
  });
});
