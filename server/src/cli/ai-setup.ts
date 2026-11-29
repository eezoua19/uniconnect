// Enregistre votre clé Gemini dans server/.env SANS qu'elle s'affiche ni transite par un tiers : npm run ai:setup -w server
// La saisie est masquée. Seul ce fichier local reçoit la clé ; elle n'est jamais écrite dans le code, les journaux ni le dépôt.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env');

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) return reject(new Error('Ce script doit être lancé dans un terminal interactif.'));
    process.stdout.write(prompt);
    let value = '';
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); process.stdout.write('\n'); return resolve(value.trim()); }
        if (c === '\u0003') { process.stdin.setRawMode(false); process.stdout.write('\n'); return reject(new Error('Annulé.')); }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1); else value += c;
      }
    };
    process.stdin.on('data', onData);
  });
}

function upsert(text: string, key: string, val: string) {
  const line = `${key}=${val}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  return re.test(text) ? text.replace(re, () => line) : `${text.replace(/\s*$/, '\n')}${line}\n`;
}

try {
  const key = await readHidden('Collez votre clé API Gemini (rien ne s\'affiche), puis Entrée : ');
  if (!/^AIza[0-9A-Za-z_-]{35}$/.test(key)) throw new Error(`Cette valeur n'a pas le format d'une clé Gemini (« AIza » + 35 caractères = 39 au total ; vous en avez collé ${key.length}). Recopiez-la avec l'icône de copie, collez UNE seule fois. Rien n'a été écrit.`);
  const check = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (check && check.status === 400) throw new Error('Google refuse cette clé (API_KEY_INVALID). Rien n\'a été écrit.');
  console.log(check ? `Clé acceptée par Google (HTTP ${check.status}).` : 'Google injoignable : la clé n\'a pas pu être vérifiée, elle sera enregistrée telle quelle.');
  let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : fs.readFileSync(path.resolve(envPath, '../.env.example'), 'utf8');
  text = upsert(text, 'AI_PROVIDER', 'gemini');
  text = upsert(text, 'AI_API_KEY', key);
  if (!/^AI_MODEL=\S+/m.test(text)) text = upsert(text, 'AI_MODEL', 'gemini-3.5-flash');
  if (!/^APP_SECRET=\S{32,}/m.test(text)) text = upsert(text, 'APP_SECRET', crypto.randomBytes(36).toString('base64'));
  fs.writeFileSync(envPath, text, { mode: 0o600 });
  console.log('✅ server/.env mis à jour (AI_PROVIDER=gemini, clé enregistrée, APP_SECRET généré si absent).');
  console.log('   Étape suivante : npm run ai:check -w server   (appel réel à Gemini : texte puis PDF)');
  console.log('   Puis redémarrez le serveur. Ne partagez jamais server/.env.');
} catch (e: any) {
  console.error(`❌ ${e?.message}`);
  process.exit(1);
}
