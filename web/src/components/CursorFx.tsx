import { useEffect, useRef } from 'react';
import { useDisplay } from '../lib/display';

/**
 * Curseur « UJA » sur ordinateur : flèche bleu nuit (CSS, .cursor-fx sur <html>) suivie d'un anneau bleu marial
 * qui s'accroche aux éléments cliquables et lance une onde au clic.
 * Rien sur écran tactile, ni quand les animations sont réduites (réglage de l'appli ou du système).
 */
const CLICKABLE = 'a[href], button:not(:disabled), [role="button"], [role="tab"], [role="menuitem"], label[for], select, summary, input[type="checkbox"], input[type="radio"]';
const TEXT = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea, [contenteditable="true"]';

export function CursorFx() {
  const ring = useRef<HTMLDivElement>(null);
  const { motion } = useDisplay();

  useEffect(() => {
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const sysReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const root = document.documentElement;
    const el = ring.current;
    if (!el || !fine.matches || sysReduce.matches || motion === 'reduce') { root.classList.remove('cursor-fx'); return; }
    root.classList.add('cursor-fx');

    let x = -100, y = -100, rx = x, ry = y, raf = 0, shown = false;
    const tick = () => {
      rx += (x - rx) * 0.22; ry += (y - ry) * 0.22;
      el.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
      raf = Math.abs(x - rx) + Math.abs(y - ry) > 0.3 ? requestAnimationFrame(tick) : 0;
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      x = e.clientX; y = e.clientY;
      if (!shown) { rx = x; ry = y; shown = true; }
      const t = e.target as Element | null;
      el.dataset.state = t?.closest?.(TEXT) ? 'text' : t?.closest?.(CLICKABLE) ? 'hover' : '';
      el.classList.add('on');
      kick();
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      el.classList.add('press');
      const wave = document.createElement('span');
      wave.className = 'cursor-wave';
      wave.style.left = `${e.clientX}px`; wave.style.top = `${e.clientY}px`;
      document.body.appendChild(wave);
      wave.addEventListener('animationend', () => wave.remove(), { once: true });
    };
    const up = () => el.classList.remove('press');
    const leave = () => { el.classList.remove('on'); shown = false; };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', down, { passive: true });
    window.addEventListener('pointerup', up, { passive: true });
    document.addEventListener('pointerleave', leave);
    return () => {
      cancelAnimationFrame(raf);
      root.classList.remove('cursor-fx');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      document.removeEventListener('pointerleave', leave);
    };
  }, [motion]);

  return <div ref={ring} className="cursor-ring" aria-hidden="true" />;
}
