// Création sécurisée du premier Super Administrateur (jamais via inscription publique).
// Usage : npm run bootstrap:superadmin -w server -- --email a@b.c --name "Prénom Nom" [--password ...]
import { createInterface } from 'node:readline/promises';
import { openDb, migrate, get, run, tx, now } from '../db.ts';
import { hashPassword, passwordIssues, randomToken } from '../lib/security.ts';
import { syncRbac } from './seed-helpers.ts';

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const email = (arg('email') ?? '').trim().toLowerCase();
const name = arg('name') ?? '';
let password = arg('password');

openDb();
migrate();
syncRbac();

if (!email || !name.includes(' ')) {
  console.error('Usage : --email adresse@univ --name "Prénom Nom" [--password ...]');
  process.exit(1);
}

const [first, ...rest] = name.trim().split(/\s+/);
const last = rest.join(' ');

if (get('SELECT 1 FROM users WHERE email = ?', email)) {
  console.error(`Un compte existe déjà pour ${email}. Promouvez-le via l'interface Super Administrateur.`);
  process.exit(1);
}

const run_ = async () => {
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = await rl.question('Mot de passe du Super Administrateur (laisser vide pour en générer un) : ');
    rl.close();
  }
  let generated = false;
  if (!password) { password = randomToken(9).replace(/[^A-Za-z0-9]/g, '') + 'A9!'; generated = true; }
  const issues = passwordIssues(password);
  if (issues.length && !generated) { console.error(`Mot de passe trop faible : ${issues.join(', ')}`); process.exit(1); }

  const count = get<any>("SELECT COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'").n;
  const id = tx(() => {
    const r = run('INSERT INTO users(email, password_hash, first_name, last_name, mfa_enabled, password_changed_at) VALUES (?,?,?,?,0,?)', email, hashPassword(password!), first, last, now());
    run("INSERT INTO user_roles(user_id, role_id) SELECT ?, id FROM roles WHERE code = 'superadmin'", r.id);
    run("INSERT INTO audit_logs(at, actor_id, action, entity, entity_id, details, ip, severity, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?)",
      now(), null, 'bootstrap.superadmin', 'user', String(r.id), JSON.stringify({ email }), 'cli', 'critical',
      get<any>('SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1')?.hash ?? 'GENESIS', 'bootstrap');
    return r.id;
  });
  console.log(`\n✅ Super Administrateur créé (#${id}) : ${email}`);
  if (generated) console.log(`   Mot de passe temporaire : ${password}`);
  console.log(`   ⚠ Activez la double authentification dès la première connexion.`);
  if (count > 0) console.log(`   (Il y avait déjà ${count} Super Administrateur·s.)`);
  process.exit(0);
};
run_();
