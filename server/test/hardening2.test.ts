import './env.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import { boot, as, db, totp, PW, type World } from './helpers.ts';
import { config } from '../src/config.ts';
import { hashPassword, openSecret } from '../src/lib/security.ts';
import { resetGameRooms, BIG_ROOM, TOP_SHOWN } from '../src/lib/gameRooms.ts';

let w: World;
before(async () => { w = await boot(); });
after(async () => { await w.close(); });

describe('Quota et garde-fous des envois de fichiers', () => {
  test('un envoi est refusé quand le quota personnel est atteint, puis accepté de nouveau quand il est relevé', async () => {
    const c = await as(w, 'stu1');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const ok = await c.upload('a.png', png, 'chat');
    assert.equal(ok.status, 201, ok.text);
    const before = config.userQuotaMb;
    try {
      config.userQuotaMb = 0.00001;   // ≈ 10 octets : déjà dépassé
      const over = await c.upload('b.png', png, 'chat');
      assert.equal(over.status, 413);
      assert.equal(over.json.error.code, 'quota_exceeded');
      // le fichier refusé n'a rien écrit : pas de nouvelle ligne
      assert.equal(db.get<any>("SELECT COUNT(*) AS n FROM files WHERE owner_id = ? AND original_name = 'b.png'", w.ids.stu1).n, 0);
    } finally { config.userQuotaMb = before; }
    assert.equal((await c.upload('c.png', png, 'chat')).status, 201);
  });

  test("disque presque plein : les envois sont refusés (507) avant d'écrire", async () => {
    const c = await as(w, 'stu2');
    const before = config.minFreeDiskMb;
    try {
      config.minFreeDiskMb = 1e12;
      const r = await c.upload('d.png', Buffer.from('x'), 'chat');
      assert.equal(r.status, 507);
      assert.equal(r.json.error.code, 'storage_full');
    } finally { config.minFreeDiskMb = before; }
  });
});

describe("Enrôlement de la double authentification d'un compte sensible", () => {
  test("en production avec e-mails réels, le mot de passe seul ne délivre pas le secret : un code reçu par e-mail est exigé", async () => {
    const prod = config.isProd; const smtp = config.smtp.url;
    try {
      (config as any).isProd = true; (config.smtp as any).url = 'smtp://127.0.0.1:1';
      const c = w.client();
      const r = await c.login('super2@test.ci');
      assert.equal(r.json.mfa, 'enroll');
      assert.equal(r.json.emailCode, true);
      // sans code, ou avec un mauvais code : pas de secret
      const none = await c.post('/api/auth/mfa/setup');
      assert.equal(none.status, 403); assert.equal(none.json.error.code, 'enroll_code_required');
      assert.equal(none.json.secret, undefined);
      assert.equal((await c.post('/api/auth/mfa/setup', { code: '000000' })).status, 403);
      assert.equal((await c.get('/api/auth/me')).json.mfa.enrollCode, true);
      // le vrai code, lu dans l'e-mail envoyé
      const mail = db.get<any>("SELECT body FROM mail_outbox WHERE to_email = 'super2@test.ci' AND subject LIKE '%double authentification%' ORDER BY id DESC");
      const code = /\b(\d{6})\b/.exec(mail.body)![1];
      const setup = await c.post('/api/auth/mfa/setup', { code });
      assert.equal(setup.status, 200, setup.text);
      assert.ok(setup.json.secret);
      assert.equal((await c.post('/api/auth/mfa/setup', { code })).status, 403);   // un code ne sert qu'une fois
      assert.equal((await c.post('/api/auth/mfa/verify', { code: totp(setup.json.secret) })).status, 200);
      assert.equal((await c.get('/api/admin/stats')).status, 200);
      // une fois la double authentification active : plus de code d'enrôlement, mais la connexion normale (TOTP) fonctionne
      const again = w.client();
      assert.equal((await again.login('super2@test.ci')).json.mfa, 'verify');
    } finally { (config as any).isProd = prod; (config.smtp as any).url = smtp; }
  });

  test('hors production (ou sans vrai envoi), l\'enrôlement reste direct', async () => {
    const c = w.client();
    const r = await c.login('super@test.ci');
    assert.equal(r.json.mfa, 'enroll');
    assert.equal(r.json.emailCode, undefined);
    const setup = await c.post('/api/auth/mfa/setup');
    assert.equal(setup.status, 200);
    assert.ok(openSecret(db.get<any>('SELECT mfa_secret FROM users WHERE email = ?', 'super@test.ci').mfa_secret));
  });
});

describe('Limites de connexion : les succès ne bloquent personne', () => {
  test('beaucoup de connexions réussies à la suite ne déclenchent aucun blocage', async () => {
    for (let i = 0; i < 45; i++) assert.equal((await w.client().post('/api/auth/login', { email: 'stu3@test.ci', password: PW })).status, 200);
  });
});

describe('Salon de quiz très peuplé : état allégé', () => {
  test('au-delà de BIG_ROOM joueurs, chacun reçoit les meilleurs + lui-même et des compteurs', async () => {
    resetGameRooms();
    const N = BIG_ROOM + 5;
    const hash = hashPassword(PW);
    const roleId = db.get<any>("SELECT id FROM roles WHERE code = 'student'").id;
    const clients = [];
    for (let i = 0; i < N; i++) {
      const email = `salon${i}@test.ci`;
      const u = db.run('INSERT INTO users(email, password_hash, first_name, last_name, onboarded_at) VALUES (?,?,?,?,?)', email, hash, `S${i}`, 'Test', new Date().toISOString());
      db.run('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)', u.id, roleId);
      const c = w.client(); await c.login(email); clients.push(c);
    }
    const sockets: Socket[] = [];
    const connect = (cookie: string) => new Promise<Socket>((res, rej) => {
      const s = io(w.base, { extraHeaders: { cookie }, transports: ['websocket'], reconnection: false });
      sockets.push(s); s.on('connect', () => res(s)); s.on('connect_error', rej);
    });
    const call = (s: Socket, ev: string, p: any = {}) => new Promise<any>((res) => s.emit(ev, p, res));
    try {
      const host = await connect(clients[0].cookie);
      const made = await call(host, 'game:create', { mode: 'salon', subject: 'Réseaux', count: 3, seconds: 8, max: 'illimite' });
      assert.ok(made.ok, JSON.stringify(made));
      assert.equal(made.state.capacity, null);   // « illimité » reste affiché sans plafond
      let last: any;
      for (let i = 1; i < N; i++) {
        const s = await connect(clients[i].cookie);
        const j = await call(s, 'game:join', { code: made.state.code });
        assert.ok(j.ok, JSON.stringify(j));
        last = j.state;
      }
      assert.equal(last.playerCount, N);
      assert.ok(last.players.length <= TOP_SHOWN + 2, `${last.players.length} joueurs envoyés`);   // meilleurs + soi + organisateur
      assert.ok(last.players.some((p: any) => p.id === w.ids.stu1 || p.name.startsWith('S')));
    } finally { sockets.forEach((s) => s.close()); resetGameRooms(); }
  });
});
