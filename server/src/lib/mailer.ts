import nodemailer, { type Transporter } from 'nodemailer';
import { all, run, now } from '../db.ts';
import { config } from '../config.ts';

/**
 * Envoi des e-mails de la file `mail_outbox`.
 *  - SMTP_URL vide      → rien n'est envoyé : les messages restent au statut « dev » (consultables par l'administration).
 *  - SMTP_URL=json      → transport factice sans réseau (tests, démonstration) : le message est « envoyé » en mémoire.
 *  - SMTP_URL=smtps://…  → transport SMTP réel (nodemailer).
 * Chaque message est retenté jusqu'à MAX_ATTEMPTS fois avant d'être marqué « failed ».
 */
const MAX_ATTEMPTS = 5;
let transport: Transporter | null = null;
let transportFor = '';
export const sentLog: { to: string; subject: string }[] = []; // utile aux tests du transport « json »

function getTransport(): Transporter | null {
  const url = config.smtp.url;
  if (!url) return null;
  if (transport && transportFor === url) return transport;
  transport = url === 'json' ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport({ url, connectionTimeout: 10_000, socketTimeout: 15_000 });
  transportFor = url;
  return transport;
}

export async function flushMail(limit = 20) {
  const t = getTransport();
  if (!t) return { sent: 0, failed: 0 };
  const rows = all<any>("SELECT * FROM mail_outbox WHERE status = 'queued' AND attempts < ? ORDER BY id LIMIT ?", MAX_ATTEMPTS, limit);
  let sent = 0, failed = 0;
  for (const m of rows) {
    try {
      await t.sendMail({ from: process.env.MAIL_FROM ?? 'UniConnect <no-reply@uniconnect.local>', to: m.to_email, subject: m.subject, text: m.body });
      run("UPDATE mail_outbox SET status = 'sent', sent_at = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?", now(), m.id);
      if (config.smtp.url === 'json') sentLog.push({ to: m.to_email, subject: m.subject });
      sent++;
    } catch (e: any) {
      const attempts = m.attempts + 1;
      run('UPDATE mail_outbox SET attempts = ?, last_error = ?, status = ? WHERE id = ?', attempts, String(e?.message ?? e).slice(0, 300), attempts >= MAX_ATTEMPTS ? 'failed' : 'queued', m.id);
      failed++;
    }
  }
  return { sent, failed };
}
