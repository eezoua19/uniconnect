import { Router } from 'express';
import fs from 'node:fs';
import { pipeline } from 'node:stream';
import { z } from 'zod';
import { requireAuth } from '../lib/auth.ts';
import { parse, badRequest } from '../lib/http.ts';
import { upload, uploadGuard, registerUpload, assertFileAccess, filePath, IMAGE_EXT, registerFileScope } from '../lib/files.ts';
import { config } from '../config.ts';
import { ensureLocalFile } from '../lib/cloud.ts';

export const router = Router();

// Photos de profil : visibles de tout utilisateur connecté, mais seulement une fois rattachées à un profil (scope_id défini)
registerFileScope('avatar', () => true);

const SCOPES = new Set(['learn', 'assignment', 'submission', 'chat', 'lost', 'support', 'group', 'avatar', 'campus', 'event', 'status', 'market', 'club']);

// Téléversement en deux temps : on obtient un file_id, puis on le rattache à l'entité lors de sa création.
router.post('/', requireAuth, ...uploadGuard, upload.single('file'), (req, res) => {
  if (!req.file) throw badRequest('Aucun fichier reçu');
  const { scope } = parse(z.object({ scope: z.string() }), req.body);
  if (!SCOPES.has(scope)) {
    fs.rmSync(filePath({ stored_name: req.file.filename }), { force: true });
    throw badRequest('Catégorie de fichier inconnue');
  }
  const meta = registerUpload(req.file, req.user!, scope, scope === 'avatar' || scope === 'status' || scope === 'market' || scope === 'club');
  res.status(201).json(meta);
});

// Image d'illustration (annonces, événements) : images uniquement
router.post('/image', requireAuth, ...uploadGuard, upload.single('file'), (req, res) => {
  if (!req.file) throw badRequest('Aucun fichier reçu');
  const { scope } = parse(z.object({ scope: z.enum(['avatar', 'campus', 'event', 'lost', 'status', 'market']) }), req.body);
  res.status(201).json(registerUpload(req.file, req.user!, scope, true));
});

async function send(req: any, res: any, disposition: 'inline' | 'attachment') {
  const id = Number(req.params.id);
  if (!id) throw badRequest('Fichier invalide');
  const f = assertFileAccess(req.user!, id);
  // Hébergement sans disque permanent : le fichier est rechargé depuis le stockage distant s'il manque
  const full = await ensureLocalFile(f.stored_name);
  if (!fs.existsSync(full)) throw badRequest('Fichier introuvable sur le stockage');
  // En-têtes de sécurité : pas d'exécution, téléchargement contrôlé
  res.setHeader('Content-Type', f.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(f.original_name)}`);
  // une photo de profil ne change jamais de contenu (une nouvelle photo = un nouveau fichier) : le navigateur la garde un jour
  res.setHeader('Cache-Control', f.scope === 'avatar' ? 'private, max-age=86400, immutable' : 'private, max-age=300');
  // Lecture partielle : les navigateurs (Safari surtout) la réclament pour lire et avancer dans un son
  res.setHeader('Accept-Ranges', 'bytes');
  const size = fs.statSync(full).size;
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      res.status(416).setHeader('Content-Range', `bytes */${size}`);
      return res.end();
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', end - start + 1);
    pipeline(fs.createReadStream(full, { start, end }), res, () => {});   // fichier disparu en cours d'envoi : on coupe la réponse, le serveur ne s'arrête pas
    return;
  }
  res.setHeader('Content-Length', size);
  pipeline(fs.createReadStream(full), res, () => {});
}

// Aperçu inline (PDF et images affichables dans le navigateur)
router.get('/:id/preview', requireAuth, (req, res) => send(req, res, 'inline'));
// Téléchargement
router.get('/:id', requireAuth, (req, res) => send(req, res, 'attachment'));

router.get('/limits/info', requireAuth, (_req, res) => {
  res.json({ maxMb: config.maxUploadMb, imageExtensions: [...IMAGE_EXT] });
});
