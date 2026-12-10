import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  createMuseWebAdapter,
  ensureMuseWebRuntime,
  createLocalAgentManager,
  createEditorialBatchQueue,
  createMuseMcpConnector,
  createCloudflareTunnelManager
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { renderLocalAgentsSection } from '../web/src/local-agents-panel.js';

function makeProposal(provider, pieceTag, networks = ['youtube', 'instagram']) {
  return {
    contentSummary: `Resumen editorial ${pieceTag} por ${provider}.`,
    copies: networks.map((network) => ({
      network,
      title: `Lectura activa ${pieceTag} (${provider} ${network})`,
      description: `Descripcion practica para ${network} sobre ${pieceTag} creada por ${provider} conservando hechos verificados.`,
      hashtags: ['#Lectura', '#Enfoque', `#${provider.toUpperCase()}`],
      seoTags: ['lectura activa', network],
      keywords: ['lectura', 'enfoque'],
      hook: 'Mejora tu retencion en diez minutos al dia.',
      cta: 'Guarda esta guia y comparte tu avance.',
      strategy: `Estrategia de ${provider} para ${network}.`,
      justification: 'Basado en guion real.',
      category: 'Educacion',
      recommendation: 'Publicar con subtitulos ES y EN.'
    }))
  };
}

function createFakeCloudflaredSpawner() {
  const spawns = [];
  const spawnImpl = (exe, args, opts) => {
    const proc = new EventEmitter();
    proc.pid = 9000 + spawns.length;
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.killed = false;
    proc.kill = () => {
      proc.killed = true;
      proc.emit('exit', 0, 'SIGTERM');
    };
    spawns.push({ exe, args, opts, proc });
    setTimeout(() => {
      if (!proc.killed) proc.stderr.emit('data', 'INF Registered tunnel connection connIndex=0\n');
    }, 5);
    return proc;
  };
  return { spawns, spawnImpl };
}

function setupFullHarness({ reconnectBaseDelayMs = 20, maxConsecutiveErrors = 2 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mr-cf-ondemand-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  ensureMuseWebRuntime({ projectRoot: dir });

  const callCounts = { research: 0, gemini: 0, gpt: 0, claude: 0 };
  const makePeer = (id) => ({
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
      models: [{ id: `${id}-m1`, label: `${id} M1` }],
      quota: { windows: [], exhausted: false }
    }),
    startLogin: async () => ({ status: 'idle' }),
    pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
    cancelLogin: () => {},
    logout: async () => ({ disconnected: true }),
    executeEditorial: async ({ pieceLabel, networks }) => {
      callCounts[id] += 1;
      return {
        provider: id,
        model: `${id}-m1`,
        text: JSON.stringify(makeProposal(id, pieceLabel.replace(/\s+/g, ''), networks)),
        tokensUsed: { input: 20, output: 40, total: 60 },
        latencyMs: 5
      };
    }
  });

  const museWeb = createMuseWebAdapter({
    projectRoot: dir,
    vault,
    fetchImpl: async () => ({ status: 200, ok: true }),
    openPortalImpl: async () => ({ opened: false, method: 'test' })
  });

  const manager = createLocalAgentManager({
    projectRoot: dir,
    dataDir: dir,
    vault,
    adapters: {
      gemini: makePeer('gemini'),
      muse: museWeb,
      gpt: makePeer('gpt'),
      claude: makePeer('claude')
    }
  });

  const researchYoutube = async ({ analysis }) => {
    callCounts.research += 1;
    return { status: 'verified', results: [{ title: `Ref ${analysis.label}` }], source: 'youtube_test' };
  };

  const queue = createEditorialBatchQueue({ agentManager: manager, researchYoutube, vault });
  const connector = createMuseMcpConnector({ editorialBatchQueue: queue, vault, localPort: 0 });
  const fakeSpawner = createFakeCloudflaredSpawner();

  const cf = createCloudflareTunnelManager({
    museMcpConnector: connector,
    vault,
    projectRoot: dir,
    spawnImpl: fakeSpawner.spawnImpl,
    detectBinaryImpl: async () => ({
      installed: true,
      binaryPath: join(dir, '.runtime', 'cloudflared', 'cloudflared.exe'),
      binarySource: 'project_runtime',
      version: '2026.5.0'
    }),
    fetchImpl: async (url) => {
      if (String(url).includes('muse-editorial.example.com')) {
        return { status: cf.getStatus().running ? 200 : 530, ok: cf.getStatus().running };
      }
      return { status: 200, ok: true };
    },
    reconnectBaseDelayMs,
    drainPollMs: 10
  });

  queue.setMuseDemandListener(({ pendingBatchCount, reason }) => {
    const activeClaimCount = connector.getStatus().activeClaims?.length || 0;
    void cf.syncDemand({ pendingBatchCount, activeClaimCount, reason }).catch(() => {});
  });

  return { dir, vault, manager, queue, connector, cf, fakeSpawner, callCounts, maxConsecutiveErrors };
}

test('Cloudflare on-demand lifecycle: OFF by default, auto-starts ONLY when Gemini finishes for Muse, auto-stops when Muse finishes, GPT->Claude run without Cloudflare', async () => {
  const h = setupFullHarness();
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, model: 'Muse Spark', liveCheck: true });

    // 1. Strictly OFF by default (never starts on boot or app startup)
    const initial = h.cf.getStatus();
    assert.equal(initial.enabled, false);
    assert.equal(initial.state, 'OFF');
    assert.equal(initial.running, false);
    assert.equal(initial.startOnWindowsBoot, false);
    assert.equal(initial.windowsServiceInstalled, false);
    assert.equal(initial.independentFromGeminiGptClaude, true);
    assert.equal(h.fakeSpawner.spawns.length, 0);

    // 2. Configure Named Tunnel (token stored encrypted in vault, never in CLI args!)
    const secretToken = 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eiIsInMiOiJzZWNyZXQifQ==';
    const configured = h.cf.configure({
      enabled: true,
      onDemandAutoManage: true,
      mode: 'named_tunnel',
      tunnelToken: secretToken,
      publicHostnameUrl: 'https://muse-editorial.example.com/mcp',
      maxActiveMinutes: 30,
      maxConsecutiveErrors: 2
    });
    assert.equal(configured.state, 'OFF'); // Still OFF because no pending Muse work yet!
    assert.equal(configured.tunnelTokenConfigured, true);
    assert.equal(JSON.stringify(configured).includes(secretToken), false);

    // Verify offline HTTP 530 detection when tunnel is intentionally OFF
    const verifyOff = await h.cf.verify();
    assert.equal(verifyOff.verification.publicHttpStatus, 530);
    assert.match(verifyOff.verification.publicError, /HTTP 530/);

    // 3. Start batch: YouTube Research -> Gemini finishes -> Cloudflare turns ON automatically!
    const started = h.queue.startBatch({
      channelId: 'canal-1',
      confirmed: true,
      pieces: [
        { id: 'p1', label: 'Reel 1', format: 'reel', networks: ['youtube', 'instagram'], script: 'Guion real sobre lectura activa diaria y habitos.' }
      ]
    });
    await h.queue.waitForIdle(started.batchId);
    // Allow async syncDemand start to settle
    await new Promise((r) => setTimeout(r, 40));

    const whenWaiting = h.cf.getStatus();
    assert.equal(whenWaiting.state, 'ON');
    assert.equal(whenWaiting.running, true);
    assert.equal(whenWaiting.telemetry.autoStarts, 1);
    assert.equal(h.fakeSpawner.spawns.length, 1);
    // Verify hidden background execution and token via env var (NEVER in CLI args!)
    assert.equal(h.fakeSpawner.spawns[0].opts.windowsHide, true);
    assert.equal(h.fakeSpawner.spawns[0].opts.env.TUNNEL_TOKEN, secretToken);
    assert.equal(h.fakeSpawner.spawns[0].args.join(' ').includes(secretToken), false);

    // 4. Muse claims and submits via MCP -> Cloudflare turns OFF automatically, GPT -> Claude complete to 100%!
    const claimRes = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'editorial_claim_pending', arguments: { batchId: started.batchId } }
    });
    const claimToken = claimRes.body.result.structuredContent.claimToken;
    const goodProposal = makeProposal('muse', 'Reel1', ['youtube', 'instagram']);
    await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'editorial_submit_result',
        arguments: { batchId: started.batchId, claimToken, items: [{ pieceId: 'p1', ...goodProposal }] }
      }
    });

    const finalBatch = await h.queue.waitForIdle(started.batchId);
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(finalBatch.status, 'completed');
    assert.equal(finalBatch.progress.percent, 100);
    assert.equal(h.callCounts.gpt, 1);
    assert.equal(h.callCounts.claude, 1);

    const afterDone = h.cf.getStatus();
    assert.equal(afterDone.state, 'OFF');
    assert.equal(afterDone.running, false);
    assert.equal(afterDone.telemetry.autoStops, 1);
    assert.equal(afterDone.telemetry.lastStopReason, 'all_muse_results_delivered');
  } finally {
    await h.cf.stop({ reason: 'test_cleanup', drainActive: false });
    await h.connector.stop();
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('Cloudflare disconnect recovery, prolonged error shutdown, pause shutdown, port 4173 guard, and Muse UI controls', async () => {
  const h = setupFullHarness({ reconnectBaseDelayMs: 15 });
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });

    h.cf.configure({
      enabled: true,
      onDemandAutoManage: true,
      mode: 'named_tunnel',
      tunnelToken: 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eiIsInMiOiJzZWNyZXQifQ==',
      publicHostnameUrl: 'https://muse-editorial.example.com/mcp',
      maxActiveMinutes: 30,
      maxConsecutiveErrors: 1,
      drainGraceMs: 30
    });

    const started = h.queue.startBatch({
      channelId: 'canal-2',
      confirmed: true,
      pieces: [
        { id: 'p2', label: 'Reel 2', format: 'reel', networks: ['youtube'], script: 'Guion real sobre productividad editorial.' }
      ]
    });
    await h.queue.waitForIdle(started.batchId);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(h.cf.getStatus().state, 'ON');

    // Simulate unexpected disconnect #1 -> auto-reconnects without losing batch or repeating Gemini
    h.fakeSpawner.spawns[0].proc.emit('exit', 1, null);
    assert.equal(h.cf.getStatus().state, 'RECONNECTING');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(h.cf.getStatus().state, 'ON');
    assert.equal(h.fakeSpawner.spawns.length, 2);
    assert.equal(h.callCounts.gemini, 1); // Zero duplicate Gemini calls!

    // Simulate prolonged error: immediate crash #1 followed by crash #2 before connection registers -> shuts down to ERROR
    h.fakeSpawner.spawns[1].proc.emit('exit', 1, null);
    assert.equal(h.cf.getStatus().state, 'RECONNECTING');
    await new Promise((r) => setTimeout(r, 20));
    h.fakeSpawner.spawns[2].proc.emit('exit', 1, null);
    assert.equal(h.cf.getStatus().state, 'ERROR');
    assert.equal(h.cf.getStatus().telemetry.lastStopReason, 'prolonged_errors_shutdown');
    // Batch is STILL safely preserved!
    assert.equal(h.queue.getBatchStatus(started.batchId).status, 'awaiting_muse_batch');

    // Manual reconnect recovers cleanly, then pausing batch auto-stops Cloudflare!
    await h.cf.reconnect();
    assert.equal(h.cf.getStatus().state, 'ON');
    h.queue.pauseBatch(started.batchId);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(h.cf.getStatus().state, 'OFF');
    assert.equal(h.cf.getStatus().telemetry.lastStopReason, 'owner_paused');

    // Guard against exposing main app port 4173
    const badConnector = { getStatus: () => ({ localPort: 4173, activeClaims: [] }), start: async () => {} };
    const guardedCf = createCloudflareTunnelManager({ museMcpConnector: badConnector, projectRoot: h.dir });
    await assert.rejects(() => guardedCf.start(), (e) => e.code === 'CLOUDFLARE_MAIN_PORT_FORBIDDEN');

    // Muse UI renders Cloudflare on-demand panel with all 4 controls
    const html = renderLocalAgentsSection({
      localAgentsState: { ...h.manager.getStatus(), museConnector: h.connector.getStatus(), cloudflareTunnel: h.cf.getStatus() },
      selectedProvider: 'muse',
      officialMode: true
    });
    assert.match(html, /Cloudflare Tunnel bajo demanda/);
    assert.match(html, /data-action="cf-start"/);
    assert.match(html, /data-action="cf-stop"/);
    assert.match(html, /data-action="cf-verify"/);
    assert.match(html, /data-action="cf-reconnect"/);
  } finally {
    await h.cf.stop({ reason: 'test_cleanup', drainActive: false });
    await h.connector.stop();
    rmSync(h.dir, { recursive: true, force: true });
  }
});
