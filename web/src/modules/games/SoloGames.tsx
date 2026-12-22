import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Button, Empty, ErrorBox, ListSkeleton, PageHead, Progress, errMsg, useToast } from '../../components/ui';
import { I } from '../../components/icons';
import { soloInfo, type GameId } from './catalog';
import {
  HANGMAN_LIVES, buildCrossword, buildWordSearch, gridWord, hangmanLost, hangmanMask, hangmanPoints, hangmanWon, hangmanWrong, line, matchSelection,
  norm, orderCorrect, quizMax, quizPoints, scramble, shuffled, type CwEntry, type Placed,
} from './logic';

export interface Item { id: number; kind: string; subject: string; level: number; explanation: string | null; payload: any }
type Finish = (score: number, max: number) => void;

/** Compte à rebours en secondes ; s'arrête quand `running` devient faux et repart quand `key` change. */
function useCountdown(seconds: number, running: boolean, onEnd: () => void, key: unknown) {
  const [left, setLeft] = useState(seconds);
  const end = useRef(onEnd); end.current = onEnd;
  useEffect(() => { setLeft(seconds); }, [seconds, key]);
  useEffect(() => {
    if (!running) return;
    const deadline = Date.now() + seconds * 1000;
    const t = window.setInterval(() => {
      const l = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setLeft(l);
      if (l <= 0) { window.clearInterval(t); end.current(); }
    }, 250);
    return () => window.clearInterval(t);
  }, [running, seconds, key]);
  return left;
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// ───────────────────────── Quiz éclair et vrai ou faux ─────────────────────────
function QuizGame({ items, tf, onFinish }: { items: Item[]; tf: boolean; onFinish: Finish }) {
  const [i, setI] = useState(0), [streak, setStreak] = useState(0), [score, setScore] = useState(0), [picked, setPicked] = useState<number | null>(null);
  const it = items[i];
  const choices: string[] = tf ? ['Vrai', 'Faux'] : it.payload.choices;
  const answer: number = tf ? (it.payload.answer ? 0 : 1) : it.payload.answer;
  const per = tf ? 12 : 20;
  const left = useCountdown(per, picked === null, () => settle(-1), i);
  function settle(choice: number) {
    if (picked !== null) return;
    setPicked(choice);
    if (choice === answer) { setScore((s) => s + quizPoints(streak)); setStreak((s) => s + 1); } else setStreak(0);
  }
  const next = () => { if (i + 1 >= items.length) onFinish(score, quizMax(items.length)); else { setI(i + 1); setPicked(null); } };
  const verdict = picked === null ? '' : picked === answer ? 'Bonne réponse.' : picked === -1 ? 'Temps écoulé.' : 'Mauvaise réponse.';
  return (
    <section className="card game-card" aria-label="Question">
      <div className="row spread small"><span>Question {i + 1} sur {items.length}</span><span className="badge accent">{score} pts{streak > 1 ? ` · série ×${streak}` : ''}</span></div>
      <Progress value={(left / per) * 100} kind={left <= 5 ? 'warning' : undefined} label={`Temps restant : ${left} secondes`} />
      <h2 className="game-q">{it.payload.q}</h2>
      <div className="game-choices" role="group" aria-label="Réponses">
        {choices.map((c, k) => (
          <button key={k} type="button" className={`game-choice ${picked !== null ? (k === answer ? 'is-right' : k === picked ? 'is-wrong' : '') : ''}`} disabled={picked !== null} onClick={() => settle(k)}>{c}</button>
        ))}
      </div>
      <div role="status" aria-live="polite" className="game-feedback">
        {picked !== null && <><strong>{verdict}</strong> {picked !== answer && <>La bonne réponse : <em>{choices[answer]}</em>. </>}{it.explanation}</>}
      </div>
      {picked !== null && <Button variant="primary" onClick={next} autoFocus>{i + 1 >= items.length ? 'Voir mon résultat' : 'Question suivante'}</Button>}
    </section>
  );
}

// ───────────────────────── Cartes mémoire ─────────────────────────
function Flashcards({ items, onFinish }: { items: Item[]; onFinish: Finish }) {
  const [queue, setQueue] = useState(() => items.map((c) => c.id));
  const [flip, setFlip] = useState(false);
  const firstTry = useRef(new Set<number>()), failed = useRef(new Set<number>());
  const byId = useMemo(() => new Map(items.map((c) => [c.id, c])), [items]);
  const toast = useToast();
  const card = byId.get(queue[0])!;
  function rate(known: boolean) {
    const id = queue[0];
    if (!known) failed.current.add(id);
    if (known && !failed.current.has(id)) firstTry.current.add(id);
    api.post(`/games/cards/${id}`, { known }).catch((e) => toast(errMsg(e), 'error'));
    setFlip(false);
    const rest = queue.slice(1);
    if (!known) rest.splice(Math.min(2, rest.length), 0, id);   // une carte ratée revient trois cartes plus loin
    if (!rest.length) return onFinish(firstTry.current.size * 10, items.length * 10);
    setQueue(rest);
  }
  return (
    <section className="card game-card" aria-label="Carte mémoire">
      <div className="row spread small"><span>{new Set(queue).size} carte{new Set(queue).size > 1 ? 's' : ''} à revoir</span><span className="muted">{card.subject}</span></div>
      <div className={`flash ${flip ? 'is-flipped' : ''}`}>
        <div className="eyebrow">{flip ? 'Réponse' : 'Quel est ce terme ?'}</div>
        {flip ? <><div className="flash-term">{card.payload.term}</div>{card.payload.definition && <p className="muted">{card.payload.definition}</p>}</> : <p className="game-q">{card.payload.clue}</p>}
      </div>
      {!flip ? <Button variant="primary" onClick={() => setFlip(true)} autoFocus>Voir la réponse</Button>
        : <div className="row wrap"><Button variant="secondary" onClick={() => rate(false)}>À revoir</Button><Button variant="primary" onClick={() => rate(true)} autoFocus>Je savais</Button></div>}
    </section>
  );
}

// ───────────────────────── Pendu ─────────────────────────
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
function Gallows({ wrong }: { wrong: number }) {
  const parts = [<line key="b" x1="10" y1="140" x2="90" y2="140" />, <line key="p" x1="30" y1="140" x2="30" y2="15" />, <line key="t" x1="30" y1="15" x2="85" y2="15" />, <line key="r" x1="85" y1="15" x2="85" y2="38" />,
    <circle key="h" cx="85" cy="48" r="10" />, <line key="bd" x1="85" y1="58" x2="85" y2="95" />, <g key="l"><line x1="85" y1="95" x2="72" y2="120" /><line x1="85" y1="95" x2="98" y2="120" /></g>];
  return <svg className="gallows" viewBox="0 0 120 150" role="img" aria-label={`${wrong} erreur${wrong > 1 ? 's' : ''} sur ${HANGMAN_LIVES}`} fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round">{parts.slice(0, wrong)}</svg>;
}
function Hangman({ items, onFinish }: { items: Item[]; onFinish: Finish }) {
  const words = useMemo(() => items.map((it) => ({ it, word: gridWord(it.payload.term, 3, 16) })).filter((w): w is { it: Item; word: string } => !!w.word), [items]);
  if (!words.length) return <Empty title="Pas de mot jouable">Les termes de cette matière sont trop longs ou trop courts pour le pendu. Choisissez une autre matière.</Empty>;
  return <HangmanRound words={words} onFinish={onFinish} />;
}
function HangmanRound({ words, onFinish }: { words: { it: Item; word: string }[]; onFinish: Finish }) {
  const [r, setR] = useState(0), [score, setScore] = useState(0), [guessed, setGuessed] = useState<string[]>([]);
  const cur = words[r]; const st = { word: cur.word, guessed };
  const won = hangmanWon(st), lost = hangmanLost(st), over = won || lost;
  const guess = (l: string) => { if (!over && !guessed.includes(l)) setGuessed((g) => [...g, l]); };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
      const l = norm(e.key).toUpperCase(); if (/^[A-Z]$/.test(l)) guess(l);
    };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  });
  const next = () => { const s = score + hangmanPoints(st); if (r + 1 >= words.length) onFinish(s, words.length * 100); else { setScore(s); setR(r + 1); setGuessed([]); } };
  return (
    <section className="card game-card" aria-label="Pendu">
      <div className="row spread small"><span>Mot {r + 1} sur {words.length}</span><span className="badge accent">{score} pts</span></div>
      <div className="hm-wrap"><Gallows wrong={hangmanWrong(st)} />
        <div><p className="game-q">{cur.it.payload.clue}</p>
          <div className="hm-word" role="img" aria-label={`Mot à trouver : ${hangmanMask(st).map((l) => (l === '_' ? 'lettre cachée' : l)).join(' ')}`}>{hangmanMask(st).map((l, i) => <span key={i} aria-hidden="true">{l}</span>)}</div>
          <p className="small muted">Erreurs : {hangmanWrong(st)} / {HANGMAN_LIVES}</p></div></div>
      <div className="hm-keys" role="group" aria-label="Lettres">
        {LETTERS.map((l) => { const used = guessed.includes(l); return <button key={l} type="button" disabled={used || over} className={`hm-key ${used ? (cur.word.includes(l) ? 'is-right' : 'is-wrong') : ''}`} onClick={() => guess(l)}>{l}</button>; })}
      </div>
      <div role="status" aria-live="polite" className="game-feedback">{over && <><strong>{won ? 'Bravo !' : 'Perdu.'}</strong> Le mot était <em>{cur.it.payload.term}</em>. {cur.it.payload.definition}</>}</div>
      {over && <Button variant="primary" onClick={next} autoFocus>{r + 1 >= words.length ? 'Voir mon résultat' : 'Mot suivant'}</Button>}
    </section>
  );
}

// ───────────────────────── Remettre dans l'ordre ─────────────────────────
function OrderGame({ items, onFinish }: { items: Item[]; onFinish: Finish }) {
  const [i, setI] = useState(0), [score, setScore] = useState(0);
  const truth: string[] = items[i].payload.steps;
  const [list, setList] = useState(() => scramble(truth));
  const [checked, setChecked] = useState(false);
  const move = (k: number, d: number) => setList((l) => { const a = [...l]; [a[k], a[k + d]] = [a[k + d], a[k]]; return a; });
  const good = orderCorrect(list, truth);
  const next = () => {
    const s = score + Math.round((100 * good) / truth.length);
    if (i + 1 >= items.length) return onFinish(s, items.length * 100);
    setScore(s); setI(i + 1); setChecked(false); setList(scramble(items[i + 1].payload.steps));
  };
  return (
    <section className="card game-card" aria-label="Remettre dans l’ordre">
      <div className="row spread small"><span>Série {i + 1} sur {items.length}</span><span className="badge accent">{score} pts</span></div>
      <h2 className="game-q">{items[i].payload.title}</h2>
      <p className="small muted">Utilisez les flèches pour placer les étapes dans le bon ordre.</p>
      <ol className="order-list">
        {list.map((s, k) => (
          <li key={s} className={checked ? (s === truth[k] ? 'is-right' : 'is-wrong') : ''}>
            <span className="order-n">{k + 1}</span><span className="grow">{s}</span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={checked || k === 0} aria-label={`Monter : ${s}`} onClick={() => move(k, -1)}>↑</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={checked || k === list.length - 1} aria-label={`Descendre : ${s}`} onClick={() => move(k, 1)}>↓</button>
          </li>
        ))}
      </ol>
      <div role="status" aria-live="polite" className="game-feedback">
        {checked && <><strong>{good === truth.length ? 'Parfait !' : `${good} étape${good > 1 ? 's' : ''} bien placée${good > 1 ? 's' : ''} sur ${truth.length}.`}</strong> {good < truth.length && <>Ordre correct : {truth.map((t, n) => `${n + 1}. ${t}`).join(' ; ')}. </>}{items[i].explanation}</>}
      </div>
      {!checked ? <Button variant="primary" onClick={() => setChecked(true)}>Vérifier</Button> : <Button variant="primary" onClick={next} autoFocus>{i + 1 >= items.length ? 'Voir mon résultat' : 'Série suivante'}</Button>}
    </section>
  );
}

// ───────────────────────── Mots mêlés ─────────────────────────
function WordSearch({ items, onFinish }: { items: Item[]; onFinish: Finish }) {
  const entries = useMemo(() => items.map((it) => ({ word: gridWord(it.payload.term, 4, 12), display: it.payload.term as string })).filter((e): e is { word: string; display: string } => !!e.word).slice(0, 8), [items]);
  if (entries.length < 3) return <Empty title="Pas assez de mots">Cette matière n’a pas assez de termes pour une grille. Choisissez-en une autre.</Empty>;
  return <WordSearchGrid entries={entries} onFinish={onFinish} />;
}
function WordSearchGrid({ entries, onFinish }: { entries: { word: string; display: string }[]; onFinish: Finish }) {
  const ws = useMemo(() => buildWordSearch(entries), [entries]);
  const [found, setFound] = useState<Placed[]>([]), [start, setStart] = useState<[number, number] | null>(null), [msg, setMsg] = useState('');
  const foundCells = useMemo(() => new Set(found.flatMap((w) => w.cells.map((c) => c.join(',')))), [found]);
  const click = (r: number, c: number) => {
    if (!start) { setStart([r, c]); setMsg(''); return; }
    if (start[0] === r && start[1] === c) { setStart(null); return; }
    const sel = line(start, [r, c]);
    const hit = sel && matchSelection(sel, ws.words);
    if (hit && !found.includes(hit)) { setFound((f) => [...f, hit]); setMsg(`Trouvé : ${hit.display}`); }
    else setMsg(sel ? 'Ce n’est pas un des mots de la liste.' : 'Les deux cases doivent être alignées.');
    setStart(null);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (found.length === ws.words.length) onFinish(found.length * 100, ws.words.length * 100); }, [found.length]);
  return (
    <section className="card game-card" aria-label="Mots mêlés">
      <div className="row spread small"><span>{found.length} mot{found.length > 1 ? 's' : ''} sur {ws.words.length}</span><Button size="sm" variant="ghost" onClick={() => onFinish(found.length * 100, ws.words.length * 100)}>Abandonner</Button></div>
      <p className="small muted">Touchez la première lettre d’un mot, puis sa dernière lettre.</p>
      <div className="ws-grid" style={{ gridTemplateColumns: `repeat(${ws.size}, 1fr)` }} role="group" aria-label="Grille de lettres">
        {ws.grid.map((row, r) => row.map((ch, c) => {
          const k = `${r},${c}`, isStart = start?.[0] === r && start?.[1] === c;
          return <button key={k} type="button" className={`ws-cell ${foundCells.has(k) ? 'is-found' : ''} ${isStart ? 'is-start' : ''}`} aria-label={`Ligne ${r + 1}, colonne ${c + 1}, lettre ${ch}`} onClick={() => click(r, c)}>{ch}</button>;
        }))}
      </div>
      <div role="status" aria-live="polite" className="game-feedback">{msg}</div>
      <ul className="ws-words" aria-label="Mots à trouver">{ws.words.map((w) => <li key={w.word} className={found.includes(w) ? 'is-found' : ''}>{found.includes(w) ? '✓ ' : ''}{w.display}</li>)}</ul>
    </section>
  );
}

// ───────────────────────── Mots croisés ─────────────────────────
function Crossword({ items, onFinish }: { items: Item[]; onFinish: Finish }) {
  const entries = useMemo(() => items.map((it) => ({ word: gridWord(it.payload.term, 3, 12) ?? '', clue: it.payload.clue as string })).filter((e) => e.word).slice(0, 10), [items]);
  if (entries.length < 3) return <Empty title="Pas assez de mots">Cette matière n’a pas assez de termes pour une grille. Choisissez-en une autre.</Empty>;
  return <CrosswordGrid entries={entries} onFinish={onFinish} />;
}
function CrosswordGrid({ entries, onFinish }: { entries: { word: string; clue: string }[]; onFinish: Finish }) {
  const cw = useMemo(() => buildCrossword(entries), [entries]);
  const [vals, setVals] = useState<Record<string, string>>({}), [checked, setChecked] = useState(false);
  const refs = useRef(new Map<string, HTMLInputElement>());
  const starts = useMemo(() => new Map<string, number>(cw.entries.map((e) => [`${e.row},${e.col}`, e.n])), [cw]);
  const solved = (e: CwEntry) => [...e.word].every((ch, i) => vals[`${e.row + (e.across ? 0 : i)},${e.col + (e.across ? i : 0)}`] === ch);
  const nSolved = cw.entries.filter(solved).length;
  const finishNow = () => onFinish(nSolved * 100, cw.entries.length * 100);
  const focus = (r: number, c: number) => refs.current.get(`${r},${c}`)?.focus();
  const set = (r: number, c: number, v: string) => {
    const ch = norm(v).toUpperCase().replace(/[^A-Z]/g, '').slice(-1);
    setVals((s) => ({ ...s, [`${r},${c}`]: ch })); setChecked(false);
    if (ch) { if (cw.cells.has(`${r},${c + 1}`)) focus(r, c + 1); else if (cw.cells.has(`${r + 1},${c}`)) focus(r + 1, c); }
  };
  const key = (e: React.KeyboardEvent, r: number, c: number) => {
    const d = ({ ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] } as Record<string, [number, number]>)[e.key];
    if (d) { e.preventDefault(); focus(r + d[0], c + d[1]); }
    else if (e.key === 'Backspace' && !vals[`${r},${c}`] && cw.cells.has(`${r},${c - 1}`)) focus(r, c - 1);
  };
  const done = nSolved === cw.entries.length;
  return (
    <section className="card game-card" aria-label="Mots croisés">
      <div className="row spread small"><span>{nSolved} mot{nSolved > 1 ? 's' : ''} sur {cw.entries.length}</span><Button size="sm" variant="ghost" onClick={finishNow}>Terminer</Button></div>
      <div className="cw-scroll"><div className="cw-grid" style={{ gridTemplateColumns: `repeat(${cw.width}, 34px)` }}>
        {Array.from({ length: cw.height }, (_, r) => Array.from({ length: cw.width }, (_, c) => {
          const k = `${r},${c}`, truth = cw.cells.get(k);
          if (!truth) return <span key={k} className="cw-block" aria-hidden="true" />;
          const bad = checked && vals[k] && vals[k] !== truth;
          return <span key={k} className="cw-cell">{starts.has(k) && <i className="cw-n" aria-hidden="true">{starts.get(k)}</i>}
            <input ref={(el) => { if (el) refs.current.set(k, el); }} className={bad ? 'is-wrong' : checked && vals[k] === truth ? 'is-right' : ''} value={vals[k] ?? ''} maxLength={2} autoCapitalize="characters" autoComplete="off"
              aria-label={`Ligne ${r + 1}, colonne ${c + 1}${starts.has(k) ? `, début du mot ${starts.get(k)}` : ''}`} onChange={(e) => set(r, c, e.target.value)} onKeyDown={(e) => key(e, r, c)} /></span>;
        }))}
      </div></div>
      <div className="cw-clues">
        {[true, false].map((across) => <div key={String(across)}><h3 className="eyebrow">{across ? 'Horizontalement' : 'Verticalement'}</h3>
          <ul>{cw.entries.filter((e) => e.across === across).map((e) => <li key={e.n} className={solved(e) ? 'is-found' : ''}><strong>{e.n}.</strong> {e.clue} <span className="faint">({e.word.length} lettres)</span></li>)}</ul></div>)}
      </div>
      <div role="status" aria-live="polite" className="game-feedback">{done ? 'Grille complète : bravo !' : checked ? 'Les cases en rouge sont fausses.' : ''}</div>
      <div className="row wrap"><Button variant="secondary" onClick={() => setChecked(true)}>Vérifier</Button>{done && <Button variant="primary" onClick={finishNow} autoFocus>Voir mon résultat</Button>}</div>
    </section>
  );
}

// ───────────────────────── Code & logique ─────────────────────────
function CodeGame({ items, onFinish }: { items: Item[]; onFinish: Finish }) {
  const [i, setI] = useState(0), [score, setScore] = useState(0), [val, setVal] = useState(''), [wrong, setWrong] = useState(0), [hint, setHint] = useState(false), [state, setState] = useState<'open' | 'solved' | 'skipped'>('open');
  const p = items[i].payload as { prompt: string; answers: string[]; hint?: string };
  const pts = Math.max(20, 100 - (hint ? 25 : 0) - wrong * 15);
  const submit = () => {
    if (!val.trim() || state !== 'open') return;
    if (p.answers.some((a) => norm(a) === norm(val))) { setScore((s) => s + pts); setState('solved'); } else setWrong((w) => w + 1);
  };
  const next = () => { if (i + 1 >= items.length) return onFinish(score, items.length * 100); setI(i + 1); setVal(''); setWrong(0); setHint(false); setState('open'); };
  return (
    <section className="card game-card" aria-label="Défi">
      <div className="row spread small"><span>Défi {i + 1} sur {items.length}</span><span className="badge accent">{score} pts</span></div>
      <h2 className="game-q">{p.prompt}</h2>
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <input className="input grow" aria-label="Votre réponse" value={val} disabled={state !== 'open'} onChange={(e) => setVal(e.target.value)} autoComplete="off" />
        <Button type="submit" variant="primary" disabled={state !== 'open' || !val.trim()}>Valider</Button>
      </form>
      <div role="status" aria-live="polite" className="game-feedback">
        {state === 'open' && wrong > 0 && <strong>Pas tout à fait. Réessayez{wrong >= 2 && !hint && p.hint ? ' ou demandez un indice.' : '.'}</strong>}
        {state === 'open' && hint && p.hint && <div>Indice : {p.hint}</div>}
        {state === 'solved' && <><strong>Exact !</strong> +{pts} points. {items[i].explanation}</>}
        {state === 'skipped' && <>La réponse était <strong>{p.answers[0]}</strong>. {items[i].explanation}</>}
      </div>
      {state === 'open' ? <div className="row wrap"><Button variant="ghost" disabled={hint || !p.hint} onClick={() => setHint(true)}>Indice (−25)</Button><Button variant="ghost" onClick={() => setState('skipped')}>Passer</Button></div>
        : <Button variant="primary" onClick={next} autoFocus>{i + 1 >= items.length ? 'Voir mon résultat' : 'Défi suivant'}</Button>}
    </section>
  );
}

// ───────────────────────── Escape game ─────────────────────────
const ESCAPE_SECONDS = 480, PENALTY = 20;
function Escape({ items, onFinish }: { items: Item[]; onFinish: Finish }) {
  const [step, setStep] = useState(0), [val, setVal] = useState(''), [wrong, setWrong] = useState(0), [over, setOver] = useState(false), [pickedWrong, setPickedWrong] = useState<number[]>([]);
  const penalty = useRef(0), deadline = useRef(Date.now() + ESCAPE_SECONDS * 1000);
  const remaining = () => Math.max(0, Math.ceil((deadline.current - Date.now() - penalty.current * 1000) / 1000));
  const [left, setLeft] = useState(ESCAPE_SECONDS);
  useEffect(() => {
    if (over) return;
    const t = window.setInterval(() => { const l = remaining(); setLeft(l); if (l <= 0) setOver(true); }, 250);
    return () => window.clearInterval(t);
  }, [over]);
  const it = items[step];
  const penalise = () => { penalty.current += PENALTY; setWrong((w) => w + 1); setLeft(remaining()); if (remaining() <= 0) setOver(true); };
  const open = () => {
    setLeft(remaining()); setVal(''); setWrong(0); setPickedWrong([]);
    if (step + 1 >= items.length) { setStep(items.length); setOver(true); } else setStep(step + 1);
  };
  useEffect(() => {
    if (!over) return;
    const all = step >= items.length;
    onFinish(Math.min(step, items.length) * 100 + (all ? Math.min(100, Math.floor(left / 4)) : 0), items.length * 100 + 100);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [over]);
  return (
    <section className="card game-card" aria-label="Escape game">
      <div className="row spread"><span className="badge accent">Cadenas {Math.min(step + 1, items.length)} sur {items.length}</span><span className={`badge ${left <= 60 ? 'danger' : ''}`} role="timer" aria-label={`Temps restant ${mmss(left)}`}>{mmss(left)}</span></div>
      <ul className="locks" aria-label="Cadenas">{items.map((_, k) => <li key={k} className={k < step ? 'is-open' : k === step ? 'is-current' : ''}><I.lock size={18} /><span className="sr-only">{k < step ? 'ouvert' : 'fermé'}</span></li>)}</ul>
      {it && <>
        <p className="muted small">Vous êtes enfermé dans la salle de révision. Chaque mauvaise réponse vous coûte {PENALTY} secondes.</p>
        <h2 className="game-q">{it.kind === 'qcm' ? it.payload.q : it.payload.prompt}</h2>
        {it.kind === 'qcm'
          ? <div className="game-choices" role="group" aria-label="Réponses">{it.payload.choices.map((c: string, k: number) => <button key={k} type="button" className={`game-choice ${pickedWrong.includes(k) ? 'is-wrong' : ''}`} disabled={pickedWrong.includes(k)}
              onClick={() => { if (k === it.payload.answer) open(); else { setPickedWrong((p) => [...p, k]); penalise(); } }}>{c}</button>)}</div>
          : <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (!val.trim()) return; if (it.payload.answers.some((a: string) => norm(a) === norm(val))) open(); else penalise(); }}>
            <input className="input grow" aria-label="Code du cadenas" value={val} onChange={(e) => setVal(e.target.value)} autoComplete="off" /><Button type="submit" variant="primary" disabled={!val.trim()}>Ouvrir</Button></form>}
        <div role="status" aria-live="polite" className="game-feedback">{wrong > 0 && <strong>Raté : −{PENALTY} s.</strong>} {wrong > 0 && it.kind === 'puzzle' && it.payload.hint ? `Indice : ${it.payload.hint}` : ''}</div>
      </>}
    </section>
  );
}

// ───────────────────────── Page : choix de la matière, partie, résultat ─────────────────────────
export function SoloPage() {
  const { game = '' } = useParams();
  const info = soloInfo(game);
  const qc = useQueryClient(); const toast = useToast();
  const subjects = useQuery({ queryKey: ['games', 'subjects', info?.id], enabled: !!info, queryFn: () => api.get<{ subject: string; n: number }[]>(`/games/subjects?kinds=${info!.kinds.join(',')}`) });
  const [subject, setSubject] = useState('');
  const [phase, setPhase] = useState<'setup' | 'loading' | 'play' | 'done'>('setup');
  const [items, setItems] = useState<Item[]>([]); const [result, setResult] = useState<{ score: number; max: number } | null>(null);
  const [round, setRound] = useState(0); const started = useRef(0);
  if (!info) return <Empty title="Jeu introuvable">Ce jeu n’existe pas. <Link to="/jeux">Retour aux jeux</Link></Empty>;

  async function start() {
    setPhase('loading');
    try {
      const sub = subject ? `&subject=${encodeURIComponent(subject)}` : '';
      const get = (kinds: string, limit: number) => api.get<Item[]>(`/games/items?kinds=${kinds}${sub}&limit=${limit}`);
      const g = info!.id as GameId;
      let list: Item[];
      if (g === 'escape') { const [p, q] = await Promise.all([get('puzzle', 3), get('qcm', 2)]); list = shuffled([...p, ...q]); }
      else if (g === 'cartes') list = (await api.get<{ cards: Item[] }>(`/games/cards?limit=12${sub}`)).cards;
      else list = await get(info!.kinds.join(','), ({ quiz: 10, vf: 10, pendu: 5, ordre: 3, 'mots-meles': 8, 'mots-croises': 10, code: 5 } as Record<string, number>)[g] ?? 5);
      const min = g === 'escape' ? 5 : g === 'mots-meles' || g === 'mots-croises' ? 4 : g === 'cartes' ? 1 : 3;
      if (list.length < min) {
        toast(g === 'cartes' ? 'Aucune carte à revoir pour le moment : revenez plus tard !' : 'Pas assez de contenu pour ce jeu dans cette matière. Choisissez-en une autre.', 'info');
        return setPhase('setup');
      }
      setItems(list); started.current = Date.now(); setRound((r) => r + 1); setPhase('play');
    } catch (e) { toast(errMsg(e), 'error'); setPhase('setup'); }
  }
  async function finish(score: number, max: number) {
    setResult({ score, max }); setPhase('done');
    try {
      await api.post('/games/scores', { game: info!.id, subject: subject || null, score: Math.max(0, Math.min(score, max)), max_score: Math.max(1, max), duration_ms: Math.min(Date.now() - started.current, 3 * 3_600_000) });
      qc.invalidateQueries({ queryKey: ['games', 'me'] });
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  return (
    <div className="stack" style={{ ['--gap' as any]: '20px' }}>
      <PageHead eyebrow="UniJeux" title={info.title} subtitle={info.blurb} actions={<Link className="btn btn-ghost" to="/jeux">Tous les jeux</Link>} />
      {phase === 'setup' || phase === 'loading' ? (
        <section className="card game-card">
          {subjects.isLoading ? <ListSkeleton rows={2} /> : subjects.error ? <ErrorBox error={subjects.error} retry={() => subjects.refetch()} /> : (
            <>
              <div className="field"><label htmlFor="game-subject">Matière</label>
                <select id="game-subject" className="input" value={subject} onChange={(e) => setSubject(e.target.value)}>
                  <option value="">Toutes les matières</option>
                  {subjects.data!.map((s) => <option key={s.subject} value={s.subject}>{s.subject} ({s.n})</option>)}
                </select></div>
              <Button variant="primary" loading={phase === 'loading'} onClick={() => void start()}>Commencer</Button>
            </>
          )}
        </section>
      ) : phase === 'play' ? (
        <div key={round}>
          {info.id === 'quiz' && <QuizGame items={items} tf={false} onFinish={finish} />}
          {info.id === 'vf' && <QuizGame items={items} tf onFinish={finish} />}
          {info.id === 'cartes' && <Flashcards items={items} onFinish={finish} />}
          {info.id === 'pendu' && <Hangman items={items} onFinish={finish} />}
          {info.id === 'ordre' && <OrderGame items={items} onFinish={finish} />}
          {info.id === 'mots-meles' && <WordSearch items={items} onFinish={finish} />}
          {info.id === 'mots-croises' && <Crossword items={items} onFinish={finish} />}
          {info.id === 'code' && <CodeGame items={items} onFinish={finish} />}
          {info.id === 'escape' && <Escape items={items} onFinish={finish} />}
        </div>
      ) : (
        <section className="card game-card" aria-live="polite">
          <div className="eyebrow">Résultat</div>
          <div className="stat">{result!.score}<small> / {result!.max} points</small></div>
          <Progress value={(result!.score / result!.max) * 100} kind="success" label="Score" />
          <p className="muted">{result!.score / result!.max >= 0.8 ? 'Excellent !' : result!.score / result!.max >= 0.5 ? 'Bien joué, encore un effort.' : 'Ça viendra : rejouez pour progresser.'}</p>
          <div className="row wrap"><Button variant="primary" onClick={() => setPhase('setup')}>Rejouer</Button><Link className="btn btn-secondary" to="/jeux">Tous les jeux</Link></div>
        </section>
      )}
    </div>
  );
}
