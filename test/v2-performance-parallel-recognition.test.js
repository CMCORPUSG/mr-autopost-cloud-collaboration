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
  createEditorialBatchQueue
} from '../src/ai/local-agents/index.js';
import { recognizePieceMedia, computePlatformCompatibility } from '../src/ai/local-agents/media-recognizer.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';

function makeCopies(provider, tag, networks, length = 'balanced') {
  return {
    contentSummary: `Resumen factual ${tag} por ${provider}.`,
    copies: networks.map((network) => ({
      network,
      title: `${tag} (${network} ${length})`,
      description: `Texto adaptado para ${network} (${length}) sobre ${tag} generado por ${provider} sin repetir ni inventar datos.`,
      hashtags: ['#Expediente', `#${network.toUpperCase()}`],
      seoTags: [tag, network],
      keywords: [tag, network],
      hook: `Gancho ${network}`,
      cta: `Comenta sobre ${tag}.`,
      strategy: `Estrategia ${provider}`,
      justification: 'Basado en hechos observables.',
      category: 'Documental',
      recommendation: 'Horario sugerido en America/Lima.'
    }))
  };
}

function createPerfHarness({ stageDelayMs = 45, online = ['gemini', 'gpt', 'claude'], failPieceIds = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mr-v2-perf-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32), separateMetadata: true });
  ensureMuseWebRuntime({ projectRoot: dir });

  const failSet = new Set(failPieceIds);
  const counts = { research: 0, gemini: 0, gpt: 0, claude: 0 };
  let active = 0;
  let maxConcurrent = 0;

  const onlineSet = new Set(online);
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
      models: [{ id: `${id}-m1`, label: `${id} M1` }],
      quota: { windows: [], exhausted: false }
    }),
    startLogin: async () => ({ status: 'idle' }),
    pollLogin: () => ({ status: 'idle' }),
    cancelLogin: () => {},
    logout: async () => ({ disconnected: true }),
    executeEditorial: async ({ prompt, pieceLabel, networks }) => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      const parsed = JSON.parse(prompt);
      if (parsed.task && /recognition/.test(parsed.task)) {
        await new Promise((r) => setTimeout(r, 4));
        active -= 1;
        return {
          provider: id,
          model: `${id}-m1`,
          text: JSON.stringify({
            summary: `Contenido visual verificado para ${pieceLabel}.`,
            visualElements: ['escena nocturna', 'texto en pantalla'],
            detectedText: ['EXP010'],
            detectedLanguages: ['es']
          }),
          tokensUsed: { input: 10, output: 20, total: 30 },
          latencyMs: 4
        };
      }
      counts[id] += 1;
      await new Promise((r) => setTimeout(r, stageDelayMs));
      active -= 1;
      if (failSet.has(pieceLabel)) {
        throw Object.assign(new Error(`Fallo simulado en ${pieceLabel}`), { code: 'AGENT_EXECUTION_FAILED' });
      }
      const length = parsed.copyLength || 'balanced';
      return {
        provider: id,
        model: `${id}-m1`,
        text: JSON.stringify(makeCopies(id, pieceLabel, networks, length)),
        tokensUsed: { input: 30, output: 60, total: 90 },
        latencyMs: stageDelayMs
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

  const researchYoutube = async () => {
    counts.research += 1;
    await new Promise((r) => setTimeout(r, stageDelayMs));
    return { status: 'verified', results: [{ videoId: 'yt-1', title: 'Caso real público', channelTitle: 'Canal Ref' }], source: 'youtube_test' };
  };

  return { dir, vault, manager, researchYoutube, counts, clearFailures: () => failSet.clear(), getMaxConcurrent: () => maxConcurrent };
}

test('recognizePieceMedia handles script/SRT, unscripted video (frames+audio), silent video, ordered carousel, and platform limits', async () => {
  // 1. Script / SRT fast path
  const scripted = await recognizePieceMedia({
    piece: { id: 'p-srt', label: 'EXP010-short-01.mp4', format: 'reel', script: 'Historia verificada sobre relojes antiguos.' }
  });
  assert.equal(scripted.ok, true);
  assert.equal(scripted.recognitionMode, 'script_srt');

  // 2. Unscripted video (frames + audio + MP4 probe) — NO EDITORIAL_SOURCE_REQUIRED
  const unscripted = await recognizePieceMedia({
    piece: {
      id: 'p-vid',
      label: 'EXP010-short-01.mp4',
      format: 'reel',
      mediaInspection: {
        probe: { durationSec: 32, width: 1080, height: 1920, ok: true },
        frames: [{ mime: 'image/jpeg', data: 'ZmFrZV9mcmFtZQ==' }],
        audio: { data: 'ZmFrZV9hdWRpbw==' },
        transcript: 'Relato real en campo abierto.'
      }
    }
  });
  assert.equal(unscripted.ok, true);
  assert.equal(unscripted.recognitionMode, 'video_without_script');
  assert.equal(unscripted.hasAudio, true);
  assert.match(unscripted.factualContext, /Relato real en campo abierto/);

  // 3. Silent video (visual frames only, honest non-hallucination note)
  const silent = await recognizePieceMedia({
    piece: {
      id: 'p-silent',
      label: 'EXP010-short-02.mp4',
      format: 'reel',
      mediaInspection: {
        probe: { durationSec: 18, width: 1080, height: 1920, ok: true },
        frames: [{ mime: 'image/jpeg', data: 'ZmFrZV9mcmFtZV8y' }],
        hasAudio: false
      }
    }
  });
  assert.equal(silent.ok, true);
  assert.equal(silent.recognitionMode, 'video_without_audio');
  assert.equal(silent.hasAudio, false);
  assert.match(silent.factualContext, /Sin pista de audio hablada/);

  // 4. Ordered carousel of 10 slides + platform compatibility check
  const slideNames = Array.from({ length: 10 }, (_, i) => `lamina_${String(i + 1).padStart(2, '0')}.jpg`);
  const carousel = await recognizePieceMedia({
    piece: {
      id: 'slides',
      label: 'Carrusel Expediente 010',
      format: 'carousel',
      networks: ['facebook', 'instagram', 'tiktok', 'youtube'],
      mediaInspection: {
        slideCount: 10,
        slideNames,
        slides: slideNames.map((name) => ({ name, mime: 'image/jpeg', data: 'ZmFrZV9zbGlkZQ==' }))
      }
    }
  });
  assert.equal(carousel.ok, true);
  assert.equal(carousel.recognitionMode, 'carousel');
  assert.equal(carousel.slideCount, 10);
  assert.deepEqual(carousel.slideNames, slideNames);
  assert.equal(carousel.platformCompatibility.youtube.compatible, false);
  assert.equal(carousel.platformCompatibility.instagram.compatible, true);
  assert.equal(carousel.platformCompatibility.facebook.compatible, true);
  assert.equal(carousel.platformCompatibility.tiktok.compatible, true);

  // Flexible limits (IG <= 10, FB/TT <= 35)
  const compat12 = computePlatformCompatibility('carousel', { networks: ['facebook', 'instagram', 'tiktok', 'youtube'], slideCount: 12 });
  assert.equal(compat12.facebook.compatible, true);
  assert.equal(compat12.tiktok.compatible, true);
  assert.equal(compat12.instagram.compatible, false);
  assert.equal(compat12.youtube.compatible, false);
});

test('Parallel batch processes 2 unscripted Shorts + 1 Carousel x 4 networks with accurate partial progress, retryMissingPieces, and measured speedup', async () => {
  const pieces = [
    {
      id: 'short-1',
      label: 'EXP010-short-01.mp4',
      format: 'reel',
      networks: ['facebook', 'instagram', 'tiktok', 'youtube'],
      mediaInspection: {
        probe: { durationSec: 28, width: 1080, height: 1920, ok: true },
        frames: [{ mime: 'image/jpeg', data: 'ZnJhbWUx' }],
        transcript: 'Archivo historico nocturno numero uno.'
      }
    },
    {
      id: 'short-2',
      label: 'EXP010-short-02.mp4',
      format: 'reel',
      networks: ['facebook', 'instagram', 'tiktok', 'youtube'],
      mediaInspection: {
        probe: { durationSec: 24, width: 1080, height: 1920, ok: true },
        frames: [{ mime: 'image/jpeg', data: 'ZnJhbWUy' }],
        hasAudio: false
      }
    },
    {
      id: 'slides',
      label: 'Carrusel Expediente 010',
      format: 'carousel',
      networks: ['facebook', 'instagram', 'tiktok', 'youtube'],
      mediaInspection: {
        slideCount: 10,
        slideNames: Array.from({ length: 10 }, (_, i) => `0${i + 1}.jpg`.slice(-6)),
        slides: [{ name: '01.jpg', mime: 'image/jpeg', data: 'c2xpZGUx' }]
      }
    }
  ];

  // Baseline Serial Measurement (concurrency=1, shareChannelResearch=false)
  const hSerial = createPerfHarness({ stageDelayMs: 40 });
  // Parallel V2 Measurement (concurrency=3, shareChannelResearch=true)
  const hParallel = createPerfHarness({ stageDelayMs: 40 });

  try {
    await hSerial.manager.verifyAll({ liveCheck: true });
    await hParallel.manager.verifyAll({ liveCheck: true });

    const qSerial = createEditorialBatchQueue({
      agentManager: hSerial.manager,
      researchYoutube: hSerial.researchYoutube,
      vault: hSerial.vault,
      concurrency: 1,
      shareChannelResearch: false
    });
    const tSerial0 = Date.now();
    const sStart = qSerial.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      allowPartialAgents: true,
      partialConsentConfirmed: true,
      copyLength: 'express',
      pieces
    });
    const sDone = await qSerial.waitForIdle(sStart.batchId);
    const serialMs = Date.now() - tSerial0;

    const qParallel = createEditorialBatchQueue({
      agentManager: hParallel.manager,
      researchYoutube: hParallel.researchYoutube,
      vault: hParallel.vault,
      concurrency: 3,
      shareChannelResearch: true
    });
    const tPar0 = Date.now();
    const pStart = qParallel.startBatch({
      channelId: 'canal-editorial',
      confirmed: true,
      allowPartialAgents: true,
      partialConsentConfirmed: true,
      copyLength: 'express',
      pieces
    });
    const pDone = await qParallel.waitForIdle(pStart.batchId);
    const parallelMs = Date.now() - tPar0;

    console.log(`[BENCHMARK_V2_3_PIECES_4_NETS] serialMs=${serialMs} parallelMs=${parallelMs}`);

    assert.equal(sDone.status, 'completed');
    assert.equal(pDone.status, 'completed');
    assert.equal(pDone.progress.totalLoadedPieces, 3);
    assert.equal(pDone.progress.completedPieces, 3);
    assert.equal(pDone.progress.excludedPieces, 0);
    assert.equal(pDone.progress.destinations.total, 12);
    assert.equal(hSerial.counts.research, 3);
    assert.equal(hParallel.counts.research, 1, 'shared channel research avoids duplicate YT lookups');
    assert.ok(hParallel.getMaxConcurrent() >= 2, `expected concurrent pieces >= 2, got ${hParallel.getMaxConcurrent()}`);
    assert.ok(parallelMs < serialMs, `expected parallelMs (${parallelMs}) < serialMs (${serialMs})`);
  } finally {
    rmSync(hSerial.dir, { recursive: true, force: true });
    rmSync(hParallel.dir, { recursive: true, force: true });
  }
});

test('Partial batch failure reports accurate partial_completed (never false 100%) and retryMissingPieces processes ONLY missing piece', async () => {
  const h = createPerfHarness({ stageDelayMs: 5, failPieceIds: ['EXP010-short-02.mp4'] });
  try {
    await h.manager.verifyAll({ liveCheck: true });
    const q = createEditorialBatchQueue({
      agentManager: h.manager,
      researchYoutube: h.researchYoutube,
      vault: h.vault,
      concurrency: 3,
      shareChannelResearch: true
    });
    const started = q.startBatch({
      channelId: 'ch-partial',
      confirmed: true,
      allowPartialAgents: true,
      partialConsentConfirmed: true,
      pieces: [
        { id: '1', label: 'EXP010-short-01.mp4', format: 'reel', networks: ['facebook', 'youtube'], script: 'Video 1 valido.' },
        { id: '2', label: 'EXP010-short-02.mp4', format: 'reel', networks: ['facebook', 'youtube'], script: 'Video 2 falla primero.' },
        { id: '3', label: 'Carrusel', format: 'carousel', networks: ['facebook', 'instagram'], mediaInspection: { slideCount: 4, slideNames: ['1.jpg', '2.jpg', '3.jpg', '4.jpg'] } }
      ]
    });
    const partial = await q.waitForIdle(started.batchId);
    assert.notEqual(partial.status, 'completed');
    assert.equal(partial.progress.totalLoadedPieces, 3);
    assert.equal(partial.progress.completedPieces, 2);
    assert.ok(partial.progress.percent < 100, `percent must be < 100 when 1/3 pieces failed (got ${partial.progress.percent})`);

    h.clearFailures();
    const callsBeforeRetry = h.counts.gemini;
    const retried = q.retryMissingPieces(started.batchId, {
      updatedPieces: [{ id: '2', label: 'EXP010-short-02-fixed.mp4', script: 'Video 2 recuperado sin repetir 1 ni 3.' }]
    });
    assert.equal(retried.status, 'running');
    const done = await q.waitForIdle(started.batchId);
    assert.equal(done.status, 'completed');
    assert.equal(done.progress.completedPieces, 3);
    // Only the 1 missing piece should run Gemini again
    assert.equal(h.counts.gemini - callsBeforeRetry, 1);
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});
