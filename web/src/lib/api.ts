import { shrinkImage } from './shrinkImage';
export class ApiError extends Error {
  status: number;
  code: string;
  fields: Record<string, string>;
  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api${url}`, {
    method,
    credentials: 'same-origin',
    headers: body && !isForm ? { 'content-type': 'application/json' } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const e = data?.error ?? {};
    // Session expirée ou révoquée (autre appareil, réinitialisation du mot de passe, suspension…) : l'interface doit
    // revenir à la connexion au lieu d'afficher des erreurs partout. /auth/me et /auth/login gèrent leur propre 401.
    if (res.status === 401 && e.code === 'unauthenticated' && url !== '/auth/me' && url !== '/auth/session' && url !== '/auth/login') window.dispatchEvent(new Event('uc:unauthenticated'));
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? 'Une erreur est survenue', e.details && typeof e.details === 'object' && !Array.isArray(e.details) ? e.details : {});
  }
  return data as T;
}

export interface UploadOptions { onProgress?: (fraction: number) => void; signal?: AbortSignal }

/** Envoi avec progression et annulation : `fetch` ne sait pas suivre un envoi, `XMLHttpRequest` oui. */
function xhrUpload(fd: FormData, o: UploadOptions): Promise<any> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new ApiError(0, 'aborted', 'Envoi annulé'));
    const x = new XMLHttpRequest();
    x.open('POST', '/api/files'); x.withCredentials = true;
    x.upload.onprogress = (e) => { if (e.lengthComputable && e.total) o.onProgress?.(e.loaded / e.total); };
    x.onload = () => {
      let data: any = null; try { data = x.responseText ? JSON.parse(x.responseText) : null; } catch { /* réponse non JSON */ }
      if (x.status >= 200 && x.status < 300) { o.onProgress?.(1); return resolve(data); }
      const e = data?.error ?? {};
      if (x.status === 401 && e.code === 'unauthenticated') window.dispatchEvent(new Event('uc:unauthenticated'));
      reject(new ApiError(x.status, e.code ?? 'error', e.message ?? 'Une erreur est survenue'));
    };
    x.onerror = () => reject(new ApiError(0, 'network', 'Connexion impossible : vérifiez votre réseau et réessayez.'));
    x.onabort = () => reject(new ApiError(0, 'aborted', 'Envoi annulé'));
    o.signal?.addEventListener('abort', () => x.abort(), { once: true });
    x.send(fd);
  });
}

export const api = {
  get: <T = any>(url: string) => request<T>('GET', url),
  post: <T = any>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T = any>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {}),
  patch: <T = any>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {}),
  del: <T = any>(url: string) => request<T>('DELETE', url),
  upload: async (file: File, scope: string, opts?: UploadOptions): Promise<{ id: number; name: string; size: number; mime: string }> => {
    const fd = new FormData();
    fd.append('scope', scope);
    fd.append('file', scope === 'avatar' ? await shrinkImage(file) : scope === 'club' ? await shrinkImage(file, 1600) : file);   // photos de profil et de club : réduites avant l'envoi
    return opts ? xhrUpload(fd, opts) : request('POST', '/files', fd);
  },
};

export const qs = (params: Record<string, unknown>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
};

export const fileUrl = (id: number, preview = false) => `/api/files/${id}${preview ? '/preview' : ''}`;

// Créer un formateur Intl coûte cher (surtout sur un téléphone modeste) : un formateur par jeu d'options, gardé en mémoire
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(opts: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify(opts);
  let f = formatters.get(key);
  if (!f) { f = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Abidjan', ...opts }); formatters.set(key, f); }
  return f;
}
const DEFAULT_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
export function fmtDate(iso?: string | null, opts: Intl.DateTimeFormatOptions = DEFAULT_DATE) {
  if (!iso) return '—';
  return formatter(opts).format(new Date(iso));
}
export function fmtTime(iso?: string | null) {
  if (!iso) return '';
  return formatter(TIME).format(new Date(iso));
}
export function fmtDateTime(iso?: string | null) {
  if (!iso) return '—';
  return `${fmtDate(iso, { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(iso)}`;
}
const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
export function relative(iso?: string | null) {
  if (!iso) return '';
  const diff = (Date.now() - Date.parse(iso)) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return "à l'instant";
  if (abs < 3600) return rtf.format(-Math.sign(diff) * Math.round(abs / 60), 'minute');
  if (abs < 86400) return rtf.format(-Math.sign(diff) * Math.round(abs / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(-Math.sign(diff) * Math.round(abs / 86400), 'day');
  return fmtDate(iso);
}
export function fmtSize(n?: number | null) {
  if (!n) return '';
  return n < 1024 ? `${n} o` : n < 1048576 ? `${Math.round(n / 1024)} Ko` : `${(n / 1048576).toFixed(1)} Mo`;
}
export const initials = (first?: string, last?: string) => `${first?.[0] ?? ''}${last?.[0] ?? ''}`.toUpperCase();

/** Défense en profondeur : n'utilise un lien externe comme href que s'il est en http(s) (jamais javascript:, data:…). */
export function safeHref(url?: string | null) {
  if (!url) return undefined;
  try { const p = new URL(url).protocol; return p === 'http:' || p === 'https:' ? url : undefined; } catch { return undefined; }
}
