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

const WEEK = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];

/**
 * Moment annoncé dans un message (« Salle C3 demain à 15h », « examen lundi 8h30 », « dans 2 h »), compris par rapport au jour où il a été écrit.
 * Sert seulement à proposer une heure de rappel, que la personne voit et peut changer. Rien de clair, ou déjà passé : null.
 */
export function findWhen(text: string | null | undefined, sentIso: string, now = new Date()): Date | null {
  const t = (text ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/’/g, "'");
  const sent = new Date(sentIso);
  const ok = (d: Date) => (!Number.isNaN(d.getTime()) && d > now ? d : null);
  const rel = /\bdans (\d{1,3}) ?(h|heures?|min|minutes?)\b/.exec(t);
  if (rel) return ok(new Date(sent.getTime() + Number(rel[1]) * (rel[2].startsWith('h') ? 3600_000 : 60_000)));

  let time: [number, number] | null = null;
  for (const m of t.matchAll(/(?<![\d:/.,])(?:(\d{1,2}) ?h(?: ?([0-5]\d))?|(\d{1,2}):([0-5]\d))(?![\p{L}\d:])/gu)) {
    const h = Number(m[1] ?? m[3]), lead = t.slice(0, m.index);
    // « 2h de cours », « pendant 8h » : une durée, pas une heure
    if (h > 23 || /\b(pendant|duree|duree de|en) $/.test(lead) || (h < 6 && !/\b(a|vers|des|pour) $/.test(lead))) continue;
    time = [h, Number(m[2] ?? m[4] ?? 0)]; break;
  }
  if (!time && /\bmidi\b/.test(t) && !/apres-midi/.test(t)) time = [12, 0];

  const day = new Date(sent.getFullYear(), sent.getMonth(), sent.getDate());
  const at = (offset: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset, ...(time ?? [8, 0]));
  const num = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/.exec(t);
  const named = new RegExp(`(?<!\\d)(\\d{1,2})(?:er)? (${MONTHS.join('|')})\\b(?: (\\d{4}))?`).exec(t);
  const date = num ? { d: Number(num[1]), m: Number(num[2]) - 1, y: num[3] } : named ? { d: Number(named[1]), m: MONTHS.indexOf(named[2]), y: named[3] } : null;
  if (date && date.m >= 0 && date.m < 12 && date.d >= 1 && date.d <= 31) {
    const make = (y: number) => new Date(y, date.m, date.d, ...(time ?? [8, 0]));
    const given = date.y ? Number(date.y.length === 2 ? `20${date.y}` : date.y) : null;
    const r = make(given ?? day.getFullYear());
    if (r.getMonth() !== date.m) return null;   // 31 février
    return ok(!given && r < day ? make(day.getFullYear() + 1) : r);
  }
  if (/\bapres[- ]demain\b/.test(t)) return ok(at(2));
  if (/\bdemain\b/.test(t)) return ok(at(1));
  const wd = new RegExp(`\\b(${WEEK.join('|')})\\b`).exec(t);
  if (wd) { const r = at((WEEK.indexOf(wd[1]) - day.getDay() + 7) % 7); return ok(r <= sent ? at((WEEK.indexOf(wd[1]) - day.getDay() + 7) % 7 + 7) : r); }
  if (!time) return null;
  return ok(/\b(aujourd'hui|ce soir|ce matin)\b/.test(t) || at(0) > sent ? at(0) : at(1));
}

/** Citation en cours de frappe juste avant le curseur : « @aw » → { start, query }. */
export function mentionQuery(text: string, caret: number) {
  const m = /(?:^|[\s(])@([\p{L}'’-]*(?: [\p{L}'’-]*)?)$/u.exec(text.slice(0, caret));
  return m ? { start: caret - m[1].length - 1, query: m[1].toLowerCase() } : null;
}
