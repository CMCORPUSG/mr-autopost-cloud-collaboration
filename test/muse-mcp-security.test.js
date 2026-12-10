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
  MUSE_MCP_TOOLS
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';

function makeProposal(provider, pieceTag, networks = ['youtube', 'instagram']) {
  return {
    contentSummary: `Resumen editorial ${pieceTag} por ${provider}.`,
    copies: networks.map((network) => ({
      network,
      title: `Lectura activa ${pieceTag} (${provider} ${network})`,
      description: `Descripcion real y clara para ${network} sobre ${pieceTag} creada por ${provider}.`,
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

function setupMcpSecurityHarness({ nowFn = Date.now, leaseTtlMs = 15 * 60_000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mr-mcp-sec-'));
  const vaultPath = join(dir, 'vault.enc');
  const vaultKey = randomBytes(32);
  const vault = createEncryptedVault({ path: vaultPath, key: vaultKey, separateMetadata: true });
  ensureMuseWebRuntime({ projectRoot: dir });

  const callCounts = { research: 0, gemini: 0, gpt: 0, claude: 0 };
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
    executeEditorial: async ({ pieceLabel, networks }) => {
      callCounts[id] += 1;
      return {
        provider: id, model: `${id}-m1`,
        text: JSON.stringify(makeProposal(id, pieceLabel.replace(/\s+/g, ''), networks)),
        tokensUsed: { input: 20, output: 40, total: 60 }, latencyMs: 8
      };
    }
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
  const researchYoutube = async ({ analysis }) => {
    callCounts.research += 1;
    return { status: 'verified', results: [{ title: `Ref ${analysis.label}` }], source: 'youtube_test' };
  };
  const queue = createEditorialBatchQueue({ agentManager: manager, researchYoutube, vault, now: nowFn });
  const connector = createMuseMcpConnector({ editorialBatchQueue: queue, vault, now: nowFn, leaseTtlMs, localPort: 0 });
  return { dir, vaultPath, vaultKey, vault, manager, queue, connector, callCounts, researchYoutube };
}

test('MCP security: strict claimToken enforcement, concurrent claim protection, unauthorized pieces, expiry, partial results, and restart persistence', async () => {
  let fakeNow = Date.parse('2026-12-08T18:00:00.000Z');
  const h = setupMcpSecurityHarness({ nowFn: () => fakeNow, leaseTtlMs: 60_000 });
  try {
    // Schema declares claimToken as required
    const submitTool = MUSE_MCP_TOOLS.find((t) => t.name === 'editorial_submit_result');
    assert.ok(submitTool.inputSchema.required.includes('claimToken'));

    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, model: 'Muse Spark', liveCheck: true });

    const b1 = h.queue.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [
        { id: 'p1', label: 'Reel 1', format: 'reel', networks: ['youtube', 'instagram'], script: 'Guion real pieza uno sobre misterio historico.' },
        { id: 'p2', label: 'Reel 2', format: 'reel', networks: ['youtube', 'instagram'], script: 'Guion real pieza dos sobre enigma documental.' }
      ]
    });
    await h.queue.waitForIdle(b1.batchId);

    const prop1 = makeProposal('muse', 'Reel1', ['youtube', 'instagram']);
    const prop2 = makeProposal('muse', 'Reel2', ['youtube', 'instagram']);

    // 1. Submit without claimToken -> REJECTED (MUSE_CLAIM_TOKEN_REQUIRED)
    const noToken = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, items: [{ pieceId: 'p1', ...prop1 }] } }
    });
    assert.equal(noToken.body.result.isError, true);
    assert.equal(noToken.body.result.structuredContent.code, 'MUSE_CLAIM_TOKEN_REQUIRED');

    // 2. Submit with random claimToken BEFORE claiming -> REJECTED (MUSE_CLAIM_REQUIRED)
    const beforeClaim = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, claimToken: 'forged-token', items: [{ pieceId: 'p1', ...prop1 }] } }
    });
    assert.equal(beforeClaim.body.result.isError, true);
    assert.equal(beforeClaim.body.result.structuredContent.code, 'MUSE_CLAIM_REQUIRED');

    // 3. Valid claim succeeds and hands out claimToken
    const claim1 = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'editorial_claim_pending', arguments: { batchId: b1.batchId } }
    });
    const token1 = claim1.body.result.structuredContent.claimToken;
    assert.equal(claim1.body.result.structuredContent.claimed, true);
    assert.ok(token1);

    // 4. Incompatible concurrent claim for same batch is blocked and NEVER leaks token1
    const concurrentClaim = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'editorial_claim_pending', arguments: { batchId: b1.batchId } }
    });
    assert.equal(concurrentClaim.body.result.structuredContent.claimed, false);
    assert.equal(concurrentClaim.body.result.structuredContent.alreadyClaimed, true);
    assert.equal(JSON.stringify(concurrentClaim).includes(token1), false);

    // 5. Wrong claimToken -> REJECTED (MUSE_CLAIM_TOKEN_MISMATCH)
    const wrongTok = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, claimToken: 'wrong-token-xyz', items: [{ pieceId: 'p1', ...prop1 }] } }
    });
    assert.equal(wrongTok.body.result.isError, true);
    assert.equal(wrongTok.body.result.structuredContent.code, 'MUSE_CLAIM_TOKEN_MISMATCH');

    // 6. Unauthorized pieceId not belonging to claim -> REJECTED (MUSE_UNAUTHORIZED_PIECE_ID)
    const unauthPiece = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, claimToken: token1, items: [{ pieceId: 'piece-999-foreign', ...prop1 }] } }
    });
    assert.equal(unauthPiece.body.result.isError, true);
    assert.equal(unauthPiece.body.result.structuredContent.code, 'MUSE_UNAUTHORIZED_PIECE_ID');

    // 7. Duplicate pieceId in same payload -> REJECTED (MUSE_DUPLICATE_PIECE_IN_SUBMIT)
    const dupPiece = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, claimToken: token1, items: [{ pieceId: 'p1', ...prop1 }, { pieceId: 'p1', ...prop1 }] } }
    });
    assert.equal(dupPiece.body.result.isError, true);
    assert.equal(dupPiece.body.result.structuredContent.code, 'MUSE_DUPLICATE_PIECE_IN_SUBMIT');

    // 8. Partial result: submit p1 only -> accepted, claim stays open for p2!
    const partial1 = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 8, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, claimToken: token1, items: [{ pieceId: 'p1', ...prop1 }] } }
    });
    assert.equal(partial1.body.result.isError, false);
    assert.equal(partial1.body.result.structuredContent.partialSubmission, true);
    assert.deepEqual(partial1.body.result.structuredContent.remainingPieceIds, ['p2']);
    await h.queue.waitForIdle(b1.batchId);

    // 9. Replay of p1 alone with same token1 is idempotent (stateModified: false)
    const partialReplay = await h.connector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 9, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, claimToken: token1, items: [{ pieceId: 'p1', ...prop1 }] } }
    });
    assert.equal(partialReplay.body.result.structuredContent.idempotentReplay, true);
    assert.equal(partialReplay.body.result.structuredContent.stateModified, false);

    // 10. Simulate server restart while partial claim is active: recreated connector preserves claim!
    const restartedConnector = createMuseMcpConnector({
      editorialBatchQueue: h.queue, vault: h.vault, now: () => fakeNow, leaseTtlMs: 60_000, localPort: 0
    });
    const partial2 = await restartedConnector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 10, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, claimToken: token1, items: [{ pieceId: 'p2', ...prop2 }] } }
    });
    assert.equal(partial2.body.result.isError, false);
    assert.equal(partial2.body.result.structuredContent.partialSubmission, false);
    const doneB1 = await h.queue.waitForIdle(b1.batchId);
    assert.equal(doneB1.status, 'completed');
    assert.equal(doneB1.progress.percent, 100);

    // 11. Legitimate replay after completion with matching token1 does NOT increment verified exchanges
    const beforeCount = restartedConnector.getStatus().telemetry.totalExchangesVerified;
    const replayDone = await restartedConnector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 11, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b1.batchId, claimToken: token1, items: [{ pieceId: 'p1', ...prop1 }, { pieceId: 'p2', ...prop2 }] } }
    });
    assert.equal(replayDone.body.result.structuredContent.idempotentReplay, true);
    assert.equal(replayDone.body.result.structuredContent.stateModified, false);
    assert.equal(restartedConnector.getStatus().telemetry.totalExchangesVerified, beforeCount);

    // 12. Start batch b2, test token1 reuse across batches -> REJECTED (MUSE_CLAIM_TOKEN_REUSED)
    const b2 = h.queue.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [{ id: 'p3', label: 'Reel 3', format: 'reel', networks: ['youtube'], script: 'Guion real pieza tres sobre historia oculta.' }]
    });
    await h.queue.waitForIdle(b2.batchId);
    const prop3 = makeProposal('muse', 'Reel3', ['youtube']);

    const reuseAcrossBatch = await restartedConnector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 12, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b2.batchId, claimToken: token1, items: [{ pieceId: 'p3', ...prop3 }] } }
    });
    assert.equal(reuseAcrossBatch.body.result.isError, true);
    assert.equal(reuseAcrossBatch.body.result.structuredContent.code, 'MUSE_CLAIM_TOKEN_REUSED');

    // 13. Claim b2, advance clock past lease TTL -> submit rejected with MUSE_CLAIM_EXPIRED
    const claim2 = await restartedConnector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 13, method: 'tools/call',
      params: { name: 'editorial_claim_pending', arguments: { batchId: b2.batchId } }
    });
    const token2 = claim2.body.result.structuredContent.claimToken;
    fakeNow += 65_000; // exceed 60s lease
    const expiredSubmit = await restartedConnector.handleJsonRpcMessage({
      jsonrpc: '2.0', id: 14, method: 'tools/call',
      params: { name: 'editorial_submit_result', arguments: { batchId: b2.batchId, claimToken: token2, items: [{ pieceId: 'p3', ...prop3 }] } }
    });
    assert.equal(expiredSubmit.body.result.isError, true);
    assert.equal(expiredSubmit.body.result.structuredContent.code, 'MUSE_CLAIM_EXPIRED');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('MCP security HTTP layer: minimal /health metadata, strict Bearer enforcement, and route restriction', async () => {
  const h = setupMcpSecurityHarness();
  try {
    const { port } = await h.connector.start({ port: 0 });
    const base = `http://127.0.0.1:${port}`;
    const validToken = h.connector.getBearerTokenForOwner().bearerToken;

    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.scope, 'editorial_only');
    // Minimized public metadata: does NOT leak workspaceName, pendingBatches, or tokens
    assert.equal(Object.hasOwn(health, 'workspaceName'), false);
    assert.equal(Object.hasOwn(health, 'pendingBatches'), false);

    // Invalid Bearer rejected with 401
    const badAuth = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer mr_muse_wrong_token' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
    });
    assert.equal(badAuth.status, 401);

    // Admin / social / main-app endpoints strictly 404
    for (const p of ['/api/v1/local/brands', '/api/v1/local/connections', '/api/v1/local/vault/health', '/admin', '/']) {
      const r = await fetch(`${base}${p}`, { headers: { authorization: `Bearer ${validToken}` } });
      assert.equal(r.status, 404, `Route ${p} must be 404 on isolated MCP server`);
    }
  } finally {
    await h.connector.stop();
    rmSync(h.dir, { recursive: true, force: true });
  }
});
