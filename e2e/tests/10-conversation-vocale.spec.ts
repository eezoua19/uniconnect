import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNTS, apiLogin, trackErrors } from './helpers';

// Conversation mains libres. VRAI dans ce test : le vrai Chrome, un faux micro qui diffuse un fichier WAV (une « phrase » de 1,6 s
// puis du silence), l'enregistrement réel (MediaRecorder), la détection de silence, la conversion WAV, la synthèse vocale du navigateur,
// la réécoute. SIMULÉ : la réponse du serveur /api/assist/voice (aucun appel à Gemini) — la transcription réelle est vérifiée à part.
const WAV = path.resolve(__dirname, '../../.e2e-data/phrase.wav');
const SILENCE = path.resolve(__dirname, '../../.e2e-data/silence.wav');
function wav(file: string, voiced: boolean) {
  const rate = 16000, sec = 8, pcm = Buffer.alloc(rate * sec * 2);
  if (voiced) for (let i = 0; i < rate * 1.6; i++) { const t = i / rate; const v = 0.45 * Math.sin(2 * Math.PI * 220 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t)); pcm.writeInt16LE(Math.round(v * 32767), i * 2); }
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat([h, pcm]));
}
test.beforeAll(() => { wav(WAV, true); wav(SILENCE, false); });
const stubs = async (page: any, voiceCalls: number[]) => {
  await page.route('**/api/assist/status', (r: any) => r.fulfill({ json: { mode: 'ai', voice: true, quota: { used: 0, limit: 40 } } }));
  await page.route('**/api/assist/voice', async (r: any) => {
    const body = r.request().postDataJSON();
    voiceCalls.push(Math.round((body.audio?.length ?? 0) * 0.75));   // taille approximative du WAV envoyé
    await r.fulfill({ json: { conversation_id: 1, transcript: 'Quand sont mes examens ?', message: { role: 'assistant', content: 'Votre prochain examen est Algorithmique.', mode: 'ai' } } });
  });
};
const flags = (file: string) => ({ permissions: ['microphone' as const], launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${file}%noloop`] } });

test.use(flags(WAV));
test('écoute, fin de phrase détectée seule, réponse parlée (bouche animée), réécoute, puis arrêt par « Terminer »', async ({ page }) => {
    const errors = trackErrors(page); const voiceCalls: number[] = [];
    await apiLogin(page, ACCOUNTS.student); await stubs(page, voiceCalls);
    await page.goto('/');
    await page.locator('.mascot').click();
    await page.getByRole('button', { name: 'Parler avec Uni' }).click();
    await expect(page.getByRole('status').filter({ hasText: /vous écoute/ })).toBeVisible();
    // la phrase part toute seule (aucun clic), la réponse s'affiche
    await expect(page.getByText('Votre prochain examen est Algorithmique.').first()).toBeVisible({ timeout: 20_000 });
    expect(voiceCalls[0], 'le WAV envoyé doit contenir ≈ 2-4 s de voix, pas 20 s').toBeLessThan(16000 * 2 * 6);
    // la bouche bouge pendant la lecture à voix haute si le navigateur a une voix (sinon on le dit sans échouer à tort)
    const talked = await page.locator('.mascot[data-talking="1"]').first().waitFor({ timeout: 4000 }).then(() => true, () => false);
    test.info().annotations.push({ type: 'bouche animée observée', description: String(talked) });
    // il réécoute après avoir parlé : un 2e envoi arrive sans aucun clic
    await expect.poll(() => voiceCalls.length, { timeout: 40_000 }).toBeGreaterThanOrEqual(2);
    await page.getByRole('button', { name: 'Terminer' }).click();
    const n = voiceCalls.length;
    await expect(page.getByRole('button', { name: 'Parler avec Uni' })).toBeVisible();
    await page.waitForTimeout(6000);
    expect(voiceCalls.length, 'plus aucun envoi après « Terminer »').toBeLessThanOrEqual(n);
    await expect(page.getByRole('status').filter({ hasText: /vous écoute/ })).toHaveCount(0);
    expect(errors, errors.join(' | ')).toEqual([]);
  });
