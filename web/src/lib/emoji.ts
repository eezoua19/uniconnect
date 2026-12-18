/**
 * Catalogue d'emojis complet (blocs Unicode), filtré selon l'APPAREIL : un emoji n'est proposé que si le système sait le dessiner.
 * Les téléphones récents affichent les plus récents ; un vieux PC n'affiche pas les drapeaux ni les nouveautés, il ne les propose donc pas
 * (sinon on enverrait un carré vide). Aucun fichier d'emojis n'est téléchargé : ce sont les polices du système qui dessinent.
 */
const COURANTS = ['😀', '😂', '😅', '😊', '😍', '🥳', '😎', '🤔', '😮', '😢', '🙏', '👍', '👏', '💪', '🔥', '❤️', '🎉', '✅', '📚', '💻', '☕', '🚀', '⚽', '🙌'];
export interface EmojiCategory { id: string; label: string; icon: string; items: string[] }

const R = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const FLAGS = 'AC AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET EU FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UN US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
const flag = (cc: string) => String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

const BLOCKS: { id: string; label: string; icon: string; cps: number[] }[] = [
  { id: 'visages', label: 'Visages', icon: '😀', cps: [...R(0x1f600, 0x1f64f), ...R(0x1f910, 0x1f92f), ...R(0x1f970, 0x1f97a), 0x1fae0, 0x1fae1, 0x1fae2, 0x1fae3, 0x1fae4, 0x1fae5, 0x1fae8, 0x1f978, 0x1f979, 0x263a, 0x2639, 0x1f5a4] },
  { id: 'personnes', label: 'Personnes et gestes', icon: '👋', cps: [...R(0x1f446, 0x1f450), ...R(0x1f466, 0x1f487), ...R(0x1f590, 0x1f596), 0x270a, 0x270b, 0x270c, 0x270d, 0x261d, ...R(0x1f64b, 0x1f64f), ...R(0x1f9b0, 0x1f9b9), ...R(0x1f9cd, 0x1f9ff), ...R(0x1faf0, 0x1faf8), 0x1f4aa, 0x1f90c, 0x1f90d, 0x1f90e, 0x1f90f, 0x1f9bb, 0x1f9bc, 0x1f9bd] },
  { id: 'nature', label: 'Animaux et nature', icon: '🐶', cps: [...R(0x1f400, 0x1f43f), ...R(0x1f980, 0x1f9ae), ...R(0x1f330, 0x1f344), ...R(0x1f490, 0x1f490), 0x1f4a7, 0x1f525, 0x1f308, 0x2600, 0x2601, 0x2602, 0x2603, 0x2604, 0x26a1, 0x2744, 0x26c4, 0x1f30d, 0x1f30e, 0x1f30f, ...R(0x1f311, 0x1f320), 0x1fab0, 0x1fab1, 0x1fab2, 0x1fab3, 0x1fab4, 0x1fab6, 0x1fab7, 0x1fab8, 0x1fab9, 0x1faba, 0x1f9a4, 0x1f9a5, 0x1f9a6, 0x1f9a7, 0x1f9a8, 0x1f9a9, 0x1f9ab, 0x1f9ac, 0x1f9ad, 0x1f9ae] },
  { id: 'nourriture', label: 'Nourriture', icon: '🍔', cps: [...R(0x1f345, 0x1f37f), ...R(0x1f950, 0x1f96f), ...R(0x1f9c0, 0x1f9cb), 0x2615, 0x1fad0, 0x1fad1, 0x1fad2, 0x1fad3, 0x1fad4, 0x1fad5, 0x1fad6, 0x1fad7, 0x1fad8, 0x1fad9, 0x1f95a] },
  { id: 'activites', label: 'Activités', icon: '⚽', cps: [...R(0x1f380, 0x1f3cf), ...R(0x1f93a, 0x1f94f), ...R(0x1f9d8, 0x1f9d8), 0x26bd, 0x26be, 0x26f3, 0x26f8, 0x1f3ae, 0x1f3b2, 0x1f9e9, 0x1f9f8, 0x1fa80, 0x1fa81, 0x1fa83, 0x1fa84, 0x1fa85, 0x1fa86, 0x1f3b5, 0x1f3b6, 0x1f3a4, 0x1f3a7, 0x1f3b7, 0x1f3b8, 0x1f3b9, 0x1f3ba, 0x1f3bb, 0x1f941] },
  { id: 'voyages', label: 'Voyages et lieux', icon: '🚗', cps: [...R(0x1f680, 0x1f6c5), ...R(0x1f3d0, 0x1f3ff).filter((c) => c < 0x1f3fb || c > 0x1f3ff), ...R(0x1f6d0, 0x1f6d7), ...R(0x1f6dc, 0x1f6df), ...R(0x1f6e0, 0x1f6ec), 0x1f6f0, 0x1f6f3, ...R(0x1f6f4, 0x1f6fc), 0x26f0, 0x26f1, 0x26f2, 0x26f4, 0x26f5, 0x26fa, 0x26fd, 0x2708, 0x2693, 0x1f5fa, 0x1f5fb, 0x1f5fc, 0x1f5fd, 0x1f5fe, 0x1f5ff] },
  { id: 'objets', label: 'Objets', icon: '💡', cps: [...R(0x1f4a1, 0x1f4ff), ...R(0x1f507, 0x1f53d).filter((c) => c < 0x1f500 || c > 0x1f53d), ...R(0x1f56f, 0x1f5a3).filter((c) => c < 0x1f590 || c > 0x1f596), ...R(0x1fa70, 0x1faff).filter((c) => c < 0x1faf0), 0x231a, 0x231b, 0x23f0, 0x23f1, 0x23f2, 0x23f3, 0x260e, 0x2692, 0x2694, 0x2696, 0x2697, 0x2699, 0x26cf, 0x26d1, 0x26d3, 0x2709, 0x270f, 0x2712, 0x1f451, 0x1f452, 0x1f453, 0x1f454, 0x1f455, 0x1f456, 0x1f457, 0x1f458, 0x1f45a, 0x1f45b, 0x1f45c, 0x1f45d, 0x1f45e, 0x1f45f, 0x1f460, 0x1f461, 0x1f462, 0x1f9e2, 0x1f9e3, 0x1f9e4, 0x1f9e5, 0x1f9e6, 0x1f9e7, 0x1f9e8, 0x1f9ea, 0x1f9eb, 0x1f9ec, 0x1f9ee, 0x1f9ef, 0x1f9f0, 0x1f9f1, 0x1f9f2, 0x1f9f3, 0x1f9f4, 0x1f9f5, 0x1f9f6, 0x1f9f7, 0x1f9f9, 0x1f9fa, 0x1f9fb, 0x1f9fc, 0x1f9fd, 0x1f9fe, 0x1f9ff] },
  { id: 'symboles', label: 'Symboles', icon: '❤️', cps: [...R(0x1f493, 0x1f4a0), ...R(0x1f500, 0x1f53d), ...R(0x1f7e0, 0x1f7eb), 0x2764, 0x2763, 0x2705, 0x2714, 0x2716, 0x274c, 0x274e, 0x2753, 0x2754, 0x2755, 0x2757, 0x2795, 0x2796, 0x2797, 0x27b0, 0x27bf, 0x2b50, 0x2b55, 0x2b1b, 0x2b1c, 0x26ab, 0x26aa, 0x2648, 0x2649, 0x264a, 0x264b, 0x264c, 0x264d, 0x264e, 0x264f, 0x2650, 0x2651, 0x2652, 0x2653, 0x26ce, 0x267b, 0x267f, 0x2660, 0x2663, 0x2665, 0x2666, 0x2122, 0x2139, 0x203c, 0x2049, 0xa9, 0xae, 0x3030, 0x303d, 0x3297, 0x3299, 0x2934, 0x2935, ...R(0x2194, 0x2199), 0x21a9, 0x21aa, 0x27a1, 0x2b05, 0x2b06, 0x2b07, 0x2622, 0x2623, 0x2626, 0x262a, 0x262e, 0x262f, 0x2638, 0x267e, 0x1f6ab, 0x1f6ad, 0x1f6ae, 0x1f6af, 0x1f6b0, 0x1f6b1, 0x1f6b3, 0x1f6b7, 0x1f6b8, 0x1f6b9, 0x1f6ba, 0x1f6bb, 0x1f6bc, 0x1f6bd, 0x1f6be, 0x1f6bf] },
];

let ctx: CanvasRenderingContext2D | null = null;
let tofu = '';
function sig(s: string) {
  if (!ctx) return '';
  ctx.clearRect(0, 0, 32, 32);
  ctx.fillText(s, 2, 2);
  const d = ctx.getImageData(0, 0, 32, 32).data;
  let out = '', colored = false;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 40) { out += '1'; if (Math.abs(d[i] - d[i + 1]) > 18 || Math.abs(d[i + 1] - d[i + 2]) > 18) colored = true; } else out += '0';
  }
  return (colored ? 'c' : 'm') + out;
}
/** Vrai si l'appareil dessine ce caractère (pas le carré « police manquante »). */
function drawable(s: string) {
  const g = sig(s);
  return !!g && g !== tofu && g.indexOf('1') > 0;
}

let cache: EmojiCategory[] | null = null;
/** Construit (une fois) les catégories d'emojis que cet appareil sait afficher. */
export function loadEmojis(): EmojiCategory[] {
  if (cache) return cache;
  const seen = new Set<string>();
  const out: EmojiCategory[] = [];
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) { ctx.font = '22px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; ctx.textBaseline = 'top'; tofu = sig('\u{10FFFE}\uFE0F'); }
  } catch { ctx = null; }
  const ok = (s: string) => (ctx ? drawable(s) : true);
  for (const b of BLOCKS) {
    const items: string[] = [];
    for (const cp of b.cps) {
      const s = String.fromCodePoint(cp) + '\uFE0F';
      if (seen.has(s)) continue;
      seen.add(s);
      if (ok(s)) items.push(s);
    }
    if (items.length) out.push({ id: b.id, label: b.label, icon: b.icon, items });
  }
  const flags = FLAGS.map(flag).filter(ok);
  if (flags.length > 20) out.push({ id: 'drapeaux', label: 'Drapeaux', icon: flag('CI'), items: flags });
  // Appareil sans aucune police d'emojis : on ne laisse jamais le sélecteur vide, on propose les emojis courants
  if (!out.length) out.push({ id: 'courants', label: 'Courants', icon: COURANTS[0], items: COURANTS });
  cache = out;
  return out;
}

const KEY = 'uc-emoji-recent';
export const recentEmojis = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
export function rememberEmoji(e: string) {
  try { localStorage.setItem(KEY, JSON.stringify([e, ...recentEmojis().filter((x) => x !== e)].slice(0, 24))); } catch { /* stockage indisponible */ }
}
