import './env.ts';
import { openSecret } from '../src/lib/security.ts';
import http from 'node:http';
import { openDb, migrate, run, get, all } from '../src/db.ts';
import { syncRbac } from '../src/cli/seed-helpers.ts';
import { createApp } from '../src/app.ts';
import { initRealtime, closeRealtime } from '../src/realtime.ts';
import { hashPassword, totp } from '../src/lib/security.ts';

export const PW = 'Passw0rd-Test!';
const PW_HASH = hashPassword(PW);
export const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
export const H = 3600_000;

/** Client HTTP avec jar de cookies : se comporte comme un navigateur. */
export class Client {
  cookie = '';
  base: string;
  constructor(base: string) { this.base = base; }
  async req(method: string, url: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const isForm = body instanceof FormData;
    const res = await fetch(this.base + url, {
      method,
      headers: { ...(body && !isForm ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...extraHeaders },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
      redirect: 'manual',
    });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      this.cookie = v === '' ? '' : `${k}=${v}`;
    }
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* corps non JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  get = (u: string) => this.req('GET', u);
  post = (u: string, b: unknown = {}) => this.req('POST', u, b);
  put = (u: string, b: unknown = {}) => this.req('PUT', u, b);
  patch = (u: string, b: unknown = {}) => this.req('PATCH', u, b);
  del = (u: string) => this.req('DELETE', u);
  async login(email: string, password = PW) {
    const r = await this.post('/api/auth/login', { email, password });
    if (r.status !== 200) throw new Error(`login ${email} → ${r.status} ${r.text}`);
    return r;
  }
  /** Connexion d'un rôle sensible : enrôlement MFA puis vérification TOTP. */
  async loginSensitive(email: string) {
    const r = await this.login(email);
    let secret: string;
    if (r.json.mfa === 'enroll') {
      secret = (await this.post('/api/auth/mfa/setup')).json.secret;
    } else {
      secret = openSecret(get<any>('SELECT mfa_secret FROM users WHERE email = ?', email).mfa_secret);
    }
    const v = await this.post('/api/auth/mfa/verify', { code: totp(secret) });
    if (v.status !== 200) throw new Error(`mfa ${email} → ${v.status} ${v.text}`);
    return v;
  }
  async upload(name: string, content: Buffer | string, scope: string) {
    const fd = new FormData();
    fd.append('scope', scope);
    fd.append('file', new Blob([typeof content === 'string' ? content : new Uint8Array(content)]), name);
    return this.req('POST', '/api/files', fd);
  }
}

export interface World {
  base: string;
  ids: Record<string, number>;
  client: () => Client;
  close: () => Promise<void>;
}

/** Démarre un serveur complet (HTTP + Socket.IO) sur un port libre avec un jeu de données minimal. */
export async function boot(): Promise<World> {
  openDb();
  migrate();
  syncRbac();
  const ids: Record<string, number> = {};
  const roleId = (c: string) => get<any>('SELECT id FROM roles WHERE code = ?', c).id;
  const year = run("INSERT INTO academic_years(label, starts_on, ends_on, is_current) VALUES ('2026-2027', date('now','-90 days'), date('now','+250 days'), 1)").id;
  const fac = run("INSERT INTO faculties(code, name) VALUES ('F','Faculté')").id;
  const dep = run('INSERT INTO departments(faculty_id, code, name) VALUES (?,?,?)', fac, 'D', 'Dépt').id;
  ids.prog = run("INSERT INTO programs(department_id, code, name) VALUES (?, 'GL', 'Génie Logiciel')", dep).id;
  ids.prog2 = run("INSERT INTO programs(department_id, code, name) VALUES (?, 'SIR', 'Systèmes')", dep).id;
  ids.l2 = run("INSERT INTO levels(code, name, ord) VALUES ('L2','Licence 2',2)").id;
  ids.l3 = run("INSERT INTO levels(code, name, ord) VALUES ('L3','Licence 3',3)").id;
  ids.groupA = run('INSERT INTO class_groups(program_id, level_id, academic_year_id, name) VALUES (?,?,?,?)', ids.prog, ids.l2, year, 'GL-L2 A').id;
  ids.groupB = run('INSERT INTO class_groups(program_id, level_id, academic_year_id, name) VALUES (?,?,?,?)', ids.prog2, ids.l3, year, 'SIR-L3 A').id;
  ids.subjA = run("INSERT INTO subjects(code, name, program_id, level_id) VALUES ('ALGO','Algorithmique',?,?)", ids.prog, ids.l2).id;
  ids.subjB = run("INSERT INTO subjects(code, name, program_id, level_id) VALUES ('RES','Réseaux',?,?)", ids.prog2, ids.l3).id;
  ids.room1 = run("INSERT INTO rooms(code, name, capacity) VALUES ('R1','Salle 1', 50)").id;
  ids.room2 = run("INSERT INTO rooms(code, name, capacity) VALUES ('R2','Petite salle', 1)").id;
  ids.svc = run("INSERT INTO services(code, name, sla_hours) VALUES ('SCOL','Scolarité', 48)").id;

  const mk = (key: string, roles: string[], extra: Record<string, unknown> = {}) => {
    const email = `${key}@test.ci`;
    const cols = ['email', 'password_hash', 'first_name', 'last_name', 'onboarded_at', ...Object.keys(extra)];
    const r = run(`INSERT INTO users(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, email, PW_HASH, key[0].toUpperCase() + key.slice(1), 'Test', iso(), ...Object.values(extra));
    for (const role of roles) run('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)', r.id, roleId(role));
    ids[key] = r.id;
    return r.id;
  };
  mk('super', ['superadmin']); mk('super2', ['superadmin']); mk('admin', ['admin']); mk('officer', ['officer']);
  mk('teacher', ['teacher']); mk('teacher2', ['teacher']);
  mk('secretary', ['secretary'], { department_id: dep }); mk('comms', ['communication']);
  ids.dep = dep;
  const stu = (key: string, group: number, prog: number, lvl: number, n: string) => mk(key, ['student'], { matricule: n, program_id: prog, level_id: lvl, group_id: group, academic_year_id: year });
  stu('stu1', ids.groupA, ids.prog, ids.l2, 'M0001'); stu('stu2', ids.groupA, ids.prog, ids.l2, 'M0002'); stu('stu3', ids.groupB, ids.prog2, ids.l3, 'M0003');
  run('INSERT INTO service_staff(service_id, user_id, is_lead) VALUES (?,?,1)', ids.svc, ids.officer);
  run("INSERT INTO settings(key,value) VALUES ('map.configured','true')");

  const app = createApp();
  const server = http.createServer(app);
  initRealtime(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const world: World = {
    base, ids,
    client: () => new Client(base),
    close: async () => { closeRealtime(); server.closeAllConnections?.(); await new Promise((r) => server.close(r)); },
  };
  return world;
}

export async function as(w: World, key: string, sensitive = false) {
  const c = w.client();
  if (sensitive) await c.loginSensitive(`${key}@test.ci`); else await c.login(`${key}@test.ci`);
  return c;
}

export const db = { get, all, run };
export { totp };
