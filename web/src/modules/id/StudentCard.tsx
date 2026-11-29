import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate } from '../../lib/api';
import { Badge, Button, ErrorBox, ListSkeleton, PageHead, Avatar, useToast, errMsg } from '../../components/ui';
import { I } from '../../components/icons';
import { BrandMark } from '../../components/Brand';

export function StudentCardPage() {
  const qc = useQueryClient(); const toast = useToast();
  const card = useQuery({ queryKey: ['id-card'], queryFn: () => api.get('/id/card'), refetchInterval: 4 * 60_000 }); // le jeton est renouvelé avant son expiration (5 min)
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!card.data?.tokenExpiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.round((Date.parse(card.data.tokenExpiresAt) - Date.now()) / 1000)));
    tick(); const t = setInterval(tick, 1000); return () => clearInterval(t);
  }, [card.data?.tokenExpiresAt]);
  const lost = useMutation({ mutationFn: () => api.post('/id/card/report-lost'), onSuccess: () => { toast('Carte désactivée. Contactez la scolarité pour en obtenir une nouvelle.', 'success'); qc.invalidateQueries({ queryKey: ['id-card'] }); }, onError: (e) => toast(errMsg(e), 'error') });

  if (card.isLoading) return <ListSkeleton rows={2} />;
  if (card.error) return <ErrorBox error={card.error} />;
  const { card: c, profile: p } = card.data;
  const active = c.status === 'active';
  const label = { active: 'Active', suspended: 'Suspendue', lost: 'Déclarée perdue', expired: 'Expirée' }[c.status as string];
  return (
    <div className="stack" style={{ ['--gap' as any]: '24px' }}>
      <PageHead eyebrow="UniID" title="Carte étudiante numérique" subtitle="Présentez ce QR code au personnel habilité. Il se renouvelle automatiquement." />
      <div className="id-card" data-uni="card-qr" data-status={c.status}>
        <div className="id-top"><div className="brand" style={{ padding: 0, fontSize: '1rem' }}><BrandMark />UniConnect</div><span className="mono small" style={{ opacity: 0.8 }}>{c.card_number}</span></div>
        <div className="id-body">
          <div className="id-photo"><Avatar first={p.first_name} last={p.last_name} size="lg" fileId={p.avatar_file_id} /></div>
          <div className="grow">
            <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.4rem', fontWeight: 750, lineHeight: 1.15 }}>{p.first_name}<br />{p.last_name.toUpperCase()}</div>
            <dl className="id-dl"><dt>Matricule</dt><dd className="mono">{p.matricule}</dd><dt>Filière</dt><dd>{p.program} · {p.level}</dd><dt>Année</dt><dd>{p.academic_year}</dd><dt>Valide jusqu’au</dt><dd>{fmtDate(c.expires_on)}</dd></dl>
          </div>
          <div className="id-qr">
            {active && card.data.qrSvg ? <div dangerouslySetInnerHTML={{ __html: card.data.qrSvg }} role="img" aria-label="QR code de vérification" /> : <div className="id-void"><I.lock size={32} /><span>{label}</span></div>}
          </div>
        </div>
        <div className="id-foot"><Badge kind={active ? 'success' : 'danger'} dot>{label}</Badge>{active && <span className="small" style={{ opacity: 0.8 }}>QR valable encore {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>}</div>
      </div>
      <div className="grid cols-2">
        <div className="card"><h4 style={{ marginBottom: 6 }}>Sécurité</h4><p className="small muted">Le QR code ne contient aucune donnée personnelle : seulement un jeton temporaire, vérifié côté serveur. Une capture d’écran devient invalide après quelques minutes.</p></div>
        <div className="card"><h4 style={{ marginBottom: 6 }}>Carte perdue ou volée ?</h4><p className="small muted" style={{ marginBottom: 12 }}>Désactivez-la immédiatement. Le personnel verra qu’elle n’est plus valide.</p>{active && <Button variant="danger" loading={lost.isPending} onClick={() => confirm('Déclarer cette carte perdue ? Elle sera désactivée immédiatement.') && lost.mutate()}>Déclarer perdue</Button>}</div>
      </div>
    </div>
  );
}

/** Page publique de vérification (ouverte par le scan du QR). Données minimales uniquement. */
export function VerifyPage() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['verify', token], queryFn: () => api.get(`/id/verify/${token}`), retry: false });
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--bg)' }}>
      <div className="card stack" style={{ width: 'min(420px, 100%)', textAlign: 'center', alignItems: 'center' }}>
        <div className="brand" style={{ color: 'var(--text)', padding: 0 }}><BrandMark />UniConnect</div>
        {q.isLoading ? <p className="muted">Vérification…</p> : q.error ? <ErrorBox error={q.error} /> : q.data.valid ? (
          <><span className="avatar lg" style={{ background: 'var(--success-100)', color: 'var(--success-700)' }}><I.check size={28} /></span><h2>Carte valide</h2><div><strong>{q.data.holder.name}</strong><div className="muted">{q.data.holder.program} · {q.data.holder.level}</div><div className="muted small">{q.data.holder.academic_year}</div></div></>
        ) : (<><span className="avatar lg" style={{ background: 'var(--danger-100)', color: 'var(--danger-700)' }}><I.x size={28} /></span><h2>Carte non valide</h2><p className="muted">{q.data.reason}</p></>)}
        {q.data && <p className="faint small">Vérifié le {new Date(q.data.checked_at).toLocaleString('fr-FR')}</p>}
      </div>
    </div>
  );
}
