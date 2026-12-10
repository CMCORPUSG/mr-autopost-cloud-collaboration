import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { createImageUrlPool } from '../src/local-preview.js';
import { recognize, MAX_FILES } from '../src/recognizer.js';
import { validateSrt } from '../src/srt.js';
import { SAMPLE_FILES, CHANNELS } from '../src/data.js';
import { CAPABILITIES } from '../src/capabilities.js';
import { buildPlan, mergePlan, advance, igWindow, igTransferWindow, igDecision, idempotencyKey, PIPELINES, schedule, quotaLeft, quotaUsed, fbWindowCheck, hasAdvanceable, IG_PROCESSING_MARGIN_MIN, TERMINAL } from '../src/simulator.js';
import { esc, badge, kpi, card, table, previewCard, estadoBadge } from '../src/components.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const demo = CHANNELS[0];
const H = 3600e3;
const errors = (r) => r.issues.filter((i) => i.nivel === 'error');

// ---------- Reconocimiento ----------
test('expediente de ejemplo se reconoce completo (solo aviso de verificación pendiente)', () => {
  const r = recognize(SAMPLE_FILES);
  assert.equal(r.videos.length, 7); assert.equal(r.images.length, 10);
  assert.ok(r.carouselVideo && r.script && r.sources);
  assert.equal(r.ok, true);
  assert.deepEqual(r.issues.map((i) => i.codigo), ['VERIF_PENDIENTE']);
});
test('falta de SRT EN y de portada bloquea', () => {
  const r = recognize(SAMPLE_FILES.filter((f) => f.name !== 'video-02.en.srt' && f.name !== 'video-03.jpg'));
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.codigo === 'SIN_SRT_EN')); assert.ok(r.issues.some((i) => i.codigo === 'SIN_PORTADA'));
});
test('imágenes faltantes se detectan', () => {
  const r = recognize(SAMPLE_FILES.filter((f) => f.name !== '005.jpg'));
  assert.ok(r.issues.some((i) => i.codigo === 'IMAGENES_FALTAN' && i.mensaje.includes('005'))); assert.equal(r.ok, false);
});
test('carpeta vacía o sin contenido publicable NO es "lista" (genera cero trabajos)', () => {
  for (const files of [[], [{ name: 'notas.txt' }], [{ name: 'Exp/' }]]) {
    const r = recognize(files); assert.equal(r.ok, false); assert.ok(r.issues.some((i) => i.codigo === 'SIN_CONTENIDO'));
  }
});
test('rutas anidadas se reducen al nombre; Unicode se normaliza; ocultos se ignoran', () => {
  const nfd = 'video-01.mp4'.normalize('NFD');
  const r = recognize([...SAMPLE_FILES.map((f) => ({ ...f, name: 'Exp/sub\\' + f.name })), { name: 'Exp/.DS_Store' }, { name: 'Exp/._video-01.mp4' }, { name: 'Exp/Thumbs.db' }, { name: nfd.replace('video', 'vídeo') }]);
  assert.equal(r.videos.length, 8); assert.equal(r.ignored, 3);
});
test('nombres duplicados (otra carpeta o mayúsculas) bloquean', () => {
  const r = recognize([...SAMPLE_FILES, { name: 'otra/VIDEO-01.MP4' }]);
  assert.equal(r.ok, false); assert.ok(r.issues.some((i) => i.codigo === 'DUPLICADO'));
});
test('límite de archivos y SRT de más de 200 KB', () => {
  const many = recognize(Array.from({ length: MAX_FILES + 5 }, (_, i) => ({ name: `x${i}.txt` })));
  assert.ok(many.issues.some((i) => i.codigo === 'DEMASIADOS_ARCHIVOS'));
  const big = recognize(SAMPLE_FILES.map((f) => (f.name === 'video-01.es.srt' ? { ...f, size: 300 * 1024 } : f)));
  assert.ok(big.issues.some((i) => i.codigo === 'SRT_GRANDE')); assert.equal(big.ok, false);
});
test('SRT con nombre incorrecto se avisa', () => {
  assert.ok(recognize([...SAMPLE_FILES, { name: 'video-01_subs.srt' }]).issues.some((i) => i.codigo === 'SRT_NOMBRE'));
});
test('nombres hostiles no rompen el reconocedor', () => {
  const r = recognize([{ name: '<img src=x onerror=alert(1)>.mp4' }, { name: '__proto__' }, { name: 'constructor.srt' }]);
  assert.equal(r.videos.length, 1);
});

// ---------- SRT ----------
const GOOD = '1\n00:00:00,000 --> 00:00:02,000\nHola\n\n2\n00:00:02,500 --> 00:00:04,000\nMundo\n';
test('SRT válido', () => { const r = validateSrt(GOOD); assert.equal(r.ok, true); assert.equal(r.cues, 2); });
test('SRT: vacío, tiempo inválido, fin<=inicio, solape, BOM, codificación, fuera de video', () => {
  assert.equal(validateSrt('  ').ok, false);
  assert.ok(validateSrt('1\nabc\nHola').issues.some((i) => i.codigo === 'TIEMPO'));
  assert.ok(validateSrt('1\n00:00:05,000 --> 00:00:04,000\nX').issues.some((i) => i.codigo === 'DURACION'));
  assert.ok(validateSrt('1\n00:00:00,000 --> 00:00:03,000\nA\n\n2\n00:00:02,000 --> 00:00:04,000\nB').issues.some((i) => i.codigo === 'SOLAPE'));
  assert.ok(validateSrt('﻿' + GOOD).issues.some((i) => i.codigo === 'BOM'));
  assert.equal(validateSrt(GOOD + '\n\n3\n00:00:05,000 --> 00:00:06,000\nca�a').ok, false);
  assert.ok(validateSrt(GOOD, { durationMs: 3000 }).issues.some((i) => i.codigo === 'FUERA_DE_VIDEO'));
  assert.equal(validateSrt(GOOD.replace(/\n/g, '\r\n')).ok, true);
});
test('SRT: limita incidencias (no consume recursos con archivos basura)', () => {
  assert.ok(validateSrt(Array.from({ length: 500 }, () => 'basura').join('\n\n')).issues.length <= 20);
});

// ---------- Plan y estados ----------
test('plan: un trabajo por destino/archivo, IG carrusel manual, idempotente; mergePlan conserva progreso', () => {
  const plan = buildPlan(recognize(SAMPLE_FILES), demo);
  assert.equal(plan.length, (7 + 1) * 2 + 2);
  assert.equal(plan.find((j) => j.target === 'ig_carrusel').state, 'action_required');
  assert.equal(new Set(plan.map((j) => j.key)).size, plan.length);
  assert.equal(idempotencyKey('demo', 'fb_reel', 'a.mp4'), 'demo|fb_reel|a.mp4');
  const advanced = plan.map((j) => advance(j)); const merged = mergePlan(plan, advanced);
  assert.deepEqual(merged.map((j) => j.state), advanced.map((j) => j.state));
  assert.equal(merged.length, plan.length);
});
test('FB pasa por remote_scheduled; IG nunca', () => {
  assert.ok(PIPELINES.fb.includes('remote_scheduled')); assert.ok(!PIPELINES.ig.includes('remote_scheduled'));
  let j = { target: 'ig_reel', state: 'prepared' }; const seen = [];
  while (!TERMINAL.has(j.state)) { j = advance(j, {}); seen.push(j.state); }
  assert.deepEqual(seen, ['awaiting_transfer', 'transferred', 'publication_pending', 'published_confirmed']);
});
test('pausa detiene el avance sin crear objetos nuevos en cada tick', () => {
  const j = { target: 'fb_reel', state: 'prepared' };
  assert.equal(advance(j, { paused: true }).state, 'prepared');
  const p = advance(j, { paused: true }); assert.equal(advance(p, { paused: true }), p);
  assert.equal(hasAdvanceable([j], true), false); assert.equal(hasAdvanceable([j], false), true);
  assert.equal(hasAdvanceable([{ state: 'published_confirmed' }], false), false);
});
test('cuota: FB se consume al programar, IG al publicar; agotada bloquea', () => {
  assert.equal(advance({ target: 'fb_reel', state: 'transferred' }, { quota: { fb: 0 } }).state, 'blocked');
  assert.equal(advance({ target: 'ig_reel', state: 'transferred' }, { quota: { ig: 0 } }).state, 'publication_pending');
  assert.equal(advance({ target: 'ig_reel', state: 'publication_pending' }, { quota: { ig: 0 } }).state, 'blocked');
  const jobs = [{ target: 'fb_reel', state: 'remote_scheduled' }, { target: 'fb_reel', state: 'transferred' }, { target: 'ig_reel', state: 'publication_pending' }, { target: 'ig_reel', state: 'published_confirmed' }];
  assert.equal(quotaUsed(jobs, 'fb'), 1); assert.equal(quotaUsed(jobs, 'ig'), 1);
  assert.equal(quotaLeft('fb', 31), 0); assert.equal(quotaLeft('ig', 10), 40);
});
test('ventana de contenedor IG: sin espera mínima, publicar antes de creación+20 h (margen 4 h), caduca a 24 h', () => {
  const t0 = 1e12;
  assert.equal(igDecision(t0, t0 + 1 * H, 'FINISHED'), 'publicar');
  assert.equal(igDecision(t0, t0 + 19.9 * H, 'FINISHED'), 'publicar');
  assert.equal(igDecision(t0, t0 + 20 * H, 'FINISHED'), 'blocked'); // Codex: publicar solo mientras now < deadline
  assert.equal(igDecision(t0, t0 + 5 * H, 'IN_PROGRESS'), 'esperar');
  assert.equal(igDecision(t0, t0 + 21 * H, 'IN_PROGRESS'), 'blocked');
  assert.equal(igDecision(t0, t0 + 25 * H, 'FINISHED'), 'expirado');
  assert.equal(igDecision(t0, t0 + 5 * H, 'ERROR'), 'error');
  assert.equal(igWindow(t0).to - t0, 20 * H); assert.equal(igWindow(t0).expiresAt - t0, 24 * H);
});
test('IG: la transferencia debe ocurrir entre publicación-20 h y publicación-holgura', () => {
  const p = 1e12, w = igTransferWindow(p);
  assert.equal(p - w.from, 20 * H); assert.equal(p - w.to, IG_PROCESSING_MARGIN_MIN * 60e3);
  assert.ok(w.to > w.from);
  for (const c of [w.from + 1, w.to]) assert.ok(p > c && p < igWindow(c).to); // consistente con igWindow/Codex
});
test('FB: ventana de programación (>10 min; Reels ≤29 d; feed ≤75 d)', () => {
  const now = 1e12, d = 24 * H;
  assert.equal(fbWindowCheck(now + 5 * 60e3, now, 'reel').ok, false);
  assert.equal(fbWindowCheck(now + 11 * 60e3, now, 'reel').ok, true);
  assert.equal(fbWindowCheck(now + 30 * d, now, 'reel').ok, false);
  assert.equal(fbWindowCheck(now + 30 * d, now, 'feed').ok, true);
  assert.equal(fbWindowCheck(now + 76 * d, now, 'feed').ok, false);
});
test('calendario: máx. 3 por día, horas Lima, siempre en el futuro, IG con ventana de transferencia', () => {
  const now = Date.UTC(2026, 11, 1, 3); // 22:00 en Lima del 30/nov
  const s = schedule(buildPlan(recognize(SAMPLE_FILES), demo), now);
  const perDay = new Map(); for (const j of s) { const k = Math.floor((j.when - 5 * H) / (24 * H)); perDay.set(k, (perDay.get(k) ?? 0) + 1); }
  assert.ok([...perDay.values()].every((n) => n <= 3));
  assert.ok(s.every((j) => j.when - now > 10 * 60e3));
  assert.ok(s.filter((j) => j.target === 'ig_reel').every((j) => j.transfer && j.transfer.to < j.when));
  assert.ok(s.filter((j) => j.target === 'fb_reel').every((j) => j.ventana.ok));
});

// ---------- Capacidades ----------
test('matriz de capacidades: estados válidos, fuente oficial y sin ids repetidos', () => {
  const ok = new Set(['compatible', 'condicionado', 'no_compatible', 'pendiente']);
  assert.ok(CAPABILITIES.every((c) => ok.has(c.estado) && c.fuente.startsWith('https://developers.facebook.com/') && c.nota));
  assert.equal(new Set(CAPABILITIES.map((c) => c.id)).size, CAPABILITIES.length);
  for (const id of ['fb-reel-upload-url', 'ig-reel-upload-url', 'ig-car-upload', 'ig-reel-cover']) assert.equal(CAPABILITIES.find((c) => c.id === id).estado, 'no_compatible');
});

// ---------- Seguridad ----------
test('esc y componentes neutralizan HTML hostil', () => {
  const x = '<img src=x onerror="alert(1)">';
  assert.equal(esc(x), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  for (const html of [badge(x), kpi(x, x, x), card(x, ''), table([x], []), estadoBadge(x, x), previewCard({ plataforma: x, titulo: x, texto: x, hashtags: [x], ia: true, tipo: x, portada: x })]) assert.ok(!html.includes('<img'), html.slice(0, 80));
  assert.equal(esc(null), ''); assert.equal(esc(0), '0');
});
test('el código no persiste contenido; la única red es la API local de simulación', () => {
  const banned = /indexedDB|caches\.|showSaveFilePicker|FileReader|FileSystem|navigator\.storage|sessionStorage|writeFile|XMLHttpRequest|WebSocket|sendBeacon|eval\(|new Function|document\.write|\.innerHTML\s*=\s*(location|document\.URL)/;
  for (const f of readdirSync(SRC).filter((n) => n.endsWith('.js'))) {
    const code = readFileSync(join(SRC, f), 'utf8');
    assert.ok(!banned.test(code), `${f} usa una API prohibida`);
    if (f !== 'local-preview.js') assert.ok(!/createObjectURL/.test(code), `${f}: blob URL solo en el módulo de vista local`);
    if (f !== 'integration-client.js') assert.ok(!/fetch\(/.test(code), `${f} usa red fuera del cliente de integración`);
    for (const m of code.matchAll(/localStorage\.setItem\(([^)]*)\)/g)) {
      assert.ok(f === 'app.js' && (/^'theme', (themeMode|t|th)$/.test(m[1]) || m[1] === "'mr-autopost-local-preferences-v1', JSON.stringify(next"), `${f}: solo preferencias explícitas; nunca contenido ni credenciales`);
    }
  }
});
test('CSP permite solo red al mismo origen y evita scripts/estilos en línea', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
  for (const d of ["default-src 'none'", "connect-src 'self'", "script-src 'self'", "style-src 'self'", "base-uri 'none'", "form-action 'none'"]) assert.ok(csp.includes(d), d);
  assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(csp));
  assert.ok(!/<script(?![^>]*src=)/.test(html) && !/\sstyle=|\son\w+=/.test(html));
  for (const f of readdirSync(SRC).filter((n) => n.endsWith('.js'))) { const code = readFileSync(join(SRC, f), 'utf8'); assert.ok(!/\sstyle="/.test(code), `${f}: estilo en línea`); assert.ok(!/\son[a-z]+="/.test(code), `${f}: manejador en línea`); }
});
test('una sola aplicación: la UI se sirve con el servidor de simulación del repo (sin servidor estático propio)', () => {
  assert.ok(!existsSync(join(ROOT, 'scripts', 'serve.mjs')), 'web/scripts/serve.mjs es redundante');
  const root = JSON.parse(readFileSync(join(ROOT, '..', 'package.json'), 'utf8'));
  assert.match(root.scripts['serve:simulation'], /simulation-http.js --simulation/);
  const srv = readFileSync(join(ROOT, '..', 'src', 'integration', 'simulation-http.js'), 'utf8');
  for (const h of ['nosniff', 'frame-ancestors', 'CSRF_OR_METHOD', 'HttpOnly']) assert.ok(srv.includes(h), h); // la seguridad HTTP vive en un único sitio
});
test('rutas: "#constructor" o "#__proto__" no son rutas (comprobado con hasOwn)', () => {
  const app = readFileSync(join(SRC, 'app.js'), 'utf8');
  assert.match(app, /Object\.hasOwn\(V, h\)/);
});

test('miniaturas locales: solo imágenes válidas, reutilización y revocación de URL', () => {
  const revoked = []; let issued = 0;
  const p = createImageUrlPool({url:{createObjectURL: () => 'blob:' + ++issued, revokeObjectURL: h => revoked.push(h)}});
  const file = {name:'portada.jpg',type:'image/jpeg',size:42};
  assert.equal(p.get(file),'blob:1'); assert.equal(p.get(file),'blob:1');
  assert.equal(p.get({name:'x.mp4',type:'video/mp4',size:42}),null);
  assert.equal(p.get({name:'x.png',type:'image/png',size:21*1024*1024}),null);
  p.clear(); assert.deepEqual(revoked,['blob:1']); assert.equal(p.get(file),'blob:2'); p.clear();
});

test('video musical de carrusel: video y portada bastan, sin SRT ni guion',()=>{
 const r=recognize([{name:'carrusel.mp4',size:1024},{name:'carrusel.jpg',size:256}]);
 assert.equal(r.ok,true);assert.ok(r.carouselVideo.cover);assert.ok(!r.issues.some(i=>/SRT|GUION/.test(i.codigo)));
 const missing=recognize([{name:'carrusel.mp4',size:1024}]);assert.ok(missing.issues.some(i=>i.codigo==='CAR_SIN_PORTADA'));
});
