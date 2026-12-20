/**
 * Documents de cours téléchargés à l'avance (favoris), lisibles sans réseau. Stockés dans le cache du navigateur « uc-docs » (effacé à la déconnexion).
 * Plafond de 80 Mo au total pour ne pas saturer le téléphone ; ce qui ne rentre pas est signalé, jamais ignoré en silence.
 */
export const DOC_CACHE = 'uc-docs';
export const MAX_DOCS_BYTES = 80 * 1024 * 1024;
export interface DocRef { file_id: number; title: string; size?: number }
export const docsSupported = () => typeof caches !== 'undefined';
const key = (id: number) => `/api/files/${id}`;

export async function cachedDocIds(): Promise<Set<number>> {
  if (!docsSupported()) return new Set();
  const c = await caches.open(DOC_CACHE);
  return new Set((await c.keys()).map((r) => Number(new URL(r.url).pathname.split('/').pop())).filter(Number.isFinite));
}

export async function cachedBytes(): Promise<number> {
  const c = await caches.open(DOC_CACHE);
  let n = 0;
  for (const r of await c.keys()) n += Number((await c.match(r))?.headers.get('content-length') ?? 0);
  return n;
}

export interface DocsResult { saved: number; already: number; tooBig: string[]; failed: string[] }
export async function downloadDocs(docs: DocRef[], onProgress?: (done: number, total: number) => void): Promise<DocsResult> {
  const out: DocsResult = { saved: 0, already: 0, tooBig: [], failed: [] };
  if (!docsSupported()) { out.failed = docs.map((d) => d.title); return out; }
  const c = await caches.open(DOC_CACHE);
  const have = await cachedDocIds();
  let used = await cachedBytes(), done = 0;
  for (const d of docs) {
    try {
      if (have.has(d.file_id)) { out.already++; continue; }
      if (used + (d.size ?? 0) > MAX_DOCS_BYTES) { out.tooBig.push(d.title); continue; }
      const res = await fetch(key(d.file_id), { credentials: 'same-origin' });
      if (!res.ok) { out.failed.push(d.title); continue; }
      const len = Number(res.headers.get('content-length') ?? d.size ?? 0);
      if (used + len > MAX_DOCS_BYTES) { out.tooBig.push(d.title); continue; }
      await c.put(key(d.file_id), res); used += len; out.saved++;
    } catch { out.failed.push(d.title); }
    finally { onProgress?.(++done, docs.length); }
  }
  return out;
}

/** Ouvre le document gardé sur l'appareil (fonctionne sans réseau). */
export async function openCachedDoc(id: number, name: string): Promise<boolean> {
  if (!docsSupported()) return false;
  const hit = await (await caches.open(DOC_CACHE)).match(key(id));
  if (!hit) return false;
  const blob = await hit.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
export async function clearDocs() { if (docsSupported()) await caches.delete(DOC_CACHE); }
