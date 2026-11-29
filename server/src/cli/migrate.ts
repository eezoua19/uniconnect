import { openDb, migrate } from '../db.ts';
openDb();
const applied = migrate();
console.log(applied.length ? `Migrations appliquées : ${applied.join(', ')}` : 'Base déjà à jour.');
