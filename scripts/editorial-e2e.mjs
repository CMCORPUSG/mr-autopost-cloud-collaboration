// E2E de navegador del flujo completo. Servidor real + motor oficial REAL de Codex (createOfficialPublishing) + Chrome (CDP).
// Redes, IA, YouTube y la base de datos son dobles locales: no se contacta ningún proveedor ni se publica nada real.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { createOfficialPublishing } from '../src/integration/official-publishing.js';
import { memoryStore, youtubeDouble, captionsFetch, CHANNEL } from './publishing-doubles.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, limit = 20000) {
  const until = Date.now() + limit;
  while (Date.now() < until) { try { const r = await fn(); if (r) return r; } catch { /* reintentar */ } await sleep(100); }
  throw Error('Tiempo agotado: ' + label);
}
const OWNER = 'clave-de-propietario-solo-para-pruebas-0001';
const fixture = new Map(), stamp = new Date().toISOString();
const vault = { get: (k) => structuredClone(fixture.get(k) ?? null), set: (k, v) => fixture.set(k, structuredClone(v)), remove: (k) => fixture.delete(k) };
let aiMode = 'ok', aiCalls = 0, transcriptions = 0;
const aiImages = [];
const accountFetch = async (url, opt = {}) => {
  const u = new URL(url);
  const ok = (data) => ({ ok: true, json: async () => data });
  if (u.pathname.endsWith('/audio/transcriptions')) { transcriptions++; return ok({ text: 'La testigo describe una luz sobre el puente.' }); }
  if (u.hostname === 'api.openai.com' && u.pathname.endsWith('/chat/completions')) {
    aiCalls++;
    if (aiMode === 'quota') return { ok: false, status: 429, json: async () => ({}) };
    const content = JSON.parse(opt.body).messages[1].content;
    const prompt = Array.isArray(content) ? content[0].text : content;
    aiImages.push(Array.isArray(content) ? content.length - 1 : 0);
    const nets = (/destino solicitado: ([a-z, ]+)\./.exec(prompt)?.[1] ?? '').split(', ').filter(Boolean);
    const copies = nets.map((network) => ({ network, title: `Propuesta ${network} ${aiCalls}`, description: `Texto propuesto para ${network}, pieza ${aiCalls}`, hashtags: ['#Tema'], hook: `Gancho ${network}`, cta: 'Comenta', keywords: ['clave'], seoTags: ['seo'], strategy: 'Serie', justification: 'Basado en el contenido', category: 'Misterio' }));
    return ok({ choices: [{ message: { content: JSON.stringify({ summary: 'ok', recommendations: [], uncertainty: ['sin tendencias'], copies }) } }], usage: { prompt_tokens: 100, completion_tokens: 100 } });
  }
  if (u.hostname === 'api.openai.com') return ok({ data: [{ id: 'gpt-4o-mini' }, { id: 'whisper-1' }] });
  if (u.pathname.endsWith('/channels')) return ok({ items: [{ id: CHANNEL, snippet: { title: 'Fixture' }, contentDetails: { relatedPlaylists: { uploads: 'fixture-uploads' } } }] });
  if (u.pathname.endsWith('/playlistItems')) return ok({ items: [] });
  if (u.pathname.endsWith('/me/accounts')) return ok({ data: [{ id: 'fixture-facebook', name: 'Fixture', instagram_business_account: { id: 'fixture-instagram', username: 'Fixture' } }] });
  throw Error('Solicitud no prevista en el doble: ' + u.hostname + u.pathname);
};
// La sesión de IA lee el almacén al arrancar el servidor; las redes se añaden después para comprobar el bloqueo.
fixture.set('ai', { gpt: { key: 'fixture-key', models: ['gpt-4o-mini', 'whisper-1'], testedModel: 'gpt-4o-mini', verifiedAt: stamp } });

let server = null;
const youtube = youtubeDouble();
const engine = createOfficialPublishing({ store: memoryStore(), youtube, vault, fetchImpl: captionsFetch(), idempotencySecret: 'h'.repeat(40),
  brandManager: { getBrand: (id) => server.brandManager.getBrand(id), listBrands: () => server.brandManager.listBrands() } });

const profile = await mkdtemp(join(tmpdir(), 'autopost-editorial-'));
server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch, officialPublishing: engine, ownerSecret: OWNER });
let browser, ws;
try {
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(process.env.CHROME_BIN || 'google-chrome', ['--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  const port = await waitFor(async () => Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]), 'puerto de Chrome', 30000);
  const tab = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((t) => t.type === 'page'), 'pestaña');
  ws = new WebSocket(tab.webSocketDebuggerUrl); await once(ws, 'open');
  const pending = new Map(), exceptions = [], violations = [];
  let id = 0;
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pending.delete(i)) reject(Error('CDP ' + method)); }, 20000).unref(); });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const f = pending.get(m.id); if (f) { pending.delete(m.id); m.error ? f.reject(Error(m.error.message)) : f.resolve(m.result); } }
    if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.source === 'security') violations.push(m.params.entry.text);
    if (m.method === 'Page.javascriptDialogOpening') cdp('Page.handleJavaScriptDialog', { accept: true, ...(m.params.type === 'prompt' ? { promptText: OWNER } : {}) }).catch(() => {});
  });
  const ev = async (expression) => { const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click(); true`);
  const choose = (sel, value) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  const text = () => ev("document.querySelector('main').textContent");
  const count = (sel) => ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const go = async (route) => { await ev(`location.hash='${route}'`); await waitFor(() => ev(`document.querySelector('main').dataset.route==='${route}'`), 'ruta ' + route); };
  const idle = () => waitFor(() => ev("!!document.querySelector('.schedule-piece') && !document.querySelector('[data-action=schedule-regenerate]').disabled"), 'cronograma listo', 60000);

  // Lote: 8 videos + video del carrusel + 10 láminas. Videos 1–7 y el del carrusel con SRT ES+EN; el 8 sin texto, con audio real.
  let recorded = null;
  const record = (audio) => ev(`(async()=>{const c=document.createElement('canvas');c.width=540;c.height=960;const g=c.getContext('2d');const stream=c.captureStream(10);let ac,osc;
    if(${audio}){ac=new AudioContext();await ac.resume();osc=ac.createOscillator();const out=ac.createMediaStreamDestination();osc.connect(out);osc.start();stream.addTrack(out.stream.getAudioTracks()[0]);}
    const type=['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4;codecs=avc1.42E01E','video/mp4','video/webm'].find(t=>MediaRecorder.isTypeSupported(t)&&(${audio}||!t.includes('mp4a')));
    const rec=new MediaRecorder(stream,{mimeType:type});const parts=[];rec.ondataavailable=e=>parts.push(e.data);const done=new Promise(r=>rec.onstop=r);rec.start();
    for(let i=0;i<36;i++){g.fillStyle=i%2?'#7a1f1f':'#1f3a7a';g.fillRect(0,0,540,960);await new Promise(r=>setTimeout(r,100));}
    rec.stop();await done;osc?.stop();await ac?.close();const b=new Uint8Array(await new Blob(parts).arrayBuffer());let t='';for(let i=0;i<b.length;i+=32768)t+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(t);})()`);
  const loadBatch = async () => {
    await go('carga');
    await waitFor(() => ev("!!document.querySelector('#folder')"), 'selector de carpeta');
    recorded ??= { silent: await record(false), voice: await record(true) };
    await ev(`(async()=>{const dt=new DataTransfer();const c=document.createElement('canvas');c.width=16;c.height=16;const img=await new Promise(r=>c.toBlob(r,'image/png'));
      const bytes=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));const mp4=(data,name)=>dt.items.add(new File([data],name,{type:'video/mp4'}));
      const srt=t=>'1\\n00:00:00,000 --> 00:00:02,000\\n'+t+'\\n';
      mp4(bytes('${recorded.silent}'),'video 1.mp4');for(let i=2;i<=7;i++)mp4('video-numero-'+i+'x'.repeat(i),'video '+i+'.mp4');mp4(bytes('${recorded.voice}'),'video 8.mp4');
      for(let i=1;i<=7;i++){dt.items.add(new File([srt('Historia numero '+i+' sobre un misterio distinto.')],'reel '+i+' español.srt'));dt.items.add(new File([srt('Story number '+i+'.')],'reel '+i+' english.srt'));}
      mp4('video-del-carrusel','carrusel.mp4');dt.items.add(new File([srt('Resumen del carrusel.')],'carrusel español.srt'));dt.items.add(new File([srt('Carousel summary.')],'carrusel english.srt'));
      dt.items.add(new File(['El carrusel resume las pistas del caso en diez laminas.'],'guion carrusel.txt',{type:'text/plain'}));
      for(let i=1;i<=10;i++)dt.items.add(new File([img],String(i).padStart(3,'0')+'.png',{type:'image/png'}));
      const input=document.querySelector('#folder');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
    await waitFor(() => ev("document.querySelectorAll('.video-review-card').length===9 && document.querySelector('#loadMsg').textContent!=='Analizando…'"), '9 videos identificados', 40000);
    await click('[data-action="wizard:5"]');
    await waitFor(() => ev("!!document.querySelector('#consent')"), 'revisión de archivos y destinos', 40000);
  };
  const approveBatch = async () => {
    await ev("const c=document.querySelector('#consent'); if(!c.checked)c.click(); true");
    await waitFor(() => ev("!!document.querySelector('[data-action=schedule-start]:not(:disabled)')"), 'botón de aprobar lote');
    await click('[data-action=schedule-start]');
    await waitFor(() => ev("location.hash==='#calendario' && !!document.querySelector('.schedule-piece')"), 'redirección al cronograma');
    await idle();
  };
  const youtubeOptions = async () => { await choose('#ytVisibility', 'public'); await choose('#ytAudience', 'no'); await choose('#ytSynthetic', 'no'); };
  const ready = () => count('.schedule-platform-card[data-category=ready]');
  const dateFromNow = (days) => ev(`new Intl.DateTimeFormat('en-CA',{timeZone:'America/Lima'}).format(new Date(Date.now()+${days}*86400000))`);

  await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: origin });
  await waitFor(() => ev("document.querySelectorAll('#nav a').length>0"), 'app');

  await go('carga');
  await waitFor(async () => (await text()).includes('Requisitos obligatorios'), 'compuerta');
  assert.equal(await ev("!!document.querySelector('#folder')"), false);
  console.log('1. Sin cuentas verificadas no se puede cargar');

  fixture.set('social:demo:youtube', { platform: 'youtube', token: 'fixture-token', accounts: [{ id: CHANNEL, name: 'Fixture' }], verifiedAt: stamp });
  for (const p of ['facebook', 'instagram']) fixture.set('social:demo:' + p, { platform: p, token: 'fixture-token', accounts: [{ id: 'fixture-' + p, name: 'Fixture' }], verifiedAt: stamp });
  await go('canales');
  await waitFor(async () => (await text()).includes('Fixture'), 'marca detectada');
  await go('carga');
  await waitFor(() => ev("!!document.querySelector('[data-action=gate-check]') || !!document.querySelector('#folder')"), 'estado de compuerta');
  await ev("document.querySelector('[data-action=gate-check]')?.click(); true");
  await waitFor(() => ev("!!document.querySelector('#folder')"), 'compuerta abierta');
  console.log('2. Con cuenta verificada y modelo probado se habilita');

  await loadBatch();
  await approveBatch();
  const tomorrow = await dateFromNow(1), later = await dateFromNow(5);
  assert.equal(await ev("document.querySelector('#autoScheduleDate').value"), tomorrow, 'mañana por defecto');
  assert.equal(await count('.schedule-piece'), 10);
  let page = await text();
  assert.ok(page.includes('Propuesta facebook') && page.includes('Propuesta youtube') && page.includes('Justificación'));
  assert.equal(transcriptions, 1, 'solo el video sin subtítulos ni guion se transcribe');
  assert.ok(page.includes('audio transcrito automáticamente') && page.includes('audio no transcrito: había subtítulos o guion'));
  assert.ok(aiImages.includes(10), 'las diez láminas'); assert.ok(aiImages.includes(3), 'fotogramas reales');
  assert.ok(page.includes('No hay motor oficial de publicación para Facebook'));
  assert.ok(page.includes('Carrusel de imágenes no admitido en YouTube'));
  assert.ok(page.includes('estrategia inicial provisional'));
  assert.equal(await ready(), 0); assert.equal(await ev("document.querySelector('[data-action=schedule-approve]').disabled"), true);
  const firstCalls = aiCalls;
  console.log(`3. Redirección, 10 piezas, audio transcrito y análisis visual (${firstCalls} llamadas de texto, 1 de audio, simuladas)`);

  await choose('#autoScheduleDate', later); await sleep(200); await idle();
  assert.ok((await text()).includes('America/Lima · ' + later));
  assert.deepEqual([aiCalls, transcriptions], [firstCalls, 1], 'cambiar la fecha no vuelve a llamar a la IA');
  console.log('4. Cambio de fecha recalcula sin nuevas llamadas');

  await youtubeOptions();
  await waitFor(async () => (await ready()) === 8, '8 videos de YouTube listos (el 8 no tiene SRT; el carrusel de imágenes no aplica)', 30000);
  assert.equal(await count('.schedule-platform-card'), 30, 'los excluidos siguen a la vista');
  assert.ok((await text()).includes('YouTube requiere subtítulos SRT en español e inglés'));
  assert.equal(await ev("document.querySelector('[data-action=schedule-approve]').disabled"), true, 'falta aprobar el subconjunto');
  await click('#scheduleAccept');
  await waitFor(() => ev("!document.querySelector('[data-action=schedule-approve]').disabled"), 'aprobación habilitada');
  await click('[data-action=schedule-approve]');
  await waitFor(async () => (await text()).includes('8 con programación confirmada por YouTube'), 'motor oficial', 60000);
  assert.deepEqual([youtube.calls.begin, youtube.calls.transfer, youtube.calls.schedule], [8, 8, 8]);
  const original = Buffer.from(recorded.silent, 'base64');
  assert.ok(youtube.uploads.some((u) => u.equals(original)), 'el motor recibió los bytes originales exactos');
  assert.equal(await count('.schedule-platform-card[data-category=confirmed]'), 8);
  assert.equal(await ready(), 0, 'lo confirmado no se vuelve a enviar');
  assert.ok(!/Publicación confirmada|Publicado (confirmado)|ya se publicó/.test(await text()), 'programado no es publicado');
  console.log('5. APROBAR Y PROGRAMAR TODO contra el motor de Codex: 8 programados con evidencia (proveedor simulado)');

  const clash = await ev(`(()=>{const rows=[...document.querySelectorAll('.schedule-platform-card.schedule-facebook')];const a=rows[0].querySelector('input[type=time]'),b=rows[1].querySelector('input[type=time]');b.value=a.value;b.dispatchEvent(new Event('change',{bubbles:true}));return a.value;})()`);
  await waitFor(() => ev("!!document.querySelector('.schedule-conflict') || document.querySelector('main').textContent.includes('Demasiado cerca') || document.querySelectorAll('.schedule-platform-card.schedule-facebook[data-category=permission]').length>0"), 'edición aplicada');
  await ev(`(()=>{const t=document.querySelector('.schedule-platform-card.schedule-instagram input[type=text]');t.value='Mi título manual';t.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await waitFor(async () => (await text()).includes('Mi título manual'), 'título manual');
  console.log(`6. Edición opcional aplicada (${clash})`);

  await click('[data-action=schedule-save]');
  await waitFor(async () => (await text()).includes('Borrador guardado en este navegador'), 'guardado');
  const stored = await ev("Object.entries(localStorage).filter(([k])=>k.startsWith('mr-autopost-schedule-draft')).map(([,v])=>v).join('')");
  assert.ok(stored.includes('Mi título manual') && !/video-numero-|Historia numero|00:00:00|pistas del caso|luz sobre el puente/.test(stored), 'solo metadatos');
  await cdp('Page.reload'); await sleep(500);
  await waitFor(() => ev("document.querySelectorAll('#nav a').length>0"), 'recarga');
  await go('calendario');
  await ev("document.querySelector('[data-action=gate-check]')?.click(); true");
  await waitFor(async () => (await text()).includes('Borrador guardado'), 'tarjeta de borrador', 40000);
  await loadBatch();
  await go('calendario');
  await waitFor(() => ev("!!document.querySelector('[data-action=draft-restore]:not(:disabled)')"), 'originales disponibles');
  const before = [aiCalls, transcriptions];
  await click('[data-action=draft-restore]');
  await waitFor(() => ev("location.hash==='#carga' && !!document.querySelector('#consent')"), 'revisión antes de aprobar', 40000);
  await approveBatch();
  assert.deepEqual([aiCalls, transcriptions], before, 'recuperar no vuelve a llamar a la IA');
  assert.ok((await text()).includes('Mi título manual'));
  console.log('7. Borrador verificado por huella y recuperado tras recargar, sin nuevas llamadas');

  await youtubeOptions();
  await waitFor(async () => (await ready()) === 8, 'listos de nuevo', 30000);
  await click('#scheduleAccept');
  await waitFor(() => ev("!document.querySelector('[data-action=schedule-approve]').disabled"), 'aprobación habilitada');
  const account = vault.get('social:demo:youtube'), uploads = youtube.calls.begin;
  fixture.set('social:demo:youtube', { ...account, accounts: [{ id: 'UC' + 'z'.repeat(22), name: 'Otra' }] });
  await click('[data-action=schedule-approve]');
  await waitFor(async () => /No se envió|Cambió una cuenta/.test(await text()), 'cambio de cuenta detectado', 40000);
  assert.equal(youtube.calls.begin, uploads, 'con la cuenta cambiada no se transfiere nada');
  assert.equal(await count('.schedule-platform-card'), 30, 'ningún destino desaparece');
  fixture.set('social:demo:youtube', account);
  console.log('8. Cambio de cuenta antes de aprobar: nada transferido');

  const budget = fixture.get('ai-budget');
  assert.ok(budget.totals.calls >= firstCalls + 1 && !JSON.stringify(budget).includes('luz sobre el puente'), 'consumo persistido sin contenido');
  aiMode = 'quota';
  await click('[data-action=schedule-regenerate]');
  await waitFor(async () => (await text()).includes('agotó su cuota') || (await text()).includes('No quedó ningún proveedor'), 'fallo de cuota', 60000);
  assert.ok(!(await text()).includes('Propuesta facebook'));
  console.log('9. Consumo persistido; cuota agotada informada sin respuestas inventadas');

  await mkdir('visual-check', { recursive: true });
  for (const [theme, width] of [['dark', 1280], ['light', 1280], ['dark', 375], ['light', 375]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await click(`[data-theme-choice=${theme}]`);
    await ev("document.querySelectorAll('.schedule-piece details').forEach(d=>d.open=true); true");
    await sleep(300);
    assert.equal(await ev('document.documentElement.scrollWidth > innerWidth + 2'), false, `desborde ${theme} ${width}`);
    const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(`visual-check/editorial-${theme}-${width}.png`, Buffer.from(shot.data, 'base64'));
  }
  console.log('10. Sin desbordes en claro/oscuro, 1280 y 375 px');
  assert.deepEqual(exceptions, []); assert.deepEqual(violations, []);
  console.log('E2E editorial aprobado: sin excepciones ni violaciones de CSP.');
} finally {
  ws?.close(); if (browser) { browser.kill(); await Promise.race([once(browser, 'exit').catch(() => {}), sleep(3000)]); }
  server.closeAllConnections(); server.close(); await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
