import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, fmtTime } from '../../lib/api';
import { DAY_END, DAY_START, ringArcs, type RingArc } from '../../lib/dayModel';
import { I } from '../../components/icons';

interface Slot { kind: string; starts_at: string; ends_at: string; subject: string; status?: string }
const R = 52, C = 2 * Math.PI * R;
const minOf = (iso: string | number) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
const dur = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`);

function arcProps(a: RingArc) {
  const span = DAY_END - DAY_START;
  const len = ((a.to - a.from) / span) * C;
  return { strokeDasharray: `${Math.max(0, len - 1.2)} ${C}`, strokeDashoffset: -(((a.from - DAY_START) / span) * C) };
}

/** L'anneau de la journée : les cours en bleu, les pauses en jaune comme sur le modèle d'emploi du temps, un point pour « maintenant ». */
export function DayRing({ week }: { week: Slot[] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const today = week.filter((s) => s.status !== 'cancelled' && sameDay(Date.parse(s.starts_at), now));
  const slots = today.map((s) => ({ startMin: minOf(s.starts_at), endMin: minOf(s.ends_at) || 1440, kind: s.kind }));
  const arcs = ringArcs(slots);
  const nm = minOf(now);
  const span = DAY_END - DAY_START;
  const inDay = nm >= DAY_START && nm <= DAY_END;
  const ang = ((Math.min(Math.max(nm, DAY_START), DAY_END) - DAY_START) / span) * 2 * Math.PI - Math.PI / 2;
  const current = today.find((s) => Date.parse(s.starts_at) <= now && now < Date.parse(s.ends_at));
  const left = today.filter((s) => Date.parse(s.ends_at) > now).reduce((m, s) => m + Math.round((Date.parse(s.ends_at) - Math.max(now, Date.parse(s.starts_at))) / 60000), 0);
  const onBreak = !current && arcs.some((a) => a.kind === 'break' && nm >= a.from && nm < a.to);
  const label = !today.length ? 'Pas de cours aujourd’hui' : current ? `${current.subject} jusqu’à ${fmtTime(current.ends_at)}` : onBreak ? 'Pause en cours' : left ? `Encore ${dur(left)} de cours` : 'Journée terminée';
  const summary = `Journée : ${today.length ? today.map((s) => `${s.subject} de ${fmtTime(s.starts_at)} à ${fmtTime(s.ends_at)}`).join(' ; ') : 'aucun cours'}. ${label}.`;
  return (
    <section className="card day-ring" aria-labelledby="day-ring-t">
      <h3 id="day-ring-t" className="small muted" style={{ margin: 0 }}>Ma journée</h3>
      <svg viewBox="0 0 140 140" role="img" aria-label={summary} className="day-ring-svg">
        <g transform="rotate(-90 70 70)" fill="none" strokeWidth="14">
          <circle cx="70" cy="70" r={R} className="ring-track" />
          {arcs.map((a, i) => <circle key={i} cx="70" cy="70" r={R} className={`ring-arc is-${a.kind}`} {...arcProps(a)} />)}
        </g>
        {inDay && <circle cx={70 + R * Math.cos(ang)} cy={70 + R * Math.sin(ang)} r="6" className="ring-now" />}
      </svg>
      <p className="day-ring-label" aria-hidden="true">{label}</p>
      <ul className="day-ring-legend small muted" aria-hidden="true">
        <li><i className="dot is-class" /> Cours</li><li><i className="dot is-break" /> Pauses</li>{arcs.some((a) => a.kind === 'exam') && <li><i className="dot is-exam" /> Examen</li>}
      </ul>
    </section>
  );
}

/** Série d'assiduité : positive, personnelle, jamais comparée aux autres. */
export function StreakCard() {
  const q = useQuery({ queryKey: ['attendance-me'], queryFn: () => api.get('/attendance/me'), retry: false });
  if (q.isLoading || q.isError || !q.data?.streak) return null;
  const { current, best } = q.data.streak as { current: number; best: number };
  return (
    <section className="card streak-card" aria-labelledby="streak-t">
      <h3 id="streak-t" className="small muted" style={{ margin: 0 }}>Assiduité</h3>
      <div className="streak-main">
        <span className={`streak-flame ${current > 0 ? 'is-lit' : ''}`} aria-hidden="true"><I.flame size={34} /></span>
        <div>
          <p className="streak-count" data-testid="streak-count"><strong>{current}</strong> {current > 1 ? 'jours de présence d’affilée' : current === 1 ? 'jour de présence' : 'jour pour le moment'}</p>
          <p className="small muted" style={{ margin: 0 }}>{current > 0 ? (best > current ? `Ton record : ${best} jours. Continue !` : 'C’est ton meilleur moment. Continue !') : 'Pointe ta présence à ta prochaine séance pour lancer ta série.'}</p>
        </div>
      </div>
      <p className="small faint" style={{ margin: 0 }}>Compte les séances pointées en cours. Une absence justifiée par l’administration ne casse pas ta série. <Link to="/presence">Voir mes présences</Link></p>
    </section>
  );
}
