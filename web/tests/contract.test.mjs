// Pruebas de alineación con el contrato de Codex (PR #4, feature/core, commit a86caa5) y del manifiesto SHA-256.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { recognize } from '../src/recognizer.js';
import { SAMPLE_FILES, CHANNELS } from '../src/data.js';
import { ESTADOS, PIPELINES, buildPlan, processBlockers, toContract } from '../src/simulator.js';
import { Sha256, sha256Hex, sha256Text } from '../src/sha256.js';
import { planChunks, digestFile, buildManifest, combineDigests, captionsState, mediaTypeOf } from '../src/manifest.js';
import { MENSAJES, INTERNOS, mensajeDe } from '../src/errors-es.js';

const demo = CHANNELS[0];
const CODEX_STATES = ['prepared', 'awaiting_transfer', 'transferred', 'remote_scheduled', 'publication_pending', 'published_confirmed', 'action_required', 'blocked', 'error'];
const CODEX_ERROR_CODES = ['ACCOUNT_NOT_VERIFIED', 'AI_DISABLED', 'APPROVAL_REQUIRED', 'CAPABILITY_DISABLED', 'CAPABILITY_UNVERIFIED', 'CAPTIONS_REQUIRED', 'CONSENT_REQUIRED', 'CONTAINER_NOT_READY', 'DESTINATION_MISMATCH', 'FORBIDDEN', 'INSTAGRAM_CONTAINER_WINDOW', 'INVALID_DIGEST', 'INVALID_REMOTE_EVIDENCE', 'INVALID_SCHEDULE', 'INVALID_TRANSITION', 'JOB_NOT_DUE', 'LEASE_NOT_EXPIRED', 'MANUAL_TRANSFER_REQUIRED', 'OAUTH_NOT_READY', 'PAUSED', 'PUBLISH_EVIDENCE_REQUIRED', 'RECONCILIATION_REQUIRED', 'REMOTE_EVIDENCE_REQUIRED', 'REMOTE_ID_MISMATCH', 'REMOTE_SCHEDULING_UNSUPPORTED', 'SCHEDULE_EVIDENCE_REQUIRED', 'TRANSFER_EVIDENCE_REQUIRED', 'TRANSFER_REQUIRED', 'UNSUPPORTED_TARGET'];

test('los estados de la UI son exactamente los del contrato de Codex', () => {
  assert.deepEqual(Object.keys(ESTADOS).sort(), [...CODEX_STATES].sort());
  for (const s of [...PIPELINES.fb, ...PIPELINES.ig]) assert.ok(CODEX_STATES.includes(s), s);
});
test('toda publicación del plan usa platform/format del contrato', () => {
  for (const j of buildPlan(recognize(SAMPLE_FILES), demo)) assert.ok(['facebook', 'instagram'].includes(j.platform) && ['reel', 'photos'].includes(j.format));
  assert.deepEqual(toContract('ig_carrusel'), { platform: 'instagram', format: 'photos' });
});
test('cada código de error de Codex tiene mensaje en español; los internos no se muestran', () => {
  for (const c of CODEX_ERROR_CODES) assert.ok(MENSAJES[c], 'sin mensaje: ' + c);
  assert.equal(mensajeDe('INVALID_SECRET'), MENSAJES.GENERICO);
  assert.equal(mensajeDe('__proto__'), MENSAJES.GENERICO);
  assert.ok(INTERNOS.every((c) => !(c in MENSAJES)));
});
test('Procesar y programar exige carpeta válida, cuenta conectada, consentimiento y no pausa', () => {
  const ok = { rec: { ok: true }, paused: false, channel: demo, consent: true };
  assert.deepEqual(processBlockers(ok), []);
  assert.deepEqual(processBlockers({ ...ok, consent: false }), ['CONSENT_REQUIRED']);
  assert.deepEqual(processBlockers({ ...ok, paused: true }), ['PAUSED']);
  assert.deepEqual(processBlockers({ ...ok, channel: CHANNELS[1] }), ['OAUTH_NOT_READY']);
  assert.deepEqual(processBlockers({ ...ok, rec: { ok: false } }), ['INPUT_ERRORS']);
  assert.deepEqual(processBlockers({ rec: null, paused: false, channel: null, consent: false }), ['INPUT_ERRORS', 'OAUTH_NOT_READY', 'CONSENT_REQUIRED']);
});

const ref = (buf) => createHash('sha256').update(buf).digest('hex');
test('SHA-256 coincide con node:crypto (vectores conocidos y longitudes de borde)', () => {
  assert.equal(sha256Text(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Text('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const n of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 100003]) { const b = randomBytes(n); assert.equal(sha256Hex(b), ref(b), 'n=' + n); }
});
test('SHA-256 incremental: da igual cómo se parta el archivo', () => {
  const b = randomBytes(300001);
  for (const step of [1, 7, 63, 64, 65, 4096, 100000]) { const h = new Sha256(); for (let o = 0; o < b.length; o += step) h.update(b.subarray(o, o + step)); assert.equal(h.digest(), ref(b), 'step=' + step); }
});
const fakeFile = (buf, name = 'x.mp4', type = '') => ({ size: buf.length, name, type, slice: (a, z) => ({ arrayBuffer: async () => buf.buffer.slice(buf.byteOffset + a, buf.byteOffset + z) }) });
test('digestFile/buildManifest leen por trozos y coinciden con node:crypto; progreso y cancelación', async () => {
  const b = randomBytes(1_000_003), seen = [];
  const m = await buildManifest(fakeFile(b, 'v.mp4'), { chunkSize: 65536, onProgress: (a) => seen.push(a) });
  assert.deepEqual(m, { contentDigest: ref(b), mediaType: 'video/mp4', byteCount: b.length });
  assert.equal(seen.at(-1), b.length);
  assert.ok(seen.length > 10 && seen.every((x, i) => i === 0 || x > seen[i - 1]));
  const ac = new AbortController(); ac.abort();
  await assert.rejects(digestFile(fakeFile(b), { signal: ac.signal }), { name: 'AbortError' });
  assert.equal(await digestFile(fakeFile(Buffer.alloc(0))), ref(Buffer.alloc(0)));
});
test('planChunks: cubre el archivo sin huecos, reanuda y valida entradas', () => {
  assert.deepEqual(planChunks(10, 4), [{ offset: 0, length: 4 }, { offset: 4, length: 4 }, { offset: 8, length: 2 }]);
  assert.deepEqual(planChunks(10, 4, 8), [{ offset: 8, length: 2 }]);
  assert.deepEqual(planChunks(10, 4, 10), []);
  assert.deepEqual(planChunks(0), []);
  assert.equal(planChunks(5 * 1024 * 1024 + 1).reduce((s, x) => s + x.length, 0), 5 * 1024 * 1024 + 1);
  for (const bad of [[-1, 4], [10, 0], [10, 4, 11], [1.5, 4], [10, 4, -1]]) assert.throws(() => planChunks(...bad), RangeError);
});
test('manifiesto: tipo de medio, digest combinado y estado de captions del contrato', () => {
  assert.equal(mediaTypeOf({ name: 'a.JPG' }), 'image/jpeg');
  assert.equal(mediaTypeOf({ name: 'a.bin' }), 'application/octet-stream');
  const digests = Array.from({ length: 10 }, (_, i) => sha256Text(String(i)));
  assert.equal(combineDigests(digests), sha256Text(`mr-autopost:carousel:v1\n10\n${digests.join('\n')}`));
  assert.notEqual(combineDigests(digests), combineDigests([...digests].reverse()));
  assert.deepEqual(captionsState({ srt: { es: {}, en: undefined } }), { es: 'selected', en: 'missing' });
  assert.deepEqual(captionsState({ srt: { es: {}, en: {} } }, { es: true, en: true }), { es: 'confirmed', en: 'confirmed' });
});
test('el plan usa el digest como identidad (mismo contenido con otro nombre = misma clave)', () => {
  const rec = recognize(SAMPLE_FILES); for (const v of rec.videos) v.digest = sha256Text(v.name);
  const a = buildPlan(rec, demo), rec2 = structuredClone(rec); rec2.videos[0].name = 'renombrado.mp4';
  assert.equal(buildPlan(rec2, demo)[0].key, a[0].key);
});
