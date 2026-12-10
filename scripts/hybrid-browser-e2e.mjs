// Real Browser E2E: clicks "APROBAR Y PROGRAMAR TODO" in the real UI against injected fake HTTP providers
// covering all 4 networks (Facebook, Instagram, TikTok, YouTube YT-01 + YT-02 Community assisted). Zero real API calls.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, limit = 30000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch {}
    await wait(120);
  }
  throw Error('HYBRID_BROWSER_E2E_TIMEOUT');
}

function findBrowserBin() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return 'google-chrome';
}

const workDir = await mkdtemp(join(tmpdir(), 'mr-hybrid-e2e-'));
const profileDir = join(workDir, 'chrome-profile');
const vaultPath = join(workDir, 'connections.enc');
const vaultKey = randomBytes(32);
const ownerSecret = 'e2e-owner-secret-at-least-32-characters-long';
const nowIso = new Date().toISOString();

const vault = createEncryptedVault({ path: vaultPath, key: vaultKey });
vault.set('social:demo:facebook', {
  platform: 'facebook',
  token: 'e2e-fb-token-123456',
  version: 'v27.0',
  accounts: [{ id: 'FB-E2E', name: 'E2E Brand FB' }],
  profiles: [{ platform: 'facebook', id: 'FB-E2E', name: 'E2E Brand FB', followers: 1200, updatedAt: nowIso }],
  verifiedAt: nowIso
});
const YT_CH_E2E = 'UC' + 'E2E0000000000000000001';
vault.set('social:demo:youtube', {
  platform: 'youtube',
  token: 'e2e-yt-token-123456',
  version: 'v27.0',
  accounts: [{ id: YT_CH_E2E, name: 'E2E Brand YT' }],
  profiles: [{ platform: 'youtube', id: YT_CH_E2E, name: 'E2E Brand YT', followers: 5400, posts: 12, views: 88000, updatedAt: nowIso }],
  oauth: {
    clientId: 'e2e.apps.googleusercontent.com',
    clientSecret: 'e2e-secret-1234',
    refreshToken: 'e2e-refresh-1',
    scopes: [
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.force-ssl'
    ],
    expiresAt: Date.now() + 3600_000
  },
  verifiedAt: nowIso
});
vault.set('ai:gemini', {
  provider: 'gemini',
  apiKey: 'e2e-gemini-key-123456',
  testedModel: 'gemini-2.5-flash',
  models: ['gemini-2.5-flash'],
  testedAt: nowIso,
  verifiedAt: nowIso,
  capabilities: { text: true, vision: true, audio: false }
});

const hits = { fbReel: 0, fbCarousel: 0, igPost: 0, ttCreatorInfo: 0, ttPost: 0, ytVideo: 0, ytCaptions: 0, ytSchedule: 0 };
let seq = 0;
const ytCaptions = [];

const accountFetch = async (url, opts = {}) => {
  // Gemini AI mock: /models metadata check + generateContent for Cronograma copy
  if (url.includes('generativelanguage.googleapis.com')) {
    if (url.includes('/models') && (!opts.method || opts.method === 'GET')) {
      return {
        ok: true,
        json: async () => ({
          models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }]
        })
      };
    }
    const copies = ['facebook', 'instagram', 'tiktok', 'youtube'].map((network) => ({
      network,
      title: `Titulo E2E ${network} ${++seq}`,
      description: `Descripcion editorial verificada para ${network} numero ${seq}`,
      hashtags: ['#Editorial', `#${network}`],
      hook: 'Gancho inicial',
      cta: 'Comenta tu opinion',
      keywords: ['editorial', network],
      seoTags: ['e2e', network],
      strategy: 'Distribucion multicanal',
      justification: 'Prueba E2E determinista',
      category: 'documental'
    }));
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ copies }) }] } }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 150, totalTokenCount: 250 }
      })
    };
  }
  // Zernio
  if (url === 'https://api.zernio.com/v1/content-retention') return { ok: true, json: async () => ({ mode: 'none' }) };
  if (url === 'https://api.zernio.com/v2/accounts') {
    return {
      ok: true,
      json: async () => ({
        plan: 'free',
        accountLimit: 2,
        accounts: [
          { id: 'IG-E2E', platform: 'instagram', username: 'e2e.ig', displayName: 'E2E IG', isActive: true },
          { id: 'TT-E2E', platform: 'tiktok', username: 'e2ett', displayName: 'E2E TT', isActive: true }
        ]
      })
    };
  }
  if (url === 'https://api.zernio.com/v1/accounts/TT-E2E/tiktok/creator-info') {
    hits.ttCreatorInfo++;
    return { ok: true, json: async () => ({ privacyLevels: ['PUBLIC_TO_EVERYONE'], commentDisabled: false, duetDisabled: false, stitchDisabled: false }) };
  }
  if (url === 'https://api.zernio.com/v1/media/presign') {
    const n = ++seq;
    return { ok: true, json: async () => ({ uploadUrl: `https://uploads.zernio.com/u/${n}`, publicUrl: `https://cdn.zernio.com/m/${n}.bin` }) };
  }
  if (url.startsWith('https://uploads.zernio.com/')) return { ok: true, json: async () => ({}) };
  if (url === 'https://api.zernio.com/v2/posts' && opts.method === 'POST') {
    const b = JSON.parse(opts.body);
    const plat = b.platforms?.[0]?.platform;
    if (plat === 'instagram') hits.igPost++;
    if (plat === 'tiktok') hits.ttPost++;
    return { ok: true, json: async () => ({ id: `ZPOST-${plat}-${++seq}`, status: 'scheduled' }) };
  }
  // Facebook
  if (url.includes('/me/permissions')) {
    return { ok: true, json: async () => ({ data: [{ permission: 'pages_manage_posts', status: 'granted' }, { permission: 'pages_read_engagement', status: 'granted' }] }) };
  }
  if (url.includes('/me/accounts')) {
    return { ok: true, json: async () => ({ data: [{ id: 'FB-E2E', name: 'E2E Brand FB', access_token: 'fb-page-tok-e2e', is_published: true }] }) };
  }
  if (url.includes('/video_reels')) {
    const isStart = String(opts.body ?? '').includes('"start"');
    if (!isStart) hits.fbReel++;
    return { ok: true, json: async () => isStart ? { video_id: `FBV-${++seq}`, upload_url: `https://rupload.facebook.com/v27.0/FBV-${seq}` } : { success: true, post_id: `FBP-${++seq}` } };
  }
  if (url.startsWith('https://rupload.facebook.com/')) return { ok: true, json: async () => ({ success: true }) };
  if (url.includes('/FB-E2E/photos')) return { ok: true, json: async () => ({ id: `FBPH-${++seq}` }) };
  if (url.includes('/FB-E2E/feed')) { hits.fbCarousel++; return { ok: true, json: async () => ({ id: `FBFD-${++seq}` }) }; }
  // YouTube
  if (url.includes('youtube/v3/channels')) return { ok: true, json: async () => ({ items: [{ id: YT_CH_E2E, snippet: { title: 'E2E Brand YT' }, statistics: { subscriberCount: '5400', videoCount: '12', viewCount: '88000' } }] }) };
  if (url.includes('youtube/v3/search') || url.includes('youtube/v3/playlistItems')) return { ok: true, json: async () => ({ items: [] }) };
  if (url.includes('youtubeanalytics.googleapis.com')) return { ok: true, json: async () => ({ rows: [] }) };
  if (url.includes('/upload/youtube/v3/videos?uploadType=resumable')) {
    return { ok: true, headers: { get: (h) => h.toLowerCase() === 'location' ? `https://youtube.googleapis.com/upload/youtube/v3/videos?upload_id=e2e${++seq}` : null }, json: async () => ({}) };
  }
  if (url.includes('upload_id=e2e')) { hits.ytVideo++; return { ok: true, json: async () => ({ id: 'YTE2EVID001' }) }; }
  if (url.includes('/upload/youtube/v3/captions')) {
    hits.ytCaptions++;
    const lang = String(opts.body ?? '').includes('"language":"en"') ? 'en' : 'es';
    const item = { id: `CAP-${lang}-${++seq}`, snippet: { language: lang, status: 'serving', trackKind: 'standard' } };
    ytCaptions.push(item);
    return { ok: true, json: async () => item };
  }
  if (url.includes('youtube/v3/captions?')) return { ok: true, json: async () => ({ items: [...ytCaptions] }) };
  if (url.includes('/upload/youtube/v3/thumbnails/set')) return { ok: true, json: async () => ({ items: [] }) };
  if (url.includes('youtube/v3/videos?part=snippet')) return { ok: true, json: async () => ({ items: [{ id: 'YTE2EVID001', snippet: { channelId: YT_CH_E2E }, status: { privacyStatus: 'private' } }] }) };
  if (url.includes('youtube/v3/videos?part=status')) {
    hits.ytSchedule++;
    const b = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ id: 'YTE2EVID001', status: { privacyStatus: 'private', publishAt: b.status.publishAt } }) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

const server = createSimulationHttpServer({
  demoOnly: true,
  localAccountCheck: true,
  credentialVault: vault,
  accountFetch,
  ownerSecret
});

let chrome, ws, closeBrowser;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  // Pre-connect Zernio via local HTTP API so IG + TT are linked to the real brand
  const boot = await fetch(`${origin}/api/v1/demo/bootstrap`);
  const { csrf } = await boot.json();
  const cookie = boot.headers.get('set-cookie').split(';')[0];
  const brands = (await (await fetch(`${origin}/api/v1/local/brands`, { headers: { cookie } })).json()).brands;
  const brandId = brands[0].id;
  const zRes = await fetch(`${origin}/api/v1/local/zernio/action`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin },
    body: JSON.stringify({ action: 'connect', apiKey: 'zernio_e2e_key_123456', tempStorageConsent: true, brandId })
  });
  assert.equal(zRes.status, 200);

  // Connect and test Gemini AI via the real local HTTP endpoint
  const aiSave = await fetch(`${origin}/api/v1/local/ai-connection`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin },
    body: JSON.stringify({ action: 'connect', provider: 'gemini', key: 'AIza' + 'SyE2ETestKey1234567890123456789' })
  });
  assert.equal(aiSave.status, 200, `AI save failed: ${await aiSave.clone().text()}`);
  const aiTest = await fetch(`${origin}/api/v1/local/ai-connection`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin },
    body: JSON.stringify({ action: 'test', provider: 'gemini', model: 'gemini-2.5-flash', confirmed: true })
  });
  assert.equal(aiTest.status, 200, `AI test failed: ${await aiTest.clone().text()}`);

  // Run connection monitor sweep so workflow-readiness confirms all 4 social networks + Gemini as verified ON
  await server.connectionMonitor.sweepConfigured();
  const readyCheck = await (await fetch(`${origin}/api/v1/local/workflow-readiness?channelId=${encodeURIComponent(brandId)}`, { headers: { cookie } })).json();
  assert.equal(readyCheck.ready, true, `Workflow readiness must be true before E2E UI flow: ${JSON.stringify(readyCheck)}`);
  assert.deepEqual(readyCheck.social.filter(s => s.ready).map(s => s.provider).sort(), ['facebook', 'instagram', 'tiktok', 'youtube']);

  const browserBin = findBrowserBin();
  chrome = spawn(browserBin, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run',
    '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, 'about:blank'
  ], { stdio: 'ignore' });

  const port = await until(async () => Number((await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')).split('\n')[0]));
  const tab = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page'));
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await once(ws, 'open');

  const pending = new Map();
  let msgId = 0;
  ws.addEventListener('message', (e) => {
    const data = JSON.parse(e.data);
    const task = pending.get(data.id);
    if (task) {
      pending.delete(data.id);
      data.error ? task.reject(Error(data.error.message)) : task.resolve(data.result);
    }
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.delete(id)) reject(Error(`CDP_TIMEOUT:${method}`)); }, 15000).unref();
  });
  closeBrowser = async () => { ws.send(JSON.stringify({ id: ++msgId, method: 'Browser.close' })); await wait(300); };

  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Page.navigate', { url: `${origin}/#carga` });
  await until(async () => (await cdp('Runtime.evaluate', { expression: 'document.readyState === "complete" && !!document.querySelector("#pickFiles")', returnByValue: true })).result.value);

  // Stub confirm & prompt for unattended E2E execution of the real UI flow
  await cdp('Runtime.evaluate', {
    expression: `window.confirm = () => true; window.prompt = () => ${JSON.stringify(ownerSecret)};`
  });

  // 1. Load 1 MP4 video + cover + ES/EN SRTs + 10 ordered carousel images into the real file input
  const uploadResult = await cdp('Runtime.evaluate', {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      const srt = '1\\n00:00:00,000 --> 00:00:02,000\\nHola mundo E2E\\n';
      const canvas = document.createElement('canvas');
      canvas.width = 4; canvas.height = 4;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#3366ff'; ctx.fillRect(0, 0, 4, 4);
      const jpgBlob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
      const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109,0,0,2,0,105,115,111,109,109,112,52,49])], '01_video.mp4', { type: 'video/mp4' }));
      dt.items.add(new File([jpgBytes], '01_video.jpg', { type: 'image/jpeg' }));
      dt.items.add(new File([srt], '01_video.es.srt', { type: 'text/plain' }));
      dt.items.add(new File([srt], '01_video.en.srt', { type: 'text/plain' }));
      for (let i = 1; i <= 10; i++) {
        const b = new Uint8Array(jpgBytes.length + 1);
        b.set(jpgBytes, 0); b[jpgBytes.length] = i;
        dt.items.add(new File([b], String(i).padStart(3, '0') + '.jpg', { type: 'image/jpeg' }));
      }
      const input = document.getElementById('pickFiles');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return dt.files.length;
    })()`
  });
  assert.equal(uploadResult.result.value, 14);

  // Wait for hashing/recognition and jump to wizard step 5 (Publicaciones & Aprobación)
  await until(async () => (await cdp('Runtime.evaluate', { expression: 'document.body.textContent.includes("1 videos") && document.body.textContent.includes("10 imágenes")', returnByValue: true })).result.value);
  await cdp('Runtime.evaluate', { expression: 'document.querySelector("[data-action=\\"wizard:5\\"]")?.click()' });
  await until(async () => (await cdp('Runtime.evaluate', { expression: '!!document.querySelector("[data-action=\\"schedule-start\\"]")', returnByValue: true })).result.value);

  // Check consent and click APROBAR LOTE E IR A CRONOGRAMA
  await cdp('Runtime.evaluate', {
    expression: `(() => {
      const cb = document.querySelector('input[data-action="consent"]');
      if (cb && !cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
      document.querySelector('[data-action="schedule-start"]').click();
    })()`
  });

  // Wait for Cronograma AI preparation to finish and render YouTube options + scheduleAccept + APROBAR Y PROGRAMAR TODO
  try {
    await until(async () => (await cdp('Runtime.evaluate', {
      expression: '!!document.getElementById("ytVisibility") && !!document.getElementById("scheduleAccept") && document.body.textContent.includes("IA oficial preparó textos")',
      returnByValue: true
    })).result.value, 30000);
  } catch (err) {
    const snap = await cdp('Runtime.evaluate', { expression: 'document.body.textContent.slice(0, 1200)', returnByValue: true });
    throw Error(`CRONOGRAMA_WAIT_FAILED: ${snap.result.value}`);
  }

  // Select mandatory YouTube options, check scheduleAccept, and CLICK THE REAL "APROBAR Y PROGRAMAR TODO" BUTTON!
  const clickEval = await cdp('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const setSel = (id, val) => { const el = document.getElementById(id); if (!el) throw new Error('MISSING:' + id); el.value = val; el.dispatchEvent(new Event('change', { bubbles: true })); };
      setSel('ytVisibility', 'public');
      setSel('ytAudience', 'no');
      setSel('ytSynthetic', 'no');
      const accept = document.getElementById('scheduleAccept');
      if (!accept) throw new Error('MISSING_ACCEPT');
      if (!accept.checked) { accept.checked = true; accept.dispatchEvent(new Event('change', { bubbles: true })); }
      const excl = [...document.querySelectorAll('.note-list li')].map(li => li.textContent);
      const btn = document.querySelector('[data-action="schedule-approve"]');
      if (!btn || btn.disabled) return { clicked: false, excl };
      btn.click();
      return { clicked: true, excl };
    })()`
  });
  if (clickEval.exceptionDetails) throw Error(`CLICK_EXCEPTION: ${JSON.stringify(clickEval.exceptionDetails)}`);
  assert.equal(clickEval.result.value?.clicked, true, `Approve button disabled! Notes: ${JSON.stringify(clickEval.result.value?.excl)}`);

  // Wait for execution across all 4 networks to complete and render both official confirmation and YT-02 Studio button!
  let finalText;
  try {
    finalText = await until(async () => {
      const r = await cdp('Runtime.evaluate', {
        expression: 'document.body.textContent.includes("confirmados por API oficial") && document.body.textContent.includes("Abrir YouTube Studio Comunidad") ? document.body.textContent : ""',
        returnByValue: true
      });
      return r.result.value || null;
    }, 20000);
  } catch {
    const snap = await cdp('Runtime.evaluate', { expression: 'document.body.textContent', returnByValue: true });
    throw Error(`FINAL_WAIT_FAILED hits=${JSON.stringify(hits)} text=${String(snap.result.value).slice(0, 1500)}`);
  }

  const noticeLine = finalText.match(/\d+ confirmados por API oficial[^.]*\./)?.[0] ?? finalText.slice(600, 1200);
  assert.ok(finalText.includes('7 confirmados por API oficial'), `Expected 7 API-confirmed destinations, got notice="${noticeLine}" hits=${JSON.stringify(hits)}`);
  assert.ok(finalText.includes('1 asistidos pendientes de confirmación manual'), 'Expected 1 YT-02 assisted manual destination');
  assert.equal(hits.fbReel, 1, 'Facebook Reel (FB-01) must execute');
  assert.equal(hits.fbCarousel, 1, 'Facebook 10-image Carousel (FB-02) must execute');
  assert.equal(hits.igPost, 2, 'Instagram Reel (IG-01) + Carousel (IG-02) must execute');
  assert.ok(hits.ttCreatorInfo >= 2, 'TikTok creator-info must be checked');
  assert.equal(hits.ttPost, 2, 'TikTok Video (TT-01) + Carousel (TT-02) must execute');
  assert.equal(hits.ytVideo, 1, 'YouTube Short (YT-01) must upload');
  assert.equal(hits.ytCaptions, 2, 'YouTube Short (YT-01) must upload BOTH ES and EN SRT captions');
  assert.equal(hits.ytSchedule, 1, 'YouTube Short (YT-01) must schedule');

  process.stdout.write(`Hybrid 4-network Browser E2E PASSED! Hits: ${JSON.stringify(hits)}\n`);
} finally {
  try { await closeBrowser?.(); } catch {}
  try { ws?.close(); } catch {}
  try { chrome?.kill(); if (chrome?.exitCode === null) await once(chrome, 'exit'); } catch {}
  server.connectionMonitor?.stop();
  await new Promise((r) => server.close(r));
  for (let attempt = 0; attempt < 15; attempt++) {
    try { await rm(workDir, { recursive: true, force: true }); break; }
    catch (err) { if (!['EBUSY', 'ENOTEMPTY', 'EPERM'].includes(err.code) || attempt === 14) break; await wait(250); }
  }
}
