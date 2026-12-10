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
  createCollectiveOrchestrator,
  PRIORITY_ORDER
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';

function makeBatchProposal(provider, pieceTag, networks = ['youtube', 'instagram']) {
  return {
    contentSummary: `Propuesta de ${provider} para ${pieceTag}.`,
    copies: networks.map((network) => ({
      network,
      title: `${pieceTag} optimizado por ${provider} (${network})`,
      description: `Descripcion editorial real para ${network} sobre ${pieceTag} elaborada por ${provider}.`,
      hashtags: ['#Canal', `#${provider.toUpperCase()}`, '#Estrategia'],
      seoTags: ['seo real', network],
      keywords: ['editorial', 'canal'],
      hook: `Gancho ${provider}: dato real verificado.`,
      cta: 'Comparte tu opinion.',
      strategy: `Estrategia distinta de ${provider}.`,
      justification: 'Basado en guion y contexto compartido.',
      category: 'Documental',
      recommendation: `Recomendacion ${provider} para ${network}.`
    }))
  };
}

function createHarness({
  online = ['gemini', 'muse', 'gpt', 'claude'],
  museMode = 'automatic',
  failOnExecute = {},
  hangProviders = [],
  cloudflareState = 'OFF',
  cloudflareEnabled = false
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mr-brain-res-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32), separateMetadata: true });
  ensureMuseWebRuntime({ projectRoot: dir });

  const onlineSet = new Set(online);
  const hangSet = new Set(hangProviders);
  const calls = [];
  const batchCalls = [];

  const makePeer = (id) => ({
    provider: id,
    verify: async () => ({
      provider: id,
      installed: true,
      authenticated: onlineSet.has(id),
      eligible: onlineSet.has(id),
      state: onlineSet.has(id) ? 'ON' : 'OFF',
      version: '1.0.0',
      account: onlineSet.has(id) ? `${id}@owner` : null,
      plan: 'Personal',
      models: [{ id: `${id}-m1`, label: `${id} M1` }],
      quota: { windows: [], exhausted: false },
      lastError: onlineSet.has(id) ? null : { code: 'AGENT_DISCONNECTED', message: `${id} desconectado` }
    }),
    startLogin: async () => ({ status: 'idle' }),
    pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
    cancelLogin: () => {},
    logout: async () => ({ disconnected: true }),
    executeEditorial: async ({ prompt, pieceLabel, networks, signal }) => {
      const parsed = JSON.parse(prompt);
      if (parsed.task === 'collective_channel_brain_analysis') {
        calls.push({
          provider: id,
          stage: parsed.stage,
          channelId: parsed.channelId,
          priorCount: parsed.sharedPriorProposals?.length ?? 0,
          priorProviders: (parsed.sharedPriorProposals || []).map((x) => x.executedBy)
        });
      } else {
        batchCalls.push({
          provider: id,
          stage: parsed.stage,
          previousStagesCount: parsed.previousStages?.length ?? 0,
          previousProviders: (parsed.previousStages || []).map((x) => x.executedBy)
        });
      }

      if (hangSet.has(id)) {
        return new Promise((resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error(`${id} timeout abort`), { code: 'AGENT_CANCELLED' }));
          }, { once: true });
        });
      }

      if (failOnExecute[id]) {
        const errCode = failOnExecute[id];
        delete failOnExecute[id];
        throw Object.assign(new Error(`Fallo ${errCode} en ${id}`), { code: errCode });
      }

      if (parsed.task === 'collective_channel_brain_analysis') {
        return {
          provider: id,
          model: `${id}-m1`,
          text: JSON.stringify({
            summary: `Analisis ${id} (${parsed.stage}) para ${parsed.channelId}.`,
            keyFindings: [`Hallazgo unico de ${id} para ${parsed.channelId}`],
            recommendations: [
              {
                category: parsed.stage === 'muse' ? 'creatividad' : parsed.stage === 'gpt' ? 'seo' : parsed.stage === 'claude' ? 'calidad' : 'estrategia',
                text: `Recomendacion especifica de ${id} en etapa ${parsed.stage}`,
                rationale: `Basada en contexto de ${parsed.channelId}`,
                basedOn: 'real_metric'
              }
            ],
            evaluationOfPrevious: parsed.sharedPriorProposals?.length
              ? `Evaluacion critica de ${id} sobre ${parsed.sharedPriorProposals.map((x) => x.executedBy).join('+')}`
              : null,
            risksOrGaps: [`Riesgo observado por ${id}`],
            proposedActionPlan: [`Paso ${id} para ${parsed.channelId}`]
          }),
          tokensUsed: { input: 30, output: 45, total: 75 },
          latencyMs: 6
        };
      }

      return {
        provider: id,
        model: `${id}-m1`,
        text: JSON.stringify(makeBatchProposal(id, pieceLabel.replace(/\s+/g, ''), networks)),
        tokensUsed: { input: 30, output: 45, total: 75 },
        latencyMs: 6
      };
    }
  });

  const museAdapter = museMode === 'assisted_web'
    ? createMuseWebAdapter({
        projectRoot: dir,
        vault,
        fetchImpl: async () => ({ status: 200, ok: true }),
        openPortalImpl: async () => ({ opened: false, method: 'test' })
      })
    : makePeer('muse');

  const manager = createLocalAgentManager({
    projectRoot: dir,
    dataDir: dir,
    vault,
    adapters: {
      gemini: makePeer('gemini'),
      muse: museAdapter,
      gpt: makePeer('gpt'),
      claude: makePeer('claude')
    }
  });

  let clock = Date.parse('2026-12-08T18:00:00Z');
  const orchestrator = createCollectiveOrchestrator({
    agentManager: manager,
    cloudflareTunnelManager: { getStatus: () => ({ enabled: cloudflareEnabled, state: cloudflareState }) },
    vault,
    now: () => clock
  });

  const researchYoutube = async ({ analysis }) => ({
    status: 'verified',
    results: [{ title: `Ref ${analysis.label}`, channelTitle: 'Canal Referente' }],
    source: 'youtube_test'
  });

  return { dir, vault, manager, orchestrator, researchYoutube, calls, batchCalls, onlineSet, advanceMs: (ms) => { clock += ms; } };
}

test('Brain Analysis (4 AIs): executes strict Gemini -> Muse AI -> GPT -> Claude order, shares context, cross-evaluates, and consolidates', async () => {
  assert.deepEqual(PRIORITY_ORDER, ['gemini', 'muse', 'gpt', 'claude']);
  const h = createHarness({ online: ['gemini', 'muse', 'gpt', 'claude'] });
  try {
    await h.manager.verifyAll({ liveCheck: true });
    const res = await h.orchestrator.analyzeChannelWithBrain({
      channelId: 'canal-editorial',
      brand: { id: 'canal-editorial', name: 'Canal Editorial' },
      accounts: [{ channelId: 'canal-editorial', platform: 'youtube', power: 'ON', followers: 5000, views: 120000, posts: 42 }],
      youtubeResearch: { results: [{ title: 'Tendencia documental', channelTitle: 'Ref Channel' }] }
    });

    assert.equal(res.ok, true);
    assert.equal(res.orchestrator.healthMode, 'full_collective');
    assert.equal(res.orchestrator.activeCoordinator, 'gemini');
    assert.equal(res.orchestrator.coordinatorSubstituted, false);
    assert.deepEqual(res.executionReport.executedProviders, ['gemini', 'muse', 'gpt', 'claude']);
    assert.deepEqual(h.calls.map((c) => c.provider), ['gemini', 'muse', 'gpt', 'claude']);

    // Context sharing & cross-evaluation across all 4 AIs
    assert.deepEqual(h.calls.map((c) => c.priorCount), [0, 1, 2, 3]);
    assert.deepEqual(h.calls[3].priorProviders, ['gemini', 'muse', 'gpt']);
    assert.equal(res.executionReport.proposalComparison.length, 4);
    assert.match(res.executionReport.proposalComparison[3].evaluationOfPrevious, /gemini\+muse\+gpt/);
    assert.equal(res.executionReport.consolidatedDecision.consolidatedBy, 'claude');

    // Second immediate invocation uses short-TTL cache (0 extra AI calls), bypassed with forceRefresh
    const cachedRes = await h.orchestrator.analyzeChannelWithBrain({
      channelId: 'canal-editorial',
      brand: { id: 'canal-editorial', name: 'Canal Editorial' },
      accounts: [{ channelId: 'canal-editorial', platform: 'youtube', power: 'ON', followers: 5000, views: 120000, posts: 42 }],
      youtubeResearch: { results: [{ title: 'Tendencia documental', channelTitle: 'Ref Channel' }] }
    });
    assert.equal(cachedRes.reusedFromCache, true);
    assert.equal(h.calls.length, 4);
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('Brain Analysis automatic failover: Gemini failure hands coordination to Muse, Muse failure continues with GPT & Claude, GPT/Claude failure covered cleanly', async () => {
  // 1. Gemini times out -> Muse automatically assumes temporary coordination, then GPT -> Claude
  const hGemHang = createHarness({ online: ['gemini', 'muse', 'gpt', 'claude'], hangProviders: ['gemini'] });
  try {
    await hGemHang.manager.verifyAll({ liveCheck: true });
    const res = await hGemHang.orchestrator.analyzeChannelWithBrain({
      channelId: 'canal-editorial',
      stageTimeoutMs: 35
    });
    assert.equal(res.ok, true);
    assert.equal(res.orchestrator.activeCoordinator, 'muse');
    assert.equal(res.orchestrator.coordinatorSubstituted, true);
    assert.equal(res.executionReport.failedProviders.some((f) => f.provider === 'gemini' && f.code === 'AGENT_TIMEOUT'), true);
    assert.deepEqual(res.executionReport.executedProviders, ['muse', 'gpt', 'claude']);
  } finally {
    rmSync(hGemHang.dir, { recursive: true, force: true });
  }

  // 2. Muse fails (QUOTA_EXHAUSTED) -> continues automatically with GPT -> Claude
  const hMuseFail = createHarness({ online: ['gemini', 'muse', 'gpt', 'claude'], failOnExecute: { muse: 'QUOTA_EXHAUSTED' } });
  try {
    await hMuseFail.manager.verifyAll({ liveCheck: true });
    const res = await hMuseFail.orchestrator.analyzeChannelWithBrain({ channelId: 'canal-editorial' });
    assert.equal(res.ok, true);
    assert.equal(res.orchestrator.activeCoordinator, 'gemini');
    assert.equal(res.executionReport.failedProviders[0].provider, 'muse');
    assert.deepEqual(res.executionReport.executedProviders, ['gemini', 'gpt', 'claude']);
  } finally {
    rmSync(hMuseFail.dir, { recursive: true, force: true });
  }

  // 3. Direct synchronous analyzeChannelWithBrain (without MCP) skips blocking assisted Muse so Gemini -> GPT -> Claude run automatically;
  //    async MCP-enabled Brain Analysis with Muse Web is tested end-to-end in test/brain-muse-mcp-integration.test.js.
  const hAssistedMuse = createHarness({ online: ['gemini', 'muse', 'gpt', 'claude'], museMode: 'assisted_web' });
  try {
    await hAssistedMuse.manager.verifyAll({ liveCheck: true });
    await hAssistedMuse.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });
    const res = await hAssistedMuse.orchestrator.analyzeChannelWithBrain({ channelId: 'canal-editorial' });
    assert.equal(res.ok, true);
    assert.deepEqual(res.executionReport.executedProviders, ['gemini', 'gpt', 'claude']);
  } finally {
    rmSync(hAssistedMuse.dir, { recursive: true, force: true });
  }

  // 4. GPT and Claude mid-run failures covered automatically by remaining AIs
  const hClaudeFail = createHarness({ online: ['gemini', 'muse', 'gpt', 'claude'], failOnExecute: { claude: 'MUSE_WEB_SESSION_EXPIRED' } });
  try {
    await hClaudeFail.manager.verifyAll({ liveCheck: true });
    const res = await hClaudeFail.orchestrator.analyzeChannelWithBrain({ channelId: 'canal-editorial' });
    assert.equal(res.ok, true);
    assert.deepEqual(res.executionReport.executedProviders, ['gemini', 'muse', 'gpt']);
    assert.equal(res.executionReport.failedProviders[0].provider, 'claude');
  } finally {
    rmSync(hClaudeFail.dir, { recursive: true, force: true });
  }
});

test('Brain Analysis across 2 AIs, 1 AI (degraded), and 0 AIs / all-fail (paused_no_agents, zero fabricated results, resumable)', async () => {
  // 2 AIs only (GPT + Claude): both execute and cross-evaluate each other
  const h2 = createHarness({ online: ['gpt', 'claude'] });
  try {
    await h2.manager.verifyAll({ liveCheck: true });
    const res2 = await h2.orchestrator.analyzeChannelWithBrain({ channelId: 'canal-2ia' });
    assert.equal(res2.ok, true);
    assert.equal(res2.orchestrator.healthMode, 'resilient_partial');
    assert.equal(res2.orchestrator.coordinatorSubstituted, true);
    assert.deepEqual(res2.executionReport.executedProviders.sort(), ['claude', 'gpt']);
    assert.ok(h2.calls.length >= 2);
  } finally {
    rmSync(h2.dir, { recursive: true, force: true });
  }

  // 1 AI only (Claude): single consolidated degraded pass (no redundant duplicate calls), explicit degraded_single_ai
  const h1 = createHarness({ online: ['claude'] });
  try {
    await h1.manager.verifyAll({ liveCheck: true });
    const res1 = await h1.orchestrator.analyzeChannelWithBrain({ channelId: 'canal-1ia' });
    assert.equal(res1.ok, true);
    assert.equal(res1.orchestrator.healthMode, 'degraded_single_ai');
    assert.equal(res1.orchestrator.activeCoordinator, 'claude');
    assert.deepEqual(res1.executionReport.executedProviders, ['claude']);
    assert.equal(h1.calls.length, 1);
  } finally {
    rmSync(h1.dir, { recursive: true, force: true });
  }

  // 0 AIs -> paused_no_agents, ZERO invented recommendations, resumable once an AI reconnects
  const h0 = createHarness({ online: [] });
  try {
    await h0.manager.verifyAll({ liveCheck: true });
    const res0 = await h0.orchestrator.analyzeChannelWithBrain({ channelId: 'canal-0ia' });
    assert.equal(res0.ok, false);
    assert.equal(res0.status, 'paused_no_agents');
    assert.equal(res0.resumable, true);
    assert.equal(res0.recommendations.length, 0);
    assert.equal(res0.executionReport.consolidatedDecision, null);
    assert.equal(h0.calls.length, 0);

    // Reconnect Gemini and resume -> completes cleanly
    h0.onlineSet.add('gemini');
    await h0.manager.verifyAll({ liveCheck: true });
    const resumed = await h0.orchestrator.analyzeChannelWithBrain({ channelId: 'canal-0ia' });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.orchestrator.healthMode, 'degraded_single_ai');
    assert.deepEqual(resumed.executionReport.executedProviders, ['gemini']);
  } finally {
    rmSync(h0.dir, { recursive: true, force: true });
  }

  // Runtime all-fail (availableAtStart != executedProviders): never fabricates results!
  const hAllFail = createHarness({
    online: ['gemini', 'gpt'],
    failOnExecute: { gemini: 'QUOTA_EXHAUSTED', gpt: 'AGENT_DISCONNECTED' }
  });
  try {
    await hAllFail.manager.verifyAll({ liveCheck: true });
    const resFail = await hAllFail.orchestrator.analyzeChannelWithBrain({ channelId: 'canal-allfail' });
    assert.equal(resFail.ok, false);
    assert.equal(resFail.status, 'paused_no_agents');
    assert.deepEqual(resFail.executionReport.availableAtStart, ['gemini', 'gpt']);
    assert.deepEqual(resFail.executionReport.executedProviders, []);
    assert.equal(resFail.recommendations.length, 0);
  } finally {
    rmSync(hAllFail.dir, { recursive: true, force: true });
  }
});

test('Content processing batch queue: automatic failover on Gemini timeout, cross-stage shared history, and bounded Muse wait auto-contingency', async () => {
  // 1. Gemini hangs during content batch -> auto-failover to Muse -> GPT -> Claude completes 100% without stalling!
  const hHang = createHarness({ online: ['gemini', 'muse', 'gpt', 'claude'], hangProviders: ['gemini'] });
  try {
    await hHang.manager.verifyAll({ liveCheck: true });
    const q = createEditorialBatchQueue({
      agentManager: hHang.manager,
      researchYoutube: hHang.researchYoutube,
      vault: hHang.vault,
      collectiveOrchestrator: hHang.orchestrator,
      stageTimeoutMs: 40
    });
    const b = q.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [{ id: 'p1', label: 'Video Failover', format: 'reel', networks: ['youtube', 'instagram'], script: 'Guion real para failover automatico en lote editorial.' }]
    });
    const done = await q.waitForIdle(b.batchId);
    assert.equal(done.status, 'completed');
    assert.equal(done.progress.percent, 100);
    assert.equal(done.pieces[0].stages.gemini.substituted, true);
    assert.equal(done.pieces[0].stages.gemini.executedBy, 'muse');
    assert.ok(done.pieces[0].copies[0].consensusTrace.proposalComparison.length >= 3);
    assert.ok(hHang.batchCalls.at(-1).previousStagesCount >= 2);
  } finally {
    rmSync(hHang.dir, { recursive: true, force: true });
  }

  // 2. Bounded Muse wait timeout automatically triggers collective fallback so batch never stays stuck at 40%
  const hWait = createHarness({ online: ['gemini', 'muse', 'gpt', 'claude'], museMode: 'assisted_web' });
  try {
    await hWait.manager.verifyAll({ liveCheck: true });
    await hWait.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });
    const q = createEditorialBatchQueue({
      agentManager: hWait.manager,
      researchYoutube: hWait.researchYoutube,
      vault: hWait.vault,
      collectiveOrchestrator: hWait.orchestrator,
      museWaitTimeoutMs: 60
    });
    const b = q.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [{ id: 'p2', label: 'Video Watchdog', format: 'reel', networks: ['youtube'], script: 'Guion real para probar watchdog de espera de Muse AI.' }]
    });
    const at40 = await q.waitForIdle(b.batchId);
    assert.equal(at40.status, 'awaiting_muse_batch');

    // Wait briefly past 60ms watchdog so auto-contingency finishes GPT -> Claude to 100%
    await new Promise((r) => setTimeout(r, 120));
    const done = await q.waitForIdle(b.batchId);
    assert.equal(done.status, 'completed');
    assert.equal(done.progress.percent, 100);
    assert.equal(done.pieces[0].stages.muse.substituted, true);
    assert.equal(done.pieces[0].stages.muse.substitutionReason, 'MUSE_WAIT_TIMEOUT_AUTO_CONTINGENCY');
  } finally {
    rmSync(hWait.dir, { recursive: true, force: true });
  }
});
