import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react(), { name: 'ocr-assets', async buildStart() { await import('./scripts/copy-ocr.mjs'); } }],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.API_TARGET ?? 'http://localhost:4000', changeOrigin: true },
      '/socket.io': { target: process.env.API_TARGET ?? 'http://localhost:4000', ws: true, changeOrigin: true },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
});
