import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, relative } from '../../lib/api';
import { Badge } from '../../components/ui';
import { I } from '../../components/icons';

function prefersReducedMotion() {
  if (typeof window === 'undefined') return false;
  return document.documentElement.getAttribute('data-motion') === 'reduce' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface WallItem { id: number; title: string; summary: string | null; is_official: number; pinned: number; requires_ack: number; publish_at: string; read_at: string | null }

function Item({ a, featured }: { a: WallItem; featured?: boolean }) {
  const toConfirm = !!a.requires_ack && !a.read_at;
  return (
    <Link to={`/campus/${a.id}`} className={`wall-item${featured ? ' is-featured' : ''}`}>
      <div className="row wrap" style={{ gap: 6 }}>
        {a.pinned ? <Badge kind="accent">Épinglé</Badge> : null}
        {a.is_official ? <Badge kind="official">Officiel</Badge> : null}
        {toConfirm ? <Badge kind="warning" dot>À confirmer</Badge> : null}
        <span className="small faint" style={{ marginLeft: 'auto' }}>{relative(a.publish_at)}</span>
      </div>
      <strong className="wall-title">{a.title}</strong>
      {a.summary && <span className="small muted wall-summary">{a.summary}</span>}
    </Link>
  );
}

/**
 * Mur d'annonces : la plus importante (épinglée, puis officielle, puis la plus récente) reste en tête ;
 * les autres défilent une à une. Le défilement s'arrête au survol, au focus, sur demande (bouton pause)
 * et n'existe pas du tout si l'utilisateur a demandé de réduire les animations : la liste est alors affichée en entier.
 */
export function AnnouncementWall() {
  const q = useQuery<WallItem[]>({ queryKey: ['wall'], queryFn: () => api.get('/campus/wall'), refetchInterval: 120_000 });
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const reduce = prefersReducedMotion();
  const items = q.data ?? [];
  const [head, ...rest] = items;
  const auto = !reduce && !paused && !hover && rest.length > 1;
  useEffect(() => {
    if (!auto) return;
    const t = window.setInterval(() => setI((n) => (n + 1) % rest.length), 6000);
    return () => window.clearInterval(t);
  }, [auto, rest.length]);
  useEffect(() => { if (i >= rest.length) setI(0); }, [rest.length, i]);

  return (
    <section className="card wall" aria-label="Annonces du campus">
      <div className="card-head"><h4>Annonces</h4>{items.length > 0 && <Link to="/campus" className="small">Tout voir <I.chevR size={12} style={{ verticalAlign: -1 }} /></Link>}</div>
      {q.isLoading ? <p className="muted small">Chargement…</p> : !head ? (
        <div className="empty-inline"><p className="muted small">Aucune annonce récente sur le campus.</p><Link to="/campus" className="small empty-inline-action">Voir le campus <I.chevR size={12} style={{ verticalAlign: -1 }} /></Link></div>
      ) : (
        <div className="stack" style={{ ['--gap' as any]: '10px' }}>
          <Item a={head} featured />
          {rest.length > 0 && (reduce
            ? <div className="divider-list">{rest.map((a) => <Item key={a.id} a={a} />)}</div>
            : (
              <div role="group" aria-label="Autres annonces" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocus={() => setHover(true)} onBlur={() => setHover(false)}>
                <div className="wall-stage" aria-live={auto ? 'off' : 'polite'}><div key={rest[i]?.id} className="wall-slide"><Item a={rest[i] ?? rest[0]} /></div></div>
                {rest.length > 1 && (
                  <div className="row spread wall-ctrl">
                    <span className="small faint" aria-hidden="true">{i + 1} / {rest.length}</span>
                    <span className="row" style={{ gap: 4 }}>
                      <button type="button" className="btn btn-ghost btn-sm" aria-label="Annonce précédente" onClick={() => setI((n) => (n - 1 + rest.length) % rest.length)}><I.chevL size={14} /></button>
                      <button type="button" className="btn btn-ghost btn-sm" aria-pressed={paused} onClick={() => setPaused((p) => !p)}>{paused ? 'Reprendre' : 'Pause'}</button>
                      <button type="button" className="btn btn-ghost btn-sm" aria-label="Annonce suivante" onClick={() => setI((n) => (n + 1) % rest.length)}><I.chevR size={14} /></button>
                    </span>
                  </div>
                )}
              </div>
            ))}
        </div>
      )}
    </section>
  );
}
