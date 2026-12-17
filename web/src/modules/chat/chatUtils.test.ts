import { describe, expect, test } from 'vitest';
import { dayLabel, groupReactions, listStamp, previewText, tickFor, STATUS_BG } from './chatUtils';

describe('Messagerie : accusés d’envoi, de réception et de lecture', () => {
  test('en attente, échec, envoyé (✓), reçu (✓✓), lu (✓✓ coloré)', () => {
    expect(tickFor({ id: 'tmp-1', pending: true }, 0, 0)).toBe('pending');
    expect(tickFor({ id: 'tmp-1', failed: true }, 0, 0)).toBe('failed');
    expect(tickFor({ id: 10 }, 9, 5)).toBe('sent');
    expect(tickFor({ id: 10 }, 10, 5)).toBe('delivered');
    expect(tickFor({ id: 10 }, 12, 10)).toBe('read');
  });
});

describe('Messagerie : liste des discussions', () => {
  test('aperçu : texte, photo, fichier, message supprimé, conversation vide', () => {
    expect(previewText({ body: 'Salut' })).toBe('Salut');
    expect(previewText({ body: null, has_file: 1, file_mime: 'image/png' })).toBe('📷 Photo');
    expect(previewText({ body: null, has_file: true, file_mime: 'application/pdf' })).toBe('📎 Fichier');
    expect(previewText({ body: null })).toBe('Message supprimé');
    expect(previewText(null)).toBe('Nouvelle conversation');
  });
  test('horodatage : heure aujourd’hui, « Hier », jour de la semaine, puis date courte', () => {
    const now = new Date('2026-12-16T15:00:00Z'); // Abidjan = UTC
    expect(listStamp('2026-12-16T09:05:00Z', now)).toBe('09:05');
    expect(listStamp('2026-12-15T22:00:00Z', now)).toBe('Hier');
    expect(listStamp('2026-12-12T10:00:00Z', now)).toMatch(/^sam/);
    expect(listStamp('2026-11-02T10:00:00Z', now)).toBe('02/11/26');
    expect(dayLabel('2026-12-16T08:00:00Z', now)).toBe('Aujourd’hui');
    expect(dayLabel('2026-12-15T08:00:00Z', now)).toBe('Hier');
  });
  test('réactions regroupées par emoji, avec la sienne repérée', () => {
    expect(groupReactions([{ user_id: 1, emoji: '❤️' }, { user_id: 2, emoji: '❤️' }, { user_id: 3, emoji: '👍' }], 2))
      .toEqual([{ emoji: '❤️', count: 2, mine: true }, { emoji: '👍', count: 1, mine: false }]);
    expect(groupReactions(undefined, 1)).toEqual([]);
  });
  test('statuts : les fonds proposés correspondent à la liste validée par le serveur', () => {
    expect(Object.keys(STATUS_BG)).toEqual(['marial', 'nuit', 'ambre', 'vert', 'corail', 'violet']);
  });
});
