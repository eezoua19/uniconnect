// Supprime les comptes de démonstration (@demo.uniconnect.ci) et ce qui en dépend, en gardant les comptes réels.
//   npm run purge:demo -w server                 → simulation : affiche ce qui serait supprimé, ne change rien
//   npm run purge:demo -w server -- --apply      → sauvegarde la base puis supprime
//   ... -- --apply --allow-empty                 → nécessaire si aucun compte réel ne resterait (plus personne ne pourrait se connecter)
import { openDb, migrate } from '../db.ts';
import { createBackup } from '../lib/backup.ts';
import { purgeDemoAccounts, DEMO_EMAIL_LIKE } from '../lib/purgeDemo.ts';

const apply = process.argv.includes('--apply');
const allowEmpty = process.argv.includes('--allow-empty');
openDb();
migrate();

const plan = purgeDemoAccounts(false);
console.log(`Comptes de démonstration (${DEMO_EMAIL_LIKE}) : ${plan.demoAccounts} — comptes réels conservés : ${plan.realAccounts}`);
for (const [t, n] of Object.entries(plan.tables).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(6)}  ${t}`);
for (const [t, n] of Object.entries(plan.detached).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(6)}  ${t} : lien retiré, ligne conservée`);
if (Object.keys(plan.leftovers).length) {
  console.log('\nRestera (organisation d’exemple, non liée aux comptes supprimés) : ' + Object.entries(plan.leftovers).map(([t, n]) => `${t} ${n}`).join(', '));
  console.log('Ces lignes ne sont pas supprimées : des comptes réels (filière, groupe…) peuvent s’y rattacher. À remplacer par la vraie organisation dans l’administration.');
}
if (!plan.demoAccounts) { console.log('Rien à supprimer.'); process.exit(0); }
if (!apply) { console.log('\nSimulation seulement : rien n’a été supprimé. Ajoute --apply pour supprimer.'); process.exit(0); }
if (!plan.realAccounts && !allowEmpty) {
  console.error('\nAucun compte réel ne resterait : plus personne ne pourrait se connecter. Crée d’abord ton compte (npm run bootstrap:superadmin -w server) ou ajoute --allow-empty.');
  process.exit(1);
}
const b = createBackup(null);
console.log(`\nSauvegarde faite : ${b.file}`);
const done = purgeDemoAccounts(true);
console.log(`✅ ${done.demoAccounts} compte(s) de démonstration supprimé(s) ; ${done.realAccounts} compte(s) réel(s) conservé(s).`);
