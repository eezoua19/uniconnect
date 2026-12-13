import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { takePendingPoint } from '../../lib/uniActions';

/**
 * « Uni », la mascotte de UniAssist : un petit bonhomme à toque qui se promène en bas de la page.
 * - Un clic ouvre l'assistant, exactement comme l'ancien bouton ; au survol ou au focus, il s'arrête et salue.
 * - Respecte « réduire les animations » (il reste immobile dans le coin), se met à l'écart quand l'assistant est ouvert.
 * - Purement décoratif en dehors du bouton : les bulles sont masquées aux lecteurs d'écran.
 * - Désactivable dans Profil → Sécurité… (voir mascotEnabled).
 */
const KEY = 'uc-mascot';
export function mascotEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setMascotEnabled(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* stockage indisponible */ }
  window.dispatchEvent(new Event('uc:mascot'));
}

/** Aspects d'Uni (choix personnel, conservé sur cet appareil). Les couleurs de chaque aspect sont dans shell.css (data-skin). */
export const SKINS = [
  { id: 'classic', label: 'Turquoise et toque' },
  { id: 'amber', label: 'Ambre et lunettes' },
  { id: 'slate', label: 'Ardoise et casque' },
  { id: 'coral', label: 'Corail et bonnet' },
] as const;
export type Skin = (typeof SKINS)[number]['id'];
const SKIN_KEY = 'uc-mascot-skin';
export function mascotSkin(): Skin {
  try { const v = localStorage.getItem(SKIN_KEY); return SKINS.some((k) => k.id === v) ? (v as Skin) : 'classic'; } catch { return 'classic'; }
}
export function setMascotSkin(skin: Skin) {
  try { localStorage.setItem(SKIN_KEY, skin); } catch { /* stockage indisponible */ }
  window.dispatchEvent(new Event('uc:mascot'));
}

const W = 64;          // largeur du personnage (px)
const SPEED = 70;      // vitesse de marche (px/s)
const rand = (a: number, b: number) => a + Math.random() * (b - a);

const TIPS: [RegExp, string[]][] = [
  [/^\/planning/, ['Je peux te dire où est ton prochain cours.', 'Un conflit de salle ? Je te l’indique avant l’enregistrement.']],
  [/^\/learn/, ['Besoin d’un résumé de cours ? Demande-moi !', 'Je retrouve tes devoirs à rendre en un clin d’œil.']],
  [/^\/campus/, ['Les annonces officielles sont marquées ✓ — je ne t’invente rien.']],
  [/^\/presence/, ['Prêt à valider ta présence ? Scanne le QR de l’enseignant.']],
  [/^\/chat/, ['Astuce : Ctrl+K cherche aussi les personnes et les cours.']],
  [/^\/carte/, ['Perdu sur le campus ? Je connais le chemin.']],
  [/./, ['Clique sur moi : je connais tes cours, devoirs et examens !', 'Psst… Ctrl+K cherche dans tout UniConnect.', 'Je ne réponds qu’avec tes données : promis, je n’invente rien.', 'Dis-moi « j’ai quoi demain ? »']],
];

function useReducedMotion() {
  const [reduce, setReduce] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduce(mq.matches);
    mq.addEventListener('change', on);
    return () => { mq.removeEventListener('change', on); };
  }, []);
  return reduce;
}

type Mood = 'idle' | 'walk' | 'wave' | 'jump';

/** Ce qu'Uni sait de la vie de l'étudiant : uniquement les données réelles du tableau de bord (examen < 24 h, devoir non rendu < 72 h). */
export interface UniNews { text: string; urgent: boolean }
const fmtWhen = (iso: string) => new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Abidjan' });
const inHours = (h: number) => (h < 1 ? 'dans moins d’une heure' : h < 24 ? `dans ${Math.round(h)} h` : `dans ${Math.round(h / 24)} jour${Math.round(h / 24) > 1 ? 's' : ''}`);
export function uniNews(d: any, nowMs = Date.now()): UniNews | null {
  if (!d) return null;
  const h = (iso: string) => (Date.parse(iso) - nowMs) / 3_600_000;
  const exam = (d.nextClasses ?? []).find((c: any) => c.kind === 'EXAMEN' && c.status !== 'cancelled' && h(c.starts_at) > -1 && h(c.starts_at) <= 24);
  if (exam) return { urgent: true, text: `Courage ! Examen de ${exam.subject} ${inHours(h(exam.starts_at))} (${fmtWhen(exam.starts_at)}).` };
  const todo = (d.dueAssignments ?? []).filter((a: any) => !a.status && h(a.due_at) > 0).sort((a: any, b: any) => Date.parse(a.due_at) - Date.parse(b.due_at))[0];
  if (todo && h(todo.due_at) <= 24) return { urgent: true, text: `Il te reste « ${todo.title} » (${todo.subject}) à rendre ${inHours(h(todo.due_at))}.` };
  if (todo && h(todo.due_at) <= 72) return { urgent: false, text: `Pense à « ${todo.title} » : à rendre ${inHours(h(todo.due_at))}.` };
  return null;
}

/** Accessoire de tête propre à chaque aspect. */
function Accessory({ skin }: { skin: Skin }) {
  if (skin === 'amber') return (
    <>
      <path d="M20 17 q6 -9 14 -6 q8 -4 12 5" className="mc-hair" />
      <circle cx="25.5" cy="31" r="8" className="mc-glass" /><circle cx="38.5" cy="31" r="8" className="mc-glass" /><path d="M33.5 31 h-3" className="mc-glass" />
    </>
  );
  if (skin === 'slate') return (
    <>
      <path d="M13 29 q1 -22 19 -22 q18 0 19 22" className="mc-band" />
      <rect x="9" y="25" width="8" height="15" rx="4" className="mc-cup" /><rect x="47" y="25" width="8" height="15" rx="4" className="mc-cup" />
    </>
  );
  if (skin === 'coral') return (
    <>
      <path d="M14 21 q2 -17 18 -17 q16 0 18 17 q-18 -5 -36 0 z" className="mc-beanie" />
      <path d="M14 21 q18 -5 36 0 v5 q-18 -5 -36 0 z" className="mc-beanie-band" />
      <circle cx="32" cy="3.6" r="3.4" className="mc-pompom" />
    </>
  );
  return (
    <>
      <path d="M32 2 L56 12 L32 22 L8 12 Z" className="mc-cap" />
      <path d="M21 14 v6 q11 4 22 0 v-6" className="mc-capband" />
      <path d="M54 13 v13" className="mc-tassel-line" /><circle cx="54" cy="27.5" r="2.6" className="mc-tassel" />
    </>
  );
}

/** Le personnage dessiné (utilisé par la mascotte et par l'aperçu des aspects dans le Profil). */
export function UniFigure({ skin, talking = false, feel = 'calm', size = 64 }: { skin: Skin; talking?: boolean; feel?: string; size?: number }) {
  return (
    <svg viewBox="0 0 64 92" width={size} height={size * 92 / 64} focusable="false">
      <ellipse className="mc-shadow" cx="32" cy="89" rx="17" ry="3" />
      <g className="mc-bob">
        <g className="mc-leg mc-legL"><rect x="21" y="66" width="8" height="18" rx="4" className="mc-limb" /><ellipse cx="23" cy="85" rx="7" ry="3.6" className="mc-shoe" /></g>
        <g className="mc-leg mc-legR"><rect x="35" y="66" width="8" height="18" rx="4" className="mc-limb" /><ellipse cx="41" cy="85" rx="7" ry="3.6" className="mc-shoe" /></g>
        <rect x="16" y="44" width="32" height="28" rx="13" className="mc-body" />
        <path d="M22 47 q10 7 20 0" className="mc-scarf" />
        <g className="mc-arm mc-armL"><rect x="9" y="47" width="8" height="21" rx="4" className="mc-limb" /><circle cx="13" cy="69" r="4.6" className="mc-hand" /></g>
        <g className="mc-arm mc-armR"><rect x="47" y="47" width="8" height="21" rx="4" className="mc-limb" /><circle cx="51" cy="69" r="4.6" className="mc-hand" /></g>
        <circle cx="32" cy="30" r="18" className="mc-head" />
        <g className="mc-eyes">
          <ellipse cx="25.5" cy="31" rx="5" ry="5.6" className="mc-eye" /><ellipse cx="38.5" cy="31" rx="5" ry="5.6" className="mc-eye" />
          <circle cx="27" cy="32" r="2.6" className="mc-pupil" /><circle cx="40" cy="32" r="2.6" className="mc-pupil" />
        </g>
        {talking ? <path d="M25 37 q7 10 14 0 z" className="mc-mouth-open mc-talk" /> : feel === 'worried' ? <path d="M26 42 q6 -5 12 0" className="mc-mouth" /> : feel === 'happy' ? <path d="M24 37 q8 11 16 0 z" className="mc-mouth-open" /> : <path d="M26 39 q6 6 12 0" className="mc-mouth" />}
        {feel === 'worried' && <><path d="M20.5 25.2 L30 22" className="mc-brow" /><path d="M43.5 25.2 L34 22" className="mc-brow" /><path d="M13.2 26 q-3.5 5.5 0 8 q3.5 -2.5 0 -8 z" className="mc-sweat" /></>}
        {feel === 'happy' && <><path d="M8 40 l2 -5 l2 5 l-5 -2 h6 z" className="mc-spark" /><path d="M54 36 l1.8 -4.5 l1.8 4.5 l-4.5 -1.8 h5.4 z" className="mc-spark" /></>}
        <circle cx="19.5" cy="37.5" r="2.6" className="mc-cheek" /><circle cx="44.5" cy="37.5" r="2.6" className="mc-cheek" />
        <Accessory skin={skin} />
      </g>
    </svg>
  );
}

export function Mascot({ open, onClick }: { open: boolean; onClick: () => void }) {
  const loc = useLocation();
  const reduce = useReducedMotion();
  const root = useRef<HTMLButtonElement>(null);
  const homeX = () => Math.max(8, window.innerWidth - W - 24);
  const parkX = () => Math.max(8, window.innerWidth - Math.min(400, window.innerWidth - 16) - 24 - W - 14);
  const [x, setX] = useState(homeX);
  const [dir, setDir] = useState<1 | -1>(-1);
  const [mood, setMood] = useState<Mood>('idle');
  const [moving, setMoving] = useState(false);
  const [dur, setDur] = useState(0);
  const [bubble, setBubble] = useState<string | null>(null);
  const [vw, setVw] = useState(window.innerWidth);
  const qc = useQueryClient();
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/dashboard'), staleTime: 60_000, refetchInterval: 5 * 60_000, retry: false });
  const [, setTick] = useState(0);              // recalcule les échéances chaque minute
  useEffect(() => { const iv = window.setInterval(() => setTick((n) => n + 1), 60_000); return () => { window.clearInterval(iv); }; }, []);
  const news = uniNews(dash.data);
  const newsRef = useRef<UniNews | null>(null); newsRef.current = news;
  const [skin, setSkin] = useState<Skin>(mascotSkin);
  useEffect(() => {
    const on = () => setSkin(mascotSkin());
    window.addEventListener('uc:mascot', on);
    return () => { window.removeEventListener('uc:mascot', on); };
  }, []);
  const [talking, setTalking] = useState(false);   // Uni parle à voix haute : sa bouche bouge
  useEffect(() => {
    const on = (e: Event) => setTalking(!!(e as CustomEvent).detail);
    window.addEventListener('uc:uni-speaking', on);
    return () => { window.removeEventListener('uc:uni-speaking', on); };
  }, []);
  const [celebrate, setCelebrate] = useState(false);
  const celTimer = useRef<number | undefined>(undefined);
  const feel = celebrate ? 'happy' : news?.urgent ? 'worried' : 'normal';
  useEffect(() => {
    const on = () => {
      setCelebrate(true); setMood('jump'); if (!reduce) setBubble('Bravo, travail rendu ! Je suis fier de toi 🎉');
      window.clearTimeout(celTimer.current);
      celTimer.current = window.setTimeout(() => { setCelebrate(false); setMood('idle'); setBubble(null); }, 4500);
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    };
    window.addEventListener('uc:submitted', on);
    return () => { window.removeEventListener('uc:submitted', on); window.clearTimeout(celTimer.current); };
  }, [qc, reduce]);
  const cur = useRef(x);                    // position visée
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);               // survol / focus : on ne bouge pas
  const openRef = useRef(open);
  openRef.current = open;

  const clear = () => { window.clearTimeout(timer.current); };

  function moveTo(target: number, then: () => void) {
    const from = cur.current;
    const d = Math.abs(target - from);
    if (d < 10) { then(); return; }
    const seconds = d / SPEED;
    setDir(target > from ? 1 : -1); setDur(seconds); setMoving(true); setMood('walk');
    setX(target); cur.current = target;
    timer.current = window.setTimeout(() => { setMoving(false); setMood('idle'); then(); }, seconds * 1000);
  }

  function plan() {
    clear();
    if (reduce) return;
    timer.current = window.setTimeout(() => {
      if (held.current) { plan(); return; }
      if (openRef.current) { plan(); return; }
      const r = Math.random();
      if (r < 0.22) { setMood('wave'); timer.current = window.setTimeout(() => { setMood('idle'); plan(); }, 2200); return; }
      const target = r < 0.4 ? homeX() : rand(8, Math.max(9, window.innerWidth - W - 8));
      moveTo(target, plan);
    }, rand(2500, 7000));
  }

  // Boucle de déplacement ; relancée quand l'assistant s'ouvre ou se ferme, ou si « réduire les animations » change
  useEffect(() => {
    if (reduce) { clear(); setMoving(false); setMood('idle'); setX(homeX()); cur.current = homeX(); return; }
    if (open) { clear(); moveTo(parkX(), () => { setDir(1); }); return; }
    plan();
    return () => { clear(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reduce]);

  useEffect(() => {
    const onResize = () => {
      setVw(window.innerWidth);
      const t = Math.min(cur.current, window.innerWidth - W - 8);
      if (t !== cur.current) { cur.current = Math.max(8, t); setMoving(false); setX(cur.current); }
    };
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); };
  }, []);

  // Petites remarques de temps en temps (jamais quand l'assistant est ouvert ni si les animations sont réduites)
  useEffect(() => {
    if (reduce || open) { setBubble(null); return; }
    let t: number; let hide: number;
    const tips = (TIPS.find(([re]) => re.test(loc.pathname)) ?? TIPS[TIPS.length - 1])[1];
    let n = 0;
    const next = () => { const info = newsRef.current; n++; return info && n % 2 === 1 ? info.text : tips[Math.floor(Math.random() * tips.length)]; };
    const later = () => {
      t = window.setTimeout(() => {
        setBubble(next());
        hide = window.setTimeout(() => { setBubble(null); later(); }, 6500);
      }, rand(28000, 55000));
    };
    t = window.setTimeout(() => { setBubble(newsRef.current?.text ?? tips[0]); n = 1; hide = window.setTimeout(() => { setBubble(null); later(); }, 6500); }, 4500);
    return () => { window.clearTimeout(t); window.clearTimeout(hide); };
  }, [loc.pathname, reduce, open]);

  // Survol / focus : il s'arrête là où il est et salue (cible facile à cliquer)
  function hold() {
    held.current = true; clear(); setBubble(null);
    const rect = root.current?.getBoundingClientRect();
    if (rect) { cur.current = rect.left; setMoving(false); setX(rect.left); }
    setMood('wave');
  }
  function release() {
    held.current = false;
    setMood('idle');
    if (!openRef.current) plan();
  }
  function click() {
    setMood('jump'); setBubble(null);
    onClick();
  }

  // « Montre-moi où c'est » : va se placer sous l'élément demandé (attribut data-uni), le fait pulser, puis reprend sa promenade.
  const pointTimer = useRef<number | undefined>(undefined);
  const lit = useRef<Element | null>(null);
  const unlight = () => { lit.current?.classList.remove('uni-pulse'); lit.current = null; };
  function pointTo(anchor: string) {
    if (!/^[a-z-]{1,40}$/.test(anchor)) return;
    clear(); window.clearTimeout(pointTimer.current); unlight();
    let tries = 0;
    const find = () => {
      const el = document.querySelector(`[data-uni="${anchor}"]`);
      if (!el) {
        if (++tries < 20) { pointTimer.current = window.setTimeout(find, 150); return; }
        setBubble('Je ne vois pas cet élément sur cette page.'); setMood('idle');
        pointTimer.current = window.setTimeout(() => { setBubble(null); plan(); }, 5000);
        return;
      }
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
      el.classList.add('uni-pulse'); lit.current = el;
      const r = el.getBoundingClientRect();
      const target = Math.min(Math.max(8, r.left + r.width / 2 - W / 2), window.innerWidth - W - 8);
      setBubble('C’est ici !'); 
      const done = () => {
        setMood('wave');
        pointTimer.current = window.setTimeout(() => { unlight(); setBubble(null); setMood('idle'); plan(); }, 6000);
      };
      if (reduce) { cur.current = target; setMoving(false); setX(target); done(); } else moveTo(target, done);
    };
    find();
  }
  const pointRef = useRef(pointTo); pointRef.current = pointTo;
  useEffect(() => {
    const on = (e: Event) => { takePendingPoint(); pointRef.current((e as CustomEvent).detail?.anchor); };
    window.addEventListener('uc:uni-point', on);
    const pending = takePendingPoint();                 // demande faite juste avant mon apparition
    if (pending) pointRef.current(pending);
    return () => { window.removeEventListener('uc:uni-point', on); window.clearTimeout(pointTimer.current); lit.current?.classList.remove('uni-pulse'); };
  }, []);

  if (open && vw < 700) return null; // sur mobile le panneau occupe tout l'écran
  const edge = x < 120 ? 'left' : x > vw - W - 120 ? 'right' : 'mid';
  return (
    <button
      ref={root} type="button" className="mascot" data-skin={skin} data-mood={mood} data-feel={feel} data-talking={talking ? 1 : 0} data-moving={moving ? 1 : 0} data-edge={edge}
      style={{ ['--mx' as any]: `${x}px`, ['--mdur' as any]: `${dur}s`, ['--dir' as any]: dir }}
      onClick={click} onPointerEnter={hold} onPointerLeave={release} onFocus={hold} onBlur={release}
      aria-expanded={open} aria-label={`Ouvrir UniAssist, l’assistant universitaire (Uni, la mascotte, se promène sur la page).${news ? ` Rappel : ${news.text}` : ''}`}
    >
      {bubble && <span className="mc-bubble" aria-hidden="true">{bubble}</span>}
      <span className="mc-flip" aria-hidden="true">
        <UniFigure skin={skin} talking={talking} feel={feel} />
      </span>
    </button>
  );
}
