// Vérifie qu'un serveur PUBLIC n'accepte pas le mot de passe de démonstration publié dans le dépôt (UniConnect2026!).
//   node scripts/check-demo-accounts.mjs https://adresse-du-serveur
// Seul test possible de l'extérieur : le serveur répond pareil pour « compte inconnu » et « mauvais mot de passe » (volontairement),
// donc on ne peut pas lister les comptes, mais on peut prouver qu'AUCUN ne s'ouvre avec le mot de passe public.
// Code de sortie 0 = rien ne s'ouvre ; 1 = au moins un compte s'ouvre (à corriger tout de suite) ; 2 = serveur injoignable.
// Chaque essai réussi ouvre une session sur le serveur visé : à n'utiliser que sur VOTRE serveur.
const base = (process.argv[2] ?? '').replace(/\/+$/, '');
if (!/^https?:\/\/[^/]+$/i.test(base)) { console.error('Usage : node scripts/check-demo-accounts.mjs https://adresse-du-serveur'); process.exit(2); }
const PASSWORD = 'UniConnect2026!';
const emails = [
  ...Array.from({ length: 13 }, (_, i) => `etudiant${i + 1}@demo.uniconnect.ci`),
  'prof.diarra@demo.uniconnect.ci', 'prof.aka@demo.uniconnect.ci', 'secretariat.gi@demo.uniconnect.ci', 'communication@demo.uniconnect.ci',
  'scolarite@demo.uniconnect.ci', 'support@demo.uniconnect.ci', 'admin@demo.uniconnect.ci', 'super.admin@demo.uniconnect.ci',
];
const open = [];
let unreachable = 0;
for (const email of emails) {
  try {
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }), signal: AbortSignal.timeout(20_000) });
    if (r.status === 200) open.push(email);
    else if (r.status === 429) { console.error(`Limite de tentatives atteinte à ${email} : réessaie dans 15 minutes.`); process.exit(2); }
    else if (r.status >= 500) unreachable++;
  } catch { unreachable++; }
}
if (unreachable === emails.length) { console.error(`Serveur injoignable : ${base}`); process.exit(2); }
if (open.length) { console.error(`DANGER : ${open.length} compte(s) s'ouvrent avec le mot de passe public :\n  ${open.join('\n  ')}`); process.exit(1); }
console.log(`OK : aucun des ${emails.length} comptes de démonstration ne s'ouvre avec le mot de passe public sur ${base}.`);
