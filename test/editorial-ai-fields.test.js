import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalAiSession } from '../src/integration/local-ai-session.js';

// Proveedor simulado (sin red). `mode` decide qué devuelve la llamada de preparación.
function harness(mode = () => 'ok') {
  const calls = [];
  const copy = (network) => ({ network, title: 'Título ' + network, description: 'Descripción para ' + network, hashtags: ['#Tema'],
    hook: 'Gancho ' + network, cta: 'Comenta', keywords: ['misterio', 'misterio', 7, 'x'.repeat(90)], seoTags: ['caso real'],
    strategy: 'e'.repeat(900), justification: 'Porque el guion lo plantea', inventedViews: 999999 });
  const handle = createLocalAiSession({ fetchImpl: async (url, opt = {}) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'gpt-test' }] }) };
    const body = JSON.parse(opt.body), prompt = body.messages[1].content, batch = prompt.includes('campo copies');
    if (batch) { calls.push(body); if (mode() === 'quota') return { ok: false, status: 429 }; }
    const nets = batch ? ['facebook', 'youtube'] : [];
    const output = JSON.stringify({ summary: 'ok', recommendations: [], uncertainty: ['sin tendencias'], copies: mode() === 'bad' ? [{ network: 'facebook' }] : nets.map(copy) });
    return { ok: true, json: async () => ({ choices: [{ message: { content: output } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
  } });
  const ready = async () => { await handle({ action: 'connect', provider: 'gpt', key: 'test-key-123456' }); await handle({ action: 'test', provider: 'gpt', model: 'gpt-test', confirmed: true }); };
  return { handle, calls, ready };
}
const body = { action: 'prepare', confirmed: true, pieces: [{ id: '1', source: 'Guion de prueba', networks: ['facebook', 'youtube'] }], maxCalls: 2 };

test('la IA entrega gancho, CTA, palabras clave, SEO, estrategia y justificación, acotados y sin campos inventados', async () => {
  const h = harness(); await h.ready();
  const r = await h.handle(body);
  assert.equal(r.results[0].status, 'ready');
  const fb = r.results[0].copies.find((c) => c.network === 'facebook');
  assert.equal(fb.hook, 'Gancho facebook'); assert.equal(fb.cta, 'Comenta');
  assert.deepEqual(fb.keywords, ['misterio']); assert.deepEqual(fb.seoTags, ['caso real']);
  assert.equal(fb.strategy.length, 400); assert.ok(fb.justification);
  assert.ok(!('inventedViews' in fb));
  assert.notEqual(r.results[0].copies[0].title, r.results[0].copies[1].title);
  const prompt = h.calls[0].messages[1].content;
  for (const field of ['hook', 'keywords', 'seoTags', 'cta', 'strategy', 'justification', 'no repitas']) assert.ok(prompt.includes(field), field);
  assert.equal(h.calls[0].max_tokens, 2048);
});
test('regenerar ignora la caché; sin regenerar no gasta otra llamada', async () => {
  const h = harness(); await h.ready();
  await h.handle(body); await h.handle(body);
  assert.equal(h.calls.length, 1);
  const again = await h.handle({ ...body, regenerate: true });
  assert.equal(h.calls.length, 2); assert.equal(again.calls, 1);
});
test('cuota agotada o respuesta inválida: pieza en revisión con código, sin texto inventado', async () => {
  let mode = 'ok';
  const h = harness(() => mode); await h.ready();
  mode = 'quota';
  const quota = await h.handle(body);
  assert.equal(quota.results[0].status, 'needs_review'); assert.equal(quota.results[0].code, 'QUOTA_EXHAUSTED'); assert.equal(quota.results[0].copies, undefined);
  mode = 'bad';
  const bad = await h.handle(body);
  assert.equal(bad.results[0].status, 'needs_review'); assert.equal(bad.results[0].copies, undefined);
});
