// Vérifie la configuration IA avec le VRAI fournisseur : npm run ai:check -w server
// (nécessite AI_PROVIDER=gemini et AI_API_KEY dans server/.env ; un appel texte + une transcription de PDF, quelques centimes au plus)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config, aiEnabled } from '../config.ts';
import { geminiGenerate, extractText, GEMINI_DEFAULT_MODEL } from '../lib/gemini.ts';

/** PDF minimal valide d'une page contenant la phrase donnée (tableau xref calculé). */
function tinyPdf(line: string) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 120] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '', // flux, rempli ci-dessous
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 18 Tf 20 60 Td (${line}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

let failed = false;
const ok = (m: string) => console.log(`✅ ${m}`);
const ko = (m: string) => { failed = true; console.error(`❌ ${m}`); };

if (config.ai.provider !== 'gemini') {
  console.error('❌ AI_PROVIDER doit valoir « gemini » dans server/.env pour ce contrôle.');
  process.exit(1);
}
if (!aiEnabled()) { console.error('❌ AI_API_KEY est vide : créez une clé sur Google AI Studio et placez-la dans server/.env (jamais ailleurs).'); process.exit(1); }
console.log(`Modèle : ${config.ai.model || GEMINI_DEFAULT_MODEL} (la clé n'est jamais affichée)`);

try {
  const t0 = Date.now();
  const r = await geminiGenerate({ contents: [{ role: 'user', parts: [{ text: 'Réponds uniquement par le mot : OK' }] }], maxOutputTokens: 2048, timeoutMs: 30_000 });
  if (/ok/i.test(r.text)) ok(`réponse texte en ${Date.now() - t0} ms (jetons : ${r.tin ?? '?'} entrée / ${r.tout ?? '?'} sortie)`);
  else ko(`réponse inattendue ou vide (finishReason : ${r.finishReason ?? '?'}, blocage : ${r.blocked ?? 'non'})`);
} catch (e: any) {
  ko(`appel texte impossible : ${e?.message} — vérifiez la clé, le nom du modèle (AI_MODEL) et le quota`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-ai-'));
try {
  const f = path.join(dir, 'test.pdf');
  fs.writeFileSync(f, tinyPdf('UniConnect test 4242'));
  const t0 = Date.now();
  const text = await extractText(f, 'application/pdf');
  if (text.includes('4242')) ok(`transcription d'un PDF en ${Date.now() - t0} ms`);
  else ko(`transcription sans le contenu attendu : « ${text.slice(0, 80)} »`);
} catch (e: any) {
  ko(`transcription impossible : ${e?.message}`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
