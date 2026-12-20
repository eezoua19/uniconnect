import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { Button, useToast, errMsg } from './ui';
import { I } from './icons';

export interface Dnd { manual: boolean; in_class: boolean; allow_urgent: boolean; buffer_min: number; active: boolean; reason: 'manual' | 'class' | null; until: string | null }

export function useDnd() {
  return useQuery<Dnd>({ queryKey: ['dnd'], queryFn: () => api.get('/auth/dnd'), refetchInterval: 60_000, staleTime: 30_000 });
}

export function useSetDnd() {
  const qc = useQueryClient(); const toast = useToast();
  return useMutation({
    mutationFn: (patch: Partial<Pick<Dnd, 'manual' | 'in_class' | 'allow_urgent' | 'buffer_min'>>) => api.put('/auth/dnd', patch),
    // Affichage immédiat du choix ; remis tel quel si le serveur refuse
    onMutate: (patch) => { const prev = qc.getQueryData<Dnd>(['dnd']); if (prev) qc.setQueryData(['dnd'], { ...prev, ...patch }); return { prev }; },
    onSuccess: (d) => qc.setQueryData(['dnd'], d),
    onError: (e, _p, ctx) => { if (ctx?.prev) qc.setQueryData(['dnd'], ctx.prev); toast(errMsg(e), 'error'); },
  });
}

/** Interrupteur rapide « Ne pas déranger » dans la barre du haut : c'est la personne qui l'active, quand elle le veut. */
export function DndButton() {
  const q = useDnd();
  const set = useSetDnd();
  if (!q.data) return null;
  const d = q.data;
  const label = d.active
    ? (d.reason === 'class' ? 'Ne pas déranger : actif pendant votre cours. Touchez pour l’activer en continu.' : 'Ne pas déranger : activé. Touchez pour le désactiver.')
    : 'Activer « Ne pas déranger »';
  return (
    <Button variant="ghost" icon className={`dnd-btn${d.active ? ' is-on' : ''}`} aria-pressed={d.manual} aria-label={label} title={label} loading={set.isPending}
      onClick={() => set.mutate({ manual: !d.manual })}>
      <I.bellOff />{d.active && <span className="dnd-dot" aria-hidden="true" />}
    </Button>
  );
}
