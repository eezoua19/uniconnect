import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNTS, apiLogin, trackErrors } from './helpers';

// Conversation mains libres, micro SILENCIEUX. VRAI dans ce test : le vrai Chrome, un faux micro qui diffuse un fichier WAV (une « phrase » de 1,6 s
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

test.use(flags(SILENCE));
test('personne ne parle : la conversation se termine d’elle-même et rien n’est envoyé', async ({ page }) => {
    const voiceCalls: number[] = [];
    await apiLogin(page, ACCOUNTS.student); await stubs(page, voiceCalls);
    await page.goto('/');
    await page.locator('.mascot').click();
    await page.getByRole('button', { name: 'Parler avec Uni' }).click();
    await expect(page.getByText(/Je n’ai entendu personne/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Parler avec Uni' })).toBeVisible();
    expect(voiceCalls.length).toBe(0);
  });
