import { fmtDate, fmtTime } from '../../lib/api';

/** État d'un message envoyé : en attente, envoyé (✓), reçu (✓✓) ou lu (✓✓ coloré). */
export type Tick = 'pending' | 'failed' | 'sent' | 'delivered' | 'read';

export function tickFor(m: { id: number | string; pending?: boolean; failed?: boolean }, othersDelivered: number, othersRead: number): Tick {
  if (m.failed) return 'failed';
  if (m.pending || typeof m.id !== 'number') return 'pending';
  if (othersRead >= m.id) return 'read';
  if (othersDelivered >= m.id) return 'delivered';
  return 'sent';
}

export const TICK_LABEL: Record<Tick, string> = { pending: 'Envoi en cours', failed: 'Échec de l’envoi', sent: 'Envoyé', delivered: 'Reçu', read: 'Lu' };

/** Aperçu du dernier message dans la liste des discussions. */
export function previewText(last: { body: string | null; has_file?: boolean | number; file_mime?: string | null; poll?: boolean | number } | null) {
  if (!last) return 'Nouvelle conversation';
  if (last.poll && last.body) return `📊 ${last.body}`;
  if (last.body) return last.body;
  if (last.has_file) return last.file_mime?.startsWith('image/') ? '📷 Photo' : isVoice(last.file_mime) ? '🎤 Message vocal' : '📎 Fichier';
  return 'Message supprimé';
}

/** Messages vocaux : fichier audio dont le nom « vocal-12s.webm » porte la durée (les enregistrements du navigateur n'en contiennent pas). */
export const VOICE_MAX_SECONDS = 300;
export const isVoice = (mime?: string | null) => !!mime?.startsWith('audio/');
export const voiceFileName = (seconds: number, ext: string) => `vocal-${Math.max(1, Math.round(seconds))}s.${ext}`;
export function voiceSeconds(name?: string | null) {
  const m = /^vocal-(\d{1,4})s\./.exec(name ?? '');
  return m ? Number(m[1]) : null;
}
export const voiceExt = (mime: string) => (mime.startsWith('audio/mp4') ? 'm4a' : mime.startsWith('audio/ogg') ? 'ogg' : 'webm');
export function fmtClock(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
/** Distance de glissement (en pixels) à partir de laquelle le message est cité. */
export const SWIPE_REPLY_PX = 56;

const DAY = 86400_000;
const dayKey = (d: Date) => fmtDate(d.toISOString(), { year: 'numeric', month: '2-digit', day: '2-digit' });

/** Heure (aujourd'hui), « Hier », jour de la semaine (7 derniers jours) ou date courte : comme les messageries mobiles. */
export function listStamp(iso: string | null | undefined, now = new Date()) {
  if (!iso) return '';
  const d = new Date(iso);
  if (dayKey(d) === dayKey(now)) return fmtTime(iso);
  if (dayKey(d) === dayKey(new Date(now.getTime() - DAY))) return 'Hier';
  if (now.getTime() - d.getTime() < 6 * DAY) return fmtDate(iso, { weekday: 'short' });
  return fmtDate(iso, { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** Séparateur de jour dans le fil : « Aujourd’hui », « Hier » ou la date complète. */
export function dayLabel(iso: string, now = new Date()) {
  const d = new Date(iso);
  if (dayKey(d) === dayKey(now)) return 'Aujourd’hui';
  if (dayKey(d) === dayKey(new Date(now.getTime() - DAY))) return 'Hier';
  return fmtDate(iso, { weekday: 'long', day: 'numeric', month: 'long' });
}

export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
export const EMOJIS = ['😀', '😂', '😅', '😊', '😍', '🥳', '😎', '🤔', '😮', '😢', '🙏', '👍', '👏', '💪', '🔥', '❤️', '🎉', '✅', '📚', '💻', '☕', '🚀', '⚽', '🙌'];

/** Regroupe les réactions par emoji : [{ emoji, count, mine }]. */
export function groupReactions(list: { user_id: number; emoji: string }[] | undefined, me: number) {
  const out = new Map<string, { emoji: string; count: number; mine: boolean }>();
  for (const r of list ?? []) {
    const g = out.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false };
    g.count++; if (r.user_id === me) g.mine = true;
    out.set(r.emoji, g);
  }
  return [...out.values()];
}

/** Fonds proposés pour un statut texte (palette fermée, validée côté serveur). */
export const STATUS_BG: Record<string, { bg: string; fg: string; label: string }> = {
  marial: { bg: 'linear-gradient(160deg, #1F5FD1, #0A2A5C)', fg: '#fff', label: 'Bleu marial' },
  nuit: { bg: 'linear-gradient(160deg, #041F48, #12408F)', fg: '#fff', label: 'Bleu nuit' },
  ambre: { bg: '#FFB020', fg: '#041F48', label: 'Ambre' },
  vert: { bg: 'linear-gradient(160deg, #2E9E6E, #1E7A52)', fg: '#fff', label: 'Vert' },
  corail: { bg: 'linear-gradient(160deg, #E0533D, #B23A2A)', fg: '#fff', label: 'Corail' },
  violet: { bg: 'linear-gradient(160deg, #7A3FC2, #4E2A8A)', fg: '#fff', label: 'Violet' },
};

/** Découpe un texte en morceaux : lien, membre cité (« @Prénom Nom », « @tous ») ou texte simple. */
export function richParts(text: string, names: string[]) {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const who = names.length ? `|@(?:${[...names, 'tous'].sort((a, b) => b.length - a.length).map(esc).join('|')})(?![\\p{L}\\p{N}])` : '';
  const re = new RegExp(`https?://[^\\s<>"'\`]+${who}`, 'giu');
  const out: { kind: 'text' | 'link' | 'mention'; text: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    const link = /^https?:/i.test(m[0]);
    const t = link ? m[0].replace(/[.,;:!?)\]}»’]+$/, '') : m[0];
    if (link && !URL.canParse(t)) continue;
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index) });
    out.push({ kind: link ? 'link' : 'mention', text: t });
    at = m.index + t.length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

/** Citation en cours de frappe juste avant le curseur : « @aw » → { start, query }. */
export function mentionQuery(text: string, caret: number) {
  const m = /(?:^|[\s(])@([\p{L}'’-]*(?: [\p{L}'’-]*)?)$/u.exec(text.slice(0, caret));
  return m ? { start: caret - m[1].length - 1, query: m[1].toLowerCase() } : null;
}
