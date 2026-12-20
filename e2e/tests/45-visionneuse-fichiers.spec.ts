import { test, expect } from '@playwright/test';
import { zipSync, strToU8 } from 'fflate';
import { ACCOUNTS, BASE, apiLogin, db, trackErrors } from './helpers';

// Le trombone envoie un ou plusieurs fichiers de son choix ; un clic sur un fichier l'ouvre DANS l'application (PDF, Word, Excel, PowerPoint, texte, tableau).
const OTHER = 'etudiant2@demo.uniconnect.ci';
const headers = { origin: BASE };
const shot = async (p: import('@playwright/test').Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

function pdf2(): Buffer {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>', '', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const stream = (t: string) => { const s = `BT /F1 40 Tf 50 700 Td (${t}) Tj ET`; return `<< /Length ${s.length} >>\nstream\n${s}\nendstream`; };
  objs[4] = stream('Cours de bases de donnees'); objs[5] = stream('Page 2');
  let out = '%PDF-1.4\n'; const off: number[] = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
const NS_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docx = () => Buffer.from(zipSync({ 'word/document.xml': strToU8(`<?xml version="1.0"?><w:document ${NS_W}><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Titre du rapport</w:t></w:r></w:p><w:p><w:r><w:t>Premier paragraphe du rapport</w:t></w:r></w:p></w:body></w:document>`) }));
const xlsx = () => Buffer.from(zipSync({
  'xl/workbook.xml': strToU8('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
  'xl/sharedStrings.xml': strToU8('<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Matière</t></si><si><t>Algorithmique</t></si></sst>'),
  'xl/worksheets/sheet1.xml': strToU8('<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Note</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>16</v></c></row></sheetData></worksheet>'),
}));
const pptx = () => Buffer.from(zipSync({ 'ppt/slides/slide1.xml': strToU8('<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Introduction aux bases de données</a:t></a:r></a:p><a:p><a:r><a:t>Objectifs du cours</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>') }));

test('trombone : plusieurs fichiers d’un coup, puis chacun s’ouvre dans l’application', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const a = await ctx.newPage(); const errors = trackErrors(a);
  await a.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
  await apiLogin(a, ACCOUNTS.student);
  const o = db<{ id: number }>('SELECT id FROM users WHERE email = ?', OTHER)[0];
  const conv = (await (await a.request.post('/api/chat/conversations', { data: { kind: 'direct', user_id: o.id }, headers })).json()).id;
  await a.goto(`/chat/${conv}`);
  await a.getByTestId('chat-attach').setInputFiles([
    { name: 'cours.pdf', mimeType: 'application/pdf', buffer: pdf2() },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Notes de cours : les jointures') },
    { name: 'dangereux.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') },   // refusé, sans arrêter les suivants
    { name: 'liste.csv', mimeType: 'text/csv', buffer: Buffer.from('Nom;Note\nKonan;15\nBamba;17') },
    { name: 'rapport.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx() },
    { name: 'notes.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx() },
    { name: 'cours.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: pptx() },
  ]);
  // l'aperçu liste les fichiers choisis avant l'envoi ; on en retire un, puis on envoie
  const tray = a.getByRole('group', { name: /Fichiers à envoyer/ });
  await expect(tray.locator('.outbox-item')).toHaveCount(7);
  await expect(a.locator('.bubble-file')).toHaveCount(0);
  await a.getByRole('button', { name: 'Retirer liste.csv' }).click();
  await expect(tray.locator('.outbox-item')).toHaveCount(6);
  await shot(a, 'apercu-avant-envoi');
  await tray.getByRole('button', { name: /^Envoyer/ }).click();
  for (const n of ['cours.pdf', 'notes.txt', 'rapport.docx', 'notes.xlsx', 'cours.pptx']) await expect(a.locator('.bubble-file', { hasText: n })).toBeVisible({ timeout: 20_000 });
  await expect(a.locator('.bubble-file', { hasText: 'dangereux.exe' })).toHaveCount(0);
  const dlg = a.getByRole('dialog');
  const open = async (n: string) => { await a.locator('.bubble-file', { hasText: n }).click(); await expect(dlg).toBeVisible(); };
  const close = async () => { await a.keyboard.press('Escape'); await expect(dlg).toHaveCount(0); };

  await open('cours.pdf'); await expect(dlg).toContainText('2 pages', { timeout: 20_000 });
  await expect.poll(() => dlg.locator('.viewer-page canvas').first().evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 100) dark++; return dark; }), { timeout: 20_000 }).toBeGreaterThan(50);   // le texte est vraiment dessiné
  await shot(a, 'visionneuse-pdf'); await close();
  await open('notes.txt'); await expect(dlg).toContainText('les jointures'); await close();
  await open('rapport.docx'); await expect(dlg.getByRole('heading', { name: 'Titre du rapport' })).toBeVisible(); await expect(dlg).toContainText('Premier paragraphe du rapport'); await shot(a, 'visionneuse-word'); await close();
  await open('notes.xlsx'); await expect(dlg.locator('th').first()).toHaveText('Matière'); await expect(dlg).toContainText('Algorithmique'); await expect(dlg).toContainText('16'); await close();
  await open('cours.pptx'); await expect(dlg).toContainText('Introduction aux bases de données'); await expect(dlg).toContainText('Diapositive 1'); await shot(a, 'visionneuse-powerpoint');
  await expect(dlg.getByRole('link', { name: /Télécharger/ })).toBeVisible();
  await close();
  expect(errors.filter((e) => !/Type de fichier non autorisé|403|400/.test(e))).toEqual([]);
});

test('envoi d’un gros fichier : la progression avance, on peut annuler, les autres fichiers partent quand même', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
  await apiLogin(a, ACCOUNTS.student);
  const o = db<{ id: number }>('SELECT id FROM users WHERE email = ?', OTHER)[0];
  const conv = (await (await a.request.post('/api/chat/conversations', { data: { kind: 'direct', user_id: o.id }, headers })).json()).id;
  await a.goto(`/chat/${conv}`);
  const cdp = await ctx.newCDPSession(a);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 50, downloadThroughput: -1, uploadThroughput: 400 * 1024 });   // 400 Ko/s : 3 Mo prennent ~8 s
  await a.getByTestId('chat-attach').setInputFiles([
    { name: 'gros.txt', mimeType: 'text/plain', buffer: Buffer.alloc(3 * 1024 * 1024, 'a') },
    { name: 'petit.txt', mimeType: 'text/plain', buffer: Buffer.from('petit fichier') },
  ]);
  const tray = a.getByRole('group', { name: /Fichiers à envoyer/ });
  await expect(tray.locator('.outbox-item')).toHaveCount(2);
  await tray.getByRole('button', { name: /^Envoyer/ }).click();
  const bar = tray.getByRole('progressbar', { name: 'Envoi de gros.txt' });
  await expect(bar).toBeVisible();
  const val = () => bar.getAttribute('aria-valuenow').then(Number);
  await expect.poll(val, { timeout: 15_000 }).toBeGreaterThan(5);   // la barre avance vraiment
  expect(await val()).toBeLessThan(100);
  await shot(a, 'envoi-progression');
  await a.getByRole('button', { name: 'Annuler l’envoi de gros.txt' }).click();
  await expect(tray.getByText('gros.txt')).toHaveCount(0);
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await expect(a.locator('.bubble-file', { hasText: 'petit.txt' })).toBeVisible({ timeout: 20_000 });   // le suivant est parti
  await expect(a.locator('.bubble-file', { hasText: 'gros.txt' })).toHaveCount(0);
  await expect(tray).toHaveCount(0);
  expect(db("SELECT 1 FROM files WHERE original_name = 'gros.txt' AND deleted_at IS NULL")).toHaveLength(0);   // rien n'est resté sur le serveur
});

async function chatWith(browser: import('@playwright/test').Browser) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('uc-consent', JSON.stringify({ v: 1, audience: false, at: new Date().toISOString() })));
  await apiLogin(a, ACCOUNTS.student);
  const o = db<{ id: number }>('SELECT id FROM users WHERE email = ?', OTHER)[0];
  const conv = (await (await a.request.post('/api/chat/conversations', { data: { kind: 'direct', user_id: o.id }, headers })).json()).id;
  await a.goto(`/chat/${conv}`);
  return a;
}
const sendTray = (a: import('@playwright/test').Page) => a.getByRole('group', { name: /Fichiers à envoyer/ }).getByRole('button', { name: /^Envoyer/ }).click();
/** Pixels du premier canvas de page qui répondent au test donné. */
const count = (a: import('@playwright/test').Page, kind: 'dark' | 'red') => a.locator('.viewer-page canvas').first().evaluate((c: HTMLCanvasElement, k) => {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (k === 'dark' ? d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90 : d[i] > 150 && d[i] - d[i + 1] > 70 && d[i] - d[i + 2] > 70) n++;
  return n;
}, kind);

test('scanner un document : photos réunies en un PDF, envoyé puis lisible dans l’application', async ({ browser }) => {
  const a = await chatWith(browser);
  await a.getByRole('button', { name: 'Plus d’options' }).click();
  await a.getByRole('button', { name: 'Scanner un document' }).click();
  const dlg = a.getByRole('dialog', { name: 'Scanner un document' });
  const photo = async (text: string) => Buffer.from(await a.evaluate((t) => { const c = document.createElement('canvas'); c.width = 900; c.height = 1200; const x = c.getContext('2d')!; x.fillStyle = '#c9c4b6'; x.fillRect(0, 0, 900, 1200); x.fillStyle = '#2a2a2a'; x.font = '70px sans-serif'; x.fillText(t, 80, 300); return c.toDataURL('image/png').split(',')[1]; }, text), 'base64');
  await dlg.getByTestId('scan-input').setInputFiles({ name: 'p1.png', mimeType: 'image/png', buffer: await photo('Contrat page un') });
  await dlg.getByTestId('scan-input').setInputFiles({ name: 'p2.png', mimeType: 'image/png', buffer: await photo('Contrat page deux') });
  await expect(dlg.locator('.scan-shot')).toHaveCount(2);
  await shot(a, 'scan-pages');
  await dlg.getByRole('button', { name: /Créer le PDF \(2 pages\)/ }).click();
  await expect(dlg).toHaveCount(0);
  const tray = a.getByRole('group', { name: /Fichiers à envoyer/ });
  await expect(tray.locator('.outbox-item strong')).toHaveText(/^Scan \d{4}-\d{2}-\d{2}\.pdf$/);
  await sendTray(a);
  await a.locator('.bubble-file', { hasText: /Scan .*\.pdf/ }).last().click();
  await expect(a.getByRole('dialog')).toContainText('2 pages', { timeout: 20_000 });
  await expect.poll(() => count(a, 'dark'), { timeout: 20_000 }).toBeGreaterThan(200);   // le texte photographié est là
  // noir et blanc : le fond gris du papier est devenu blanc
  expect(await a.locator('.viewer-page canvas').first().evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(5, 5, 1, 1).data; return d[0]; })).toBeGreaterThan(235);
});

test('dans un PDF : recherche avec résultat surligné, puis annotation et copie annotée jointe à la conversation', async ({ browser }) => {
  const a = await chatWith(browser);
  await a.getByTestId('chat-attach').setInputFiles({ name: 'cours.pdf', mimeType: 'application/pdf', buffer: pdf2() });
  await sendTray(a);
  const bubble = a.locator('.bubble-file', { hasText: 'cours.pdf' }).last(); await bubble.click();
  const dlg = a.getByRole('dialog'); await expect(dlg).toContainText('Rechercher', { timeout: 20_000 }).catch(() => {});
  const q = dlg.getByRole('searchbox', { name: 'Rechercher dans le document' });
  await expect(q).toBeVisible({ timeout: 20_000 });
  await q.fill('DONNEES');   // sans tenir compte des majuscules
  await expect(dlg.getByRole('status').filter({ hasText: 'sur' })).toHaveText('1 sur 1');
  await expect(dlg.locator('.viewer-hit')).toHaveCount(1);
  const left = await dlg.locator('.viewer-hit').evaluate((e: HTMLElement) => parseFloat(e.style.left));
  expect(left).toBeGreaterThan(55); expect(left).toBeLessThan(80);   // posé sur le mot, pas ailleurs
  await shot(a, 'recherche-pdf');
  await q.fill('page'); await expect(dlg.getByRole('status').filter({ hasText: 'sur' })).toHaveText('1 sur 1');
  await q.fill('zzzz'); await expect(dlg.getByRole('status').filter({ hasText: 'Aucun résultat' })).toBeVisible();
  await q.fill('');

  const page = dlg.locator('#pdf-page-1'); await expect.poll(() => count(a, 'dark'), { timeout: 20_000 }).toBeGreaterThan(50);
  const box = (await page.boundingBox())!;
  const drag = async (y: number) => { await a.mouse.move(box.x + 40, box.y + y); await a.mouse.down(); await a.mouse.move(box.x + 160, box.y + y, { steps: 6 }); await a.mouse.up(); };
  await dlg.getByRole('button', { name: 'Surligner' }).click(); await drag(60);
  await dlg.getByRole('button', { name: 'Stylo' }).click(); await drag(140);
  await dlg.getByRole('button', { name: 'Texte' }).click(); await a.mouse.click(box.x + 60, box.y + 220);
  await a.getByLabel('Texte à écrire sur la page').fill('Important'); await a.keyboard.press('Enter');
  await shot(a, 'annotation-pdf');
  await dlg.getByRole('button', { name: 'Joindre la copie annotée' }).click();
  await expect(dlg).toContainText('Copie annotée ajoutée', { timeout: 30_000 });
  await a.keyboard.press('Escape');
  await expect(a.getByRole('group', { name: /Fichiers à envoyer/ }).locator('strong')).toHaveText('cours (annoté).pdf');
  await sendTray(a);
  await a.locator('.bubble-file', { hasText: 'cours (annoté).pdf' }).last().click();
  await expect(a.getByRole('dialog')).toContainText('1 page', { timeout: 20_000 }).catch(() => {});
  await expect.poll(() => count(a, 'red'), { timeout: 25_000 }).toBeGreaterThan(30);   // le trait de stylo est devenu partie du document
});
