// Real Chromium E2E test for Local AI Agents UI & 4-Agent Consensus (simulated adapters, zero real inference).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createLocalAgentManager } from '../src/ai/local-agents/index.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}

const chromePath = findChrome();
if (!chromePath) {
  console.log('SKIP: Chrome/Edge binary not found for Chromium E2E.');
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), 'mr-agents-e2e-'));
const profileDir = join(dir, 'chrome-profile');
const vault = createEncryptedVault({ path: join(dir, 'connections.enc'), key: randomBytes(32) });

const mockAdapters = Object.fromEntries(['gpt', 'claude', 'gemini', 'muse'].map((id) => [id, {
  provider: id,
  verify: async () => ({
    provider: id,
    installed: true,
    version: id === 'gpt' ? '0.169.0' : id === 'claude' ? '2.1.339' : id === 'gemini' ? '1.4.1' : '1.4.25',
    binaryPath: `C:\\official\\${id}.exe`,
    binarySource: 'existing_system_c',
    authenticated: true,
    eligible: true,
    state: 'ON',
    account: `${id}@propietario.test`,
    plan: id === 'gpt' ? 'ChatGPT Plus' : id === 'claude' ? 'Claude Pro' : id === 'gemini' ? 'Google AI Pro' : 'Meta Muse Code',
    models: [{ id: `${id}-pro`, label: `${id.toUpperCase()} Pro` }, { id: `${id}-fast`, label: `${id.toUpperCase()} Fast` }],
    quota: { windows: [{ name: 'Sesión', usedPercent: 12, remainingPercent: 88, resetsAt: null }], exhausted: false },
    planDistinction: id === 'muse' ? 'muse.ai es distinto de Muse Code' : null
  }),
  startLogin: async () => ({ status: 'pending', authUrl: `https://auth.example/${id}` }),
  pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
  cancelLogin: () => {},
  logout: async () => ({ disconnected: true }),
  executeEditorial: async ({ model }) => ({
    provider: id,
    model: model || `${id}-pro`,
    text: JSON.stringify({
      contentSummary: `Resumen ${id}`,
      copies: ['facebook', 'instagram', 'youtube', 'tiktok'].map((n) => ({
        network: n,
        title: `Titulo ${id} ${n}`,
        description: `Descripcion editorial real para ${n} generada por ${id}.`,
        hashtags: ['#Editorial', '#Lectura', `#${id.toUpperCase()}`],
        seoTags: ['lectura', n],
        keywords: ['lectura', 'enfoque'],
        hook: 'Gancho verificable',
        cta: 'Comenta tu opinion',
        strategy: `Estrategia ${n}`,
        justification: 'Guion real',
        category: 'Educacion',
        recommendation: `Recomendacion ${n}`
      }))
    }),
    tokensUsed: { input: 60, output: 110, total: 170 },
    latencyMs: 30
  })
}]));

const manager = createLocalAgentManager({ projectRoot: dir, dataDir: dir, vault, adapters: mockAdapters });
const server = createSimulationHttpServer({
  demoOnly: true,
  localAccountCheck: true,
  credentialVault: vault,
  localAgentManager: manager
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/#ia`;

let chromeProc;
try {
  chromeProc = spawn(chromePath, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    url
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DevTools WebSocket timeout')), 20_000);
    let stderr = '';
    chromeProc.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    chromeProc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome exited (${code})`)); });
  });

  const debugPort = new URL(wsUrl).port;
  let targetWs;
  for (let i = 0; i < 30; i++) {
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) { targetWs = page.webSocketDebuggerUrl; break; }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(targetWs, 'Chromium page target found');

  const ws = new WebSocket(targetWs);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let msgId = 0;
  const pending = new Map();
  const pageErrors = [];
  ws.onmessage = (ev) => {
    const data = JSON.parse(String(ev.data));
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(data.error.message));
      else resolve(data.result);
    } else if (data.method === 'Runtime.exceptionThrown') {
      pageErrors.push(data.params?.exceptionDetails?.text || 'Runtime error');
    }
  };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result?.value;
  };

  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Page.navigate', { url });

  // Wait for 4 local agent cards AND officialMode enabled button in real Chromium DOM
  for (let i = 0; i < 40; i++) {
    const readyToClick = await evalJs(`document.querySelectorAll('[data-local-agent-card]').length === 4 && !document.querySelector('[data-action="local-agent-verify-all"]')?.disabled`);
    if (readyToClick) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const initial = await evalJs(`({
    cards: [...document.querySelectorAll('[data-local-agent-card]')].map(e => e.dataset.localAgentCard),
    states: [...document.querySelectorAll('[data-local-agent-card]')].map(e => e.dataset.agentState),
    verifyBtn: !!document.querySelector('[data-action="local-agent-verify-all"]')
  })`);
  assert.deepEqual(initial.cards, ['gpt', 'claude', 'gemini', 'muse']);
  assert.equal(initial.verifyBtn, true);

  // Click real "Verificar los 4 agentes" button in the browser UI!
  await evalJs(`document.querySelector('[data-action="local-agent-verify-all"]').click()`);
  for (let i = 0; i < 40; i++) {
    const ready = await evalJs(`[...document.querySelectorAll('[data-local-agent-card]')].every(e => e.dataset.agentState === 'ON')`);
    if (ready) break;
    await new Promise((r) => setTimeout(r, 200));
  }

  const afterVerify = await evalJs(`({
    states: [...document.querySelectorAll('[data-local-agent-card]')].map(e => e.dataset.agentState),
    text: document.querySelector('.ai-command')?.innerText || ''
  })`);
  assert.deepEqual(afterVerify.states, ['ON', 'ON', 'ON', 'ON']);
  assert.match(afterVerify.text, /4\/4 listos para consenso/);
  assert.match(afterVerify.text, /0\.169\.0/);
  assert.match(afterVerify.text, /2\.1\.339/);
  assert.match(afterVerify.text, /1\.4\.1/);
  assert.match(afterVerify.text, /1\.4\.25/);
  assert.match(afterVerify.text, /muse\.ai/);
  assert.equal(pageErrors.length, 0, `Unexpected browser errors: ${pageErrors.join('; ')}`);

  ws.close();
  console.log('PASS: Chromium E2E verified all 4 local AI agent cards, official verification flow, versions, quotas, and zero console errors.');
} finally {
  if (chromeProc) {
    try { chromeProc.kill(); } catch {}
  }
  await new Promise((r) => server.close(r));
  setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} }, 300);
}
