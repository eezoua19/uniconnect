// Tests unitaires de l'interface (Vitest + Testing Library, DOM simulé jsdom). Lancement : npm test -w web
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'], restoreMocks: true },
});
