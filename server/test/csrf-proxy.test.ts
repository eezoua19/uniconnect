// Garde CSRF derrière un proxy/tunnel : l'origine du navigateur doit être acceptée si elle correspond à l'adresse transmise par le proxy,
// et toute autre origine refusée. (Cas réel : démo publiée par un tunnel HTTPS dont le Host interne est « localhost ».)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.ts';
import { csrfGuard } from '../src/lib/csrf.ts';

function run(headers: Record<string, string>, opts: { host: string; protocol: string; trust: number }) {
  const saved = config.trustProxy; config.trustProxy = opts.trust;
  let status = 200; let nexted = false;
  const req: any = { method: 'POST', protocol: opts.protocol, host: opts.host, get: (h: string) => (h.toLowerCase() === 'host' ? 'localhost:4200' : headers[h.toLowerCase()]) };
  const res: any = { status(c: number) { status = c; return this; }, json() { return this; } };
  try { csrfGuard(req, res, () => { nexted = true; }); } finally { config.trustProxy = saved; }
  return { status, nexted };
}

test('derrière un proxy de confiance : l’origine du tunnel est acceptée, une autre refusée', () => {
  const ok = run({ origin: 'https://abc.app.lhr.life' }, { host: 'abc.app.lhr.life', protocol: 'https', trust: 1 });
  assert.equal(ok.nexted, true);
  const bad = run({ origin: 'https://evil.example' }, { host: 'abc.app.lhr.life', protocol: 'https', trust: 1 });
  assert.equal(bad.status, 403); assert.equal(bad.nexted, false);
  assert.equal(run({ origin: 'https://abc.app.lhr.life', 'sec-fetch-site': 'cross-site' }, { host: 'abc.app.lhr.life', protocol: 'https', trust: 1 }).status, 403);
});
test('sans proxy de confiance : un Host annoncé par le proxy ne suffit pas (seul le Host direct compte)', () => {
  const r = run({ origin: 'https://abc.app.lhr.life' }, { host: 'abc.app.lhr.life', protocol: 'https', trust: 0 });
  assert.equal(r.status, 403);
});
