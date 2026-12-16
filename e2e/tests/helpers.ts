import { expect, type Page } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

export const BASE = 'http://localhost:4101';
export const PASSWORD = 'UniConnect2026!';
export const ACCOUNTS = {
  student: 'etudiant1@demo.uniconnect.ci',
  teacher: 'prof.diarra@demo.uniconnect.ci',
  secretary: 'secretariat.gi@demo.uniconnect.ci',
  communication: 'communication@demo.uniconnect.ci',
  officer: 'scolarite@demo.uniconnect.ci',
  admin: 'admin@demo.uniconnect.ci',
  superadmin: 'super.admin@demo.uniconnect.ci',
} as const;

/** Connexion « technique » (la session est partagée avec la page) ; la connexion par l'interface est testée à part. */
export async function apiLogin(page: Page, email: string, password = PASSWORD) {
  const r = await page.request.post('/api/auth/login', { data: { email, password }, headers: { origin: BASE } });
  expect(r.status(), `connexion ${email}`).toBe(200);
}

/** Lecture seule de la base TEMPORAIRE du test (jamais celle de l'utilisateur). */
export function db<T = any>(sql: string, ...args: any[]): T[] {
  const d = new DatabaseSync(path.resolve(__dirname, '../../.e2e-data/e2e.db'), { readOnly: true });
  try { return d.prepare(sql).all(...args) as T[]; } finally { d.close(); }
}

const CRASH = /a rencontré un problème|Réessayer/;
/** Une page est « bonne » si elle affiche du contenu et aucun écran d'erreur (un écran blanc n'est PAS bon). */
export async function expectHealthy(page: Page, label: string) {
  await expect(page.locator('main, .auth-main').first(), `${label} : contenu`).not.toBeEmpty({ timeout: 15_000 });
  await page.waitForTimeout(600); // laisse passer les chargements différés
  const text = await page.locator('body').innerText();
  expect(text, `${label} : écran d'erreur`).not.toMatch(CRASH);
  expect(text.trim().length, `${label} : page vide`).toBeGreaterThan(40);
}

/** Collecte les erreurs JavaScript non gérées pendant un test. */
export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
