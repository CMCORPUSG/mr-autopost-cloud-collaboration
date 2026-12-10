import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalAiSession } from '../src/integration/local-ai-session.js';
import { rankProviders } from '../src/ai/provider-selector.js';
import { modelProfile } from '../src/ai/model-capabilities.js';

// ---------- IA: caché por marca, presupuesto, imágenes y selector ----------
function ai({ fail = () => null } = {}) {
  const calls = [];
  const handle = createLocalAiSession({ fetchImpl: async (url, opt = {}) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'gpt-4o-mini' }] }) };
    const body = JSON.parse(opt.body), content = body.messages[1].content;
    const prompt = Array.isArray(content) ? content[0].text : content;
    if (prompt.includes('campo copies')) { calls.push(content); const f = fail(calls.length); if (f === 'network') throw new Error('socket'); }
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ summary: 'ok', copies: [{ network: 'youtube', title: 'T' + calls.length, description: 'D', hashtags: ['#a'], category: 'Misterio' }] }) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }) };
  } });
  const ready = async () => { await handle({ action: 'connect', provider: 'gpt', key: 'test-key-123456' }); await handle({ action: 'test', provider: 'gpt', model: 'gpt-4o-mini', confirmed: true }); };
  const prepare = (over = {}, piece = {}) => handle({ action: 'prepare', confirmed: true, channelId: 'marca-a', batchId: 'batch-0001', budget: { maxCalls: 10, maxUsd: 1 }, pieces: [{ id: '1', source: 'guion', networks: ['youtube'], ...piece }], maxCalls: 2, ...over });
  return { calls, ready, prepare };
}
test('caché aislada por marca y contexto: otra marca no recibe textos ajenos', async () => {
  const a = ai(); await a.ready();
  await a.prepare(); await a.prepare(); assert.equal(a.calls.length, 1);
  await a.prepare({ channelId: 'marca-b' }); assert.equal(a.calls.length, 2);
  await a.prepare({}, { source: 'otro guion' }); assert.equal(a.calls.length, 3);
});
test('imágenes sin texto: se envían al proveedor y el resultado declara cuántas se analizaron', async () => {
  const a = ai(); await a.ready();
  const r = await a.prepare({}, { source: '', images: [{ mime: 'image/jpeg', data: 'QUJD' }, { mime: 'image/jpeg', data: 'REVG' }] });
  assert.equal(r.results[0].visualFrames, 2); assert.equal(r.results[0].copies[0].category, 'Misterio');
  assert.deepEqual(a.calls[0].map((p) => p.type), ['text', 'image_url', 'image_url']);
  assert.match(a.calls[0][0].text, /no identifiques personas/);
  await assert.rejects(a.prepare({}, { source: '', images: [] }), { code: 'INVALID_AI_BATCH' });
  await assert.rejects(a.prepare({}, { images: [{ mime: 'video/mp4', data: 'QUJD' }] }), { code: 'INVALID_AI_BATCH' });
});
test('presupuesto acumulado entre solicitudes del mismo lote: se detiene sin gastar más', async () => {
  const a = ai(); await a.ready();
  await a.prepare({ budget: { maxCalls: 1, maxUsd: 1 } });
  const second = await a.prepare({ budget: { maxCalls: 1, maxUsd: 1 }, regenerate: true });
  assert.equal(second.results[0].code, 'BUDGET_EXHAUSTED'); assert.equal(a.calls.length, 1); assert.equal(second.ledger.calls, 1);
  const money = await a.prepare({ batchId: 'batch-0002', budget: { maxCalls: 5, maxUsd: 0 } }, { source: 'nuevo' });
  assert.equal(money.results[0].code, 'BUDGET_EXHAUSTED'); assert.equal(a.calls.length, 1);
  await assert.rejects(a.prepare({ budget: { maxCalls: 0, maxUsd: 1 } }), { code: 'INVALID_AI_BUDGET' });
});
test('una llamada incierta detiene todo el lote, también las solicitudes siguientes', async () => {
  const a = ai({ fail: () => 'network' }); await a.ready();
  const first = await a.prepare();
  assert.equal(first.ledger.halted, true);
  const next = await a.prepare({}, { id: '2', source: 'segunda pieza' });
  assert.equal(next.results[0].code, 'PREVIOUS_INFERENCE_UNCERTAIN'); assert.equal(a.calls.length, 1);
});
test('selector: capacidad del modelo exacto; precio desconocido nunca vale cero; fallos observados primero', () => {
  const all = [{ provider: 'claude', model: 'claude-3-5-sonnet-latest' }, { provider: 'gpt', model: 'gpt-4o-mini' }, { provider: 'gemini', model: 'gemini-2.5-flash' }, { provider: 'gpt', model: 'modelo-desconocido' }];
  const text = rankProviders(all, { chars: 1000 });
  assert.equal(text[0].model, 'gpt-4o-mini');
  assert.equal(text.at(-1).model, 'modelo-desconocido'); assert.ok(text.at(-1).estimatedUsd > 0.1); assert.match(text.at(-1).reason, /precio desconocido/);
  assert.ok(!rankProviders(all, { images: 3 }).some((r) => r.model === 'modelo-desconocido'), 'sin visión comprobada no recibe imágenes');
  assert.deepEqual(rankProviders([{ provider: 'gpt', model: 'text-only-x' }], { images: 1 }), []);
  assert.equal(rankProviders(all.slice(1, 3), { stats: new Map([['gpt', { ok: 0, fail: 3, ms: 0 }]]) })[0].provider, 'gemini');
  assert.equal(modelProfile('claude', 'claude-3-5-sonnet-latest').audio, false);
});

// ---------- Audio y persistencia ----------
const wav = (seconds) => { const n = seconds * 32000, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); return b.toString('base64'); };
function speech({ models = [{ id: 'gpt-4o-mini' }, { id: 'whisper-1' }], vault = null, reply = () => ({ ok: true, json: async () => ({ text: 'Narración del caso' }) }) } = {}) {
  const seen = [];
  const handle = createLocalAiSession({ vault, fetchImpl: async (url, opt = {}) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: models }) };
    if (url.endsWith('/audio/transcriptions')) { seen.push(opt.body); return reply(); }
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ summary: 'ok' }) } }], usage: {} }) };
  } });
  const send = (over = {}) => handle({ action: 'transcribe', channelId: 'marca-a', confirmed: true, batchId: 'batch-0001', budget: { maxCalls: 5, maxUsd: 1 }, audio: wav(60), ...over });
  return { handle, seen, send };
}
const memoryVault = () => { const m = new Map(); return { get: (k) => structuredClone(m.get(k) ?? null), set: (k, v) => m.set(k, structuredClone(v)), remove: (k) => m.delete(k), m }; };

test('transcripción por la API oficial: WAV en memoria, costo por minuto, sin repetir al regenerar', async () => {
  const a = speech(); await a.handle({ action: 'connect', provider: 'gpt', key: 'test-key-123456' });
  const r = await a.send();
  assert.equal(r.status, 'ready'); assert.equal(r.text, 'Narración del caso'); assert.equal(r.model, 'whisper-1');
  assert.equal(r.ledger.audioSeconds, 60); assert.ok(Math.abs(r.ledger.estimatedUsd - 0.006) < 1e-4);
  assert.ok(a.seen[0] instanceof FormData);
  await a.send(); assert.equal(a.seen.length, 1);
  await assert.rejects(a.send({ audio: Buffer.alloc(200).toString('base64') }), { code: 'INVALID_AI_BATCH' });
  await assert.rejects(a.send({ confirmed: false }), { code: 'INVALID_AI_BATCH' });
});
test('sin proveedor de audio, sin presupuesto o con cuota agotada no se inventa transcripción', async () => {
  const none = speech({ models: [{ id: 'gpt-4o-mini' }] }); await none.handle({ action: 'connect', provider: 'gpt', key: 'test-key-123456' });
  assert.equal((await none.send()).code, 'NO_AUDIO_PROVIDER');
  const poor = speech(); await poor.handle({ action: 'connect', provider: 'gpt', key: 'test-key-123456' });
  assert.equal((await poor.send({ budget: { maxCalls: 5, maxUsd: 0.001 } })).code, 'BUDGET_EXHAUSTED'); assert.equal(poor.seen.length, 0);
  const quota = speech({ reply: () => ({ ok: false, status: 429 }) }); await quota.handle({ action: 'connect', provider: 'gpt', key: 'test-key-123456' });
  const q = await quota.send(); assert.equal(q.code, 'QUOTA_EXHAUSTED'); assert.equal(q.text, undefined);
});
test('el consumo del lote sobrevive al reinicio y no guarda medios ni textos', async () => {
  const vault = memoryVault();
  const first = speech({ vault }); await first.handle({ action: 'connect', provider: 'gpt', key: 'test-key-123456' });
  await first.send({ budget: { maxCalls: 1, maxUsd: 2 } });
  const restarted = speech({ vault });
  const again = await restarted.send({ budget: { maxCalls: 1, maxUsd: 2 }, audio: wav(30) });
  assert.equal(again.code, 'BUDGET_EXHAUSTED'); assert.equal(again.ledger.calls, 1);
  const status = await restarted.handle({ action: 'status' });
  assert.equal(status.budget.defaultMaxUsd, 2); assert.equal(status.budget.totals.calls, 1); assert.match(status.budget.note, /no es la factura/);
  const saved = JSON.stringify(vault.get('ai-budget'));
  assert.ok(!/Narración|RIFF|UklGR/.test(saved), saved);
});
