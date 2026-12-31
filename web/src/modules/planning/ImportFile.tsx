import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { Badge, Button, FilePicker, Modal, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { extractFile, type Extracted } from './readTimetableFile';
import { norm, parseTimetable, type ParsedWeek } from './gridParser';

/**
 * Dépôt d'un emploi du temps (PDF, image, Excel) par le secrétariat.
 * Le fichier est lu dans le navigateur, transformé en brouillon que la secrétaire relit et corrige,
 * puis vérifié et publié par le même contrôle que l'import CSV (conflits de salle, d'enseignant et de groupe).
 */
type Draft = { key: string; page: number; include: boolean; day: number; start: string; end: string; subjectText: string; subjectId: string; teacherText: string; teacherId: string; roomId: string; kind: string; note: string };
type Page = { label: string; monday: string; parsed: ParsedWeek };

const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const KINDS: [string, string][] = [['CM', 'Cours'], ['TD', 'TD'], ['TP', 'TP'], ['EXAMEN', 'Examen']];
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const q = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

const tokens = (s: string) => norm(s).split(' ').filter((t) => t.length > 2);
function matchSubject(text: string, subjects: any[]) {
  const n = norm(text);
  const exact = subjects.find((s) => norm(s.name) === n || norm(s.code) === n);
  if (exact) return exact;
  const t = new Set(tokens(text));
  let best: any = null, score = 0;
  for (const s of subjects) { const u = new Set(tokens(s.name)); const inter = [...t].filter((x) => u.has(x)).length; const j = inter / (t.size + u.size - inter || 1); if (j > score) { score = j; best = s; } }
  return score >= 0.6 ? best : null;
}
function matchTeacher(text: string, teachers: any[]) {
  const words = norm(text.replace(/^(pr|prof|professeur|dr|docteur|mme|mlle|mr|m|monsieur|madame|ing|ingenieur)\.?\s+/i, '')).split(' ').filter(Boolean);
  const sig = words.filter((w) => w.length > 2), ini = words.filter((w) => w.length === 1);
  if (!sig.length) return null;
  const c = teachers.filter((t) => { const full = norm(`${t.first_name} ${t.last_name}`).split(' '); return sig.every((w) => full.includes(w)) && ini.every((i) => norm(t.first_name).startsWith(i)); });
  return c.length === 1 ? c[0] : null;
}

export function ImportFile({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const refs = useQuery({ queryKey: ['planning-refs'], queryFn: () => api.get('/planning/refs') });
  const [busy, setBusy] = useState(''); const [pct, setPct] = useState<number | undefined>();
  const [err, setErr] = useState('');
  const [method, setMethod] = useState<Extracted['method'] | null>(null);
  const [fileName, setFileName] = useState('');
  const [pages, setPages] = useState<Page[]>([]);
  const [rows, setRows] = useState<Draft[]>([]);
  const [groupId, setGroupId] = useState(''); const [teacherDef, setTeacherDef] = useState(''); const [roomDef, setRoomDef] = useState('');
  const [replace, setReplace] = useState(true);
  const [res, setRes] = useState<any>(null);

  const groups: any[] = refs.data?.groups ?? [], rooms: any[] = refs.data?.rooms ?? [];
  const teachers = useMemo<any[]>(() => refs.data?.teachers ?? [], [refs.data]);
  const group = groups.find((g) => String(g.id) === groupId);
  const subjects: any[] = useMemo(() => (refs.data?.subjects ?? []).filter((s: any) => group && s.program_id === group.program_id && s.level_id === group.level_id), [refs.data, group]);

  async function pick(f: File | null) {
    if (!f) return;
    setErr(''); setRes(null); setPages([]); setRows([]); setFileName(f.name); setBusy('Lecture du fichier…');
    try {
      const ex = await extractFile(f, (m, r) => { setBusy(m); setPct(r); });
      setMethod(ex.method);
      const ps: Page[] = [], draft: Draft[] = [];
      ex.pages.forEach((p, i) => {
        const parsed = parseTimetable(p.words, { exact: p.exact });
        if (!parsed.days) return;
        ps.push({ label: p.label, monday: parsed.monday ? iso(parsed.monday.y, parsed.monday.m, parsed.monday.d) : '', parsed });
        parsed.blocks.forEach((b) => draft.push({ key: `${i}-${b.id}`, page: ps.length - 1, include: true, day: b.day, start: hm(b.start), end: hm(b.end), subjectText: b.subject, subjectId: '', teacherText: b.teacher, teacherId: '', roomId: '', kind: b.kind, note: b.note }));
      });
      if (!ps.length) { setErr(ex.pages.map((p) => parseTimetable(p.words, { exact: p.exact }).warnings[0]).find(Boolean) ?? 'Aucun tableau d’emploi du temps n’a été reconnu dans ce fichier.'); return; }
      setPages(ps); setRows(draft);
      const hint = ps[0].parsed.groupHint;
      const g = hint && groups.find((x) => norm(x.level_code) === norm(hint.level) && norm(x.program_code) === norm(hint.program));
      if (g) setGroupId(String(g.id));
    } catch (e) { setErr(e instanceof Error && !(e instanceof ApiError) ? e.message : errMsg(e)); } finally { setBusy(''); setPct(undefined); }
  }

  // rapprochement automatique des matières et des enseignants dès que le groupe est connu
  const matched = useMemo(() => rows.map((r) => {
    const s = r.subjectId ? subjects.find((x) => String(x.id) === r.subjectId) : matchSubject(r.subjectText, subjects);
    const t = r.teacherId ? teachers.find((x) => String(x.id) === r.teacherId) : matchTeacher(r.teacherText, teachers);
    return { ...r, subjectId: s ? String(s.id) : '', teacherId: t ? String(t.id) : '', autoTeacher: !r.teacherId && !!t };
  }), [rows, subjects, teachers]);
  const set = (key: string, patch: Partial<Draft>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const chosen = matched.filter((r) => r.include);
  const missing = [...new Set(chosen.filter((r) => !r.subjectId).map((r) => r.subjectText))];
  const noTeacher = chosen.filter((r) => !r.teacherId).length;

  const create = useMutation({
    mutationFn: () => api.post('/planning/subjects', { group_id: Number(groupId), names: missing }),
    onSuccess: async (r: any) => { await qc.invalidateQueries({ queryKey: ['planning-refs'] }); toast(`${r.subjects.filter((s: any) => s.created).length} matière(s) créée(s)`, 'success'); },
    onError: (e) => setErr(errMsg(e)),
  });

  const ready = !!group && chosen.length > 0 && pages.every((p) => p.monday) && !missing.length && (!noTeacher || !!teacherDef) && !!roomDef;
  function build() {
    const head = 'date;debut;fin;type;matiere;enseignant;salle;groupe;filiere;niveau;note';
    const lines = chosen.map((r) => {
      const s = subjects.find((x) => String(x.id) === r.subjectId)!, t = teachers.find((x) => String(x.id) === (r.teacherId || teacherDef))!, room = rooms.find((x) => String(x.id) === roomDef)!;
      return [addDays(pages[r.page].monday, r.day), r.start, r.end, r.kind, s.code, t.email, room.code, group.name, group.program_code, group.level_code, r.note].map(q).join(';');
    });
    const mondays = pages.map((p) => p.monday).sort();
    return { csv: [head, ...lines].join('\n'), replace: replace ? { group_id: group.id, from: mondays[0], to: addDays(mondays[mondays.length - 1], 7) } : undefined };
  }
  const run = (dry: boolean) => { const b = build(); return api.post('/planning/import', { csv: b.csv, dry_run: dry, ...(b.replace ? { replace: b.replace } : {}) }); };
  const check = useMutation({ mutationFn: () => run(true), onSuccess: (r) => { setRes(r); setErr(''); }, onError: (e) => { setRes(null); setErr(errMsg(e)); } });
  const publish = useMutation({
    mutationFn: () => run(false),
    onSuccess: (r: any) => { toast(`Emploi du temps publié : ${r.written} créneau${r.written > 1 ? 'x' : ''}${r.toCancel ? `, ${r.toCancel} remplacé${r.toCancel > 1 ? 's' : ''}` : ''}. Les étudiants du groupe sont prévenus.`, 'success'); qc.invalidateQueries({ queryKey: ['planning'] }); onClose(); },
    onError: (e) => setErr(errMsg(e)),
  });
  const errByLine = new Map<number, string[]>((res?.errors ?? []).map((e: any) => [e.line, e.messages]));
  const ok = res && !res.errors.length && (res.creatable > 0 || res.skippedExisting > 0);

  return (
    <Modal title="Déposer un emploi du temps (PDF, image, Excel)" wide onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button>
        {rows.length > 0 && <><Button loading={check.isPending} disabled={!ready} onClick={() => check.mutate()}>Vérifier</Button>
          <Button variant="primary" loading={publish.isPending} disabled={!ok} onClick={() => publish.mutate()}>Publier pour les étudiants</Button></>}</>}>
      <div className="stack">
        <p className="small muted">Dépose l’emploi du temps tel que tu l’as (modèle de l’université : jours en colonnes, heures en lignes). Le fichier est <strong>lu dans ton navigateur</strong>, il n’est envoyé à aucun service extérieur. Tu relis et corrige le brouillon, puis <strong>rien n’est publié</strong> avant ton confirmation : les conflits de salle, d’enseignant et de groupe sont vérifiés d’abord.</p>
        <div className="row wrap"><FilePicker onPick={(f) => void pick(f)} accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,application/pdf,image/*" label="Choisir un fichier" />{fileName && <span className="small muted">{fileName}</span>}</div>
        {busy && <div className="alert info" role="status"><I.clock size={16} /> {busy}{pct !== undefined && ` ${Math.round(pct * 100)} %`}</div>}
        {err && <div className="alert error" role="alert">{err}</div>}
        {method && method !== 'excel' && method !== 'pdf' && !busy && rows.length > 0 && <div className="alert warning">Le texte a été lu à partir d’une image : la reconnaissance peut se tromper de lettre ou de ligne. Relis chaque créneau avant de publier.</div>}
        {pages.flatMap((p) => p.parsed.warnings).filter((x) => !/dates de la semaine/.test(x)).slice(0, 3).map((x) => <div key={x} className="alert warning small">{x}</div>)}

        {rows.length > 0 && (
          <div className="stack">
            <div className="grid cols-2" style={{ ['--gap' as any]: '12px' }}>
              <label className="field"><span className="label">Groupe concerné</span>
                <select className="select" value={groupId} onChange={(e) => { setGroupId(e.target.value); setRes(null); setRows((rs) => rs.map((r) => ({ ...r, subjectId: '' }))); }}>
                  <option value="">Choisir…</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.program_code} {g.level_code} — {g.name}</option>)}</select></label>
              <label className="field"><span className="label">Salle par défaut (le fichier n’en indique pas)</span>
                <select className="select" value={roomDef} onChange={(e) => { setRoomDef(e.target.value); setRes(null); }}><option value="">Choisir…</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}</select></label>
              {(noTeacher > 0 || teacherDef) && <label className="field"><span className="label">Enseignant par défaut ({noTeacher} créneau{noTeacher > 1 ? 'x' : ''} sans enseignant reconnu)</span>
                <select className="select" value={teacherDef} onChange={(e) => { setTeacherDef(e.target.value); setRes(null); }}><option value="">Choisir…</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.first_name} {t.last_name}</option>)}</select></label>}
              {pages.map((p, i) => <label key={i} className="field"><span className="label">Lundi de la semaine{pages.length > 1 ? ` (${p.label})` : ''}</span>
                <input className="input" type="date" value={p.monday} onChange={(e) => { setPages((ps) => ps.map((x, k) => (k === i ? { ...x, monday: e.target.value } : x))); setRes(null); }} /></label>)}
            </div>
            <label className="row" style={{ ['--gap' as any]: '8px' }}><input type="checkbox" checked={replace} onChange={(e) => { setReplace(e.target.checked); setRes(null); }} /> <span className="small">Remplacer les créneaux déjà publiés de ce groupe pour cette période (les anciens sont annulés, un créneau identique est conservé)</span></label>
            {missing.length > 0 && group && <div className="alert warning"><div className="grow"><strong>{missing.length} matière{missing.length > 1 ? 's' : ''} absente{missing.length > 1 ? 's' : ''} du groupe :</strong> {missing.join(' · ')}</div><Button size="sm" loading={create.isPending} onClick={() => create.mutate()}>Créer les matières manquantes</Button></div>}
            {!group && <div className="alert info small">Choisis le groupe pour rapprocher les matières et les enseignants.</div>}

            <div className="table-wrap"><table className="table" aria-label="Créneaux lus dans le fichier">
              <thead><tr><th><span className="sr-only">Publier</span></th><th>Jour</th><th>De</th><th>À</th><th>Matière</th><th>Enseignant</th><th>Type</th></tr></thead>
              <tbody>{matched.map((r) => {
                const line = chosen.indexOf(r) + 2, msgs = r.include ? errByLine.get(line) : undefined, label = `${DAYS[r.day]} ${r.start}, ${r.subjectText}`;
                return (
                  <tr key={r.key} style={{ opacity: r.include ? 1 : 0.5 }}>
                    <td><input type="checkbox" checked={r.include} aria-label={`Publier : ${label}`} onChange={(e) => { set(r.key, { include: e.target.checked }); setRes(null); }} /></td>
                    <td>{DAYS[r.day]}{pages.length > 1 && <div className="small muted">{pages[r.page].label}</div>}</td>
                    <td><input className="input" type="time" aria-label={`Début : ${label}`} value={r.start} style={{ width: 104 }} onChange={(e) => { set(r.key, { start: e.target.value }); setRes(null); }} /></td>
                    <td><input className="input" type="time" aria-label={`Fin : ${label}`} value={r.end} style={{ width: 104 }} onChange={(e) => { set(r.key, { end: e.target.value }); setRes(null); }} /></td>
                    <td style={{ minWidth: 200 }}>
                      <select className="select" aria-label={`Matière : ${label}`} value={r.subjectId} onChange={(e) => { set(r.key, { subjectId: e.target.value }); setRes(null); }}><option value="">{r.subjectText} — à rapprocher…</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                      {r.note && <div className="small muted">{r.note}</div>}
                      {msgs && <div className="small" style={{ color: 'var(--danger-500)' }} role="alert">{msgs.join(' · ')}</div>}
                    </td>
                    <td style={{ minWidth: 170 }}><select className="select" aria-label={`Enseignant : ${label}`} value={r.teacherId} onChange={(e) => { set(r.key, { teacherId: e.target.value }); setRes(null); }}><option value="">{r.teacherText ? `${r.teacherText} — à choisir…` : 'Enseignant par défaut'}</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.first_name} {t.last_name}</option>)}</select></td>
                    <td><select className="select" aria-label={`Type : ${label}`} value={r.kind} onChange={(e) => { set(r.key, { kind: e.target.value }); setRes(null); }}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                  </tr>);
              })}</tbody></table></div>

            {res && (
              <div className="stack" role="region" aria-label="Résultat de la vérification">
                <div className="row wrap">
                  <Badge kind={res.errors.length ? 'danger' : 'success'} dot>{res.errors.length ? `${res.errors.length} créneau${res.errors.length > 1 ? 'x' : ''} à corriger` : 'Aucun conflit'}</Badge>
                  <Badge kind="accent">{res.creatable} à publier</Badge>
                  {res.skippedExisting > 0 && <Badge>{res.skippedExisting} déjà publié{res.skippedExisting > 1 ? 's' : ''}, conservé{res.skippedExisting > 1 ? 's' : ''}</Badge>}
                  {res.toCancel > 0 && <Badge kind="warning">{res.toCancel} ancien{res.toCancel > 1 ? 's' : ''} créneau{res.toCancel > 1 ? 'x' : ''} annulé{res.toCancel > 1 ? 's' : ''}</Badge>}
                  {res.warnings.length > 0 && <Badge kind="warning">{res.warnings.length} avertissement(s)</Badge>}
                </div>
                {res.errors.some((e: any) => !errByLine.has(e.line) || e.line < 2) && <ul className="small">{res.errors.filter((e: any) => e.line < 2).map((e: any) => <li key={e.line}>{e.messages.join(' · ')}</li>)}</ul>}
                {res.warnings.length > 0 && <ul className="small">{res.warnings.slice(0, 6).map((w: any) => <li key={w.line}>{chosen[w.line - 2] ? `${DAYS[chosen[w.line - 2].day]} ${chosen[w.line - 2].start} : ` : ''}{w.message}</li>)}</ul>}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
