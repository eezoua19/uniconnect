import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './design/tokens.css';
import './design/base.css';
import './design/components.css';
import './design/shell.css';
import './design/modules.css';
import './design/motion.css';
import './design/tablet.css';
import './design/touch.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router';
import { App } from './app/App';
import { AuthProvider } from './lib/auth';
import { ToastProvider } from './components/ui';
import { applyDisplay } from './lib/display';
import { CursorFx } from './components/CursorFx';

applyDisplay();   // thème, taille du texte, contraste et animations choisis par la personne : appliqués avant le premier affichage

const qc = new QueryClient({
  // networkMode « offlineFirst » : sans réseau, une page jamais chargée affiche son message d'erreur au lieu de rester « en pause » (données absentes, écran « Cette page a rencontré un problème »)
  defaultOptions: { queries: { networkMode: 'offlineFirst', staleTime: 20_000, refetchOnWindowFocus: false, retry: (n, e: any) => e?.status >= 500 && n < 2 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
            <CursorFx />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

// UniOffline : la coquille de l'application est mise en cache pour se charger sans réseau (production uniquement)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const register = () => { navigator.serviceWorker.register('/sw.js').catch(() => { /* non bloquant : l'application fonctionne sans */ }); };
  // L'événement « load » peut déjà être passé quand ce module s'exécute
  if (document.readyState === 'complete') register(); else window.addEventListener('load', register, { once: true });
}
