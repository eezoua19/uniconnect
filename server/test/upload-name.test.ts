import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, as, db, type World } from './helpers.ts';

// Les noms de fichiers accentués ou avec parenthèses doivent arriver intacts (multer les lisait en latin1).
let w: World;
before(async () => { w = await boot(); });
after(async () => { await w.close(); });

test('le nom d’un fichier envoyé garde ses accents et ses parenthèses', async () => {
  const stu = await as(w, 'stu1');
  const names = ['cours (annoté).txt', 'Rapport d_été – version 2.txt', 'a<b>.txt'];
  const ids: number[] = [];
  for (const n of names) { const r = await stu.upload(n, 'bonjour', 'chat'); assert.equal(r.status, 201, `${n} → ${r.text}`); ids.push(r.json.id); }
  const stored = ids.map((id) => db.get<{ original_name: string }>('SELECT original_name FROM files WHERE id = ?', id)!.original_name);
  assert.equal(stored[0], 'cours (annoté).txt');
  assert.equal(stored[1], 'Rapport d_été _ version 2.txt');   // le tiret long n'est pas autorisé : remplacé ; les accents restent
  assert.equal(stored[2], 'a_b_.txt');
});
