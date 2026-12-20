import { describe, expect, test } from 'vitest';
import { shrinkImage } from './shrinkImage';

describe('shrinkImage', () => {
  test('garde le fichier tel quel quand il ne peut pas être décodé ou n\'est pas une image', async () => {
    const txt = new File(['x'], 'a.txt', { type: 'text/plain' });
    expect(await shrinkImage(txt)).toBe(txt);
    const bad = new File(['pas une image'], 'a.jpg', { type: 'image/jpeg' });
    expect(await shrinkImage(bad)).toBe(bad);
  });
});
