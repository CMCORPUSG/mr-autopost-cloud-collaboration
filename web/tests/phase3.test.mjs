// Pruebas de los hallazgos F3-05, F3-10, F3-12 y F3-13 de la auditoría de Muse (c2d04e9) y contrato FE/BE contra el núcleo real de Codex.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recognize } from '../src/recognizer.js';
import { SAMPLE_FILES, CHANNELS } from '../src/data.js';
import { ESTADOS, PIPELINES, QUOTAS, buildPlan, tickJobs, summarize, igWindow, igDecision, quotaUsed, TERMINAL } from '../src/simulator.js';
import { sha256Text } from '../src/sha256.js';

const demo = CHANNELS[0], H = 3600e3;

// ---- F3-13: detalles menores ----
test('F3-13: PNG numeradas avisan que Instagram solo admite JPEG; videos duplicados por nombre bloquean', () => {
  const png = recognize(SAMPLE_FILES.map((f) => (f.name === '003.jpg' ? { ...f, name: '003.png' } : f)));
  assert.ok(png.issues.some((i) => i.codigo === 'IG_SOLO_JPEG')); assert.equal(png.ok, true); // aviso, no bloqueo
  assert.ok(recognize([...SAMPLE_FILES, { name: 'copia/video-01.mp4' }]).issues.some((i) => i.codigo === 'DUPLICADO'));
});
test('F3-13: un carrusel manual pendiente NO se muestra como "completado"', () => {
  const jobs = [{ state: 'published_confirmed' }, { state: 'action_required' }];
  const s = summarize(jobs);
  assert.equal(s.completado, false); assert.equal(s.finalizado, true); assert.equal(s.pendientes, 1);
  assert.equal(summarize([{ state: 'published_confirmed' }]).completado, true);
  assert.equal(summarize([]).completado, false);
});
test('F3-13: la cuota se DESCUENTA durante la simulación, incluso dentro del mismo ciclo', () => {
  const jobs = Array.from({ length: 35 }, (_, i) => ({ id: String(i), target: 'fb_reel', state: 'transferred' }));
  const next = tickJobs(jobs);
  assert.equal(next.filter((j) => j.state === 'remote_scheduled').length, QUOTAS.fb);
  assert.equal(next.filter((j) => j.state === 'blocked').length, 5);
  assert.equal(quotaUsed(next, 'fb'), QUOTAS.fb);
  const again = tickJobs(next); // los bloqueados no se reintentan solos y los programados siguen
  assert.equal(again.filter((j) => j.state === 'blocked').length, 5);
  const allBlocked = again.map((j) => ({ ...j, state: 'blocked' }));
  assert.equal(tickJobs(allBlocked), allBlocked); // idempotente sobre estados terminales
});
test('F3-13: IG consume cuota solo al publicar y la cuota por canal no se mezcla', () => {
  const jobs = Array.from({ length: 52 }, (_, i) => ({ id: String(i), target: 'ig_reel', state: 'publication_pending' }));
  const next = tickJobs(jobs);
  assert.equal(next.filter((j) => j.state === 'published_confirmed').length, QUOTAS.ig);
  assert.equal(next.filter((j) => j.state === 'blocked').length, 2);
  const otro = tickJobs(jobs.slice(0, 10)); assert.ok(otro.every((j) => j.state === 'published_confirmed')); // otro canal: su propia cuota
});
test('tickJobs devuelve el MISMO array si nada cambió (evita re-render y gasto)', () => {
  const done = [{ target: 'fb_reel', state: 'published_confirmed' }, { target: 'ig_carrusel', state: 'action_required' }];
  assert.equal(tickJobs(done), done);
  const paused = [{ target: 'fb_reel', state: 'prepared', nota: 'En pausa' }];
  assert.equal(tickJobs(paused, { paused: true }), paused);
});

// ---- F3-12: aislamiento por canal ----
test('F3-12: las claves de trabajo incluyen el canal; mismo contenido en dos canales = trabajos distintos', () => {
  const rec = recognize(SAMPLE_FILES); for (const v of rec.videos) v.digest = sha256Text(v.name);
  const a = buildPlan(rec, demo), b = buildPlan(rec, { ...demo, id: 'canal-2' });
  assert.equal(a.length, b.length); assert.ok(a.every((j, i) => j.key !== b[i].key && j.channel === 'demo' && b[i].channel === 'canal-2'));
});

// ---- F3-05 / F3-10: contrato FE/BE contra el núcleo REAL de Codex (si está disponible) ----
// Ejecuta automáticamente cuando exista `src/core` (rama de integración) o con CODEX_CORE_DIR apuntando a una copia de feature/core.
const CORE = process.env.CODEX_CORE_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'core');
const hasCore = existsSync(join(CORE, 'states.js'));
const load = (f) => import(pathToFileURL(join(CORE, f)).href);
const REQUIRED = process.env.REQUIRE_CODEX_CORE === '1'; // CI integrado: sin skips
const skip = hasCore || REQUIRED ? false : 'núcleo de Codex no presente en esta rama (se ejecuta en integration/staging o con CODEX_CORE_DIR)';
test('el núcleo de Codex está presente (obligatorio con REQUIRE_CODEX_CORE=1, p. ej. en CI de integration/staging)', { skip: REQUIRED ? false : 'solo se exige en CI integrado' }, () => {
  assert.ok(hasCore, 'Falta src/core: el CI integrado no puede omitir las pruebas de contrato');
});

test('F3-05: los estados de la UI son exactamente los del núcleo', { skip }, async () => {
  const { State } = await load('states.js');
  assert.deepEqual(Object.values(State).sort(), Object.keys(ESTADOS).sort());
});
test('F3-05: cada paso de mis pipelines es una transición permitida por el núcleo', { skip }, async () => {
  const { transition } = await load('states.js');
  const status = { transferred: 'transferred', remote_scheduled: 'scheduled', published_confirmed: 'published' };
  const ev = (s) => ({ source: 'official_api', remoteId: 'r1', observedAt: new Date().toISOString(), remoteStatus: status[s], scheduledFor: new Date(Date.now() + 864e5).toISOString() });
  for (const steps of Object.values(PIPELINES)) {
    for (let i = 0; i + 1 < steps.length; i++) assert.doesNotThrow(() => transition({ state: steps[i], remoteId: i > 1 ? 'r1' : null }, steps[i + 1], ev(steps[i + 1])), `${steps[i]} -> ${steps[i + 1]}`);
  }
  assert.doesNotThrow(() => transition({ state: 'prepared' }, 'action_required')); // carrusel IG manual
  for (const t of TERMINAL) assert.ok(ESTADOS[t]);
});
test('F3-05: plataforma/formato del plan son los que acepta el registro de capacidades', { skip }, async () => {
  const { Platforms, Formats } = await load('capabilities.js');
  for (const j of buildPlan(recognize(SAMPLE_FILES), demo)) assert.ok(Platforms.includes(j.platform) && Formats.includes(j.format), `${j.platform}/${j.format}`);
});
test('F3-05: el digest del navegador es válido para la clave HMAC del núcleo, y renombrar no duplica', { skip }, async () => {
  const { publicationKey } = await load('idempotency.js');
  const secret = 'x'.repeat(40), d = sha256Text('contenido'), base = { channelId: 'demo', platform: 'facebook', accountId: 'sim-fb-demo', format: 'reel' };
  assert.match(d, /^[a-f0-9]{64}$/);
  assert.equal(publicationKey({ ...base, contentDigest: d }, secret), publicationKey({ ...base, contentDigest: d.toUpperCase() }, secret)); // el nombre del archivo no interviene
  assert.notEqual(publicationKey({ ...base, contentDigest: d }, secret), publicationKey({ ...base, contentDigest: sha256Text('otro') }, secret));
});
test('F3-10: la ventana del contenedor IG de la UI coincide con instagramContainerDeadline del núcleo', { skip }, async () => {
  const { instagramContainerDeadline } = await load('capabilities.js');
  const created = Date.UTC(2026, 11, 1, 12);
  assert.equal(new Date(instagramContainerDeadline(new Date(created), new Date(created + 1)).deadline).getTime(), created + igWindow(created).to - created);
  for (const hours of [0.5, 1, 4, 19.9, 20, 21]) {
    const safe = instagramContainerDeadline(new Date(created), new Date(created + hours * H)).safe;
    assert.equal(igDecision(created, created + hours * H, 'FINISHED') === 'publicar', safe, `a las ${hours} h`);
  }
});
