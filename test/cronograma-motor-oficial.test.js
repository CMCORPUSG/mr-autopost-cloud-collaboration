// Contrato Cronograma ↔ motor de Codex: filas armadas por la UI contra createOfficialPublishing REAL (proveedor simulado).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createOfficialPublishing } from '../src/integration/official-publishing.js';
import { officialDestinations, youtubeRequirement, buildOfficialRows, runOfficialPublication, composeDescription, CONFIRMED } from '../web/src/official-handoff.js';
import { hourPreference, buildSchedule } from '../web/src/autonomous-schedule.js';
import { wavFromSamples } from '../web/src/audio-extract.js';
import { memoryStore, youtubeDouble, captionsFetch, CHANNEL } from '../scripts/publishing-doubles.js';

const NOW = Date.now(), BRAND = 'brand-editorial';
const MEDIA = Buffer.from('video-original-de-prueba'), DIGEST = createHash('sha256').update(MEDIA).digest('hex');
const file = (content, type) => ({ type, size: content.length, content, text: async () => String(content) });
const SRT = '1\n00:00:00,000 --> 00:00:02,000\nHola\n';
const files = new Map([['0', { media: file(MEDIA, 'video/mp4'), es: file(SRT, ''), en: file(SRT, '') }]]);
const row = { id: '0-youtube', key: '0', network: 'youtube', format: 'video', at: NOW + 3600000 };
const copy = { title: 'El expediente', description: 'Qué pasó esa noche', hashtags: ['#Misterio'] };
const options = { visibility: 'public', audience: 'no', synthetic: 'no' };
const connections = [{ provider: 'youtube', accountId: CHANNEL, storageChannelId: 'brand-editorial' }];
const destinations = officialDestinations({ availability: { enabled: true, platforms: ['youtube'] }, connections, realBrand: true });

function engine({ youtube = youtubeDouble(), account = CHANNEL } = {}) {
  const brand = { id: BRAND, accounts: [{ platform: 'youtube', remoteId: account, storageChannelId: 'brand-editorial', power: 'ON' }] };
  const store = memoryStore();
  const publishing = createOfficialPublishing({ store, youtube, vault: { get: () => null }, fetchImpl: captionsFetch(), idempotencySecret: 's'.repeat(40),
    brandManager: { getBrand: (id) => (id === BRAND ? brand : null), listBrands: () => ({ brands: [brand] }) } });
  // Mismo camino que la UI, llamando al motor directamente en lugar de por HTTP
  const api = {
    approve: (b) => publishing.approve(b), reconcileTransfer: (b) => publishing.reconcileTransfer(b.brandId, b.id),
    captions: (b) => publishing.captionsAndSchedule(b), schedule: (b) => publishing.schedule(b.brandId, b.id), reconcileRemote: (b) => publishing.reconcileRemote(b.brandId, b.id),
    transfer: ({ brandId, id, file: f, offset = 0 }) => publishing.transfer({ brandId, id, offset, contentLength: f.size - offset, stream: (async function* () { yield f.content.subarray(offset); })() }),
  };
  return { publishing, store, youtube, api };
}
const targets = () => buildOfficialRows({ eligible: [{ row }], copyOf: () => copy, destinations, identities: new Map([['0', { files: [{ role: 'media', digest: DIGEST }] }]]), options, files });

test('destinos: solo YouTube con cuenta oficial y marca real queda autorizado; el resto explica por qué no', () => {
  assert.deepEqual(destinations.filter((d) => d.authorized).map((d) => d.network), ['youtube']);
  assert.match(destinations.find((d) => d.network === 'facebook').reason, /No hay motor oficial/);
  assert.equal(officialDestinations({ availability: { enabled: true, platforms: ['youtube'] }, connections, realBrand: false })[2].authorized, false);
  assert.equal(officialDestinations({ availability: { enabled: false }, connections, realBrand: true })[2].authorized, false);
});
test('requisitos de YouTube: SRT ES+EN, MP4, opciones explícitas, texto válido y ventana de fecha', () => {
  const base = { row, copy, options, files: files.get('0'), now: NOW };
  assert.equal(youtubeRequirement(base), null);
  assert.match(youtubeRequirement({ ...base, files: { ...base.files, en: undefined } }), /español e inglés/);
  assert.match(youtubeRequirement({ ...base, options: { ...options, audience: '' } }), /opciones obligatorias/);
  assert.match(youtubeRequirement({ ...base, copy: { ...copy, title: '<b>' } }), /título/);
  assert.match(youtubeRequirement({ ...base, row: { ...row, at: NOW + 5 * 60000 } }), /15 minutos/);
  assert.match(youtubeRequirement({ ...base, row: { ...row, format: 'photos' } }), /solo publica videos/);
  assert.equal(composeDescription(copy), 'Qué pasó esa noche\n\n#Misterio');
});
test('flujo completo contra el motor real de Codex: aprobar → transferir → subtítulos → programar con evidencia', async () => {
  const e = engine();
  const { results } = await runOfficialPublication(e.api, { brandId: BRAND, targets: targets(), files });
  assert.deepEqual([...results.values()].map((r) => r.state), ['remote_scheduled']);
  assert.ok(CONFIRMED.has(results.get('0-youtube').state));
  assert.equal(e.youtube.calls.begin, 1); assert.equal(e.youtube.received.toString(), MEDIA.toString());
  // Repetir el mismo lote no sube ni programa otra vez (idempotencia del motor)
  const again = await runOfficialPublication(e.api, { brandId: BRAND, targets: targets(), files });
  assert.equal(e.youtube.calls.begin, 1); assert.equal(e.youtube.calls.schedule, 1);
  assert.ok(CONFIRMED.has(again.results.get('0-youtube').state));
});
test('cuenta cambiada: el motor rechaza la aprobación y no se transfiere nada', async () => {
  const e = engine({ account: 'UC' + 'z'.repeat(22) });
  await assert.rejects(runOfficialPublication(e.api, { brandId: BRAND, targets: targets(), files }), { code: 'DESTINATION_NOT_AUTHORIZED' });
  assert.equal(e.youtube.calls.begin, 0);
});
test('archivo distinto del aprobado o programación sin confirmar: nunca se marca programado', async () => {
  const wrong = engine();
  const other = new Map([['0', { ...files.get('0'), media: file(Buffer.from('otro-video-del-mismo-tam'), 'video/mp4') }]]);
  const r1 = await runOfficialPublication(wrong.api, { brandId: BRAND, targets: targets(), files: other });
  assert.deepEqual([r1.results.get('0-youtube').state, r1.results.get('0-youtube').code], ['action_required', 'TRANSFER_DIGEST_MISMATCH']);
  assert.equal(wrong.youtube.calls.schedule, 0);
  const uncertain = engine({ youtube: youtubeDouble({ scheduleError: 'SCHEDULE_UNCERTAIN' }) });
  const r2 = await runOfficialPublication(uncertain.api, { brandId: BRAND, targets: targets(), files });
  assert.ok(!CONFIRMED.has(r2.results.get('0-youtube').state));
});

test('horas desde el historial propio solo con muestra suficiente; si no, provisional', () => {
  const day = 86400000, at = (h, daysAgo) => Date.parse('2026-11-01T00:00:00-05:00') - daysAgo * day + h * 3600000;
  const samples = [];
  for (let i = 0; i < 4; i++) samples.push({ at: at(19, i), views: 9000 }, { at: at(9, i), views: 100 }, { at: at(13, i), views: 800 });
  const pref = hourPreference(samples, NOW);
  assert.deepEqual([pref.basis, pref.hours[0]], ['history', 19]);
  assert.equal(hourPreference(samples.slice(0, 8), NOW).basis, 'provisional');
  assert.equal(hourPreference([], NOW).basis, 'provisional');
  const date = '2027-01-15', now = Date.parse('2027-01-14T10:00:00-05:00');
  const rows = buildSchedule({ pieces: [0, 1].map((i) => ({ key: String(i), label: 'v', format: 'video', hasMedia: true, networks: ['youtube', 'facebook'], profileBlocks: [] })), date, now, preferred: { youtube: pref.hours } });
  const yt = rows.filter((r) => r.network === 'youtube');
  assert.ok(yt.every((r) => /mejor mediana/.test(r.reason)));
  assert.deepEqual(yt.map((r) => new Date(r.at).getUTCHours()).sort((a, b) => a - b), [0, 18]); // 19:00 y 13:00 en Lima: las dos mejores
  assert.ok(rows.filter((r) => r.network === 'facebook').every((r) => /provisional/.test(r.reason)));
});
test('WAV en memoria: cabecera válida, 16 kHz mono', () => {
  const bytes = Buffer.from(wavFromSamples(new Float32Array([0, 1, -1, 2])));
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.readUInt32LE(24), 16000); assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.length, 52); assert.equal(bytes.readInt16LE(50), 32767);
});
