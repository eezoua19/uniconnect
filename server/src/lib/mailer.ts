import nodemailer, { type Transporter } from 'nodemailer';
import { all, run, now } from '../db.ts';
import { config } from '../config.ts';

/**
 * Envoi des e-mails de la file `mail_outbox`.
 *  - BREVO_API_KEY      → envoi réel par l'API HTTP de Brevo (gratuit : 300 e-mails / jour). Prioritaire sur SMTP_URL.
 *                         Utile chez les hébergeurs qui bloquent les ports SMTP (Render gratuit bloque 25, 465 et 587).
 *  - SMTP_URL vide      → rien n'est envoyé : les messages restent au statut « dev » (consultables par l'administration).
 *  - SMTP_URL=json      → transport factice sans réseau (tests, démonstration) : le message est « envoyé » en mémoire.
 *  - SMTP_URL=smtps://…  → transport SMTP réel (nodemailer).
 * Chaque message est retenté jusqu'à MAX_ATTEMPTS fois avant d'être marqué « failed ».
 */
const MAX_ATTEMPTS = 5;
let transport: Transporter | null = null;
let transportFor = '';
let running = false;
export const sentLog: { to: string; subject: string }[] = []; // utile aux tests du transport « json »

/** Un moyen d'envoi réel ou factice est-il configuré ? Sinon les e-mails restent dans la file locale (statut « dev »). */
export const mailEnabled = () => !!(config.brevo.apiKey || config.smtp.url);
export const mailProvider = () => (config.brevo.apiKey ? 'brevo' : config.smtp.url === 'json' ? 'json' : config.smtp.url ? 'smtp' : 'none');

const fromHeader = () => process.env.MAIL_FROM ?? 'UniConnect <no-reply@uniconnect.local>';

/** « Nom <adresse> » ou « adresse » → expéditeur au format Brevo. */
export function parseFrom(from: string): { name?: string; email: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (m) return m[1] ? { name: m[1], email: m[2].trim() } : { email: m[2].trim() };
  return { email: from.trim() };
}

async function sendWithBrevo(to: string, subject: string, text: string): Promise<string | null> {
  const r = await fetch(config.brevo.baseUrl + '/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': config.brevo.apiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: parseFrom(fromHeader()), to: [{ email: to }], subject, textContent: text }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) {
    let detail = '';
    try { const j: any = await r.json(); detail = j?.message ?? j?.code ?? ''; } catch { /* corps vide ou non JSON */ }
    throw new Error(`Brevo ${r.status}${detail ? ' : ' + detail : ''}`);
  }
  // Brevo répond { messageId } quand il accepte le message : c'est la référence qui prouve l'envoi
  try { const j: any = await r.json(); return j?.messageId ? String(j.messageId).slice(0, 200) : null; } catch { return null; }
}

function getTransport(): Transporter | null {
  const url = config.smtp.url;
  if (!url) return null;
  if (transport && transportFor === url) return transport;
  transport = url === 'json' ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport({ url, connectionTimeout: 10_000, socketTimeout: 15_000 });
  transportFor = url;
  return transport;
}

export async function flushMail(limit = 20) {
  if (!mailEnabled() || running) return { sent: 0, failed: 0 };
  running = true;   // un seul envoi à la fois : l'envoi immédiat et le planificateur ne doivent pas expédier deux fois le même message
  try {
    const useBrevo = !!config.brevo.apiKey;
    const t = useBrevo ? null : getTransport();
    const rows = all<any>("SELECT * FROM mail_outbox WHERE status = 'queued' AND attempts < ? ORDER BY id LIMIT ?", MAX_ATTEMPTS, limit);
    let sent = 0, failed = 0;
    for (const m of rows) {
      try {
        let providerId: string | null = null;
        if (useBrevo) providerId = await sendWithBrevo(m.to_email, m.subject, m.body);
        else { const info: any = await t!.sendMail({ from: fromHeader(), to: m.to_email, subject: m.subject, text: m.body }); providerId = info?.messageId ? String(info.messageId).slice(0, 200) : null; }
        run("UPDATE mail_outbox SET status = 'sent', sent_at = ?, attempts = attempts + 1, last_error = NULL, provider_id = ? WHERE id = ?", now(), providerId, m.id);
        if (!useBrevo && config.smtp.url === 'json') sentLog.push({ to: m.to_email, subject: m.subject });
        sent++;
      } catch (e: any) {
        const attempts = m.attempts + 1;
        run('UPDATE mail_outbox SET attempts = ?, last_error = ?, status = ? WHERE id = ?', attempts, String(e?.message ?? e).slice(0, 300), attempts >= MAX_ATTEMPTS ? 'failed' : 'queued', m.id);
        failed++;
        // Visible dans les journaux de l'hébergeur (sans l'adresse du destinataire) : sinon l'échec n'apparaît que dans la base
        console.error(`[mail] envoi impossible (message ${m.id}, essai ${attempts}/${MAX_ATTEMPTS}) : ${String(e?.message ?? e).replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[adresse masquée]').slice(0, 200)}`);
      }
    }
    return { sent, failed };
  } finally { running = false; }
}

/** Envoi sans attendre le planificateur (60 s) : pour les codes de confirmation, que l'utilisateur attend devant l'écran. */
export function flushMailSoon() {
  if (config.env === 'test' || !mailEnabled()) return;
  setImmediate(() => { flushMail().catch((e) => console.error('[mail]', e?.message)); });
}

/** Vide toute la file (envoi en masse) : lots successifs jusqu'à ce qu'il n'y ait plus rien à expédier. */
export function flushMailAll() {
  if (config.env === 'test' || !mailEnabled()) return;
  setImmediate(async () => {
    try { for (let i = 0; i < 400; i++) { if (running) { await new Promise((ok) => setTimeout(ok, 1000)); continue; } const r = await flushMail(50); if (r.sent + r.failed === 0) break; } }
    catch (e: any) { console.error('[mail]', e?.message); }
  });
}
