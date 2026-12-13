/** Contraste WCAG entre deux couleurs « #RRGGBB » (rapport de luminance relative, de 1 à 21). */
const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
export function rgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}
export function luminance(hex: string) { const [r, g, b] = rgb(hex); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); }
export function contrast(a: string, b: string) { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); }
/** Mélange `hex` avec `other` : `part` (0 à 1) de `hex`. Même calcul que color-mix(in srgb) côté navigateur. */
export function mix(hex: string, other: string, part: number) {
  const a = rgb(hex), b = rgb(other);
  const c = (i: number) => Math.round(a[i] * part + b[i] * (1 - part)).toString(16).padStart(2, '0');
  return `#${c(0)}${c(1)}${c(2)}`;
}

export const NAVY_900 = '#0B1A2B';
/**
 * Une couleur d'accent est acceptée seulement si l'interface reste lisible :
 *  - texte blanc sur boutons et liens : contraste ≥ 5 avec le blanc ;
 *  - thème sombre : la version éclaircie (accent-500) doit atteindre 4,5 sur le fond marine.
 * Renvoie un message d'erreur, ou null si la couleur convient.
 */
export function accentProblem(hex: string): string | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return 'Couleur invalide : format attendu #RRGGBB';
  const onWhite = contrast(hex, '#FFFFFF');
  if (onWhite < 5) return `Couleur trop claire : contraste ${onWhite.toFixed(1)}:1 avec le blanc (minimum 5:1 pour que le texte des boutons reste lisible)`;
  const onDark = contrast(mix(hex, '#FFFFFF', 0.76), NAVY_900);
  if (onDark < 4.5) return `Couleur trop sombre pour le thème sombre : contraste ${onDark.toFixed(1)}:1 (minimum 4,5:1)`;
  return null;
}
