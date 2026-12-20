import type { Request, Response, NextFunction } from 'express';
import { z, type ZodType } from 'zod';

export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, message: string, code = 'error', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what = 'Ressource') => new HttpError(404, `${what} introuvable`, 'not_found');
export const forbidden = (msg = "Vous n'avez pas l'autorisation d'effectuer cette action") => new HttpError(403, msg, 'forbidden');
export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, 'bad_request', details);
export const conflict = (msg: string, details?: unknown) => new HttpError(409, msg, 'conflict', details);

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const issue of r.error.issues) fields[issue.path.join('.') || '_'] = issue.message;
    throw new HttpError(422, 'Certaines informations sont invalides', 'validation', fields);
  }
  return r.data;
}

export const id = z.coerce.number().int().positive();
export const optId = z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable());
export const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Date invalide');
export const text = (min = 1, max = 5000) => z.string().trim().min(min, min > 1 ? `${min} caractères minimum` : 'Champ requis').max(max);
export const optText = (max = 5000) => z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(max).nullable().optional());
/** Lien externe : uniquement http(s). Refuse javascript:, data:, vbscript:, ftp:… (XSS persistant via un lien cliqué par d'autres utilisateurs). */
export const httpUrl = z.preprocess(
  (v) => (v === '' ? null : v),
  z.string().trim().max(500).refine((u) => { try { const p = new URL(u).protocol; return p === 'http:' || p === 'https:'; } catch { return false; } }, 'Lien invalide : seules les adresses http:// ou https:// sont acceptées').nullable().optional(),
);
export const bool = z.preprocess((v) => v === true || v === 'true' || v === 1 || v === '1' || v === 'on', z.boolean());

export function pageParams(q: any, max = 50) {
  const limit = Math.min(Math.max(Number(q.limit) || 20, 1), max);
  const page = Math.max(Number(q.page) || 1, 1);
  return { limit, offset: (page - 1) * limit, page };
}

export function like(s: string | undefined) {
  return `%${(s ?? '').replace(/[\\%_]/g, (c) => '\\' + c)}%`;
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  // envoi annulé par l'utilisateur en cours de route (le fichier partiel est effacé par multer) : rien à signaler
  if (err?.message === 'Request aborted') return res.headersSent ? undefined : res.status(499).end();
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: { code: 'file_too_large', message: 'Fichier trop volumineux' } });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'bad_json', message: 'Requête mal formée' } });
  }
  if (typeof err?.message === 'string' && err.message.includes('constraint failed')) {
    return res.status(409).json({ error: { code: 'constraint', message: 'Cette opération entre en conflit avec des données existantes' } });
  }
  console.error(`[erreur] ${req.method} ${req.originalUrl}`, err);
  res.status(500).json({ error: { code: 'internal', message: 'Une erreur interne est survenue' } });
}
