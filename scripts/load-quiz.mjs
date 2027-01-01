// Test de charge du Salon de quiz avec de VRAIS clients Socket.IO : node scripts/load-quiz.mjs [joueurs=300] [questions=5] [coupures=0.15]
// `coupures` = part des joueurs dont la connexion tombe en pleine 2ᵉ question puis revient 1 à 3 s plus tard (téléphones qui perdent le réseau).
// Démarre un vrai serveur sur une base temporaire (jamais votre base), crée N comptes étudiants avec leur session, les connecte tous,
// ouvre un salon sans limite, fait rejoindre tout le monde, lance la partie et fait répondre chacun à chaque question.
// Mesure : temps d'accusé de réception (p50/p95/max), délai de réception de l'état de jeu, mémoire et temps processeur du serveur.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { io } from 'socket.io-client';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const N = Math.max(3, Number(process.argv[2]) || 300);
const QUESTIONS = Math.max(3, Math.min(20, Number(process.argv[3]) || 5));
const DROP = Math.max(0, Math.min(0.9, process.argv[4] === undefined ? 0.15 : Number(process.argv[4]) || 0));
const PORT = 4104, BASE = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-load-'));
const env = { ...process.env, NODE_ENV: 'development', PORT: String(PORT), PUBLIC_URL: BASE, DATABASE_PATH: path.join(dir, 'l.db'), STORAGE_DIR: path.join(dir, 'f'), BACKUP_DIR: path.join(dir, 'b'), AI_PROVIDER: 'none', SMTP_URL: '', BACKUP_EVERY_HOURS: '0' };

for (const s of ['migrate.ts', 'seed.ts']) {
  const r = spawnSync(process.execPath, [path.join(root, 'server/src/cli', s)], { env: { ...env, NODE_ENV: 'test' }, cwd: path.join(root, 'server'), stdio: 'ignore' });
  if (r.status !== 0) { console.error(`échec de ${s}`); process.exit(1); }
}

// N comptes étudiants (copie du compte etudiant1) avec une session chacun
const db = new DatabaseSync(path.join(dir, 'l.db'));
const model = db.prepare("SELECT * FROM users WHERE email = 'etudiant1@demo.uniconnect.ci'").get();
const cols = Object.keys(model).filter((c) => c !== 'id');
const insUser = db.prepare(`INSERT INTO users(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
const roles = db.prepare('SELECT role_id FROM user_roles WHERE user_id = ?').all(model.id);
const insRole = db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)');
const insSess = db.prepare('INSERT INTO sessions(id, user_id, expires_at, last_used_at, mfa_verified) VALUES (?,?,?,?,1)');
const tokens = [];
db.exec('BEGIN');
for (let i = 0; i < N; i++) {
  const row = { ...model, email: `charge${i}@load.test`, first_name: `Joueur${i}`, last_name: 'Test', matricule: null, avatar_file_id: null };
  const id = Number(insUser.run(...cols.map((c) => row[c])).lastInsertRowid);
  for (const r of roles) insRole.run(id, r.role_id);
  const token = crypto.randomBytes(32).toString('base64url');
  insSess.run(crypto.createHash('sha256').update(token).digest('hex'), id, new Date(Date.now() + 3600_000).toISOString(), new Date().toISOString());
  tokens.push(token);
}
db.exec('COMMIT'); db.close();

const srv = spawn(process.execPath, [path.join(root, 'server/src/index.ts')], { env, cwd: path.join(root, 'server'), stdio: 'ignore' });
const stats = () => { try { const o = execSync(`powershell -NoProfile -Command "$p=Get-Process -Id ${srv.pid}; '{0} {1}' -f [math]::Round($p.WorkingSet64/1MB), [math]::Round($p.CPU,1)"`, { encoding: 'utf8' }).trim().split(' '); return { mb: Number(o[0]), cpu: Number(o[1]) }; } catch { return { mb: NaN, cpu: NaN }; } };
let ok = false;
for (let i = 0; i < 80 && !ok; i++) { try { ok = (await fetch(BASE + '/api/health')).ok; } catch { await new Promise((r) => setTimeout(r, 400)); } }
if (!ok) { srv.kill(); console.error('serveur non démarré'); process.exit(1); }

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]) : 0; };
const line = (label, a) => console.log(`  ${label.padEnd(34)} p50 ${String(pct(a, 0.5)).padStart(5)} ms   p95 ${String(pct(a, 0.95)).padStart(5)} ms   max ${String(pct(a, 1)).padStart(5)} ms   (${a.length})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const emit = (s, ev, p) => new Promise((res) => { const t0 = performance.now(); const to = setTimeout(() => res({ ms: 30_000, r: { ok: false, error: 'timeout' } }), 30_000); s.emit(ev, p, (r) => { clearTimeout(to); res({ ms: performance.now() - t0, r }); }); });

let failed = 0;
try {
  const before = stats();
  const sockets = [];
  const tConn = performance.now();
  const connect = (t) => new Promise((res) => {
    const so = io(BASE, { path: '/socket.io', transports: ['websocket'], extraHeaders: { cookie: `uc_session=${t}` }, reconnection: false });
    so.data = { token: t, states: 0, lastState: null, lastAt: 0 };
    so.on('game:state', (st) => { so.data.states++; so.data.lastState = st; so.data.lastAt = performance.now(); });
    so.on('connect', () => res(so));
    so.on('connect_error', () => { failed++; res(null); });
  });
  await Promise.all(tokens.map(async (t, i) => { sockets[i] = await connect(t); }));
  const live = sockets.filter(Boolean);
  console.log(`\nSalon de quiz : ${N} joueurs, ${QUESTIONS} questions — vrai serveur, vrais sockets`);
  console.log(`  connexions réussies : ${live.length}/${N} en ${Math.round(performance.now() - tConn)} ms`);
  if (live.length < 3) throw new Error('trop peu de connexions');

  const host = live[0];
  const created = await emit(host, 'game:create', { mode: 'salon', max: 'illimite', count: QUESTIONS, seconds: 10 });
  if (!created.r.ok) throw new Error('création du salon refusée : ' + JSON.stringify(created.r));
  const code = created.r.state.code;

  // Arrivée dans le salon, par vagues de 50 (une classe qui scanne le code en même temps)
  const joinMs = [];
  const tJoin = performance.now();
  let refused = 0;
  for (let i = 1; i < live.length; i += 50) {
    await Promise.all(live.slice(i, i + 50).map(async (s) => { const { ms, r } = await emit(s, 'game:join', { code }); joinMs.push(ms); if (!r.ok) refused++; }));
  }
  await sleep(1500);
  line('rejoindre le salon (accusé)', joinMs);
  console.log(`  arrivée de tous : ${Math.round(performance.now() - tJoin)} ms, refus : ${refused}`);
  const mid = stats();
  console.log(`  serveur après l'arrivée : ${mid.mb} Mo, ${Math.round((mid.cpu - before.cpu) * 10) / 10} s de processeur`);

  // Partie : chacun répond à chaque question, entre 0,5 et 4 s après son affichage
  const ansMs = [], pushLag = [];
  let wrongCount = 0;
  const startAt = performance.now();
  const started = await emit(host, 'game:start', { code });
  if (!started.r.ok) throw new Error('lancement refusé : ' + JSON.stringify(started.r));
  for (let q = 1; q <= QUESTIONS; q++) {
    const t0 = performance.now();
    while (performance.now() - t0 < 8000 && !live.every((s) => s.data.lastState?.phase === 'question' && s.data.lastState.index === q)) await sleep(50);
    const shown = live.filter((s) => s.data.lastState?.phase === 'question' && s.data.lastState.index === q).length;
    const ats = live.filter((s) => s.data.lastState?.phase === 'question' && s.data.lastState.index === q).map((s) => s.data.lastAt);
    pushLag.push(Math.max(...ats) - Math.min(...ats));   // écart entre le premier et le dernier joueur à recevoir la question
    if (q === 2 && DROP > 0) {
      // Coupure réseau : une part des joueurs perd la connexion en pleine question, puis revient et rejoint le salon avec le même code
      const victims = live.map((_, i) => i).filter((i) => i > 0).sort(() => Math.random() - 0.5).slice(0, Math.round(live.length * DROP));
      for (const i of victims) live[i].close();
      await sleep(1000 + Math.random() * 2000);
      const rejoinMs = [];
      let rejoinRefused = 0, back = 0;
      for (let k = 0; k < victims.length; k += 50) {
        await Promise.all(victims.slice(k, k + 50).map(async (i) => {
          const so = await connect(live[i].data.token);
          if (!so) { rejoinRefused++; return; }
          live[i] = so;
          const { ms, r } = await emit(so, 'game:join', { code }); rejoinMs.push(ms); if (!r.ok) rejoinRefused++; else if (r.state?.phase === 'question' && r.state.index === q) back++;   // l'accusé contient déjà la question en cours
        }));
      }
      await sleep(500);
      line(`retour après coupure (${victims.length} joueurs)`, rejoinMs);
      console.log(`  revenus dans la partie en cours : ${back}/${victims.length}, refus : ${rejoinRefused}`);
      if (back < victims.length || rejoinRefused) wrongCount += victims.length - back;
    }
    if (shown < live.length) { wrongCount += live.length - shown; console.log(`  question ${q} : affichée à ${shown}/${live.length} joueurs seulement`); }
    await Promise.all(live.map(async (s) => { await sleep(500 + Math.random() * 3500); const { ms, r } = await emit(s, 'game:answer', { code, choice: Math.floor(Math.random() * 2) }); ansMs.push(ms); if (!r.ok && r.error !== 'Réponse déjà donnée') wrongCount++; }));
    const t1 = performance.now();
    while (performance.now() - t1 < 8000 && !live.every((s) => s.data.lastState?.phase !== 'question' || s.data.lastState.index !== q)) await sleep(50);
  }
  const t2 = performance.now();
  while (performance.now() - t2 < 20_000 && !live.every((s) => s.data.lastState?.phase === 'done')) await sleep(100);
  const done = live.filter((s) => s.data.lastState?.phase === 'done').length;
  const end = stats();
  line('répondre (accusé)', ansMs);
  line('écart de réception d’une question', pushLag);
  console.log(`  partie terminée chez ${done}/${live.length} joueurs en ${Math.round((performance.now() - startAt) / 1000)} s ; réponses refusées ou questions manquées : ${wrongCount}`);
  console.log(`  serveur à la fin : ${end.mb} Mo, ${Math.round((end.cpu - before.cpu) * 10) / 10} s de processeur au total`);
  const msgs = live.reduce((a, s) => a + s.data.states, 0);
  console.log(`  états de jeu reçus au total : ${msgs} (${Math.round(msgs / live.length)} par joueur)`);
  if (failed || refused || done < live.length || wrongCount) process.exitCode = 1;
  for (const s of live) s.close();
} catch (e) { console.error('ÉCHEC :', e.message); process.exitCode = 1; }
finally { srv.kill(); await sleep(300); fs.rmSync(dir, { recursive: true, force: true }); }
