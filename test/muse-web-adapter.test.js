import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  createMuseWebAdapter,
  ensureMuseWebRuntime,
  probeMuseWebRuntime,
  detectSystemBrowser,
  sanitizeMetadataField,
  sanitizeEmailField,
  createLocalAgentManager,
  createEditorialConsensusEngine,
  detectLocalAgent,
  installLocalAgent,
  MUSE_WEB_PORTAL_URL,
  DEFAULT_MUSE_WORKSPACE_URL,
  validateMuseWorkspaceUrl
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { renderLocalAgentsSection } from '../web/src/local-agents-panel.js';

function makeEditorialJson(provider, tag) {
  return JSON.stringify({
    contentSummary: `Resumen editorial real por ${provider}.`,
    copies: ['facebook', 'instagram', 'youtube', 'tiktok'].map((network) => ({
      network,
      title: `Lectura activa diaria en enfoque (${provider} ${network})`,
      description: `Guia practica de lectura activa para ${network} elaborada por ${provider} respetando la investigacion de Gemini sin exagerar metricas.`,
      hashtags: ['#Lectura', '#Enfoque', `#${tag}`],
      seoTags: ['lectura activa', 'aprendizaje', network],
      keywords: ['lectura', 'enfoque', 'habitos'],
      hook: 'Aplica diez minutos de lectura activa hoy mismo.',
      cta: 'Guarda esta guia y comparte tu proximo libro.',
      strategy: `Estrategia de ${provider} adaptada a ${network}.`,
      justification: 'Basado estrictamente en el guion y subtítulos reales.',
      category: 'Educacion',
      recommendation: `Mantener ritmo claro y subtítulos ES+EN en ${network}.`
    }))
  });
}

test('Muse AI Web runtime: initializes inside .runtime/agents/muse-web reusing browser with zero secret storage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-muse-web-rt-'));
  try {
    const before = probeMuseWebRuntime({ projectRoot: dir });
    assert.equal(before.installed, false);

    const installed = await installLocalAgent('muse', { confirmed: true, projectRoot: dir });
    assert.equal(installed.installed, true);
    assert.equal(installed.provider, 'muse');
    assert.ok(existsSync(join(dir, '.runtime', 'agents', 'muse-web', 'manifest.json')));
    assert.ok(existsSync(join(dir, '.runtime', 'agents', 'muse-web', 'open-muse-portal.mjs')));

    const manifest = JSON.parse(readFileSync(join(dir, '.runtime', 'agents', 'muse-web', 'manifest.json'), 'utf8'));
    assert.equal(manifest.mode, 'assisted_web_authorized');
    assert.equal(manifest.securityPolicy.storesPasswords, false);
    assert.equal(manifest.securityPolicy.exportsBrowserCookies, false);
    assert.equal(manifest.securityPolicy.usesStealthOrEvasion, false);
    assert.equal(manifest.securityPolicy.activatesBilling, false);

    const detected = await detectLocalAgent('muse', { projectRoot: dir });
    assert.equal(detected.installed, true);
    assert.equal(detected.meta.displayName, 'Muse AI Web');

    const browser = detectSystemBrowser({
      platform: 'win32',
      env: { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' },
      existsSyncImpl: (p) => p.includes('chrome.exe')
    });
    assert.equal(browser.name, 'Google Chrome');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Muse AI Web adapter: login, session confirmation, vault persistence, expiry detection, quota block, switch & disconnect, zero invented data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-muse-web-adp-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  let clock = Date.parse('2026-12-08T10:00:00Z');
  let portalOnline = true;
  let openedUrl = null;

  const fetchImpl = async (url) => {
    assert.equal(url, MUSE_WEB_PORTAL_URL);
    if (!portalOnline) throw new Error('ECONNREFUSED');
    return { status: 200, ok: true };
  };

  try {
    ensureMuseWebRuntime({ projectRoot: dir });

    // Reject secret/cookie injection in metadata fields
    assert.throws(() => sanitizeMetadataField('Bearer eyJhbGciOiJIUzI1NiJ9.abcdef'), (e) => e.code === 'MUSE_WEB_SECRET_FORBIDDEN');
    assert.throws(() => sanitizeMetadataField('sessionid=abc123456'), (e) => e.code === 'MUSE_WEB_SECRET_FORBIDDEN');
    assert.throws(() => sanitizeMetadataField('password=mysecret'), (e) => e.code === 'MUSE_WEB_SECRET_FORBIDDEN');
    assert.throws(() => sanitizeEmailField('not-an-email'), (e) => e.code === 'MUSE_WEB_INVALID_EMAIL');

    const adapter = createMuseWebAdapter({
      projectRoot: dir,
      vault,
      fetchImpl,
      now: () => clock,
      sessionTtlMs: 2 * 60 * 60 * 1000,
      openPortalImpl: async ({ portalUrl }) => { openedUrl = portalUrl; return { opened: true, method: 'test_browser' }; }
    });

    // Initially disconnected (never simulates ON)
    const v0 = await adapter.verify({ liveCheck: true });
    assert.equal(v0.state, 'OFF');
    assert.equal(v0.authenticated, false);
    assert.equal(v0.account, null);
    assert.equal(v0.plan, null);
    assert.equal(v0.models.length, 0);
    assert.equal(v0.promotionalBalance.verifiable, false);

    // Start login opens configured Espacio de trabajo Muse AI (default artifact URL)
    const login = await adapter.startLogin();
    assert.equal(login.status, 'pending');
    assert.equal(login.authUrl, DEFAULT_MUSE_WORKSPACE_URL);
    assert.equal(openedUrl, DEFAULT_MUSE_WORKSPACE_URL);

    // Workspace URL validation & update persistence
    assert.throws(() => validateMuseWorkspaceUrl('https://evil.example/muse'), (e) => e.code === 'MUSE_WORKSPACE_URL_INVALID');
    assert.throws(() => validateMuseWorkspaceUrl('http://muse.ai/library/artifacts/x'), (e) => e.code === 'MUSE_WORKSPACE_URL_INVALID');
    const customWorkspace = 'https://muse.ai/library/artifacts/canal-editorial-2';
    const wsSnap = adapter.setWorkspaceUrl(customWorkspace);
    assert.equal(wsSnap.workspaceUrl, customWorkspace);
    assert.equal(wsSnap.portalUrl, customWorkspace);
    adapter.setWorkspaceUrl(DEFAULT_MUSE_WORKSPACE_URL);

    // Confirm without confirmedByUser -> rejected
    await assert.rejects(
      () => adapter.confirmSession({ confirmedByUser: false }),
      (e) => e.code === 'MUSE_WEB_CONFIRMATION_REQUIRED'
    );

    // Confirm with real portal unreachable -> fails honestly, never fakes ON
    portalOnline = false;
    await assert.rejects(
      () => adapter.confirmSession({ confirmedByUser: true, liveCheck: true }),
      (e) => e.code === 'MUSE_WEB_UNREACHABLE'
    );

    // Portal reachable -> confirm session with real non-secret metadata
    portalOnline = true;
    const confirmed = await adapter.confirmSession({
      confirmedByUser: true,
      accountName: 'Propietario',
      accountEmail: 'owner@example.com',
      plan: 'Personal Promocional',
      model: 'Muse Spark',
      promotionalBalance: '1.000M tokens observados en portal',
      liveCheck: true
    });
    assert.equal(confirmed.state, 'ON');
    assert.equal(confirmed.authenticated, true);
    assert.equal(confirmed.account, 'Propietario (owner@example.com)');
    assert.equal(confirmed.plan, 'Personal Promocional');
    assert.equal(confirmed.models[0].id, 'Muse Spark');
    assert.equal(confirmed.promotionalBalance.verifiable, false);
    assert.equal(confirmed.promotionalBalance.declaredLabel, '1.000M tokens observados en portal');

    // Reload from encrypted vault -> session persists without storing secrets
    const reloaded = createMuseWebAdapter({
      projectRoot: dir,
      vault,
      fetchImpl,
      now: () => clock,
      sessionTtlMs: 2 * 60 * 60 * 1000
    });
    const vPersisted = await reloaded.verify({ liveCheck: true });
    assert.equal(vPersisted.state, 'ON');
    assert.equal(vPersisted.account, 'Propietario (owner@example.com)');

    // Portal outage after login -> ERROR (never falsely ON)
    portalOnline = false;
    const vDown = await reloaded.verify({ liveCheck: true });
    assert.equal(vDown.state, 'ERROR');
    assert.equal(vDown.lastError.code, 'MUSE_WEB_UNREACHABLE');
    portalOnline = true;

    // Session expiration detection after TTL
    clock += 3 * 60 * 60 * 1000;
    const vExpired = await reloaded.verify({ liveCheck: true });
    assert.equal(vExpired.state, 'OFF');
    assert.equal(vExpired.sessionExpired, true);
    assert.equal(vExpired.lastError.code, 'MUSE_WEB_SESSION_EXPIRED');
    await assert.rejects(
      () => reloaded.executeEditorial({ prompt: 'Prueba' }),
      (e) => e.code === 'MUSE_WEB_SESSION_EXPIRED'
    );

    // Exhausted quota stops execution
    await reloaded.confirmSession({ confirmedByUser: true, quotaExhausted: true, liveCheck: true });
    const vQuota = await reloaded.verify({ liveCheck: true });
    assert.equal(vQuota.state, 'QUOTA_EXHAUSTED');
    await assert.rejects(
      () => reloaded.executeEditorial({ prompt: 'Prueba' }),
      (e) => e.code === 'QUOTA_EXHAUSTED'
    );

    // Switch account clears previous metadata & opens portal
    await reloaded.startLogin({ switchAccount: true, openBrowser: false });
    const vSwitched = await reloaded.verify({ liveCheck: false });
    assert.equal(vSwitched.state, 'OFF');
    assert.equal(vSwitched.account, null);

    // Confirm without optional fields -> never invents name/email/plan/model
    const vAnon = await reloaded.confirmSession({ confirmedByUser: true, liveCheck: true });
    assert.equal(vAnon.state, 'ON');
    assert.equal(vAnon.account, null);
    assert.equal(vAnon.plan, null);
    assert.equal(vAnon.models.length, 0);

    // Disconnect clears session cleanly
    await reloaded.logout();
    const vOut = await reloaded.verify({ liveCheck: false });
    assert.equal(vOut.state, 'OFF');
    assert.equal(vOut.authenticated, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Sequential architecture YouTube Research -> Gemini -> Muse AI Web (assisted pause/resume) -> GPT -> Claude: 1 turn each, never parallel, never skips Muse', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-muse-web-seq-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  ensureMuseWebRuntime({ projectRoot: dir });

  const callLog = [];
  const receivedPrevious = {};
  let activeCalls = 0;
  let maxConcurrent = 0;

  const makePeerAdapter = (id) => ({
    provider: id,
    verify: async () => ({
      provider: id,
      installed: true,
      authenticated: true,
      eligible: true,
      state: 'ON',
      version: '1.0.0',
      account: `${id}@owner`,
      plan: 'Personal',
      models: [{ id: `${id}-model`, label: `${id} Model` }],
      quota: { windows: [], exhausted: false }
    }),
    startLogin: async () => ({ status: 'idle' }),
    pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
    cancelLogin: () => {},
    logout: async () => ({ disconnected: true }),
    executeEditorial: async ({ prompt, model }) => {
      activeCalls += 1;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      callLog.push(id);
      const parsedPrompt = JSON.parse(prompt);
      receivedPrevious[id] = parsedPrompt.previousStage?.provider ?? null;
      await new Promise((r) => setTimeout(r, 10));
      activeCalls -= 1;
      return {
        provider: id,
        model: model || `${id}-model`,
        text: makeEditorialJson(id, id.toUpperCase()),
        tokensUsed: { input: 40, output: 80, total: 120 },
        latencyMs: 12
      };
    }
  });

  const museWeb = createMuseWebAdapter({
    projectRoot: dir,
    vault,
    fetchImpl: async () => ({ status: 200, ok: true }),
    openPortalImpl: async () => ({ opened: false, method: 'test' })
  });

  try {
    const manager = createLocalAgentManager({
      projectRoot: dir,
      dataDir: dir,
      vault,
      adapters: {
        gemini: makePeerAdapter('gemini'),
        muse: museWeb,
        gpt: makePeerAdapter('gpt'),
        claude: makePeerAdapter('claude')
      }
    });

    await manager.verifyAll({ liveCheck: true });
    const piece = {
      id: 'p1',
      label: 'Video lectura activa',
      format: 'reel',
      networks: ['facebook', 'instagram', 'youtube', 'tiktok'],
      script: 'Tres tecnicas practicas de lectura activa para retener el doble estudiando diez minutos diarios.'
    };
    const engine = createEditorialConsensusEngine({
      agentManager: manager,
      researchYoutube: async () => ({ status: 'verified', results: [{ title: 'Lectura activa guia' }], source: 'youtube_api_test' })
    });

    // While Muse AI Web is OFF -> consensus MUST block and NEVER skip Muse silently
    const blockedOff = await engine.runConsensus({ confirmed: true, piece });
    assert.equal(blockedOff.status, 'blocked_missing_agents');
    assert.equal(blockedOff.blockedAgents[0].provider, 'muse');
    assert.equal(callLog.length, 0);

    // Confirm Muse AI Web session -> ON
    await manager.confirmSession('muse', { confirmedByUser: true, model: 'Muse Spark', liveCheck: true });
    assert.equal(manager.getStatus().allFourReady, true);

    // Step 1: Run consensus -> executes YouTube Research -> Gemini (1 turn), then pauses cleanly at Muse AI Web!
    const paused = await engine.runConsensus({ confirmed: true, piece });
    assert.equal(paused.status, 'awaiting_muse_assisted');
    assert.ok(paused.handoff?.handoffId);
    assert.equal(paused.handoff.portalUrl, DEFAULT_MUSE_WORKSPACE_URL);
    assert.equal(paused.handoff.workspaceUrl, DEFAULT_MUSE_WORKSPACE_URL);
    assert.deepEqual(callLog, ['gemini']);
    assert.match(paused.handoff.promptText, /"previousStage":\s*\{[\s\S]*"provider":\s*"gemini"/);

    // Invalid Muse pasted JSON -> returns recoverable error WITHOUT re-running Gemini or skipping Muse
    const badResume = await engine.runConsensus({
      confirmed: true,
      assistedResume: { handoffId: paused.handoff.handoffId, responseText: 'texto sin json' }
    });
    assert.equal(badResume.status, 'invalid_muse_assisted_response');
    assert.deepEqual(callLog, ['gemini']);

    // Valid real Muse response -> resumes Muse -> GPT -> Claude WITHOUT re-running Gemini!
    const done = await engine.runConsensus({
      confirmed: true,
      assistedResume: { handoffId: paused.handoff.handoffId, responseText: makeEditorialJson('muse', 'MuseWeb') }
    });
    assert.equal(done.status, 'ready');
    assert.equal(done.allFourParticipated, true);
    assert.equal(done.participatingCount, 4);
    assert.deepEqual(done.executionOrder, ['gemini', 'muse', 'gpt', 'claude']);
    assert.deepEqual(callLog, ['gemini', 'gpt', 'claude']); // Gemini called ONCE, GPT ONCE, Claude ONCE
    assert.equal(maxConcurrent, 1, 'agents must NEVER run in parallel');
    assert.equal(receivedPrevious.gemini, null);
    assert.equal(receivedPrevious.gpt, 'muse', 'GPT must receive Muse output');
    assert.equal(receivedPrevious.claude, 'gpt', 'Claude must receive GPT output');
    assert.equal(done.copies[0].consensusTrace.selectedBaseProvider, 'claude');

    // Usage counter for Muse incremented cleanly with zero failed turns
    const museStatus = manager.getStatus().agents.muse;
    assert.equal(museStatus.usage.turns, 1);
    assert.equal(museStatus.usage.failedTurns, 0);
    assert.ok(museStatus.usage.tokensTotal > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP /api/v1/local/agents/action + /consensus supports Muse AI Web end-to-end and UI renders all required fields', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-muse-web-http-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  ensureMuseWebRuntime({ projectRoot: dir });

  const museWeb = createMuseWebAdapter({
    projectRoot: dir,
    vault,
    fetchImpl: async () => ({ status: 200, ok: true }),
    openPortalImpl: async () => ({ opened: false, method: 'test' })
  });
  const stub = (id) => ({
    provider: id,
    verify: async () => ({ provider: id, installed: true, authenticated: true, eligible: true, state: 'ON', version: '1.0.0', account: `${id}@owner`, plan: 'Personal', models: [{ id: `${id}-m`, label: id }], quota: { windows: [], exhausted: false } }),
    startLogin: async () => ({ status: 'idle' }),
    pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
    cancelLogin: () => {},
    logout: async () => ({ disconnected: true }),
    executeEditorial: async () => ({ provider: id, model: `${id}-m`, text: makeEditorialJson(id, id.toUpperCase()), tokensUsed: { input: 20, output: 40, total: 60 }, latencyMs: 10 })
  });
  const manager = createLocalAgentManager({
    projectRoot: dir,
    dataDir: dir,
    vault,
    adapters: { gemini: stub('gemini'), muse: museWeb, gpt: stub('gpt'), claude: stub('claude') }
  });
  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    localAgentManager: manager,
    youtubeResearch: async () => ({ status: 'verified', results: [], source: 'mock' })
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const bootRes = await fetch(`${base}/api/v1/demo/bootstrap`);
    const boot = await bootRes.json();
    const cookieHeader = bootRes.headers.get('set-cookie').split(';')[0];
    const post = (path, body) => fetch(`${base}${path}`, {
      method: 'POST',
      headers: { cookie: cookieHeader, 'content-type': 'application/json', 'x-csrf-token': boot.csrf, origin: base },
      body: JSON.stringify(body)
    });

    // Verify all -> 3/4 ready, muse OFF
    const v1 = await (await post('/api/v1/local/agents/action', { action: 'verify_all' })).json();
    assert.equal(v1.readyCount, 3);
    assert.equal(v1.agents.muse.status, 'OFF');

    // Login + set_workspace_url + confirm_session -> Muse AI Web ON
    const l1 = await (await post('/api/v1/local/agents/action', { action: 'login', provider: 'muse' })).json();
    assert.equal(l1.login.status, 'pending');
    assert.equal(l1.login.authUrl, DEFAULT_MUSE_WORKSPACE_URL);

    const w1 = await (await post('/api/v1/local/agents/action', {
      action: 'set_workspace_url',
      provider: 'muse',
      workspaceUrl: DEFAULT_MUSE_WORKSPACE_URL
    })).json();
    assert.equal(w1.agent.workspaceUrl, DEFAULT_MUSE_WORKSPACE_URL);

    const c1 = await (await post('/api/v1/local/agents/action', {
      action: 'confirm_session',
      provider: 'muse',
      confirmedByUser: true,
      accountName: 'Carlos',
      accountEmail: 'carlos@example.com',
      plan: 'Personal',
      model: 'Muse Spark',
      promotionalBalance: '1.000M tokens'
    })).json();
    assert.equal(c1.agent.status, 'ON');
    assert.equal(c1.allFourReady, true);

    // Standalone short editorial test handoff over HTTP
    const h1 = await (await post('/api/v1/local/agents/action', {
      action: 'create_assisted_handoff',
      provider: 'muse',
      confirmed: true,
      prompt: 'Prueba editorial corta'
    })).json();
    assert.ok(h1.handoff?.handoffId);

    const s1 = await (await post('/api/v1/local/agents/action', {
      action: 'submit_assisted_response',
      provider: 'muse',
      confirmed: true,
      handoffId: h1.handoff.handoffId,
      responseText: 'Gancho breve y directo para lectura activa.'
    })).json();
    assert.equal(s1.result.executionMode, 'assisted_web');
    assert.equal(s1.agent.usage.turns, 1);

    // Full UI panel check with real Muse AI Web snapshot
    const html = renderLocalAgentsSection({ localAgentsState: s1, selectedProvider: 'muse', officialMode: true });
    for (const expected of [
      'Muse AI Web',
      'Espacio de trabajo Muse AI',
      DEFAULT_MUSE_WORKSPACE_URL,
      'Guardar espacio de trabajo',
      'Estado real',
      'Cuenta vinculada',
      'Carlos (carlos@example.com)',
      'Plan detectado',
      'Modelo disponible',
      'Consumo verificable',
      'Saldo promocional verificable',
      'Última conexión',
      'Diagnóstico',
      'Conectar cuenta',
      'Verificar ahora',
      'Reemplazar',
      'Desconectar'
    ]) {
      assert.ok(html.includes(expected), `Muse AI Web panel must include: ${expected}`);
    }

    // Disconnect over HTTP -> OFF
    const d1 = await (await post('/api/v1/local/agents/action', { action: 'disconnect', provider: 'muse' })).json();
    assert.equal(d1.agent.status, 'OFF');
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
