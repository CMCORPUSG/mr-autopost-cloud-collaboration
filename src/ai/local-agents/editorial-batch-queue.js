// Persistent Background Editorial Batch Queue Engine — MR AUTOPOST CLOUD
//
// Processes ALL editorial pieces in the background with ZERO desktop focus stealing,
// ZERO cursor/keyboard/clipboard interference, and minimal user interruptions:
// - Strictly enforces: YouTube Research -> Gemini -> Muse AI Web -> GPT -> Claude -> Cronograma inteligente.
// - Gemini is mandatory: no piece can advance to Muse, GPT, or Claude without Gemini's validated analysis.
// - Runs agents strictly sequentially (1 turn per agent per piece, NEVER in parallel).
// - Reuses completed stage outputs by content hash (zero duplicate queries, zero wasted tokens).
// - Consolidates ALL pieces awaiting Muse AI Web into ONE single batch handoff (1 user intervention per batch).
// - Keeps automatic background stages (YouTube Research, Gemini, GPT, Claude) running while other pieces wait for Muse.
// - Persists queue & stage progress in the encrypted local vault (non-secret editorial metadata only).
// - Supports Pause, Resume, Cancel, Retry Failed, per-AI individual progress, and discrete notifications.

import { createHash, randomUUID } from 'node:crypto';
import {
  analyzeContentSource,
  extractJsonObject,
  validateAgentProposal,
  proposeScheduleFromRealData
} from './consensus-engine.js';
import { DEFAULT_MUSE_WORKSPACE_URL, estimateObservedTokens } from './muse-web-adapter.js';
import { createCollectiveOrchestrator } from './collective-orchestrator.js';
import { recognizePieceMedia, computePlatformCompatibility } from './media-recognizer.js';

const BATCH_VAULT_KEY = 'local-agents:editorial-batch:v1';
const STAGE_ORDER = Object.freeze(['youtube_research', 'gemini', 'muse', 'gpt', 'claude']);
const SUPPORTED_AGENTS = Object.freeze(['gemini', 'muse', 'gpt', 'claude']);
const SUPPORTED_LANGUAGES = Object.freeze(['es', 'en', 'vi']);
const normalizeTargetLanguage = (lang) => {
  const code = String(lang || '').toLowerCase().slice(0, 2);
  return SUPPORTED_LANGUAGES.includes(code) ? code : 'es';
};
const LANGUAGE_DIRECTIVES = Object.freeze({
  es: 'IDIOMA EDITORIAL OBLIGATORIO: ESPAÑOL (es). Redacta estrategia, resumen, títulos, descripciones, hashtags, etiquetas SEO, palabras clave, hook, CTA y justificación en español natural. Conserva nombres propios y términos técnicos cuando corresponda, sin restringir tus fuentes de investigación a un solo idioma.',
  en: 'MANDATORY EDITORIAL OUTPUT LANGUAGE: ENGLISH (en). Write all summaries, titles, descriptions, hashtags, SEO tags, keywords, hooks, CTAs, strategies, and justifications naturally in English. Preserve proper nouns and technical terms where appropriate, without limiting research sources to one language.',
  vi: 'NGÔN NGỮ BIÊN TẬP BẮT BUỘC: TIẾNG VIỆT (vi - UTF-8). Hãy viết toàn bộ tóm tắt, tiêu đề, mô tả, hashtag, thẻ SEO, từ khóa, hook, CTA, chiến lược và giải thích bằng tiếng Việt tự nhiên chuẩn UTF-8. Giữ nguyên tên riêng và thuật ngữ kỹ thuật khi phù hợp, không giới hạn nguồn nghiên cứu chỉ trong một ngôn ngữ.'
});
const COPY_LENGTH_PROFILES = Object.freeze({
  express: Object.freeze({ titleMax: 70, descMax: 240, hashtags: '3..5', guidance: 'Copy EXPRESS: ultra conciso, gancho inmediato en 1 línea, descripción breve y directa.' }),
  balanced: Object.freeze({ titleMax: 90, descMax: 480, hashtags: '4..6', guidance: 'Copy EQUILIBRADO: claro, profesional, sin relleno repetitivo y orientado a retención.' }),
  detailed: Object.freeze({ titleMax: 100, descMax: 1100, hashtags: '5..8', guidance: 'Copy DETALLADO: contexto narrativo estructurado, puntos clave y CTA preciso.' })
});

const AGENT_LENSES = Object.freeze({
  gemini: 'Cerebro obligatorio: analiza la investigación oficial de YouTube suministrada y el guion/subtítulos; define estrategia factual, términos verificables y primera propuesta. No confundas vistas con volumen de búsqueda.',
  muse: 'Recibe la investigación y propuesta de Gemini, potencia la creatividad, el ángulo narrativo, el gancho inicial y el atractivo para la audiencia conservando los hechos de Gemini, y entrega su resultado a GPT.',
  gpt: 'Recibe la propuesta creativa de Muse y optimiza SEO, títulos, descripciones, palabras clave y hashtags adaptados a cada plataforma.',
  claude: 'Realiza la revisión editorial final sobre la propuesta optimizada de GPT: claridad, tono natural, retención, cumplimiento de límites por red y coherencia lista para el cronograma inteligente.'
});

const STAGE_LABELS = Object.freeze({
  youtube_research: 'YouTube Research',
  gemini: 'Gemini',
  muse: 'Muse AI Web',
  gpt: 'GPT',
  claude: 'Claude'
});

const fail = (code, message, status = 400, extra = {}) =>
  Object.assign(new Error(message || code), { code, status, ...extra });

// Bound the entire stage including startup/auth, not just inference.
export async function withEditorialDeadline(run,{signal=null,timeoutMs=150000,label='Agente'}={}){
 const limit=Math.max(1,Math.min(180000,Number(timeoutMs)||150000));
 const ac=new AbortController();
 let timer,onAbort;
 const work=new Promise((resolve,reject)=>{
  onAbort=()=>{reject(fail('AGENT_CANCELLED','Operación cancelada.'));ac.abort();};
  if(signal?.aborted){onAbort();return;}
  signal?.addEventListener('abort',onAbort,{once:true});
  timer=setTimeout(()=>{reject(fail('AGENT_TIMEOUT',label+' superó '+Math.ceil(limit/1000)+' s en total. Respuesta no confirmada. Revisa la sesión y reintenta manualmente.'));ac.abort();},limit);
  Promise.resolve().then(()=>{if(ac.signal.aborted)throw fail('AGENT_CANCELLED','Operación cancelada.');return run(ac.signal);}).then(resolve,reject);
 });
 try{return await work;}finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);}
}

function computePieceContentHash({ channelId, analysis, targetLanguage = 'es', copyLength = 'balanced' }) {
  return createHash('sha256')
    .update(JSON.stringify({
      channelId: String(channelId ?? ''),
      format: analysis.format,
      networks: [...analysis.networks].sort(),
      targetLanguage: normalizeTargetLanguage(targetLanguage),
      copyLength: String(copyLength || 'balanced'),
      briefText: analysis.briefText
    }))
    .digest('hex');
}

function resolveCopyLength(rawLength, format = 'reel') {
  if (rawLength && Object.hasOwn(COPY_LENGTH_PROFILES, rawLength)) return rawLength;
  if (format === 'youtube_shorts' || format === 'short' || format === 'reel') return 'balanced';
  return 'balanced';
}

function compactResearchForPrompt(research) {
  if (!research || typeof research !== 'object') return null;
  return {
    status: research.status,
    query: research.query ?? null,
    results: (Array.isArray(research.results) ? research.results : []).slice(0, 5).map((r) => ({
      title: r.title,
      channelTitle: r.channelTitle ?? null,
      views: r.views ?? null,
      likes: r.likes ?? null
    }))
  };
}

function buildStagePrompt({ provider, assignedProvider = null, analysis, research, previous, previousStages = [], channelMemory = null, copyLength = 'balanced', targetLanguage = 'es' }) {
  const effectiveRole = AGENT_LENSES[provider] || 'Calidad editorial y cumplimiento por plataforma.';
  const lengthMode = resolveCopyLength(copyLength, analysis.format);
  const lengthSpec = COPY_LENGTH_PROFILES[lengthMode] || COPY_LENGTH_PROFILES.balanced;
  const resolvedLang = normalizeTargetLanguage(targetLanguage);
  const subNote = assignedProvider && assignedProvider !== provider
    ? `Nota de sustitución dinámica: actúas como ${assignedProvider.toUpperCase()} cubriendo la etapa editorial de ${provider.toUpperCase()} porque ${provider.toUpperCase()} no está disponible en este momento.`
    : '';
  const systemInstructions = [
    'Eres un agente editorial de MR AUTOPOST CLOUD (orden: Gemini → Muse AI → GPT → Claude).',
    LANGUAGE_DIRECTIVES[resolvedLang],
    `Tu responsabilidad: ${effectiveRole}`,
    lengthSpec.guidance,
    subNote,
    'Reglas: usa el contexto verificado, memoria del canal y referencias YouTube sin inventar cifras ni copiar literalmente etapas previas; diferencia texto único por red; responde SOLO JSON válido; sin < ni > en YouTube.'
  ].filter(Boolean).join('\n');

  const prompt = JSON.stringify({
    task: 'editorial_sequential_refinement',
    stage: provider,
    executedBy: assignedProvider || provider,
    targetLanguage: resolvedLang,
    copyLength: lengthMode,
    youtubeResearch: compactResearchForPrompt(research),
    channelEditorialMemory: channelMemory,
    previousStage: previous ? { provider: previous.provider, executedBy: previous.executedBy ?? previous.provider, summary: previous.summary, copies: previous.copies } : null,
    previousStages: previousStages.map((st) => ({
      stage: st.provider,
      executedBy: st.executedBy ?? st.provider,
      substituted: Boolean(st.substituted),
      summary: String(st.summary || '').slice(0, 220)
    })),
    piece: {
      label: analysis.label,
      format: analysis.format,
      networks: analysis.compatibleNetworks?.length ? analysis.compatibleNetworks : analysis.networks,
      detectedLanguages: analysis.detectedLanguages,
      keyTerms: (analysis.extractedTerms || []).slice(0, 8),
      sourceText: String(analysis.briefText || '').slice(0, 1800)
    },
    requiredJsonSchema: {
      contentSummary: 'string (máx 260 caracteres, basado solo en el contexto entregado)',
      copies: [
        {
          network: 'facebook | instagram | youtube | tiktok (una entrada por cada red en piece.networks)',
          title: `string (1..${lengthSpec.titleMax} caracteres, sin < > en youtube)`,
          description: `string (20..${lengthSpec.descMax} caracteres, adaptado y conciso para la red)`,
          hashtags: [`${lengthSpec.hashtags} hashtags relevantes`],
          seoTags: ['2..5 etiquetas seo'],
          keywords: ['2..5 palabras clave'],
          hook: 'gancho inicial breve (máx 140 chars)',
          cta: 'llamado a la acción claro (máx 120 chars)',
          strategy: 'por qué funciona para esta red (máx 240 chars)',
          justification: 'evidencia del texto/reconocimiento usado (máx 240 chars)',
          category: 'categoría editorial',
          recommendation: 'recomendación práctica de publicación'
        }
      ]
    }
  });

  return { systemInstructions, prompt };
}

function buildConsolidatedMuseBatchPrompt(awaitingPieces, { workspaceUrl, channelId, batchId, targetLanguage = 'es' }) {
  const resolvedLang = normalizeTargetLanguage(targetLanguage);
  const shortBatch = String(batchId || '').slice(0, 8) || 'lote';
  const conversationTitle = `MR AUTOPOST · ${channelId} · Lote ${shortBatch}`;
  const header = [
    `[ESPACIO DE TRABAJO MUSE AI: ${workspaceUrl}]`,
    `[CONVERSACIÓN INDEPENDIENTE: ${conversationTitle} (Canal: ${channelId} · Lote: ${batchId})]`,
    LANGUAGE_DIRECTIVES[resolvedLang],
    'Eres Muse AI Web operando exclusivamente en el Espacio de trabajo Muse AI configurado para MR AUTOPOST CLOUD.',
    AGENT_LENSES.muse,
    'Reglas estrictas:',
    '1. Trabaja únicamente en una conversación independiente para este canal y lote; no consultes ni mezcles conversaciones personales.',
    '2. Recibes TODAS las piezas del lote ya investigadas y propuestas por Gemini.',
    '3. Conserva la base factual de Gemini sin inventar estadísticas ni métricas.',
    '4. Devuelve ÚNICAMENTE un objeto JSON válido con la propiedad "items" (una entrada por cada pieceId listado, respetando sus redes solicitadas y sin usar < ni > en YouTube).',
    '5. No ejecutes herramientas ni acciones externas.'
  ].join('\n');

  const payload = {
    task: 'editorial_batch_creative_refinement',
    stage: 'muse',
    targetLanguage: resolvedLang,
    workspaceUrl,
    channelId,
    batchId,
    conversationTitle,
    totalItems: awaitingPieces.length,
    items: awaitingPieces.map((p) => ({
      pieceId: p.pieceId,
      label: p.label,
      format: p.analysis.format,
      networks: p.analysis.networks,
      youtubeResearch: p.stageOutputs.youtube_research,
      geminiProposal: {
        summary: p.stageOutputs.gemini?.summary ?? '',
        copies: p.stageOutputs.gemini?.copies ?? []
      },
      sourceExcerpt: p.analysis.briefText.slice(0, 1400)
    })),
    requiredResponseSchema: {
      items: [
        {
          pieceId: 'string (exactamente el pieceId recibido)',
          contentSummary: 'string (máx 300 chars)',
          copies: [
            {
              network: 'facebook | instagram | youtube | tiktok',
              title: 'string (1..100 chars, sin < > en youtube)',
              description: 'string (20..2200 chars)',
              hashtags: ['#Tag1', '#Tag2', '#Tag3'],
              seoTags: ['etiqueta 1'],
              keywords: ['clave 1'],
              hook: 'gancho inicial',
              cta: 'llamado a la acción',
              strategy: 'estrategia para la red',
              justification: 'evidencia usada',
              category: 'categoría',
              recommendation: 'recomendación práctica'
            }
          ]
        }
      ]
    }
  };

  return `${header}\n\n${JSON.stringify(payload, null, 2)}`;
}

function consolidatePieceFinalCopies(piece, scheduleContext) {
  const completedStages = SUPPORTED_AGENTS
    .map((id) => piece.stageOutputs[id])
    .filter((x) => Boolean(x && Array.isArray(x.copies)));
  const lastStage = completedStages.at(-1);
  if (!lastStage) return { copies: [], scheduleProposal: null };

  const copies = piece.analysis.networks.map((network) => {
    const winnerCopy = lastStage.copies.find((c) => c.network === network);
    // Record ONLY the real provider that actually executed each stage (never fabricate participation!)
    const participants = completedStages
      .map((st) => {
        const c = st.copies.find((x) => x.network === network);
        const realProvider = st.executedBy || st.provider;
        return c ? { stage: st.provider, provider: realProvider, substituted: Boolean(st.substituted), model: st.model, title: c.title } : null;
      })
      .filter(Boolean);

    return {
      network,
      title: winnerCopy?.title ?? '',
      description: winnerCopy?.description ?? '',
      hashtags: winnerCopy?.hashtags ?? [],
      seoTags: winnerCopy?.seoTags ?? [],
      keywords: winnerCopy?.keywords ?? [],
      hook: winnerCopy?.hook ?? '',
      cta: winnerCopy?.cta ?? '',
      strategy: winnerCopy?.strategy ?? '',
      justification: winnerCopy?.justification ?? '',
      category: winnerCopy?.category ?? '',
      recommendations: completedStages
        .map((st) => {
          const c = st.copies.find((x) => x.network === network);
          const realProvider = (st.executedBy || st.provider).toUpperCase();
          return c?.recommendation ? `${realProvider}: ${c.recommendation}` : null;
        })
        .filter(Boolean),
      consensusTrace: {
        selectedBaseProvider: lastStage.executedBy || lastStage.provider,
        selectedBaseStage: lastStage.provider,
        pipelineVersion: 'background-batch-gemini-first-v2',
        executionOrder: completedStages.map((s) => s.executedBy || s.provider),
        stageOrder: completedStages.map((s) => s.provider),
        selectedBaseModel: lastStage.model,
        participatingProviders: participants,
        proposalComparison: completedStages.map((st) => ({
          stage: st.provider,
          executedBy: st.executedBy || st.provider,
          substituted: Boolean(st.substituted),
          model: st.model,
          summary: st.summary,
          title: st.copies.find((x) => x.network === network)?.title ?? ''
        })),
        agentCount: new Set(participants.map((p) => p.provider)).size
      }
    };
  });

  const scheduleProposal = proposeScheduleFromRealData({
    networks: piece.analysis.networks,
    realHistorySamples: scheduleContext?.history?.samples ?? [],
    occupiedSlots: scheduleContext?.reservations?.items ?? [],
    baseDateIso: scheduleContext?.date ?? null
  });

  return { copies, scheduleProposal };
}

function computeProgress(batch) {
  const excludedEntries = Array.isArray(batch.excludedPieces) ? batch.excludedPieces : [];
  const excludedInPieces = batch.pieces.filter((p) => p.status === 'excluded').length;
  const excludedCount = excludedEntries.length + excludedInPieces;
  const totalPieces = batch.pieces.length + excludedEntries.length;
  const completedPieces = batch.pieces.filter((p) => p.status === 'done').length;
  const failedPieces = batch.pieces.filter((p) => p.status === 'failed').length;
  const cancelledPieces = batch.pieces.filter((p) => p.status === 'cancelled').length;
  const awaitingMusePieces = batch.pieces.filter((p) => p.stages.muse?.status === 'awaiting_user').length;
  const recognizedPieces = batch.pieces.filter((p) => p.mediaRecognition?.ok !== false && Boolean(p.analysis?.briefText)).length;
  const analyzingPieces = batch.pieces.filter((p) => p.status === 'running').length;
  const pendingPieces = Math.max(0, totalPieces - completedPieces - failedPieces - excludedCount - cancelledPieces);

  const byAgent = {};
  for (const stage of STAGE_ORDER) {
    let completed = 0;
    let running = 0;
    let awaitingUser = 0;
    let failed = 0;
    let pending = 0;
    let skipped = 0;
    let excluded = excludedEntries.length;
    for (const p of batch.pieces) {
      if (p.status === 'excluded') {
        excluded++;
        continue;
      }
      const st = p.stages[stage]?.status ?? 'pending';
      if (st === 'done' || st === 'reused_cache') completed++;
      else if (st === 'running') running++;
      else if (st === 'awaiting_user') awaitingUser++;
      else if (st === 'failed') failed++;
      else if (st === 'skipped' || st === 'cancelled') skipped++;
      else pending++;
    }
    const status = running > 0
      ? 'running'
      : awaitingUser > 0
        ? 'awaiting_user'
        : (failed > 0 || excluded > 0) && completed < totalPieces
          ? 'error'
          : totalPieces > 0 && completed === totalPieces
            ? 'done'
            : 'pending';
    byAgent[stage] = {
      stage,
      label: STAGE_LABELS[stage],
      completed,
      running,
      awaitingUser,
      failed,
      excluded,
      pending,
      skipped,
      total: totalPieces,
      // Strictly measure completed pieces over ALL loaded pieces (NEVER inflate percentage with cancelled/excluded!)
      percent: totalPieces > 0 ? Math.round((completed / totalPieces) * 100) : 0,
      status
    };
  }

  const totalSteps = totalPieces * STAGE_ORDER.length;
  const doneSteps = STAGE_ORDER.reduce((sum, st) => sum + byAgent[st].completed, 0);

  let totalDestinations = 0;
  let compatibleDestinations = 0;
  let readyDestinations = 0;
  let unsupportedDestinations = 0;
  for (const p of batch.pieces) {
    const requestedNets = Array.isArray(p.analysis?.networks) ? p.analysis.networks : [];
    const compat = p.analysis?.platformCompatibility || {};
    totalDestinations += requestedNets.length;
    for (const n of requestedNets) {
      if (compat[n]?.compatible === false) {
        unsupportedDestinations += 1;
      } else {
        compatibleDestinations += 1;
        if (p.status === 'done') readyDestinations += 1;
      }
    }
  }
  for (const ex of excludedEntries) {
    const nets = Array.isArray(ex.networks) ? ex.networks : [];
    totalDestinations += nets.length;
  }

  return {
    totalPieces,
    totalLoadedPieces: totalPieces,
    recognizedPieces,
    analyzingPieces,
    pendingPieces,
    completedPieces,
    failedPieces,
    excludedPieces: excludedCount,
    cancelledPieces,
    awaitingMusePieces,
    destinations: {
      total: totalDestinations,
      compatible: compatibleDestinations,
      ready: readyDestinations,
      unsupported: unsupportedDestinations,
      pending: Math.max(0, compatibleDestinations - readyDestinations)
    },
    percent: totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : 0,
    byAgent
  };
}

export function createEditorialBatchQueue({
  agentManager,
  researchYoutube,
  vault = null,
  now = Date.now,
  stageTimeoutMs = 120_000,
  museWaitTimeoutMs = 20 * 60_000,
  concurrency = 3,
  shareChannelResearch = true,
  onMuseDemandChange = null,
  collectiveOrchestrator = null
} = {}) {
  if (!agentManager?.getStatus || !agentManager?.executeProvider) {
    throw fail('BATCH_QUEUE_INVALID', 'agentManager requerido para la cola editorial en segundo plano.');
  }

  const orchestrator = collectiveOrchestrator || createCollectiveOrchestrator({ agentManager, vault, now });
  const state = loadPersistedState();
  const activeWorkers = new Map(); // batchId -> { promise, abortController }
  const museWatchdogs = new Map(); // batchId -> timeout handle
  const inMemoryMedia = new Map(); // `${batchId}:${pieceId}` -> transient frames/slides/audio (NEVER saved to disk!)
  const inMemoryRecognitionCache = new Map(); // digest -> recognition summary (text only)
  const channelResearchCache = new Map(); // `${channelId}:${query}` -> { expiresAtMs, research }
  const researchInFlight = new Map(); // `${channelId}:${query}` -> Promise
  let museDemandListener = typeof onMuseDemandChange === 'function' ? onMuseDemandChange : null;

  function clearMuseWatchdog(batchId) {
    const t = museWatchdogs.get(batchId);
    if (t) {
      clearTimeout(t);
      museWatchdogs.delete(batchId);
    }
  }

  function scheduleMuseWatchdog(batchId) {
    clearMuseWatchdog(batchId);
    const ms = Number(museWaitTimeoutMs);
    if (!Number.isFinite(ms) || ms <= 0) return;
    const t = setTimeout(() => {
      museWatchdogs.delete(batchId);
      try {
        const b = state.batches.find((x) => x.batchId === batchId);
        if (b && b.status === 'awaiting_muse_batch' && !b.pauseRequested && !b.cancelRequested) {
          fallbackMuseToCollective(batchId, { reason: 'MUSE_WAIT_TIMEOUT_AUTO_CONTINGENCY' });
        }
      } catch {}
    }, ms);
    t.unref?.();
    museWatchdogs.set(batchId, t);
  }

  function notifyMuseDemand(reason) {
    if (typeof museDemandListener !== 'function') return;
    const pendingBatches = listPendingMuseBatches();
    try {
      void Promise.resolve(museDemandListener({
        pendingBatchCount: pendingBatches.length,
        pendingPieceCount: pendingBatches.reduce((sum, b) => sum + b.pieceCount, 0),
        reason
      })).catch(() => {});
    } catch {}
  }

  function setMuseDemandListener(fn) {
    museDemandListener = typeof fn === 'function' ? fn : null;
  }

  function loadPersistedState() {
    const raw = vault?.get?.(BATCH_VAULT_KEY);
    if (raw && typeof raw === 'object' && Array.isArray(raw.batches)) {
      const batches = raw.batches.slice(-10).map((b) => {
        // After a process restart, any previously running batch resumes cleanly as paused (zero lost work).
        const safeStatus = b.status === 'running' ? 'paused' : b.status;
        const pieces = (b.pieces ?? []).map((p) => {
          const stages = {};
          for (const st of STAGE_ORDER) {
            const cur = p.stages?.[st] ?? { status: 'pending' };
            stages[st] = cur.status === 'running' ? { ...cur, status: 'pending' } : cur;
          }
          return { ...p, stages };
        });
        return { ...b, status: safeStatus, pauseRequested: safeStatus === 'paused', pieces };
      });
      return {
        batches,
        stageCache: raw.stageCache && typeof raw.stageCache === 'object' ? raw.stageCache : {},
        notifications: Array.isArray(raw.notifications) ? raw.notifications.slice(-30) : []
      };
    }
    return { batches: [], stageCache: {}, notifications: [] };
  }

  function savePersistedState() {
    if (!vault?.set) return;
    // Cap persisted batches to latest 10 and cache entries to latest 60 (zero media, zero secrets).
    const cacheKeys = Object.keys(state.stageCache);
    if (cacheKeys.length > 60) {
      for (const k of cacheKeys.slice(0, cacheKeys.length - 60)) delete state.stageCache[k];
    }
    vault.set(BATCH_VAULT_KEY, {
      batches: state.batches.slice(-10),
      stageCache: state.stageCache,
      notifications: state.notifications.slice(-30)
    });
  }

  function pushNotification({ batchId, channelId, type, title, message }) {
    const item = {
      id: randomUUID(),
      batchId,
      channelId,
      type,
      title,
      message,
      createdAt: new Date(now()).toISOString(),
      read: false
    };
    state.notifications.unshift(item);
    if (state.notifications.length > 30) state.notifications.length = 30;
    savePersistedState();
    return item;
  }

  function findBatch(batchId) {
    const b = state.batches.find((x) => x.batchId === batchId);
    if (!b) throw fail('BATCH_NOT_FOUND', `Lote editorial no encontrado: ${batchId}`, 404);
    return b;
  }

  function buildMuseBatchHandoff(batch) {
    const awaiting = batch.pieces.filter((p) => p.stages.muse?.status === 'awaiting_user');
    if (!awaiting.length) return null;
    const workspaceUrl = agentManager.getStatus().agents?.muse?.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL;
    if (batch.museBatchHandoff &&
        batch.museBatchHandoff.workspaceUrl === workspaceUrl &&
        batch.museBatchHandoff.pieceIds.join(',') === awaiting.map((p) => p.pieceId).join(',')) {
      return batch.museBatchHandoff;
    }
    const shortBatch = String(batch.batchId || '').slice(0, 8) || 'lote';
    const conversationTitle = `MR AUTOPOST · ${batch.channelId} · Lote ${shortBatch}`;
    const promptText = buildConsolidatedMuseBatchPrompt(awaiting, {
      workspaceUrl,
      channelId: batch.channelId,
      batchId: batch.batchId,
      targetLanguage: batch.targetLanguage || 'es'
    });
    batch.museBatchHandoff = {
      handoffId: randomUUID(),
      portalUrl: workspaceUrl,
      workspaceUrl,
      channelId: batch.channelId,
      batchId: batch.batchId,
      conversationTitle,
      pieceCount: awaiting.length,
      pieceIds: awaiting.map((p) => p.pieceId),
      pieceLabels: awaiting.map((p) => ({ pieceId: p.pieceId, label: p.label })),
      promptText,
      inputTokensEstimated: estimateObservedTokens(promptText),
      createdAt: new Date(now()).toISOString()
    };
    return batch.museBatchHandoff;
  }

  function buildPublicBatch(batch) {
    const progress = computeProgress(batch);
    const museBatchHandoff = buildMuseBatchHandoff(batch);
    const executedSet = new Set();
    const substitutions = [];
    for (const p of batch.pieces) {
      for (const st of SUPPORTED_AGENTS) {
        const info = p.stages[st];
        if (info?.executedBy && ['done', 'reused_cache'].includes(info.status)) {
          executedSet.add(info.executedBy);
        } else if (['done', 'reused_cache'].includes(info?.status)) {
          executedSet.add(st);
        }
        if (info?.substituted) {
          substitutions.push({
            pieceId: p.pieceId,
            stage: st,
            preferred: st,
            assigned: info.executedBy,
            reason: info.substitutionReason || null
          });
        }
      }
    }
    return {
      batchId: batch.batchId,
      channelId: batch.channelId,
      status: batch.status,
      participationMode: batch.participationMode,
      allowPartialAgents: batch.allowPartialAgents,
      copyLength: batch.copyLength || 'balanced',
      targetLanguage: normalizeTargetLanguage(batch.targetLanguage || 'es'),
      requireGeminiCoordinator: Boolean(batch.requireGeminiCoordinator),
      allowDegradedWithoutGemini: Boolean(batch.allowDegradedWithoutGemini),
      concurrency: batch.concurrency || concurrency,
      totalLoadedPieces: progress.totalLoadedPieces,
      excludedPieces: Array.isArray(batch.excludedPieces) ? [...batch.excludedPieces] : [],
      activeProviders: [...batch.activeProviders],
      collectiveMeta: {
        healthMode: batch.healthMode || (batch.activeProviders.length === 4 ? 'full_collective' : batch.activeProviders.length === 1 ? 'degraded_single_ai' : batch.activeProviders.length === 0 ? 'paused_no_agents' : 'resilient_partial'),
        participatingProviders: [...executedSet],
        substitutions,
        limitations: Array.isArray(batch.limitations) ? [...batch.limitations] : []
      },
      createdAt: batch.createdAt,
      updatedAt: batch.updatedAt,
      completedAt: batch.completedAt ?? null,
      message: batch.message,
      progress,
      timings: computeBatchTimings(batch),
      museBatchHandoff,
      pieces: batch.pieces.map((p) => ({
        pieceId: p.pieceId,
        label: p.label,
        format: p.analysis.format,
        networks: p.analysis.networks,
        compatibleNetworks: p.analysis.compatibleNetworks || p.analysis.networks,
        platformCompatibility: p.analysis.platformCompatibility || null,
        copyLength: p.copyLength || batch.copyLength || 'balanced',
        mediaRecognition: p.mediaRecognition || null,
        exclusionReason: p.exclusionReason ?? null,
        exclusionMessage: p.exclusionMessage ?? null,
        status: p.status,
        currentStage: p.status === 'excluded'
          ? 'excluded'
          : (STAGE_ORDER.find((st) => ['running', 'awaiting_user', 'pending', 'failed'].includes(p.stages[st]?.status)) ?? 'done'),
        stages: Object.fromEntries(STAGE_ORDER.map((st) => [st, {
          status: p.stages[st]?.status ?? 'pending',
          reusedFromCache: Boolean(p.stages[st]?.reusedFromCache),
          executedBy: p.stages[st]?.executedBy ?? (st === 'youtube_research' ? 'youtube_research' : st),
          substituted: Boolean(p.stages[st]?.substituted),
          substitutionReason: p.stages[st]?.substitutionReason ?? null,
          model: p.stages[st]?.model ?? null,
          tokensUsed: p.stages[st]?.tokensUsed ?? null,
          durationMs: Number.isFinite(p.stages[st]?.durationMs) ? p.stages[st].durationMs : null,
          resultSummary: p.stages[st]?.resultSummary ?? null,
          error: p.stages[st]?.error ?? null,
          startedAt: p.stages[st]?.startedAt ?? null,
          completedAt: p.stages[st]?.completedAt ?? null
        }])),
        copies: p.finalCopies ?? [],
        scheduleProposal: p.scheduleProposal ?? null
      }))
    };
  }

  function computeBatchTimings(batch) {
    const stageTotals = { recognitionMs: 0, youtube_research: 0, gemini: 0, muse: 0, gpt: 0, claude: 0 };
    for (const p of batch.pieces) {
      if (Number.isFinite(p.mediaRecognition?.durationMs)) {
        stageTotals.recognitionMs += p.mediaRecognition.durationMs;
      }
      for (const st of STAGE_ORDER) {
        if (Number.isFinite(p.stages[st]?.durationMs)) {
          stageTotals[st] += p.stages[st].durationMs;
        }
      }
    }
    const startMs = Date.parse(batch.createdAt || '');
    const endMs = Date.parse(batch.completedAt || batch.updatedAt || '');
    return {
      ...stageTotals,
      wallClockMs: (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) ? (endMs - startMs) : 0
    };
  }

  function pickNextAutomaticWork(batch, busyPieceIds = new Set()) {
    // Priority: finish pieces furthest along (Claude -> GPT -> Gemini -> YouTube Research)
    // across distinct non-busy pieces so parallel workers advance independent pieces without racing on the same piece!
    const priorities = [
      { stage: 'claude', ready: (p) => p.stages.claude.status === 'pending' && isStageDone(p, 'gpt') },
      { stage: 'gpt', ready: (p) => p.stages.gpt.status === 'pending' && isStageDone(p, 'muse') },
      { stage: 'muse', ready: (p) => p.stages.muse.status === 'pending' && isStageDone(p, 'gemini') },
      { stage: 'gemini', ready: (p) => p.stages.gemini.status === 'pending' && isStageDone(p, 'youtube_research') },
      { stage: 'youtube_research', ready: (p) => p.stages.youtube_research.status === 'pending' }
    ];
    for (const rule of priorities) {
      const piece = batch.pieces.find((p) =>
        !busyPieceIds.has(p.pieceId) &&
        !['failed', 'cancelled', 'excluded'].includes(p.status) &&
        rule.ready(p)
      );
      if (piece) return { piece, stage: rule.stage };
    }
    return null;
  }

  function isStageDone(piece, stage) {
    const st = piece.stages[stage]?.status;
    return st === 'done' || st === 'reused_cache' || st === 'skipped';
  }

  function cacheEntryFor(piece) {
    if (!state.stageCache[piece.cacheKey]) state.stageCache[piece.cacheKey] = {};
    return state.stageCache[piece.cacheKey];
  }

  function finalizePieceIfComplete(batch, piece) {
    if (STAGE_ORDER.every((st) => isStageDone(piece, st))) {
      const { copies, scheduleProposal } = consolidatePieceFinalCopies(piece, batch.scheduleContext);
      piece.finalCopies = copies;
      piece.scheduleProposal = scheduleProposal;
      piece.status = 'done';
    }
  }

  function getPreviousStageOutputs(piece, stage) {
    const idx = STAGE_ORDER.indexOf(stage);
    const list = [];
    for (let i = 1; i < idx; i++) {
      const prevStage = STAGE_ORDER[i];
      if (piece.stageOutputs[prevStage]) list.push(piece.stageOutputs[prevStage]);
    }
    return list;
  }

  function getPreviousStageOutput(piece, stage) {
    const list = getPreviousStageOutputs(piece, stage);
    return list.at(-1) ?? null;
  }

  async function executeSingleStage(batch, piece, stage, signal) {
    const cache = cacheEntryFor(piece);

    // Zero duplicate queries: reuse already completed stage output for exact same content hash!
    if (!batch.forceRegenerate && cache[stage]) {
      piece.stageOutputs[stage] = cache[stage];
      piece.stages[stage] = {
        status: 'reused_cache',
        reusedFromCache: true,
        model: cache[stage]?.model ?? null,
        tokensUsed: { input: 0, output: 0, total: 0 },
        error: null,
        completedAt: new Date(now()).toISOString()
      };
      finalizePieceIfComplete(batch, piece);
      return { ok: true, reused: true };
    }

    const stageStartMs = now();
    const allowAssistedForPiece = !(stage === 'muse' && piece.forceSubstituteMuse === true);

    // Collective Orchestrator selects optimal available provider with dynamic substitution (no single point of failure!)
    if (stage !== 'youtube_research') {
      const selection = orchestrator.selectProviderForStage(stage, { allowAssistedMuse: allowAssistedForPiece });
      if (stage === 'gemini' && batch.requireGeminiCoordinator && !batch.allowDegradedWithoutGemini && (!selection || selection.assignedProvider !== 'gemini')) {
        return {
          ok: false,
          geminiRequiredPause: true,
          error: {
            code: 'GEMINI_COORDINATOR_REQUIRED',
            message: 'Gemini (cerebro principal) no está disponible. El lote se pausó de forma recuperable sin perder el progreso.'
          }
        };
      }
      if (!selection) {
        return {
          ok: false,
          noAgentsAvailable: true,
          error: {
            code: 'NO_AI_AVAILABLE',
            message: 'Ninguna IA disponible en este momento. El progreso se conserva para recuperación automática posterior.'
          }
        };
      }
      if (selection.assignedProvider === 'muse' && selection.executionMode === 'assisted_web') {
        piece.stages.muse = { status: 'awaiting_user', executedBy: 'muse', substituted: false, error: null, startedAt: new Date(stageStartMs).toISOString(), completedAt: null, durationMs: null, resultSummary: null };
        piece.status = 'awaiting_muse';
        return { ok: true, deferredToMuseBatch: true };
      }
    }

    piece.stages[stage] = { status: 'running', error: null, completedAt: null, startedAt: new Date(stageStartMs).toISOString(), durationMs: null, resultSummary: null };
    piece.status = 'running';
    batch.updatedAt = new Date(stageStartMs).toISOString();
    batch.message = `${STAGE_LABELS[stage]} procesando: ${piece.label}…`;
    savePersistedState();

    if (stage === 'youtube_research') {
      try {
        if (piece.pendingRecognition) {
          const mediaKey = `${batch.batchId}:${piece.pieceId}`;
          const mediaPayload = inMemoryMedia.get(mediaKey) || null;
          const rec = await recognizePieceMedia({
            piece: {
              id: piece.pieceId,
              label: piece.label,
              format: piece.analysis.format,
              networks: piece.analysis.networks,
              script: piece.analysis.briefText || '',
              mediaInspection: mediaPayload
            },
            channelId: batch.channelId,
            agentManager,
            cache: inMemoryRecognitionCache,
            now,
            signal,
            timeoutMs: Math.min(60_000, batch.timeoutMs || stageTimeoutMs)
          });
          inMemoryMedia.delete(mediaKey);
          if (!rec.ok) {
            piece.mediaRecognition = { ok: false, code: rec.code, recognitionMode: rec.recognitionMode, durationMs: rec.durationMs, message: rec.message };
            piece.status = 'excluded';
            piece.exclusionReason = rec.code || 'MEDIA_RECOGNITION_UNRELIABLE';
            piece.exclusionMessage = rec.message;
            piece.stages.youtube_research = { status: 'failed', executedBy: 'media_recognition', error: { code: rec.code, message: rec.message }, completedAt: null };
            return { ok: false, excludedPiece: true, error: { code: rec.code, message: rec.message } };
          }
          const enrichedAnalysis = analyzeContentSource({
            script: rec.factualContext,
            format: piece.analysis.format,
            networks: piece.analysis.networks,
            label: piece.label
          });
          piece.analysis = {
            ...enrichedAnalysis,
            platformCompatibility: rec.platformCompatibility,
            compatibleNetworks: rec.compatibleNetworks.length ? rec.compatibleNetworks : enrichedAnalysis.networks
          };
          piece.cacheKey = computePieceContentHash({
            channelId: batch.channelId,
            analysis: piece.analysis,
            targetLanguage: piece.targetLanguage || batch.targetLanguage || 'es',
            copyLength: piece.copyLength || batch.copyLength || 'balanced'
          });
          piece.pendingRecognition = false;
          piece.mediaRecognition = {
            ok: true,
            reusedFromCache: rec.reusedFromCache,
            recognitionMode: rec.recognitionMode,
            recognitionMethod: rec.recognitionMethod,
            providerUsed: rec.providerUsed,
            detectedLanguages: rec.detectedLanguages,
            hasAudio: rec.hasAudio,
            frameCount: rec.frameCount,
            slideCount: rec.slideCount,
            durationMs: rec.durationMs
          };
        }

        if (typeof researchYoutube !== 'function') {
          throw fail('YOUTUBE_RESEARCH_REQUIRED', 'Investigación oficial de YouTube no configurada.');
        }

        const useShared = batch.shareChannelResearch !== false;
        const rKey = useShared
          ? `${batch.channelId}|batch:${batch.batchId}`
          : `${batch.channelId}|${(piece.analysis.extractedTerms || []).slice(0, 4).join(' ')}`;

        let research;
        let reusedResearch = false;
        const cachedChannelRes = channelResearchCache.get(rKey);
        if (!batch.forceRegenerate && cachedChannelRes && cachedChannelRes.expiresAtMs > now()) {
          research = cachedChannelRes.research;
          reusedResearch = true;
        } else if (researchInFlight.has(rKey)) {
          research = await researchInFlight.get(rKey);
          reusedResearch = true;
        } else {
          const runSearch = withEditorialDeadline(
            (stageSignal) => researchYoutube({ channelId: batch.channelId, analysis: piece.analysis, language: piece.targetLanguage || batch.targetLanguage || 'es', signal: stageSignal }),
            { signal, timeoutMs: batch.timeoutMs || stageTimeoutMs, label: 'YouTube Research' }
          ).then((res) => {
            if (res?.status !== 'verified' || !Array.isArray(res.results)) {
              throw fail('YOUTUBE_RESEARCH_REQUIRED', 'No se verificó la búsqueda oficial de YouTube.');
            }
            channelResearchCache.set(rKey, { expiresAtMs: now() + 10 * 60_000, research: res });
            return res;
          }).finally(() => {
            researchInFlight.delete(rKey);
          });
          researchInFlight.set(rKey, runSearch);
          research = await runSearch;
        }

        const doneMs = now();
        piece.stageOutputs.youtube_research = research;
        cacheEntryFor(piece).youtube_research = research;
        piece.stages.youtube_research = {
          status: 'done',
          reusedFromCache: reusedResearch,
          executedBy: 'youtube_research',
          substituted: false,
          model: 'youtube-data-api',
          tokensUsed: { input: 0, output: 0, total: 0 },
          startedAt: new Date(stageStartMs).toISOString(),
          completedAt: new Date(doneMs).toISOString(),
          durationMs: Math.max(0, doneMs - stageStartMs),
          resultSummary: `${research.results.length} referencia(s) verificada(s) en YouTube${reusedResearch ? ' (reutilizada)' : ''}.`,
          error: null
        };
        return { ok: true };
      } catch (err) {
        if (signal?.aborted) return { ok: false, aborted: true };
        const errInfo = { code: err?.code || 'YOUTUBE_RESEARCH_FAILED', message: err?.message || 'Fallo en YouTube Research.' };
        piece.stages.youtube_research = { status: 'failed', executedBy: 'youtube_research', error: errInfo, startedAt: new Date(stageStartMs).toISOString(), completedAt: null, durationMs: Math.max(0, now() - stageStartMs) };
        piece.status = 'failed';
        return { ok: false, error: errInfo };
      }
    }

    // AI stage with resilient dynamic substitution & bounded retries (zero infinite loops!)
    const previousStages = getPreviousStageOutputs(piece, stage);
    const previous = previousStages.at(-1) ?? null;
    const channelMemory = orchestrator.getChannelMemoryPromptContext(batch.channelId);
    const triedProviders = [];
    let lastErrInfo = null;

    while (triedProviders.length < 4) {
      const selection = orchestrator.selectProviderForStage(stage, {
        exclude: triedProviders,
        allowAssistedMuse: stage === 'muse' && allowAssistedForPiece
      });
      if (!selection) break;

      const assigned = selection.assignedProvider;
      triedProviders.push(assigned);

      if (assigned === 'muse' && selection.executionMode === 'assisted_web') {
        piece.stages.muse = { status: 'awaiting_user', executedBy: 'muse', substituted: false, error: null, completedAt: null };
        piece.status = 'awaiting_muse';
        return { ok: true, deferredToMuseBatch: true };
      }

      const assignedSnap = agentManager.getStatus().agents[assigned];
      const { systemInstructions, prompt } = buildStagePrompt({
        provider: stage,
        assignedProvider: assigned,
        analysis: piece.analysis,
        research: piece.stageOutputs.youtube_research,
        previous,
        previousStages,
        channelMemory,
        copyLength: piece.copyLength || batch.copyLength || 'balanced',
        targetLanguage: piece.targetLanguage || batch.targetLanguage || 'es'
      });

      try {
        const res = await withEditorialDeadline(stageSignal => agentManager.executeProvider(assigned, {
          confirmed: true,
          prompt,
          systemInstructions,
          model: assignedSnap?.selectedModel ?? null,
          timeoutMs: Math.min(180000, batch.timeoutMs || stageTimeoutMs),
          signal: stageSignal,
          pieceLabel: piece.label,
          networks: piece.analysis.networks
        }), { signal, timeoutMs: batch.timeoutMs || stageTimeoutMs, label: STAGE_LABELS[stage] });
        const parsed = extractJsonObject(res.text);
        const validation = validateAgentProposal(parsed, piece.analysis.networks);
        if (!validation.valid) {
          lastErrInfo = { code: 'INVALID_AGENT_JSON', message: validation.reason };
          orchestrator.recordProviderFailure(assigned, 'INVALID_AGENT_JSON', validation.reason);
          const nextCandidate = orchestrator.selectProviderForStage(stage, { exclude: triedProviders, allowAssistedMuse: false });
          if (nextCandidate) continue;
          piece.stages[stage] = { status: 'failed', executedBy: assigned, substituted: selection.substituted, error: lastErrInfo, completedAt: null };
          piece.status = 'failed';
          return { ok: false, error: lastErrInfo };
        }

        orchestrator.recordProviderSuccess(assigned);
        const doneMs = now();
        const durationMs = Number.isFinite(res.latencyMs) ? res.latencyMs : Math.max(0, doneMs - stageStartMs);
        const effectiveReason = selection.substituted
          ? (piece.museFallbackReason || selection.reason)
          : null;
        const stageResult = {
          provider: stage,
          executedBy: assigned,
          substituted: selection.substituted,
          substitutionReason: effectiveReason,
          model: res.model,
          summary: validation.summary,
          copies: validation.copies,
          tokensUsed: res.tokensUsed,
          latencyMs: durationMs
        };
        piece.stageOutputs[stage] = stageResult;
        cache[stage] = stageResult;
        piece.stages[stage] = {
          status: 'done',
          reusedFromCache: false,
          executedBy: assigned,
          substituted: selection.substituted,
          substitutionReason: effectiveReason,
          model: res.model,
          tokensUsed: res.tokensUsed,
          durationMs,
          resultSummary: String(validation.summary || '').slice(0, 220),
          startedAt: new Date(stageStartMs).toISOString(),
          error: null,
          completedAt: new Date(doneMs).toISOString()
        };
        try {
          orchestrator.recordLearning({
            channelId: batch.channelId,
            contributor: assigned,
            bucket: 'appliedStrategies',
            summary: `[${STAGE_LABELS[stage]} · ${piece.label}] ${validation.summary}`
          });
        } catch {}
        finalizePieceIfComplete(batch, piece);
        return { ok: true };
      } catch (err) {
        if (signal?.aborted || err?.code === 'AGENT_CANCELLED') {
          piece.stages[stage] = { status: 'pending', error: null, completedAt: null };
          return { ok: false, aborted: true };
        }
        if (err?.code === 'MUSE_ASSISTED_RESPONSE_REQUIRED' && stage === 'muse') {
          piece.stages.muse = { status: 'awaiting_user', executedBy: 'muse', substituted: false, error: null, completedAt: null };
          piece.status = 'awaiting_muse';
          return { ok: true, deferredToMuseBatch: true };
        }
        lastErrInfo = { code: err?.code || 'AGENT_EXECUTION_FAILED', message: err?.message || `Error en ${STAGE_LABELS[stage]}.` };
        orchestrator.recordProviderFailure(assigned, lastErrInfo.code, lastErrInfo.message);
        // Automatically fail over to the next available AI on ANY failure, timeout, quota loss, or session error!
        const nextCandidate = orchestrator.selectProviderForStage(stage, {
          exclude: triedProviders,
          allowAssistedMuse: false
        });
        if (nextCandidate) {
          continue;
        }
        piece.stages[stage] = { status: 'failed', executedBy: assigned, substituted: selection.substituted, error: lastErrInfo, completedAt: null };
        piece.status = 'failed';
        return { ok: false, error: lastErrInfo, haltBatch: lastErrInfo.code === 'AGENT_TIMEOUT' };
      }
    }

    const availAfter = orchestrator.assessAvailability({ allowAssistedMuse: true });
    if (availAfter.available.length === 0) {
      piece.stages[stage] = { status: 'pending', error: lastErrInfo, completedAt: null };
      return { ok: false, noAgentsAvailable: true, error: lastErrInfo };
    }
    piece.stages[stage] = { status: 'failed', error: lastErrInfo || { code: 'AGENT_EXECUTION_FAILED', message: `No se pudo completar ${STAGE_LABELS[stage]}.` }, completedAt: null };
    piece.status = 'failed';
    return { ok: false, error: piece.stages[stage].error };
  }

  function kickWorker(batchId) {
    if (activeWorkers.has(batchId)) return activeWorkers.get(batchId).promise;
    const batch = findBatch(batchId);
    const ac = new AbortController();
    const busyPieceIds = new Set();
    const maxWorkers = Math.max(1, Math.min(6, Number(batch.concurrency) || concurrency || 3));
    let workerStopSignal = null; // { kind: 'noAgents' | 'haltBatch', error }

    const workerLoop = async () => {
      while (true) {
        if (batch.cancelRequested || batch.pauseRequested || ac.signal.aborted || workerStopSignal) {
          return;
        }
        const next = pickNextAutomaticWork(batch, busyPieceIds);
        if (!next) return;
        busyPieceIds.add(next.piece.pieceId);
        try {
          const stepOutcome = await executeSingleStage(batch, next.piece, next.stage, ac.signal);
          batch.updatedAt = new Date(now()).toISOString();
          savePersistedState();
          if (stepOutcome?.geminiRequiredPause) {
            workerStopSignal = { kind: 'geminiRequiredPause', stage: next.stage, error: stepOutcome.error };
            return;
          }
          if (stepOutcome?.noAgentsAvailable) {
            workerStopSignal = { kind: 'noAgents', stage: next.stage, error: stepOutcome.error };
            return;
          }
          if (stepOutcome?.haltBatch) {
            workerStopSignal = { kind: 'haltBatch', stage: next.stage, error: stepOutcome.error };
            return;
          }
        } finally {
          busyPieceIds.delete(next.piece.pieceId);
        }
      }
    };

    const runPromise = Promise.resolve().then(async () => {
      try {
        while (true) {
          if (batch.cancelRequested || ac.signal.aborted) {
            for (const p of batch.pieces) {
              if (!['done', 'failed', 'excluded'].includes(p.status)) {
                for (const st of STAGE_ORDER) {
                  if (p.stages[st].status === 'pending' || p.stages[st].status === 'awaiting_user' || p.stages[st].status === 'running') {
                    p.stages[st] = { ...p.stages[st], status: 'cancelled' };
                  }
                }
                p.status = 'cancelled';
              }
            }
            batch.status = 'cancelled';
            batch.museBatchHandoff = null;
            batch.message = 'Cola editorial cancelada por el propietario. Los pasos ya completados se conservan en caché.';
            batch.updatedAt = new Date(now()).toISOString();
            savePersistedState();
            return;
          }

          if (batch.pauseRequested) {
            batch.status = 'paused';
            batch.message = 'Cola editorial en pausa. Puedes reanudar sin repetir consultas ya completadas.';
            batch.updatedAt = new Date(now()).toISOString();
            savePersistedState();
            return;
          }

          const firstNext = pickNextAutomaticWork(batch, busyPieceIds);
          if (!firstNext) {
            if (workerStopSignal?.kind === 'geminiRequiredPause') {
              batch.status = 'paused_gemini_required';
              batch.pauseRequested = true;
              batch.healthMode = 'paused_gemini_required';
              batch.limitations = ['Gemini (cerebro coordinador) no está disponible. Reintenta cuando Gemini esté ON o autoriza contingencia explícita.'];
              batch.message = workerStopSignal.error?.message || 'Lote en pausa recuperable: Gemini no está disponible.';
              savePersistedState();
              pushNotification({
                batchId: batch.batchId,
                channelId: batch.channelId,
                type: 'batch_paused_gemini_required',
                title: 'Gemini no disponible (pausa recuperable)',
                message: batch.message
              });
              return;
            }
            if (workerStopSignal?.kind === 'noAgents') {
              batch.status = 'paused';
              batch.pauseRequested = true;
              batch.healthMode = 'paused_no_agents';
              batch.limitations = ['Ninguna IA disponible en este momento. El progreso se conserva para recuperación automática posterior.'];
              batch.message = 'Cola pausada automáticamente: ninguna IA disponible. El progreso completado se conserva para reanudar sin repetir consultas.';
              savePersistedState();
              pushNotification({
                batchId: batch.batchId,
                channelId: batch.channelId,
                type: 'batch_paused_error',
                title: 'Cola en espera: ninguna IA disponible',
                message: batch.message
              });
              return;
            }
            if (workerStopSignal?.kind === 'haltBatch') {
              batch.status = 'paused';
              batch.pauseRequested = true;
              batch.message = `Cola pausada: ${STAGE_LABELS[workerStopSignal.stage]} reportó ${workerStopSignal.error.code}: ${workerStopSignal.error.message}`;
              savePersistedState();
              pushNotification({
                batchId: batch.batchId,
                channelId: batch.channelId,
                type: 'batch_paused_error',
                title: 'Cola pausada: ' + STAGE_LABELS[workerStopSignal.stage] + ' requiere atención',
                message: batch.message
              });
              return;
            }

            const awaitingMuse = batch.pieces.filter((p) => p.stages.muse?.status === 'awaiting_user');
            if (awaitingMuse.length > 0) {
              batch.status = 'awaiting_muse_batch';
              const handoff = buildMuseBatchHandoff(batch);
              batch.message = `Lote disponible para Muse (${awaitingMuse.length} pieza(s) agrupadas tras Gemini). Esperando ejecución programada vía conector MCP automático.`;
              batch.updatedAt = new Date(now()).toISOString();
              savePersistedState();
              if (batch.lastNotifiedHandoffId !== handoff.handoffId) {
                batch.lastNotifiedHandoffId = handoff.handoffId;
                pushNotification({
                  batchId: batch.batchId,
                  channelId: batch.channelId,
                  type: 'muse_batch_queued_mcp',
                  title: 'Lote disponible para Muse vía MCP',
                  message: `${awaitingMuse.length} pieza(s) agrupadas para Muse AI (conector MCP automático).`
                });
              }
              notifyMuseDemand('gemini_ready_for_muse');
              scheduleMuseWatchdog(batch.batchId);
              return;
            }

            const failedCount = batch.pieces.filter((p) => p.status === 'failed').length;
            const excludedCount = (batch.excludedPieces?.length || 0) + batch.pieces.filter((p) => p.status === 'excluded').length;
            const doneCount = batch.pieces.filter((p) => p.status === 'done').length;
            const totalLoaded = batch.pieces.length + (batch.excludedPieces?.length || 0);
            const hasIncomplete = failedCount > 0 || excludedCount > 0;
            batch.status = (hasIncomplete && doneCount > 0)
              ? 'partial_completed'
              : hasIncomplete
                ? 'completed_with_errors'
                : 'completed';
            batch.completedAt = new Date(now()).toISOString();
            batch.updatedAt = batch.completedAt;
            batch.museBatchHandoff = null;
            batch.message = hasIncomplete
              ? `Procesamiento parcial: ${doneCount} de ${totalLoaded} piezas completadas (${failedCount} con error, ${excludedCount} excluida(s)).`
              : `Lote completado: ${doneCount}/${totalLoaded} piezas listas para Cronograma inteligente.`;
            savePersistedState();
            pushNotification({
              batchId: batch.batchId,
              channelId: batch.channelId,
              type: hasIncomplete ? 'batch_completed_with_errors' : 'batch_completed',
              title: hasIncomplete ? 'Procesamiento parcial del lote' : 'Lote editorial completado',
              message: batch.message
            });
            return;
          }

          await Promise.all(
            Array.from({ length: maxWorkers }, () => workerLoop())
          );
        }
      } catch (err) {
        for (const piece of batch.pieces) {
          for (const st of STAGE_ORDER) {
            if (piece.stages[st]?.status === 'running') {
              piece.stages[st] = { status: 'failed', error: { code: 'BATCH_WORKER_ERROR', message: 'La etapa se interrumpió; revisa y reintenta.' }, completedAt: null };
              piece.status = 'failed';
            }
          }
        }
        batch.status = 'paused';
        batch.pauseRequested = true;
        batch.updatedAt = new Date(now()).toISOString();
        batch.message = 'Cola interrumpida. Revisa el error y reintenta; no se confirma ninguna etapa pendiente.';
        try { savePersistedState(); } catch {}
      } finally {
        activeWorkers.delete(batchId);
      }
    });

    activeWorkers.set(batchId, { promise: runPromise, abortController: ac });
    return runPromise;
  }

  function startBatch({
    channelId = 'default',
    confirmed = false,
    allowPartialAgents = false,
    partialConsentConfirmed = false,
    requireGeminiCoordinator = false,
    allowDegradedWithoutGemini = false,
    targetLanguage = 'es',
    pieces = [],
    scheduleContext = null,
    forceRegenerate = false,
    timeoutMs = stageTimeoutMs,
    copyLength = 'balanced',
    concurrency: batchConcurrency = concurrency,
    shareChannelResearch: batchShareResearch = shareChannelResearch
  } = {}) {
    if (confirmed !== true) {
      throw fail('CONSENSUS_APPROVAL_REQUIRED', 'Se requiere aprobación explícita del propietario antes de iniciar la cola editorial.', 400);
    }
    if (!Array.isArray(pieces) || pieces.length === 0) {
      throw fail('EDITORIAL_PIECES_REQUIRED', 'Debes incluir al menos una pieza editorial en el lote.', 400);
    }

    const resolvedLanguage = normalizeTargetLanguage(targetLanguage);
    const availability = orchestrator.assessAvailability({ allowAssistedMuse: true });
    const readyProviders = availability.available;
    const geminiMissingPause = Boolean(requireGeminiCoordinator && !allowDegradedWithoutGemini && !readyProviders.includes('gemini'));
    const partialAuthorized = allowPartialAgents === true && partialConsentConfirmed === true;
    const resolvedCopyLength = resolveCopyLength(copyLength);

    const batchId = randomUUID();
    const preparedPieces = [];
    const excludedPieces = [];

    for (let idx = 0; idx < pieces.length; idx++) {
      const raw = pieces[idx];
      const pieceId = String(raw.id ?? raw.key ?? (idx + 1));
      const analysis = analyzeContentSource({
        script: raw.script ?? raw.source ?? '',
        subtitlesEs: raw.subtitlesEs ?? '',
        subtitlesEn: raw.subtitlesEn ?? '',
        subtitlesVi: raw.subtitlesVi ?? '',
        format: raw.format ?? 'reel',
        networks: raw.networks ?? ['facebook', 'instagram', 'youtube', 'tiktok'],
        label: raw.label ?? raw.id ?? `Pieza ${idx + 1}`
      });
      if (!analysis.networks.length) {
        throw fail('TARGET_NETWORKS_REQUIRED', `La pieza "${analysis.label}" no tiene redes de destino válidas.`, 400);
      }

      const rawMedia = raw.mediaInspection && typeof raw.mediaInspection === 'object' ? raw.mediaInspection : {};
      const mergedMedia = {
        ...rawMedia,
        ...(!rawMedia.images && Array.isArray(raw.images) ? { images: raw.images } : {}),
        ...(!rawMedia.frames && Array.isArray(raw.frames) ? { frames: raw.frames } : {}),
        ...(!rawMedia.slides && Array.isArray(raw.slides) ? { slides: raw.slides } : {}),
        ...(!rawMedia.audio && raw.audio ? { audio: typeof raw.audio === 'string' ? { data: raw.audio } : raw.audio } : {})
      };
      const media = Object.keys(mergedMedia).length > 0 ? mergedMedia : null;
      const hasAutoMedia = Boolean(
        media && (
          (Array.isArray(media.frames) && media.frames.length > 0) ||
          (Array.isArray(media.slides) && media.slides.length > 0) ||
          (Array.isArray(media.images) && media.images.length > 0) ||
          (Array.isArray(media.slideNames) && media.slideNames.length > 0) ||
          media.audio?.data ||
          typeof media.audio === 'string' ||
          media.transcript ||
          media.probe?.ok
        )
      );

      if (!analysis.briefText && !hasAutoMedia) {
        excludedPieces.push({
          pieceId,
          label: analysis.label,
          format: analysis.format,
          networks: analysis.networks,
          reason: 'EDITORIAL_SOURCE_REQUIRED',
          message: `La pieza "${analysis.label}" no tiene guion, SRT ni material multimedia interpretable.`
        });
        continue;
      }

      if (media) {
        inMemoryMedia.set(`${batchId}:${pieceId}`, media);
      }

      const slideCount = (media?.slides?.length || media?.images?.length || media?.slideNames?.length || Number(media?.slideCount || 0));
      const compat = computePlatformCompatibility(analysis.format, { networks: analysis.networks, slideCount });
      const enrichedAnalysis = {
        ...analysis,
        musicOnly: Boolean(raw.musicOnly),
        platformCompatibility: compat,
        compatibleNetworks: analysis.networks.filter((n) => compat[n]?.compatible !== false)
      };
      const pieceCopyLen = resolveCopyLength(raw.copyLength || resolvedCopyLength, enrichedAnalysis.format);
      const cacheKey = computePieceContentHash({
        channelId,
        analysis: enrichedAnalysis,
        targetLanguage: resolvedLanguage,
        copyLength: pieceCopyLen
      });
      preparedPieces.push({
        pieceId,
        label: enrichedAnalysis.label,
        targetLanguage: resolvedLanguage,
        copyLength: pieceCopyLen,
        pendingRecognition: !enrichedAnalysis.briefText && hasAutoMedia,
        mediaRecognition: enrichedAnalysis.briefText
          ? { ok: true, recognitionMode: enrichedAnalysis.hasScript ? 'script' : 'srt_original', providerUsed: null, durationMs: 0 }
          : { ok: null, recognitionMode: 'pending_auto', providerUsed: null, durationMs: null },
        cacheKey,
        analysis: enrichedAnalysis,
        approved: false,
        published: false,
        status: 'pending',
        stages: Object.fromEntries(STAGE_ORDER.map((st) => [st, { status: 'pending', reusedFromCache: false, executedBy: null, substituted: false, substitutionReason: null, model: null, tokensUsed: null, error: null, completedAt: null }])),
        stageOutputs: {},
        finalCopies: [],
        scheduleProposal: null
      });
    }

    if (preparedPieces.length === 0) {
      throw fail('EDITORIAL_SOURCE_REQUIRED', excludedPieces[0]?.message || 'Ninguna pieza tiene guion, subtítulos o contenido multimedia interpretable.', 400);
    }

    const isoNow = new Date(now()).toISOString();
    const noAgents = readyProviders.length === 0;
    const pauseAtStart = noAgents || geminiMissingPause;
    const batch = {
      batchId,
      channelId: String(channelId ?? 'default'),
      targetLanguage: resolvedLanguage,
      requireGeminiCoordinator: Boolean(requireGeminiCoordinator),
      allowDegradedWithoutGemini: Boolean(allowDegradedWithoutGemini),
      status: noAgents ? 'paused' : geminiMissingPause ? 'paused_gemini_required' : 'running',
      participationMode: availability.healthMode === 'full_collective'
        ? 'full_four_agents'
        : availability.healthMode,
      healthMode: availability.healthMode,
      limitations: availability.limitations,
      allowPartialAgents: partialAuthorized || availability.healthMode !== 'full_collective',
      copyLength: resolvedCopyLength,
      concurrency: Math.max(1, Math.min(6, Number(batchConcurrency) || concurrency || 3)),
      shareChannelResearch: batchShareResearch !== false,
      totalLoadedPieces: pieces.length,
      excludedPieces,
      activeProviders: readyProviders,
      forceRegenerate: Boolean(forceRegenerate),
      timeoutMs,
      scheduleContext,
      createdAt: isoNow,
      updatedAt: isoNow,
      completedAt: null,
      pauseRequested: pauseAtStart,
      cancelRequested: false,
      museBatchHandoff: null,
      lastNotifiedHandoffId: null,
      message: noAgents
        ? 'Ninguna IA disponible en este momento. El lote se guardó en pausa para recuperarlo automáticamente al reconectar al menos una IA.'
        : geminiMissingPause
          ? 'Pausa recuperable: Gemini (cerebro principal) no está disponible. Reintenta con Gemini o autoriza modo degradado explícito.'
          : availability.healthMode === 'full_collective'
            ? `Orquestador Colectivo MR (${batchConcurrency} en paralelo · ${resolvedLanguage.toUpperCase()}) iniciado para ${pieces.length} pieza(s).`
            : `Orquestador Colectivo MR (${resolvedLanguage.toUpperCase()}) en modo ${availability.healthMode === 'degraded_single_ai' ? 'degradado (1 IA)' : 'resiliente con sustitución'} (${readyProviders.map((x) => x.toUpperCase()).join(', ')}) para ${pieces.length} pieza(s).`,
      pieces: preparedPieces
    };

    state.batches.push(batch);
    if (state.batches.length > 10) state.batches.splice(0, state.batches.length - 10);
    savePersistedState();

    // Launch non-blocking background execution immediately if not paused at start
    if (!pauseAtStart) {
      void kickWorker(batchId);
    }
    return buildPublicBatch(batch);
  }

  function pauseBatch(batchId) {
    const batch = findBatch(batchId);
    if (['completed', 'cancelled'].includes(batch.status)) return buildPublicBatch(batch);
    clearMuseWatchdog(batchId);
    batch.pauseRequested = true;
    if (!activeWorkers.has(batchId)) {
      batch.status = 'paused';
      batch.message = 'Cola editorial en pausa. Los pasos ya completados se conservan.';
    } else {
      batch.message = 'Pausando cola editorial al concluir la etapa actual…';
    }
    batch.updatedAt = new Date(now()).toISOString();
    savePersistedState();
    notifyMuseDemand('owner_paused');
    return buildPublicBatch(batch);
  }

  function resumeBatch(batchId, { allowDegradedWithoutGemini = false } = {}) {
    const batch = findBatch(batchId);
    if (batch.status === 'cancelled') {
      throw fail('BATCH_CANCELLED', 'No se puede reanudar un lote cancelado; inicia uno nuevo (reutilizará las etapas ya completadas).', 409);
    }
    if (batch.status === 'completed') return buildPublicBatch(batch);
    if (allowDegradedWithoutGemini) batch.allowDegradedWithoutGemini = true;
    batch.pauseRequested = false;
    batch.status = 'running';
    batch.message = 'Reanudando cola editorial en segundo plano sin repetir consultas ya completadas…';
    batch.updatedAt = new Date(now()).toISOString();
    savePersistedState();
    notifyMuseDemand('owner_resumed');
    void kickWorker(batchId);
    return buildPublicBatch(batch);
  }

  function translateBatch({ batchId, targetLanguage = 'es', pieceIds = null, confirmed = false } = {}) {
    if (confirmed !== true) {
      throw fail('CONSENSUS_APPROVAL_REQUIRED', 'Se requiere acción explícita para traducir resultados editoriales existentes.', 400);
    }
    const batch = findBatch(batchId);
    if (['running', 'awaiting_muse_batch'].includes(batch.status)) {
      throw fail('BATCH_BUSY', 'El lote está en curso; espera a que finalice o paúsalo antes de traducir resultados.', 409);
    }
    const resolvedLang = normalizeTargetLanguage(targetLanguage);
    const idSet = Array.isArray(pieceIds) && pieceIds.length ? new Set(pieceIds.map(String)) : null;
    let updatedCount = 0;
    for (const p of batch.pieces) {
      if (idSet && !idSet.has(String(p.pieceId))) continue;
      if (p.approved === true || p.published === true) continue;
      p.targetLanguage = resolvedLang;
      p.cacheKey = computePieceContentHash({
        channelId: batch.channelId,
        analysis: p.analysis,
        targetLanguage: resolvedLang,
        copyLength: p.copyLength || batch.copyLength || 'balanced'
      });
      if (p.stageOutputs?.youtube_research) {
        p.stages.youtube_research = {
          ...p.stages.youtube_research,
          status: 'reused_cache',
          reusedFromCache: true
        };
      }
      for (const st of ['gemini', 'muse', 'gpt', 'claude']) {
        p.stages[st] = { status: 'pending', reusedFromCache: false, executedBy: null, substituted: false, substitutionReason: null, model: null, tokensUsed: null, error: null, completedAt: null };
        delete p.stageOutputs[st];
      }
      p.status = 'pending';
      updatedCount++;
    }
    batch.targetLanguage = resolvedLang;
    if (updatedCount > 0) {
      batch.pauseRequested = false;
      batch.cancelRequested = false;
      batch.museBatchHandoff = null;
      batch.status = 'running';
      batch.message = `Traduciendo ${updatedCount} pieza(s) a ${resolvedLang.toUpperCase()} reutilizando la investigación de YouTube previa…`;
      batch.updatedAt = new Date(now()).toISOString();
      savePersistedState();
      void kickWorker(batchId);
    }
    return buildPublicBatch(batch);
  }

  function cancelBatch(batchId) {
    const batch = findBatch(batchId);
    clearMuseWatchdog(batchId);
    batch.cancelRequested = true;
    batch.pauseRequested = false;
    const worker = activeWorkers.get(batchId);
    if (worker) {
      worker.abortController.abort();
    } else {
      for (const p of batch.pieces) {
        if (p.status !== 'done' && p.status !== 'failed') {
          for (const st of STAGE_ORDER) {
            if (['pending', 'awaiting_user', 'running'].includes(p.stages[st].status)) {
              p.stages[st] = { ...p.stages[st], status: 'cancelled' };
            }
          }
          p.status = 'cancelled';
        }
      }
      batch.status = 'cancelled';
      batch.museBatchHandoff = null;
      batch.message = 'Cola editorial cancelada por el propietario.';
    }
    batch.updatedAt = new Date(now()).toISOString();
    savePersistedState();
    notifyMuseDemand('owner_cancelled');
    return buildPublicBatch(batch);
  }

  function retryFailed(batchId) {
    const batch = findBatch(batchId);
    let resetCount = 0;
    for (const p of batch.pieces) {
      if (p.status === 'failed') {
        for (const st of STAGE_ORDER) {
          if (p.stages[st].status === 'failed') {
            p.stages[st] = { status: 'pending', reusedFromCache: false, model: null, tokensUsed: null, error: null, completedAt: null };
            resetCount++;
          }
        }
        p.status = 'pending';
      }
    }
    if (resetCount === 0) return buildPublicBatch(batch);
    batch.pauseRequested = false;
    batch.cancelRequested = false;
    batch.status = 'running';
    batch.message = `Reintentando ${resetCount} etapa(s) fallida(s) sin repetir consultas completadas…`;
    batch.updatedAt = new Date(now()).toISOString();
    savePersistedState();
    void kickWorker(batchId);
    return buildPublicBatch(batch);
  }

  async function submitMuseBatchResponse({
    batchId,
    responseText,
    confirmed = false,
    source = 'manual_assisted',
    modelOverride = null
  } = {}) {
    if (confirmed !== true) {
      throw fail('AGENT_INFERENCE_APPROVAL_REQUIRED', 'Confirma el envío de la respuesta real de Muse AI Web.', 400);
    }
    const batch = findBatch(batchId);
    const awaiting = batch.pieces.filter((p) => p.stages.muse?.status === 'awaiting_user');
    if (!awaiting.length) {
      throw fail('MUSE_BATCH_NOT_AWAITING', 'No hay piezas esperando respuesta de Muse AI Web en este lote.', 409);
    }
    const text = String(responseText ?? '').trim();
    if (!text) {
      throw fail('MUSE_RESPONSE_REQUIRED', 'Pega la respuesta JSON real devuelta por Muse AI Web.', 400);
    }

    const parsed = extractJsonObject(text);
    if (!parsed || typeof parsed !== 'object') {
      throw fail('INVALID_MUSE_BATCH_JSON', 'No se encontró un objeto JSON válido en la respuesta pegada de Muse AI Web.', 400);
    }

    let itemsList = [];
    if (Array.isArray(parsed.items)) {
      itemsList = parsed.items;
    } else if (Array.isArray(parsed.copies) && awaiting.length === 1) {
      itemsList = [{ pieceId: awaiting[0].pieceId, contentSummary: parsed.contentSummary, copies: parsed.copies }];
    } else {
      throw fail('INVALID_MUSE_BATCH_JSON', 'El JSON de Muse AI Web debe contener un arreglo "items" con cada pieceId del lote.', 400);
    }

    const acceptedIds = [];
    const rejectedItems = [];

    for (const piece of awaiting) {
      const matched = itemsList.find((it) => String(it?.pieceId ?? '') === String(piece.pieceId)) ||
        (itemsList.length === 1 && awaiting.length === 1 ? itemsList[0] : null);
      if (!matched) continue;
      const validation = validateAgentProposal(matched, piece.analysis.networks);
      if (!validation.valid) {
        rejectedItems.push({ pieceId: piece.pieceId, label: piece.label, reason: validation.reason });
        continue;
      }

      // Record validated Muse Web execution through agentManager (updates real verifiable local usage counters!)
      const museRes = await agentManager.executeProvider('muse', {
        confirmed: true,
        prompt: `batch:${batchId}:piece:${piece.pieceId}`,
        assistedResponse: JSON.stringify({ contentSummary: validation.summary, copies: validation.copies }),
        pieceLabel: piece.label,
        networks: piece.analysis.networks
      });

      const stageResult = {
        provider: 'muse',
        model: modelOverride || museRes.model || (source === 'muse_custom_connector_mcp' ? 'muse-custom-connector' : 'muse-web-assisted'),
        source,
        summary: validation.summary,
        copies: validation.copies,
        tokensUsed: museRes.tokensUsed,
        latencyMs: museRes.latencyMs
      };
      piece.stageOutputs.muse = stageResult;
      cacheEntryFor(piece).muse = stageResult;
      piece.stages.muse = {
        status: 'done',
        reusedFromCache: false,
        executedBy: 'muse',
        substituted: false,
        substitutionReason: null,
        model: stageResult.model,
        source,
        tokensUsed: museRes.tokensUsed,
        durationMs: Number.isFinite(museRes.latencyMs) ? museRes.latencyMs : 0,
        resultSummary: String(validation.summary || '').slice(0, 220),
        error: null,
        completedAt: new Date(now()).toISOString()
      };
      piece.status = 'running';
      acceptedIds.push(piece.pieceId);
    }

    if (acceptedIds.length === 0) {
      const detail = rejectedItems.length
        ? rejectedItems.map((r) => `${r.label}: ${r.reason}`).join(' · ')
        : 'Ningún pieceId del JSON coincidió con las piezas en espera.';
      throw fail('INVALID_MUSE_BATCH_JSON', `No se validó ninguna pieza de Muse AI Web (${detail}).`, 400, { rejectedItems });
    }

    batch.museBatchHandoff = null;
    batch.pauseRequested = false;
    batch.status = 'running';
    clearMuseWatchdog(batchId);
    batch.message = source === 'muse_custom_connector_mcp'
      ? `Muse Custom Connector (MCP) validado automáticamente para ${acceptedIds.length} pieza(s). Continuando en segundo plano con GPT → Claude…`
      : `Muse AI Web validado para ${acceptedIds.length} pieza(s). Continuando automáticamente en segundo plano con GPT → Claude…`;
    batch.updatedAt = new Date(now()).toISOString();
    savePersistedState();

    // Immediately resume background processing for GPT -> Claude on all accepted pieces!
    notifyMuseDemand('muse_submitted');
    void kickWorker(batchId);

    return {
      acceptedIds,
      rejectedItems,
      batch: buildPublicBatch(batch)
    };
  }

  function listPendingMuseBatches(channelId = null) {
    const out = [];
    for (const batch of state.batches) {
      if (batch.status === 'cancelled' || batch.status === 'completed' || batch.status === 'paused' || batch.pauseRequested) continue;
      if (channelId && batch.channelId !== channelId) continue;
      const awaiting = batch.pieces.filter((p) => p.stages.muse?.status === 'awaiting_user');
      if (!awaiting.length) continue;
      const shortBatch = String(batch.batchId || '').slice(0, 8) || 'lote';
      out.push({
        batchId: batch.batchId,
        channelId: batch.channelId,
        conversationTitle: `MR AUTOPOST · ${batch.channelId} · Lote ${shortBatch}`,
        pieceCount: awaiting.length,
        pieceIds: awaiting.map((p) => p.pieceId),
        pieceLabels: awaiting.map((p) => ({ pieceId: p.pieceId, label: p.label })),
        createdAt: batch.createdAt,
        updatedAt: batch.updatedAt
      });
    }
    return out;
  }

  function getMuseBatchJobPayload(batchId) {
    const batch = findBatch(batchId);
    const awaiting = batch.pieces.filter((p) => p.stages.muse?.status === 'awaiting_user');
    if (!awaiting.length) return null;
    const workspaceUrl = agentManager.getStatus().agents?.muse?.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL;
    const shortBatch = String(batch.batchId || '').slice(0, 8) || 'lote';
    const conversationTitle = `MR AUTOPOST · ${batch.channelId} · Lote ${shortBatch}`;
    return {
      task: 'editorial_batch_creative_refinement',
      stage: 'muse',
      workspaceUrl,
      channelId: batch.channelId,
      batchId: batch.batchId,
      conversationTitle,
      totalItems: awaiting.length,
      items: awaiting.map((p) => ({
        pieceId: p.pieceId,
        label: p.label,
        format: p.analysis.format,
        networks: p.analysis.networks,
        youtubeResearch: p.stageOutputs.youtube_research,
        geminiProposal: {
          summary: p.stageOutputs.gemini?.summary ?? '',
          copies: p.stageOutputs.gemini?.copies ?? []
        },
        sourceExcerpt: p.analysis.briefText.slice(0, 1400)
      })),
      requiredResponseSchema: {
        items: [
          {
            pieceId: 'string (exactamente el pieceId recibido)',
            contentSummary: 'string (máx 300 chars)',
            copies: [
              {
                network: 'facebook | instagram | youtube | tiktok',
                title: 'string (1..100 chars, sin < > en youtube)',
                description: 'string (20..2200 chars)',
                hashtags: ['#Tag1', '#Tag2', '#Tag3'],
                seoTags: ['etiqueta 1'],
                keywords: ['clave 1'],
                hook: 'gancho inicial',
                cta: 'llamado a la acción',
                strategy: 'estrategia para la red',
                justification: 'evidencia usada',
                category: 'categoría',
                recommendation: 'recomendación práctica'
              }
            ]
          }
        ]
      }
    };
  }

  function getBatchStatus(batchId) {
    return buildPublicBatch(findBatch(batchId));
  }

  function getLatestBatch(channelId = null) {
    const list = channelId
      ? state.batches.filter((b) => b.channelId === channelId)
      : state.batches;
    const latest = list.at(-1);
    return latest ? buildPublicBatch(latest) : null;
  }

  function listBatches(channelId = null) {
    const list = channelId
      ? state.batches.filter((b) => b.channelId === channelId)
      : state.batches;
    return list.map(buildPublicBatch).reverse();
  }

  function listNotifications({ unreadOnly = false, channelId = null } = {}) {
    return state.notifications.filter((n) => {
      if (unreadOnly && n.read) return false;
      if (channelId && n.channelId !== channelId) return false;
      return true;
    });
  }

  function ackNotifications({ id = null, all = false, channelId = null } = {}) {
    for (const n of state.notifications) {
      if (channelId && n.channelId !== channelId) continue;
      if (all || n.id === id) n.read = true;
    }
    savePersistedState();
    return listNotifications({ channelId });
  }

  async function waitForIdle(batchId) {
    const worker = activeWorkers.get(batchId);
    if (worker) await worker.promise;
    return getBatchStatus(batchId);
  }

  function fallbackMuseToCollective(batchId, { reason = 'MUSE_UNAVAILABLE_CONTINGENCY' } = {}) {
    const batch = findBatch(batchId);
    clearMuseWatchdog(batchId);
    const awaiting = batch.pieces.filter((p) => p.stages.muse?.status === 'awaiting_user');
    if (awaiting.length === 0) return buildPublicBatch(batch);

    for (const p of awaiting) {
      p.forceSubstituteMuse = true;
      p.museFallbackReason = reason;
      p.stages.muse = {
        status: 'pending',
        reusedFromCache: false,
        executedBy: null,
        substituted: true,
        substitutionReason: reason,
        model: null,
        tokensUsed: null,
        durationMs: null,
        resultSummary: null,
        error: null,
        completedAt: null
      };
      p.status = 'pending';
    }
    batch.museBatchHandoff = null;
    batch.pauseRequested = false;
    batch.status = 'running';
    clearMuseWatchdog(batchId);
    batch.message = `Contingencia activada (${reason}): continuando etapa creativa de Muse mediante el Orquestador Colectivo sin detener el lote al 40 %.`;
    batch.updatedAt = new Date(now()).toISOString();
    savePersistedState();
    notifyMuseDemand('muse_contingency_fallback');
    void kickWorker(batchId);
    return buildPublicBatch(batch);
  }

  function retryMissingPieces(batchId, { updatedPieces = [] } = {}) {
    const batch = findBatch(batchId);
    const updatesById = new Map((Array.isArray(updatedPieces) ? updatedPieces : []).map((u) => [String(u.id ?? u.pieceId ?? u.key ?? ''), u]));
    let resetCount = 0;

    for (const p of batch.pieces) {
      const upd = updatesById.get(String(p.pieceId));
      if (p.status === 'failed' || p.status === 'excluded' || p.status === 'cancelled') {
        if (upd?.script || upd?.subtitlesEs || upd?.subtitlesEn) {
          const refreshed = analyzeContentSource({
            script: upd.script ?? '',
            subtitlesEs: upd.subtitlesEs ?? '',
            subtitlesEn: upd.subtitlesEn ?? '',
            format: p.analysis.format,
            networks: p.analysis.networks,
            label: p.label
          });
          p.analysis = { ...p.analysis, ...refreshed };
          p.cacheKey = computePieceContentHash({ channelId: batch.channelId, analysis: p.analysis });
          p.pendingRecognition = false;
          p.mediaRecognition = { ok: true, recognitionMode: 'script_srt', providerUsed: null, durationMs: 0 };
        }
        p.exclusionReason = null;
        p.exclusionMessage = null;
        for (const st of STAGE_ORDER) {
          if (['failed', 'cancelled'].includes(p.stages[st]?.status)) {
            p.stages[st] = { status: 'pending', reusedFromCache: false, model: null, tokensUsed: null, error: null, completedAt: null };
            resetCount++;
          }
        }
        p.status = 'pending';
      }
    }

    if (Array.isArray(batch.excludedPieces) && batch.excludedPieces.length > 0 && updatesById.size > 0) {
      const stillExcluded = [];
      for (const ex of batch.excludedPieces) {
        const upd = updatesById.get(String(ex.pieceId));
        const hasMedia = Boolean(upd?.mediaInspection);
        const analysis = analyzeContentSource({
          script: upd?.script ?? upd?.source ?? '',
          subtitlesEs: upd?.subtitlesEs ?? '',
          subtitlesEn: upd?.subtitlesEn ?? '',
          format: ex.format || 'reel',
          networks: ex.networks || ['facebook', 'instagram', 'youtube', 'tiktok'],
          label: ex.label
        });
        if (upd && (analysis.briefText || hasMedia)) {
          if (hasMedia) inMemoryMedia.set(`${batch.batchId}:${ex.pieceId}`, upd.mediaInspection);
          batch.pieces.push({
            pieceId: ex.pieceId,
            label: ex.label,
            copyLength: resolveCopyLength(batch.copyLength, analysis.format),
            pendingRecognition: !analysis.briefText && hasMedia,
            mediaRecognition: analysis.briefText
              ? { ok: true, recognitionMode: 'script_srt', providerUsed: null, durationMs: 0 }
              : { ok: null, recognitionMode: 'pending_auto', providerUsed: null, durationMs: null },
            cacheKey: computePieceContentHash({ channelId: batch.channelId, analysis }),
            analysis,
            status: 'pending',
            stages: Object.fromEntries(STAGE_ORDER.map((st) => [st, { status: 'pending', reusedFromCache: false, executedBy: null, substituted: false, substitutionReason: null, model: null, tokensUsed: null, error: null, completedAt: null }])),
            stageOutputs: {},
            finalCopies: [],
            scheduleProposal: null
          });
          resetCount++;
        } else {
          stillExcluded.push(ex);
        }
      }
      batch.excludedPieces = stillExcluded;
    }

    if (resetCount === 0) return buildPublicBatch(batch);
    batch.pauseRequested = false;
    batch.cancelRequested = false;
    batch.status = 'running';
    batch.message = 'Reprocesando únicamente las piezas faltantes sin repetir las completadas…';
    batch.updatedAt = new Date(now()).toISOString();
    savePersistedState();
    void kickWorker(batchId);
    return buildPublicBatch(batch);
  }

  return {
    startBatch,
    pauseBatch,
    resumeBatch,
    translateBatch,
    cancelBatch,
    retryFailed,
    retryMissingPieces,
    fallbackMuseToCollective,
    submitMuseBatchResponse,
    listPendingMuseBatches,
    getMuseBatchJobPayload,
    setMuseDemandListener,
    getBatchStatus,
    getLatestBatch,
    listBatches,
    listNotifications,
    ackNotifications,
    waitForIdle
  };
}
