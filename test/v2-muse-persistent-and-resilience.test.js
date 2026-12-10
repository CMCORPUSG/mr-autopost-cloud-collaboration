import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  createMuseWebAdapter,
  createMuseMcpConnector,
  ensureMuseWebRuntime,
  createLocalAgentManager,
  createCollectiveOrchestrator
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';

function makeProposalJson(provider, tag = 'canal') {
  return JSON.stringify({
    contentSummary: `Analisis real por ${provider}`,
    recommendedHooks: ['Gancho verificado'],
    bestTimesLima: ['19:00', '21:00'],
    platformFocus: { youtube: 'Shorts 45s', instagram: 'Reels visual', tiktok: 'Ritmo directo', facebook: 'Historia' },
    copies: ['youtube', 'instagram'].map((network) => ({
      network,
      title: `${tag} ${provider} ${network}`,
      description: `Descripcion real ${provider} para ${network}.`,
      hashtags: ['#MRAutopost', `#${provider.toUpperCase()}`],
      seoTags: ['canal', network],
      keywords: ['canal', 'video'],
      hook: 'Gancho real',
      cta: 'Comenta ahora.',
      strategy: `Estrategia ${provider}`,
      justification: 'Contexto observado.',
      category: 'Educacion',
      recommendation: 'Publicar en hora Lima.'
    }))
  });
}

test('Muse MCP persistence survives past 8h and restarts while exposing honest operational states and limitations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-v2-muse-persist-'));
  let virtualNow = Date.parse('2026-12-09T01:00:00Z');
  const vaultKey = randomBytes(32);
  const vaultPath = join(dir, 'vault.enc');

  try {
    const vault1 = createEncryptedVault({ path: vaultPath, key: vaultKey, separateMetadata: true });
    ensureMuseWebRuntime({ projectRoot: dir });

    let cfRunning = false;
    const cfStub = {
      getStatus: () => ({ state: cfRunning ? 'ON' : 'OFF', running: cfRunning, pid: cfRunning ? 9001 : null }),
      ensureRunning: () => { cfRunning = true; return { state: 'ON', running: true }; },
      stop: () => { cfRunning = false; return { state: 'OFF', running: false }; }
    };

    const connector1 = createMuseMcpConnector({
      vault: vault1,
      cloudflareManager: cfStub,
      now: () => virtualNow,
      editorialBatchQueue: {
        listPendingMuseBatches: () => [],
        submitMuseBatchResponse: async () => ({ ok: false }),
        getBatch: () => null
      }
    });
    connector1.configure({
      publicEndpointUrl: 'https://muse-editorial.example.com/mcp',
      publicEndpointApproved: true,
      workspaceName: 'MR AUTOPOST CLOUD',
      scheduledIntervalMinutes: 5
    });

    const adapter1 = createMuseWebAdapter({ vault: vault1, now: () => virtualNow });
    adapter1.setMcpStatusProvider(() => connector1.getStatus());

    await adapter1.confirmSession({ confirmedByUser: true, model: 'Muse Spark', liveCheck: true });
    const initialSnap = await adapter1.verify({ liveCheck: true });
    assert.equal(initialSnap.state, 'ON');
    assert.equal(initialSnap.mcpPersistentReady, true);
    assert.equal(initialSnap.mcpConnectorAuth?.autoRenewalSupported, false);
    assert.equal(initialSnap.mcpConnectorAuth?.nextRealExpiryAt, null);

    // Advance clock +10 hours (> 8h web session confirmation TTL) and simulate full restart!
    virtualNow += 10 * 3600_000;
    const vault2 = createEncryptedVault({ path: vaultPath, key: vaultKey, separateMetadata: true });
    const connector2 = createMuseMcpConnector({
      vault: vault2,
      cloudflareManager: cfStub,
      now: () => virtualNow,
      editorialBatchQueue: {
        listPendingMuseBatches: () => [],
        submitMuseBatchResponse: async () => ({ ok: false }),
        getBatch: () => null
      }
    });
    const adapter2 = createMuseWebAdapter({ vault: vault2, now: () => virtualNow });
    adapter2.setMcpStatusProvider(() => connector2.getStatus());

    const afterRestart = await adapter2.verify({ liveCheck: true });
    assert.equal(afterRestart.state, 'ON', 'MCP persistent connector must stay ON past 8h and restarts');
    assert.equal(afterRestart.mcpPersistentReady, true);
    assert.equal(afterRestart.assistedWebSession?.expired, true, 'assisted browser metadata truthfully shows 8h elapsed');
    assert.equal(afterRestart.nextRealExpiryAt, null);

    const status = connector2.getStatus();
    assert.equal(status.operationalState, 'REPOSO');
    assert.equal(status.persistentConfig, true);
    assert.equal(status.autoRenewalSupported, false);
    assert.match(status.verifiableConsumption.note, /sin API de cuota|no expone API oficial de cuota/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Collective orchestrator adapts across 4, 3, 2, 1, and 0 AIs and tolerates single provider timeout without false attribution', async () => {
  async function runScenario({ online, hangProviders = [] }) {
    const dir = mkdtempSync(join(tmpdir(), 'mr-v2-resil-'));
    const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32), separateMetadata: true });
    ensureMuseWebRuntime({ projectRoot: dir });
    const onSet = new Set(online);
    const hangSet = new Set(hangProviders);
    const executed = [];

    try {
      const makePeer = (id) => ({
        provider: id,
        verify: async () => ({
          provider: id,
          installed: true,
          authenticated: onSet.has(id),
          eligible: onSet.has(id),
          state: onSet.has(id) ? 'ON' : 'OFF',
          version: '1.0.0',
          account: onSet.has(id) ? `${id}@owner` : null,
          models: [{ id: `${id}-m1`, label: `${id} M1` }],
          quota: { windows: [], exhausted: false }
        }),
        startLogin: async () => ({ status: 'idle' }),
        pollLogin: () => ({ status: 'idle' }),
        cancelLogin: () => {},
        logout: async () => ({ disconnected: true }),
        executeEditorial: async ({ prompt, signal }) => {
          executed.push(id);
          if (hangSet.has(id)) {
            await new Promise((_, reject) => {
              signal?.addEventListener('abort', () => reject(Object.assign(new Error('AGENT_TIMEOUT'), { code: 'AGENT_TIMEOUT' })), { once: true });
            });
          }
          const parsed = JSON.parse(prompt);
          if (parsed.task === 'collective_channel_brain_analysis') {
            return {
              model: `${id}-m1`,
              text: JSON.stringify({
                summary: `Analisis ${id}`,
                recommendedHours: ['19:30'],
                bestFormats: ['Shorts'],
                topics: ['Historia'],
                competitorSignals: [],
                recommendations: ['Usar gancho inicial directo'],
                nextActions: ['Preparar 3 shorts'],
                confidence: 0.85
              }),
              usage: { tokens: 100 }
            };
          }
          return { model: `${id}-m1`, text: makeProposalJson(id), usage: { tokens: 100 } };
        }
      });

      const museAdapter = createMuseWebAdapter({
        projectRoot: dir,
        vault,
        now: () => Date.now(),
        fetchImpl: async () => ({ status: 200, ok: true }),
        openPortalImpl: async () => ({ opened: false, method: 'test' })
      });
      museAdapter.setMcpStatusProvider(() => ({
        configured: true,
        publicEndpointApproved: true,
        publicEndpointUrl: 'https://muse-editorial.example.com/mcp',
        running: true
      }));
      const manager = createLocalAgentManager({
        projectRoot: dir,
        dataDir: dir,
        vault,
        adapters: { gemini: makePeer('gemini'), muse: museAdapter, gpt: makePeer('gpt'), claude: makePeer('claude') }
      });
      await manager.verifyAll({ liveCheck: true });
      if (onSet.has('muse')) {
        await manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });
      }
      const orch = createCollectiveOrchestrator({
        agentManager: manager,
        vault
      });

      const res = await orch.analyzeChannelWithBrain({
        channelId: 'canal-editorial',
        channelName: 'Canal Editorial',
        stageTimeoutMs: 40,
        museBrainRunner: onSet.has('muse') && !hangSet.has('muse')
          ? async () => ({
              provider: 'muse',
              model: 'Muse Spark',
              text: JSON.stringify({
                summary: 'Analisis creativo Muse para Canal Editorial.',
                keyFindings: ['Gancho inicial en primeros 2 segundos eleva retencion'],
                recommendations: [
                  {
                    category: 'creatividad',
                    text: 'Abrir con pregunta directa de misterio real',
                    rationale: 'Refuerza retencion inicial en Shorts',
                    basedOn: 'editorial_hypothesis'
                  }
                ],
                evaluationOfPrevious: 'Mejora gancho sobre base Gemini',
                risksOrGaps: [],
                proposedActionPlan: ['Grabar gancho alternativo']
              })
            })
          : null,
        forceRefresh: true
      });
      return { res, executed };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 4 AIs
  const s4 = await runScenario({ online: ['gemini', 'muse', 'gpt', 'claude'] });
  assert.equal(s4.res.ok, true);
  assert.equal(s4.res.orchestrator.healthMode, 'full_collective');
  assert.ok(s4.res.executionReport.executedProviders.includes('muse'));

  // 3 AIs (Muse offline)
  const s3 = await runScenario({ online: ['gemini', 'gpt', 'claude'] });
  assert.equal(s3.res.ok, true);
  assert.equal(s3.res.orchestrator.healthMode, 'resilient_partial');
  assert.ok(!s3.res.executionReport.executedProviders.includes('muse'));

  // 2 AIs (only Gemini + Claude)
  const s2 = await runScenario({ online: ['gemini', 'claude'] });
  assert.equal(s2.res.ok, true);
  assert.equal(s2.res.orchestrator.healthMode, 'resilient_partial');

  // 1 AI (degraded mode — only Claude)
  const s1 = await runScenario({ online: ['claude'] });
  assert.equal(s1.res.ok, true);
  assert.equal(s1.res.orchestrator.healthMode, 'degraded_single_ai');
  assert.deepEqual(s1.res.executionReport.executedProviders, ['claude']);

  // 0 AIs (recoverable pause — never fabricates results!)
  const s0 = await runScenario({ online: [] });
  assert.equal(s0.res.ok, false);
  assert.equal(s0.res.status, 'paused_no_agents');
  assert.equal(s0.executed.length, 0);

  // Timeout on Gemini & GPT -> falls back cleanly to Claude without halting
  const sTimeout = await runScenario({ online: ['gemini', 'gpt', 'claude'], hangProviders: ['gemini', 'gpt'] });
  assert.equal(sTimeout.res.ok, true);
  assert.ok(sTimeout.res.executionReport.executedProviders.includes('claude'));
  assert.ok(!sTimeout.res.executionReport.executedProviders.includes('gemini'), 'timed-out Gemini must NEVER be falsely attributed');
});
