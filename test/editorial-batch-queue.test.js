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
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { renderBackgroundBatchPanel } from '../web/src/local-agents-panel.js';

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

function setupHarness({ failOnce = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mr-batch-q-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  ensureMuseWebRuntime({ projectRoot: dir });

  const callCounts = { research: 0, gemini: 0, gpt: 0, claude: 0 };
  const callHistory = [];
  let activeCalls = 0;
  let maxConcurrent = 0;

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
      activeCalls += 1;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      callCounts[id] += 1;
      const parsed = JSON.parse(prompt);
      callHistory.push({ provider: id, pieceLabel, previous: parsed.previousStage?.provider ?? null });
      await new Promise((r) => setTimeout(r, 8));
      activeCalls -= 1;
      if (failOnce[id]) {
        failOnce[id] = false;
        throw Object.assign(new Error(`Fallo transitorio en ${id}`), { code: 'AGENT_EXECUTION_FAILED' });
      }
      return {
        provider: id,
        model: `${id}-m1`,
        text: JSON.stringify(makeProposal(id, pieceLabel.replace(/\s+/g, ''), networks)),
        tokensUsed: { input: 30, output: 60, total: 90 },
        latencyMs: 10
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

  return { dir, vault, manager, researchYoutube, callCounts, callHistory, failOnce, getMaxConcurrent: () => maxConcurrent };
}

test('Background batch queue: consolidates ALL pieces into 1 Muse intervention, shares channel YouTube research, processes pieces with bounded parallelism, and never duplicates AI calls', async () => {
  const h = setupHarness();
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, model: 'Muse Spark', liveCheck: true });

    const queue = createEditorialBatchQueue({
      agentManager: h.manager,
      researchYoutube: h.researchYoutube,
      vault: h.vault
    });

    const pieces = [
      { id: '1', label: 'Video 1', format: 'reel', networks: ['youtube', 'instagram'], script: 'Habito uno de lectura activa diaria con notas.' },
      { id: '2', label: 'Video 2', format: 'reel', networks: ['youtube', 'instagram'], script: 'Habito dos de lectura rapida comprensiva y resumen.' },
      { id: '3', label: 'Video 3', format: 'reel', networks: ['youtube', 'instagram'], script: 'Habito tres de repaso espaciado semanal.' }
    ];

    const started = queue.startBatch({ channelId: 'brand-1', confirmed: true, pieces });
    assert.equal(started.status, 'running');

    // Wait for background automatic stages (YouTube Research -> Gemini for ALL 3 pieces)
    const awaiting = await queue.waitForIdle(started.batchId);
    assert.equal(awaiting.status, 'awaiting_muse_batch');
    assert.equal(h.callCounts.research, 1);
    assert.equal(h.callCounts.gemini, 3);
    assert.equal(h.callCounts.gpt, 0);
    assert.equal(h.callCounts.claude, 0);
    assert.ok(h.getMaxConcurrent() >= 1 && h.getMaxConcurrent() <= 3, 'bounded piece parallelism (<= 3)');

    // Single consolidated batch handoff covers all 3 pieces directed exclusively to Espacio de trabajo Muse AI!
    assert.equal(awaiting.museBatchHandoff.pieceCount, 3);
    assert.deepEqual(awaiting.museBatchHandoff.pieceIds, ['1', '2', '3']);
    assert.equal(awaiting.museBatchHandoff.workspaceUrl, 'https://muse.ai/');
    assert.match(awaiting.museBatchHandoff.conversationTitle, /brand-1/);
    assert.match(awaiting.museBatchHandoff.promptText, /muse\.ai/);
    assert.equal(awaiting.progress.byAgent.gemini.completed, 3);
    assert.equal(awaiting.progress.byAgent.muse.awaitingUser, 3);

    // Discrete notification emitted for automatic Muse MCP batch queueing
    const notifs = queue.listNotifications({ unreadOnly: true });
    assert.equal(notifs[0].type, 'muse_batch_queued_mcp');

    // Submit Muse response for ONLY piece 1 first -> GPT & Claude run AUTOMATICALLY for piece 1 while pieces 2 & 3 still wait for Muse!
    const partialRes = await queue.submitMuseBatchResponse({
      batchId: started.batchId,
      confirmed: true,
      responseText: JSON.stringify({
        items: [{ pieceId: '1', ...makeProposal('muse', 'Video1', ['youtube', 'instagram']) }]
      })
    });
    assert.deepEqual(partialRes.acceptedIds, ['1']);

    const mid = await queue.waitForIdle(started.batchId);
    assert.equal(mid.status, 'awaiting_muse_batch');
    assert.equal(mid.pieces[0].status, 'done');
    assert.equal(h.callCounts.gpt, 1);
    assert.equal(h.callCounts.claude, 1);
    assert.equal(mid.museBatchHandoff.pieceCount, 2);
    assert.deepEqual(mid.museBatchHandoff.pieceIds, ['2', '3']);

    // Now submit remaining pieces 2 & 3 in ONE single paste!
    const finalRes = await queue.submitMuseBatchResponse({
      batchId: started.batchId,
      confirmed: true,
      responseText: JSON.stringify({
        items: [
          { pieceId: '2', ...makeProposal('muse', 'Video2', ['youtube', 'instagram']) },
          { pieceId: '3', ...makeProposal('muse', 'Video3', ['youtube', 'instagram']) }
        ]
      })
    });
    assert.deepEqual(finalRes.acceptedIds, ['2', '3']);

    const done = await queue.waitForIdle(started.batchId);
    assert.equal(done.status, 'completed');
    assert.equal(done.progress.completedPieces, 3);
    assert.equal(done.progress.percent, 100);
    assert.equal(h.callCounts.research, 1);
    assert.equal(h.callCounts.gemini, 3);
    assert.equal(h.callCounts.gpt, 3);
    assert.equal(h.callCounts.claude, 3);
    assert.equal(done.pieces[0].copies.length, 2);
    assert.deepEqual(done.pieces[0].copies[0].consensusTrace.executionOrder, ['gemini', 'muse', 'gpt', 'claude']);

    // Verify strict sequential previousStage handoff
    const gptCalls = h.callHistory.filter((c) => c.provider === 'gpt');
    const claudeCalls = h.callHistory.filter((c) => c.provider === 'claude');
    assert.ok(gptCalls.every((c) => c.previous === 'muse'));
    assert.ok(claudeCalls.every((c) => c.previous === 'gpt'));

    // Starting a new batch with the EXACT same pieces reuses completed cache with ZERO extra AI calls!
    const cachedBatch = queue.startBatch({ channelId: 'brand-1', confirmed: true, pieces });
    const cachedDone = await queue.waitForIdle(cachedBatch.batchId);
    assert.equal(cachedDone.status, 'completed');
    assert.equal(h.callCounts.research, 1, 'no duplicate YouTube Research');
    assert.equal(h.callCounts.gemini, 3, 'no duplicate Gemini calls');
    assert.equal(h.callCounts.gpt, 3, 'no duplicate GPT calls');
    assert.equal(h.callCounts.claude, 3, 'no duplicate Claude calls');
    assert.equal(cachedDone.pieces[0].stages.gemini.reusedFromCache, true);
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('Background batch queue: automatic failover on single-provider error, retry_failed recovery when all automatic peers fail, pause/resume, cancel, and persistence across restart', async () => {
  // 1. When GPT fails once while Claude/Gemini are available, automatic failover completes to 100% without halting!
  const hAuto = setupHarness({ failOnce: { gpt: true } });
  try {
    await hAuto.manager.verifyAll({ liveCheck: true });
    await hAuto.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });
    const qAuto = createEditorialBatchQueue({
      agentManager: hAuto.manager,
      researchYoutube: hAuto.researchYoutube,
      vault: hAuto.vault
    });
    const bAuto = qAuto.startBatch({
      channelId: 'brand-auto-failover',
      confirmed: true,
      pieces: [{ id: '1', label: 'Video Auto', format: 'reel', networks: ['youtube'], script: 'Contenido editorial real para failover automatico.' }]
    });
    await qAuto.waitForIdle(bAuto.batchId);
    await qAuto.submitMuseBatchResponse({
      batchId: bAuto.batchId,
      confirmed: true,
      responseText: JSON.stringify(makeProposal('muse', 'VideoAuto', ['youtube']))
    });
    const autoDone = await qAuto.waitForIdle(bAuto.batchId);
    assert.equal(autoDone.status, 'completed');
    assert.equal(autoDone.progress.percent, 100);
    assert.equal(autoDone.pieces[0].stages.gpt.substituted, true);
    assert.equal(autoDone.pieces[0].stages.gpt.executedBy, 'claude');
  } finally {
    rmSync(hAuto.dir, { recursive: true, force: true });
  }

  // 2. When ALL automatic peers fail transiently on GPT stage, retry_failed recovers WITHOUT repeating Gemini!
  const h = setupHarness();
  try {
    await h.manager.verifyAll({ liveCheck: true });
    await h.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });

    const queue1 = createEditorialBatchQueue({
      agentManager: h.manager,
      researchYoutube: h.researchYoutube,
      vault: h.vault
    });

    const pieces = [
      { id: '1', label: 'Video A', format: 'reel', networks: ['youtube'], script: 'Contenido editorial real sobre productividad diaria.' }
    ];

    const b = queue1.startBatch({ channelId: 'brand-2', confirmed: true, pieces });
    await queue1.waitForIdle(b.batchId);
    assert.equal(h.callCounts.gemini, 1);

    // Pause and simulate restart -> batch persists cleanly in vault
    queue1.pauseBatch(b.batchId);
    const queue2 = createEditorialBatchQueue({
      agentManager: h.manager,
      researchYoutube: h.researchYoutube,
      vault: h.vault
    });
    const persisted = queue2.getBatchStatus(b.batchId);
    assert.equal(persisted.status, 'paused');
    assert.equal(persisted.pieces[0].stages.gemini.status, 'done');

    // Inject transient failures across all 3 automatic peers right before Muse submission
    h.failOnce.gpt = true;
    h.failOnce.claude = true;
    h.failOnce.gemini = true;

    // Submit Muse response -> GPT, Claude, and Gemini fallback fail once -> retry_failed succeeds WITHOUT re-running Gemini stage or Muse!
    await queue2.submitMuseBatchResponse({
      batchId: b.batchId,
      confirmed: true,
      responseText: JSON.stringify(makeProposal('muse', 'VideoA', ['youtube']))
    });
    const afterFail = await queue2.waitForIdle(b.batchId);
    assert.equal(afterFail.status, 'completed_with_errors');
    assert.equal(afterFail.pieces[0].stages.gpt.status, 'failed');
    assert.equal(h.callCounts.gemini, 2); // 1 initial Gemini + 1 fallback attempt on GPT stage

    queue2.retryFailed(b.batchId);
    const recovered = await queue2.waitForIdle(b.batchId);
    assert.equal(recovered.status, 'completed');
    assert.equal(h.callCounts.gemini, 2, 'Gemini stage must NOT be repeated on GPT retry');
    assert.equal(h.callCounts.claude, 2);

    // Cancel test
    const b2 = queue2.startBatch({
      channelId: 'brand-2',
      confirmed: true,
      forceRegenerate: true,
      pieces: [{ id: '9', label: 'Video Cancel', format: 'reel', networks: ['youtube'], script: 'Texto distinto para probar cancelacion inmediata.' }]
    });
    const cancelled = queue2.cancelBatch(b2.batchId);
    await queue2.waitForIdle(b2.batchId);
    assert.ok(['cancelled', 'running'].includes(cancelled.status));
    assert.equal(queue2.getBatchStatus(b2.batchId).status, 'cancelled');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('HTTP /api/v1/local/agents/batch and renderBackgroundBatchPanel render per-AI progress, controls, and notifications', async () => {
  const h = setupHarness();
  await h.manager.verifyAll({ liveCheck: true });
  await h.manager.confirmSession('muse', { confirmedByUser: true, liveCheck: true });

  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: h.vault,
    localAgentManager: h.manager,
    youtubeResearch: h.researchYoutube
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const bootRes = await fetch(`${base}/api/v1/demo/bootstrap`);
    const boot = await bootRes.json();
    const ck = bootRes.headers.get('set-cookie').split(';')[0];
    const post = (body) => fetch(`${base}/api/v1/local/agents/batch`, {
      method: 'POST',
      headers: { cookie: ck, 'content-type': 'application/json', 'x-csrf-token': boot.csrf, origin: base },
      body: JSON.stringify(body)
    });

    const startRes = await post({
      action: 'start',
      channelId: 'demo',
      confirmed: true,
      pieces: [{ id: '1', label: 'Video HTTP', format: 'reel', networks: ['youtube'], script: 'Guion real para prueba HTTP de cola en segundo plano.' }]
    });
    assert.equal(startRes.status, 202);
    const startJson = await startRes.json();
    const batchId = startJson.batch.batchId;

    await server.editorialBatchQueue.waitForIdle(batchId);
    const getRes = await (await fetch(`${base}/api/v1/local/agents/batch?batchId=${encodeURIComponent(batchId)}`, { headers: { cookie: ck } })).json();
    assert.equal(getRes.batch.status, 'awaiting_muse_batch');

    const html = renderBackgroundBatchPanel({ batch: getRes.batch, notifications: getRes.notifications });
    for (const label of ['YouTube Research', 'Gemini', 'Muse AI Web', 'GPT', 'Claude', 'Muse AI (MCP automático)', 'Copiar lote para Muse', 'Enviar respuesta a GPT → Claude', 'Cancelar lote']) {
      assert.ok(html.includes(label), `Batch monitor UI must include: ${label}`);
    }

    const ackRes = await (await post({ action: 'ack_notifications', all: true })).json();
    assert.equal(ackRes.notifications.every((n) => n.read), true);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(h.dir, { recursive: true, force: true });
  }
});

test('deadline aborts a hung Gemini call without starting another agent',async()=>{
 const {withEditorialDeadline}=await import('../src/ai/local-agents/editorial-batch-queue.js');
 let cancelled=false;
 await assert.rejects(withEditorialDeadline(signal=>new Promise(()=>{signal.addEventListener('abort',()=>{cancelled=true;},{once:true});}),{timeoutMs:20,label:'Gemini'}),e=>e.code==='AGENT_TIMEOUT');
 assert.equal(cancelled,true);
});
test('a hung Gemini stage fails over automatically to peers and pauses only when all available providers time out, preserving YouTube research',async()=>{
 const calls=[];const agents=Object.fromEntries(['gemini','muse','gpt','claude'].map(k=>[k,{status:'ON'}]));
 const q=createEditorialBatchQueue({agentManager:{getStatus:()=>({agents}),executeProvider:async (name,{signal})=>{calls.push(name);return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(new Error('cancelled'),{code:'AGENT_CANCELLED'})),{once:true}));}},researchYoutube:async()=>({status:'verified',results:[]}),stageTimeoutMs:25});
 const b=q.startBatch({confirmed:true,pieces:[{id:'1',label:'video',script:'Guion real de historia para análisis editorial.',networks:['youtube']}]});
 const done=await q.waitForIdle(b.batchId);assert.equal(done.status,'paused');assert.equal(done.pieces[0].stages.youtube_research.status,'done');assert.equal(done.pieces[0].stages.gemini.error.code,'AGENT_TIMEOUT');assert.deepEqual(calls,['gemini','muse','gpt','claude']);
});
