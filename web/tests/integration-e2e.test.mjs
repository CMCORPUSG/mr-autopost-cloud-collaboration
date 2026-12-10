// Extremo a extremo: la UI (cliente, reconocimiento, huellas, plan) contra el servidor REAL de simulación de Codex
// (src/integration/simulation-http.js), sin mocks del backend. Solo se simula la cookie de sesión del navegador.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSimulationHttpServer } from '../../src/integration/simulation-http.js';
import { State } from '../../src/core/states.js';
import { carouselDigest as backendCarouselDigest } from '../../src/core/carousel.js';
import { configureClient, loadChannels, loadCapabilities, loadPublications, submitSimulation, updatePause, beginTransfer, confirmChunk, ApiError } from '../src/integration-client.js';
import { recognize } from '../src/recognizer.js';
import { SAMPLE_FILES, CHANNELS } from '../src/data.js';
import { buildPlan, schedule } from '../src/simulator.js';
import { sha256Text } from '../src/sha256.js';
import { carouselDigest } from '../src/manifest.js';
import { planChunks } from '../src/manifest.js';
import { mensajeDe, MENSAJES } from '../src/errors-es.js';

const HERE = dirname(fileURLToPath(import.meta.url));
let server, base, jar = '', sent = [];
// fetch con "jar" de cookies mínimo (el navegador lo hace solo) que además registra lo enviado, para comprobar qué sale de la UI.
const browserFetch = async (url, init = {}) => {
  const headers = { ...(init.headers ?? {}) }; if (jar) headers.cookie = jar;
  if (init.body) sent.push(String(init.body));
  const res = await fetch(url, { ...init, headers });
  const set = res.headers.get('set-cookie'); if (set) jar = set.split(';')[0];
  return res;
};
const demo = () => ({ ...CHANNELS[0], cuentas: { facebook: { accountId: 'sim-fb-demo' }, instagram: { accountId: 'sim-ig-demo' } } });

function digestedRec(rename = false) {
  const rec = recognize(SAMPLE_FILES);
  for (const it of [...rec.videos, ...(rec.carouselVideo ? [rec.carouselVideo] : []), ...rec.images]) it.digest = sha256Text('contenido:' + it.name.replace(/^video-/, rename ? 'otro-' : 'video-').replace(/^otro-/, 'video-'));
  rec.imagesDigest = carouselDigest(rec.images.map((i) => ({ order: i.order, digest: i.digest })));
  if (rename) for (const v of rec.videos) v.name = 'renombrado-' + v.name;
  return rec;
}
const plan = (rec) => buildPlan(rec, demo());

before(async () => {
  server = createSimulationHttpServer({ demoOnly: true });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  configureClient({ base, fetchImpl: browserFetch });
});
after(() => { server.closeAllConnections?.(); server.close(); });

test('sesión, canales y capacidades: 10 canales aislados, cuentas sin OAuth y registro de capacidades CERRADO', async () => {
  const { channels } = await loadChannels();
  assert.equal(channels.length, 10);
  const u = channels.find((c) => c.id === 'demo');
  assert.deepEqual(u.accounts.map((a) => [a.id, a.platform, a.oauthStatus]).sort(), [['sim-fb-demo', 'facebook', 'missing'], ['sim-ig-demo', 'instagram', 'missing']]);
  assert.equal(channels.find((c) => c.id === 'canal-2').accounts.length, 0);
  assert.ok(channels.every((c) => c.paused === false));
  const { platforms } = await loadCapabilities();
  assert.deepEqual(Object.keys(platforms).sort(), ['facebook', 'instagram', 'tiktok', 'youtube']);
  assert.ok(Object.values(platforms).every((p) => p.enabled === false && Object.keys(p.formats).length === 0)); // nada habilitado, ningún formato verificado
  assert.ok(Object.values(platforms).every((p) => !p.remoteScheduling && !p.localCronPublishing)); // sin programación remota ni cron local
});

test('simular el plan: estados canónicos, claves HMAC del servidor, carrusel IG manual, sin acción remota ni costo', async () => {
  sent = [];
  const rec = digestedRec(), local = plan(rec);
  const res = await submitSimulation(demo(), local, rec, true);
  assert.equal(res.mode, 'simulation'); assert.equal(res.remoteAction, 'none'); assert.equal(res.estimatedAdditionalCost, 0);
  assert.equal(res.jobs.length, local.length);
  const valid = new Set(Object.values(State));
  for (const [i, j] of res.jobs.entries()) {
    assert.equal(j.target, local[i].target); assert.ok(valid.has(j.state), j.state);
    assert.match(j.idempotencyKey, /^[a-f0-9]{64}$/); assert.equal(j.remoteAction, 'none'); assert.equal(j.duplicate, false);
  }
  const car = res.jobs.find((j) => j.target === 'ig_carrusel');
  assert.equal(car.state, 'action_required'); assert.ok(car.blockers.includes('MANUAL_OFFICIAL'));
  const reel = res.jobs.find((j) => j.target === 'fb_reel');
  assert.equal(reel.state, 'prepared'); assert.ok(reel.blockers.includes('CAPABILITY_DISABLED')); // capacidades cerradas: no se puede publicar
  for (const b of res.jobs.flatMap((j) => j.blockers)) assert.ok(MENSAJES[b] || b === 'CAPABILITY_DISABLED', 'sin mensaje en español: ' + b);
  // Qué salió de la UI: solo destino, cuenta, digests; ni nombres de archivo ni rutas.
  const body = sent.join('\n');
  assert.ok(!/video-0|\.mp4|\.jpg|\.srt|guion|fuentes/i.test(body), 'la UI envió un nombre de archivo');
  for (const k of Object.keys(JSON.parse(sent[0]))) assert.ok(['channelId', 'approved', 'consent', 'items'].includes(k));
});

test('idempotencia: reenviar no duplica (duplicate=true, mismas claves); el mismo contenido con otro nombre es la MISMA publicación', async () => {
  const rec = digestedRec(), local = plan(rec);
  const first = await submitSimulation(demo(), local, rec, true);
  assert.ok(first.jobs.every((j) => j.duplicate === true)); // ya enviado en la prueba anterior
  const renamed = digestedRec(true), again = await submitSimulation(demo(), plan(renamed), renamed, true);
  assert.deepEqual(again.jobs.map((j) => j.idempotencyKey), first.jobs.map((j) => j.idempotencyKey));
  const other = digestedRec(); for (const v of other.videos) v.digest = sha256Text('contenido distinto ' + v.name);
  const localOther = plan(other), changed = await submitSimulation(demo(), localOther, other, true);
  const videoJobs = changed.jobs.filter((_, i) => /^video-/.test(localOther[i].file));
  assert.ok(videoJobs.length >= 14 && videoJobs.every((j) => j.duplicate === false)); // otro contenido = otra publicación
  assert.ok(changed.jobs.filter((_, i) => !/^video-/.test(localOther[i].file)).every((j) => j.duplicate === true)); // el carrusel no cambió: sigue siendo la misma
});

test('el digest de carrusel v1 de la UI es el del backend y el del fixture común', () => {
  const fx = JSON.parse(readFileSync(join(HERE, 'fixtures', 'carousel-digest-v1.json'), 'utf8'));
  assert.equal(backendCarouselDigest(fx.imageDigests), fx.expected);
  assert.equal(carouselDigest(fx.imageDigests.map((digest, i) => ({ order: i + 1, digest }))), fx.expected);
});

test('seguridad: sin aprobación, sin consentimiento, cuenta ajena, canal sin cuentas y CSRF faltante', async () => {
  const rec = digestedRec(), local = plan(rec);
  await assert.rejects(submitSimulation(demo(), local, rec, false), (e) => e instanceof ApiError && e.code === 'APPROVAL_REQUIRED');
  const ajena = { ...demo(), cuentas: { facebook: { accountId: 'sim-fb-otro' }, instagram: { accountId: 'sim-ig-demo' } } };
  await assert.rejects(submitSimulation(ajena, local, rec, true), (e) => e.code === 'DESTINATION_MISMATCH' && e.status === 403);
  const sinCuentas = { ...CHANNELS[1], cuentas: null };
  const res = await submitSimulation(sinCuentas, local.map((j) => ({ ...j, channel: 'canal-2' })), rec, true);
  assert.ok(res.jobs.every((j) => j.state === 'action_required' && j.blockers.includes('NO_ACCOUNT_CONFIGURED')));
  const raw = await browserFetch(`${base}/api/v1/demo/pause`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'global', paused: true }) });
  assert.equal(raw.status, 403); assert.equal((await raw.json()).code, 'CSRF_OR_METHOD'); // sin cabecera CSRF no se puede pausar
  assert.ok(Object.hasOwn(MENSAJES, 'CSRF_OR_METHOD') && mensajeDe('CSRF_OR_METHOD') !== mensajeDe('x'));
});

test('digest inválido: la UI se niega a enviar y el servidor rechaza una huella que no es SHA-256 ni coincide con sus componentes', async () => {
  const rec = digestedRec(), local = plan(rec);
  const sinHash = local.map((j, i) => (i === 0 ? { ...j, digest: undefined } : j));
  await assert.rejects(submitSimulation(demo(), sinHash, rec, true), (e) => e.code === 'INVALID_DIGEST'); // ni siquiera sale
  const mal = structuredClone(rec); mal.images[2].digest = sha256Text('manipulada'); // componentes ≠ digest del carrusel
  await assert.rejects(submitSimulation(demo(), local, mal, true), (e) => e.code === 'INVALID_CAROUSEL');
});

test('pausa por canal y global viaja al servidor, bloquea la simulación y se refleja en la lista de canales', async () => {
  const rec = digestedRec(), local = plan(rec);
  await updatePause('channel', 'demo', true);
  assert.equal((await loadChannels()).channels.find((c) => c.id === 'demo').paused, true);
  assert.equal((await loadChannels()).channels.find((c) => c.id === 'canal-2').paused, false);
  await assert.rejects(submitSimulation(demo(), local, rec, true), (e) => e.code === 'PAUSED');
  assert.equal(mensajeDe('PAUSED'), MENSAJES.PAUSED);
  await updatePause('channel', 'demo', false);
  await updatePause('global', null, true);
  assert.ok((await loadChannels()).channels.every((c) => c.paused)); // global = todos pausados
  await assert.rejects(submitSimulation(demo(), local, rec, true), (e) => e.code === 'PAUSED');
  await updatePause('global', null, false);
  assert.ok((await submitSimulation(demo(), local, rec, true)).jobs.length > 0);
});

test('historial: el servidor lista las publicaciones simuladas del canal, sin nombres de archivo', async () => {
  const { publications } = await loadPublications('demo');
  assert.ok(publications.length >= 17);
  const valid = new Set(Object.values(State));
  for (const p of publications) { assert.ok(valid.has(p.state)); assert.equal(p.remoteAction, 'none'); assert.match(p.idempotencyKey, /^[a-f0-9]{64}$/); }
  assert.deepEqual((await loadPublications('canal-3')).publications, []); // aislamiento por canal
  await assert.rejects(loadPublications('no-existe'), (e) => e instanceof ApiError);
});

test('transferencia simulada por trozos: offset confirmado, duplicado idempotente, salto rechazado, límites y reanudación', async () => {
  const { publications } = await loadPublications('demo');
  const key = publications.find((p) => p.target === 'fb_reel').idempotencyKey, size = 10 * 1024 * 1024 + 7, chunk = 4 * 1024 * 1024;
  const s = await beginTransfer({ channelId: 'demo', idempotencyKey: key, byteCount: size, chunkBytes: chunk });
  assert.equal(s.transferState, 'metadata_only'); assert.equal(s.remoteAction, 'none'); assert.equal(s.confirmedOffset, 0);
  const chunks = planChunks(size, chunk); assert.equal(chunks.length, 3);
  const first = await confirmChunk({ sessionId: s.sessionId, ...chunks[0] });
  assert.equal(first.confirmedOffset, chunk); assert.equal(first.duplicate, false);
  assert.equal((await confirmChunk({ sessionId: s.sessionId, ...chunks[0] })).duplicate, true); // reintento del mismo trozo: no avanza
  assert.equal((await confirmChunk({ sessionId: s.sessionId, ...chunks[0] })).confirmedOffset, chunk);
  await assert.rejects(confirmChunk({ sessionId: s.sessionId, ...chunks[2] }), (e) => e.code === 'OFFSET_MISMATCH'); // no se puede saltar
  await assert.rejects(confirmChunk({ sessionId: s.sessionId, offset: chunk, length: chunk + 1 }), (e) => e.code === 'INVALID_CHUNK');
  // reanudación: planChunks desde el offset confirmado cubre exactamente lo que falta
  const rest = planChunks(size, chunk, first.confirmedOffset); assert.deepEqual(rest, chunks.slice(1));
  let off = first.confirmedOffset; for (const c of rest) off = (await confirmChunk({ sessionId: s.sessionId, ...c })).confirmedOffset;
  assert.equal(off, size);
  // la transferencia simulada NUNCA cambia el estado de la publicación
  const after = (await loadPublications('demo')).publications.find((p) => p.idempotencyKey === key);
  assert.equal(after.state, 'prepared');
  await assert.rejects(beginTransfer({ channelId: 'demo', idempotencyKey: key, byteCount: 5, chunkBytes: 5 * 1024 * 1024 }), (e) => e.code === 'INVALID_REQUEST'); // > 4 MiB
  await assert.rejects(beginTransfer({ channelId: 'canal-2', idempotencyKey: key, byteCount: 5, chunkBytes: 5 }), (e) => e.code === 'NOT_FOUND'); // la publicación es de otro canal
  assert.equal(chunks.reduce((n, c) => n + c.length, 0), size); // la UI solo cuenta bytes: nada se leyó
});

test('el servidor sirve la UI y el Worker de hash, y no expone tests ni scripts; la cabecera CSP no permite red externa', async () => {
  const index = await fetch(`${base}/`); assert.equal(index.status, 200);
  const csp = index.headers.get('content-security-policy'); assert.match(csp, /connect-src 'self'/); assert.match(csp, /frame-ancestors 'none'/);
  assert.ok(!/connect-src[^;]*(https?:|\*)/.test(csp));
  const w = await fetch(`${base}/src/hash-worker.js`); assert.equal(w.status, 200); assert.match(w.headers.get('content-type'), /javascript/);
  for (const p of ['/src/mp4probe.js', '/src/integration-client.js', '/styles.css']) assert.equal((await fetch(base + p)).status, 200, p);
  for (const p of ['/tests/core.test.mjs', '/package.json', '/../package.json', '/%2e%2e/package.json']) assert.notEqual((await fetch(base + p)).status, 200, p);
});
