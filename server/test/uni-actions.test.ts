// Actions proposées par Uni : détection sans IA, appels de fonction Gemini (faux serveur local : test de LOGIQUE uniquement),
// et surtout les garde-fous : droits, clés inconnues, chaînes nettoyées, jamais d'URL venant du modèle.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { boot, as, type World, type Client } from './helpers.ts';
import { config } from '../src/config.ts';

let w: World; let student: Client, teacher: Client;
let fake: http.Server; let base = '';
let calls: { name: string; args: any }[] = [];

before(async () => {
  w = await boot(); student = await as(w, 'stu1'); teacher = await as(w, 'teacher');
  fake = http.createServer((req, res) => {
    req.on('data', () => {}); req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      const parts: any[] = [{ text: 'Voici.' }, ...calls.map((c) => ({ functionCall: c }))];
      res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } }));
    });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(fake.address() as any).port}`;
});
after(async () => { Object.assign(config.ai, { provider: 'none', apiKey: '', baseUrl: '', dailyQuota: 40 }); fake.close(); await w.close(); });

const noAi = () => Object.assign(config.ai, { provider: 'none' });
const gemini = () => Object.assign(config.ai, { provider: 'gemini', apiKey: 'AIza-test', model: 'gemini-test', fallbackModel: '', baseUrl: base, dailyQuota: 100 });
const ask = (c: Client, question: string) => c.post('/api/assist/ask', { question });

describe('Uni propose des actions SANS IA (règles déterministes)', () => {
  test('« emmène-moi à mon emploi du temps » → bouton vers le planning', async () => {
    noAi();
    const r = await ask(student, 'Emmène-moi à mon emploi du temps');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.message.actions.map((a: any) => [a.type, a.page]), [['navigate', 'planning']]);
    assert.equal(r.json.message.actions[0].anchor, 'planning-actions');
    assert.match(r.json.message.content, /rien ne se fait sans votre clic/);
  });
  test('« montre-moi mes devoirs » → page des devoirs', async () => {
    noAi();
    const r = await ask(student, 'Montre-moi mes devoirs');
    assert.equal(r.json.message.actions[0].page, 'assignments');
  });
  test('une simple question n’ajoute aucune action', async () => {
    noAi();
    const r = await ask(student, 'Quand sont mes prochains examens ?');
    assert.deepEqual(r.json.message.actions ?? [], []);
  });
  test('demande d’attestation → ticket PRÉPARÉ (jamais créé)', async () => {
    noAi();
    const before = (await student.get('/api/support')).json.length;
    const r = await ask(student, 'Fais-moi une demande pour une attestation de scolarité');
    const a = r.json.message.actions.find((x: any) => x.type === 'ticket');
    assert.ok(a); assert.match(a.subject, /attestation/i);
    assert.equal((await student.get('/api/support')).json.length, before, 'aucun ticket ne doit être créé par Uni');
  });
  test('objet perdu → déclaration PRÉPARÉE (jamais publiée)', async () => {
    noAi();
    const before = (await student.get('/api/lost')).json.length;
    const r = await ask(student, "J'ai perdu mon parapluie noir");
    const a = r.json.message.actions.find((x: any) => x.type === 'lost');
    assert.ok(a); assert.equal(a.kind, 'lost');
    assert.equal((await student.get('/api/lost')).json.length, before, 'aucune déclaration ne doit être publiée par Uni');
  });
  test('droits : un enseignant n’est pas emmené vers la carte étudiante', async () => {
    noAi();
    const r = await ask(teacher, 'Emmène-moi à ma carte étudiante');
    assert.deepEqual(r.json.message.actions ?? [], []);
  });
  test('l’action est conservée dans la conversation (relecture)', async () => {
    noAi();
    const r = await ask(student, 'Emmène-moi aux événements');
    const c = await student.get(`/api/assist/conversations/${r.json.conversation_id}`);
    const last = c.json.messages[c.json.messages.length - 1];
    assert.equal(last.actions[0].page, 'events');
  });
});

describe('Appels de fonction Gemini (faux serveur) : validation côté serveur', () => {
  test('go_to : page valide acceptée ; page non autorisée à ce rôle et clé inconnue ignorées', async () => {
    gemini();
    calls = [{ name: 'go_to', args: { page: 'campus' } }, { name: 'go_to', args: { page: 'card' } }, { name: 'go_to', args: { page: 'admin' } }];
    const r = await ask(teacher, 'Parle-moi du campus');
    assert.deepEqual(r.json.message.actions.map((a: any) => a.page), ['campus']);
    // le même appel est accepté pour un étudiant : c'est bien le DROIT qui décide, pas la page
    calls = [{ name: 'go_to', args: { page: 'card' } }];
    const s = await ask(student, 'Parle-moi du campus');
    assert.deepEqual(s.json.message.actions.map((a: any) => a.page), ['card']);
  });
  test('« URL » fournie par le modèle et fonction inconnue : ignorées', async () => {
    gemini();
    calls = [{ name: 'go_to', args: { page: 'https://evil.example/x' } }, { name: 'delete_everything', args: {} }, { name: 'go_to', args: { page: 'campus', anchor: 'javascript:alert(1)' } }];
    const r = await ask(teacher, 'Parle-moi du campus');
    assert.deepEqual(r.json.message.actions.map((a: any) => a.page), ['campus']);
    assert.ok(!JSON.stringify(r.json.message.actions).includes('evil') && !JSON.stringify(r.json.message.actions).includes('javascript'));
  });
  test('prepare_ticket : texte nettoyé et tronqué ; objet trop court refusé', async () => {
    gemini();
    calls = [{ name: 'prepare_ticket', args: { subject: 'Relevé\u0000 de notes', description: 'x'.repeat(5000) } }, { name: 'prepare_ticket', args: { subject: 'a', description: 'b' } }];
    const r = await ask(student, 'Bonjour');
    const t = r.json.message.actions.filter((a: any) => a.type === 'ticket');
    assert.equal(t.length, 1); assert.equal(t[0].subject, 'Relevé de notes'); assert.equal(t[0].description.length, 1000);
  });
  test('prepare_lost_item : genre invalide refusé', async () => {
    gemini();
    calls = [{ name: 'prepare_lost_item', args: { kind: 'stolen', title: 'Sac' } }, { name: 'prepare_lost_item', args: { kind: 'found', title: 'Clé USB', location: 'Bibliothèque' } }];
    const r = await ask(student, 'Bonjour');
    assert.deepEqual(r.json.message.actions.map((a: any) => [a.type, a.kind]), [['lost', 'found']]);
  });
  test('au plus 3 actions, sans doublon avec les règles', async () => {
    gemini();
    calls = ['planning', 'learn', 'chat', 'campus', 'events'].map((page) => ({ name: 'go_to', args: { page } }));
    const r = await ask(student, 'Emmène-moi à mon emploi du temps');
    assert.equal(r.json.message.actions.length, 3);
    assert.equal(new Set(r.json.message.actions.map((a: any) => a.page)).size, 3);
  });
});
