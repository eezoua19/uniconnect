import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode, type ButtonHTMLAttributes, type InputHTMLAttributes } from 'react';
import { ApiError } from '../lib/api';
import { I } from './icons';

const openModals: string[] = [];

// ───── Toasts ─────
type Toast = { id: number; text: string; kind: 'info' | 'success' | 'error' };
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { id, text, kind }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}<span className="toast-bar" aria-hidden="true" /></div>)}
      </div>
    </ToastCtx.Provider>
  );
}

export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Une erreur inattendue est survenue');

// ───── Boutons ─────
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: boolean };
export function Button({ variant = 'secondary', size = 'md', loading, icon, className = '', children, ...p }: BtnProps) {
  return (
    <button type="button" {...p} disabled={p.disabled || loading} className={`btn btn-${variant} ${size === 'sm' ? 'btn-sm' : size === 'lg' ? 'btn-lg' : ''} ${icon ? 'btn-icon' : ''} ${loading ? 'is-loading' : ''} ${className}`}>
      {children}
    </button>
  );
}

// ───── Champs ─────
type FieldProps = { label: string; hint?: string; error?: string; children: (id: string, aria: Record<string, string | boolean | undefined>) => ReactNode };
export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const aria = { 'aria-invalid': error ? true : undefined, 'aria-describedby': error || hint ? `${id}-d` : undefined };
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id, aria)}
      {error ? <span id={`${id}-d`} className="error-text" role="alert">{error}</span> : hint ? <span id={`${id}-d`} className="hint">{hint}</span> : null}
    </div>
  );
}
export function TextField({ label, hint, error, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  return <Field label={label} hint={hint} error={error}>{(id, aria) => <input id={id} className="input" {...aria} {...p} />}</Field>;
}

/** Champ mot de passe avec bouton afficher / masquer (libellé volontairement sans « mot de passe » : il ne doit pas répondre au même nom que le champ). */
export function PasswordField({ label, hint, error, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; hint?: string; error?: string }) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label} hint={hint} error={error}>{(id, aria) => (
      <div className="pw-wrap">
        <input id={id} className="input" {...aria} {...p} type={show ? 'text' : 'password'} />
        <button type="button" className="pw-toggle" aria-label={show ? 'Masquer la saisie' : 'Afficher la saisie'} aria-pressed={show} onClick={() => setShow(!show)}>{show ? <I.eyeOff /> : <I.eye />}</button>
      </div>)}
    </Field>
  );
}

/** Nombre qui « monte » jusqu'à sa vraie valeur (jamais une valeur inventée). Les lecteurs d'écran n'entendent que la valeur finale ; immédiat si les animations sont réduites. */
export function reducedMotion() {
  return typeof window !== 'undefined' && (window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce');
}
export function CountUp({ value, duration = 700 }: { value: number; duration?: number }) {
  // Le texte est écrit directement dans le nœud à chaque image : aucun nouveau rendu React (sur un téléphone modeste, 40 rendus bloquaient l'écran)
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(reducedMotion() ? value : 0);
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    if (reducedMotion() || value === shown.current) { shown.current = value; node.textContent = String(value); return; }
    const from = shown.current; const t0 = performance.now(); let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / duration);
      shown.current = Math.round(from + (value - from) * (1 - Math.pow(1 - k, 3)));
      node.textContent = String(shown.current);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); };
  }, [value, duration]);
  return <><span ref={el} aria-hidden="true" className="tnum">{reducedMotion() ? value : 0}</span><span className="sr-only">{value}</span></>;
}

// ───── Modale accessible (piège de focus + Échap) ─────
export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  // fenêtres superposées : seule celle du dessus réagit au clavier
  useEffect(() => { openModals.push(titleId); return () => { openModals.splice(openModals.indexOf(titleId), 1); }; }, [titleId]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (openModals.at(-1) !== titleId) return;
      if (e.key === 'Escape') close.current();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = openModals.length ? 'hidden' : ''; prev?.focus(); };
  }, [titleId]);
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={ref}>
        <div className="modal-head"><h3 id={titleId}>{title}</h3><Button variant="ghost" size="sm" icon onClick={onClose} aria-label="Fermer"><I.x /></Button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ───── États ─────
export type Sort = { k: string; dir: 1 | -1 };
/** En-tête de colonne triable : un vrai bouton (clavier, lecteur d'écran via aria-sort). */
export function SortTh({ label, k, sort, onSort }: { label: string; k: string; sort: Sort; onSort: (s: Sort) => void }) {
  const on = sort.k === k;
  return (
    <th scope="col" aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="sort-btn" onClick={() => onSort({ k, dir: on ? (sort.dir === 1 ? -1 : 1) : 1 })}>{label}<span className={`sort-ico ${on ? 'on' : ''}`} aria-hidden="true">{on && sort.dir === -1 ? '↓' : '↑'}</span></button>
    </th>
  );
}

export function Empty({ title, children, icon, action }: { title: string; children?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><span className="empty-icon">{icon ?? <I.box size={36} />}</span><h4>{title}</h4>{children && <p style={{ margin: '0 auto' }}>{children}</p>}{action && <div className="empty-action">{action}</div>}</div>;
}
export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div className="alert error" role="alert"><div className="grow">{errMsg(error)}</div>{retry && <Button size="sm" onClick={retry}>Réessayer</Button>}</div>;
}
export function Skeleton({ h = 16, w = '100%', style }: { h?: number; w?: number | string; style?: React.CSSProperties }) {
  return <div className="skeleton" style={{ height: h, width: w, ...style }} aria-hidden />;
}
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return <div className="stack" aria-busy="true" aria-label="Chargement">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} h={56} />)}</div>;
}

export function Badge({ kind, children, dot }: { kind?: 'success' | 'warning' | 'danger' | 'accent' | 'official'; children: ReactNode; dot?: boolean }) {
  return <span className={`badge ${kind ?? ''} ${dot ? 'dot' : ''}`}>{children}</span>;
}

export function Avatar({ first, last, size, fileId }: { first?: string; last?: string; size?: 'sm' | 'lg'; fileId?: number | null }) {
  return <span className={`avatar ${size ?? ''}`} aria-hidden>{/* les initiales restent visibles derrière la photo tant qu'elle n'est pas arrivée */}<span style={{ gridArea: '1 / 1' }}>{`${first?.[0] ?? ''}${last?.[0] ?? ''}`.toUpperCase()}</span>{fileId ? <img src={`/api/files/${fileId}/preview`} alt="" loading="lazy" decoding="async" /> : null}</span>;
}

export function Progress({ value, kind, label = 'Progression' }: { value: number; kind?: 'success' | 'warning'; label?: string }) {
  return <div className={`progress ${kind ?? ''}`} role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string; count?: number }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((t) => <button key={t.id} role="tab" aria-selected={value === t.id} className="tab" onClick={() => onChange(t.id)}>{t.label}{t.count != null ? ` · ${t.count}` : ''}</button>)}
    </div>
  );
}

export function PageHead({ eyebrow, title, subtitle, actions }: { eyebrow?: string; title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
      {actions && <div className="row wrap">{actions}</div>}
    </header>
  );
}

/** Téléverse un fichier et expose son identifiant. */
export function FilePicker({ onPick, accept, label = 'Choisir un fichier' }: { onPick: (f: File | null) => void; accept?: string; label?: string }) {
  const [name, setName] = useState('');
  return (
    <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
      <I.upload /> {name || label}
      <input type="file" hidden accept={accept} onChange={(e) => { const f = e.target.files?.[0] ?? null; setName(f?.name ?? ''); onPick(f); }} />
    </label>
  );
}

export const STATUS_LABEL: Record<string, string> = {
  lost: 'Perdu', found: 'Retrouvé', claim: 'Réclamation en cours', recovered: 'Récupéré', closed: 'Clôturé',
  new: 'Nouveau', received: 'Reçu', in_progress: 'En cours', waiting: 'En attente d’informations', resolved: 'Résolu',
};
