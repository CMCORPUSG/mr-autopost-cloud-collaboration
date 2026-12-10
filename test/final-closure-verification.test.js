import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  createMuseWebAdapter,
  ensureMuseWebRuntime,
  createLocalAgentManager,
  createEditorialBatchQueue,
  createMuseMcpConnector,
  createCloudflareTunnelManager,
  createCollectiveOrchestrator
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { renderExecutiveDashboard } from '../web/src/executive-dashboard.js';
import { renderLocalAgentsSection, renderBackgroundBatchPanel } from '../web/src/local-agents-panel.js';

function makeProposal(provider, pieceTag, networks = ['youtube', 'instagram']) {
  return {
    contentSummary: `Resumen editorial ${pieceTag} por ${provider}.`,
    copies: networks.map((network) => ({
      network,
      title: `Lectura activa ${pieceTag} (${provider} ${network})`,
      description: `Descripcion real y verificada para ${network} sobre ${pieceTag} por ${provider}.`,
      hashtags: ['#Lectura', '#Enfoque', `#${provider.toUpperCase()}`],
      seoTags: ['lectura activa', network],
      keywords: ['lectura', 'enfoque'],
      hook: 'Gancho real y directo.',
      cta: 'Guarda y comparte.',
      strategy: `Estrategia de ${provider}.`,
      justification: 'Basado en guion real.',
      category: 'Educacion',
      recommendation: 'Publicar con subtitulos ES y EN.'
    }))
  };
}

test('Cloudflare hardening: deduplicates concurrent start calls, reports PID/diagnostic, and cleans stale PID files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-cf-hard-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  const spawns = [];
  const spawnImpl = (exe, args, opts) => {
    const proc = new EventEmitter();
    proc.pid = 77700 + spawns.length;
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.killed = false;
    proc.kill = () => { proc.killed = true; proc.emit('exit', 0, 'SIGTERM'); };
    spawns.push({ exe, args, opts, proc });
    setTimeout(() => { if (!proc.killed) proc.stderr.emit('data', 'INF Registered tunnel connection connIndex=0\n'); }, 5);
    return proc;
  };
  const fakeConnector = {
    getStatus: () => ({ localPort: 4174, running: true, localHealthUrl: 'http://127.0.0.1:4174/health', activeClaims: [] }),
    start: async () => ({ port: 4174 }),
    configure: () => {}
  };
  try {
    const cf = createCloudflareTunnelManager({
      museMcpConnector: fakeConnector,
      vault,
      projectRoot: dir,
      spawnImpl,
      detectBinaryImpl: async () => ({ installed: true, binaryPath: 'cloudflared.exe', binarySource: 'project_runtime', version: '2026.5.0' })
    });
    cf.configure({
      enabled: true,
      mode: 'named_tunnel',
      tunnelToken: 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eiIsInMiOiJzZWNyZXQifQ==',
      publicHostnameUrl: 'https://muse-editorial.example.com/mcp'
    });

    // Two simultaneous start() calls must NOT spawn duplicate cloudflared processes!
    const [s1, s2] = await Promise.all([cf.start({ reason: 'concurrent_1' }), cf.start({ reason: 'concurrent_2' })]);
    assert.equal(spawns.length, 1);
    assert.equal(s1.pid, 77700);
    assert.equal(s2.pid, 77700);
    await new Promise((r) => setTimeout(r, 25));
    const live = cf.getStatus();
    assert.equal(live.tunnelConnected, true);
    assert.equal(live.registeredConnections, 1);
    assert.match(live.diagnostic, /PID 77700/);

    await cf.stop({ reason: 'done', drainActive: false });
    assert.equal(cf.getStatus().pid, null);
    assert.equal(existsSync(join(dir, '.runtime', 'cloudflared', 'tunnel.pid.json')), false);

    // Stale PID record cleanup
    writeFileSync(join(dir, '.runtime', 'cloudflared', 'tunnel.pid.json'), JSON.stringify({ pid: 99999999 }), 'utf8');
    const clean = cf.cleanupOrphanPidFile();
    assert.equal(clean.hadOrphan, false);
    assert.equal(existsSync(join(dir, '.runtime', 'cloudflared', 'tunnel.pid.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AI provenance truthfulness & Muse 40% contingency fallback: never fabricates participation and completes stuck 40% batches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-ai-prov-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  ensureMuseWebRuntime({ projectRoot: dir });
  try {
    const makePeer = (id) => ({
      provider: id,
      verify: async () => ({
        provider: id, installed: true, authenticated: true, eligible: true, state: 'ON',
        version: '1.0.0', account: `${id}@owner`, plan: 'Personal',
        models: [{ id: `${id}-m1`, label: `${id} M1` }], quota: { windows: [], exhausted: false }
      }),
      startLogin: async () => ({ status: 'idle' }),
      pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
      cancelLogin: () => {},
      logout: async () => ({ disconnected: true }),
      executeEditorial: async ({ pieceLabel, networks }) => ({
        provider: id, model: `${id}-m1`,
        text: JSON.stringify(makeProposal(id, pieceLabel.replace(/\s+/g, ''), networks)),
        tokensUsed: { input: 20, output: 30, total: 50 }, latencyMs: 14
      })
    });
    const museWeb = createMuseWebAdapter({
      projectRoot: dir, vault,
      fetchImpl: async () => ({ status: 200, ok: true }),
      openPortalImpl: async () => ({ opened: false, method: 'test' })
    });
    const manager = createLocalAgentManager({
      projectRoot: dir, dataDir: dir, vault,
      adapters: { gemini: makePeer('gemini'), muse: museWeb, gpt: makePeer('gpt'), claude: makePeer('claude') }
    });
    await manager.verifyAll({ liveCheck: true });
    await manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });

    const queue = createEditorialBatchQueue({
      agentManager: manager,
      researchYoutube: async () => ({ status: 'verified', results: [{ title: 'Ref YT' }], source: 'youtube_test' }),
      vault
    });

    const started = queue.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [{ id: 'p1', label: 'Reel Marca Editorial 1', format: 'reel', networks: ['youtube'], script: 'Guion real para Canal Editorial.' }]
    });
    const at40 = await queue.waitForIdle(started.batchId);
    assert.equal(at40.status, 'awaiting_muse_batch');
    assert.equal(at40.progress.percent, 40);

    // Trigger Muse contingency fallback -> batch must advance to 100% WITHOUT claiming Muse executed!
    queue.fallbackMuseToCollective(started.batchId, { reason: 'MUSE_TIMEOUT_CONTINGENCY' });
    const done = await queue.waitForIdle(started.batchId);
    assert.equal(done.status, 'completed');
    assert.equal(done.progress.percent, 100);

    const museStage = done.pieces[0].stages.muse;
    assert.equal(museStage.substituted, true);
    assert.notEqual(museStage.executedBy, 'muse');
    assert.equal(museStage.substitutionReason, 'MUSE_TIMEOUT_CONTINGENCY');
    assert.ok(Number.isFinite(museStage.durationMs));

    const trace = done.pieces[0].copies[0].consensusTrace;
    assert.equal(trace.participatingProviders.some((p) => p.provider === 'muse'), false, 'Muse must NEVER be listed as participant when substituted');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Brain channel analysis (ANALIZAR CON EL CEREBRO IA): 0 AIs pauses honestly without inventing, real multi-AI executes and isolates channels, and wires HTTP + UI', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-brain-analyze-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32), separateMetadata: true });
  try {
    // Part A: 0 AIs connected -> honest paused_no_agents with ZERO fabricated recommendations
    const serverNoAi = createSimulationHttpServer({
      demoOnly: true,
      localAccountCheck: true,
      credentialVault: vault
    });
    serverNoAi.listen(0, '127.0.0.1');
    await once(serverNoAi, 'listening');
    const originNoAi = `http://127.0.0.1:${serverNoAi.address().port}`;
    const bootNoAi = await fetch(`${originNoAi}/api/v1/demo/bootstrap`);
    const cookieNoAi = bootNoAi.headers.get('set-cookie').split(';')[0];
    const { csrf: csrfNoAi } = await bootNoAi.json();
    const resNoAi = await fetch(`${originNoAi}/api/v1/local/brain/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieNoAi, origin: originNoAi, 'x-csrf-token': csrfNoAi },
      body: JSON.stringify({ channelId: 'canal-editorial', includeYoutubeResearch: false })
    });
    assert.equal(resNoAi.status, 200);
    const bodyNoAi = await resNoAi.json();
    assert.equal(bodyNoAi.analysis.ok, false);
    assert.equal(bodyNoAi.analysis.status, 'paused_no_agents');
    assert.equal(bodyNoAi.analysis.resumable, true);
    assert.equal(bodyNoAi.analysis.recommendations.length, 0);
    assert.equal(bodyNoAi.analysis.executionReport.executedProviders.length, 0);
    const pausedDashHtml = renderExecutiveDashboard({
      brand: { id: 'canal-editorial', name: 'Canal Editorial' },
      brainAnalysis: bodyNoAi.analysis
    });
    assert.match(pausedDashHtml, /data-brain-paused="true"/);
    assert.match(pausedDashHtml, /Reanudar análisis IA/);
    await new Promise((r) => { serverNoAi.closeAllConnections(); serverNoAi.close(r); });

    // Part B: Real collective multi-AI execution via HTTP
    const brainCalls = [];
    const makeBrainPeer = (id) => ({
      provider: id,
      verify: async () => ({
        provider: id, installed: true, authenticated: true, eligible: true, state: 'ON',
        version: '1.0.0', account: `${id}@owner`, plan: 'Personal',
        models: [{ id: `${id}-m1`, label: `${id} M1` }], quota: { windows: [], exhausted: false }
      }),
      startLogin: async () => ({ status: 'idle' }),
      pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
      cancelLogin: () => {},
      logout: async () => ({ disconnected: true }),
      executeEditorial: async ({ prompt }) => {
        const parsed = JSON.parse(prompt);
        brainCalls.push({ provider: id, stage: parsed.stage, priorCount: parsed.sharedPriorProposals?.length ?? 0 });
        return {
          provider: id,
          model: `${id}-m1`,
          text: JSON.stringify({
            summary: `Propuesta real de ${id} para ${parsed.channelId}.`,
            keyFindings: [`Hallazgo real de ${id} sobre ${parsed.channelId}`],
            recommendations: [{ category: 'estrategia', text: `Accion real de ${id} para ${parsed.channelId}`, rationale: 'Evidencia real', basedOn: 'real_metric' }],
            evaluationOfPrevious: parsed.sharedPriorProposals?.length ? `Evaluado ${parsed.sharedPriorProposals.length} aporte(s) previos.` : null,
            risksOrGaps: ['Sin retención oficial'],
            proposedActionPlan: [`Paso ${id}`]
          }),
          tokensUsed: { input: 20, output: 30, total: 50 },
          latencyMs: 5
        };
      }
    });
    ensureMuseWebRuntime({ projectRoot: dir });
    const realManager = createLocalAgentManager({
      projectRoot: dir,
      dataDir: dir,
      vault,
      adapters: {
        gemini: makeBrainPeer('gemini'),
        muse: makeBrainPeer('muse'),
        gpt: makeBrainPeer('gpt'),
        claude: makeBrainPeer('claude')
      }
    });
    await realManager.verifyAll({ liveCheck: true });

    const server = createSimulationHttpServer({
      demoOnly: true,
      localAccountCheck: true,
      credentialVault: vault,
      localAgentManager: realManager
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });

    const origin = `http://127.0.0.1:${server.address().port}`;
    const bootRes = await fetch(`${origin}/api/v1/demo/bootstrap`);
    const cookie = bootRes.headers.get('set-cookie').split(';')[0];
    const { csrf } = await bootRes.json();

    // Analyze Canal Editorial independently without uploading any videos
    const res1 = await fetch(`${origin}/api/v1/local/brain/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin, 'x-csrf-token': csrf },
      body: JSON.stringify({ channelId: 'canal-editorial', includeYoutubeResearch: false })
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.analysis.ok, true);
    assert.equal(body1.analysis.channelId, 'canal-editorial');
    assert.equal(body1.analysis.independentOfVideoUpload, true);
    assert.equal(body1.analysis.isolatedChannelGuard, true);
    assert.equal(body1.analysis.zeroMediaStorage, true);
    assert.equal(body1.analysis.dimensions.retention.origin, 'unavailable');
    assert.equal(body1.analysis.dimensions.retention.value, 'N/D');
    assert.deepEqual(body1.analysis.executionReport.executedProviders, ['gemini', 'muse', 'gpt', 'claude']);

    // Analyze a second channel -> strictly isolated editorial memory
    const res2 = await fetch(`${origin}/api/v1/local/brain/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin, 'x-csrf-token': csrf },
      body: JSON.stringify({ channelId: 'canal-externo', includeYoutubeResearch: false })
    });
    assert.equal(res2.status, 200);
    const memMarcaEditorial = server.collectiveOrchestrator.getChannelMemory('canal-editorial');
    const memOther = server.collectiveOrchestrator.getChannelMemory('canal-externo');
    assert.equal(JSON.stringify(memMarcaEditorial).includes('canal-externo'), false);
    assert.equal(JSON.stringify(memOther).includes('canal-editorial'), false);

    // Vault health endpoint exposes non-secret health metadata
    const vhRes = await fetch(`${origin}/api/v1/local/vault/health`, { headers: { cookie } });
    assert.equal(vhRes.status, 200);
    const vh = await vhRes.json();
    assert.equal(vh.persistentVault, true);
    assert.equal(vh.health.splitStorageEnabled, true);

    // UI verification: Executive Dashboard renders ANALIZAR CON EL CEREBRO IA, consolidated decision, and Vault Recovery banner
    const dashHtml = renderExecutiveDashboard({
      brand: { id: 'canal-editorial', name: 'Canal Editorial' },
      accounts: [{ platform: 'youtube', power: 'ON', followers: 1200, views: 45000, posts: 12 }],
      brainAnalysis: body1.analysis,
      vaultHealth: { recoveryIncidents: [{ message: 'Recuperación de prueba desde respaldo verificado.' }] }
    });
    assert.match(dashHtml, /ANALIZAR CON EL CEREBRO IA/);
    assert.match(dashHtml, /data-vault-recovery-notice="true"/);
    assert.match(dashHtml, /data-brain-consolidated="true"/);
    assert.match(dashHtml, /Sin mezcla entre canales/);

    // UI verification: Local agents panel distinguishes ChatGPT vs Codex, shows separated Muse milestones & Cloudflare PID
    const agentsHtml = renderLocalAgentsSection({
      localAgentsState: {
        agents: {
          gpt: { status: 'OFF', installed: true },
          muse: { status: 'ON', installed: true, authenticated: true, verified: true }
        },
        museConnector: { running: true, localPort: 4174, liveExchangeVerified: false, telemetry: { lastToolsListAt: '2026-12-08T18:00:00Z' } },
        cloudflareTunnel: { state: 'ON', running: true, pid: 12345, diagnostic: 'Túnel operativo (PID 12345)' }
      },
      selectedProvider: 'muse',
      officialMode: true
    });
    assert.match(agentsHtml, /ChatGPT \/ GPT/);
    assert.match(agentsHtml, /Codex CLI/);
    assert.match(agentsHtml, /Sesión confirmada/);
    assert.match(agentsHtml, /Autenticación verificada/);
    assert.match(agentsHtml, /Conector disponible/);
    assert.match(agentsHtml, /Herramientas reconocidas/);
    assert.match(agentsHtml, /Primer intercambio editorial validado/);
    assert.match(agentsHtml, /Publicación real confirmada/);
    assert.match(agentsHtml, /12345/);

    // UI verification: 40% batch panel shows Muse contingency fallback button
    const batchHtml = renderBackgroundBatchPanel({
      batch: {
        batchId: 'b-40',
        status: 'awaiting_muse_batch',
        progress: { percent: 40, totalPieces: 1, completedPieces: 0, failedPieces: 0, byAgent: {} },
        pieces: []
      }
    });
    assert.match(batchHtml, /data-action="batch-fallback-muse:b-40"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
