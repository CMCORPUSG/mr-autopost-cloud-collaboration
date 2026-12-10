import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';

import { recognizePieceMedia } from '../src/ai/local-agents/media-recognizer.js';
import { analyzeContentSource } from '../src/ai/local-agents/consensus-engine.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createLocalAgentManager } from '../src/ai/local-agents/agent-manager.js';
import { createEditorialBatchQueue } from '../src/ai/local-agents/editorial-batch-queue.js';
import { createCollectiveOrchestrator } from '../src/ai/local-agents/collective-orchestrator.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { recognize } from '../web/src/recognizer.js';
import { organizeContent } from '../web/src/content-organizer.js';

test('Recognition waterfall strictly follows Script > Original SRT > Translated SRT > Audio > Frames > AV without wasting AI inference', async () => {
  let aiInvoked = 0;
  const stubAgentManager = {
    getStatus: () => ({ agents: { gemini: { status: 'ON' } } }),
    executeProvider: async (_p, payload) => {
      aiInvoked += 1;
      return {
        text: JSON.stringify({
          summary: `Multimodal visual+audio check for ${payload.pieceLabel} observed cleanly.`,
          visualElements: ['frame-1'],
          detectedText: ['TITLE'],
          detectedLanguages: ['vi']
        })
      };
    }
  };

  // 1. Valid script skips audiovisual extraction / AI calls completely
  const rScript = await recognizePieceMedia({
    piece: {
      id: 'p-script',
      label: 'Documentary Clip.mp4',
      script: 'Full verified narrative script explaining the historical archive in detail.',
      subtitlesEs: '1\n00:00:01,000 --> 00:00:03,000\nSubtitulo ES\n',
      images: [{ mime: 'image/jpeg', data: 'ZmFrZQ==' }]
    },
    agentManager: stubAgentManager
  });
  assert.equal(rScript.ok, true);
  assert.equal(rScript.recognitionMode, 'script_srt');
  assert.equal(rScript.waterfallStage, 'script');
  assert.equal(rScript.skippedAudiovisual, true);
  assert.equal(aiInvoked, 0);

  // 2. Original SRT (Vietnamese) skips AI calls cleanly and detects 'vi'
  const rViSrt = await recognizePieceMedia({
    piece: {
      id: 'p-vi',
      label: 'ClipVN.mp4',
      subtitlesVi: '1\n00:00:00,000 --> 00:00:04,000\nĐây là câu chuyện lịch sử bằng tiếng Việt chuẩn.\n'
    },
    agentManager: stubAgentManager
  });
  assert.equal(rViSrt.ok, true);
  assert.equal(rViSrt.waterfallStage, 'srt_original');
  assert.ok(rViSrt.detectedLanguages.includes('vi'));
  assert.equal(aiInvoked, 0);

  // 3. Top-level frames + audio (like browser recognize call) executes multimodal recognition cleanly
  const rAv = await recognizePieceMedia({
    piece: {
      id: 'p-av',
      label: 'RawVlog.mp4',
      images: [{ mime: 'image/jpeg', data: 'ZmFrZQ==' }],
      audio: 'UklGRg==',
      probe: { ok: true, durationSec: 28, width: 1080, height: 1920 }
    },
    agentManager: stubAgentManager
  });
  assert.equal(rAv.ok, true);
  assert.equal(rAv.waterfallStage, 'av_combined');
  assert.equal(aiInvoked, 1);

  // 4. Empty unrecognizable piece never fabricates factual summary
  const rEmpty = await recognizePieceMedia({
    piece: { id: 'p-empty', label: 'CorruptOrEmpty.mp4' },
    agentManager: stubAgentManager
  });
  assert.equal(rEmpty.ok, false);
  assert.equal(rEmpty.code, 'MEDIA_RECOGNITION_UNRELIABLE');
});

test('Consensus analyzer supports Vietnamese subtitles & stopwords accurately', () => {
  const res = analyzeContentSource({
    subtitlesVi: '1\n00:00:01,000 --> 00:00:04,000\nCông nghệ trí tuệ nhân tạo của chúng tôi giúp sáng tạo nội dung.\n',
    format: 'reel',
    networks: ['youtube', 'tiktok']
  });
  assert.equal(res.hasSubtitlesVi, true);
  assert.ok(res.detectedLanguages.includes('vi'));
  assert.equal(res.extractedTerms.includes('của'), false, 'Vietnamese stopword should be filtered');
  assert.ok(res.extractedTerms.length > 0);
});

test('Web recognizer & organizer handle reference batch (7 shorts + 10-image carousel + carousel video + ES/EN/VI SRT)', () => {
  const entries = [];
  for (let i = 1; i <= 7; i++) {
    entries.push({ path: `video_${i}.mp4`, size: 1000 });
    entries.push({ path: `video_${i}.jpg`, size: 500 });
    entries.push({ path: `video_${i}.es.srt`, size: 200 });
    entries.push({ path: `video_${i}.en.srt`, size: 200 });
    entries.push({ path: `video_${i}.vi.srt`, size: 200 });
  }
  entries.push({ path: 'carrusel.mp4', size: 1500 });
  entries.push({ path: 'carrusel.png', size: 600 });
  for (let s = 1; s <= 10; s++) {
    entries.push({ path: `${String(s).padStart(3, '0')}.png`, size: 400 });
  }
  const org = organizeContent(entries);
  assert.equal(org.videos.length, 8); // 7 shorts + 1 carousel video
  assert.equal(org.records.filter((r) => r.slot.startsWith('vi:')).length, 7);

  const rec = recognize(entries.map((e) => ({ name: e.path, size: e.size })));
  assert.equal(rec.videos.length, 7);
  assert.equal(rec.images.length, 10);
  assert.ok(rec.carouselVideo);
  assert.ok(rec.videos.every((v) => v.srt.es && v.srt.en && v.srt.vi));
});

test('requireGeminiCoordinator pauses recoverably when Gemini is OFF, and resumes via explicit contingency', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-gemini-gate-'));
  try {
    const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
    const makePeer = (id, auth = true) => ({
      provider: id,
      verify: async () => ({
        installed: true,
        authenticated: auth,
        eligible: auth,
        account: auth ? `${id}@test.local` : null,
        models: [{ id: `${id}-m1`, label: `${id}-m1` }],
        quota: { source: 'test', available: true, exhausted: false },
        lastError: auth ? null : { code: 'SESSION_EXPIRED' }
      }),
      startLogin: async () => ({ status: 'idle' }),
      pollLogin: () => ({ status: 'idle' }),
      cancelLogin: () => {},
      logout: async () => ({ disconnected: true }),
      executeEditorial: async ({ networks = [], pieceLabel = '' }) => ({
        provider: id,
        model: `${id}-m1`,
        text: String(pieceLabel).startsWith('BrainAnalysis:')
          ? JSON.stringify({
            summary: `Summary from ${id}`,
            keyFindings: ['f1'],
            recommendations: [{ priority: 'medium', action: 'Act', rationale: 'Why' }],
            risksOrGaps: [],
            proposedActionPlan: ['Step 1']
          })
          : JSON.stringify({
            contentSummary: `Summary from ${id}`,
            copies: (networks.length ? networks : ['youtube']).map((n) => ({
              network: n,
              title: `Copy (${id})`,
              description: `Generated editorial copy from ${id} with details.`,
              hashtags: ['#Test', '#MR']
            }))
          }),
        tokensUsed: { input: 10, output: 20, total: 30 },
        latencyMs: 5
      })
    });

    const mgr = createLocalAgentManager({
      projectRoot: dir,
      dataDir: dir,
      vault,
      adapters: {
        gemini: makePeer('gemini', false), // disconnected!
        muse: makePeer('muse', true),
        gpt: makePeer('gpt', true),
        claude: makePeer('claude', true)
      }
    });
    await mgr.verifyAll({ liveCheck: true });

    const queue = createEditorialBatchQueue({
      agentManager: mgr,
      researchYoutube: async () => ({ status: 'verified', results: [] }),
      vault
    });
    const blockedBatch = queue.startBatch({
      channelId: 'ch-g1',
      confirmed: true,
      requireGeminiCoordinator: true,
      pieces: [{ id: 'p1', label: 'Reel', format: 'reel', networks: ['youtube'], script: 'Valid test narrative script over twenty chars.' }]
    });
    assert.equal(blockedBatch.status, 'paused_gemini_required');

    // Explicit contingency resumes without Gemini and completes via GPT/Claude/Muse
    const resumed = queue.resumeBatch(blockedBatch.batchId, { allowDegradedWithoutGemini: true });
    assert.equal(resumed.status, 'running');
    const done = await queue.waitForIdle(blockedBatch.batchId);
    assert.equal(done.status, 'completed');

    // Collective Brain coordinator gate + resumeBrainAnalysisJob
    const orch = createCollectiveOrchestrator({ agentManager: mgr, vault });
    const pausedJob = orch.startBrainAnalysisJob({ channelId: 'ch-g1', requireGeminiCoordinator: true });
    assert.equal(pausedJob.status, 'paused_gemini_required');
    const contJob = orch.resumeBrainAnalysisJob(pausedJob.jobId, { allowDegradedWithoutGemini: true });
    const settled = await orch.waitForBrainJobIdle(contJob.jobId);
    assert.equal(settled.status, 'completed');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('POST /api/v1/local/brain/analyze with async:true returns HTTP 202 immediately without blocking UI', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-brain-202-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  const makeOffline = (id) => ({
    provider: id,
    verify: async () => ({ installed: true, authenticated: false, eligible: false, models: [], quota: { available: false } }),
    pollLogin: () => ({ status: 'idle' }),
    startLogin: async () => ({ status: 'idle' }),
    cancelLogin: () => {},
    logout: async () => ({ disconnected: true })
  });
  const slowManager = createLocalAgentManager({
    projectRoot: dir,
    dataDir: dir,
    vault,
    adapters: {
      gemini: {
        provider: 'gemini',
        verify: async () => ({
          installed: true,
          authenticated: true,
          eligible: true,
          account: 'g@test.local',
          models: [{ id: 'g-1', label: 'g-1' }],
          quota: { source: 'test', available: true, exhausted: false }
        }),
        pollLogin: () => ({ status: 'idle' }),
        startLogin: async () => ({ status: 'idle' }),
        cancelLogin: () => {},
        logout: async () => ({ disconnected: true }),
        executeEditorial: async () => {
          await new Promise((r) => setTimeout(r, 600));
          return { provider: 'gemini', model: 'g-1', text: JSON.stringify({ summary: 'Slow valid summary from Gemini', keyFindings: ['f1'], recommendations: [{ priority: 'low', action: 'Act', rationale: 'Why' }], risksOrGaps: [], proposedActionPlan: ['s1'] }) };
        }
      },
      muse: makeOffline('muse'),
      gpt: makeOffline('gpt'),
      claude: makeOffline('claude')
    }
  });
  await slowManager.verifyAll({ liveCheck: true });

  const server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, localAgentManager: slowManager });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const boot = await fetch(`${origin}/api/v1/demo/bootstrap`);
  const { csrf } = await boot.json();
  const cookie = boot.headers.get('set-cookie').split(';')[0];

  const createRes = await fetch(`${origin}/api/v1/local/brands/action`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin, 'x-csrf-token': csrf },
    body: JSON.stringify({ action: 'create', name: 'Async Brain Brand', editorialLanguage: 'en', timezone: 'UTC' })
  });
  const created = await createRes.json();

  const t0 = Date.now();
  const res = await fetch(`${origin}/api/v1/local/brain/analyze`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin, 'x-csrf-token': csrf },
    body: JSON.stringify({ channelId: created.brand.id, async: true, targetLanguage: 'en', forceRefresh: true })
  });
  const elapsed = Date.now() - t0;
  assert.equal(res.status, 202);
  const body = await res.json();
  assert.equal(body.job.status, 'running');
  assert.ok(elapsed < 450, `async:true should return 202 before slow provider settles (${elapsed}ms)`);
  await server.collectiveOrchestrator.waitForBrainJobIdle(body.jobId);
});
