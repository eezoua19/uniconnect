// Vérifie le contraste WCAG AA (4,5:1) des paires de couleurs des jetons de design : node scripts/check-contrast.mjs
const lum = (h) => { const [r,g,b] = [1,3,5].map(i => parseInt(h.slice(i,i+2),16)/255).map(c => c <= .03928 ? c/12.92 : ((c+.055)/1.055)**2.4); return .2126*r+.7152*g+.0722*b; };
const ratio = (a,b) => { const [x,y] = [lum(a),lum(b)].sort((p,q)=>q-p); return (x+.05)/(y+.05); };
const pairs = [
  ['texte principal / fond', '#0B1A2B', '#F6F4EE'],
  ['texte atténué (mineral-700) / fond', '#4B4F57', '#F6F4EE'],
  ['texte discret (mineral-500) / fond', '#626872', '#F6F4EE'],
  ['texte discret (mineral-500) / carte blanche', '#626872', '#FFFFFF'],
  ['lien accent-700 / fond', '#0F6B63', '#F6F4EE'],
  ['bouton primaire : blanc / accent-700', '#FFFFFF', '#0F6B63'],
  ['badge accent : accent-800 / accent-100', '#0A4B45', '#E3F3F0'],
  ['badge succès : success-700 / success-100', '#1E7A52', '#E5F6EC'],
  ['badge alerte : warning-700 / warning-100', '#8F520A', '#FBF0DD'],
  ['alerte danger : danger-700 / danger-100', '#93201A', '#FBEAE7'],
  ['erreur (danger-500) / fond', '#C53A2E', '#F6F4EE'],
  ['bouton danger : blanc / danger-500', '#FFFFFF', '#C53A2E'],
  ['nav latérale : #B6C0CE / navy-900', '#B6C0CE', '#0B1A2B'],
  ['titre de groupe du menu / navy-900', '#8294B0', '#0B1A2B'],
  ['sombre : texte / navy-950', '#F3F2EE', '#070F1A'],
  ['sombre : discret #7C8794 / navy-950', '#7C8794', '#070F1A'],
  ['sombre : discret #7C8794 / navy-900', '#7C8794', '#0B1A2B'],
  ['sombre : lien accent-500 / navy-900', '#1C9D90', '#0B1A2B'],
];
for (const [n,a,b] of pairs) { const r = ratio(a,b); console.log(`${r>=4.5?'✔':'✖'} ${r.toFixed(2).padStart(5)}  ${n}`); }
