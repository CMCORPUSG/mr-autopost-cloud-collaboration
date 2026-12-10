import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  createMuseWebAdapter,
  ensureMuseWebRuntime,
  createLocalAgentManager
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault, inspectEncryptedFile } from '../src/integration/local-credential-vault.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { renderExecutiveDashboard } from '../web/src/executive-dashboard.js';

function createFakeCloudflaredSpawner() {
  const spawns = [];
  const spawnImpl = (exe, args, opts) => {
    const proc = new EventEmitter();
    proc.pid = 88000 + spawns.length;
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

function makeBatchProposal(provider, pieceTag, networks = ['youtube']) {
  return {
    contentSummary: `Propuesta de contenido ${pieceTag} por ${provider}.`,
    copies: networks.map((network) => ({
      network,
      title: `Video ${pieceTag} (${provider})`,
      description: `Descripcion editorial real para ${network} sobre ${pieceTag} por ${provider}.`,
      hashtags: ['#CanalEditorial', `#${provider.toUpperCase()}`],
      seoTags: ['documental', network],
      keywords: ['historia', 'analisis'],
      hook: 'Gancho real verificado.',
      cta: 'Suscribete y comenta.',
      strategy: `Estrategia de ${provider}.`,
      justification: 'Basado en guion real.',
      category: 'Documental',
      recommendation: 'Publicar con subtitulos ES+EN.'
    }))
  };
}

function setupRealHttpMuseMcpHarness({ stageTimeoutMs = 200 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mr-brain-mcp-http-'));
  const vaultPath = join(dir, 'connections.enc');
  const metaPath = join(dir, 'editorial-state.enc');
  const vaultKey = randomBytes(32);
  const vault = createEncryptedVault({ path: vaultPath, key: vaultKey, separateMetadata: true, metadataPath: metaPath });
  vault.set('social:canal-editorial:youtube', { token: 'yt-keep-intact', accountId: 'UC-EXAMPLE-0001' });
  ensureMuseWebRuntime({ projectRoot: dir });

  const calls = { gemini: 0, muse: 0, gpt: 0, claude: 0 };
  const brainPromptInputs = [];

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
    executeEditorial: async ({ prompt, pieceLabel, networks }) => {
      calls[id] += 1;
      const parsed = JSON.parse(prompt);
      if (parsed.task === 'collective_channel_brain_analysis') {
        brainPromptInputs.push({
          provider: id,
          stage: parsed.stage,
          priorProviders: (parsed.sharedPriorProposals || []).map((p) => p.executedBy)
        });
        return {
          provider: id,
          model: `${id}-m1`,
          text: JSON.stringify({
            summary: `Estrategia ${id} (${parsed.stage}) para ${parsed.channelId}.`,
            keyFindings: [`Hallazgo real de ${id} para ${parsed.channelId}`],
            recommendations: [{
              category: parsed.stage === 'gpt' ? 'seo' : parsed.stage === 'claude' ? 'calidad' : 'estrategia',
              text: `Accion ${id} para ${parsed.channelId}`,
              rationale: 'Evidencia real del canal',
              basedOn: 'real_metric'
            }],
            evaluationOfPrevious: parsed.sharedPriorProposals?.length
              ? `Evaluado ${parsed.sharedPriorProposals.map((p) => p.executedBy).join('+')}`
              : null,
            risksOrGaps: [`Riesgo ${id}`],
            proposedActionPlan: [`Paso ${id}`]
          }),
          tokensUsed: { input: 25, output: 40, total: 65 },
          latencyMs: 8
        };
      }
      return {
        provider: id,
        model: `${id}-m1`,
        text: JSON.stringify(makeBatchProposal(id, pieceLabel.replace(/\s+/g, ''), networks)),
        tokensUsed: { input: 25, output: 40, total: 65 },
        latencyMs: 8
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

  const fakeSpawner = createFakeCloudflaredSpawner();
  const researchYoutube = async ({ analysis }) => ({
    status: 'verified',
    results: [{ title: `Ref ${analysis.label}`, channelTitle: 'Canal Referente' }],
    source: 'youtube_test'
  });

  const startServer = async () => {
    const srv = createSimulationHttpServer({
      demoOnly: true,
      localAccountCheck: true,
      credentialVault: vault,
      localAgentManager: manager,
      youtubeResearch: researchYoutube,
      autoStartMuseConnector: true,
      museConnectorPort: 0,
      cloudflareOptions: {
        spawnImpl: fakeSpawner.spawnImpl,
        detectBinaryImpl: async () => ({
          installed: true,
          binaryPath: join(dir, '.runtime', 'cloudflared', 'cloudflared.exe'),
          binarySource: 'project_runtime',
          version: '2026.5.0'
        }),
        drainPollMs: 10
      }
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    // Ensure MCP HTTP server is bound cleanly on an ephemeral localhost port
    const mcpAddr = await srv.museMcpConnector.start({ port: 0 });
    return {
      srv,
      origin: `http://127.0.0.1:${srv.address().port}`,
      mcpBase: `http://127.0.0.1:${mcpAddr.port}`,
      mcpToken: srv.museMcpConnector.getBearerTokenForOwner().bearerToken
    };
  };

  return { dir, vaultPath, metaPath, vaultKey, vault, manager, fakeSpawner, calls, brainPromptInputs, startServer, stageTimeoutMs };
}

test('HTTP + Muse Web MCP + Cloudflare on-demand: Brain Analysis runs Gemini -> Muse (MCP) -> GPT -> Claude, toggles Cloudflare ON/OFF, enforces claimToken, and preserves vault', async () => {
  const h = setupRealHttpMuseMcpHarness();
  let runningSrv = null;
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, model: 'Muse Spark', liveCheck: true });

    const { srv, origin, mcpBase, mcpToken } = await h.startServer();
    runningSrv = srv;

    // Configure Cloudflare on-demand (OFF initially!)
    srv.cloudflareTunnelManager.configure({
      enabled: true,
      onDemandAutoManage: true,
      mode: 'named_tunnel',
      tunnelToken: 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eiIsInMiOiJzZWNyZXQifQ==',
      publicHostnameUrl: 'https://muse-editorial.example.com/mcp',
      drainGraceMs: 20
    });
    assert.equal(srv.cloudflareTunnelManager.getStatus().state, 'OFF');
    assert.equal(h.fakeSpawner.spawns.length, 0);

    const bootRes = await fetch(`${origin}/api/v1/demo/bootstrap`);
    const cookie = bootRes.headers.get('set-cookie').split(';')[0];
    const { csrf } = await bootRes.json();

    // 1. Trigger ANALIZAR CON EL CEREBRO IA -> Gemini executes -> parks at awaiting_muse (HTTP 202) -> Cloudflare turns ON!
    const postBrain = await fetch(`${origin}/api/v1/local/brain/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin, 'x-csrf-token': csrf },
      body: JSON.stringify({
        channelId: 'canal-editorial',
        includeYoutubeResearch: false,
        museWaitTimeoutMs: 15 * 60_000
      })
    });
    assert.equal(postBrain.status, 202);
    const brainStart = await postBrain.json();
    const jobId = brainStart.jobId;
    assert.equal(brainStart.job.status, 'awaiting_muse');
    assert.equal(brainStart.job.stages.gemini.status, 'done');
    assert.equal(brainStart.job.stages.muse.status, 'awaiting_muse');
    assert.equal(brainStart.job.museWaitTimeoutMs, 15 * 60_000);

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(srv.cloudflareTunnelManager.getStatus().state, 'ON');
    assert.equal(h.fakeSpawner.spawns.length, 1);

    // Live UI renders waiting Muse MCP progress cleanly
    const liveHtml = renderExecutiveDashboard({
      brand: { id: 'canal-editorial', name: 'Canal Editorial' },
      brainJob: brainStart.job
    });
    assert.match(liveHtml, /data-brain-awaiting-muse="true"/);
    assert.match(liveHtml, /Continuar sin Muse \(contingencia\)/);

    const mcpCall = async (id, name, args) => {
      const r = await fetch(`${mcpBase}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${mcpToken}` },
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
      });
      assert.equal(r.status, 200);
      return (await r.json()).result;
    };

    // Brain job state is isolated in editorial-state.enc while social credentials remain intact in connections.enc!
    const primaryInspect = inspectEncryptedFile(h.vaultPath, h.vaultKey);
    const metaInspect = inspectEncryptedFile(h.metaPath, h.vaultKey, { channelId: 'mr-local-operator', accountId: 'vault-meta-v1' });
    assert.equal(primaryInspect.ok, true);
    assert.equal(metaInspect.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(primaryInspect.state, 'local-agents:brain-analysis:v1'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(metaInspect.state, 'local-agents:brain-analysis:v1'), true);
    assert.equal(primaryInspect.state['social:canal-editorial:youtube']?.token, 'yt-keep-intact');
    assert.ok(readFileSync(h.metaPath, 'utf8').length > 0);

    // 2. Existing 5-minute Muse task calls editorial_list_pending via HTTP /mcp
    const listOut = await mcpCall(1, 'editorial_list_pending', {});
    assert.equal(listOut.structuredContent.pendingCount, 1);
    assert.equal(listOut.structuredContent.batches[0].batchId, jobId);
    assert.equal(listOut.structuredContent.batches[0].requestKind, 'strategic_brain_analysis');

    // 3. Muse claims the strategic request and receives mandatory claimToken
    const claimOut = await mcpCall(2, 'editorial_claim_pending', { batchId: jobId });
    const claimToken = claimOut.structuredContent.claimToken;
    assert.equal(claimOut.structuredContent.claimed, true);
    assert.equal(claimOut.structuredContent.requestKind, 'strategic_brain_analysis');
    assert.ok(claimToken);

    // 4. Missing claimToken is rejected (mandatory security!)
    const musePayload = {
      pieceId: 'brain-strategy-1',
      summary: 'Enfoque narrativo de misterio historico en primeros 3 segundos por Muse AI.',
      keyFindings: ['Gancho visual inmediato eleva retencion inicial'],
      recommendations: [{ category: 'creatividad', text: 'Abrir con pregunta documental directa en 0-3s', rationale: 'Retencion narrativa' }],
      evaluationOfPrevious: 'Evaluado Gemini: estrategia solida, reforzada con arco narrativo.',
      proposedActionPlan: ['Probar 2 ganchos de apertura']
    };
    const noTokenSubmit = await mcpCall(3, 'editorial_submit_result', { batchId: jobId, items: [musePayload] });
    assert.equal(noTokenSubmit.isError, true);
    assert.equal(noTokenSubmit.structuredContent.code, 'MUSE_CLAIM_TOKEN_REQUIRED');

    // 5. Valid submit with claimToken accepts Muse -> resumes GPT -> Claude -> completes 100% -> Cloudflare turns OFF!
    const validSubmit = await mcpCall(4, 'editorial_submit_result', {
      batchId: jobId,
      claimToken,
      model: 'Muse Spark',
      items: [musePayload]
    });
    assert.equal(validSubmit.isError, false);
    assert.equal(validSubmit.structuredContent.requestKind, 'strategic_brain_analysis');
    assert.deepEqual(validSubmit.structuredContent.acceptedIds, ['brain-strategy-1']);

    // Idempotent replay with same claimToken returns stateModified: false
    const replay = await mcpCall(5, 'editorial_submit_result', {
      batchId: jobId,
      claimToken,
      items: [musePayload]
    });
    assert.equal(replay.structuredContent.idempotentReplay, true);
    assert.equal(replay.structuredContent.stateModified, false);

    // Wait briefly for GPT -> Claude background worker and Cloudflare auto-stop
    await srv.collectiveOrchestrator.waitForBrainJobIdle(jobId);
    await new Promise((r) => setTimeout(r, 60));

    const pollRes = await fetch(`${origin}/api/v1/local/brain/analyze?jobId=${encodeURIComponent(jobId)}`, {
      headers: { cookie }
    });
    assert.equal(pollRes.status, 200);
    const finalState = await pollRes.json();
    assert.equal(finalState.job.status, 'completed');
    assert.equal(finalState.job.progress.percent, 100);
    assert.deepEqual(finalState.analysis.executionReport.executedProviders, ['gemini', 'muse', 'gpt', 'claude']);
    assert.equal(finalState.analysis.orchestrator.healthMode, 'full_collective');
    assert.equal(finalState.analysis.executionReport.consolidatedDecision.consolidatedBy, 'claude');
    assert.deepEqual(h.brainPromptInputs.find((x) => x.provider === 'claude').priorProviders, ['gemini', 'muse', 'gpt']);

    // Cloudflare automatically turned OFF after completion with zero active claims!
    assert.equal(srv.cloudflareTunnelManager.getStatus().state, 'OFF');
    assert.equal(srv.cloudflareTunnelManager.getStatus().telemetry.autoStops, 1);

    // Primary social credentials in connections.enc remain intact and Brain/collective/claim state is isolated in editorial-state.enc!
    const reopenedCheck = createEncryptedVault({ path: h.vaultPath, key: h.vaultKey, separateMetadata: true, metadataPath: h.metaPath });
    assert.equal(reopenedCheck.get('social:canal-editorial:youtube').token, 'yt-keep-intact');
    const finalHealth = reopenedCheck.getHealth();
    assert.equal(finalHealth.healthy, true);
    assert.equal(finalHealth.splitStorageEnabled, true);
    assert.ok(finalHealth.metadata.bytes > 0);
    const finalPrimary = inspectEncryptedFile(h.vaultPath, h.vaultKey);
    const finalMeta = inspectEncryptedFile(h.metaPath, h.vaultKey, { channelId: 'mr-local-operator', accountId: 'vault-meta-v1' });
    assert.equal(Object.prototype.hasOwnProperty.call(finalPrimary.state, 'local-agents:brain-analysis:v1'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(finalPrimary.state, 'local-agents:collective-memory:v1'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(finalPrimary.state, 'local-agents:muse-claims:v1'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(finalMeta.state, 'local-agents:brain-analysis:v1'), true);
    assert.equal(Object.prototype.hasOwnProperty.call(finalMeta.state, 'local-agents:collective-memory:v1'), true);
  } finally {
    if (runningSrv) {
      await runningSrv.cloudflareTunnelManager?.stop({ reason: 'test_cleanup', drainActive: false }).catch(() => {});
      await runningSrv.museMcpConnector?.stop().catch(() => {});
      runningSrv.closeAllConnections?.();
      await new Promise((r) => runningSrv.close(r));
    }
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('HTTP + Muse MCP coexistence, Muse timeout auto-contingency, and restart persistence in editorial-state.enc', async () => {
  const h = setupRealHttpMuseMcpHarness();
  let srv1 = null;
  let srv2 = null;
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, model: 'Muse Spark', liveCheck: true });

    const s1 = await h.startServer();
    srv1 = s1.srv;
    srv1.cloudflareTunnelManager.configure({
      enabled: true,
      onDemandAutoManage: true,
      mode: 'named_tunnel',
      tunnelToken: 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eiIsInMiOiJzZWNyZXQifQ==',
      publicHostnameUrl: 'https://muse-editorial.example.com/mcp',
      drainGraceMs: 20
    });

    const boot = await fetch(`${s1.origin}/api/v1/demo/bootstrap`);
    const cookie = boot.headers.get('set-cookie').split(';')[0];
    const { csrf } = await boot.json();

    // 1. Auto-contingency when Muse does not reply within short test museWaitTimeoutMs
    const postShort = await fetch(`${s1.origin}/api/v1/local/brain/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: s1.origin, 'x-csrf-token': csrf },
      body: JSON.stringify({
        channelId: 'canal-editorial',
        includeYoutubeResearch: false,
        forceRefresh: true,
        museWaitTimeoutMs: 70
      })
    });
    assert.equal(postShort.status, 202);
    const shortData = await postShort.json();
    assert.equal(shortData.job.status, 'awaiting_muse');

    await new Promise((r) => setTimeout(r, 180));
    await srv1.collectiveOrchestrator.waitForBrainJobIdle(shortData.jobId);
    await new Promise((r) => setTimeout(r, 40));

    const doneContingency = await (await fetch(`${s1.origin}/api/v1/local/brain/analyze?jobId=${encodeURIComponent(shortData.jobId)}`, { headers: { cookie } })).json();
    assert.equal(doneContingency.job.status, 'completed');
    assert.equal(doneContingency.job.stages.muse.substituted, true);
    assert.match(doneContingency.job.stages.muse.substitutionReason, /MUSE_WAIT_TIMEOUT_CONTINGENCY/);
    assert.deepEqual(doneContingency.analysis.executionReport.executedProviders, ['gemini', 'gpt', 'claude']);
    assert.equal(srv1.cloudflareTunnelManager.getStatus().state, 'OFF');

    // 2. Start a persistent strategic job (long wait) + a content batch -> verify coexistence & restart persistence
    const postPersist = await fetch(`${s1.origin}/api/v1/local/brain/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: s1.origin, 'x-csrf-token': csrf },
      body: JSON.stringify({
        channelId: 'canal-persistencia',
        includeYoutubeResearch: false,
        forceRefresh: true,
        museWaitTimeoutMs: 15 * 60_000
      })
    });
    const persistStart = await postPersist.json();
    assert.equal(persistStart.job.status, 'awaiting_muse');

    // Close server 1 (simulate app restart) and verify persisted awaiting_muse job reloads cleanly on server 2!
    await new Promise((r) => srv1.close(r));
    srv1 = null;

    const vaultReopened = createEncryptedVault({ path: h.vaultPath, key: h.vaultKey, separateMetadata: true, metadataPath: h.metaPath });
    assert.equal(vaultReopened.get('social:canal-editorial:youtube').token, 'yt-keep-intact');

    srv2 = createSimulationHttpServer({
      demoOnly: true,
      localAccountCheck: true,
      credentialVault: vaultReopened,
      localAgentManager: h.manager,
      youtubeResearch: async () => ({ status: 'verified', results: [], source: 'youtube_test' }),
      autoStartMuseConnector: true,
      museConnectorPort: 0,
      cloudflareOptions: {
        spawnImpl: h.fakeSpawner.spawnImpl,
        detectBinaryImpl: async () => ({ installed: true, binaryPath: 'cloudflared.exe', binarySource: 'project_runtime', version: '2026.5.0' }),
        drainPollMs: 10
      }
    });
    await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
    const mcp2 = await srv2.museMcpConnector.start({ port: 0 });
    const mcp2Token = srv2.museMcpConnector.getBearerTokenForOwner().bearerToken;

    // On restarted server, editorial_list_pending STILL sees the awaiting_muse strategic job!
    const listAfterRestart = await (await fetch(`http://127.0.0.1:${mcp2.port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${mcp2Token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'editorial_list_pending', arguments: {} } })
    })).json();
    assert.equal(listAfterRestart.result.structuredContent.pendingCount, 1);
    assert.equal(listAfterRestart.result.structuredContent.batches[0].batchId, persistStart.jobId);
    assert.equal(listAfterRestart.result.structuredContent.batches[0].requestKind, 'strategic_brain_analysis');
  } finally {
    for (const s of [srv1, srv2]) {
      if (!s) continue;
      await s.cloudflareTunnelManager?.stop({ reason: 'test_cleanup', drainActive: false }).catch(() => {});
      await s.museMcpConnector?.stop().catch(() => {});
      s.closeAllConnections?.();
      await new Promise((r) => s.close(r));
    }
    rmSync(h.dir, { recursive: true, force: true });
  }
});
