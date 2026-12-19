/* global console */
// Copie, depuis les paquets installés, les fichiers de la lecture de texte dans les images (moteur, worker, langue française)
// vers web/public/ocr : ils sont servis par le site lui-même, rien n'est téléchargé chez un tiers (politique de sécurité du site).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const roots = [path.resolve(here, '../../node_modules'), path.resolve(here, '../node_modules')];
const find = (rel) => { for (const r of roots) { const p = path.join(r, rel); if (fs.existsSync(p)) return p; } throw new Error(`Fichier introuvable : ${rel} (npm install est-il fait ?)`); };

const out = path.resolve(here, '../public/ocr');
fs.mkdirSync(path.join(out, 'lang'), { recursive: true });
const copy = (from, to) => { if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size) fs.copyFileSync(from, to); };

copy(find('tesseract.js/dist/worker.min.js'), path.join(out, 'worker.min.js'));
const core = find('tesseract.js-core');
for (const f of fs.readdirSync(core)) if (/^tesseract-core(-simd|-relaxedsimd)?-lstm\.wasm\.js$/.test(f)) copy(path.join(core, f), path.join(out, f));
copy(find('@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz'), path.join(out, 'lang', 'fra.traineddata.gz'));
console.log('ocr : fichiers prêts dans web/public/ocr');
