import { test, expect, type Browser, type Page } from '@playwright/test';
import { zipSync, strToU8 } from 'fflate';
import { ACCOUNTS, BASE, apiLogin, db, trackErrors } from './helpers';

/**
 * Dépôt d'un emploi du temps par le secrétariat : PDF, image ou Excel → brouillon relu → publié pour le groupe.
 * Les fichiers sont fabriqués ici d'après le modèle de l'université (noms fictifs), avec les vraies matières du groupe de démonstration.
 */
test.use({ viewport: { width: 1280, height: 900 } });
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

const student = db<any>("SELECT u.group_id, g.name AS gname, p.code AS pcode, l.code AS lcode FROM users u JOIN class_groups g ON g.id = u.group_id JOIN programs p ON p.id = g.program_id JOIN levels l ON l.id = g.level_id WHERE u.email = ?", ACCOUNTS.student)[0];
const subjects = db<any>('SELECT name FROM subjects WHERE program_id = (SELECT program_id FROM class_groups WHERE id = ?) AND level_id = (SELECT level_id FROM class_groups WHERE id = ?) ORDER BY id LIMIT 4', student.group_id, student.group_id).map((s) => s.name as string);
const teacher = db<any>("SELECT u.first_name, u.last_name FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.code = 'teacher' AND u.status = 'active' ORDER BY u.id LIMIT 1")[0];

const group = /^[LM]\d$/.test(student.lcode) ? `${student.lcode[0]} ${student.lcode[1]} ${student.pcode}` : '';
const MON = (weeks: number) => { const d = new Date(Date.UTC(2031, 2, 10 + 7 * weeks)); return d; };   // lundi 10 mars 2031 (+ semaines)
const iso = (d: Date) => d.toISOString().slice(0, 10);
const EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fr = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}-${EN[d.getUTCMonth()]}-${String(d.getUTCFullYear()).slice(2)}`;
const plus = (d: Date, n: number) => new Date(d.getTime() + n * 86400_000);

// ── modèle de l'université, dessiné en HTML (positions exactes → PDF avec couche de texte, ou capture d'écran pour la lecture d'image) ──
const ROWS = ['8h00-8h30', '8h30-9h00', '9h00-9h30', '9h30-9h50', 'Pause', '10h20-11h00', '11h00-11h30', '11h30-12h10', 'P', '14h00-14h30', '14h30-15h00', '15h00-15h30', '15h30-16h00', '16h00-16h30', '16h30-17h00'];
type Cell = { day: number; from: number; to: number; lines: string[]; color: string; red?: boolean };
function modelHtml(monday: Date): { html: string; cells: Cell[] } {
  const [s1, s2, s3] = subjects;
  const tname = `Pr ${teacher.last_name.toUpperCase()} ${teacher.first_name[0]}.`;
  const cells: Cell[] = [
    { day: 0, from: 0, to: 3, lines: [s1, tname], color: '#F6CFB2' }, { day: 0, from: 5, to: 7, lines: [s1, `${tname} FIN`], color: '#F6CFB2' },
    { day: 1, from: 0, to: 3, lines: [`Examen : ${s2}`], color: '#fff', red: true }, { day: 1, from: 5, to: 7, lines: [s3, tname], color: '#9FC5E8' },
    { day: 2, from: 9, to: 14, lines: ['Devoirs et Travaux de groupe'], color: '#8FA8D8' },
    { day: 3, from: 0, to: 3, lines: [s2, tname], color: '#F6CFB2' },
  ];
  const H = 30, TOP = 90, X0 = 90, W = 150;
  const box = (x: number, y: number, w: number, h: number, css: string, inner: string) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;box-sizing:border-box;${css}">${inner}</div>`;
  let h = box(10, 8, 160, 26, 'font:bold 17px Arial', group) + box(260, 8, 520, 26, 'font:bold 17px Arial', `Semaine du ${fr(monday)} au ${fr(plus(monday, 5))}`);
  ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'].forEach((d, i) => {
    h += box(X0 + i * W, 40, W, 24, 'border:1px solid #000;background:#d9d9d9;font:bold 15px Arial;text-align:center;line-height:24px', d);
    h += box(X0 + i * W, 64, W, 22, 'border:1px solid #000;font:bold 13px Arial;text-align:center;line-height:22px', fr(plus(monday, i)));
  });
  ROWS.forEach((r, i) => {
    const y = TOP + i * H, pause = r === 'Pause' || r === 'P';
    if (r !== 'P') h += box(10, y, 80, H, 'border:1px solid #000;font:bold 12px Arial;text-align:center;line-height:30px;background:#ccff33', r === 'Pause' ? '9h50-10h20' : r);
    if (pause) h += box(X0, y, W * 6, H, 'border:1px solid #000;background:#FFFF00;font:bold 14px Arial;text-align:center;line-height:30px;letter-spacing:6px', r === 'Pause' ? 'Pause' : 'P A U S E');
  });
  for (const c of cells) h += box(X0 + c.day * W, TOP + c.from * H, W, (c.to - c.from + 1) * H, `border:1px solid #000;background:${c.color};color:${c.red ? '#d00' : '#000'};font:bold 13px Arial;text-align:center;display:flex;flex-direction:column;justify-content:center;padding:2px`, c.lines.map((l) => `<div>${l}</div>`).join(''));
  return { html: `<html><body style="margin:0;background:#fff"><div id="t" style="position:relative;width:${X0 + W * 6 + 10}px;height:${TOP + ROWS.length * H + 10}px">${h}</div></body></html>`, cells };
}

async function fileFor(browser: Browser, kind: 'pdf' | 'png', monday: Date) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 600 } });
  await page.setContent(modelHtml(monday).html);
  const buffer = kind === 'pdf' ? await page.pdf({ width: '1100px', height: '600px', printBackground: true }) : await page.locator('#t').screenshot();
  await page.close();
  return { name: `emploi-du-temps.${kind}`, mimeType: kind === 'pdf' ? 'application/pdf' : 'image/png', buffer };
}

/** Classeur Excel minimal (chaînes partagées + cellules fusionnées), comme l'exporterait Excel. */
function xlsxFor(monday: Date) {
  const strings: string[] = []; const si = (t: string) => { let i = strings.indexOf(t); if (i < 0) { strings.push(t); i = strings.length - 1; } return i; };
  const c = (ref: string, t: string) => `<c r="${ref}" t="s"><v>${si(t)}</v></c>`;
  const days = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
  const L = (n: number) => String.fromCharCode(66 + n);   // B…
  const rowsXml: string[] = [`<row r="1">${c('B1', group)}${c('D1', `Semaine du ${fr(monday)} au ${fr(plus(monday, 5))}`)}</row>`,
    `<row r="2">${days.map((d, i) => c(`${L(i + 1)}2`, d)).join('')}</row>`,
    ...ROWS.filter((r) => r !== 'P').map((r, i) => `<row r="${3 + i}">${c(`B${3 + i}`, r === 'Pause' ? '9h50-10h20' : r)}${r === 'Pause' ? c(`C${3 + i}`, 'Pause') : ''}</row>`)];
  // rangées : 3…  (index ROWS sans la ligne de midi) ; Lundi 8h00-9h50 = lignes 3-6, Lundi 10h20-12h10 = lignes 8-10
  const put = (ref: string, text: string) => { const r = Number(ref.replace(/\D/g, '')); const idx = rowsXml.findIndex((x) => x.startsWith(`<row r="${r}">`)); const cell = c(ref, text); if (idx >= 0) rowsXml[idx] = rowsXml[idx].replace('</row>', `${cell}</row>`); };
  put('C3', `${subjects[0]}\nPr ${teacher.last_name.toUpperCase()} ${teacher.first_name[0]}.`); put('C8', `${subjects[0]}\nPr ${teacher.last_name.toUpperCase()} ${teacher.first_name[0]}.`);
  put('D3', `Examen : ${subjects[1]}`);
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="3"/><col min="2" max="2" width="14"/><col min="3" max="8" width="24"/></cols><sheetData>${rowsXml.join('')}</sheetData><mergeCells count="3"><mergeCell ref="C3:C6"/><mergeCell ref="C8:C10"/><mergeCell ref="D3:D6"/></mergeCells></worksheet>`;
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const z = zipSync({
    'xl/workbook.xml': strToU8(`<?xml version="1.0"?><workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Semaine" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8(`<?xml version="1.0"?><sst ${NS}>${strings.map((t) => `<si><t xml:space="preserve">${t.replace(/&/g, '&amp;')}</t></si>`).join('')}</sst>`),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  });
  return { name: 'emploi-du-temps.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(z) };
}

async function openDeposit(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await apiLogin(page, ACCOUNTS.secretary);
  await page.goto('/planning');
  await page.getByRole('button', { name: 'Déposer un fichier' }).click();
  const dialog = page.getByRole('dialog', { name: /Déposer un emploi du temps/ });
  await dialog.locator('input[type=file]').setInputFiles(file);
  const logs: string[] = []; page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text().slice(0, 200)); }); page.on('requestfailed', (r) => logs.push(`échec réseau ${r.url()}`));
  try { await expect(dialog.getByRole('table', { name: 'Créneaux lus dans le fichier' })).toBeVisible({ timeout: 150_000 }); }
  catch (e) { throw new Error(`Aucun tableau lu. Fenêtre : « ${(await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 400)} » ; console : ${logs.slice(0, 6).join(' | ')}`); }
  return dialog;
}
/** `ocr` : la lecture d'une image dépend des polices de la machine : on exige une lecture utile (au moins 3 créneaux), pas un résultat exact. */
async function finish(page: Page, dialog: ReturnType<Page['getByRole']>, monday: Date, expectRows: number, ocr = false) {
  if (ocr) {
    await dialog.getByLabel('Groupe concerné').selectOption(String(student.group_id));
    await dialog.getByLabel(/Lundi de la semaine/).fill(iso(monday));
    expect(await dialog.getByRole('row').count(), 'créneaux lus dans l’image').toBeGreaterThanOrEqual(4);
  } else {
    await expect(dialog.getByLabel('Groupe concerné')).toHaveValue(String(student.group_id));
    await expect(dialog.getByLabel(/Lundi de la semaine/)).toHaveValue(iso(monday));
    await expect(dialog.getByRole('row')).toHaveCount(expectRows + 1);
  }
  const missing = dialog.getByRole('button', { name: 'Créer les matières manquantes' });
  if (await missing.isVisible()) await missing.click();
  await dialog.getByLabel(/Salle par défaut/).selectOption({ index: 1 });
  const dt = dialog.getByLabel(/Enseignant par défaut/);
  if (await dt.isVisible()) await dt.selectOption({ index: 1 });
  await shot(page, 'depot-brouillon');
  await dialog.getByRole('button', { name: 'Vérifier', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Résultat de la vérification' })).toContainText('Aucun conflit', { timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Publier pour les étudiants' }).click();
  await expect(page.getByText(/Emploi du temps publié/)).toBeVisible();
}
async function studentSees(browser: Browser, monday: Date, ...texts: string[]) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await apiLogin(p, ACCOUNTS.student);
  await p.goto(`/planning?date=${iso(monday)}`);
  await p.getByRole('button', { name: 'Semaine', exact: true }).click();
  for (const t of texts) await expect(p.locator('.tt-ev', { hasText: t }).first()).toBeVisible();
  await shot(p, 'depot-vue-etudiant');
  await ctx.close();
}

test.describe.serial('Dépôt d’un emploi du temps : PDF, image, Excel', () => {
  test('PDF : lu, relu, vérifié, publié, et l’étudiant du groupe le voit', async ({ page, browser }) => {
    test.slow();
    const errors = trackErrors(page);
    const monday = MON(0);
    const dialog = await openDeposit(page, await fileFor(browser, 'pdf', monday));
    // six créneaux dans le modèle ; « Devoirs et Travaux de groupe » n'est pas une matière du groupe : il faut la créer
    await expect(dialog.locator('.alert.warning')).toContainText('Devoirs et Travaux de groupe');
    await expect(dialog.getByLabel(`Début : Lundi 08:00, ${subjects[0]}`)).toHaveValue('08:00');
    await expect(dialog.getByLabel(`Fin : Lundi 08:00, ${subjects[0]}`)).toHaveValue('09:50');
    await expect(dialog.getByLabel(`Fin : Lundi 10:20, ${subjects[0]}`)).toHaveValue('12:10');
    await expect(dialog.getByLabel(`Début : Mercredi 14:00, Devoirs et Travaux de groupe`)).toHaveValue('14:00');
    await finish(page, dialog, monday, 6);
    expect(db<any>("SELECT COUNT(*) AS n FROM timetable_entries WHERE group_id = ? AND starts_at LIKE ? AND status = 'scheduled'", student.group_id, `${iso(monday).slice(0, 7)}%`)[0].n).toBe(6);
    await studentSees(browser, monday, subjects[0], 'Devoirs et Travaux de groupe');
    expect(errors).toEqual([]);
  });

  test('un fichier corrigé remplace la semaine déjà publiée : l’ancien créneau est annulé, les autres restent', async ({ page, browser }) => {
    test.slow();
    const monday = MON(0);
    const cancelledNow = () => db<any>("SELECT note FROM timetable_entries WHERE group_id = ? AND status = 'cancelled' AND starts_at >= ? AND starts_at < ?", student.group_id, iso(monday), iso(plus(monday, 7))).length;
    const before = cancelledNow();
    const dialog = await openDeposit(page, await fileFor(browser, 'pdf', monday));
    await dialog.getByLabel(`Fin : Lundi 08:00, ${subjects[0]}`).fill('09:00');   // correction du secrétariat
    await dialog.getByLabel(/Salle par défaut/).selectOption({ index: 1 });
    const dt = dialog.getByLabel(/Enseignant par défaut/); if (await dt.isVisible()) await dt.selectOption({ index: 1 });
    await dialog.getByRole('button', { name: 'Vérifier', exact: true }).click();
    const res = dialog.getByRole('region', { name: 'Résultat de la vérification' });
    await expect(res).toContainText('Aucun conflit'); await expect(res).toContainText('1 ancien créneau annulé'); await expect(res).toContainText('5 déjà publiés');
    await dialog.getByRole('button', { name: 'Publier pour les étudiants' }).click();
    await expect(page.getByText(/1 remplacé/)).toBeVisible();
    expect(cancelledNow()).toBe(before + 1);
    expect(db<any>("SELECT note FROM timetable_entries WHERE group_id = ? AND status = 'cancelled' AND starts_at >= ? AND starts_at < ? ORDER BY id DESC LIMIT 1", student.group_id, iso(monday), iso(plus(monday, 7)))[0].note).toBe('Remplacé par un nouvel emploi du temps');
  });

  test('image (capture d’écran) : le texte est lu dans le navigateur, relecture obligatoire, publication', async ({ page, browser }) => {
    test.skip(!!process.env.CI, 'Lecture d’une image : dépend du processeur et des polices de la machine ; vérifiée en local (le lecteur de tableau a ses propres tests unitaires)');
    test.slow(); test.setTimeout(300_000);
    const errors = trackErrors(page);
    const monday = MON(1);
    const dialog = await openDeposit(page, await fileFor(browser, 'png', monday));
    await expect(dialog.getByText(/lu à partir d’une image/)).toBeVisible();
    await finish(page, dialog, monday, 6, true);
    await studentSees(browser, monday, '');
    expect(errors).toEqual([]);
  });

  test('Excel : cellules fusionnées lues avec leurs heures exactes', async ({ page, browser }) => {
    test.slow();
    const monday = MON(2);
    const dialog = await openDeposit(page, xlsxFor(monday));
    await expect(dialog.getByLabel(`Début : Lundi 08:00, ${subjects[0]}`)).toHaveValue('08:00');
    await expect(dialog.getByLabel(`Fin : Lundi 08:00, ${subjects[0]}`)).toHaveValue('09:50');
    await expect(dialog.getByLabel(`Début : Lundi 10:20, ${subjects[0]}`)).toHaveValue('10:20');
    await expect(dialog.getByLabel(`Fin : Lundi 10:20, ${subjects[0]}`)).toHaveValue('12:10');
    await finish(page, dialog, monday, 3);
    await studentSees(browser, monday, subjects[0]);
  });

  test('formats refusés clairement, document sans tableau signalé, aucun créneau écrit sans confirmation', async ({ page }) => {
    await apiLogin(page, ACCOUNTS.secretary);
    await page.goto('/planning');
    await page.getByRole('button', { name: 'Déposer un fichier' }).click();
    const dialog = page.getByRole('dialog', { name: /Déposer un emploi du temps/ });
    const before = db<any>('SELECT COUNT(*) AS n FROM timetable_entries')[0].n;
    await dialog.locator('input[type=file]').setInputFiles({ name: 'ancien.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('x') });
    await expect(dialog.getByRole('alert')).toContainText('format ancien');
    await dialog.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('bonjour') });
    await expect(dialog.getByRole('alert')).toContainText('Format non pris en charge');
    const blank = await page.context().newPage(); await blank.setContent('<h1 style="font:40px Arial">Bonjour tout le monde</h1><p style="font:30px Arial">Aucun tableau ici.</p>');
    const png = await blank.screenshot(); await blank.close();
    await dialog.locator('input[type=file]').setInputFiles({ name: 'texte.png', mimeType: 'image/png', buffer: png });
    await expect(dialog.getByRole('alert')).toContainText(/jours de la semaine|Aucun/, { timeout: 120_000 });
    await expect(dialog.getByRole('button', { name: 'Publier pour les étudiants' })).toHaveCount(0);
    expect(db<any>('SELECT COUNT(*) AS n FROM timetable_entries')[0].n).toBe(before);
  });
});
