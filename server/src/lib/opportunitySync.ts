/**
 * Synchronisation automatique des offres d'emploi.ci dans UniOpportunités.
 *
 * emploi.ci bloque les robots (robots.txt + vérification anti-robots) : on ne l'interroge JAMAIS directement.
 * On lit la page publique « Opportunités d'emploi externes » de l'Agence Emploi Jeunes (agence de l'État),
 * qui reprend les offres de ses sites partenaires, dont emploi.ci, avec le lien vers l'offre d'origine.
 * Le robots.txt de l'AEJ autorise tous les robots. On reste poli : une page toutes les 2 s, User-Agent explicite,
 * et on s'arrête net (sans contournement) si le site renvoie autre chose que sa page normale.
 *
 * Seuls le titre, l'entreprise, le lieu, le type de contrat, les dates et le lien sont repris :
 * l'étudiant lit l'offre complète et postule sur le site d'origine.
 */
import { get, run, tx, now } from '../db.ts';
import { config } from '../config.ts';
import { publish } from './bus.ts';

export const AEJ_URL = 'https://agenceemploijeunes.ci/opportunite';
const USER_AGENT = 'UniConnect/1.0 (projet etudiant UJA ; reprise des offres publiques de l AEJ ; une page toutes les 2 s)';
const DEFAULT_DAYS_OPEN = 30; // sans date d'expiration, une offre reste affichée 30 jours après sa publication

export type ExternalOffer = {
  id: number; titre: string; entreprise: string | null; type_contrat: string | null; secteur: string | null; localisation: string | null;
  date_publication: string | null; date_expiration: string | null; url_externe: string; source: string; source_label: string | null;
};
export type SyncResult = { ok: boolean; at: string; pages: number; seen: number; added: number; removed: number; error?: string };
type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; text(): Promise<string> }>;

const ENTITIES: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", '#039': "'", '#39': "'" };
const decode = (s: string) => s.replace(/&(quot|amp|lt|gt|apos|#039|#39);/g, (_, e) => ENTITIES[e]);

/** Extrait la liste d'offres de la page AEJ (application Inertia : données JSON dans l'attribut data-page). */
export function parseAejPage(html: string): { offers: ExternalOffer[]; lastPage: number; total: number } | null {
  const m = html.match(/data-page="([^"]*)"/);
  if (!m) return null;
  let page: any;
  try { page = JSON.parse(decode(m[1])); } catch { return null; }
  const o = page?.props?.offres;
  if (!o || !Array.isArray(o.data)) return null;
  return { offers: o.data, lastPage: Number(o.last_page) || 1, total: Number(o.total) || o.data.length };
}

/** Stage si l'intitulé ou le contrat le dit, sinon emploi. */
export function kindOf(o: Pick<ExternalOffer, 'titre' | 'type_contrat'>): 'stage' | 'emploi' {
  return /\bstag(e|iaire)s?\b|internship|\bintern\b/i.test(`${o.titre} ${o.type_contrat ?? ''}`) ? 'stage' : 'emploi';
}

const isoDay = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Ligne prête pour la table opportunities, ou null si l'offre est inutilisable (lien non http(s), titre vide…). */
export function toOpportunity(o: ExternalOffer, today = now().slice(0, 10)) {
  let url: URL;
  try { url = new URL(o.url_externe); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const title = (o.titre ?? '').trim();
  if (title.length < 4) return null;
  const label = o.source_label?.trim() || o.source;
  const published = isoDay(o.date_publication);
  const deadline = isoDay(o.date_expiration) ?? addDays(published ?? today, DEFAULT_DAYS_OPEN);
  const facts = [
    published && `Publiée le ${published.split('-').reverse().join('/')} sur ${label}.`,
    o.type_contrat && `Contrat : ${o.type_contrat}.`,
    o.secteur && `Secteur : ${o.secteur}.`,
  ].filter(Boolean).join(' ');
  return {
    external_id: `aej:${o.id}`,
    kind: kindOf(o),
    title: clip(title, 200),
    organization: clip(o.entreprise?.trim() || 'Entreprise non précisée', 160),
    description: `${facts}\nOffre reprise automatiquement de la page « Opportunités d’emploi externes » de l’Agence Emploi Jeunes. Lisez l’offre complète et postulez sur le site d’origine.`.trim(),
    location: o.localisation ? clip(o.localisation.trim(), 160) : null,
    deadline,
    url: url.toString(),
    source: `${label} (via l’Agence Emploi Jeunes)`,
  };
}

/** Compte qui « publie » les offres synchronisées : le premier responsable actif qui valide les opportunités. */
function publisherId(): number | null {
  return get<{ id: number }>(
    `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN role_permissions rp ON rp.role_id = ur.role_id
     JOIN permissions p ON p.id = rp.permission_id WHERE p.code = 'opportunities.approve' AND u.status = 'active' ORDER BY u.id LIMIT 1`,
  )?.id ?? null;
}

const setSetting = (k: string, v: string) => run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);

export function lastSync(): SyncResult | null {
  const v = get<{ value: string }>("SELECT value FROM settings WHERE key = 'opportunities.sync.last'")?.value;
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}

let running = false;
export const isSyncRunning = () => running;

/**
 * Parcourt les pages AEJ filtrées par source (emploi.ci par défaut), de la plus récente à la plus ancienne.
 * Première fois : tout l'historique (jusqu'à maxPages). Ensuite : s'arrête à la première page sans nouveauté.
 */
export async function syncExternalOffers(opts: { fetchImpl?: FetchLike; sources?: string[]; maxPages?: number; delayMs?: number } = {}): Promise<SyncResult> {
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((u, i) => fetch(u, { ...i, signal: AbortSignal.timeout(20_000) }));
  const sources = opts.sources ?? config.opportunitySync.sources;
  const maxPages = opts.maxPages ?? config.opportunitySync.maxPages;
  const delayMs = opts.delayMs ?? config.opportunitySync.delayMs;
  const result: SyncResult = { ok: true, at: now(), pages: 0, seen: 0, added: 0, removed: 0 };
  if (running) return { ...result, ok: false, error: 'Une synchronisation est déjà en cours' };
  running = true;
  try {
    const uid = publisherId();
    if (!uid) throw new Error('Aucun compte actif ne peut publier d’opportunités');
    const firstRun = !lastSync()?.ok;
    const added: { id: number; kind: string; title: string }[] = [];
    for (const source of sources) {
      for (let page = 1; page <= maxPages; page++) {
        if (result.pages > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        const url = `${AEJ_URL}?source=${encodeURIComponent(source)}&page=${page}`;
        const res = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT, accept: 'text/html' } });
        result.pages++;
        const parsed = res.status === 200 ? parseAejPage(await res.text()) : null;
        // Page inattendue (protection anti-robots, maintenance…) : on s'arrête, sans contourner.
        if (!parsed) throw new Error(`Réponse inattendue de l’Agence Emploi Jeunes (HTTP ${res.status}) : synchronisation interrompue`);
        let fresh = 0;
        tx(() => {
          for (const o of parsed.offers) {
            result.seen++;
            const row = toOpportunity(o);
            if (!row || get('SELECT 1 AS x FROM opportunities WHERE external_id = ? OR url = ?', row.external_id, row.url)) continue;
            const id = run(
              `INSERT INTO opportunities(kind, title, organization, description, location, deadline, url, source, external_id, status, submitted_by, reviewed_by, reviewed_at)
               VALUES (?,?,?,?,?,?,?,?,?, 'approved', ?, ?, ?)`,
              row.kind, row.title, row.organization, row.description, row.location, row.deadline, row.url, row.source, row.external_id, uid, uid, now(),
            ).id;
            added.push({ id, kind: row.kind, title: row.title });
            fresh++;
          }
        });
        if (page >= parsed.lastPage || (!firstRun && fresh === 0)) break;
      }
    }
    result.added = added.length;
    // Alertes : seulement pour quelques nouveautés (pas pour l'historique de la première synchronisation)
    if (!firstRun && added.length <= 10) for (const a of added) publish('opportunity.approved', { opportunityId: a.id, kind: a.kind, title: a.title, submittedBy: uid });
    // Ménage : offres synchronisées expirées depuis plus de 30 jours (sauf celles mises en favori)
    result.removed = run(
      `DELETE FROM opportunities WHERE external_id IS NOT NULL AND deadline < ?
         AND NOT EXISTS (SELECT 1 FROM favorites f WHERE f.entity = 'opportunity' AND f.entity_id = opportunities.id)`,
      addDays(now().slice(0, 10), -30),
    ).changes;
  } catch (e: any) {
    result.ok = false; result.error = String(e?.message ?? e);
  } finally {
    running = false;
    result.at = now();
    setSetting('opportunities.sync.last', JSON.stringify(result));
  }
  return result;
}

/** Appelé chaque minute par le planificateur : lance une synchronisation si la dernière date de plus de N heures. */
export function maybeSyncExternalOffers(nowMs = Date.now()) {
  const every = config.opportunitySync.everyHours;
  if (config.env === 'test' || every <= 0 || running) return;
  const last = lastSync();
  // Après un échec, on retente au bout d'une heure seulement (pas d'insistance)
  const wait = (last && !last.ok ? Math.min(1, every) : every) * 3600_000;
  if (last && nowMs - Date.parse(last.at) < wait) return;
  void syncExternalOffers().then((r) => console.log(`[opportunités] synchronisation AEJ : ${r.ok ? `${r.added} nouvelle(s) offre(s), ${r.pages} page(s)` : r.error}`));
}

export const syncedCount = () => get<{ n: number }>('SELECT COUNT(*) AS n FROM opportunities WHERE external_id IS NOT NULL')?.n ?? 0;
