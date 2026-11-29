// Logo personnalisable : réservé au Super Administrateur (avec mot de passe récent), validation stricte des images, diffusion partout.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { boot, as, db, type World, type Client } from './helpers.ts';

let w: World; let sup: Client, sup2: Client, admin: Client, stu: Client;

/** PNG valide (RGBA, couleur unie) de w×w pixels. */
function png(size: number, rgba: [number, number, number, number], pad = 0) {
  const row = Buffer.alloc(1 + size * 4); for (let x = 0; x < size; x++) row.set(rgba, 1 + x * 4);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const chunk = (type: string, data: Buffer) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])) >>> 0); return Buffer.concat([len, t, data, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const extra = pad ? chunk('tEXt', Buffer.alloc(pad, 0x61)) : Buffer.alloc(0);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), extra, chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const b64 = (b: Buffer) => b.toString('base64');
const good = () => ({ any512: b64(png(512, [20, 132, 122, 255])), any192: b64(png(192, [20, 132, 122, 255])), maskable512: b64(png(512, [200, 30, 30, 255])) });
const fetchRaw = (path: string, headers: Record<string, string> = {}) => fetch(w.base + path, { headers });

before(async () => {
  w = await boot(); sup = await as(w, 'super', true); sup2 = await as(w, 'super2', true); admin = await as(w, 'admin', true); stu = await as(w, 'stu1');
});
after(() => w.close());

describe('accès', () => {
  test('l’état du logo est public ; au départ, pas de logo personnalisé', async () => {
    const r = await w.client().get('/api/brand');
    assert.equal(r.status, 200); assert.deepEqual(r.json, { custom: false, version: null });
  });
  test('personne d’autre que le Super Administrateur ne peut changer ni réinitialiser le logo', async () => {
    assert.equal((await w.client().put('/api/brand/logo', good())).status, 401);
    assert.equal((await stu.put('/api/brand/logo', good())).status, 403);
    assert.equal((await admin.put('/api/brand/logo', good())).status, 403, 'même un administrateur');
    assert.equal((await admin.del('/api/brand/logo')).status, 403);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'brand_%'").n, 0);
  });
  test('le Super Administrateur doit avoir confirmé son mot de passe récemment (428)', async () => {
    db.run('UPDATE sessions SET reauth_at = NULL WHERE user_id = ?', w.ids.super2);
    const r = await sup2.put('/api/brand/logo', good());
    assert.equal(r.status, 428); assert.equal(r.json.error.code, 'reauth_required');
    assert.equal((await sup2.del('/api/brand/logo')).status, 428);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'brand_%'").n, 0);
  });
});

describe('validation des images (le serveur ne fait confiance à rien)', () => {
  const bad = async (patch: Record<string, string>, expect: RegExp | number = 422) => {
    const r = await sup.put('/api/brand/logo', { ...good(), ...patch });
    assert.equal(r.status, typeof expect === 'number' ? expect : 422, JSON.stringify(r.json));
    assert.equal(db.get("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'brand_%'").n, 0, 'rien n’est enregistré');
    return r;
  };
  test('mauvaises dimensions', async () => { await bad({ any512: b64(png(256, [0, 0, 0, 255])) }); await bad({ any192: b64(png(512, [0, 0, 0, 255])) }); });
  test('pas un PNG : SVG, JPEG, HTML, texte', async () => {
    await bad({ any512: b64(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')) });
    await bad({ any512: b64(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500)])) });
    await bad({ maskable512: b64(Buffer.from('<html><body onload=alert(1)>'.padEnd(200, ' '))) });
    await bad({ any192: b64(Buffer.from('hello')) });
  });
  test('encodage invalide, champ manquant, trop lourd', async () => {
    await bad({ any512: 'ceci n est pas du base64 !!' });
    const r = await sup.put('/api/brand/logo', { any512: good().any512 }); assert.equal(r.status, 422);
    await bad({ any512: b64(png(512, [20, 132, 122, 255], 260_000)) });          // > 250 ko
  });
  test('PNG tronqué (sans IEND) refusé', async () => {
    const p = png(192, [1, 2, 3, 255]); await bad({ any192: b64(p.subarray(0, p.length - 12)) });
  });
});

describe('diffusion partout', () => {
  let version = '';
  test('un logo valide est enregistré, la version change, l’action est auditée', async () => {
    const g = good();
    const r = await sup.put('/api/brand/logo', g);
    assert.equal(r.status, 200); assert.equal(r.json.custom, true); version = r.json.version; assert.match(version, /^[0-9a-f]{12}$/);
    assert.deepEqual((await w.client().get('/api/brand')).json, { custom: true, version });
    const a = db.get("SELECT severity, actor_id FROM audit_logs WHERE action = 'brand.logo_changed' ORDER BY id DESC LIMIT 1");
    assert.equal(a.severity, 'warning'); assert.equal(a.actor_id, w.ids.super);
  });
  test('les adresses /icons/*.png servent le nouveau logo, SANS connexion, en image/png uniquement', async () => {
    const g = good();
    const cases: [string, string][] = [['/icons/icon-192.png', g.any192], ['/icons/icon-512.png', g.any512], ['/icons/maskable-512.png', g.maskable512], ['/icons/apple-touch-icon.png', g.maskable512]];
    for (const [path, expected] of cases) {
      const r = await fetchRaw(path);
      assert.equal(r.status, 200, path); assert.equal(r.headers.get('content-type'), 'image/png'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(r.headers.get('cache-control'), 'no-cache', 'toujours revalidé : le changement est immédiat');
      assert.ok(Buffer.from(await r.arrayBuffer()).equals(Buffer.from(expected, 'base64')), `${path} : octets du nouveau logo`);
    }
  });
  test('revalidation : 304 tant que rien ne change', async () => {
    const first = await fetchRaw('/icons/icon-192.png'); const etag = first.headers.get('etag')!;
    assert.ok(etag.includes(version));
    assert.equal((await fetchRaw('/icons/icon-192.png', { 'if-none-match': etag })).status, 304);
  });
  test('un second logo remplace le premier (nouvelle version, nouveaux octets)', async () => {
    const g2 = { any512: b64(png(512, [9, 9, 9, 255])), any192: b64(png(192, [9, 9, 9, 255])), maskable512: b64(png(512, [8, 8, 8, 255])) };
    const r = await sup.put('/api/brand/logo', g2);
    assert.notEqual(r.json.version, version); version = r.json.version;
    assert.ok(Buffer.from(await (await fetchRaw('/icons/icon-192.png')).arrayBuffer()).equals(Buffer.from(g2.any192, 'base64')));
  });
  test('réinitialisation : le logo d’origine revient, tracé dans le journal', async () => {
    assert.equal((await sup.del('/api/brand/logo')).status, 200);
    assert.deepEqual((await w.client().get('/api/brand')).json, { custom: false, version: null });
    const r = await fetchRaw('/icons/icon-192.png');
    assert.notEqual(r.headers.get('etag'), `"${version}-any192"`, 'le logo personnalisé n’est plus servi');
    assert.ok(db.get("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'brand.logo_reset'").n >= 1);
  });
});
