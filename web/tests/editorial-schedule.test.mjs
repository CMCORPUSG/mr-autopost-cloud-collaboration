// Cronograma editorial (issue #28): lote de 8 videos + carrusel de 10 imágenes + video del carrusel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { limaDate, buildSchedule, batchBlockers, applyEdits, effectiveCopy, findConflicts, duplicatedCopy, executionGate, classifyRows, hourPreference, atFor, INITIAL_POLICY } from '../src/autonomous-schedule.js';
import { serializeDraft, saveDraft, loadDraft, deleteDraft, relinkDraft, restoreMaps } from '../src/schedule-draft.js';
import { buildIdentities } from '../src/piece-identity.js';
import { organizeContent } from '../src/content-organizer.js';
import { sha256Text } from '../src/sha256.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const NOW = Date.parse('2026-12-07T10:00:00-05:00');
const TOMORROW = limaDate(NOW, 1);
const NETS = ['facebook', 'instagram', 'youtube'];
const videos = Array.from({ length: 8 }, (_, i) => ({ key: String(i), label: `video ${i + 1}.mp4`, format: 'video', hasMedia: true, networks: [...NETS], profileBlocks: [] }));
const carouselVideo = { key: '8', label: 'carrusel.mp4', format: 'video', hasMedia: true, networks: [...NETS], profileBlocks: [] };
const slides = { key: 'slides', label: 'Carrusel de imágenes', format: 'photos', hasMedia: true, slideCount: 10, slideGap: false, networks: [...NETS] };
const PIECES = [...videos, carouselVideo, slides];
const CONNECTIONS = ['facebook', 'instagram', 'youtube'].map((provider) => ({ provider, accountId: 'acc-' + provider, power: 'ON', capabilities: { publish: 'available' } }));
const schedule = (extra = {}) => buildSchedule({ pieces: PIECES, date: TOMORROW, connections: CONNECTIONS, now: NOW, ...extra });
const copiesFor = (rows) => new Map(rows.map((r) => [r.id, { network: r.network, title: `${r.label} en ${r.network}`, description: `Texto de ${r.label} adaptado a ${r.network}`, hashtags: ['#Tema'], provider: 'gpt' }]));

test('lote completo: 30 destinos, mañana en Lima, ventanas por red, sin conflictos ni duplicados', () => {
  assert.equal(TOMORROW, '2026-12-08');
  const rows = schedule();
  assert.equal(rows.length, 30);
  assert.equal(new Set(rows.map((r) => r.id)).size, 30);
  const photosYt = rows.find((r) => r.key === 'slides' && r.network === 'youtube');
  assert.ok(photosYt.blockers.some((b) => /no admitido en YouTube/.test(b)), 'YouTube no admite el carrusel de imágenes');
  assert.equal(rows.filter((r) => r.blockers.length).length, 1);
  assert.equal(photosYt.at, null, 'no se reserva horario a un destino incompatible'); assert.equal(photosYt.incompatible, true);
  for (const r of rows.filter((x) => !x.incompatible)) {
    assert.equal(limaDate(r.at), TOMORROW);
    const minutes = (r.at - Date.parse(TOMORROW + 'T00:00:00-05:00')) / 60000, rule = INITIAL_POLICY[r.network];
    assert.ok(minutes >= rule.start && minutes <= rule.end, `${r.id} fuera de ventana`);
  }
  assert.equal(findConflicts(rows, { date: TOMORROW, now: NOW }).size, 0);
});
test('cambiar la fecha recalcula todo en el día elegido; TikTok solo aparece si se selecciona', () => {
  const other = limaDate(NOW, 5);
  const rows = schedule({ date: other });
  assert.ok(rows.filter((r) => !r.incompatible).every((r) => limaDate(r.at) === other));
  assert.ok(rows.every((r) => r.network !== 'tiktok'));
  assert.throws(() => schedule({ date: limaDate(NOW, -1) }));
});
test('reservas conocidas se evitan y, si se fuerza una hora encima, se marca el conflicto', () => {
  const busy = atFor(TOMORROW, '09:00');
  const rows = schedule({ occupied: [{ network: 'youtube', at: busy }] });
  assert.ok(rows.filter((r) => r.network === 'youtube').every((r) => Math.abs(r.at - busy) >= INITIAL_POLICY.youtube.gap * 60000));
  const yt = rows.find((r) => r.network === 'youtube');
  const forced = applyEdits(rows, new Map([[yt.id, { time: '09:10' }]]), TOMORROW);
  assert.match(findConflicts(forced, { occupied: [{ network: 'youtube', at: busy }], date: TOMORROW, now: NOW }).get(yt.id).join(' '), /ya programada/);
});
test('edición opcional: la hora manual mueve la fila, choca con otra de la misma red y las horas pasadas se detectan', () => {
  const rows = schedule();
  const [a, b] = rows.filter((r) => r.network === 'facebook');
  const edited = applyEdits(rows, new Map([[b.id, { time: new Date(a.at - 5 * 3600000).toISOString().slice(11, 16) }]]), TOMORROW);
  assert.equal(edited.find((r) => r.id === b.id).at, a.at);
  assert.equal(edited.find((r) => r.id === b.id).edited, true);
  const conflicts = findConflicts(edited, { date: TOMORROW, now: NOW });
  assert.ok(conflicts.has(a.id) && conflicts.has(b.id));
  assert.ok(findConflicts(rows, { date: TOMORROW, now: a.at + 60000 }).get(a.id).some((m) => /pasó/.test(m)));
  assert.equal(applyEdits(rows, new Map([[a.id, { time: '99:99' }]]), TOMORROW).find((r) => r.id === a.id).at, a.at); // hora inválida: se ignora
});
test('texto efectivo: lo escrito a mano manda; sin IA ni edición no se inventa nada', () => {
  const copies = new Map([['0-facebook', { title: 'IA', description: 'Texto IA', hashtags: ['#A'], hook: 'Gancho' }]]);
  const edits = new Map([['0-facebook', { title: '  Mío  ', hashtags: '#Uno no-valido #Dos' }], ['1-facebook', { time: '10:00' }]]);
  assert.deepEqual(effectiveCopy('0-facebook', copies, edits), { title: 'Mío', description: 'Texto IA', hashtags: ['#Uno', '#Dos'], hook: 'Gancho' });
  assert.equal(effectiveCopy('1-facebook', copies, edits), null);
  assert.equal(effectiveCopy('9-youtube'), null);
});
test('el mismo texto copiado entre redes de una pieza se detecta', () => {
  const rows = schedule();
  const copies = copiesFor(rows);
  assert.equal(duplicatedCopy(rows, copies).size, 0);
  copies.set('0-instagram', { ...copies.get('0-facebook'), network: 'instagram' });
  assert.deepEqual([...duplicatedCopy(rows, copies)].sort(), ['0-facebook', '0-instagram']);
});
const DEST = ['facebook', 'instagram', 'youtube'].map((network) => ({ network, officialAccountId: 'acc-' + network, authorized: true }));
const identityOf = (pieces) => new Map(pieces.map((p) => [p.key, { pieceId: sha256Text('piece-' + p.label), revision: sha256Text('rev-' + p.label), files: [{ role: 'media', name: p.label, size: 10, digest: sha256Text('m-' + p.label) }] }]));
const classify = (rows, extra = {}) => classifyRows({ rows, copies: copiesFor(rows), destinations: DEST, identities: identityOf(PIECES), ...extra });

test('aprobación parcial: 30 destinos, 29 listos; el carrusel de YouTube queda excluido a la vista y no frena el resto', () => {
  const rows = schedule(), classified = classify(rows);
  assert.equal(classified.length, 30, 'nada se elimina');
  const gate = executionGate({ classified, publishEngine: true, accepted: true });
  assert.equal(gate.enabled, true);
  assert.equal(gate.eligible.length, 29);
  assert.deepEqual(gate.excluded.map((x) => [x.id, x.category]), [['slides-youtube', 'incompatible']]);
  assert.match(gate.excluded[0].reason, /Carrusel/);
});
test('la ejecución exige motor del servidor y consentimiento del subconjunto', () => {
  const classified = classify(schedule());
  for (const extra of [{ publishEngine: false, accepted: true }, { publishEngine: 'true', accepted: true }, { publishEngine: true, accepted: false }, { publishEngine: true, accepted: true, busy: true }]) {
    const gate = executionGate({ classified, ...extra });
    assert.equal(gate.enabled, false); assert.ok(gate.reasons.length);
  }
  assert.equal(executionGate({}).enabled, false);
});
test('clasificación: permisos, información, conflicto, cuenta cambiada tras planificar y contenido duplicado', () => {
  const rows = schedule();
  const count = (list, category) => list.filter((x) => x.category === category).length;
  assert.equal(count(classify(rows, { destinations: [] }), 'permission'), 29);
  assert.equal(count(classify(rows, { destinations: DEST.map((d) => ({ ...d, authorized: false })) }), 'permission'), 29);
  assert.equal(count(classify(rows, { copies: new Map() }), 'info'), 29);
  assert.equal(count(classify(rows, { identities: new Map() }), 'info'), 29);
  assert.equal(count(classify(rows, { conflicts: new Map([[rows[0].id, ['choque']]]) }), 'conflict'), 1);
  const changed = classify(rows, { planned: new Map([['instagram', 'otra-cuenta']]) });
  assert.ok(changed.filter((x) => x.row.network === 'instagram').every((x) => x.category === 'permission' && /cambió/.test(x.reason)));
  assert.ok(changed.filter((x) => x.row.network === 'facebook').every((x) => x.category === 'ready'));
  const identities = identityOf(PIECES); identities.set('1', identities.get('0')); // mismo contenido cargado dos veces
  const dup = classify(rows, { identities }).filter((x) => x.category === 'incompatible' && /duplicado/.test(x.reason));
  assert.equal(dup.length, 3); // se informa, no se descarta en silencio
});

test('portadas y subtítulos ausentes no bloquean el lote; sin destinos sí', () => {
  const rec = { issues: ['SIN_PORTADA', 'SIN_SRT_ES', 'SIN_SRT_EN'].map((codigo) => ({ nivel: 'error', codigo, mensaje: codigo })) };
  assert.deepEqual(batchBlockers(rec, PIECES), []);
  assert.equal(batchBlockers(rec, PIECES.map((p) => ({ ...p, networks: [] }))).at(-1).codigo, 'NO_DESTINATION');
});

// ---------- Identidad por contenido y borrador ----------
const store = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const file = (name, content) => ({ name, size: content.length, content });
const hash = async (f) => sha256Text(f.content);
const entry = (name, content) => ({ file: file(name, content), path: name, role: /\.srt$/.test(name) ? 'srt' : /\.txt$/.test(name) ? 'text' : /\.mp4$/.test(name) ? 'video' : 'cover' });
const BATCH = [entry('video 1.mp4', 'AAAA'), entry('video 2.mp4', 'BBBB'), entry('reel 1 español.srt', 'SUBTITULO-PRIVADO uno'), entry('reel 2 español.srt', 'SUBTITULO-PRIVADO dos')];
const identities = (entries) => buildIdentities(organizeContent(entries).records, hash);
const keyOf = (ids, name) => [...ids].find(([, p]) => p.files[0].name === name)[0];

test('mismo nombre y tamaño con otro contenido es otra pieza; el orden de carga no cambia la identidad', async () => {
  const base = await identities(BATCH);
  const reversed = await identities([...BATCH].reverse());
  assert.equal(reversed.get(keyOf(reversed, 'video 1.mp4')).pieceId, base.get(keyOf(base, 'video 1.mp4')).pieceId);
  assert.notEqual(keyOf(reversed, 'video 1.mp4'), keyOf(base, 'video 1.mp4'), 'la clave del lote sí cambia con el orden');
  const other = await identities([entry('video 1.mp4', 'ZZZZ'), ...BATCH.slice(1)]);
  assert.notEqual(other.get(keyOf(other, 'video 1.mp4')).pieceId, base.get(keyOf(base, 'video 1.mp4')).pieceId);
  const newSubtitle = await identities([BATCH[0], BATCH[1], entry('reel 1 español.srt', 'SUBTITULO-PRIVADO UNO'), BATCH[3]]);
  const a = newSubtitle.get(keyOf(newSubtitle, 'video 1.mp4')), b = base.get(keyOf(base, 'video 1.mp4'));
  assert.equal(a.pieceId, b.pieceId); assert.notEqual(a.revision, b.revision);
});
test('el borrador se recupera por huella aunque cambie el orden y no intercambia textos; solo metadatos', async () => {
  const base = await identities(BATCH);
  const one = keyOf(base, 'video 1.mp4'), two = keyOf(base, 'video 2.mp4');
  const draft = serializeDraft({ channelId: 'marca-a', date: TOMORROW, identities: base, platforms: new Map([[one, ['facebook']], [two, ['youtube']]]),
    copies: new Map([[one + '-facebook', { title: 'Uno', secret: 'NO' }], [two + '-youtube', { title: 'Dos' }]]), edits: new Map([[one + '-facebook', { time: '10:30', file: 'NO' }]]), now: NOW });
  const s = store(); saveDraft(s, draft);
  const raw = [...s.m.values()].join('');
  assert.ok(!/SUBTITULO-PRIVADO|AAAA|BBBB|"NO"|secret/.test(raw), raw);
  const reversed = await identities([...BATCH].reverse());
  const d = loadDraft(s, 'marca-a');
  assert.equal(relinkDraft(d, reversed).complete, true);
  const maps = restoreMaps(d, reversed), newOne = keyOf(reversed, 'video 1.mp4'), newTwo = keyOf(reversed, 'video 2.mp4');
  assert.equal(maps.copies.get(newOne + '-facebook').title, 'Uno');
  assert.equal(maps.copies.get(newTwo + '-youtube').title, 'Dos');
  assert.deepEqual(maps.platforms.get(newOne), ['facebook']);
  assert.equal(maps.edits.get(newOne + '-facebook').time, '10:30');
});
test('el borrador rechaza otro contenido, faltantes, sobrantes y asociados cambiados; aislado por marca', async () => {
  const base = await identities(BATCH);
  const draft = serializeDraft({ channelId: 'marca-a', date: TOMORROW, identities: base, now: NOW });
  const s = store(); saveDraft(s, draft);
  assert.equal(loadDraft(s, 'marca-b'), null);
  const swapped = relinkDraft(draft, await identities([entry('video 1.mp4', 'ZZZZ'), ...BATCH.slice(1)]));
  assert.equal(swapped.complete, false); assert.equal(swapped.missing.length, 1); assert.equal(swapped.extra.length, 1);
  assert.equal(relinkDraft(draft, await identities(BATCH.slice(1))).complete, false);
  assert.equal(relinkDraft(draft, await identities([...BATCH, entry('video 3.mp4', 'CCCC')])).complete, false);
  assert.deepEqual(relinkDraft(draft, await identities([BATCH[0], BATCH[1], entry('reel 1 español.srt', 'otro'), BATCH[3]])).changed, ['video 1.mp4']);
  deleteDraft(s, 'marca-a'); assert.equal(loadDraft(s, 'marca-a'), null);
  s.setItem('mr-autopost-schedule-draft-v1:marca-a', JSON.stringify({ version: 1, channelId: 'marca-a', files: [] }));
  assert.equal(loadDraft(s, 'marca-a').outdated, true); // sin huellas: hay que revisar de nuevo
  s.setItem('mr-autopost-schedule-draft-v1:marca-a', '{roto'); assert.equal(loadDraft(s, 'marca-a'), null);
  assert.throws(() => saveDraft(s, { ...draft, copies: [['x', { title: 'y'.repeat(300000) }]] }), /DRAFT_TOO_LARGE/);
});
test('el video del carrusel admite su guion y subtítulos; el guion del carrusel queda disponible para ambos', () => {
  const o = organizeContent([entry('video 1.mp4', 'A'), entry('carrusel.mp4', 'B'), entry('carrusel español.srt', 'x'), entry('guion carrusel.txt', 'g'),
    { file: file('001.png', 'i'), path: '001.png', role: 'slide' }, { file: file('002.png', 'j'), path: '002.png', role: 'slide' }]);
  const video = o.videos.find((v) => v.slot === 'carousel-video');
  assert.equal(o.records.find((r) => r.original === 'carrusel español.srt').slot, 'es:' + video.index);
  assert.equal(o.records.find((r) => r.original === 'guion carrusel.txt').slot, 'script:slides');
  const two = organizeContent([entry('carrusel.mp4', 'B'), entry('guion carrusel.txt', 'g'), { file: file('guion carrusel 2.txt', 'h'), path: 'guion carrusel 2.txt', role: 'text' }]);
  assert.equal(two.records.find((r) => r.original === 'guion carrusel 2.txt').slot, 'script:' + two.videos[0].index);
});

test('política de almacenamiento: solo preferencias (app.js) y el borrador de metadatos escriben en el navegador', () => {
  for (const f of readdirSync(SRC).filter((n) => n.endsWith('.js'))) {
    const code = readFileSync(join(SRC, f), 'utf8');
    const writes = [...code.matchAll(/(\w+)\.setItem\(/g)].map((m) => m[1]);
    if (f === 'schedule-draft.js') assert.deepEqual(writes, ['storage']);
    else if (f === 'app.js') assert.ok(writes.every((w) => w === 'localStorage'), 'app.js solo escribe preferencias');
    else assert.deepEqual(writes, [], `${f} escribe en almacenamiento`);
  }
  const draft = readFileSync(join(SRC, 'schedule-draft.js'), 'utf8');
  assert.ok(!/\.text\(\)|arrayBuffer|FileReader|indexedDB/.test(draft), 'el borrador no puede leer archivos');
  const app = readFileSync(join(SRC, 'app.js'), 'utf8');
  assert.match(app, /hourCycle:\s*'h23'/); assert.ok(!app.includes('F.hm.format(r.at).slice'), 'el input de hora usa reloj de 24 h');
});

test('today planning and direct time respect Lima and lead time',()=>{const now=Date.parse('2026-12-08T14:25:00-05:00'),date=limaDate(now);const rows=buildSchedule({pieces:[videos[0]],date,connections:CONNECTIONS,now});assert.ok(rows.every(r=>r.at>now+15*60000&&limaDate(r.at)===date));const next=applyEdits(rows,new Map([[rows[0].id,{time:'16:30'}]]),date);assert.equal(next.find(r=>r.id===rows[0].id).at,atFor(date,'16:30'));});
