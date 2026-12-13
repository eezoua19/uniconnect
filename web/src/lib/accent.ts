/** Couleur principale de l'établissement : mêmes règles de contraste que le serveur (server/src/lib/color.ts), pour un aperçu fidèle avant l'enregistrement. */
const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
const rgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const lum = (h: string) => { const [r, g, b] = rgb(h); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const mix = (h: string, o: string, part: number) => { const a = rgb(h), b = rgb(o); const c = (i: number) => Math.round(a[i] * part + b[i] * (1 - part)).toString(16).padStart(2, '0'); return `#${c(0)}${c(1)}${c(2)}`; };

export function accentProblem(hex: string): string | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return 'Format attendu : #RRGGBB';
  const w = contrast(hex, '#FFFFFF');
  if (w < 5) return `Trop clair : contraste ${w.toFixed(1)}:1 avec le blanc (minimum 5:1)`;
  const d = contrast(mix(hex, '#FFFFFF', 0.76), '#0B1A2B');
  if (d < 4.5) return `Trop sombre pour le thème sombre : ${d.toFixed(1)}:1 (minimum 4,5:1)`;
  return null;
}

/** Feuille de style qui décline la couleur choisie en nuances, pour les thèmes clair et sombre. */
export function accentCss(x: string) {
  const light = `--accent-700:${x};--accent-800:color-mix(in srgb,${x} 80%,#000);--accent-600:color-mix(in srgb,${x} 88%,#fff);--accent-500:color-mix(in srgb,${x} 76%,#fff);--accent-100:color-mix(in srgb,${x} 14%,#fff);--accent-50:color-mix(in srgb,${x} 7%,#fff);`;
  const dark = `--accent-100:color-mix(in srgb,${x} 28%,#0B1A2B);--accent-50:color-mix(in srgb,${x} 16%,#0B1A2B);--accent-800:color-mix(in srgb,${x} 70%,#000);`;
  return `:root{${light}}:root[data-theme='dark']{${dark}}@media (prefers-color-scheme: dark){:root:not([data-theme='light']){${dark}}}`;
}
