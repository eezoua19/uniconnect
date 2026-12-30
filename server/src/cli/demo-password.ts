// Remplace le mot de passe commun des comptes de DÉMONSTRATION par celui donné dans DEMO_PW (utilisé par scripts/demo-public.mjs
// pour une démo publiée sur Internet : le mot de passe de démonstration public « UniConnect2026! » ne doit jamais être exposé).
import { openDb, migrate, run, get } from '../db.ts';
import { hashPassword, passwordIssues } from '../lib/security.ts';

const pw = process.env.DEMO_PW ?? '';
if (!pw) { console.error('DEMO_PW manquant'); process.exit(1); }
const issues = passwordIssues(pw);
if (pw.toLowerCase() === 'uniconnect2026!') { console.error("Mot de passe refusé : c'est le mot de passe de démonstration PUBLIC (écrit dans le dépôt et la documentation)."); process.exit(1); }
if (issues.length) { console.error('Mot de passe refusé :', issues.join(' ; ')); process.exit(1); }
openDb(); migrate();
const r = run("UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE email LIKE '%@demo.uniconnect.ci'", hashPassword(pw));
console.log(`${r.changes} comptes de démonstration mis à jour (sur ${get<any>('SELECT COUNT(*) AS n FROM users').n} comptes).`);
process.exit(0);
