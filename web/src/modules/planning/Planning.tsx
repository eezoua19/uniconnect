import { ImportPlanning } from './ImportPlanning';
import { ImportFile } from './ImportFile';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, fmtTime, fmtDateTime } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { getBundle } from '../../lib/offline';
import { Badge, Button, Empty, ErrorBox, Field, ListSkeleton, Modal, PageHead, TextField, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';

// Thème UJA : une seule famille de bleus ; l'examen est le seul créneau plein (bleu nuit), le rouge est réservé aux annulations.
const KIND_COLOR: Record<string, string> = { CM: 'var(--accent-700)', TD: 'var(--accent-600)', TP: 'var(--navy-500)', EXAMEN: 'var(--navy-900)' };
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d: Date) => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const HOUR0 = 7, HOUR1 = 20;

export function PlanningPage() {
  const { can, me } = useAuth();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'week' | 'day' | 'month' | 'list'>(() => (typeof window !== 'undefined' && window.innerWidth < 700 ? 'list' : 'week'));
  const [cursor, setCursor] = useState(() => { const p = params.get('date'); return p ? new Date(p + 'T12:00:00') : new Date(); });
  const [editing, setEditing] = useState<any | null | 'new'>(null);
  const [importing, setImporting] = useState(false);
  const [depositing, setDepositing] = useState(false);
  const [selected, setSelected] = useState<any>(null);

  const range = useMemo(() => {
    if (view === 'month') { const s = mondayOf(new Date(cursor.getFullYear(), cursor.getMonth(), 1)); return { from: s, to: addDays(s, 42) }; }
    if (view === 'day') return { from: startOfDay(cursor), to: addDays(startOfDay(cursor), 1) };
    if (view === 'list') return { from: startOfDay(new Date()), to: addDays(startOfDay(new Date()), 45) };
    const s = mondayOf(cursor); return { from: s, to: addDays(s, 7) };
  }, [view, cursor]);

  const data = useQuery({ queryKey: ['planning', ymd(range.from), ymd(range.to)], queryFn: () => api.get(`/planning?from=${range.from.toISOString()}&to=${range.to.toISOString()}`), placeholderData: (p) => p });
  const step = view === 'month' ? 30 : view === 'day' ? 1 : 7;
  const move = (dir: number) => setCursor(view === 'month' ? new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1) : addDays(cursor, dir * step));
  const title = view === 'month' ? cursor.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) : view === 'day' ? fmtDate(cursor.toISOString(), { weekday: 'long', day: 'numeric', month: 'long' }) : view === 'list' ? 'Prochaines séances' : `Semaine du ${fmtDate(range.from.toISOString(), { day: 'numeric', month: 'long' })}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- au montage seulement : on retire le paramètre ?date= de l'adresse une fois lu
  useEffect(() => { if (params.get('date')) setParams({}, { replace: true }); }, []);

  return (
    <div className="stack" style={{ ['--gap' as any]: '18px' }}>
      <PageHead eyebrow="UniPlanning" title="Emploi du temps" subtitle={me!.user.group_name ?? undefined}
        actions={<><a className="btn btn-secondary" data-uni="planning-actions" href="/api/planning/export.ics"><I.download /> Exporter (.ics)</a><Button onClick={() => window.print()}><I.file /> PDF</Button>{can('planning.manage') && <Button variant="primary" onClick={() => setDepositing(true)}><I.upload /> Déposer un fichier</Button>}{can('planning.manage') && <Button onClick={() => setImporting(true)}><I.upload /> Importer (CSV)</Button>}{can('planning.manage') && <Button onClick={() => setEditing('new')}><I.plus /> Créer un créneau</Button>}</>} />
      <div className="row wrap spread tt-bar">
        <div className="row wrap" style={{ flex: '1 1 auto' }}>
          {view !== 'list' && <><Button icon variant="secondary" onClick={() => move(-1)} aria-label="Précédent"><I.chevL /></Button><Button variant="secondary" onClick={() => setCursor(new Date())}>Aujourd’hui</Button><Button icon variant="secondary" onClick={() => move(1)} aria-label="Suivant"><I.chevR /></Button></>}
          <h3 className="cap-first tt-title">{title}</h3>
        </div>
        <div className="segmented" role="group" aria-label="Affichage">{([['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['list', 'Liste']] as const).map(([v, l]) => <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{l}</button>)}</div>
      </div>
      {data.isLoading ? <ListSkeleton rows={6} /> : data.error ? <OfflineTimetable error={data.error} retry={() => data.refetch()} onSelect={setSelected} /> : (
        <>
          {view === 'week' && <ModelWeek start={range.from} entries={data.data.entries} groupLabel={groupLabel(data.data.entries, me!.user.group_name)} onSelect={setSelected} />}
          {view === 'day' && <WeekGrid days={1} start={range.from} entries={data.data.entries} onSelect={setSelected} />}
          {view === 'month' && <MonthGrid start={range.from} month={cursor.getMonth()} entries={data.data.entries} onPick={(d) => { setCursor(d); setView('day'); }} />}
          {view === 'list' && <ListView entries={data.data.entries} onSelect={setSelected} />}
        </>)}
      <div className="row wrap small muted">{Object.entries(KIND_COLOR).map(([k, c]) => <span key={k} className="row" style={{ ['--gap' as any]: '6px' }}><span style={{ width: 10, height: 10, borderRadius: 3, background: c }} />{k === 'EXAMEN' ? 'Examen' : k}</span>)}<span style={{ marginLeft: 'auto' }}>Synchronisé {fmtTime(data.data?.syncedAt)}</span></div>
      {selected && <EntryDetail entry={selected} onClose={() => setSelected(null)} onEdit={() => { setEditing(selected); setSelected(null); }} />}
      {editing && <EntryForm entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {importing && <ImportPlanning onClose={() => setImporting(false)} />}
      {depositing && <ImportFile onClose={() => setDepositing(false)} />}
    </div>
  );
}

/** Intitulé du groupe affiché en tête du tableau, comme « L 3 SIL » : celui des séances s'il n'y en a qu'un, sinon celui de l'étudiant. */
function groupLabel(entries: any[], own: string | null | undefined) {
  const labels = [...new Set(entries.map((e) => [e.program_code, e.level_code, e.group_name].filter(Boolean).join(' ')))].filter(Boolean);
  return labels.length === 1 ? labels[0] : own ?? (labels.length > 1 ? 'Plusieurs groupes' : 'Emploi du temps');
}

function layout(entries: any[]) {
  // Répartition en colonnes des créneaux qui se chevauchent le même jour
  const sorted = [...entries].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const cols: any[][] = [];
  const out = new Map<number, { col: number; of: number }>();
  let group: any[] = [], end = '';
  const flush = () => { const n = Math.max(...group.map((g) => out.get(g.id)!.col), 0) + 1; group.forEach((g) => (out.get(g.id)!.of = n)); group = []; cols.length = 0; };
  for (const e of sorted) {
    if (group.length && e.starts_at >= end) flush();
    let c = cols.findIndex((col) => col[col.length - 1].ends_at <= e.starts_at);
    if (c < 0) { cols.push([]); c = cols.length - 1; }
    cols[c].push(e); out.set(e.id, { col: c, of: 1 }); group.push(e); end = group.reduce((m, g) => (g.ends_at > m ? g.ends_at : m), e.ends_at);
  }
  if (group.length) flush();
  return out;
}

function WeekGrid({ days, start, entries, onSelect }: { days: number; start: Date; entries: any[]; onSelect: (e: any) => void }) {
  const hours = Array.from({ length: HOUR1 - HOUR0 }, (_, i) => HOUR0 + i);
  const PX = 52;
  const today = ymd(new Date());
  return (
    <div className="tt-wrap card" style={{ padding: 0 }} tabIndex={0} role="region" aria-label="Emploi du temps (défilable au clavier avec les flèches)">
      <div className="tt-head" style={{ gridTemplateColumns: `56px repeat(${days}, minmax(0, 1fr))`, minWidth: days === 1 ? 0 : 640 }}>
        <div />{Array.from({ length: days }, (_, i) => { const d = addDays(start, i); return <div key={i} className={ymd(d) === today ? 'today' : ''}><span className="eyebrow">{d.toLocaleDateString('fr-FR', { weekday: 'short' })}</span><strong>{d.getDate()}</strong></div>; })}
      </div>
      <div className="tt-body" style={{ gridTemplateColumns: `56px repeat(${days}, minmax(0, 1fr))`, height: hours.length * PX, minWidth: days === 1 ? 0 : 640 }}>
        <div className="tt-hours">{hours.map((h) => <div key={h} style={{ height: PX }}><span className="mono small faint">{String(h).padStart(2, '0')}:00</span></div>)}</div>
        {Array.from({ length: days }, (_, i) => {
          const d = addDays(start, i), key = ymd(d);
          const day = entries.filter((e) => ymd(new Date(e.starts_at)) === key);
          const pos = layout(day);
          return (
            <div key={i} className={`tt-col ${key === today ? 'today' : ''}`} style={{ backgroundSize: `100% ${PX}px` }}>
              {day.map((e) => {
                const s = new Date(e.starts_at), en = new Date(e.ends_at);
                const top = ((s.getHours() + s.getMinutes() / 60) - HOUR0) * PX, h = Math.max(((en.getTime() - s.getTime()) / 3600_000) * PX - 2, 26);
                const p = pos.get(e.id)!;
                return (
                  <button key={e.id} className={`tt-event ${e.status}${e.kind === 'EXAMEN' ? ' is-exam' : ''}`} onClick={() => onSelect(e)} style={{ top, height: h, left: `${(p.col / p.of) * 100}%`, width: `calc(${100 / p.of}% - 3px)`, ['--c' as any]: KIND_COLOR[e.kind] }}>
                    <span className="sr-only">{e.kind} : </span><strong>{e.subject_name}</strong>{' '}<span>{fmtTime(e.starts_at)} · {e.room_code}</span>{e.status === 'cancelled' && <em>Annulé</em>}
                  </button>);
              })}
            </div>);
        })}
      </div>
    </div>
  );
}

/* ── Modèle de l'université : tableau de la semaine, créneaux fixes, pauses, du lundi au samedi ── */
type Seg = { from: number; to: number; h: number; pause?: string };
const PX_MIN = 1.2;   // hauteur d'une minute de cours
const MODEL_SEGS: Seg[] = [
  { from: 480, to: 590, h: 110 * PX_MIN }, { from: 590, to: 620, h: 30, pause: 'Pause' },
  { from: 620, to: 730, h: 110 * PX_MIN }, { from: 730, to: 840, h: 34, pause: 'P A U S E' },
  { from: 840, to: 1020, h: 180 * PX_MIN },
];
// Numérotation des semaines : la semaine 1 commence le lundi 21 septembre (repère à confirmer avec la scolarité).
const weekNumber = (monday: Date) => {
  const y = monday.getMonth() >= 8 ? monday.getFullYear() : monday.getFullYear() - 1;
  const first = mondayOf(new Date(y, 8, 21));
  return Math.round((monday.getTime() - first.getTime()) / (7 * 86400_000)) + 1;
};
const minutesOf = (iso: string) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
const hm = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
/** Famille d'activité (couleur du modèle) : déduite du type et de l'intitulé du créneau. */
function activity(e: any): 'exam' | 'work' | 'internship' | 'project' | 'lang' | 'td' | 'course' {
  const n = String(e.subject_name ?? '').toLowerCase();
  if (e.kind === 'EXAMEN') return 'exam';
  if (/devoirs|travaux de groupe/.test(n)) return 'work';
  if (/atelier de stage|^stage/.test(n)) return 'internship';
  if (/projet tuteur/.test(n)) return 'project';
  if (/langue|extra-acad/.test(n)) return 'lang';
  return e.kind === 'CM' ? 'course' : 'td';
}
const ACTIVITY_LABEL: Record<string, string> = { course: 'Cours magistral', td: 'TD / TP', exam: 'Examen', work: 'Devoirs et travaux de groupe', internship: 'Atelier de stage', project: 'Projet tuteuré', lang: 'Langue et activités extra-académiques' };

function ModelWeek({ start, entries, groupLabel, onSelect }: { start: Date; entries: any[]; groupLabel: string; onSelect: (e: any) => void }) {
  const sunday = entries.some((e) => ymd(new Date(e.starts_at)) === ymd(addDays(start, 6)));
  const days = sunday ? 7 : 6;
  const segs = useMemo(() => {
    const s: (Seg & { y?: number })[] = MODEL_SEGS.map((x) => ({ ...x }));
    const mins = entries.map((e) => minutesOf(e.starts_at)), ends = entries.map((e) => minutesOf(e.ends_at) || 1440);
    const lo = Math.min(480, ...mins), hi = Math.max(1020, ...ends);
    const lo60 = Math.floor(lo / 60) * 60, hi60 = Math.min(1440, Math.ceil(hi / 60) * 60);
    if (lo < 480) s.unshift({ from: lo60, to: 480, h: (480 - lo60) * PX_MIN });
    if (hi > 1020) s.push({ from: 1020, to: hi60, h: (hi60 - 1020) * PX_MIN });
    let y = 0;
    return s.map((x) => { const o = { ...x, y }; y += x.h; return o; });
  }, [entries]);
  const total = segs.reduce((m, x) => m + x.h, 0);
  const yOf = (min: number) => {
    for (const s of segs) if (min <= s.to) return s.y + (Math.max(min, s.from) - s.from) / (s.to - s.from) * s.h;
    return total;
  };
  const ticks = segs.filter((s) => !s.pause).flatMap((s) => { const out: number[] = []; for (let t = s.from; t < s.to; t += 30) out.push(t); return out; });
  const today = ymd(new Date());
  const end = addDays(start, 5);
  const short = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  const month = start.toLocaleDateString('fr-FR', { month: 'long' }).toUpperCase();
  return (
    <div className="tt-model card" style={{ padding: 0 }}>
      <div className="tt-model-top">
        <strong className="tt-model-group">{groupLabel}</strong>
        <span className="tt-model-weeks">Semaine du <strong>{short(start)}</strong> au <strong>{short(end)}</strong></span>
      </div>
      <div className="tt-wrap" tabIndex={0} role="region" aria-label="Emploi du temps de la semaine (défilable au clavier avec les flèches)">
        <div className="tt-model-grid" style={{ gridTemplateColumns: `28px 70px repeat(${days}, minmax(var(--tt-col, 104px), 1fr))` }}>
          <div className="tt-m-month" aria-hidden="true" style={{ gridRow: '1 / span 2' }}><span>{month}</span></div>
          <div className="tt-m-weeknum">Semaine {weekNumber(start)}</div>
          {Array.from({ length: days }, (_, i) => { const d = addDays(start, i); return <div key={i} className={`tt-m-day ${ymd(d) === today ? 'today' : ''}`}><strong>{d.toLocaleDateString('fr-FR', { weekday: 'long' })}</strong><span>{d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</span></div>; })}
          <div className="tt-m-hours" style={{ height: total }}>
            {ticks.map((t) => <span key={t} style={{ top: yOf(t) }}>{hm(t)}</span>)}
          </div>
          <div className="tt-m-body" style={{ gridColumn: `3 / span ${days}`, gridTemplateColumns: `repeat(${days}, minmax(var(--tt-col, 104px), 1fr))`, height: total }}>
            {ticks.map((t) => <i key={t} className="tt-m-line" style={{ top: yOf(t) }} />)}
            {segs.filter((s) => s.pause).map((s) => <div key={s.from} className="tt-m-pause" style={{ top: s.y, height: s.h }}>{s.pause}</div>)}
            {Array.from({ length: days }, (_, i) => {
              const d = addDays(start, i), key = ymd(d);
              const day = entries.filter((e) => ymd(new Date(e.starts_at)) === key);
              const pos = layout(day);
              return (
                <div key={i} className={`tt-m-col ${key === today ? 'today' : ''}`} style={{ gridColumn: i + 1 }}>
                  {day.map((e) => {
                    const top = yOf(minutesOf(e.starts_at)), h = Math.max(yOf(minutesOf(e.ends_at) || 1440) - top - 2, 26);
                    const p = pos.get(e.id)!, a = activity(e);
                    return (
                      <button key={e.id} className={`tt-event tt-ev ev-${a} ${e.status}`} onClick={() => onSelect(e)} style={{ top, height: h, left: `${(p.col / p.of) * 100}%`, width: `calc(${100 / p.of}% - 2px)` }} title={`${ACTIVITY_LABEL[a]} · ${fmtTime(e.starts_at)} – ${fmtTime(e.ends_at)}`}>
                        <span className="sr-only">{ACTIVITY_LABEL[a]} : </span><strong>{e.subject_name}</strong>
                        {e.teacher_name && <span>{e.teacher_name}</span>}<span>{fmtTime(e.starts_at)} · {e.room_code}</span>{e.status === 'cancelled' && <em>Annulé</em>}
                      </button>);
                  })}
                </div>);
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function MonthGrid({ start, month, entries, onPick }: { start: Date; month: number; entries: any[]; onPick: (d: Date) => void }) {
  const today = ymd(new Date());
  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div className="month-grid">
        {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((d) => <div key={d} className="eyebrow month-head">{d}</div>)}
        {Array.from({ length: 42 }, (_, i) => {
          const d = addDays(start, i), key = ymd(d);
          const es = entries.filter((e) => ymd(new Date(e.starts_at)) === key && e.status !== 'cancelled');
          return (
            <button key={i} className={`month-cell ${d.getMonth() !== month ? 'other' : ''} ${key === today ? 'today' : ''}`} onClick={() => onPick(d)} aria-label={`${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}, ${es.length} séance${es.length > 1 ? 's' : ''}`}>
              <span className="mono small">{d.getDate()}</span>
              {es.slice(0, 3).map((e) => <span key={e.id} className="dot-line" style={{ ['--c' as any]: KIND_COLOR[e.kind] }}>{fmtTime(e.starts_at)} {e.subject_name}</span>)}
              {es.length > 3 && <span className="small faint">+{es.length - 3}</span>}
            </button>);
        })}
      </div>
    </div>
  );
}

function ListView({ entries, onSelect }: { entries: any[]; onSelect: (e: any) => void }) {
  if (!entries.length) return <Empty title="Aucune séance à venir" icon={<I.calendar size={36} />}>Ton emploi du temps est vide sur cette période.</Empty>;
  const byDay = entries.reduce((m: Record<string, any[]>, e) => { (m[ymd(new Date(e.starts_at))] ??= []).push(e); return m; }, {});
  return (
    <div className="stack">{Object.entries(byDay).map(([day, es]) => (
      <section key={day}><h4 className="cap-first" style={{ marginBottom: 8 }}>{fmtDate(day + 'T12:00:00', { weekday: 'long', day: 'numeric', month: 'long' })}</h4>
        <div className="card divider-list" style={{ padding: '0 20px' }}>{es.map((e) => (
          <button key={e.id} className="list-row" style={{ background: 'none', border: 0, width: '100%', textAlign: 'left', color: 'inherit', cursor: 'pointer', opacity: e.status === 'cancelled' ? 0.55 : 1 }} onClick={() => onSelect(e)}>
            <div className="tnum tt-time" style={{ width: 96 }}>{fmtTime(e.starts_at)} – {fmtTime(e.ends_at)}</div>
            <div className="grow"><strong style={{ textDecoration: e.status === 'cancelled' ? 'line-through' : undefined }}>{e.subject_name}</strong><div className="small muted">{e.teacher_name} · {e.room_code} · {e.program_code} {e.level_code} {e.group_name}</div></div>
            {e.status === 'cancelled' && <Badge kind="danger">Annulé</Badge>}{e.status === 'modified' && <Badge kind="warning">Modifié</Badge>}<Badge kind={e.kind === 'EXAMEN' ? 'official' : 'accent'}>{e.kind === 'EXAMEN' ? 'Examen' : e.kind}</Badge>
          </button>))}</div></section>))}</div>
  );
}

function EntryDetail({ entry: e, onClose, onEdit }: { entry: any; onClose: () => void; onEdit: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient(); const toast = useToast();
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const hist = useQuery({ queryKey: ['tt-history', e.id], queryFn: () => api.get(`/planning/${e.id}/history`), enabled: e.status !== 'scheduled' });
  const cancel = useMutation({ mutationFn: () => api.post(`/planning/${e.id}/cancel`, { reason }), onSuccess: () => { toast('Créneau annulé — les personnes concernées sont prévenues', 'success'); qc.invalidateQueries({ queryKey: ['planning'] }); onClose(); }, onError: (er) => toast(errMsg(er), 'error') });
  return (
    <Modal title={`${e.kind} · ${e.subject_name}`} onClose={onClose} footer={can('planning.manage') && e.status !== 'cancelled' ? <>{cancelling ? <><TextField label="" aria-label="Motif d’annulation" placeholder="Motif (obligatoire)" value={reason} onChange={(ev) => setReason(ev.target.value)} /><Button variant="danger" loading={cancel.isPending} disabled={reason.trim().length < 3} onClick={() => cancel.mutate()}>Confirmer</Button></> : <><Button variant="ghost" onClick={() => setCancelling(true)}>Annuler ce cours</Button><Button onClick={onEdit}><I.edit size={15} /> Modifier</Button></>}</> : undefined}>
      <div className="stack">
        <div className="row wrap">{e.status === 'cancelled' && <Badge kind="danger">Annulé</Badge>}{e.status === 'modified' && <Badge kind="warning">Modifié</Badge>}</div>
        <div><I.clock size={15} style={{ verticalAlign: -3 }} /> {fmtDate(e.starts_at, { weekday: 'long', day: 'numeric', month: 'long' })}, {fmtTime(e.starts_at)} – {fmtTime(e.ends_at)}</div>
        <div><I.pin size={15} style={{ verticalAlign: -3 }} /> Salle {e.room_code} — {e.room_name}</div>
        <div><I.users size={15} style={{ verticalAlign: -3 }} /> {e.teacher_name} · {e.program_code} {e.level_code} · {e.group_name}</div>
        {e.note && <div className="alert info">{e.note}</div>}
        {hist.data?.length > 0 && <div><div className="eyebrow" style={{ marginBottom: 6 }}>Historique des modifications</div>{hist.data.map((h: any, i: number) => <div key={i} className="small muted">{fmtDateTime(h.at)} — {h.actor}{h.change.reason ? ` : ${h.change.reason}` : ' : modification'}</div>)}</div>}
      </div>
    </Modal>
  );
}

function EntryForm({ entry, onClose }: { entry: any | null; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const refs = useQuery({ queryKey: ['planning-refs'], queryFn: () => api.get('/planning/refs') });
  const local = (iso?: string) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const [f, setF] = useState({ subject_id: entry?.subject_id ?? '', teacher_id: entry?.teacher_id ?? '', room_id: entry?.room_id ?? '', group_id: entry?.group_id ?? '', kind: entry?.kind ?? 'CM', starts_at: local(entry?.starts_at), ends_at: local(entry?.ends_at), note: entry?.note ?? '' });
  const payload = () => ({ ...f, subject_id: Number(f.subject_id), teacher_id: Number(f.teacher_id), room_id: Number(f.room_id), group_id: Number(f.group_id), starts_at: new Date(f.starts_at).toISOString(), ends_at: new Date(f.ends_at).toISOString() });
  const complete = f.subject_id && f.teacher_id && f.room_id && f.group_id && f.starts_at && f.ends_at;
  // Détection des conflits en direct (salle, enseignant, groupe) pendant la saisie
  const [check, setCheck] = useState<{ conflicts: any[]; capacityWarning: string | null } | null>(null);
  useEffect(() => {
    if (!complete) { setCheck(null); return; }
    const t = setTimeout(() => api.post(`/planning/check${entry ? `?exclude=${entry.id}` : ''}`, payload()).then(setCheck).catch(() => setCheck(null)), 350);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- vérification des conflits : seulement quand un des champs saisis change (payload() est recréée à chaque rendu)
  }, [f.subject_id, f.teacher_id, f.room_id, f.group_id, f.starts_at, f.ends_at]);
  const save = useMutation({
    mutationFn: () => (entry ? api.patch(`/planning/${entry.id}`, payload()) : api.post('/planning', payload())),
    onSuccess: () => { toast(entry ? 'Créneau modifié — notifications envoyées' : 'Créneau créé', 'success'); qc.invalidateQueries({ queryKey: ['planning'] }); onClose(); },
    onError: (e: any) => toast(errMsg(e), 'error'),
  });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const subj = refs.data?.subjects.find((s: any) => String(s.id) === String(f.subject_id));
  const groups = (refs.data?.groups ?? []).filter((g: any) => !subj || (g.program_id === subj.program_id && g.level_id === subj.level_id));
  return (
    <Modal title={entry ? 'Modifier le créneau' : 'Nouveau créneau'} wide onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button><Button variant="primary" loading={save.isPending} disabled={!complete || !!check?.conflicts.length} onClick={() => save.mutate()}>Enregistrer</Button></>}>
      <div className="stack">
        {refs.data?.department && <div className="alert info small">Secrétariat du {refs.data.department.name} : seuls les groupes et matières de ce département sont proposés.</div>}
        {check?.conflicts.length ? <div className="alert error" role="alert"><div><strong>Conflit détecté</strong>{check.conflicts.map((c: any) => <div key={c.id} className="small">Même {c.conflict_on} : {c.kind} {c.subject_name} — {fmtDateTime(c.starts_at)} ({c.room_code}, {c.teacher_name}, {c.group_name})</div>)}</div></div> : check ? <div className="alert success">Aucun conflit de salle, d’enseignant ou de groupe.</div> : null}
        {check?.capacityWarning && <div className="alert warning">{check.capacityWarning}</div>}
        <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
          <Field label="Matière">{(id) => <select id={id} className="select" value={f.subject_id} onChange={set('subject_id')}><option value="">Choisir…</option>{refs.data?.subjects.map((s: any) => <option key={s.id} value={s.id}>{s.name} ({s.program_code} {s.level_code})</option>)}</select>}</Field>
          <Field label="Groupe">{(id) => <select id={id} className="select" value={f.group_id} onChange={set('group_id')}><option value="">Choisir…</option>{groups.map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}</Field>
          <Field label="Enseignant">{(id) => <select id={id} className="select" value={f.teacher_id} onChange={set('teacher_id')}><option value="">Choisir…</option>{refs.data?.teachers.map((t: any) => <option key={t.id} value={t.id}>{t.first_name} {t.last_name}</option>)}</select>}</Field>
          <Field label="Salle">{(id) => <select id={id} className="select" value={f.room_id} onChange={set('room_id')}><option value="">Choisir…</option>{refs.data?.rooms.map((r: any) => <option key={r.id} value={r.id}>{r.code} — {r.name} ({r.capacity} pl.)</option>)}</select>}</Field>
          <Field label="Type">{(id) => <select id={id} className="select" value={f.kind} onChange={set('kind')}>{['CM', 'TD', 'TP', 'EXAMEN'].map((k) => <option key={k}>{k}</option>)}</select>}</Field>
          <span />
          <TextField label="Début" type="datetime-local" value={f.starts_at} onChange={set('starts_at')} />
          <TextField label="Fin" type="datetime-local" value={f.ends_at} onChange={set('ends_at')} />
        </div>
        <TextField label="Note (facultatif)" value={f.note} onChange={set('note')} />
      </div>
    </Modal>
  );
}

/** Sans réseau : affiche le dernier emploi du temps synchronisé (UniOffline), en le signalant clairement comme potentiellement périmé. */
function OfflineTimetable({ error, retry, onSelect }: { error: unknown; retry: () => void; onSelect: (e: any) => void }) {
  const b = getBundle();
  const entries = (b?.timetable ?? []).map((e: any) => ({ ...e, subject_name: e.subject, room_code: e.room, teacher_name: '', program_code: '', level_code: '', group_name: '' }));
  if (!entries.length) return <ErrorBox error={error} retry={retry} />;
  return (
    <div className="stack">
      <div className="alert warning" role="status"><I.wifiOff size={16} /><div className="grow">Connexion indisponible : voici ton emploi du temps tel qu’il était à la dernière synchronisation ({fmtDateTime(b!.syncedAt)}). Il peut avoir changé.</div><Button size="sm" onClick={retry}>Réessayer</Button></div>
      <ListView entries={entries} onSelect={onSelect} />
    </div>
  );
}
