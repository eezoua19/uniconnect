import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Button, ErrorBox, errMsg } from '../../components/ui';
import { I } from '../../components/icons';

interface Answer { metric: string | null; title?: string; unit?: string; chart?: 'bar' | 'line'; labels?: string[]; values?: number[]; decided_by?: 'ia' | 'regles'; message?: string; available?: { key: string; label: string }[] }

const EXAMPLES = ['Combien de comptes par rôle ?', 'Quels services ont des demandes en retard ?', 'Quel est le taux de présence par groupe ?', 'Les inscriptions de ces derniers jours', 'Quelle activité sur la plateforme ?'];

/** Graphique SVG animé (barres qui poussent, courbe qui se trace). Les chiffres exacts sont toujours affichés dans un tableau en dessous. */
export function Chart({ a }: { a: Answer }) {
  const labels = a.labels ?? [], values = a.values ?? [];
  const W = 640, H = 240, L = 40, B = 46, T = 14, R = 10;
  const max = Math.max(1, ...values);
  const nice = max <= 10 ? Math.ceil(max) : Math.ceil(max / 10) * 10;
  const iw = W - L - R, ih = H - T - B;
  const x = (i: number) => L + (a.chart === 'line' ? (labels.length > 1 ? (i / (labels.length - 1)) * iw : iw / 2) : ((i + 0.5) / labels.length) * iw);
  const y = (v: number) => T + ih - (v / nice) * ih;
  const bw = Math.min(46, (iw / Math.max(1, labels.length)) * 0.62);
  const short = (s: string) => (s.length > 11 ? `${s.slice(0, 10)}…` : s);
  const every = labels.length > 8 ? Math.ceil(labels.length / 7) : 1;
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${a.title} : ${labels.map((l, i) => `${l} ${values[i]}`).join(', ')}`} style={{ width: '100%', maxWidth: 680, height: 'auto' }} className="cp-chart">
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(nice * f)} y2={y(nice * f)} stroke="var(--border)" /><text x={L - 6} y={y(nice * f) + 4} textAnchor="end" fontSize="11" fill="var(--text-muted, #667)">{Math.round(nice * f * 10) / 10}</text></g>)}
      {a.chart === 'line'
        ? <><path d={path} fill="none" stroke="var(--accent-600)" strokeWidth="2.5" strokeLinejoin="round" pathLength={1} className="cp-line" />{values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="3.2" fill="var(--accent-600)" />)}</>
        : values.map((v, i) => <rect key={i} x={x(i) - bw / 2} y={y(v)} width={bw} height={Math.max(0, y(0) - y(v))} rx="4" fill="var(--accent-600)" className="cp-bar" style={{ animationDelay: `${i * 60}ms` }} />)}
      {labels.map((l, i) => (i % every === 0 ? <text key={i} x={x(i)} y={H - B + 16} textAnchor="middle" fontSize="11" fill="var(--text-muted, #667)">{a.chart === 'line' ? l.slice(5) : short(l)}</text> : null))}
    </svg>
  );
}

export function CopilotPanel() {
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['copilot', 'metrics'], queryFn: () => api.get('/copilot/metrics') });
  const ask = useMutation({ mutationFn: (question: string) => api.post<Answer>('/copilot/ask', { question }) });
  const submit = (question: string) => { if (question.trim().length >= 3) ask.mutate(question.trim()); };
  const a = ask.data;
  return (
    <div className="stack">
      <div className="card stack">
        <h3>Copilote</h3>
        <p className="small muted">Posez une question sur la plateforme. L’IA ne fait que <strong>choisir un indicateur</strong> parmi {list.data?.length ?? 9} prédéfinis (aucune requête libre, aucun nom d’étudiant) ; les chiffres viennent directement de la base.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); submit(q); }}>
          <input className="input" aria-label="Votre question pour le copilote" placeholder="Ex. : quels services ont des demandes en retard ?" value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} />
          <Button type="submit" variant="primary" loading={ask.isPending} disabled={q.trim().length < 3}><I.sparkle /> Demander</Button>
        </form>
        <div className="row wrap" style={{ ['--gap' as any]: '6px' }}>{EXAMPLES.map((e) => <button key={e} type="button" className="btn btn-secondary btn-sm" onClick={() => { setQ(e); submit(e); }}>{e}</button>)}</div>
      </div>
      {ask.error && <ErrorBox error={ask.error} />}
      {a && !a.metric && <div className="alert info" role="status">{a.message}<ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{a.available?.map((m) => <li key={m.key}>{m.label}</li>)}</ul></div>}
      {a?.metric && (
        <div className="card stack" role="region" aria-label={a.title}>
          <div className="row spread wrap"><h3>{a.title}</h3><span className="small faint">Indicateur choisi {a.decided_by === 'ia' ? 'par l’IA (Gemini)' : 'par mots-clés (sans IA)'}</span></div>
          <Chart a={a} />
          <details><summary className="small">Voir les chiffres exacts</summary>
            <table className="table small" style={{ marginTop: 6 }}><thead><tr><th>Élément</th><th>Valeur ({a.unit})</th></tr></thead><tbody>{a.labels!.map((l, i) => <tr key={l}><td>{l}</td><td>{a.values![i]}</td></tr>)}</tbody></table></details>
        </div>)}
      {!a && !ask.isPending && !ask.error && <p className="small faint">Indicateurs disponibles : {list.data?.map((m: any) => m.label).join(' · ')}.</p>}
      {ask.isError && <p className="small faint">{errMsg(ask.error)}</p>}
    </div>
  );
}
