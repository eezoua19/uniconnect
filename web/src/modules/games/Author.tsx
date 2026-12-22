import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Button, ErrorBox, ListSkeleton, errMsg, useToast } from '../../components/ui';

type Kind = 'qcm' | 'vf' | 'term' | 'order' | 'puzzle';
const KINDS: { id: Kind; label: string }[] = [
  { id: 'qcm', label: 'Question à choix multiples' }, { id: 'vf', label: 'Vrai ou faux' }, { id: 'term', label: 'Terme du vocabulaire' },
  { id: 'order', label: 'Étapes à remettre dans l’ordre' }, { id: 'puzzle', label: 'Énigme de code ou de logique' },
];
const lines = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);

/** Formulaire réservé aux enseignants : chaque contenu est contrôlé par le serveur avant d'entrer dans les jeux. */
export function Author() {
  const qc = useQueryClient(); const toast = useToast();
  const mine = useQuery({ queryKey: ['games', 'mine'], queryFn: () => api.get<any[]>('/games/mine') });
  const [kind, setKind] = useState<Kind>('qcm');
  const [subject, setSubject] = useState(''), [level, setLevel] = useState(2), [explanation, setExplanation] = useState('');
  const [q, setQ] = useState(''), [choices, setChoices] = useState(''), [answer, setAnswer] = useState(1), [tf, setTf] = useState<'vrai' | 'faux'>('vrai');
  const [term, setTerm] = useState(''), [clue, setClue] = useState(''), [definition, setDefinition] = useState('');
  const [title, setTitle] = useState(''), [steps, setSteps] = useState('');
  const [prompt, setPrompt] = useState(''), [answers, setAnswers] = useState(''), [hint, setHint] = useState('');

  const payload = () => {
    if (kind === 'qcm') return { q: q.trim(), choices: lines(choices), answer: answer - 1 };
    if (kind === 'vf') return { q: q.trim(), answer: tf === 'vrai' };
    if (kind === 'term') return { term: term.trim(), clue: clue.trim(), ...(definition.trim() ? { definition: definition.trim() } : {}) };
    if (kind === 'order') return { title: title.trim(), steps: lines(steps) };
    return { prompt: prompt.trim(), answers: lines(answers), ...(hint.trim() ? { hint: hint.trim() } : {}) };
  };
  const add = useMutation({
    mutationFn: () => api.post('/games/items', { kind, subject: subject.trim(), level, payload: payload(), explanation: explanation.trim() || null }),
    onSuccess: () => {
      toast('Contenu ajouté aux jeux', 'success');
      setQ(''); setChoices(''); setTerm(''); setClue(''); setDefinition(''); setTitle(''); setSteps(''); setPrompt(''); setAnswers(''); setHint(''); setExplanation('');
      qc.invalidateQueries({ queryKey: ['games'] });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/games/items/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['games'] }), onError: (e) => toast(errMsg(e), 'error') });

  return (
    <section className="card stack" style={{ ['--gap' as any]: '14px' }} aria-labelledby="author-title">
      <div className="card-head"><h4 id="author-title">Ajouter du contenu aux jeux</h4></div>
      <p className="small muted">Vos questions et termes apparaissent chez tous les étudiants, dans la matière que vous indiquez.</p>
      <form className="stack" style={{ ['--gap' as any]: '12px' }} onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <div className="row wrap">
          <div className="field"><label htmlFor="au-kind">Type</label><select id="au-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></div>
          <div className="field grow"><label htmlFor="au-subject">Matière</label><input id="au-subject" className="input" required maxLength={60} placeholder="Ex. Algorithmique" value={subject} onChange={(e) => setSubject(e.target.value)} /></div>
          <div className="field"><label htmlFor="au-level">Difficulté</label><select id="au-level" className="input" value={level} onChange={(e) => setLevel(Number(e.target.value))}><option value={1}>Facile</option><option value={2}>Moyen</option><option value={3}>Difficile</option></select></div>
        </div>
        {(kind === 'qcm' || kind === 'vf') && <div className="field"><label htmlFor="au-q">Question</label><input id="au-q" className="input" required value={q} onChange={(e) => setQ(e.target.value)} /></div>}
        {kind === 'qcm' && <>
          <div className="field"><label htmlFor="au-ch">Choix de réponse (un par ligne, de deux à cinq)</label><textarea id="au-ch" className="input" rows={4} required value={choices} onChange={(e) => setChoices(e.target.value)} /></div>
          <div className="field"><label htmlFor="au-ans">Numéro de la bonne réponse</label><input id="au-ans" className="input" type="number" min={1} max={5} value={answer} onChange={(e) => setAnswer(Number(e.target.value))} /></div></>}
        {kind === 'vf' && <div className="field"><label htmlFor="au-tf">L’affirmation est</label><select id="au-tf" className="input" value={tf} onChange={(e) => setTf(e.target.value as 'vrai' | 'faux')}><option value="vrai">Vraie</option><option value="faux">Fausse</option></select></div>}
        {kind === 'term' && <>
          <div className="field"><label htmlFor="au-term">Terme (lettres seulement, 24 au plus)</label><input id="au-term" className="input" required value={term} onChange={(e) => setTerm(e.target.value)} /></div>
          <div className="field"><label htmlFor="au-clue">Indice</label><input id="au-clue" className="input" required value={clue} onChange={(e) => setClue(e.target.value)} /></div>
          <div className="field"><label htmlFor="au-def">Définition (facultatif)</label><input id="au-def" className="input" value={definition} onChange={(e) => setDefinition(e.target.value)} /></div></>}
        {kind === 'order' && <>
          <div className="field"><label htmlFor="au-title">Titre</label><input id="au-title" className="input" required value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <div className="field"><label htmlFor="au-steps">Étapes dans le bon ordre (une par ligne, de trois à huit)</label><textarea id="au-steps" className="input" rows={5} required value={steps} onChange={(e) => setSteps(e.target.value)} /></div></>}
        {kind === 'puzzle' && <>
          <div className="field"><label htmlFor="au-prompt">Énoncé</label><textarea id="au-prompt" className="input" rows={3} required value={prompt} onChange={(e) => setPrompt(e.target.value)} /></div>
          <div className="field"><label htmlFor="au-answers">Réponses acceptées (une par ligne)</label><textarea id="au-answers" className="input" rows={2} required value={answers} onChange={(e) => setAnswers(e.target.value)} /></div>
          <div className="field"><label htmlFor="au-hint">Indice (facultatif)</label><input id="au-hint" className="input" value={hint} onChange={(e) => setHint(e.target.value)} /></div></>}
        <div className="field"><label htmlFor="au-expl">Explication affichée après la réponse (facultatif)</label><input id="au-expl" className="input" value={explanation} onChange={(e) => setExplanation(e.target.value)} /></div>
        <div><Button type="submit" variant="primary" loading={add.isPending}>Ajouter</Button></div>
      </form>
      <h5 className="eyebrow">Mes contenus</h5>
      {mine.isLoading ? <ListSkeleton rows={2} /> : mine.error ? <ErrorBox error={mine.error} retry={() => mine.refetch()} /> : mine.data!.length === 0 ? <p className="muted small">Vous n’avez encore rien ajouté.</p> : (
        <ul className="plain-list">{mine.data!.map((m) => (
          <li key={m.id} className="row spread small"><span><strong>{m.subject}</strong> · {KINDS.find((k) => k.id === m.kind)?.label} · {m.payload.q ?? m.payload.term ?? m.payload.title ?? m.payload.prompt}</span>
            <Button size="sm" variant="ghost" onClick={() => { if (window.confirm('Retirer ce contenu des jeux ?')) remove.mutate(m.id); }}>Retirer</Button></li>
        ))}</ul>
      )}
    </section>
  );
}
