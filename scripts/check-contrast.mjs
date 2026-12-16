// Vérifie le contraste WCAG AA (4,5:1) des paires de couleurs des jetons de design : node scripts/check-contrast.mjs
const lum = (h) => { const [r,g,b] = [1,3,5].map(i => parseInt(h.slice(i,i+2),16)/255).map(c => c <= .03928 ? c/12.92 : ((c+.055)/1.055)**2.4); return .2126*r+.7152*g+.0722*b; };
const ratio = (a,b) => { const [x,y] = [lum(a),lum(b)].sort((p,q)=>q-p); return (x+.05)/(y+.05); };
const pairs = [
  ['texte principal / fond', '#041F48', '#F5F8FD'],
  ['texte atténué (mineral-700) / fond', '#46546C', '#F5F8FD'],
  ['texte discret (mineral-500) / fond', '#5B6880', '#F5F8FD'],
  ['texte discret (mineral-500) / carte blanche', '#5B6880', '#FFFFFF'],
  ['lien accent-700 / fond', '#1A52B8', '#F5F8FD'],
  ['bouton primaire : blanc / accent-700', '#FFFFFF', '#1A52B8'],
  ['badge accent : accent-800 / accent-100', '#12408F', '#E3ECFB'],
  ['badge succès : success-700 / success-100', '#1E7A52', '#E5F6EC'],
  ['badge alerte : warning-700 / warning-100', '#8F520A', '#FBF0DD'],
  ['alerte danger : danger-700 / danger-100', '#93201A', '#FBEAE7'],
  ['erreur (danger-500) / fond', '#C53A2E', '#F5F8FD'],
  ['bouton danger : blanc / danger-500', '#FFFFFF', '#C53A2E'],
  ['nav latérale : #B6C0CE / navy-900', '#B6C0CE', '#041F48'],
  ['titre de groupe du menu / navy-900', '#8A9DC0', '#041F48'],
  ['sombre : texte / navy-950', '#F3F6FC', '#020F24'],
  ['sombre : discret #8090AE / navy-950', '#8090AE', '#020F24'],
  ['sombre : discret #8090AE / navy-900', '#8090AE', '#041F48'],
  ['sombre : lien accent-500 / navy-900', '#5B9BFF', '#041F48'],
];
for (const [n,a,b] of pairs) { const r = ratio(a,b); console.log(`${r>=4.5?'✔':'✖'} ${r.toFixed(2).padStart(5)}  ${n}`); }
