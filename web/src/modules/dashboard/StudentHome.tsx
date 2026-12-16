import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { fmtDate, fmtTime } from '../../lib/api';

/**
 * Accueil étudiant (thème UJA) : « En ce moment », « Ma semaine » et « Examens à venir ».
 * Tout est calculé à partir des créneaux réels de la semaine renvoyés par /api/dashboard (rien n'est inventé).
 */

interface Slot { kind: string; starts_at: string; ends_at: string; subject: string; room: string; room_name?: string }

const minutes = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
const dayKey = (iso: string | number) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
/** « 1 h 05 », « 45 min », « 6 h » */
export function duration(min: number) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}
const roomText = (s: Slot) => (s.room === 'À préciser' ? 'Salle communiquée plus tard' : s.room_name || s.room);

/** Heure courante, rafraîchie chaque minute : la barre de progression et le compte à rebours restent justes sans recharger. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

export function Hello({ firstName, program }: { firstName: string; program: string | null }) {
  return (
    <header className="hello">
      <h1>Salut {firstName} !</h1>
      <p className="hello-date"><strong>{cap(fmtDate(new Date().toISOString(), { weekday: 'long', day: 'numeric', month: 'long' }))}</strong>{program ? `, ${program}` : ''}</p>
    </header>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Grand bloc bleu : le créneau en cours (avec sa progression) ou le prochain, et ce qui suit. */
export function NowCard({ week, next }: { week: Slot[]; next: Slot[] }) {
  const now = useNow();
  const today = week.filter((s) => dayKey(s.starts_at) === dayKey(now));
  const current = today.find((s) => Date.parse(s.starts_at) <= now && now < Date.parse(s.ends_at));
  const upcoming = (current ? today.filter((s) => Date.parse(s.starts_at) >= Date.parse(current.ends_at)) : today.filter((s) => Date.parse(s.starts_at) > now))[0];
  const doneExams = today.filter((s) => s.kind === 'EXAMEN' && Date.parse(s.ends_at) <= now);
  const later = !current && !upcoming ? next.find((s) => Date.parse(s.starts_at) > now) : null;

  let label: string, title: string, right: React.ReactNode, progress: number | null = null;
  if (current) {
    label = current.kind === 'EXAMEN' ? 'Examen en cours' : 'En ce moment';
    title = current.subject;
    const total = minutes(current.starts_at, current.ends_at), done = Math.round((now - Date.parse(current.starts_at)) / 60000);
    progress = Math.min(100, Math.max(0, (done / total) * 100));
    right = <>{fmtTime(current.starts_at)} – {fmtTime(current.ends_at)}<small>Encore {duration(Math.max(total - done, 1))}</small></>;
  } else if (upcoming) {
    label = upcoming.kind === 'EXAMEN' ? 'Prochain examen' : 'Prochain créneau';
    title = upcoming.subject;
    right = <>{fmtTime(upcoming.starts_at)} – {fmtTime(upcoming.ends_at)}<small>Dans {duration(Math.max(1, Math.round((Date.parse(upcoming.starts_at) - now) / 60000)))}</small></>;
  } else if (later) {
    label = today.length ? 'Journée terminée' : 'Rien aujourd’hui';
    title = `Prochain : ${later.subject}`;
    right = <>{cap(fmtDate(later.starts_at, { weekday: 'long', day: 'numeric' }))}<small>à {fmtTime(later.starts_at)}</small></>;
  } else {
    label = 'Emploi du temps';
    title = today.length ? 'Journée terminée' : 'Aucun cours prévu';
    right = null;
  }
  const after = current ? upcoming : null;

  return (
    <section className="now-card" aria-label={label}>
      <div className="now-main"><span className="now-label">{label}</span><h2>{title}</h2></div>
      {right && <div className="now-time">{right}</div>}
      {progress != null && <div className="now-bar" role="progressbar" aria-label="Avancement du créneau" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><i style={{ width: `${progress}%` }} /></div>}
      <div className="now-foot">
        {after ? <span>Ensuite : <strong>{after.subject}</strong> à {fmtTime(after.starts_at)}</span> : <span />}
        {doneExams.length ? <span>Aujourd’hui : examen de {doneExams.map((e) => e.subject).join(', ')} terminé</span> : null}
        <Link to="/planning" className="now-link">Voir l’emploi du temps</Link>
      </div>
    </section>
  );
}

const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

/** Graphique volontairement simple : une barre par jour, la durée écrite au-dessus, « Examen » sous les jours concernés. */
export function WeekChart({ week }: { week: Slot[] }) {
  const now = new Date();
  const monday = new Date(now); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const days = DAYS.map((name, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const slots = week.filter((s) => dayKey(s.starts_at) === dayKey(d.getTime()));
    return { name, date: d.getDate(), min: slots.reduce((t, s) => t + minutes(s.starts_at, s.ends_at), 0), exam: slots.some((s) => s.kind === 'EXAMEN'), today: dayKey(d.getTime()) === dayKey(now.getTime()), past: d < new Date(new Date().setHours(0, 0, 0, 0)) };
  });
  const max = Math.max(...days.map((d) => d.min), 1);
  const total = days.reduce((t, d) => t + d.min, 0);
  const exams = week.filter((s) => s.kind === 'EXAMEN').length;
  if (!total) return (
    <section className="week-card" aria-labelledby="ma-semaine"><h3 id="ma-semaine">Ma semaine</h3><p className="week-sum">Aucun créneau cette semaine dans ton emploi du temps.</p></section>
  );
  return (
    <section className="week-card" aria-labelledby="ma-semaine">
      <h3 id="ma-semaine">Ma semaine</h3>
      <p className="week-sum"><strong>{duration(total)}</strong> au programme cette semaine{exams ? <>, dont <strong>{exams} examen{exams > 1 ? 's' : ''}</strong></> : null}.</p>
      <ol className="week-cols">
        {days.map((d) => (
          <li key={d.name} className={`week-col${d.today ? ' is-today' : ''}${d.past ? ' is-past' : ''}`} aria-label={`${d.today ? 'Aujourd’hui' : `${d.name} ${d.date}`} : ${d.min ? duration(d.min) : 'libre'}${d.exam ? ', examen' : ''}`}>
            <span className="week-val" aria-hidden="true">{d.min ? duration(d.min) : 'Libre'}</span>
            <span className="week-bar" aria-hidden="true" style={{ height: `${Math.round((d.min / max) * 150)}px` }} />
            <span className="week-day" aria-hidden="true">{d.today ? 'Aujourd’hui' : `${d.name} ${d.date}`}</span>
            <span className={d.exam ? 'week-exam' : 'week-exam is-none'} aria-hidden="true">{d.exam ? 'Examen' : ''}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ExamList({ exams }: { exams: Slot[] }) {
  if (!exams.length) return null;
  const rel = (iso: string) => {
    const d = new Date(iso), t = new Date(); t.setHours(0, 0, 0, 0);
    const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - t.getTime()) / 86_400_000);
    return diff === 0 ? 'Aujourd’hui' : diff === 1 ? 'Demain' : cap(fmtDate(iso, { weekday: 'long' }));
  };
  return (
    <section aria-labelledby="examens-a-venir">
      <h3 id="examens-a-venir" className="home-h3">Examens à venir</h3>
      <ul className="exam-list">
        {exams.map((e) => (
          <li key={e.starts_at + e.subject}>
            <span className="exam-when">{rel(e.starts_at)}</span>
            <span className="exam-what"><strong>{e.subject}</strong><span>{cap(fmtDate(e.starts_at, { weekday: 'long', day: 'numeric', month: 'long' }))}, {fmtTime(e.starts_at)} – {fmtTime(e.ends_at)}</span></span>
            <span className={`exam-room${e.room === 'À préciser' ? ' is-tbd' : ''}`}>{roomText(e)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
