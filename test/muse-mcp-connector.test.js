import test from 'node:test';
import assert from 'node:assert/strict';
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
  validatePublicConnectorUrl,
  MUSE_MCP_PROTOCOL_VERSION,
  DEFAULT_MUSE_SPACE_NAME
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { renderLocalAgentsSection, renderBackgroundBatchPanel } from '../web/src/local-agents-panel.js';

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

function setupConnectorHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'mr-muse-mcp-'));
  const vaultPath = join(dir, 'vault.enc');
  const vaultKey = randomBytes(32);
  const vault = createEncryptedVault({ path: vaultPath, key: vaultKey });
  ensureMuseWebRuntime({ projectRoot: dir });

  const callCounts = { research: 0, gemini: 0, gpt: 0, claude: 0 };
  const callOrder = [];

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
    executeEditorial: async ({ prompt, pieceLabel, networks }) => {
      callCounts[id] += 1;
      const parsed = JSON.parse(prompt);
      callOrder.push({ provider: id, pieceLabel, previous: parsed.previousStage?.provider ?? null });
      return {
        provider: id,
        model: `${id}-m1`,
        text: JSON.stringify(makeProposal(id, pieceLabel.replace(/\s+/g, ''), networks)),
        tokensUsed: { input: 30, output: 60, total: 90 },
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

  return { dir, vault, vaultPath, vaultKey, manager, researchYoutube, callCounts, callOrder };
}

test('Muse MCP connector URL validation: enforces HTTPS, rejects localhost/private IPs and embedded secrets, requires explicit owner approval', () => {
  assert.throws(() => validatePublicConnectorUrl('http://example.com/mcp'), (e) => e.code === 'MUSE_CONNECTOR_HTTPS_REQUIRED');
  assert.throws(() => validatePublicConnectorUrl('https://127.0.0.1:4174/mcp'), (e) => e.code === 'MUSE_CONNECTOR_PUBLIC_HOST_REQUIRED');
  assert.throws(() => validatePublicConnectorUrl('https://localhost/mcp'), (e) => e.code === 'MUSE_CONNECTOR_PUBLIC_HOST_REQUIRED');
  assert.throws(() => validatePublicConnectorUrl('https://192.168.1.10/mcp'), (e) => e.code === 'MUSE_CONNECTOR_PUBLIC_HOST_REQUIRED');
  assert.throws(() => validatePublicConnectorUrl('https://user:pass@example.com/mcp'), (e) => e.code === 'MUSE_CONNECTOR_SECRET_IN_URL');
  assert.equal(validatePublicConnectorUrl('https://muse-editorial.example.com'), 'https://muse-editorial.example.com/mcp');
  assert.equal(validatePublicConnectorUrl('https://muse-editorial.example.com/mcp/'), 'https://muse-editorial.example.com/mcp');
});

test('Muse MCP connector protocol flow: full YouTube -> Gemini -> Muse (MCP) -> GPT -> Claude without manual copy/paste, idempotent replay, and vault preservation', async () => {
  const h = setupConnectorHarness();
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, model: 'Muse Spark', liveCheck: true });

    const queue = createEditorialBatchQueue({
      agentManager: h.manager,
      researchYoutube: h.researchYoutube,
      vault: h.vault
    });

    const connector = createMuseMcpConnector({
      editorialBatchQueue: queue,
      vault: h.vault,
      localPort: 0
    });

    // Rejects setting a public HTTPS endpoint without explicit owner approval
    assert.throws(
      () => connector.configure({ publicEndpointUrl: 'https://muse-editorial.example.com/mcp', publicEndpointApproved: false }),
      (e) => e.code === 'MUSE_PUBLIC_ENDPOINT_APPROVAL_REQUIRED'
    );

    // Before any real Muse exchange, automation is NEVER declared verified
    const st0 = connector.getStatus();
    assert.equal(st0.liveExchangeVerified, false);
    assert.equal(st0.automationState, 'local_isolated_ready_pending_https_approval');
    assert.equal(st0.workspaceName, DEFAULT_MUSE_SPACE_NAME);
    assert.equal(st0.isolatedFromMainApp, true);
    assert.deepEqual(st0.exposedRoutes, ['/mcp', '/health']);

    // Start a batch: YouTube Research and Gemini run automatically and pause at 40% awaiting Muse
    const started = queue.startBatch({
      channelId: 'canal-editorial-1',
      confirmed: true,
      pieces: [
        { id: 'pieza-1', label: 'Reel Enfoque 1', format: 'reel', networks: ['youtube', 'instagram'], script: 'Guion real sobre enfoque diario y habitos de lectura activa.' }
      ]
    });
    const at40 = await queue.waitForIdle(started.batchId);
    assert.equal(at40.status, 'awaiting_muse_batch');
    assert.equal(at40.progress.percent, 40);
    assert.equal(h.callCounts.research, 1);
    assert.equal(h.callCounts.gemini, 1);
    assert.equal(h.callCounts.gpt, 0);
    assert.equal(h.callCounts.claude, 0);

    // 1. MCP initialize handshake
    const initRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: MUSE_MCP_PROTOCOL_VERSION, clientInfo: { name: 'meta-muse', version: '1.0' } }
    });
    assert.equal(initRes.status, 200);
    assert.equal(initRes.body.result.protocolVersion, MUSE_MCP_PROTOCOL_VERSION);
    assert.ok(initRes.headers['mcp-session-id']);

    // 2. MCP notifications/initialized
    const notifRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      method: 'notifications/initialized'
    }, { 'mcp-session-id': initRes.headers['mcp-session-id'] });
    assert.equal(notifRes.status, 202);

    // 3. MCP tools/list exposes ONLY the 4 scoped editorial tools
    const listToolsRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {}
    });
    const toolNames = listToolsRes.body.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, [
      'editorial_list_pending',
      'editorial_claim_pending',
      'editorial_submit_result',
      'editorial_batch_status'
    ]);

    // 4. MCP editorial_list_pending sees the exact batch at 40%
    const pendingRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'editorial_list_pending', arguments: {} }
    });
    const pendingData = pendingRes.body.result.structuredContent;
    assert.equal(pendingData.pendingCount, 1);
    assert.equal(pendingData.batches[0].batchId, started.batchId);
    assert.equal(pendingData.workspaceName, DEFAULT_MUSE_SPACE_NAME);

    // 5. MCP editorial_claim_pending returns Gemini proposal & YouTube Research
    const claimRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'editorial_claim_pending', arguments: { batchId: started.batchId } }
    });
    const claimData = claimRes.body.result.structuredContent;
    assert.equal(claimData.claimed, true);
    assert.ok(claimData.claimToken);
    assert.equal(claimData.items.length, 1);
    assert.equal(claimData.items[0].pieceId, 'pieza-1');
    assert.ok(claimData.items[0].geminiProposal.copies.length === 2);

    // 6. Invalid YouTube angle brackets in Muse output are rejected cleanly
    const badProposal = makeProposal('muse', 'Pieza1', ['youtube', 'instagram']);
    badProposal.copies[0].title = 'Titulo invalido <script>';
    const badSubmitRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'editorial_submit_result',
        arguments: {
          batchId: started.batchId,
          claimToken: claimData.claimToken,
          items: [{ pieceId: 'pieza-1', ...badProposal }]
        }
      }
    });
    assert.equal(badSubmitRes.body.result.isError, true);
    assert.equal(connector.getStatus().liveExchangeVerified, false);

    // 7. Valid Muse submission triggers GPT -> Claude automatically!
    const goodProposal = makeProposal('muse', 'Pieza1', ['youtube', 'instagram']);
    const submitRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'editorial_submit_result',
        arguments: {
          batchId: started.batchId,
          claimToken: claimData.claimToken,
          model: 'Muse Spark',
          items: [{ pieceId: 'pieza-1', ...goodProposal }]
        }
      }
    });
    assert.equal(submitRes.body.result.isError, false);
    assert.equal(submitRes.body.result.structuredContent.ok, true);
    assert.deepEqual(submitRes.body.result.structuredContent.acceptedIds, ['pieza-1']);

    const finalBatch = await queue.waitForIdle(started.batchId);
    assert.equal(finalBatch.status, 'completed');
    assert.equal(finalBatch.progress.percent, 100);
    assert.equal(h.callCounts.research, 1);
    assert.equal(h.callCounts.gemini, 1);
    assert.equal(h.callCounts.gpt, 1);
    assert.equal(h.callCounts.claude, 1);
    assert.deepEqual(h.callOrder.map((c) => c.provider), ['gemini', 'gpt', 'claude']);
    assert.equal(h.callOrder[1].previous, 'muse');
    assert.equal(h.callOrder[2].previous, 'gpt');

    // 8. Missing claimToken is strictly rejected even on completed batch; legitimate replay with matching claimToken is idempotent
    const missingTokenRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 70,
      method: 'tools/call',
      params: {
        name: 'editorial_submit_result',
        arguments: {
          batchId: started.batchId,
          items: [{ pieceId: 'pieza-1', ...goodProposal }]
        }
      }
    });
    assert.equal(missingTokenRes.body.result.isError, true);
    assert.equal(missingTokenRes.body.result.structuredContent.code, 'MUSE_CLAIM_TOKEN_REQUIRED');

    const replayRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'editorial_submit_result',
        arguments: {
          batchId: started.batchId,
          claimToken: claimData.claimToken,
          items: [{ pieceId: 'pieza-1', ...goodProposal }]
        }
      }
    });
    assert.equal(replayRes.body.result.structuredContent.idempotentReplay, true);
    assert.equal(replayRes.body.result.structuredContent.stateModified, false);
    assert.equal(h.callCounts.gpt, 1);
    assert.equal(h.callCounts.claude, 1);

    // 9. editorial_batch_status reports 100% completion
    const statusRes = await connector.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'editorial_batch_status', arguments: { batchId: started.batchId } }
    });
    assert.equal(statusRes.body.result.structuredContent.progress.percent, 100);

    // 10. Real exchange telemetry is now persisted in encrypted vault
    const stAfter = connector.getStatus();
    assert.equal(stAfter.liveExchangeVerified, true);
    assert.equal(stAfter.telemetry.totalExchangesVerified, 1);
    assert.equal(stAfter.telemetry.lastSubmitBatchId, started.batchId);
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('Muse MCP connector HTTP server isolation: enforces Bearer auth, rejects non-MCP routes, and rotates token cleanly', async () => {
  const h = setupConnectorHarness();
  let connector = null;
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });
    const queue = createEditorialBatchQueue({
      agentManager: h.manager,
      researchYoutube: h.researchYoutube,
      vault: h.vault
    });
    connector = createMuseMcpConnector({
      editorialBatchQueue: queue,
      vault: h.vault,
      localPort: 0
    });

    const { port } = await connector.start({ port: 0 });
    const base = `http://127.0.0.1:${port}`;
    const token = connector.getBearerTokenForOwner().bearerToken;

    // Health endpoint works without secrets and exposes no tokens
    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.scope, 'editorial_only');
    assert.equal(JSON.stringify(healthBody).includes(token), false);

    // Unauthenticated /mcp returns 401
    const unauthRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
    });
    assert.equal(unauthRes.status, 401);

    // Non-editorial / main-app routes return 404 (strict isolation)
    const leakRes = await fetch(`${base}/api/v1/demo/bootstrap`);
    assert.equal(leakRes.status, 404);
    const leakBody = await leakRes.json();
    assert.equal(leakBody.code, 'MUSE_CONNECTOR_ROUTE_NOT_FOUND');

    // Authenticated /mcp ping succeeds
    const pingRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' })
    });
    assert.equal(pingRes.status, 200);
    assert.deepEqual(await pingRes.json(), { jsonrpc: '2.0', id: 9, result: {} });

    // Token rotation immediately invalidates old token and activates new token
    const rotated = connector.rotateToken();
    assert.notEqual(rotated.bearerToken, token);
    const oldTokenRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' })
    });
    assert.equal(oldTokenRes.status, 401);

    const newTokenRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${rotated.bearerToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping' })
    });
    assert.equal(newTokenRes.status, 200);
  } finally {
    await connector?.stop();
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('Muse UI renders Custom Connector MCP panel and connector-first batch monitor', async () => {
  const h = setupConnectorHarness();
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });
    const queue = createEditorialBatchQueue({
      agentManager: h.manager,
      researchYoutube: h.researchYoutube,
      vault: h.vault
    });
    const connector = createMuseMcpConnector({ editorialBatchQueue: queue, vault: h.vault });
    const connStatus = connector.getStatus();

    const agentsHtml = renderLocalAgentsSection({
      localAgentsState: { ...h.manager.getStatus(), museConnector: connStatus },
      selectedProvider: 'muse',
      officialMode: true
    });
    assert.match(agentsHtml, /Muse Custom Connector \(MCP Streamable HTTP/);
    assert.match(agentsHtml, /MR AUTOPOST CLOUD/);
    assert.match(agentsHtml, /museConnectorPublicApproved/);
    assert.match(agentsHtml, /Secure Credentials Store/);

    const batchHtml = renderBackgroundBatchPanel({
      batch: {
        batchId: 'b-1',
        status: 'awaiting_muse_batch',
        progress: { percent: 40, totalPieces: 1, completedPieces: 0, failedPieces: 0, byAgent: {} },
        museBatchHandoff: { pieceCount: 1, promptText: '{}', workspaceUrl: 'https://muse.ai/library/artifacts/workspace-demo' },
        pieces: []
      },
      museConnector: connStatus
    });
    assert.match(batchHtml, /conector personalizado MCP/i);
    assert.match(batchHtml, /Respaldo manual opcional/);
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});
