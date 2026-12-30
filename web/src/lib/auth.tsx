import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { connectSocket, disconnectSocket } from './socket';
import { wipeLocalData } from './offline';
import { forgetDeviceOnServer } from './push';

export interface Me {
  user: {
    id: number; email: string; first_name: string; last_name: string; matricule: string | null;
    program_name?: string; program_code?: string; level_code?: string; level_name?: string; group_name?: string;
    academic_year?: string; department_name?: string; avatar_file_id: number | null; bio: string | null; phone: string | null;
    show_online: number; mfa_enabled: number; onboarded_at: string | null;
  };
  roles: string[];
  primaryRole: string;
  permissions: string[];
  mfa: { required: boolean; enabled: boolean; verified: boolean; enrollCode?: boolean };
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  can: (perm: string) => boolean;
  hasRole: (role: string) => boolean;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
}
const Ctx = createContext<AuthCtx>(null as any);
export const useAuth = () => useContext(Ctx);
/** Cet appareil a déjà eu une session : sinon, un visiteur n'a aucune raison d'attendre la réponse du serveur pour voir la page de connexion. */
export function hasSessionHint() { try { return !!localStorage.getItem('uc-me'); } catch { return false; } }

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery<Me | null>({
    queryKey: ['me'],
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      try {
        const m = await api.get<Me | { anonymous: true }>('/auth/session');
        if ('anonymous' in m) { try { localStorage.removeItem('uc-me'); } catch { /* ignoré */ } return null; }
        try { localStorage.setItem('uc-me', JSON.stringify(m)); } catch { /* stockage indisponible */ }
        return m;
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.code === 'mfa_required')) {
          try { localStorage.removeItem('uc-me'); } catch { /* ignoré */ }
          return null;
        }
        // Réseau indisponible (pas de réponse du serveur) : dernière identité connue, pour pouvoir consulter UniOffline.
        // C'est purement visuel : le serveur reste seul juge des droits dès que le réseau revient.
        if (!(e instanceof ApiError)) {
          try { const c = localStorage.getItem('uc-me'); if (c) return JSON.parse(c) as Me; } catch { /* ignoré */ }
        }
        throw e;
      }
    },
  });
  const me = q.data ?? null;
  const ready = !!me && (!me.mfa.required || me.mfa.verified);

  useEffect(() => {
    if (ready) connectSocket(qc); else disconnectSocket();
  }, [ready, qc]);

  // Une réponse 401 « non authentifié » en cours d'utilisation déconnecte l'interface (la garde de route redirige vers /connexion)
  useEffect(() => {
    const onExpired = () => {
      try { localStorage.removeItem('uc-me'); } catch { /* ignoré */ }
      disconnectSocket();
      qc.setQueryData(['me'], null);
    };
    window.addEventListener('uc:unauthenticated', onExpired);
    return () => window.removeEventListener('uc:unauthenticated', onExpired);
  }, [qc]);

  const value = useMemo<AuthCtx>(() => {
    const perms = new Set(me?.permissions ?? []);
    return {
      me, loading: q.isLoading,
      can: (p) => perms.has(p),
      hasRole: (r) => !!me?.roles.includes(r),
      refresh: () => qc.invalidateQueries({ queryKey: ['me'] }),
      logout: async () => {
        await forgetDeviceOnServer();
        await api.post('/auth/logout').catch(() => {});
        disconnectSocket();
        // 1) on annonce d'abord la déconnexion à l'observateur actif de ['me'] (déclenche la redirection) ;
        // 2) on purge ensuite toutes les autres données en cache : rien de privé ne doit survivre pour le prochain utilisateur.
        qc.setQueryData(['me'], null);
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
        wipeLocalData();
      },
    };
  }, [me, q.isLoading, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
