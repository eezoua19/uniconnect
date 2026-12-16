import { describe, expect, test } from 'vitest';
import { fmtSize, initials, qs, safeHref } from './api';

describe('safeHref : seuls les liens http(s) deviennent cliquables', () => {
  test.each([
    ['https://github.com/exemple', 'https://github.com/exemple'],
    ['http://cerap-inades.org', 'http://cerap-inades.org'],
    ['javascript:alert(1)', undefined],
    ['data:text/html,<script>alert(1)</script>', undefined],
    ['JaVaScRiPt:alert(1)', undefined],
    ['vbscript:msgbox', undefined],
    ['/chemin/relatif', undefined],
    ['', undefined],
    [null, undefined],
  ])('%s → %s', (input, expected) => expect(safeHref(input)).toBe(expected));
});

describe('qs : paramètres de requête', () => {
  test('ignore les valeurs vides, garde 0 et false', () => {
    expect(qs({ q: 'réseaux', kind: '', page: 0, mine: false, x: null, y: undefined })).toBe('?q=r%C3%A9seaux&page=0&mine=false');
  });
  test('rien à envoyer : chaîne vide', () => expect(qs({ q: '' })).toBe(''));
});

describe('formatage', () => {
  test('initiales en majuscules, tolère les noms manquants', () => {
    expect(initials('kévin', 'n’guessan')).toBe('KN');
    expect(initials(undefined, 'Koffi')).toBe('K');
  });
  test('tailles de fichier lisibles', () => {
    expect(fmtSize(512)).toBe('512 o');
    expect(fmtSize(2048)).toBe('2 Ko');
    expect(fmtSize(5 * 1048576)).toBe('5.0 Mo');
    expect(fmtSize(0)).toBe('');
  });
});
