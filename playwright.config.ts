import { defineConfig } from '@playwright/test';

// Tests de bout en bout : un vrai Chrome (celui installé sur la machine, rien n'est téléchargé) pilote l'application
// compilée, branchée sur une base temporaire (voir e2e/start-server.mjs). Lancement : npm run e2e
export default defineConfig({
  testDir: './e2e/tests',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 1,                    // une seule base SQLite partagée : les fichiers de test s'enchaînent
  retries: 0,                    // pas de relance qui masquerait un défaut intermittent
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4101',
    // Par défaut, le bandeau de consentement est déjà traité (refus) pour qu'il ne masque pas les boutons des autres tests ;
    // le comportement du bandeau lui-même est testé à part, sans cet état (17-production.spec.ts).
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:4101', localStorage: [{ name: 'uc-consent', value: JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() }) }] }] },
    channel: process.env.E2E_BROWSER ?? 'chrome',   // E2E_BROWSER=msedge pour Edge
    headless: true,
    locale: 'fr-FR',
    timezoneId: 'Africa/Abidjan',
    viewport: { width: 1280, height: 800 },
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  outputDir: './.e2e-data/results',
  webServer: {
    command: 'node e2e/start-server.mjs',
    url: 'http://localhost:4101/api/health',
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
