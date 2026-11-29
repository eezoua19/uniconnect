import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth';
import { api } from '../../lib/api';
import { I } from '../../components/icons';
import { Badge, Button, errMsg } from '../../components/ui';
import { blobToWav16k } from '../../lib/audio';
import { Mascot, mascotEnabled } from './Mascot';
import { actionPath, pointAt, type UniAction } from '../../lib/uniActions';

const MAX_RECORD_MS = 20_000;
const canRecord = () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in window;

/** Lecture à voix haute par le navigateur (aucune donnée envoyée à un service). */
const speaking = (on: boolean) => window.dispatchEvent(new CustomEvent('uc:uni-speaking', { detail: on }));
function speak(text: string, onEnd?: () => void, lang: 'fr' | 'en' = 'fr') {
  if (!('speechSynthesis' in window)) { onEnd?.(); return; }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.slice(0, 1200));
  u.lang = lang === 'en' ? 'en-US' : 'fr-FR';
  let ended = false;
  const end = () => { if (ended) return; ended = true; speaking(false); onEnd?.(); };
  u.onstart = () => speaking(true); u.onend = end; u.onerror = end;
  window.speechSynthesis.speak(u);
}
function stopSpeaking() { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); speaking(false); }
const SpeechRec: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : undefined;
const toBase64 = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

export interface AssistMsg { streaming?: boolean; id?: number; feedback?: 1 | -1 | null; role: 'user' | 'assistant'; content: string; sources?: { type: string; title: string; link: string; official: boolean }[]; mode?: 'ai' | 'fallback' | 'error'; actions?: UniAction[] }

/** Questions proposées d'après la vie réelle de la personne (examens, devoirs, cours à venir) ; à défaut, des questions utiles pour son rôle. */
export function suggestionsFor(dash: any, roles: string[], nowMs = Date.now()): string[] {
  const out: string[] = [];
  const hours = (iso: string) => (Date.parse(iso) - nowMs) / 3_600_000;
  const exam = (dash?.nextClasses ?? []).find((c: any) => c.kind === 'EXAMEN' && c.status !== 'cancelled' && hours(c.starts_at) > -1 && hours(c.starts_at) <= 24 * 14);
  if (exam) out.push(`Quand est mon examen de ${exam.subject} ?`);
  const todo = (dash?.dueAssignments ?? []).filter((a: any) => !a.status && hours(a.due_at) > 0).sort((a: any, b: any) => Date.parse(a.due_at) - Date.parse(b.due_at));
  if (todo.length) out.push(todo.length > 1 ? 'Quels devoirs dois-je rendre cette semaine ?' : `Quand dois-je rendre « ${todo[0].title} » ?`);
  const next = (dash?.nextClasses ?? []).find((c: any) => c.kind !== 'EXAMEN' && c.status !== 'cancelled' && hours(c.starts_at) > 0);
  if (next) out.push(`Où est mon prochain cours (${next.subject}) ?`);
  const generic = roles.includes('student')
    ? ['Quels sont mes cours demain ?', 'Quand sont mes prochains examens ?', 'Comment déclarer un objet perdu ?', 'Où sont mes paramètres ?']
    : roles.includes('teacher')
      ? ['Quels cours ai-je demain ?', 'Comment ouvrir une séance de présence ?', 'Comment publier un cours ?', 'Où sont mes paramètres ?']
      : ['Quels événements sont à venir ?', 'Comment importer un emploi du temps ?', 'Quelles sont les dernières annonces ?', 'Où sont mes paramètres ?'];
  for (const g of generic) if (out.length < 4 && !out.includes(g)) out.push(g);
  return out.slice(0, 4);
}

type Lang = 'fr' | 'en';
const LANG_KEY = 'uc-assist-lang';
const readLang = (): Lang => { try { return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'fr'; } catch { return 'fr'; } };

/** Fil de conversation partagé entre le widget flottant et la page dédiée. */
export function AssistChat({ compact, onAct }: { compact?: boolean; onAct?: () => void }) {
  const navigate = useNavigate();
  /** Exécute une action proposée : uniquement après le clic de l'utilisateur ; ne fait qu'ouvrir une page (jamais d'envoi). */
  function runAction(a: UniAction) {
    const path = actionPath(a);
    if (!path) return;
    navigate(path);
    onAct?.();
    if (a.type === 'navigate' && a.anchor) window.setTimeout(() => pointAt(a.anchor!), 350);
  }
  const status = useQuery({ queryKey: ['assist', 'status'], queryFn: () => api.get('/assist/status') });
  const [msgs, setMsgs] = useState<AssistMsg[]>([]);
  const [conv, setConv] = useState<number | undefined>();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const [rec, setRec] = useState(false);
  const [readAloud, setReadAloud] = useState(true);
  const [level, setLevel] = useState(0);        // niveau du micro pendant l'enregistrement (0 à 1)
  const [quiet, setQuiet] = useState(false);     // aucun son depuis plusieurs secondes
  const { me } = useAuth();
  const qc = useQueryClient();
  const saveKey = `uc-assist-conv:${me?.user.id ?? 0}`;
  const [showHistory, setShowHistory] = useState(false);
  const [search, setSearch] = useState('');
  const [renaming, setRenaming] = useState<{ id: number; title: string } | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const history = useQuery({ queryKey: ['assist', 'history', search], queryFn: () => api.get(`/assist/conversations${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`), enabled: showHistory, placeholderData: (p) => p });
  const refreshHistory = () => qc.invalidateQueries({ queryKey: ['assist', 'history'] });
  const [lang, setLangState] = useState<Lang>(readLang);
  const setLang = (l: Lang) => { setLangState(l); try { localStorage.setItem(LANG_KEY, l); } catch { /* stockage indisponible */ } };
  const [showOptions, setShowOptions] = useState(false);
  const [doc, setDoc] = useState<{ name: string; chars?: number; truncated?: boolean } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const optionsBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showOptions) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowOptions(false); };
    const onDown = (e: PointerEvent) => { if (optionsBox.current && !optionsBox.current.contains(e.target as Node)) setShowOptions(false); };
    document.addEventListener('keydown', onKey); document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [showOptions]);
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/dashboard'), staleTime: 60_000, retry: false });
  const [hands, setHands] = useState(false);       // conversation mains libres
  const handsRef = useRef(false);
  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking' | 'speaking'>('idle');
  const [wake, setWake] = useState(false);         // réveil « Dis Uni » (désactivé par défaut)
  const meter = useRef<{ stop: () => void } | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stopTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => { meter.current?.stop(); window.clearTimeout(stopTimer.current); recorder.current?.stream.getTracks().forEach((t) => t.stop()); handsRef.current = false; stopSpeaking(); }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs, busy]);

  /** Rouvre une conversation enregistrée et la reprend là où elle s'est arrêtée. */
  async function openConv(id: number) {
    try {
      const c = await api.get(`/assist/conversations/${id}`);
      setConv(c.id); setDoc(c.doc_name ? { name: c.doc_name } : null); setMsgs(c.messages.map((m: any) => ({ id: m.id, feedback: m.feedback, role: m.role, content: m.content, sources: m.sources, actions: m.actions, mode: m.mode })));
      setShowHistory(false);
    } catch (e) { setMsgs((m) => [...m, { role: 'assistant', content: errMsg(e), mode: 'error' }]); setShowHistory(false); }
  }
  /** Vide l'écran de discussion (sans fermer le panneau d'historique). */
  function clearCurrent() { setConv(undefined); setMsgs([]); setDoc(null); stopSpeaking(); try { localStorage.removeItem(saveKey); } catch { /* stockage indisponible */ } }
  function newConv() { clearCurrent(); setShowHistory(false); }
  // on retrouve sa dernière conversation en rouvrant l'assistant (par compte : jamais celle d'un autre sur un appareil partagé)
  useEffect(() => {
    try { const id = Number(localStorage.getItem(saveKey)); if (id > 0 && msgs.length === 0) void openConv(id); } catch { /* stockage indisponible */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveKey]);
  useEffect(() => { try { if (conv) localStorage.setItem(saveKey, String(conv)); } catch { /* stockage indisponible */ } }, [conv, saveKey]);
  async function delConv(id: number) {
    await api.del(`/assist/conversations/${id}`).catch(() => {});
    if (id === conv) clearCurrent();
    void refreshHistory();
  }
  async function delAll() {
    if (!window.confirm('Effacer tout l’historique de vos conversations avec l’assistant ? Cette action est définitive.')) return;
    await api.del('/assist/conversations').catch(() => {});
    clearCurrent(); void refreshHistory();
  }
  async function pin(id: number, pinned: boolean) { await api.patch(`/assist/conversations/${id}`, { pinned }).catch(() => {}); void refreshHistory(); }
  async function rename() {
    if (!renaming || !renaming.title.trim()) { setRenaming(null); return; }
    await api.patch(`/assist/conversations/${renaming.id}`, { title: renaming.title.trim().slice(0, 80) }).catch(() => {});
    setRenaming(null); void refreshHistory();
  }
  async function rate(i: number, value: 1 | -1) {
    const m = msgs[i]; if (!m?.id) return;
    const next = m.feedback === value ? 0 : value;
    setMsgs((all) => all.map((x, k) => (k === i ? { ...x, feedback: next === 0 ? null : next } : x)));
    await api.post(`/assist/messages/${m.id}/feedback`, { value: next }).catch(() => {});
  }
  async function copy(i: number) {
    try { await navigator.clipboard.writeText(msgs[i].content); setCopied(i); window.setTimeout(() => setCopied((c) => (c === i ? null : c)), 1800); } catch { /* presse-papiers refusé */ }
  }
  /** Redemande la même question (nouvelle réponse dans la même conversation). */
  function retry(i: number) {
    const q = [...msgs.slice(0, i)].reverse().find((m) => m.role === 'user');
    if (q) void ask(q.content);
  }
  const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Africa/Abidjan' });

  /** Réponse en continu (server-sent events) : le texte s'écrit au fur et à mesure ; le message final du serveur fait foi (sources, actions, identifiant). */
  async function askStream(text: string) {
    const res = await fetch('/api/assist/ask/stream', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: text, conversation_id: conv, lang }) });
    if (!res.ok || !res.body) { const j = await res.json().catch(() => null); throw new Error(j?.error?.message ?? 'Le service est momentanément indisponible.'); }
    setMsgs((m) => [...m, { role: 'assistant', content: '', streaming: true }]);
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    const last = (fn: (m: AssistMsg) => AssistMsg) => setMsgs((all) => all.map((x, i) => (i === all.length - 1 ? fn(x) : x)));
    let finished = false;
    const handle = (block: string) => {
      const ev = /^event: (\w+)/m.exec(block)?.[1]; const raw = /^data: (.*)$/m.exec(block)?.[1]; if (!ev || !raw) return;
      const data = JSON.parse(raw);
      if (ev === 'meta') setConv(data.conversation_id);
      else if (ev === 'delta') last((x) => ({ ...x, content: x.content + data.t }));
      else if (ev === 'done') { finished = true; setConv(data.conversation_id); last(() => data.message); }
      else if (ev === 'error') { finished = true; last(() => ({ role: 'assistant', content: data.message, mode: 'error' })); }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 2); }
    }
    if (!finished) last((x) => (x.content ? { ...x, streaming: false } : { role: 'assistant', content: 'La connexion a été interrompue. Réessayez.', mode: 'error' }));
  }

  async function ask(text: string) {
    if (!text.trim() || busy) return;
    setMsgs((m) => [...m, { role: 'user', content: text }]);
    setQ(''); setBusy(true);
    try {
      if (status.data?.stream) await askStream(text);
      else {
        const r = await api.post('/assist/ask', { question: text, conversation_id: conv, lang });
        setConv(r.conversation_id);
        setMsgs((m) => [...m, r.message]);
      }
      status.refetch();
    } catch (e) { setMsgs((m) => [...m.filter((x) => !x.streaming), { role: 'assistant', content: errMsg(e), mode: 'error' }]); } finally { setBusy(false); }
  }

  /** Joint un document (PDF, image, .txt, .md) : le texte en est extrait côté serveur, le fichier est supprimé, la conversation s'en sert. */
  async function attach(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData(); fd.append('file', file); if (conv) fd.append('conversation_id', String(conv));
      const res = await fetch('/api/assist/attach', { method: 'POST', credentials: 'same-origin', body: fd });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error?.message ?? 'Document refusé.');
      setConv(j.conversation_id); setDoc({ name: j.name, chars: j.chars, truncated: j.truncated });
      setMsgs((m) => [...m, { role: 'assistant', content: `J’ai lu « ${j.name} » (${j.chars.toLocaleString('fr-FR')} caractères${j.truncated ? ', début du document seulement' : ''}). Posez-moi vos questions à son sujet.`, mode: 'fallback' }]);
    } catch (e) { setMsgs((m) => [...m, { role: 'assistant', content: errMsg(e), mode: 'error' }]); }
    finally { setUploading(false); if (fileInput.current) fileInput.current.value = ''; }
  }
  async function removeDoc() {
    if (conv) await api.del(`/assist/conversations/${conv}/document`).catch(() => {});
    setDoc(null);
  }

  function endHands(msg?: string) {
    handsRef.current = false; setHands(false); setPhase('idle'); stopSpeaking();
    if (msg) setMsgs((m) => [...m, { role: 'assistant', content: msg, mode: 'error' }]);
  }
  async function sendVoice(blob: Blob) {
    setBusy(true); setPhase('thinking');
    let ok = false;
    try {
      if (blob.size < 1000) throw new Error("Enregistrement trop court : cliquez sur le micro, parlez, puis recliquez pour envoyer.");
      // Conversion en WAV 16 kHz : Chrome enregistre en WebM/Opus, que Gemini n'accepte pas de façon fiable.
      let wav;
      try { wav = await blobToWav16k(blob); } catch { throw new Error("Votre navigateur n'a pas pu traiter l'enregistrement. Écrivez votre question."); }
      if (wav.seconds < 0.6) throw new Error("Enregistrement trop court : parlez avant de recliquer sur le micro.");
      if (wav.peak < 0.02) throw new Error("Aucun son détecté : le micro est peut-être coupé ou mal choisi (réglages du navigateur et de Windows). Rien n'a été envoyé.");
      const r = await api.post('/assist/voice', { audio: await toBase64(wav.blob), mime: 'audio/wav', conversation_id: conv, lang });
      setConv(r.conversation_id);
      setMsgs((m) => [...m, { role: 'user', content: r.transcript }, r.message]);
      status.refetch();
      ok = true;
      if (handsRef.current) {
        // Conversation : Uni répond à voix haute, puis écoute de nouveau (jamais pendant qu'il parle : pas d'écho)
        setPhase('speaking');
        speak(r.message.content, () => { if (handsRef.current) void startRecording(true); }, lang);
      } else if (readAloud) speak(r.message.content, undefined, lang);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'assistant', content: errMsg(e), mode: 'error' }]);
      if (handsRef.current) endHands();             // une erreur arrête la conversation : jamais de boucle d'échecs
    } finally { setBusy(false); if (!ok && !handsRef.current) setPhase('idle'); }
  }
  /** Enregistre. En mode « auto » (mains libres) : s'arrête seul 1,4 s après la fin de la phrase, ou abandonne si personne ne parle pendant 9 s. */
  async function startRecording(auto: boolean) {
    stopSpeaking();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      // Indicateur de niveau : permet de voir tout de suite si le micro capte quelque chose
      const ac = new AudioContext(); const an = ac.createAnalyser(); an.fftSize = 512; ac.createMediaStreamSource(stream).connect(an);
      const data = new Uint8Array(an.fftSize); const t0 = Date.now(); let heard = false; let lastVoice = 0; let nobody = false;
      const iv = window.setInterval(() => {
        an.getByteTimeDomainData(data);
        let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v - 128) / 128);
        const now = Date.now();
        if (peak > 0.04) { heard = true; lastVoice = now; }
        setLevel(Math.min(1, peak * 3)); setQuiet(!heard && now - t0 > 2500);
        if (auto && mr.state === 'recording') {
          if (heard && now - lastVoice > 1400) mr.stop();                       // fin de phrase
          else if (!heard && now - t0 > 9000) { nobody = true; mr.stop(); }     // personne ne parle
        }
      }, 100);
      meter.current = { stop: () => { window.clearInterval(iv); void ac.close(); setLevel(0); setQuiet(false); } };
      mr.onstop = () => {
        meter.current?.stop(); window.clearTimeout(stopTimer.current); stream.getTracks().forEach((t) => t.stop()); setRec(false);
        if (nobody) { endHands("Je n’ai entendu personne : la conversation est terminée. Cliquez sur « Parler avec Uni » pour reprendre."); return; }
        if (auto && !handsRef.current) { setPhase('idle'); return; }          // arrêtée par l'utilisateur
        void sendVoice(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }));
      };
      recorder.current = mr; mr.start(); setRec(true); setPhase('listening');
      stopTimer.current = window.setTimeout(() => mr.state === 'recording' && mr.stop(), MAX_RECORD_MS);
    } catch {
      endHands("Le micro n'est pas accessible. Autorisez-le dans votre navigateur ou écrivez votre question.");
    }
  }
  async function toggleRecord() {
    if (hands) { endHands(); if (recorder.current?.state === 'recording') recorder.current.stop(); return; }
    if (rec) { recorder.current?.stop(); return; }
    await startRecording(false);
  }
  function toggleHands() {
    if (handsRef.current) { endHands(); if (recorder.current?.state === 'recording') recorder.current.stop(); return; }
    handsRef.current = true; setHands(true);
    void startRecording(true);
  }
  // Réveil « Dis Uni » : reconnaissance vocale du NAVIGATEUR (Chrome l'envoie à Google), jamais activée sans case cochée
  useEffect(() => {
    if (!wake || !SpeechRec || hands) return;
    const r = new SpeechRec(); r.lang = lang === 'en' ? 'en-US' : 'fr-FR'; r.continuous = true; r.interimResults = false;
    let alive = true;
    r.onresult = (e: any) => {
      const last = e.results[e.results.length - 1]?.[0]?.transcript ?? '';
      if (/\bdis[, ]+uni\b|\bhey[, ]+uni\b/i.test(last)) { alive = false; try { r.stop(); } catch { /* déjà arrêté */ } toggleHands(); }
    };
    r.onend = () => { if (alive) { try { r.start(); } catch { /* déjà démarré */ } } };
    try { r.start(); } catch { /* micro refusé */ }
    return () => { alive = false; try { r.stop(); } catch { /* déjà arrêté */ } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wake, hands]);
  const voiceOk = !!status.data?.voice && canRecord();
  const submit = (e: FormEvent) => { e.preventDefault(); ask(q); };
  const aiMode = status.data?.mode === 'ai';
  const suggestions = suggestionsFor(dash.data, me?.roles ?? []);
  const quota = status.data?.quota as { used: number; limit: number } | undefined;
  const left = quota ? Math.max(0, quota.limit - quota.used) : null;
  const canAttach = !!status.data?.attach;
  const accept = status.data?.attachPdf ? '.pdf,.png,.jpg,.jpeg,.webp,.txt,.md' : '.txt,.md';
  const docIdeas = ['Résume ce document', 'Quels sont les points importants ?', 'Pose-moi 5 questions pour réviser'];
  const streaming = msgs.some((m) => m.streaming);

  return (
    <div className="stack" style={{ height: '100%', ['--gap' as any]: 0 }}>
      <div className="row spread" ref={optionsBox} style={{ padding: '6px 10px', borderBottom: '1px solid var(--border)', flexWrap: 'nowrap', gap: 4, position: 'relative' }}>
        <Button size="sm" variant="ghost" aria-pressed={showHistory} onClick={() => setShowHistory(!showHistory)}><I.clock size={15} /> Historique</Button>
        <div className="row" style={{ ['--gap' as any]: '4px', alignItems: 'center' }}>
          {aiMode && left !== null && quota && (
            <span data-testid="quota" title={`Vous avez posé ${quota.used} question${quota.used > 1 ? 's' : ''} à l’IA aujourd’hui ; la limite est de ${quota.limit} par jour et se renouvelle chaque jour à minuit. Une fois atteinte, vous gardez la recherche documentaire (sans IA).`}>
              <Badge kind={left === 0 ? 'danger' : left <= 5 ? 'warning' : 'accent'}><span aria-label={left === 0 ? 'Limite du jour atteinte' : `${left} question${left > 1 ? 's' : ''} IA restante${left > 1 ? 's' : ''} aujourd’hui`}>{left === 0 ? 'Limite atteinte' : compact ? `${left}/${quota.limit} IA` : `${left} question${left > 1 ? 's' : ''} IA restante${left > 1 ? 's' : ''}`}</span></Badge>
            </span>
          )}
          {conv && <a className="btn btn-ghost btn-sm" href={`/api/assist/conversations/${conv}/export`} aria-label="Exporter cette conversation (texte)" title="Exporter cette conversation"><I.download size={15} /></a>}
          <Button size="sm" variant="ghost" onClick={newConv} disabled={!msgs.length && !conv}><I.plus size={15} /> Nouvelle</Button>
          <Button size="sm" variant="ghost" icon aria-expanded={showOptions} aria-controls="assist-options" aria-label="Options de l’assistant (langue, voix, documents)" title="Options" onClick={() => setShowOptions(!showOptions)}><I.cog size={16} /></Button>
        </div>
        {showOptions && (
          <div id="assist-options" className="stack" role="group" aria-label="Options de l’assistant" style={{ position: 'absolute', right: 8, top: 'calc(100% + 4px)', width: 'min(380px, calc(100% - 16px))', zIndex: 5, padding: '12px 14px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-3, 0 8px 28px rgba(0,0,0,.18))', ['--gap' as any]: '10px' }}>
            <label className="row small" style={{ alignItems: 'center', ['--gap' as any]: '8px' }}>
              <span>Langue des réponses</span>
              <select className="select" style={{ width: 'auto' }} aria-label="Langue des réponses" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
                <option value="fr">Français</option><option value="en">English</option>
              </select>
            </label>
            {voiceOk && <label className="check small"><input type="checkbox" checked={readAloud} onChange={(e) => { setReadAloud(e.target.checked); if (!e.target.checked && 'speechSynthesis' in window) window.speechSynthesis.cancel(); }} /> Lire à voix haute les réponses aux questions vocales</label>}
            {voiceOk && SpeechRec && !hands && <label className="check small"><input type="checkbox" checked={wake} onChange={(e) => setWake(e.target.checked)} /> Réveil en disant « Dis Uni » <span className="faint">(le navigateur écoute en continu et, avec Chrome, envoie l’audio à Google pour reconnaître ces mots)</span></label>}
            {voiceOk && <div className="faint small">Votre voix est transcrite par Gemini (Google), puis oubliée.</div>}
            {canAttach && <div className="faint small">Document joint : PDF et images sont lus par Gemini (Google) ; le fichier est supprimé aussitôt, seul le texte lu reste dans la conversation jusqu’à sa suppression.</div>}
          </div>)}
      </div>
      {!aiMode && <div className="small" style={{ padding: '6px 12px', background: 'var(--mineral-100)', borderBottom: '1px solid var(--border)' }}><strong>Recherche documentaire</strong> — aucune IA externe n’est configurée.</div>}
      <div className="grow" style={{ position: 'relative', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {showHistory && (
          <div role="region" aria-label="Historique des conversations" style={{ position: 'absolute', inset: 0, zIndex: 3, background: 'var(--surface)', overflowY: 'auto', padding: 12 }}>
            <input className="input" type="search" aria-label="Rechercher dans l’historique" placeholder="Rechercher dans mes conversations…" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} />
            <div className="stack" style={{ marginTop: 10, ['--gap' as any]: '6px' }}>
              {history.isLoading && <div className="faint small">Chargement…</div>}
              {history.data && history.data.length === 0 && <div className="faint small" role="status">{search.trim() ? 'Aucune conversation ne correspond.' : 'Aucune conversation pour le moment : posez votre première question.'}</div>}
              {history.data?.map((c: any) => (
                <div key={c.id} className="row" style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '6px 8px', background: c.id === conv ? 'var(--accent-50, var(--mineral-100))' : undefined, ['--gap' as any]: '4px' }}>
                  {renaming && renaming.id === c.id
                    ? <input className="input" autoFocus aria-label="Nouveau titre" value={renaming.title} maxLength={80} onChange={(e) => setRenaming({ id: c.id, title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') void rename(); if (e.key === 'Escape') setRenaming(null); }} onBlur={() => void rename()} />
                    : <button type="button" className="grow" style={{ textAlign: 'left', background: 'none', border: 0, padding: '4px 2px', cursor: 'pointer', color: 'inherit', minWidth: 0 }} onClick={() => void openConv(c.id)}>
                        <div style={{ fontWeight: 600, fontSize: '0.92rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.pinned ? '📌 ' : ''}{c.title}</div>
                        <div className="faint small">{dayLabel(c.last_at ?? c.created_at)} · {Math.ceil(c.message_count / 2)} échange{c.message_count > 2 ? 's' : ''}</div>
                      </button>}
                  <Button size="sm" variant="ghost" icon aria-label={`${c.pinned ? 'Désépingler' : 'Épingler'} « ${c.title} »`} onClick={() => void pin(c.id, !c.pinned)}><I.star size={15} /></Button>
                  <Button size="sm" variant="ghost" icon aria-label={`Renommer « ${c.title} »`} onClick={() => setRenaming({ id: c.id, title: c.title })}><I.edit size={15} /></Button>
                  <Button size="sm" variant="ghost" icon aria-label={`Supprimer « ${c.title} »`} onClick={() => void delConv(c.id)}><I.trash size={15} /></Button>
                </div>))}
            </div>
            {history.data && history.data.length > 0 && !search.trim() && <div style={{ marginTop: 14 }}><Button size="sm" variant="ghost" onClick={() => void delAll()}>Effacer tout l’historique</Button></div>}
          </div>)}

        <div className="grow" style={{ overflowY: 'auto', padding: '16px 16px 8px', minHeight: 0 }} aria-live="polite">
          {msgs.length === 0 && (
            <div className="stack">
              <p style={{ fontSize: '1.02rem', lineHeight: 1.55 }}>Bonjour {me?.user.first_name} ! Je retrouve vos cours, devoirs, examens, annonces et événements, et je vous guide dans UniConnect. Je ne réponds qu’à partir de vos données autorisées.</p>
              <div className="faint small">Questions suggérées pour vous :</div>
              <div className="stack" style={{ ['--gap' as any]: '8px' }}>{suggestions.map((s) => <button key={s} className="btn btn-secondary" style={{ justifyContent: 'flex-start', height: 'auto', padding: '10px 14px', whiteSpace: 'normal', textAlign: 'left', fontSize: '0.95rem' }} onClick={() => ask(s)}>{s}</button>)}</div>
            </div>
          )}
          <div className="stack" style={{ ['--gap' as any]: '14px' }}>
            {msgs.map((m, i) => (
              <div key={i} style={{ alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '94%' }}>
                <div aria-hidden={m.streaming ? true : undefined} style={{ padding: '11px 15px', borderRadius: 16, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '1rem', lineHeight: 1.55, border: m.role === 'user' ? 0 : '1px solid var(--border)', background: m.role === 'user' ? 'var(--accent-700)' : 'var(--mineral-100)', color: m.role === 'user' ? '#fff' : 'var(--text)' }}>{m.content}{m.streaming && <span className="uni-caret" aria-hidden="true">▍</span>}</div>
                {m.role === 'assistant' && m.id && !m.streaming && (
                  <div className="row" style={{ marginTop: 4, ['--gap' as any]: '2px' }} role="group" aria-label="Actions sur cette réponse">
                    <Button size="sm" variant="ghost" onClick={() => void copy(i)}>{copied === i ? 'Copié ✓' : 'Copier'}</Button>
                    <Button size="sm" variant="ghost" aria-pressed={m.feedback === 1} aria-label="Réponse utile" onClick={() => void rate(i, 1)}>{m.feedback === 1 ? '👍 Utile' : '👍'}</Button>
                    <Button size="sm" variant="ghost" aria-pressed={m.feedback === -1} aria-label="Réponse pas utile" onClick={() => void rate(i, -1)}>{m.feedback === -1 ? '👎 Pas utile' : '👎'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => retry(i)} disabled={busy}>Redemander</Button>
                  </div>)}
                {m.role === 'assistant' && m.mode && !m.streaming && <div className="faint small" style={{ marginTop: 4 }}>{m.mode === 'ai' ? 'Généré par IA à partir de vos données' : m.mode === 'error' ? 'Service IA indisponible — recherche documentaire' : 'Recherche documentaire'}</div>}
                {!!m.actions?.length && (
                  <div className="stack" style={{ marginTop: 8, ['--gap' as any]: '6px' }} role="group" aria-label="Actions proposées par Uni">
                    {m.actions.map((a, k) => (
                      <div key={k}>
                        <Button variant="primary" size="sm" data-uni-action={a.type} onClick={() => runAction(a)}>{a.type === 'navigate' ? `Emmène-moi : ${a.label}` : a.label}</Button>
                        {a.type !== 'navigate' && <div className="faint small" style={{ marginTop: 3 }}>Le formulaire s’ouvre pré-rempli : vous le relisez et vous l’envoyez vous-même.</div>}
                      </div>
                    ))}
                  </div>
                )}
                {!!m.sources?.length && (
                  <div className="row wrap" style={{ marginTop: 6, ['--gap' as any]: '6px' }}>
                    {m.sources.map((s) => <Link key={s.link} to={s.link} className={`badge ${s.official ? 'official' : 'accent'}`}>{s.official && '✓ '}{s.title.slice(0, 36)}</Link>)}
                  </div>
                )}
              </div>
            ))}
            {busy && !streaming && <div className="faint small" role="status">UniAssist cherche…</div>}
            {streaming && <span className="sr-only" role="status">Uni écrit sa réponse…</span>}
            {doc && msgs.length <= 1 && <div className="row wrap" style={{ ['--gap' as any]: '6px' }}>{docIdeas.map((d) => <button key={d} type="button" className="btn btn-secondary btn-sm" onClick={() => ask(d)} disabled={busy}>{d}</button>)}</div>}
            <div ref={end} />
          </div>
        </div>

        {doc && (
          <div className="row small" style={{ margin: '0 12px 6px', padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 10, background: 'var(--mineral-100)', alignItems: 'center' }}>
            <span aria-hidden>📎</span><span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Document : <strong>{doc.name}</strong>{doc.chars ? ` · ${doc.chars.toLocaleString('fr-FR')} caractères${doc.truncated ? ' (début seulement)' : ''}` : ''}</span>
            <Button size="sm" variant="ghost" aria-label="Retirer le document de la conversation" onClick={() => void removeDoc()}>Retirer</Button>
          </div>)}
        <form className="row" onSubmit={submit} style={{ padding: '8px 12px', borderTop: '1px solid var(--border)' }}>
          {canAttach && <>
            <input ref={fileInput} type="file" accept={accept} style={{ display: 'none' }} aria-label="Document à joindre" onChange={(e) => void attach(e.target.files?.[0])} />
            <Button type="button" variant="secondary" icon aria-label="Joindre un document (PDF, image, texte)" title="Joindre un document" loading={uploading} onClick={() => fileInput.current?.click()}><I.file /></Button>
          </>}
          <input className="input" aria-label="Votre question" placeholder="Posez votre question…" value={q} onChange={(e) => setQ(e.target.value)} maxLength={1000} />
          {voiceOk && <Button type="button" variant={rec ? 'danger' : 'secondary'} icon aria-pressed={rec} aria-label={rec ? "Arrêter l'enregistrement et envoyer" : 'Poser ma question à voix haute'} disabled={busy && !rec} onClick={toggleRecord}><I.mic /></Button>}
          <Button type="submit" variant="primary" icon aria-label="Envoyer" disabled={!q.trim() || busy}><I.send /></Button>
        </form>
        {hands && <div className="small" role="status" data-phase={phase} style={{ padding: '0 14px 6px', fontWeight: 600 }}>{phase === 'listening' ? '🎙️ Je vous écoute… (je réponds dès que vous avez fini de parler)' : phase === 'thinking' ? '💭 Je réfléchis…' : phase === 'speaking' ? '🔊 Uni parle… (je réécouterai ensuite)' : ''}</div>}
        {rec && (
          <div className="row small" style={{ padding: '0 14px 6px', ['--gap' as any]: '10px', alignItems: 'center' }} role="status">
            <span role="img" aria-label={`Niveau du micro ${Math.round(level * 100)} %`} style={{ display: 'inline-block', width: 90, height: 8, borderRadius: 4, background: 'var(--mineral-200)', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${Math.round(level * 100)}%`, background: quiet ? 'var(--danger-600, #b42318)' : 'var(--accent-600)', transition: 'width .1s' }} /></span>
            {quiet ? <strong style={{ color: 'var(--danger-700, #b42318)' }}>Je n’entends rien : vérifiez le micro choisi.</strong> : <span>● Enregistrement… recliquez pour envoyer (20 s max).</span>}
          </div>)}
        <div className="row spread" style={{ padding: '0 10px 8px', flexWrap: 'wrap', ['--gap' as any]: '6px' }}>
          <div className="row" style={{ ['--gap' as any]: '6px' }}>
            {voiceOk && 'speechSynthesis' in window && <Button type="button" size="sm" variant={hands ? 'danger' : 'secondary'} aria-pressed={hands} data-uni-hands onClick={toggleHands}>{hands ? 'Terminer' : 'Parler avec Uni'}</Button>}
          </div>
        </div>
      </div>
    </div>
  );
}

export function AssistWidget() {
  const [open, setOpen] = useState(false);
  const [mascot, setMascot] = useState(mascotEnabled);
  const loc = useLocation();
  useEffect(() => {
    const on = () => setMascot(mascotEnabled());
    window.addEventListener('uc:mascot', on);
    return () => { window.removeEventListener('uc:mascot', on); };
  }, []);
  if (loc.pathname.startsWith('/assistant')) return null;
  return (
    <>
      {open && (
        <div className="assist-drawer" role="dialog" aria-label="UniAssist">
          <div className="row spread" style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
            <h4>UniAssist</h4>
            <div className="row"><Link to="/assistant" className="small" onClick={() => setOpen(false)}>Ouvrir en grand</Link><Button variant="ghost" size="sm" icon onClick={() => setOpen(false)} aria-label="Fermer"><I.x /></Button></div>
          </div>
          <div className="grow" style={{ minHeight: 0 }}><AssistChat compact onAct={() => setOpen(false)} /></div>
        </div>
      )}
      {mascot
        ? <Mascot open={open} onClick={() => setOpen(!open)} />
        : <button className="assist-fab" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Ouvrir UniAssist, l’assistant universitaire"><I.sparkle /> <span className="assist-fab-label">UniAssist</span></button>}
    </>
  );
}

export function AssistPage() {
  return (
    <div>
      <header className="page-head"><div><span className="eyebrow">UniAssist</span><h1>Assistant universitaire</h1><p>Cours, devoirs, dates, annonces et aide à l’utilisation. Jamais d’invention : si l’information n’existe pas, il le dit.</p></div></header>
      <div className="card" style={{ padding: 0, height: 'min(760px, calc(100vh - 210px))', minHeight: 520, overflow: 'hidden' }}><AssistChat /></div>
    </div>
  );
}
