// Decisiones del integrador (comentario de GPT en el PR #3, 2026-12-01): digest de carrusel v1, IG sin espera mínima y holgura configurable,
// MP4 verificado por perfil oficial (no verificable → requiere acción), ruta por destino y CI sin skips.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carouselDigest } from '../src/manifest.js';
import { probeMp4, checkProfile, PROFILES } from '../src/mp4probe.js';
import { recognize } from '../src/recognizer.js';
import { SAMPLE_FILES, CHANNELS } from '../src/data.js';
import { buildPlan, schedule, igTransferWindow, RUTA, IG_PROCESSING_MARGIN_MIN } from '../src/simulator.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const demo = CHANNELS[0], MIN = 60e3;
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

// ---------- 2. Digest de carrusel v1 ----------
// Implementación INDEPENDIENTE de la especificación (node:crypto + literal), para que el fixture sea común FE/BE.
const specDigest = (hexes) => sha(`mr-autopost:carousel:v1\n${hexes.length}\n${hexes.join('\n')}`);
const FIXTURE = JSON.parse(readFileSync(join(HERE, 'fixtures', 'carousel-digest-v1.json'), 'utf8'));

test('carrusel v1: coincide con la fórmula de GPT y con el fixture común FE/BE', () => {
  assert.equal(FIXTURE.version, 'v1');
  const items = FIXTURE.imageDigests.map((digest, i) => ({ order: i + 1, digest }));
  assert.equal(carouselDigest(items), FIXTURE.expected);
  assert.equal(specDigest(FIXTURE.imageDigests), FIXTURE.expected);
  assert.equal(FIXTURE.imageDigests.length, 10);
});
test('carrusel v1: el orden importa, los nombres no, y se valida cantidad/orden/formato', () => {
  const hex = Array.from({ length: 10 }, (_, i) => sha('img' + i));
  const items = hex.map((digest, i) => ({ order: i + 1, digest }));
  const base = carouselDigest(items);
  assert.equal(carouselDigest([...items].reverse()), base); // el orden lo da el número 001–010, no el orden de llegada
  const swapped = items.map((x, i) => ({ order: x.order, digest: hex[i === 0 ? 1 : i === 1 ? 0 : i] }));
  assert.notEqual(carouselDigest(swapped), base); // cambiar qué imagen va primera cambia el digest
  assert.equal(carouselDigest(items.map((x) => ({ ...x, nombre: 'otro.jpg' }))), base);
  assert.throws(() => carouselDigest(items.slice(1)), RangeError); // 9 imágenes
  assert.throws(() => carouselDigest([...items, { order: 11, digest: hex[0] }]), RangeError); // 11 imágenes
  assert.throws(() => carouselDigest(items.map((x) => (x.order === 5 ? { ...x, order: 6 } : x))), RangeError); // hueco/duplicado
  assert.throws(() => carouselDigest(items.map((x, i) => (i === 0 ? { ...x, digest: x.digest.toUpperCase() } : x))), RangeError); // solo minúsculas
  assert.throws(() => carouselDigest(items.map((x, i) => (i === 0 ? { ...x, digest: 'abc' } : x))), RangeError);
});

// ---------- 3. Instagram: holgura configurable ----------
test('IG: holgura inicial 15 min configurable; valores inválidos se rechazan', () => {
  assert.equal(IG_PROCESSING_MARGIN_MIN, 15);
  const p = 1e12;
  assert.equal(p - igTransferWindow(p).to, 15 * MIN);
  assert.equal(p - igTransferWindow(p, 45).to, 45 * MIN);
  for (const bad of [-1, NaN, 20 * 60, Infinity]) assert.throws(() => igTransferWindow(p, bad), RangeError);
  const s = schedule(buildPlan(recognize(SAMPLE_FILES), demo), Date.UTC(2026, 11, 1), { igMarginMin: 60 });
  assert.ok(s.filter((j) => j.target === 'ig_reel').every((j) => j.when - j.transfer.to === 60 * MIN));
});

// ---------- 4. MP4: inspección ligera por perfil oficial ----------
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const box = (type, ...p) => { const body = Buffer.concat(p); return Buffer.concat([u32(8 + body.length), Buffer.from(type), body]); };
const trak = (kind, codec, w = 0, h = 0) => box('trak',
  box('tkhd', Buffer.alloc(76), u32(w * 65536), u32(h * 65536)),
  box('mdia', box('hdlr', Buffer.alloc(8), Buffer.from(kind), Buffer.alloc(13)),
    box('minf', box('stbl', box('stsd', u32(0), u32(1), u32(16), Buffer.from(codec), Buffer.alloc(8))))));
/** MP4 sintético mínimo (solo estructura de cajas; no es reproducible). */
function mp4({ w = 1080, h = 1920, sec = 10, vcodec = 'avc1', acodec = 'mp4a', moovFirst = true } = {}) {
  const moov = box('moov', box('mvhd', Buffer.alloc(12), u32(1000), u32(sec * 1000), Buffer.alloc(80)), trak('vide', vcodec, w, h), ...(acodec ? [trak('soun', acodec)] : []));
  const parts = [box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isom')), ...(moovFirst ? [moov, box('mdat', Buffer.alloc(64))] : [box('mdat', Buffer.alloc(64)), moov])];
  return Buffer.concat(parts);
}
const fileOf = (buf, size = buf.length) => ({ size, slice: (a, z) => ({ arrayBuffer: async () => buf.buffer.slice(buf.byteOffset + Math.min(a, buf.length), buf.byteOffset + Math.min(z, buf.length)) }) });

test('probeMp4 lee brand, duración, resolución, códecs y posición de moov', async () => {
  const i = await probeMp4(fileOf(mp4()));
  assert.deepEqual({ ok: i.verificable, brand: i.brand, ms: i.durationMs, w: i.width, h: i.height, v: i.videoCodec, a: i.audioCodec, front: i.moovFirst }, { ok: true, brand: 'isom', ms: 10000, w: 1080, h: 1920, v: 'avc1', a: 'mp4a', front: true });
  assert.equal((await probeMp4(fileOf(mp4({ moovFirst: false })))).moovFirst, false);
  assert.equal((await probeMp4(fileOf(mp4({ acodec: null })))).audioCodec, null);
});
test('perfiles: un MP4 9:16 de 10 s cumple Facebook Reel e Instagram Reel', async () => {
  const i = await probeMp4(fileOf(mp4()));
  assert.equal(checkProfile(i, 'fb_reel').estado, 'ok'); assert.equal(checkProfile(i, 'ig_reel').estado, 'ok');
});
test('perfiles: violaciones demostradas por destino (duración, aspecto, resolución, códec, moov, peso)', async () => {
  const largo = await probeMp4(fileOf(mp4({ sec: 120 })));
  assert.equal(checkProfile(largo, 'fb_reel').estado, 'violacion'); assert.equal(checkProfile(largo, 'ig_reel').estado, 'ok'); // IG admite hasta 15 min
  const corto = await probeMp4(fileOf(mp4({ sec: 2 }))); assert.equal(checkProfile(corto, 'ig_reel').estado, 'violacion');
  const horizontal = await probeMp4(fileOf(mp4({ w: 1920, h: 1080 })));
  assert.match(checkProfile(horizontal, 'fb_reel').motivos.join(' '), /9:16/); assert.equal(checkProfile(horizontal, 'ig_reel').estado, 'ok');
  assert.equal(checkProfile(await probeMp4(fileOf(mp4({ w: 360, h: 640 }))), 'fb_reel').estado, 'violacion'); // < 540x960
  assert.equal(checkProfile(await probeMp4(fileOf(mp4({ vcodec: 'vp09' }))), 'fb_reel').estado, 'ok');
  assert.equal(checkProfile(await probeMp4(fileOf(mp4({ vcodec: 'vp09' }))), 'ig_reel').estado, 'violacion');
  assert.equal(checkProfile(await probeMp4(fileOf(mp4({ acodec: 'ac-3' }))), 'fb_reel').estado, 'violacion');
  assert.equal(checkProfile(await probeMp4(fileOf(mp4({ moovFirst: false }))), 'ig_reel').estado, 'violacion');
  assert.equal(checkProfile(await probeMp4(fileOf(mp4({ moovFirst: false }))), 'fb_reel').estado, 'ok'); // FB no exige moov al inicio
  const pesado = await probeMp4(fileOf(mp4(), 301 * 1024 * 1024)); assert.equal(checkProfile(pesado, 'ig_reel').estado, 'violacion');
});
test('un archivo ilegible o truncado NO se asume válido: no verificable → requiere acción; nunca lanza', async () => {
  for (const buf of [Buffer.from('esto no es un mp4 en absoluto'), Buffer.alloc(0), mp4().subarray(0, 30), Buffer.concat([u32(5), Buffer.from('moov')])]) {
    const i = await probeMp4(fileOf(buf)); assert.equal(i.verificable, false); assert.ok(i.motivo);
    assert.equal(checkProfile(i, 'fb_reel').estado, 'no_verificable');
  }
  assert.equal(checkProfile({ simulado: true }, 'fb_reel').estado, 'ok'); // solo la demo sin archivos
  assert.equal(checkProfile({}, 'desconocido').estado, 'no_verificable');
});
test('el plan aplica el resultado por destino: violación → blocked, no verificable → action_required, ok → prepared', async () => {
  const rec = recognize(SAMPLE_FILES);
  rec.videos[0].probe = await probeMp4(fileOf(mp4({ sec: 120 })));        // FB bloqueado, IG sigue
  rec.videos[1].probe = await probeMp4(fileOf(Buffer.from('basura')));     // ambos requieren acción
  rec.videos[2].probe = await probeMp4(fileOf(mp4()));                      // ambos bien
  const plan = buildPlan(rec, demo), st = (n, t) => plan.find((j) => j.file === rec.videos[n].name && j.target === t);
  assert.equal(st(0, 'fb_reel').state, 'blocked'); assert.match(st(0, 'fb_reel').nota, /Facebook Reel/); assert.equal(st(0, 'ig_reel').state, 'prepared');
  assert.equal(st(1, 'fb_reel').state, 'action_required'); assert.equal(st(1, 'ig_reel').state, 'action_required');
  assert.equal(st(2, 'fb_reel').state, 'prepared'); assert.equal(st(2, 'ig_reel').state, 'prepared');
  assert.equal(st(3, 'fb_reel').state, 'prepared'); // sin probe (demo): no se bloquea
});

// ---------- 5. Ruta de transferencia por destino ----------
test('ruta por destino: Meta por relevo en memoria; carrusel IG manual oficial', () => {
  assert.deepEqual(RUTA, { fb_reel: 'relevo', ig_reel: 'relevo', fb_fotos: 'relevo', ig_carrusel: 'manual' });
  const plan = buildPlan(recognize(SAMPLE_FILES), demo);
  assert.ok(plan.every((j) => j.ruta === RUTA[j.target]));
  assert.equal(plan.find((j) => j.target === 'ig_carrusel').state, 'action_required');
});

// ---------- CI integrado sin skips ----------
test('los módulos nuevos no usan blob URL, FileReader ni red (la inspección usa Blob.slice)', () => {
  for (const f of ['mp4probe.js', 'hash-worker.js', 'manifest.js', 'sha256.js']) {
    const code = readFileSync(join(HERE, '..', 'src', f), 'utf8');
    assert.ok(!/createObjectURL|FileReader|fetch\(|XMLHttpRequest|indexedDB/.test(code), f);
  }
});
test('CSP permite Worker solo del mismo origen', () => {
  const html = readFileSync(join(HERE, '..', 'index.html'), 'utf8');
  assert.match(html, /worker-src 'self'/); assert.ok(!/worker-src[^;"]*(\*|blob:|data:)/.test(html));
});
test('PROFILES documentan límites oficiales (revalidar antes de habilitar)', () => {
  assert.deepEqual([PROFILES.fb_reel.minSeg, PROFILES.fb_reel.maxSeg, PROFILES.ig_reel.maxSeg, PROFILES.ig_reel.maxBytes], [3, 90, 900, 300 * 1024 * 1024]);
});
