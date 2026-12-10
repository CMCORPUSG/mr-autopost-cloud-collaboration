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
  createCollectiveOrchestrator
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { renderBackgroundBatchPanel } from '../web/src/local-agents-panel.js';

function makeProposal(provider, pieceTag, networks = ['youtube', 'instagram', 'facebook', 'tiktok']) {
  return {
    contentSummary: `Resumen editorial ${pieceTag} por ${provider}.`,
    copies: networks.map((network) => ({
      network,
      title: `Canal Editorial ${pieceTag} (${provider} ${network})`,
      description: `Descripcion editorial real para ${network} sobre ${pieceTag} elaborada por ${provider} conservando hechos verificados.`,
      hashtags: ['#CanalEditorial', '#Misterio', `#${provider.toUpperCase()}`],
      seoTags: ['canal editorial', network],
      keywords: ['expediente', 'editorial'],
      hook: 'Descubre lo que nadie documentó en el archivo original.',
      cta: 'Guarda este episodio y comparte tu análisis.',
      strategy: `Estrategia de ${provider} adaptada a ${network}.`,
      justification: 'Basado estrictamente en el guion real.',
      category: 'Documental',
      recommendation: 'Publicar con subtítulos ES+EN en horario de mayor retención.'
    }))
  };
}

function createCollectiveHarness({
  online = ['gemini', 'muse', 'gpt', 'claude'],
  museMode = 'automatic',
  cloudflareState = 'OFF',
  cloudflareEnabled = false,
  failProviderWith = {}
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mr-collective-'));
  const vaultPath = join(dir, 'vault.enc');
  const vaultKey = randomBytes(32);
  const vault = createEncryptedVault({ path: vaultPath, key: vaultKey });
  ensureMuseWebRuntime({ projectRoot: dir });

  const onlineSet = new Set(online);
  const callCounts = { research: 0, gemini: 0, muse: 0, gpt: 0, claude: 0 };

  const makeAutoPeer = (id) => ({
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
    executeEditorial: async ({ pieceLabel, networks }) => {
      callCounts[id] += 1;
      if (failProviderWith[id]) {
        const code = failProviderWith[id];
        delete failProviderWith[id];
        throw Object.assign(new Error(`Fallo simulado ${code} en ${id}`), { code });
      }
      return {
        provider: id,
        model: `${id}-m1`,
        text: JSON.stringify(makeProposal(id, pieceLabel.replace(/\s+/g, ''), networks)),
        tokensUsed: { input: 25, output: 55, total: 80 },
        latencyMs: 8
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
    : makeAutoPeer('muse');

  const manager = createLocalAgentManager({
    projectRoot: dir,
    dataDir: dir,
    vault,
    adapters: {
      gemini: makeAutoPeer('gemini'),
      muse: museAdapter,
      gpt: makeAutoPeer('gpt'),
      claude: makeAutoPeer('claude')
    }
  });

  const researchYoutube = async ({ analysis }) => {
    callCounts.research += 1;
    return { status: 'verified', results: [{ title: `Ref ${analysis.label}` }], source: 'youtube_test' };
  };

  let clock = Date.parse('2026-12-08T15:00:00Z');
  const orchestrator = createCollectiveOrchestrator({
    agentManager: manager,
    cloudflareTunnelManager: { getStatus: () => ({ enabled: cloudflareEnabled, state: cloudflareState }) },
    vault,
    now: () => clock
  });

  const queue = createEditorialBatchQueue({
    agentManager: manager,
    researchYoutube,
    vault,
    collectiveOrchestrator: orchestrator,
    now: () => clock
  });

  return {
    dir,
    vault,
    vaultPath,
    vaultKey,
    manager,
    researchYoutube,
    orchestrator,
    queue,
    onlineSet,
    callCounts,
    advanceClockHours: (h) => { clock += h * 3600_000; }
  };
}

const SAMPLE_PIECE = {
  id: 'editorial-1',
  label: 'Canal Editorial Episodio 1',
  format: 'reel',
  networks: ['facebook', 'instagram', 'youtube', 'tiktok'],
  script: 'Guion real de Canal Editorial sobre documentos históricos verificados y estructura narrativa.'
};

test('Scenarios 1-7: Collective resilience across 4 AIs, Gemini off, Muse off, GPT off, Claude off, 2 AIs only, and 1 AI degraded mode — all reach 100% with full schedule & copies', async () => {
  const cases = [
    { name: '4 AIs available', online: ['gemini', 'muse', 'gpt', 'claude'], expectedHealth: 'full_collective', expectSub: false },
    { name: 'Gemini disconnected', online: ['muse', 'gpt', 'claude'], expectedHealth: 'resilient_partial', expectSub: true },
    { name: 'Muse disconnected', online: ['gemini', 'gpt', 'claude'], expectedHealth: 'resilient_partial', expectSub: true },
    { name: 'GPT disconnected', online: ['gemini', 'muse', 'claude'], expectedHealth: 'resilient_partial', expectSub: true },
    { name: 'Claude disconnected', online: ['gemini', 'muse', 'gpt'], expectedHealth: 'resilient_partial', expectSub: true },
    { name: 'Only 2 AIs available (GPT + Claude)', online: ['gpt', 'claude'], expectedHealth: 'resilient_partial', expectSub: true },
    { name: 'Only 1 AI available (Claude degraded mode)', online: ['claude'], expectedHealth: 'degraded_single_ai', expectSub: true }
  ];

  for (const tc of cases) {
    const h = createCollectiveHarness({ online: tc.online });
    try {
      await h.manager.verifyAll({ liveCheck: true });
      const started = h.queue.startBatch({
        channelId: 'canal-editorial',
        confirmed: true,
        pieces: [SAMPLE_PIECE]
      });
      const done = await h.queue.waitForIdle(started.batchId);

      assert.equal(done.status, 'completed', `${tc.name}: status should be completed`);
      assert.equal(done.progress.percent, 100, `${tc.name}: progress must reach 100%`);
      assert.equal(done.collectiveMeta.healthMode, tc.expectedHealth, `${tc.name}: healthMode`);
      if (tc.expectSub) {
        assert.ok(done.collectiveMeta.substitutions.length > 0, `${tc.name}: should record substitutions`);
        assert.ok(done.collectiveMeta.limitations.length > 0, `${tc.name}: should disclose limitations`);
      } else {
        assert.equal(done.collectiveMeta.substitutions.length, 0);
      }

      // Every requested network has title, description, hashtags, seoTags, recommendations, and scheduleProposal
      const piece = done.pieces[0];
      assert.equal(piece.copies.length, 4);
      for (const copy of piece.copies) {
        assert.ok(copy.title.length > 0);
        assert.ok(copy.description.length > 10);
        assert.ok(copy.hashtags.length > 0);
        assert.ok(copy.seoTags.length > 0);
        assert.ok(copy.recommendations.length > 0);
      }
      assert.ok(piece.scheduleProposal);

      // UI renders collective transparency banner cleanly when substituted
      if (tc.expectSub) {
        const html = renderBackgroundBatchPanel({ batch: done });
        assert.match(html, /Orquestador Colectivo MR/);
        assert.match(html, /Sustituciones:/);
      }
    } finally {
      rmSync(h.dir, { recursive: true, force: true });
    }
  }
});

test('Scenario 8: Cloudflare ERROR/offline does NOT block batch — substitutes Muse automatically and reaches 100%', async () => {
  const h = createCollectiveHarness({
    online: ['gemini', 'muse', 'gpt', 'claude'],
    museMode: 'assisted_web',
    cloudflareEnabled: true,
    cloudflareState: 'ERROR'
  });
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });

    const started = h.queue.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [SAMPLE_PIECE]
    });
    const done = await h.queue.waitForIdle(started.batchId);

    assert.equal(done.status, 'completed');
    assert.equal(done.progress.percent, 100);
    assert.equal(done.pieces[0].stages.muse.substituted, true);
    assert.notEqual(done.pieces[0].stages.muse.executedBy, 'muse');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('Scenarios 9-11: All AIs disconnected preserves batch, mid-batch failure substitutes via circuit breaker, and restart recovery never repeats completed stages', async () => {
  // Scenario 9: 0 AIs available -> paused_no_agents, then recovers when GPT connects!
  const h0 = createCollectiveHarness({ online: [] });
  try {
    await h0.manager.verifyAll({ liveCheck: true });
    const started = h0.queue.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [SAMPLE_PIECE]
    });
    assert.equal(started.status, 'paused');
    assert.equal(started.collectiveMeta.healthMode, 'paused_no_agents');

    // Reconnect GPT and resume -> completes to 100% without losing the batch!
    h0.onlineSet.add('gpt');
    await h0.manager.verifyAll({ liveCheck: true });
    h0.queue.resumeBatch(started.batchId);
    const done = await h0.queue.waitForIdle(started.batchId);
    assert.equal(done.status, 'completed');
    assert.equal(done.progress.percent, 100);
  } finally {
    rmSync(h0.dir, { recursive: true, force: true });
  }

  // Scenarios 10 & 11: Mid-batch Gemini quota exhaustion substitutes dynamically + restart preserves completed stages
  const h1 = createCollectiveHarness({
    online: ['gemini', 'muse', 'gpt', 'claude'],
    failProviderWith: { gemini: 'QUOTA_EXHAUSTED' }
  });
  try {
    await h1.manager.verifyAll({ liveCheck: true });
    const started = h1.queue.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [SAMPLE_PIECE]
    });
    const done = await h1.queue.waitForIdle(started.batchId);
    assert.equal(done.status, 'completed');
    assert.equal(done.progress.percent, 100);
    assert.equal(done.pieces[0].stages.gemini.substituted, true);
    assert.equal(done.pieces[0].stages.gemini.executedBy, 'muse');

    // Simulate process restart from encrypted vault: starting same piece again reuses cache (zero duplicate calls!)
    const vault2 = createEncryptedVault({ path: h1.vaultPath, key: h1.vaultKey });
    const queue2 = createEditorialBatchQueue({
      agentManager: h1.manager,
      researchYoutube: h1.researchYoutube,
      vault: vault2
    });
    const prevResearchCalls = h1.callCounts.research;
    const prevGptCalls = h1.callCounts.gpt;
    const restarted = queue2.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      pieces: [SAMPLE_PIECE]
    });
    const done2 = await queue2.waitForIdle(restarted.batchId);
    assert.equal(done2.status, 'completed');
    assert.equal(done2.progress.percent, 100);
    assert.equal(h1.callCounts.research, prevResearchCalls);
    assert.equal(h1.callCounts.gpt, prevGptCalls);
    assert.equal(done2.pieces[0].stages.youtube_research.reusedFromCache, true);
  } finally {
    rmSync(h1.dir, { recursive: true, force: true });
  }
});

test('Scenario 13: Shared channel-isolated collective editorial memory supports 24h/72h/7d evaluations and forbids media storage', () => {
  const h = createCollectiveHarness({ online: ['gemini', 'gpt'] });
  try {
    h.orchestrator.recordLearning({
      channelId: 'canal-editorial',
      contributor: 'gemini',
      bucket: 'successfulPatterns',
      summary: 'Gancho con pregunta documental en los primeros 3 segundos aumenta retención.',
      cohort: { platform: 'youtube', format: 'youtube_shorts', niche: 'misterio', accountAgeBand: '1-2y', language: 'es' }
    });
    h.orchestrator.recordLearning({
      channelId: 'otro-canal',
      contributor: 'claude',
      bucket: 'successfulPatterns',
      summary: 'Patrón exclusivo de otro canal.'
    });

    // Strict channel isolation
    const editorialMem = h.orchestrator.getChannelMemory('canal-editorial');
    assert.equal(editorialMem.successfulPatterns.length, 1);
    assert.equal(editorialMem.zeroMediaStorage, true);
    assert.deepEqual(editorialMem.evaluationWindows, ['24h', '72h', '7d']);

    // Forbids storing videos/images in memory
    assert.throws(
      () => h.orchestrator.recordLearning({ channelId: 'canal-editorial', bucket: 'evidences', summary: 'data:video/mp4;base64,AAAA' }),
      (e) => e.code === 'COLLECTIVE_MEMORY_MEDIA_FORBIDDEN'
    );

    // 24h / 72h / 7d post-publication evaluation lifecycle
    h.orchestrator.registerPublicationForEvaluation({
      channelId: 'canal-editorial',
      publicationId: 'pub-editorial-001',
      platforms: ['youtube', 'instagram']
    });
    assert.equal(h.orchestrator.getDuePostPublicationEvaluations('canal-editorial').length, 0);

    h.advanceClockHours(25);
    assert.deepEqual(
      h.orchestrator.getDuePostPublicationEvaluations('canal-editorial').map((d) => d.window),
      ['24h']
    );
    h.orchestrator.markPublicationEvaluated({
      channelId: 'canal-editorial',
      publicationId: 'pub-editorial-001',
      window: '24h',
      contributor: 'claude',
      summary: 'Retención estable en YouTube Shorts.'
    });

    h.advanceClockHours(50); // 75h total
    assert.deepEqual(
      h.orchestrator.getDuePostPublicationEvaluations('canal-editorial').map((d) => d.window),
      ['72h']
    );

    h.advanceClockHours(100); // 175h total (> 7d)
    assert.deepEqual(
      h.orchestrator.getDuePostPublicationEvaluations('canal-editorial').map((d) => d.window),
      ['72h', '7d']
    );
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});
