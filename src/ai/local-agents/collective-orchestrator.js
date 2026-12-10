// MR AUTOPOST CLOUD — Collective, Autonomous & Resilient AI Orchestrator
//
// CORE ARCHITECTURAL GUARANTEES:
// - Provider-independent central brain: NO single AI (not even Gemini) is a single point of failure.
// - Gemini remains the preferred coordinator, while Muse AI, GPT, and Claude form an interchangeable,
//   collaborative team where every available AI can research, analyze, propose, review, and learn.
// - Dynamic role substitution with per-provider circuit breakers, bounded retries, loop prevention,
//   and explicit transparency on participating AIs, substitutions, and degraded-mode limitations.
// - If Cloudflare is offline/failed, the orchestrator continues cleanly without blocking on Muse.
// - If 1 AI is available, completes editorial processing in explicit `degraded_single_ai` mode.
// - If 0 AIs are available, preserves all progress in the encrypted vault for clean recovery later.
// - Shared channel-isolated collective editorial memory (24h / 72h / 7d post-publication evaluations,
//   patterns, hypotheses, experiments, evidence) with ZERO media storage and ZERO invented metrics.

import { createHash, randomUUID } from 'node:crypto';

export const COLLECTIVE_MEMORY_VAULT_KEY = 'local-agents:collective-memory:v1';
export const BRAIN_JOBS_VAULT_KEY = 'local-agents:brain-analysis:v1';
export const EVALUATION_WINDOWS_HOURS = Object.freeze([24, 72, 168]); // 24h, 72h, 7d
export const PRIORITY_ORDER = Object.freeze(['gemini', 'muse', 'gpt', 'claude']);
const SUPPORTED_BRAIN_LANGUAGES = Object.freeze(['es', 'en', 'vi']);
const normalizeBrainLanguage = (lang) => {
  const code = String(lang || '').toLowerCase().slice(0, 2);
  return SUPPORTED_BRAIN_LANGUAGES.includes(code) ? code : 'es';
};
const BRAIN_LANGUAGE_DIRECTIVES = Object.freeze({
  es: 'IDIOMA DE RESPUESTA: ESPAÑOL (es). Redacta todo el análisis estratégico, hallazgos, recomendaciones y plan de acción en español natural, conservando nombres propios y términos técnicos.',
  en: 'OUTPUT LANGUAGE: ENGLISH (en). Write the entire strategic analysis, key findings, recommendations, risks, and action plan naturally in English, preserving proper nouns and technical terms.',
  vi: 'NGÔN NGỮ ĐẦU RA: TIẾNG VIỆT (vi - UTF-8). Hãy viết toàn bộ phân tích chiến lược, phát hiện chính, khuyến nghị, rủi ro và kế hoạch hành động bằng tiếng Việt tự nhiên chuẩn UTF-8, giữ nguyên tên riêng và thuật ngữ kỹ thuật.'
});
export const DEFAULT_BRAIN_MUSE_WAIT_MS = 15 * 60_000;
const MAX_PERSISTED_BRAIN_JOBS = 15;
const BRAIN_PIECE_ID = 'brain-strategy-1';

export const ROLE_PREFERENCES = Object.freeze({
  gemini: Object.freeze({
    roleId: 'coordination',
    label: 'Cerebro principal: investigación y estrategia',
    preferred: 'gemini',
    fallbacks: Object.freeze(['muse', 'gpt', 'claude'])
  }),
  muse: Object.freeze({
    roleId: 'creative',
    label: 'Creatividad, narrativa, tendencias y retención',
    preferred: 'muse',
    fallbacks: Object.freeze(['gpt', 'claude', 'gemini'])
  }),
  gpt: Object.freeze({
    roleId: 'seo_strategy',
    label: 'Métricas, SEO, optimización y evaluación',
    preferred: 'gpt',
    fallbacks: Object.freeze(['claude', 'gemini', 'muse'])
  }),
  claude: Object.freeze({
    roleId: 'editorial_review',
    label: 'Revisión editorial, análisis crítico y calidad final',
    preferred: 'claude',
    fallbacks: Object.freeze(['gpt', 'gemini', 'muse'])
  })
});

const BRAIN_STAGE_MANDATES = Object.freeze({
  gemini: 'Eres el cerebro principal (investigación y estrategia). Analiza únicamente las métricas reales, señales públicas de YouTube y memoria aislada del canal suministrados. Propón dirección estratégica, focos temáticos, hipótesis de horario y hallazgos comprobables sin inventar datos faltantes.',
  muse: 'Aportas creatividad, narrativa, tendencias y retención. Evalúa críticamente la propuesta estratégica previa y aporta ángulos narrativos distintos, ganchos iniciales de alta retención, evolución de formatos y oportunidades creativas adaptadas por plataforma.',
  gpt: 'Aportas métricas, SEO, optimización y evaluación cuantitativa. Compara y evalúa las propuestas previas, optimiza estructura SEO, títulos, palabras clave, prioridades medibles y experimentos de validación a 24h/72h/7d sin inventar cifras.',
  claude: 'Realizas la revisión editorial, análisis crítico y consolidación final. Contrasta TODAS las propuestas anteriores, detecta riesgos, contradicciones o afirmaciones sin sustento real, y consolida la mejor decisión editorial final unificada para este canal.'
});

const DEFAULT_BRAIN_STAGE_TIMEOUT_MS = 120_000;
const BRAIN_CACHE_TTL_MS = 10 * 60_000;

function parseIsoDurationSec(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(String(iso || '').trim());
  if (!m) return null;
  const sec = (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  return sec > 0 ? sec : null;
}

function summarizePriorProposalsCompact(list = []) {
  return (Array.isArray(list) ? list : []).map((p) => ({
    stage: p.stage,
    executedBy: p.executedBy,
    summary: String(p.proposal?.summary || '').slice(0, 280),
    keyFindings: (p.proposal?.keyFindings || []).slice(0, 3).map((k) => String(k).slice(0, 140)),
    recommendations: (p.proposal?.recommendations || []).slice(0, 4).map((r) => ({
      category: r.category,
      text: String(r.text || '').slice(0, 140),
      basedOn: r.basedOn
    })),
    risksOrGaps: (p.proposal?.risksOrGaps || []).slice(0, 2).map((x) => String(x).slice(0, 120))
  }));
}

export const GLOBAL_RESEARCH_SCOPE = Object.freeze({
  formats: Object.freeze([
    'youtube_shorts',
    'video_vertical',
    'video_horizontal',
    'facebook_reels',
    'instagram_reels',
    'instagram_carousel',
    'tiktok',
    'mp4_carousel_video'
  ]),
  dimensions: Object.freeze([
    'referentes_internacionales',
    'creadores_lideres_y_emergentes',
    'competidores_directos',
    'portadas_y_miniaturas',
    'titulos_y_descripciones',
    'hashtags_y_etiquetas_seo',
    'ganchos_y_estructuras_narrativas',
    'duraciones_y_horarios',
    'tendencias_y_oportunidades'
  ]),
  cohortGroupingKeys: Object.freeze(['platform', 'format', 'niche', 'accountAgeBand', 'language']),
  strictPolicy: 'Usar únicamente fuentes autorizadas y datos reales disponibles. Prohibido inventar estadísticas, tendencias o información privada de terceros.'
});

const MAX_MEMORY_ITEMS_PER_BUCKET = 50;
const DATA_URI_PATTERN = /data:(?:video|image|audio)\//i;

function fail(code, message, status = 400, extra = {}) {
  return Object.assign(new Error(message || code), { code, status, ...extra });
}

function stableEntryHash(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 16);
}

function sanitizeMemoryText(val, maxLen = 500) {
  const s = String(val ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (DATA_URI_PATTERN.test(s)) {
    throw fail('COLLECTIVE_MEMORY_MEDIA_FORBIDDEN', 'La memoria editorial colectiva nunca almacena videos ni imágenes originales.', 400);
  }
  return s.slice(0, maxLen);
}

function extractJsonFromAiText(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {}
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {}
  }
  return null;
}

function validateBrainStageProposal(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, reason: 'La respuesta de la IA no es un objeto JSON válido.' };
  }
  const summary = sanitizeMemoryText(parsed.summary || parsed.strategicSummary || '', 600);
  if (!summary) {
    return { valid: false, reason: 'La respuesta de la IA omitió el resumen estructurado (summary).' };
  }
  const rawFindings = Array.isArray(parsed.keyFindings) ? parsed.keyFindings : [];
  const keyFindings = rawFindings.map((f) => sanitizeMemoryText(f, 300)).filter(Boolean).slice(0, 8);
  const rawRecs = Array.isArray(parsed.recommendations) ? parsed.recommendations : [];
  const recommendations = rawRecs
    .map((r) => {
      if (typeof r === 'string') {
        const txt = sanitizeMemoryText(r, 320);
        return txt ? { category: 'estrategia', text: txt, rationale: '', basedOn: 'real_context', origin: 'recommendation' } : null;
      }
      if (!r || typeof r !== 'object') return null;
      const txt = sanitizeMemoryText(r.text || r.action || r.recommendation || '', 320);
      if (!txt) return null;
      return {
        category: sanitizeMemoryText(r.category || 'estrategia', 40) || 'estrategia',
        text: txt,
        rationale: sanitizeMemoryText(r.rationale || r.justification || '', 260),
        basedOn: sanitizeMemoryText(r.basedOn || r.evidence || 'datos_disponibles', 120),
        origin: 'recommendation'
      };
    })
    .filter(Boolean)
    .slice(0, 8);

  if (recommendations.length === 0 && keyFindings.length === 0) {
    return { valid: false, reason: 'La respuesta de la IA no contiene hallazgos ni recomendaciones accionables.' };
  }

  const evaluationOfPrevious = parsed.evaluationOfPrevious
    ? sanitizeMemoryText(parsed.evaluationOfPrevious, 450)
    : null;
  const risksOrGaps = (Array.isArray(parsed.risksOrGaps) ? parsed.risksOrGaps : [])
    .map((x) => sanitizeMemoryText(x, 260))
    .filter(Boolean)
    .slice(0, 6);
  const proposedActionPlan = (Array.isArray(parsed.proposedActionPlan) ? parsed.proposedActionPlan : [])
    .map((x) => sanitizeMemoryText(x, 260))
    .filter(Boolean)
    .slice(0, 6);

  return {
    valid: true,
    proposal: {
      summary,
      keyFindings,
      recommendations,
      evaluationOfPrevious,
      risksOrGaps,
      proposedActionPlan
    }
  };
}

async function withBrainStageDeadline(run, { signal = null, timeoutMs = DEFAULT_BRAIN_STAGE_TIMEOUT_MS, label = 'IA' } = {}) {
  const limit = Math.max(20, Math.min(180_000, Number(timeoutMs) || DEFAULT_BRAIN_STAGE_TIMEOUT_MS));
  const ac = new AbortController();
  let timer = null;
  let onAbort = null;
  const work = new Promise((resolve, reject) => {
    onAbort = () => {
      reject(fail('AGENT_CANCELLED', 'Análisis cancelado por el propietario.', 499));
      ac.abort();
    };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      reject(fail('AGENT_TIMEOUT', `${label} superó el límite de ${Math.ceil(limit / 1000)} s sin responder.`, 504));
      ac.abort();
    }, limit);
    timer.unref?.();
    Promise.resolve()
      .then(() => {
        if (ac.signal.aborted) throw fail('AGENT_CANCELLED', 'Análisis cancelado.', 499);
        return run(ac.signal);
      })
      .then(resolve, reject);
  });
  try {
    return await work;
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

function emptyChannelMemory(channelId) {
  return {
    channelId,
    updatedAt: null,
    lastDailyAnalysisAt: null,
    historicalPerformance: [],
    successfulPatterns: [],
    negativePatterns: [],
    recommendations: [],
    researchFindings: [],
    appliedStrategies: [],
    experimentResults: [],
    pendingHypotheses: [],
    evidences: [],
    confirmedImprovements: [],
    trackedPublications: [] // { publicationId, publishedAt, platforms, evaluatedWindows: [] }
  };
}

export function createCollectiveOrchestrator({
  agentManager,
  cloudflareTunnelManager = null,
  vault = null,
  now = Date.now,
  circuitFailureThreshold = 3,
  circuitCooldownMs = 60_000
} = {}) {
  if (!agentManager?.getStatus) {
    throw fail('ORCHESTRATOR_AGENT_MANAGER_REQUIRED', 'Se requiere agentManager para crear el Orquestador Colectivo MR.', 500);
  }

  // Per-provider circuit breaker state (in-memory, self-healing)
  const breakers = new Map(); // provider -> { state: 'closed'|'open'|'half_open', failures: number, openedAtMs: number|null, lastError: string|null }
  const brainAnalysisCache = new Map(); // cacheKey -> { expiresAtMs, result }
  let memoryStore = loadMemoryStore();
  const brainJobsStore = loadBrainJobsStore();
  const activeBrainWorkers = new Map(); // jobId -> { promise, abortController }
  const brainMuseWatchdogs = new Map(); // jobId -> timeout handle
  let museDemandListener = null;

  function loadBrainJobsStore() {
    const raw = vault?.get?.(BRAIN_JOBS_VAULT_KEY);
    if (raw && typeof raw === 'object' && Array.isArray(raw.jobs)) {
      const jobs = raw.jobs.slice(-MAX_PERSISTED_BRAIN_JOBS).map((j) => {
        const safeStatus = j.status === 'running' ? 'paused' : j.status;
        const stages = {};
        for (const st of PRIORITY_ORDER) {
          const cur = j.stages?.[st] ?? { status: 'pending' };
          stages[st] = cur.status === 'running' ? { ...cur, status: 'pending' } : cur;
        }
        return { ...j, status: safeStatus, stages };
      });
      return { version: '1.0.0', jobs };
    }
    return { version: '1.0.0', jobs: [] };
  }

  function saveBrainJobsStore() {
    if (!vault?.set) return;
    vault.set(BRAIN_JOBS_VAULT_KEY, {
      version: '1.0.0',
      jobs: brainJobsStore.jobs.slice(-MAX_PERSISTED_BRAIN_JOBS)
    });
  }

  function setMuseDemandListener(fn) {
    museDemandListener = typeof fn === 'function' ? fn : null;
  }

  function notifyMuseDemand(reason) {
    if (typeof museDemandListener !== 'function') return;
    const pendingBrain = listPendingMuseBrainJobs();
    try {
      void Promise.resolve(museDemandListener({
        pendingBrainCount: pendingBrain.length,
        reason
      })).catch(() => {});
    } catch {}
  }

  function clearBrainMuseWatchdog(jobId) {
    const t = brainMuseWatchdogs.get(jobId);
    if (t) {
      clearTimeout(t);
      brainMuseWatchdogs.delete(jobId);
    }
  }

  function scheduleBrainMuseWatchdog(jobId, waitMs) {
    clearBrainMuseWatchdog(jobId);
    const ms = Number(waitMs);
    if (!Number.isFinite(ms) || ms <= 0) return;
    const t = setTimeout(() => {
      brainMuseWatchdogs.delete(jobId);
      try {
        const job = brainJobsStore.jobs.find((x) => x.jobId === jobId);
        if (job && job.status === 'awaiting_muse' && !job.cancelRequested) {
          fallbackMuseBrainJob(jobId, { reason: 'MUSE_WAIT_TIMEOUT_CONTINGENCY' });
        }
      } catch {}
    }, ms);
    t.unref?.();
    brainMuseWatchdogs.set(jobId, t);
  }

  function loadMemoryStore() {
    const raw = vault?.get?.(COLLECTIVE_MEMORY_VAULT_KEY);
    if (raw && typeof raw === 'object' && raw.channels && typeof raw.channels === 'object') {
      return raw;
    }
    return { version: '1.0.0', channels: {} };
  }

  function saveMemoryStore() {
    if (!vault?.set) return;
    vault.set(COLLECTIVE_MEMORY_VAULT_KEY, memoryStore);
  }

  function ensureBreaker(provider) {
    if (!breakers.has(provider)) {
      breakers.set(provider, { state: 'closed', failures: 0, openedAtMs: null, lastError: null });
    }
    const b = breakers.get(provider);
    if (b.state === 'open' && b.openedAtMs && now() - b.openedAtMs >= circuitCooldownMs) {
      b.state = 'half_open';
    }
    return b;
  }

  function recordProviderSuccess(provider) {
    const b = ensureBreaker(provider);
    b.state = 'closed';
    b.failures = 0;
    b.timeoutCount = 0;
    b.openedAtMs = null;
    b.lastError = null;
  }

  function recordProviderFailure(provider, errCode = 'AGENT_EXECUTION_FAILED', message = '') {
    const b = ensureBreaker(provider);
    b.failures += 1;
    b.lastError = message || errCode;
    if (errCode === 'AGENT_TIMEOUT') {
      b.timeoutCount = (b.timeoutCount || 0) + 1;
    }
    const immediateOpen = [
      'QUOTA_EXHAUSTED',
      'AGENT_DISCONNECTED',
      'MUSE_WEB_SESSION_EXPIRED',
      'CLOUDFLARE_UNAVAILABLE'
    ].includes(errCode);
    const timeoutTrip = errCode === 'AGENT_TIMEOUT' && (b.timeoutCount || 0) >= 2;
    if (immediateOpen || timeoutTrip || b.failures >= circuitFailureThreshold) {
      b.state = 'open';
      b.openedAtMs = now();
    }
    return { ...b };
  }

  function isCloudflareBlockingMuse(agentSnap) {
    if (!cloudflareTunnelManager) return false;
    const cf = cloudflareTunnelManager.getStatus();
    // If Cloudflare is explicitly enabled for automatic Muse MCP, and Cloudflare is in ERROR/NOT_INSTALLED/STOPPED_TIMEOUT,
    // treat Muse as temporarily unreachable for automatic runs so the collective substitutes Muse cleanly!
    if (cf.enabled && ['ERROR', 'NOT_INSTALLED', 'STOPPED_TIMEOUT'].includes(cf.state)) {
      return true;
    }
    return Boolean(agentSnap?.executionMode === 'assisted_web' && cf.state === 'ERROR');
  }

  function isProviderAvailable(provider, { allowAssistedMuse = false } = {}) {
    const status = agentManager.getStatus();
    const snap = status.agents?.[provider];
    if (!snap || snap.status !== 'ON') {
      return { available: false, reason: snap?.lastError?.code || 'AGENT_DISCONNECTED' };
    }
    const b = ensureBreaker(provider);
    if (b.state === 'open') {
      return { available: false, reason: 'CIRCUIT_OPEN' };
    }
    if (provider === 'muse' && snap.executionMode === 'assisted_web') {
      if (isCloudflareBlockingMuse(snap)) {
        return { available: false, reason: 'CLOUDFLARE_UNAVAILABLE' };
      }
      if (!allowAssistedMuse) {
        return { available: false, reason: 'MUSE_NON_AUTOMATIC' };
      }
    }
    return { available: true, reason: null, mode: snap.executionMode || 'cli_local' };
  }

  function assessAvailability({ allowAssistedMuse = true } = {}) {
    const providers = ['gemini', 'muse', 'gpt', 'claude'];
    const details = {};
    const available = [];
    const automaticAvailable = [];
    const unavailable = [];

    for (const p of providers) {
      const check = isProviderAvailable(p, { allowAssistedMuse });
      const autoCheck = isProviderAvailable(p, { allowAssistedMuse: false });
      details[p] = {
        ...check,
        automaticCapable: autoCheck.available,
        breaker: { ...ensureBreaker(p) }
      };
      if (check.available) available.push(p);
      else unavailable.push(p);
      if (autoCheck.available) automaticAvailable.push(p);
    }

    let healthMode = 'paused_no_agents';
    let limitations = [];
    if (available.length === 4) {
      healthMode = 'full_collective';
    } else if (available.length >= 2) {
      healthMode = 'resilient_partial';
      limitations = [
        `Sustitución dinámica activa: faltan ${unavailable.map((x) => x.toUpperCase()).join(', ')}. Las IA disponibles (${available.map((x) => x.toUpperCase()).join(', ')}) cubren sus responsabilidades editoriales.`
      ];
    } else if (available.length === 1) {
      healthMode = 'degraded_single_ai';
      limitations = [
        `Modo degradado (1 sola IA disponible: ${available[0].toUpperCase()}): completa el flujo editorial sin contraste independiente multi-agente. Revisa cuidadosamente antes de publicar.`
      ];
    } else {
      healthMode = 'paused_no_agents';
      limitations = [
        'Ninguna IA está disponible en este momento. El progreso se conserva en la bóveda cifrada para recuperación automática posterior.'
      ];
    }

    return {
      healthMode,
      available,
      automaticAvailable,
      unavailable,
      details,
      limitations,
      coordinator: available.includes('gemini')
        ? 'gemini'
        : (automaticAvailable[0] || available[0] || null),
      cloudflareStatus: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus().state : 'NOT_APPLICABLE',
      checkedAt: new Date(now()).toISOString()
    };
  }

  function selectProviderForStage(stage, { exclude = [], allowAssistedMuse = true } = {}) {
    const spec = ROLE_PREFERENCES[stage];
    if (!spec) return null;
    const candidates = [spec.preferred, ...spec.fallbacks].filter((p) => !exclude.includes(p));
    for (const candidate of candidates) {
      // Only allow assisted Muse for its native `muse` stage (never substitute Gemini/GPT/Claude with a blocking manual handoff!)
      const allowAssisted = allowAssistedMuse && stage === 'muse' && candidate === 'muse';
      const check = isProviderAvailable(candidate, { allowAssistedMuse: allowAssisted });
      if (check.available) {
        const preferredDiag = candidate !== spec.preferred
          ? isProviderAvailable(spec.preferred, { allowAssistedMuse: allowAssistedMuse && stage === 'muse' })
          : null;
        return {
          stage,
          roleId: spec.roleId,
          roleLabel: spec.label,
          preferredProvider: spec.preferred,
          assignedProvider: candidate,
          substituted: candidate !== spec.preferred,
          reason: candidate !== spec.preferred
            ? `${spec.preferred.toUpperCase()} indisponible (${preferredDiag?.reason || 'UNAVAILABLE'}); asumido automáticamente por ${candidate.toUpperCase()}.`
            : null,
          executionMode: check.mode
        };
      }
    }
    return null;
  }

  // --- Shared Collective Editorial Memory (per-channel, zero media) ---

  function ensureChannelMemory(channelId) {
    const ch = String(channelId || 'default').trim();
    if (!memoryStore.channels[ch]) {
      memoryStore.channels[ch] = emptyChannelMemory(ch);
    }
    return memoryStore.channels[ch];
  }

  function recordLearning({
    channelId,
    contributor = 'orchestrator',
    bucket = 'recommendations',
    summary,
    evidence = null,
    source = null,
    cohort = null
  } = {}) {
    const allowedBuckets = [
      'historicalPerformance',
      'successfulPatterns',
      'negativePatterns',
      'recommendations',
      'researchFindings',
      'appliedStrategies',
      'experimentResults',
      'pendingHypotheses',
      'evidences',
      'confirmedImprovements'
    ];
    if (!allowedBuckets.includes(bucket)) {
      throw fail('COLLECTIVE_MEMORY_BUCKET_INVALID', `Categoría de memoria no válida: ${bucket}`, 400);
    }
    const cleanSummary = sanitizeMemoryText(summary, 500);
    if (!cleanSummary) {
      throw fail('COLLECTIVE_MEMORY_SUMMARY_REQUIRED', 'El aprendizaje editorial requiere un resumen válido.', 400);
    }

    const mem = ensureChannelMemory(channelId);
    const entry = {
      id: randomUUID(),
      hash: stableEntryHash({ bucket, summary: cleanSummary.toLowerCase() }),
      contributor: String(contributor || 'orchestrator').slice(0, 40),
      summary: cleanSummary,
      evidence: evidence ? sanitizeMemoryText(evidence, 400) : null,
      source: source ? sanitizeMemoryText(source, 200) : null,
      cohort: cohort && typeof cohort === 'object'
        ? {
            platform: cohort.platform ? sanitizeMemoryText(cohort.platform, 30) : null,
            format: cohort.format ? sanitizeMemoryText(cohort.format, 40) : null,
            niche: cohort.niche ? sanitizeMemoryText(cohort.niche, 80) : null,
            accountAgeBand: cohort.accountAgeBand ? sanitizeMemoryText(cohort.accountAgeBand, 40) : null,
            language: cohort.language ? sanitizeMemoryText(cohort.language, 20) : null
          }
        : null,
      recordedAt: new Date(now()).toISOString()
    };

    const list = mem[bucket];
    if (!list.some((x) => x.hash === entry.hash)) {
      list.unshift(entry);
      if (list.length > MAX_MEMORY_ITEMS_PER_BUCKET) list.length = MAX_MEMORY_ITEMS_PER_BUCKET;
    }
    mem.updatedAt = entry.recordedAt;
    saveMemoryStore();
    return entry;
  }

  function registerPublicationForEvaluation({ channelId, publicationId, publishedAt = null, platforms = [] } = {}) {
    if (!publicationId) return null;
    const mem = ensureChannelMemory(channelId);
    const existing = mem.trackedPublications.find((p) => p.publicationId === publicationId);
    if (existing) return existing;
    const item = {
      publicationId: String(publicationId),
      publishedAt: publishedAt || new Date(now()).toISOString(),
      platforms: Array.isArray(platforms) ? [...platforms] : [],
      evaluatedWindows: []
    };
    mem.trackedPublications.unshift(item);
    if (mem.trackedPublications.length > 100) mem.trackedPublications.length = 100;
    mem.updatedAt = new Date(now()).toISOString();
    saveMemoryStore();
    return item;
  }

  function getDuePostPublicationEvaluations(channelId) {
    const mem = ensureChannelMemory(channelId);
    const ts = now();
    const due = [];
    for (const pub of mem.trackedPublications) {
      const pubMs = Date.parse(pub.publishedAt);
      if (!Number.isFinite(pubMs)) continue;
      const elapsedHours = (ts - pubMs) / (60 * 60 * 1000);
      for (const winHours of EVALUATION_WINDOWS_HOURS) {
        const label = winHours === 168 ? '7d' : `${winHours}h`;
        if (elapsedHours >= winHours && !pub.evaluatedWindows.includes(label)) {
          due.push({ publicationId: pub.publicationId, window: label, elapsedHours: Math.round(elapsedHours), platforms: pub.platforms });
        }
      }
    }
    return due;
  }

  function markPublicationEvaluated({ channelId, publicationId, window, contributor = 'orchestrator', summary = '', evidence = null } = {}) {
    const mem = ensureChannelMemory(channelId);
    const pub = mem.trackedPublications.find((p) => p.publicationId === publicationId);
    if (pub && !pub.evaluatedWindows.includes(window)) {
      pub.evaluatedWindows.push(window);
    }
    if (summary) {
      recordLearning({
        channelId,
        contributor,
        bucket: 'historicalPerformance',
        summary: `[Evaluación ${window} · ${publicationId}] ${summary}`,
        evidence
      });
    } else {
      saveMemoryStore();
    }
    return pub || null;
  }

  function getChannelMemoryPromptContext(channelId) {
    const mem = ensureChannelMemory(channelId);
    return {
      channelId: mem.channelId,
      successfulPatterns: mem.successfulPatterns.slice(0, 5).map((x) => x.summary),
      negativePatterns: mem.negativePatterns.slice(0, 5).map((x) => x.summary),
      confirmedImprovements: mem.confirmedImprovements.slice(0, 5).map((x) => x.summary),
      recentRecommendations: mem.recommendations.slice(0, 5).map((x) => x.summary),
      dueEvaluations: getDuePostPublicationEvaluations(channelId).slice(0, 5)
    };
  }

  function getChannelMemory(channelId) {
    const mem = ensureChannelMemory(channelId);
    return {
      ...structuredClone(mem),
      dueEvaluations: getDuePostPublicationEvaluations(channelId),
      evaluationWindows: ['24h', '72h', '7d'],
      zeroMediaStorage: true
    };
  }

  function getOrchestratorStatus(channelId = null) {
    const availability = assessAvailability({ allowAssistedMuse: true });
    return {
      brainName: 'Orquestador Colectivo MR AUTOPOST CLOUD',
      providerIndependent: true,
      singlePointOfFailureEliminated: true,
      preferredCoordinator: 'gemini',
      activeCoordinator: availability.coordinator,
      healthMode: availability.healthMode,
      availableProviders: availability.available,
      automaticProviders: availability.automaticAvailable,
      unavailableProviders: availability.unavailable,
      limitations: availability.limitations,
      providers: availability.details,
      rolePreferences: ROLE_PREFERENCES,
      globalResearchScope: GLOBAL_RESEARCH_SCOPE,
      evaluationWindows: ['24h', '72h', '7d'],
      ...(channelId ? { channelMemorySummary: getChannelMemoryPromptContext(channelId) } : {}),
      checkedAt: availability.checkedAt
    };
  }

  /**
   * Real Collective & Resilient Channel Brain Analysis ("ANALIZAR CON EL CEREBRO IA").
   * - Executes REAL queries via authorized local AI integrations in strict priority order:
   *   Gemini -> Muse AI -> GPT -> Claude.
   * - NEVER substitutes an AI with predefined/canned responses.
   * - NEVER confuses provider availability with real execution.
   * - Automatically fails over to the next available AI on disconnect, error, timeout, quota, or lost session.
   * - Adapts cleanly across 4, 3, 2, 1 (degraded_single_ai), or 0 (paused_no_agents, resumable) AIs.
   * - Strictly isolated per channelId (zero cross-channel mixing, zero media storage).
   */
  async function analyzeChannelWithBrain({
    channelId,
    brand = null,
    accounts = [],
    publications = [],
    batches = [],
    youtubeResearch = null,
    youtubeAnalytics = null,
    youtubeResearchError = null,
    primaryLanguage = null,
    targetLanguage = null,
    operatorTimezone = 'America/Lima',
    stageTimeoutMs = DEFAULT_BRAIN_STAGE_TIMEOUT_MS,
    forceRefresh = false,
    requireGeminiCoordinator = false,
    allowDegradedWithoutGemini = false,
    signal = null,
    museBrainRunner = null
  } = {}) {
    const ch = String(channelId || brand?.id || '').trim();
    if (!ch) {
      throw fail('BRAIN_ANALYSIS_CHANNEL_REQUIRED', 'Debes seleccionar un canal válido para ejecutar el análisis con el Cerebro IA.', 400);
    }
    const resolvedLanguage = normalizeBrainLanguage(targetLanguage || primaryLanguage || brand?.editorialLanguage || 'es');

    const mem = ensureChannelMemory(ch);
    const tsIso = new Date(now()).toISOString();
    const { dimensions, dataOriginLegend } = buildChannelBrainContext({
      channelId: ch,
      brand,
      accounts,
      publications,
      batches,
      youtubeResearch,
      youtubeAnalytics,
      youtubeResearchError,
      primaryLanguage,
      operatorTimezone
    });

    const dueEvaluations = getDuePostPublicationEvaluations(ch);

    // Determine real executable AIs (availability !== execution; assisted_web Muse cannot block an automatic Brain Analysis unless museBrainRunner is supplied)
    const statusSnap = agentManager.getStatus();
    const availableAtStart = [];
    const executableAtStart = [];
    const initialUnavailableReasons = {};

    for (const p of PRIORITY_ORDER) {
      const checkAll = isProviderAvailable(p, { allowAssistedMuse: true });
      const checkAuto = isProviderAvailable(p, { allowAssistedMuse: Boolean(p === 'muse' && typeof museBrainRunner === 'function') });
      if (checkAll.available) availableAtStart.push(p);
      if (checkAuto.available && typeof agentManager.executeProvider === 'function') {
        executableAtStart.push(p);
      } else {
        initialUnavailableReasons[p] = checkAuto.reason || checkAll.reason || 'AGENT_DISCONNECTED';
      }
    }

    if (executableAtStart.length === 0 || (requireGeminiCoordinator && !allowDegradedWithoutGemini && !executableAtStart.includes('gemini'))) {
      const geminiRequired = executableAtStart.length > 0 && requireGeminiCoordinator && !allowDegradedWithoutGemini && !executableAtStart.includes('gemini');
      return {
        ok: false,
        status: geminiRequired ? 'paused_gemini_required' : 'paused_no_agents',
        code: geminiRequired ? 'GEMINI_COORDINATOR_REQUIRED' : 'NO_AI_AVAILABLE',
        resumable: true,
        reusedFromCache: false,
        channelId: ch,
        brandName: brand?.name || ch,
        targetLanguage: resolvedLanguage,
        analyzedAt: tsIso,
        independentOfVideoUpload: true,
        isolatedChannelGuard: true,
        zeroMediaStorage: true,
        message: geminiRequired
          ? 'Pausa recuperable: Gemini (cerebro principal) no está disponible. Reintenta con Gemini o autoriza contingencia sin Gemini.'
          : 'Ninguna inteligencia artificial ejecutable está disponible en este momento (Gemini, Muse AI, GPT, Claude). Conecta o verifica al menos una IA y reanuda el análisis; no se inventan resultados ni se usan respuestas predefinidas.',
        orchestrator: {
          priorityOrder: PRIORITY_ORDER,
          preferredCoordinator: 'gemini',
          activeCoordinator: null,
          coordinatorSubstituted: false,
          healthMode: geminiRequired ? 'paused_gemini_required' : 'paused_no_agents',
          availableAtStart,
          executedProviders: [],
          unavailableReasons: initialUnavailableReasons,
          limitations: [geminiRequired ? 'Gemini no está disponible como coordinador obligatorio.' : 'Ninguna IA disponible para ejecutar consultas reales. Puedes reanudar cuando reconectes al menos una IA.']
        },
        dataOriginLegend,
        dimensions,
        executionReport: {
          availableAtStart,
          executableAtStart: [],
          executedProviders: [],
          failedProviders: Object.entries(initialUnavailableReasons).map(([provider, code]) => ({ provider, code, message: `No disponible (${code}).` })),
          substitutions: [],
          stageTrace: [],
          proposalComparison: [],
          consolidatedDecision: null,
          availabilityEqualsExecution: false
        },
        recommendations: [],
        dueEvaluations,
        memoryStats: {
          channelId: ch,
          lastDailyAnalysisAt: mem.lastDailyAnalysisAt,
          successfulPatterns: mem.successfulPatterns.length,
          negativePatterns: mem.negativePatterns.length,
          recommendationsStored: mem.recommendations.length,
          appliedStrategies: mem.appliedStrategies.length,
          trackedPublications: mem.trackedPublications.length
        }
      };
    }

    // Check short-TTL cache to avoid repeating identical queries unnecessarily
    const cacheKey = stableEntryHash({
      channelId: ch,
      targetLanguage: resolvedLanguage,
      dimensions,
      executableAtStart
    });
    if (!forceRefresh) {
      const cached = brainAnalysisCache.get(cacheKey);
      if (cached && cached.expiresAtMs > now()) {
        return {
          ...structuredClone(cached.result),
          reusedFromCache: true
        };
      }
    }

    const channelMemContext = getChannelMemoryPromptContext(ch);
    const failedProviders = [];
    const failedProviderSet = new Set();
    const stageTrace = [];
    const substitutions = [];
    const completedProposals = []; // { stage, roleLabel, executedBy, substituted, model, durationMs, proposal }

    async function invokeRealProvider(provider, { stage, prompt, systemInstructions }) {
      const startedMs = now();
      const snap = statusSnap.agents?.[provider];
      const runFn = async (stageSignal) => {
        if (provider === 'muse' && typeof museBrainRunner === 'function' && snap?.executionMode === 'assisted_web') {
          return museBrainRunner({ channelId: ch, stage, prompt, systemInstructions, signal: stageSignal, timeoutMs: stageTimeoutMs });
        }
        return agentManager.executeProvider(provider, {
          confirmed: true,
          prompt,
          systemInstructions,
          model: snap?.selectedModel ?? null,
          timeoutMs: stageTimeoutMs,
          signal: stageSignal,
          pieceLabel: `BrainAnalysis:${brand?.name || ch}:${stage}`,
          networks: ['facebook', 'instagram', 'youtube', 'tiktok']
        });
      };

      const res = await withBrainStageDeadline(runFn, {
        signal,
        timeoutMs: stageTimeoutMs,
        label: provider.toUpperCase()
      });
      const parsed = extractJsonFromAiText(res?.text);
      const validation = validateBrainStageProposal(parsed);
      if (!validation.valid) {
        throw fail('INVALID_AGENT_JSON', validation.reason, 502);
      }
      const durationMs = Number.isFinite(res?.latencyMs) ? res.latencyMs : Math.max(0, now() - startedMs);
      return {
        model: res?.model || snap?.selectedModel || provider,
        tokensUsed: res?.tokensUsed ?? null,
        durationMs,
        proposal: validation.proposal
      };
    }

    function buildBrainPrompt({ stage, assignedProvider, coveringRoles = [stage], priorProposals = [] }) {
      const isMultiRole = coveringRoles.length > 1;
      const mandateText = isMultiRole
        ? `Modo degradado / consolidado: asumes temporalmente las funciones de ${coveringRoles.map((r) => `${r.toUpperCase()} (${ROLE_PREFERENCES[r].label})`).join(' + ')}.`
        : BRAIN_STAGE_MANDATES[stage];
      const subText = assignedProvider !== stage && !isMultiRole
        ? `Sustitución resiliente: actúas como ${assignedProvider.toUpperCase()} cubriendo la función de ${stage.toUpperCase()} porque ${stage.toUpperCase()} no está disponible o falló.`
        : '';

      const systemInstructions = [
        'Eres parte del Cerebro IA colectivo y resiliente de MR AUTOPOST CLOUD (orden de prioridad: Gemini → Muse AI → GPT → Claude).',
        BRAIN_LANGUAGE_DIRECTIVES[resolvedLanguage],
        mandateText,
        subText,
        'REGLAS ESTRICTAS:',
        '1. Analiza exclusivamente el canal indicado. Nunca mezcles datos de otros canales.',
        '2. Diferencia siempre métricas reales, señales públicas, estimaciones y datos N/D. PROHIBIDO inventar métricas, retención, seguidores o tendencias inexistentes.',
        '3. Si existen propuestas previas de otras IA en sharedPriorProposals, DEBES evaluarlas explícitamente en evaluationOfPrevious, comparar alternativas y mejorar/complementar sin repetir lo mismo.',
        '4. No ejecutes herramientas externas ni comandos.',
        '5. Responde ÚNICAMENTE con un objeto JSON válido con la estructura exacta solicitada.'
      ].filter(Boolean).join('\n');

      const prompt = JSON.stringify({
        task: 'collective_channel_brain_analysis',
        targetLanguage: resolvedLanguage,
        channelId: ch,
        brandName: brand?.name || ch,
        stage,
        executedBy: assignedProvider,
        coveringRoles,
        verifiedDimensions: dimensions,
        isolatedChannelMemory: channelMemContext,
        sharedPriorProposals: summarizePriorProposalsCompact(priorProposals),
        requiredJsonSchema: {
          summary: 'string (resumen analítico claro y verificable, máx 600 chars)',
          keyFindings: ['string (hallazgos observables diferenciando métricas reales de N/D)'],
          recommendations: [
            {
              category: 'estrategia | creatividad | seo | horarios | retencion | formatos | calidad',
              text: 'string (recomendación concreta para este canal)',
              rationale: 'string (por qué aporta valor según evidencia real)',
              basedOn: 'real_metric | public_signal | channel_memory | editorial_hypothesis'
            }
          ],
          evaluationOfPrevious: 'string o null (evaluación crítica comparando propuestas previas si existen)',
          risksOrGaps: ['string (limitaciones reales de datos o riesgos editoriales)'],
          proposedActionPlan: ['string (pasos concretos ordenados para el canal)']
        }
      }, null, 2);

      return { systemInstructions, prompt };
    }

    function pickExecutableForBrainStage(stage, { triedInStage = [], lastExecutedProvider = null } = {}) {
      const spec = ROLE_PREFERENCES[stage];
      const exclude = new Set([...triedInStage, ...failedProviderSet]);
      const ordered = [spec.preferred, ...spec.fallbacks].filter((p) => !exclude.has(p));
      const allowMuseRunner = typeof museBrainRunner === 'function';

      const viable = ordered.filter((p) =>
        isProviderAvailable(p, { allowAssistedMuse: p === 'muse' && allowMuseRunner }).available
      );
      if (viable.length === 0) return null;

      // Prefer the native stage owner if viable; if substituting with >=2 viable AIs, prefer one different from immediately previous turn to maximize real cross-evaluation!
      if (viable[0] === spec.preferred) return viable[0];
      if (viable.length > 1 && lastExecutedProvider && viable[0] === lastExecutedProvider) {
        return viable[1];
      }
      return viable[0];
    }

    // Decide stage plan: if only 1 executable AI at start, run 1 consolidated degraded pass instead of 4 redundant calls to the same AI!
    const singleInitialMode = executableAtStart.length === 1;
    let activeCoordinator = null;

    if (singleInitialMode) {
      const solo = executableAtStart[0];
      const startedAtIso = new Date(now()).toISOString();
      const { systemInstructions, prompt } = buildBrainPrompt({
        stage: 'gemini',
        assignedProvider: solo,
        coveringRoles: [...PRIORITY_ORDER],
        priorProposals: []
      });
      try {
        const res = await invokeRealProvider(solo, { stage: 'consolidated_degraded', prompt, systemInstructions });
        recordProviderSuccess(solo);
        activeCoordinator = solo;
        completedProposals.push({
          stage: 'consolidated_degraded',
          roleLabel: 'Análisis integral degradado (1 IA cubriendo Estrategia + Creatividad + SEO + Revisión)',
          executedBy: solo,
          substituted: solo !== 'gemini',
          model: res.model,
          durationMs: res.durationMs,
          tokensUsed: res.tokensUsed,
          proposal: res.proposal
        });
        for (const role of PRIORITY_ORDER) {
          const isSub = role !== solo;
          const reason = isSub ? `${role.toUpperCase()} indisponible (${initialUnavailableReasons[role] || 'OFF'}); cubierto en modo degradado por ${solo.toUpperCase()}.` : null;
          if (isSub) {
            substitutions.push({ stage: role, preferred: role, executedBy: solo, reason });
          }
          stageTrace.push({
            stage: role,
            roleLabel: ROLE_PREFERENCES[role].label,
            status: 'done',
            executedBy: solo,
            substituted: isSub,
            substitutionReason: reason,
            model: res.model,
            durationMs: res.durationMs,
            tokensUsed: role === solo ? res.tokensUsed : { input: 0, output: 0, total: 0 },
            startedAt: startedAtIso,
            completedAt: new Date(now()).toISOString(),
            error: null
          });
        }
      } catch (err) {
        const code = err?.code || 'AGENT_EXECUTION_FAILED';
        const msg = err?.message || `Fallo ejecutando ${solo.toUpperCase()}.`;
        recordProviderFailure(solo, code, msg);
        failedProviderSet.add(solo);
        failedProviders.push({ provider: solo, stage: 'consolidated_degraded', code, message: msg });
        stageTrace.push({
          stage: solo,
          roleLabel: ROLE_PREFERENCES[solo].label,
          status: 'failed',
          executedBy: solo,
          substituted: false,
          substitutionReason: null,
          model: null,
          durationMs: null,
          error: { code, message: msg }
        });
      }
    } else {
      // Multi-AI collective execution in strict priority order: Gemini -> Muse AI -> GPT -> Claude
      for (const stage of PRIORITY_ORDER) {
        const triedInStage = [];
        let stageSucceeded = false;
        const lastExec = completedProposals.at(-1)?.executedBy ?? null;

        while (triedInStage.length < PRIORITY_ORDER.length) {
          const assigned = pickExecutableForBrainStage(stage, { triedInStage, lastExecutedProvider: lastExec });
          if (!assigned) break;
          triedInStage.push(assigned);

          // If only 1 provider remains alive and it already executed the immediately previous stage, avoid redundant self-calls once we have at least 1 real proposal,
          // UNLESS this is the final 'claude' consolidation stage and we have >1 proposals to synthesize.
          const remainingAlive = PRIORITY_ORDER.filter((p) =>
            !failedProviderSet.has(p) &&
            isProviderAvailable(p, { allowAssistedMuse: p === 'muse' && typeof museBrainRunner === 'function' }).available
          );
          if (remainingAlive.length === 1 && completedProposals.length >= 1 && completedProposals.every((cp) => cp.executedBy === assigned)) {
            const subReason = `${stage.toUpperCase()} indisponible; responsabilidad consolidada en modo degradado con ${assigned.toUpperCase()}.`;
            substitutions.push({ stage, preferred: stage, executedBy: assigned, reason: subReason });
            stageTrace.push({
              stage,
              roleLabel: ROLE_PREFERENCES[stage].label,
              status: 'done',
              executedBy: assigned,
              substituted: true,
              substitutionReason: subReason,
              model: completedProposals.at(-1).model,
              durationMs: 0,
              tokensUsed: { input: 0, output: 0, total: 0 },
              reusedSameProviderDegraded: true,
              error: null
            });
            stageSucceeded = true;
            break;
          }

          const startedAtIso = new Date(now()).toISOString();
          const { systemInstructions, prompt } = buildBrainPrompt({
            stage,
            assignedProvider: assigned,
            coveringRoles: [stage],
            priorProposals: completedProposals
          });

          try {
            const res = await invokeRealProvider(assigned, { stage, prompt, systemInstructions });
            recordProviderSuccess(assigned);
            if (!activeCoordinator) activeCoordinator = assigned;
            const substituted = assigned !== stage;
            const reason = substituted
              ? `${stage.toUpperCase()} indisponible (${initialUnavailableReasons[stage] || failedProviders.find((f) => f.provider === stage)?.code || 'UNAVAILABLE'}); asumido automáticamente por ${assigned.toUpperCase()}.`
              : null;
            if (substituted) {
              substitutions.push({ stage, preferred: stage, executedBy: assigned, reason });
            }
            completedProposals.push({
              stage,
              roleLabel: ROLE_PREFERENCES[stage].label,
              executedBy: assigned,
              substituted,
              substitutionReason: reason,
              model: res.model,
              durationMs: res.durationMs,
              tokensUsed: res.tokensUsed,
              proposal: res.proposal
            });
            stageTrace.push({
              stage,
              roleLabel: ROLE_PREFERENCES[stage].label,
              status: 'done',
              executedBy: assigned,
              substituted,
              substitutionReason: reason,
              model: res.model,
              durationMs: res.durationMs,
              tokensUsed: res.tokensUsed,
              startedAt: startedAtIso,
              completedAt: new Date(now()).toISOString(),
              error: null
            });
            stageSucceeded = true;
            break;
          } catch (err) {
            if (signal?.aborted || err?.code === 'AGENT_CANCELLED') {
              throw err;
            }
            const code = err?.code || 'AGENT_EXECUTION_FAILED';
            const msg = err?.message || `Error ejecutando ${assigned.toUpperCase()}.`;
            recordProviderFailure(assigned, code, msg);
            failedProviderSet.add(assigned);
            failedProviders.push({ provider: assigned, stage, code, message: msg });
            // Automatically continue loop to next available AI in priority order!
          }
        }

        if (!stageSucceeded) {
          stageTrace.push({
            stage,
            roleLabel: ROLE_PREFERENCES[stage].label,
            status: 'failed',
            executedBy: null,
            substituted: false,
            substitutionReason: null,
            model: null,
            durationMs: null,
            error: { code: 'NO_AI_AVAILABLE', message: `Ninguna IA disponible pudo completar la etapa ${stage.toUpperCase()}.` }
          });
        }
      }
    }

    // If ZERO real AI stages succeeded -> NEVER invent results!
    if (completedProposals.length === 0) {
      return {
        ok: false,
        status: 'paused_no_agents',
        code: 'NO_AI_AVAILABLE',
        resumable: true,
        reusedFromCache: false,
        channelId: ch,
        brandName: brand?.name || ch,
        analyzedAt: tsIso,
        independentOfVideoUpload: true,
        isolatedChannelGuard: true,
        zeroMediaStorage: true,
        message: 'Todas las inteligencias artificiales disponibles fallaron o perdieron sesión durante el análisis. No se inventaron resultados; revisa tus conexiones y reanuda.',
        orchestrator: {
          priorityOrder: PRIORITY_ORDER,
          preferredCoordinator: 'gemini',
          activeCoordinator: null,
          coordinatorSubstituted: false,
          healthMode: 'paused_no_agents',
          availableAtStart,
          executedProviders: [],
          unavailableReasons: initialUnavailableReasons,
          limitations: ['Todas las consultas reales a las IA fallaron. Puedes reanudar posteriormente sin pérdida de datos.']
        },
        dataOriginLegend,
        dimensions,
        executionReport: {
          availableAtStart,
          executableAtStart,
          executedProviders: [],
          failedProviders,
          substitutions,
          stageTrace,
          proposalComparison: [],
          consolidatedDecision: null,
          availabilityEqualsExecution: false
        },
        recommendations: [],
        dueEvaluations,
        memoryStats: {
          channelId: ch,
          lastDailyAnalysisAt: mem.lastDailyAnalysisAt,
          successfulPatterns: mem.successfulPatterns.length,
          negativePatterns: mem.negativePatterns.length,
          recommendationsStored: mem.recommendations.length,
          appliedStrategies: mem.appliedStrategies.length,
          trackedPublications: mem.trackedPublications.length
        }
      };
    }

    // Consolidate real multi-AI outputs
    const executedProviders = [...new Set(completedProposals.map((p) => p.executedBy))];
    const healthMode = executedProviders.length === 4
      ? 'full_collective'
      : executedProviders.length >= 2
        ? 'resilient_partial'
        : 'degraded_single_ai';
    const coordinatorSubstituted = activeCoordinator !== 'gemini';

    const limitations = [];
    if (healthMode === 'degraded_single_ai') {
      limitations.push(`Modo degradado: solo ${executedProviders[0].toUpperCase()} ejecutó análisis real. No hubo contraste independiente multi-IA.`);
    } else if (healthMode === 'resilient_partial') {
      const missingExec = PRIORITY_ORDER.filter((p) => !executedProviders.includes(p));
      limitations.push(`Modo colectivo resiliente (${executedProviders.length}/4 IA ejecutadas: ${executedProviders.map((x) => x.toUpperCase()).join(', ')}). Sustituidas: ${missingExec.map((x) => x.toUpperCase()).join(', ')}.`);
    }
    if (coordinatorSubstituted) {
      limitations.push(`Gemini no estuvo disponible como coordinador; ${activeCoordinator.toUpperCase()} asumió temporalmente la coordinación.`);
    }

    const finalStage = completedProposals.at(-1);
    const proposalComparison = completedProposals.map((cp) => ({
      stage: cp.stage,
      roleLabel: cp.roleLabel,
      executedBy: cp.executedBy,
      substituted: cp.substituted,
      substitutionReason: cp.substitutionReason ?? null,
      model: cp.model,
      durationMs: cp.durationMs,
      summary: cp.proposal.summary,
      keyFindings: cp.proposal.keyFindings,
      evaluationOfPrevious: cp.proposal.evaluationOfPrevious,
      recommendationsCount: cp.proposal.recommendations.length
    }));

    // Deduplicated consolidated recommendations anchored in final reviewing AI + unique insights from other real AIs
    const seenRecs = new Set();
    const consolidatedRecs = [];
    for (const cp of [finalStage, ...completedProposals.slice(0, -1)]) {
      for (const r of cp.proposal.recommendations) {
        const key = r.text.toLowerCase();
        if (seenRecs.has(key)) continue;
        seenRecs.add(key);
        consolidatedRecs.push({
          ...r,
          proposedBy: cp.executedBy,
          stage: cp.stage
        });
      }
    }

    const consolidatedDecision = {
      consolidatedBy: finalStage.executedBy,
      consolidatedStage: finalStage.stage,
      model: finalStage.model,
      summary: finalStage.proposal.summary,
      evaluationOfPrevious: finalStage.proposal.evaluationOfPrevious,
      keyFindings: finalStage.proposal.keyFindings,
      risksOrGaps: [...new Set(completedProposals.flatMap((cp) => cp.proposal.risksOrGaps))].slice(0, 8),
      proposedActionPlan: finalStage.proposal.proposedActionPlan.length
        ? finalStage.proposal.proposedActionPlan
        : completedProposals.flatMap((cp) => cp.proposal.proposedActionPlan).slice(0, 6),
      participatingProviders: executedProviders,
      recommendations: consolidatedRecs.slice(0, 10)
    };

    // Persist real consolidated learnings strictly to this channel's isolated memory
    mem.lastDailyAnalysisAt = tsIso;
    mem.updatedAt = tsIso;
    recordLearning({
      channelId: ch,
      contributor: consolidatedDecision.consolidatedBy,
      bucket: 'recommendations',
      summary: `[Cerebro IA · ${executedProviders.map((x) => x.toUpperCase()).join('→')}] ${consolidatedDecision.summary}`,
      evidence: `Ejecutadas: ${executedProviders.join(', ')}; modo=${healthMode}; sustituciones=${substitutions.length}.`
    });

    const result = {
      ok: true,
      status: 'completed',
      resumable: false,
      reusedFromCache: false,
      channelId: ch,
      brandName: brand?.name || ch,
      targetLanguage: resolvedLanguage,
      analyzedAt: tsIso,
      independentOfVideoUpload: true,
      isolatedChannelGuard: true,
      zeroMediaStorage: true,
      orchestrator: {
        priorityOrder: PRIORITY_ORDER,
        preferredCoordinator: 'gemini',
        activeCoordinator,
        coordinatorSubstituted,
        healthMode,
        availableAtStart,
        executedProviders,
        unavailableReasons: initialUnavailableReasons,
        limitations
      },
      dataOriginLegend,
      dimensions,
      executionReport: {
        availableAtStart,
        executableAtStart,
        executedProviders,
        failedProviders,
        substitutions,
        stageTrace,
        proposalComparison,
        consolidatedDecision,
        timings: {
          totalDurationMs: completedProposals.reduce((sum, cp) => sum + (Number(cp.durationMs) || 0), 0),
          stages: Object.fromEntries(completedProposals.map((cp) => [cp.stage, cp.durationMs ?? 0]))
        },
        availabilityEqualsExecution: false
      },
      recommendations: consolidatedDecision.recommendations,
      dueEvaluations,
      memoryStats: {
        channelId: ch,
        lastDailyAnalysisAt: mem.lastDailyAnalysisAt,
        successfulPatterns: mem.successfulPatterns.length,
        negativePatterns: mem.negativePatterns.length,
        recommendationsStored: mem.recommendations.length,
        appliedStrategies: mem.appliedStrategies.length,
        trackedPublications: mem.trackedPublications.length
      }
    };

    brainAnalysisCache.set(cacheKey, {
      expiresAtMs: now() + BRAIN_CACHE_TTL_MS,
      result: structuredClone(result)
    });
    if (brainAnalysisCache.size > 30) {
      const oldest = brainAnalysisCache.keys().next().value;
      brainAnalysisCache.delete(oldest);
    }

    return result;
  }

  // --- Persistent Asynchronous Strategic Brain Jobs (integrated with Muse MCP + Cloudflare on-demand) ---

  function buildChannelBrainContext({
    channelId,
    brand = null,
    accounts = [],
    publications = [],
    batches = [],
    youtubeResearch = null,
    youtubeAnalytics = null,
    youtubeResearchError = null,
    primaryLanguage = null,
    operatorTimezone = 'America/Lima'
  }) {
    const ch = String(channelId || brand?.id || '').trim();
    const safeAccounts = (Array.isArray(accounts) ? accounts : []).filter((a) => !a?.channelId || a.channelId === ch);
    const safePubs = (Array.isArray(publications) ? publications : []).filter((p) => !p?.channelId || p.channelId === ch);
    const safeBatches = (Array.isArray(batches) ? batches : []).filter((b) => b?.channelId === ch);

    const byPlatform = {};
    let totalFollowers = 0; let hasFollowers = false;
    let totalViews = 0; let hasViews = false;
    let totalPosts = 0; let hasPosts = false;

    for (const acc of safeAccounts) {
      const plat = String(acc.platform || 'unknown');
      const connected = acc.power === 'ON';
      const followers = Number.isFinite(acc.followers) ? acc.followers : null;
      const views = Number.isFinite(acc.views) ? acc.views : null;
      const posts = Number.isFinite(acc.posts) ? acc.posts : null;
      if (followers !== null) { totalFollowers += followers; hasFollowers = true; }
      if (views !== null) { totalViews += views; hasViews = true; }
      if (posts !== null) { totalPosts += posts; hasPosts = true; }
      const metricOrigin = connected ? 'real_metric' : 'disconnected_account';
      byPlatform[plat] = {
        accountName: acc.name || acc.remoteId || plat,
        connected,
        state: connected ? 'connected' : 'disconnected',
        followers: followers !== null ? { value: followers, origin: metricOrigin } : { value: 'N/D', origin: 'unavailable' },
        views: views !== null ? { value: views, origin: metricOrigin } : { value: 'N/D', origin: 'unavailable' },
        posts: posts !== null ? { value: posts, origin: metricOrigin } : { value: 'N/D', origin: 'unavailable' },
        growth: acc.growth && Number.isFinite(acc.growth.delta)
          ? { delta: acc.growth.delta, percent: acc.growth.percent ?? null, since: acc.growth.since ?? null, until: acc.growth.until ?? null, origin: metricOrigin }
          : { value: 'N/D', origin: 'unavailable' },
        lastSyncedAt: acc.lastSyncedAt ?? null
      };
    }

    const confirmedPubs = safePubs.filter((p) => p.state === 'published_confirmed' || p.state === 'remote_scheduled');
    const formatCounts = {};
    const hourCounts = {};
    const observedTitles = [];
    const observedDescriptions = [];
    const observedDurations = [];

    for (const pub of confirmedPubs) {
      const fmt = pub.format || pub.kind || 'desconocido';
      formatCounts[fmt] = (formatCounts[fmt] || 0) + 1;
      const dt = pub.publishedAt || pub.scheduledFor || pub.createdAt;
      if (dt) {
        const ms = Date.parse(dt);
        if (Number.isFinite(ms)) {
          const hour = new Intl.DateTimeFormat('en-GB', { timeZone: operatorTimezone, hour: '2-digit', hour12: false }).format(ms);
          hourCounts[hour] = (hourCounts[hour] || 0) + 1;
        }
      }
      if (typeof pub.title === 'string' && pub.title.trim()) observedTitles.push(pub.title.trim());
      if (typeof pub.description === 'string' && pub.description.trim()) observedDescriptions.push(pub.description.trim().slice(0, 140));
      if (Number.isFinite(pub.durationSec)) observedDurations.push(pub.durationSec);
    }

    const ytUploads = Array.isArray(youtubeAnalytics?.recentUploads) ? youtubeAnalytics.recentUploads : [];
    for (const up of ytUploads) {
      const dt = up?.publishedAt;
      if (dt) {
        const ms = Date.parse(dt);
        if (Number.isFinite(ms)) {
          const hour = new Intl.DateTimeFormat('en-GB', { timeZone: operatorTimezone, hour: '2-digit', hour12: false }).format(ms);
          hourCounts[hour] = (hourCounts[hour] || 0) + 1;
        }
      }
      if (typeof up?.title === 'string' && up.title.trim()) observedTitles.push(up.title.trim());
      const dur = parseIsoDurationSec(up?.duration);
      if (Number.isFinite(dur)) observedDurations.push(dur);
      formatCounts[dur && dur <= 65 ? 'youtube_shorts' : 'youtube_video'] = (formatCounts[dur && dur <= 65 ? 'youtube_shorts' : 'youtube_video'] || 0) + 1;
    }

    for (const b of safeBatches) {
      for (const piece of b.pieces || []) {
        const fmt = piece.format || 'reel';
        formatCounts[fmt] = (formatCounts[fmt] || 0) + 1;
        for (const c of piece.copies || []) {
          if (c.title) observedTitles.push(c.title);
          if (c.description) observedDescriptions.push(c.description.slice(0, 140));
        }
      }
    }

    const ytRefs = Array.isArray(youtubeResearch?.results) ? youtubeResearch.results : [];
    for (const r of ytRefs) {
      const dur = parseIsoDurationSec(r?.duration);
      if (Number.isFinite(dur) && observedDurations.length < 10) observedDurations.push(dur);
    }

    const hasRealPubOrUpload = confirmedPubs.length > 0 || ytUploads.length > 0;
    const topFormats = Object.entries(formatCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([format, count]) => ({ format, count, origin: hasRealPubOrUpload ? 'real_metric' : 'estimate' }));
    const observedHours = Object.entries(hourCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([hour, count]) => ({ hour: `${hour}:00 (${operatorTimezone})`, samples: count, origin: (confirmedPubs.length + ytUploads.length) >= 3 ? 'real_metric' : 'estimate' }));

    const competitors = [...new Set(ytRefs.map((r) => r.channelTitle).filter(Boolean))].slice(0, 8);
    const relevantTopics = [...new Set(ytRefs.map((r) => r.title).filter(Boolean))].slice(0, 8);
    const refLikes = ytRefs.map((r) => r.likes).filter((n) => Number.isFinite(n));
    const refComments = ytRefs.map((r) => r.comments).filter((n) => Number.isFinite(n));
    const avgDurAnalytic = Number.isFinite(youtubeAnalytics?.avgViewDurationSec) ? youtubeAnalytics.avgViewDurationSec : null;
    const watchedMinsAnalytic = Number.isFinite(youtubeAnalytics?.estimatedMinutesWatched) ? youtubeAnalytics.estimatedMinutesWatched : null;

    const dimensions = {
      historicalPerformance: {
        origin: (hasFollowers || hasViews || hasPosts) ? (Object.values(byPlatform).some((p) => p.connected) ? 'real_metric' : 'disconnected_account') : 'unavailable',
        followers: hasFollowers ? totalFollowers : 'N/D',
        views: hasViews ? totalViews : 'N/D',
        posts: hasPosts ? totalPosts : 'N/D',
        byPlatform
      },
      bestHours: observedHours.length > 0
        ? { origin: (confirmedPubs.length + ytUploads.length) >= 3 ? 'real_metric' : 'estimate', timezone: operatorTimezone, windows: observedHours }
        : { origin: 'unavailable', timezone: operatorTimezone, windows: [], note: 'N/D — se requieren publicaciones confirmadas o subidas recientes con resultados.' },
      platformTrends: ytRefs.length > 0
        ? { origin: 'public_signal', count: ytRefs.length, query: youtubeResearch?.query ?? null, references: ytRefs.slice(0, 6).map((r) => ({ title: r.title, channelTitle: r.channelTitle ?? null, views: r.views ?? null, likes: r.likes ?? null })) }
        : { origin: 'unavailable', count: 0, references: [], error: youtubeResearchError || null, note: youtubeResearchError ? `No disponible (${youtubeResearchError}).` : 'N/D — requiere consulta oficial de YouTube o señales públicas registradas.' },
      topFormats: topFormats.length > 0
        ? { origin: hasRealPubOrUpload ? 'real_metric' : 'estimate', formats: topFormats }
        : { origin: 'unavailable', formats: [], note: 'N/D — sin formatos publicados o procesados aún en este canal.' },
      relevantTopics: relevantTopics.length > 0
        ? { origin: 'public_signal', topics: relevantTopics }
        : { origin: 'unavailable', topics: [], note: 'N/D' },
      competitors: competitors.length > 0
        ? { origin: 'public_signal', channels: competitors }
        : { origin: 'unavailable', channels: [], note: youtubeResearchError ? `N/D (${youtubeResearchError}).` : 'N/D — sin métricas privadas ni competidores verificados.' },
      language: primaryLanguage
        ? { origin: 'real_metric', value: primaryLanguage }
        : { origin: 'estimate', value: 'es / en (configuración editorial del canal)' },
      countryAndAudience: youtubeAnalytics?.country
        ? { origin: 'real_metric', value: youtubeAnalytics.country }
        : { origin: 'unavailable', value: 'N/D', note: 'Sin instantánea demográfica oficial expuesta por la conexión actual.' },
      duration: observedDurations.length > 0
        ? { origin: hasRealPubOrUpload ? 'real_metric' : 'public_signal', avgSeconds: Math.round(observedDurations.reduce((a, b) => a + b, 0) / observedDurations.length), samples: observedDurations.length }
        : { origin: 'unavailable', avgSeconds: 'N/D', samples: 0 },
      titles: observedTitles.length > 0
        ? { origin: hasRealPubOrUpload ? 'real_metric' : 'estimate', samples: [...new Set(observedTitles)].slice(0, 6) }
        : { origin: 'unavailable', samples: [] },
      descriptions: observedDescriptions.length > 0
        ? { origin: confirmedPubs.length > 0 ? 'real_metric' : 'estimate', samples: observedDescriptions.slice(0, 4) }
        : { origin: 'unavailable', samples: [] },
      retention: avgDurAnalytic !== null
        ? { origin: 'real_metric', avgViewDurationSec: avgDurAnalytic, estimatedMinutesWatched: watchedMinsAnalytic }
        : { origin: 'unavailable', value: 'N/D', note: 'Requiere datos de YouTube Analytics del canal (yt-analytics.readonly).' },
      interactions: (refLikes.length > 0 || refComments.length > 0)
        ? {
            origin: 'public_signal',
            referenceLikesTotal: refLikes.reduce((a, b) => a + b, 0),
            referenceCommentsTotal: refComments.reduce((a, b) => a + b, 0),
            samples: Math.max(refLikes.length, refComments.length)
          }
        : { origin: 'unavailable', value: 'N/D', note: 'Requiere métricas oficiales de interacciones por publicación.' },
      followers: hasFollowers ? { origin: Object.values(byPlatform).some((p) => p.connected) ? 'real_metric' : 'disconnected_account', value: totalFollowers } : { origin: 'unavailable', value: 'N/D' },
      views: hasViews ? { origin: Object.values(byPlatform).some((p) => p.connected) ? 'real_metric' : 'disconnected_account', value: totalViews } : { origin: 'unavailable', value: 'N/D' },
      previousPublicationResults: {
        origin: hasRealPubOrUpload ? 'real_metric' : 'unavailable',
        confirmedCount: confirmedPubs.length + ytUploads.length,
        recent: [
          ...confirmedPubs.slice(-4).map((p) => ({
            id: p.id || p.jobId || null,
            platform: p.platform || null,
            state: p.state || null,
            publishedAt: p.publishedAt || p.scheduledFor || null
          })),
          ...ytUploads.slice(0, 3).map((u) => ({
            id: u.videoId || null,
            platform: 'youtube',
            state: 'published_channel_history',
            publishedAt: u.publishedAt || null
          }))
        ].slice(-5)
      }
    };

    const dataOriginLegend = {
      real_metric: 'Dato oficial verificado de la plataforma o historial confirmado del canal.',
      disconnected_account: 'Instantánea histórica previa de una cuenta actualmente desconectada.',
      public_signal: 'Referencia pública observable (YouTube Data API oficial).',
      estimate: 'Estimación preliminar basada en muestras limitadas o lotes preparados.',
      recommendation: 'Propuesta real generada por las inteligencias artificiales participantes.',
      unavailable: 'Información no disponible (N/D) por permisos, API o falta de historial.'
    };

    return { ch, brandName: brand?.name || ch, dimensions, dataOriginLegend };
  }

  function buildJobStagePrompt(job, stage, assignedProvider, coveringRoles = [stage]) {
    const isMultiRole = coveringRoles.length > 1;
    const mandateText = isMultiRole
      ? `Modo degradado / consolidado: asumes temporalmente las funciones de ${coveringRoles.map((r) => `${r.toUpperCase()} (${ROLE_PREFERENCES[r].label})`).join(' + ')}.`
      : BRAIN_STAGE_MANDATES[stage];
    const subText = assignedProvider !== stage && !isMultiRole
      ? `Sustitución resiliente: actúas como ${assignedProvider.toUpperCase()} cubriendo la función de ${stage.toUpperCase()} porque ${stage.toUpperCase()} no está disponible o falló.`
      : '';

    const jobLang = normalizeBrainLanguage(job.targetLanguage || 'es');
    const systemInstructions = [
      'Eres parte del Cerebro IA colectivo y resiliente de MR AUTOPOST CLOUD (orden de prioridad: Gemini → Muse AI → GPT → Claude).',
      BRAIN_LANGUAGE_DIRECTIVES[jobLang],
      mandateText,
      subText,
      'REGLAS ESTRICTAS:',
      '1. Analiza exclusivamente el canal indicado. Nunca mezcles datos de otros canales.',
      '2. Diferencia siempre métricas reales, señales públicas, estimaciones y datos N/D. PROHIBIDO inventar métricas, retención, seguidores o tendencias inexistentes.',
      '3. Si existen propuestas previas de otras IA en sharedPriorProposals, DEBES evaluarlas explícitamente en evaluationOfPrevious, comparar alternativas y mejorar/complementar sin repetir lo mismo.',
      '4. No ejecutes herramientas externas ni comandos.',
      '5. Responde ÚNICAMENTE con un objeto JSON válido con la estructura exacta solicitada.'
    ].filter(Boolean).join('\n');

    const prompt = JSON.stringify({
      task: 'collective_channel_brain_analysis',
      requestKind: 'strategic_brain_analysis',
      targetLanguage: jobLang,
      channelId: job.channelId,
      brandName: job.brandName,
      stage,
      executedBy: assignedProvider,
      coveringRoles,
      verifiedDimensions: job.dimensions,
      isolatedChannelMemory: getChannelMemoryPromptContext(job.channelId),
      sharedPriorProposals: summarizePriorProposalsCompact(job.completedProposals),
      requiredJsonSchema: {
        summary: 'string (resumen analítico claro y verificable, máx 600 chars)',
        keyFindings: ['string (hallazgos observables diferenciando métricas reales de N/D)'],
        recommendations: [
          {
            category: 'estrategia | creatividad | seo | horarios | retencion | formatos | calidad',
            text: 'string (recomendación concreta para este canal)',
            rationale: 'string (por qué aporta valor según evidencia real)',
            basedOn: 'real_metric | public_signal | channel_memory | editorial_hypothesis'
          }
        ],
        evaluationOfPrevious: 'string o null (evaluación crítica comparando propuestas previas si existen)',
        risksOrGaps: ['string (limitaciones reales de datos o riesgos editoriales)'],
        proposedActionPlan: ['string (pasos concretos ordenados para el canal)']
      }
    }, null, 2);

    return { systemInstructions, prompt };
  }

  function normalizeMuseBrainPayload(rawItem) {
    if (!rawItem || typeof rawItem !== 'object') {
      throw fail('INVALID_MUSE_BRAIN_JSON', 'El elemento devuelto por Muse para el Cerebro IA no es un objeto válido.', 400);
    }
    // 1. Native strategic format (summary + keyFindings/recommendations)
    if (typeof rawItem.summary === 'string' && rawItem.summary.trim()) {
      const check = validateBrainStageProposal(rawItem);
      if (check.valid) return check.proposal;
    }
    // 2. Standard MCP editorial_submit_result format (contentSummary + copies) -> convert faithfully without inventing metrics!
    const summary = sanitizeMemoryText(rawItem.contentSummary || rawItem.summary || '', 600);
    const copies = Array.isArray(rawItem.copies) ? rawItem.copies : [];
    if (!summary || copies.length === 0) {
      throw fail('INVALID_MUSE_BRAIN_JSON', 'Muse debe devolver summary/recommendations o contentSummary/copies válidos.', 400);
    }
    const recommendations = [];
    const keyFindings = [];
    const actionPlan = [];
    for (const c of copies) {
      if (!c || typeof c !== 'object') continue;
      const net = sanitizeMemoryText(c.network || 'canal', 20);
      const hook = sanitizeMemoryText(c.hook || '', 180);
      const strat = sanitizeMemoryText(c.strategy || '', 260);
      const rec = sanitizeMemoryText(c.recommendation || '', 260);
      if (hook) keyFindings.push(`[${net.toUpperCase()}] Gancho creativo: ${hook}`);
      if (rec || strat) {
        recommendations.push({
          category: 'creatividad',
          text: `[${net.toUpperCase()}] ${rec || strat}`,
          rationale: sanitizeMemoryText(c.justification || strat || 'Propuesta creativa de Muse AI.', 240),
          basedOn: 'editorial_hypothesis',
          origin: 'recommendation'
        });
      }
      if (c.cta) actionPlan.push(`[${net.toUpperCase()}] CTA sugerido: ${sanitizeMemoryText(c.cta, 140)}`);
    }
    if (recommendations.length === 0 && keyFindings.length === 0) {
      throw fail('INVALID_MUSE_BRAIN_JSON', 'La respuesta de Muse no contiene aportes creativos verificables.', 400);
    }
    return {
      summary,
      keyFindings: keyFindings.slice(0, 6),
      recommendations: recommendations.slice(0, 8),
      evaluationOfPrevious: rawItem.evaluationOfPrevious ? sanitizeMemoryText(rawItem.evaluationOfPrevious, 400) : null,
      risksOrGaps: Array.isArray(rawItem.risksOrGaps) ? rawItem.risksOrGaps.map((x) => sanitizeMemoryText(x, 220)).filter(Boolean).slice(0, 4) : [],
      proposedActionPlan: actionPlan.slice(0, 6)
    };
  }

  function finalizeBrainJobResult(job) {
    const ch = job.channelId;
    const mem = ensureChannelMemory(ch);
    const tsIso = new Date(now()).toISOString();
    const dueEvaluations = getDuePostPublicationEvaluations(ch);

    if (job.completedProposals.length === 0) {
      job.status = 'paused_no_agents';
      job.completedAt = null;
      job.updatedAt = tsIso;
      job.message = 'Ninguna inteligencia artificial ejecutable completó consultas reales. Conecta o verifica al menos una IA y reanuda.';
      job.analysis = {
        ok: false,
        status: 'paused_no_agents',
        code: 'NO_AI_AVAILABLE',
        resumable: true,
        reusedFromCache: false,
        jobId: job.jobId,
        requestKind: 'strategic_brain_analysis',
        channelId: ch,
        brandName: job.brandName,
        analyzedAt: tsIso,
        independentOfVideoUpload: true,
        isolatedChannelGuard: true,
        zeroMediaStorage: true,
        message: job.message,
        orchestrator: {
          priorityOrder: PRIORITY_ORDER,
          preferredCoordinator: 'gemini',
          activeCoordinator: null,
          coordinatorSubstituted: false,
          healthMode: 'paused_no_agents',
          availableAtStart: job.availableAtStart,
          executedProviders: [],
          unavailableReasons: job.initialUnavailableReasons,
          limitations: ['Ninguna IA disponible para ejecutar consultas reales. Puedes reanudar cuando reconectes al menos una IA.']
        },
        dataOriginLegend: job.dataOriginLegend,
        dimensions: job.dimensions,
        executionReport: {
          availableAtStart: job.availableAtStart,
          executableAtStart: job.executableAtStart,
          executedProviders: [],
          failedProviders: job.failedProviders.length
            ? job.failedProviders
            : Object.entries(job.initialUnavailableReasons).map(([provider, code]) => ({ provider, code, message: `No disponible (${code}).` })),
          substitutions: job.substitutions,
          stageTrace: PRIORITY_ORDER.map((st) => job.stages[st]),
          proposalComparison: [],
          consolidatedDecision: null,
          availabilityEqualsExecution: false
        },
        recommendations: [],
        dueEvaluations,
        memoryStats: {
          channelId: ch,
          lastDailyAnalysisAt: mem.lastDailyAnalysisAt,
          successfulPatterns: mem.successfulPatterns.length,
          negativePatterns: mem.negativePatterns.length,
          recommendationsStored: mem.recommendations.length,
          appliedStrategies: mem.appliedStrategies.length,
          trackedPublications: mem.trackedPublications.length
        }
      };
      saveBrainJobsStore();
      return job.analysis;
    }

    const executedProviders = [...new Set(job.completedProposals.map((p) => p.executedBy))];
    const healthMode = executedProviders.length === 4
      ? 'full_collective'
      : executedProviders.length >= 2
        ? 'resilient_partial'
        : 'degraded_single_ai';
    const activeCoordinator = job.completedProposals[0]?.executedBy || null;
    const coordinatorSubstituted = activeCoordinator !== 'gemini';
    const limitations = [];
    if (healthMode === 'degraded_single_ai') {
      limitations.push(`Modo degradado: solo ${executedProviders[0].toUpperCase()} ejecutó análisis real. No hubo contraste independiente multi-IA.`);
    } else if (healthMode === 'resilient_partial') {
      const missingExec = PRIORITY_ORDER.filter((p) => !executedProviders.includes(p));
      limitations.push(`Modo colectivo resiliente (${executedProviders.length}/4 IA ejecutadas: ${executedProviders.map((x) => x.toUpperCase()).join(', ')}). Sustituidas: ${missingExec.map((x) => x.toUpperCase()).join(', ')}.`);
    }
    if (coordinatorSubstituted && activeCoordinator) {
      limitations.push(`Gemini no estuvo disponible como coordinador; ${activeCoordinator.toUpperCase()} asumió temporalmente la coordinación.`);
    }

    const finalStage = job.completedProposals.at(-1);
    const proposalComparison = job.completedProposals.map((cp) => ({
      stage: cp.stage,
      roleLabel: cp.roleLabel,
      executedBy: cp.executedBy,
      substituted: Boolean(cp.substituted),
      substitutionReason: cp.substitutionReason ?? null,
      model: cp.model,
      durationMs: cp.durationMs,
      summary: cp.proposal.summary,
      keyFindings: cp.proposal.keyFindings,
      evaluationOfPrevious: cp.proposal.evaluationOfPrevious,
      recommendationsCount: cp.proposal.recommendations.length
    }));

    const seenRecs = new Set();
    const consolidatedRecs = [];
    for (const cp of [finalStage, ...job.completedProposals.slice(0, -1)]) {
      for (const r of cp.proposal.recommendations) {
        const key = r.text.toLowerCase();
        if (seenRecs.has(key)) continue;
        seenRecs.add(key);
        consolidatedRecs.push({ ...r, proposedBy: cp.executedBy, stage: cp.stage });
      }
    }

    const consolidatedDecision = {
      consolidatedBy: finalStage.executedBy,
      consolidatedStage: finalStage.stage,
      model: finalStage.model,
      summary: finalStage.proposal.summary,
      evaluationOfPrevious: finalStage.proposal.evaluationOfPrevious,
      keyFindings: finalStage.proposal.keyFindings,
      risksOrGaps: [...new Set(job.completedProposals.flatMap((cp) => cp.proposal.risksOrGaps))].slice(0, 8),
      proposedActionPlan: finalStage.proposal.proposedActionPlan.length
        ? finalStage.proposal.proposedActionPlan
        : job.completedProposals.flatMap((cp) => cp.proposal.proposedActionPlan).slice(0, 6),
      participatingProviders: executedProviders,
      recommendations: consolidatedRecs.slice(0, 10)
    };

    mem.lastDailyAnalysisAt = tsIso;
    mem.updatedAt = tsIso;
    recordLearning({
      channelId: ch,
      contributor: consolidatedDecision.consolidatedBy,
      bucket: 'recommendations',
      summary: `[Cerebro IA · ${executedProviders.map((x) => x.toUpperCase()).join('→')}] ${consolidatedDecision.summary}`,
      evidence: `Ejecutadas: ${executedProviders.join(', ')}; modo=${healthMode}; sustituciones=${job.substitutions.length}.`
    });

    const result = {
      ok: true,
      status: 'completed',
      resumable: false,
      reusedFromCache: false,
      jobId: job.jobId,
      requestKind: 'strategic_brain_analysis',
      channelId: ch,
      brandName: job.brandName,
      targetLanguage: normalizeBrainLanguage(job.targetLanguage || 'es'),
      analyzedAt: tsIso,
      independentOfVideoUpload: true,
      isolatedChannelGuard: true,
      zeroMediaStorage: true,
      orchestrator: {
        priorityOrder: PRIORITY_ORDER,
        preferredCoordinator: 'gemini',
        activeCoordinator,
        coordinatorSubstituted,
        healthMode,
        availableAtStart: job.availableAtStart,
        executedProviders,
        unavailableReasons: job.initialUnavailableReasons,
        limitations
      },
      dataOriginLegend: job.dataOriginLegend,
      dimensions: job.dimensions,
      executionReport: {
        availableAtStart: job.availableAtStart,
        executableAtStart: job.executableAtStart,
        executedProviders,
        failedProviders: job.failedProviders,
        substitutions: job.substitutions,
        stageTrace: PRIORITY_ORDER.map((st) => job.stages[st]),
        proposalComparison,
        consolidatedDecision,
        timings: {
          totalDurationMs: job.completedProposals.reduce((sum, cp) => sum + (Number(cp.durationMs) || 0), 0),
          stages: Object.fromEntries(job.completedProposals.map((cp) => [cp.stage, cp.durationMs ?? 0]))
        },
        availabilityEqualsExecution: false
      },
      recommendations: consolidatedDecision.recommendations,
      dueEvaluations,
      memoryStats: {
        channelId: ch,
        lastDailyAnalysisAt: mem.lastDailyAnalysisAt,
        successfulPatterns: mem.successfulPatterns.length,
        negativePatterns: mem.negativePatterns.length,
        recommendationsStored: mem.recommendations.length,
        appliedStrategies: mem.appliedStrategies.length,
        trackedPublications: mem.trackedPublications.length
      }
    };

    job.status = 'completed';
    job.completedAt = tsIso;
    job.updatedAt = tsIso;
    job.message = `Análisis colectivo completado (${executedProviders.map((x) => x.toUpperCase()).join(' → ')}).`;
    job.analysis = result;
    saveBrainJobsStore();

    if (job.cacheKey) {
      brainAnalysisCache.set(job.cacheKey, {
        expiresAtMs: now() + BRAIN_CACHE_TTL_MS,
        result: structuredClone(result)
      });
    }
    return result;
  }

  function serializeBrainJob(job) {
    if (!job) return null;
    const doneStages = PRIORITY_ORDER.filter((st) => job.stages[st]?.status === 'done' || job.stages[st]?.status === 'skipped').length;
    const byAgent = {};
    for (const st of PRIORITY_ORDER) {
      const s = job.stages[st] || { status: 'pending' };
      byAgent[st] = {
        stage: st,
        label: ROLE_PREFERENCES[st].label,
        status: s.status,
        executedBy: s.executedBy ?? null,
        substituted: Boolean(s.substituted),
        substitutionReason: s.substitutionReason ?? null,
        model: s.model ?? null,
        durationMs: Number.isFinite(s.durationMs) ? s.durationMs : null,
        startedAt: s.startedAt ?? null,
        completedAt: s.completedAt ?? null,
        error: s.error ?? null
      };
    }
    const executedProviders = [...new Set((job.completedProposals || []).map((p) => p.executedBy))];
    return {
      jobId: job.jobId,
      batchId: job.jobId,
      requestKind: 'strategic_brain_analysis',
      channelId: job.channelId,
      brandName: job.brandName,
      status: job.status,
      targetLanguage: normalizeBrainLanguage(job.targetLanguage || 'es'),
      requireGeminiCoordinator: Boolean(job.requireGeminiCoordinator),
      allowDegradedWithoutGemini: Boolean(job.allowDegradedWithoutGemini),
      message: job.message,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      completedAt: job.completedAt ?? null,
      museWaitTimeoutMs: job.museWaitTimeoutMs,
      progress: {
        completedStages: doneStages,
        totalStages: PRIORITY_ORDER.length,
        percent: Math.round((doneStages / PRIORITY_ORDER.length) * 100),
        byAgent
      },
      stages: byAgent,
      orchestrator: {
        priorityOrder: PRIORITY_ORDER,
        availableAtStart: job.availableAtStart,
        executedProviders,
        substitutions: job.substitutions,
        failedProviders: job.failedProviders
      },
      analysis: job.analysis ?? null
    };
  }

  function findBrainJob(jobId) {
    const job = brainJobsStore.jobs.find((j) => j.jobId === jobId);
    if (!job) throw fail('BRAIN_JOB_NOT_FOUND', `Análisis del Cerebro IA no encontrado: ${jobId}`, 404);
    return job;
  }

  function isMuseMcpUsableForJob(job) {
    if (!job.useMuseMcp || job.forceSubstituteMuse) return false;
    const snap = agentManager.getStatus().agents?.muse;
    if (!snap || snap.status !== 'ON' || snap.executionMode !== 'assisted_web') return false;
    if (isCloudflareBlockingMuse(snap)) return false;
    return true;
  }

  function pickExecutableForBrainJobStage(job, stage, { triedInStage = [], lastExecutedProvider = null } = {}) {
    const spec = ROLE_PREFERENCES[stage];
    const failedSet = new Set(job.failedProviders.map((f) => f.provider));
    const exclude = new Set([...triedInStage, ...failedSet]);
    const ordered = [spec.preferred, ...spec.fallbacks].filter((p) => !exclude.has(p));
    const viable = ordered.filter((p) =>
      isProviderAvailable(p, { allowAssistedMuse: false }).available
    );
    if (viable.length === 0) return null;
    if (viable[0] === spec.preferred) return viable[0];
    if (viable.length > 1 && lastExecutedProvider && viable[0] === lastExecutedProvider) {
      return viable[1];
    }
    return viable[0];
  }

  function kickBrainJobWorker(jobId) {
    if (activeBrainWorkers.has(jobId)) return activeBrainWorkers.get(jobId).promise;
    const job = findBrainJob(jobId);
    const ac = new AbortController();

    const runPromise = Promise.resolve().then(async () => {
      try {
        const snapAtStart = agentManager.getStatus();
        const autoCount = PRIORITY_ORDER.filter((p) => isProviderAvailable(p, { allowAssistedMuse: false }).available).length;
        const museMcpReady = isMuseMcpUsableForJob(job);

        // If ONLY 1 automatic AI is available and NO Muse MCP is usable, execute 1 consolidated degraded pass cleanly
        if (autoCount === 1 && !museMcpReady && job.completedProposals.length === 0) {
          const solo = PRIORITY_ORDER.find((p) => isProviderAvailable(p, { allowAssistedMuse: false }).available);
          const startedAtMs = now();
          const startedAtIso = new Date(startedAtMs).toISOString();
          job.status = 'running';
          job.stages[solo] = { ...job.stages[solo], status: 'running', startedAt: startedAtIso };
          job.message = `${solo.toUpperCase()} ejecutando análisis integral en modo degradado…`;
          job.updatedAt = startedAtIso;
          saveBrainJobsStore();

          const { systemInstructions, prompt } = buildJobStagePrompt(job, 'gemini', solo, [...PRIORITY_ORDER]);
          try {
            const snap = snapAtStart.agents?.[solo];
            const res = await withBrainStageDeadline((stageSignal) => agentManager.executeProvider(solo, {
              confirmed: true,
              prompt,
              systemInstructions,
              model: snap?.selectedModel ?? null,
              timeoutMs: job.stageTimeoutMs,
              signal: stageSignal,
              pieceLabel: `BrainAnalysis:${job.brandName}:degraded`,
              networks: ['facebook', 'instagram', 'youtube', 'tiktok']
            }), { signal: ac.signal, timeoutMs: job.stageTimeoutMs, label: solo.toUpperCase() });
            const parsed = extractJsonFromAiText(res?.text);
            const validation = validateBrainStageProposal(parsed);
            if (!validation.valid) throw fail('INVALID_AGENT_JSON', validation.reason, 502);
            recordProviderSuccess(solo);
            const doneMs = now();
            const durationMs = Number.isFinite(res?.latencyMs) ? res.latencyMs : Math.max(0, doneMs - startedAtMs);
            job.completedProposals.push({
              stage: 'consolidated_degraded',
              roleLabel: 'Análisis integral degradado (1 IA cubriendo Estrategia + Creatividad + SEO + Revisión)',
              executedBy: solo,
              substituted: solo !== 'gemini',
              model: res?.model || snap?.selectedModel || solo,
              durationMs,
              tokensUsed: res?.tokensUsed ?? null,
              proposal: validation.proposal
            });
            for (const role of PRIORITY_ORDER) {
              const isSub = role !== solo;
              const reason = isSub ? `${role.toUpperCase()} indisponible; cubierto en modo degradado por ${solo.toUpperCase()}.` : null;
              if (isSub) job.substitutions.push({ stage: role, preferred: role, executedBy: solo, reason });
              job.stages[role] = {
                status: 'done',
                executedBy: solo,
                substituted: isSub,
                substitutionReason: reason,
                model: res?.model || snap?.selectedModel || solo,
                durationMs,
                startedAt: startedAtIso,
                completedAt: new Date(doneMs).toISOString(),
                error: null
              };
            }
          } catch (err) {
            if (ac.signal.aborted || err?.code === 'AGENT_CANCELLED') {
              job.status = 'cancelled';
              job.updatedAt = new Date(now()).toISOString();
              saveBrainJobsStore();
              return;
            }
            const code = err?.code || 'AGENT_EXECUTION_FAILED';
            const msg = err?.message || `Fallo ejecutando ${solo.toUpperCase()}.`;
            recordProviderFailure(solo, code, msg);
            job.failedProviders.push({ provider: solo, stage: 'consolidated_degraded', code, message: msg });
            job.stages[solo] = { ...job.stages[solo], status: 'failed', executedBy: solo, error: { code, message: msg } };
          }
          finalizeBrainJobResult(job);
          return;
        }

        // Standard collective loop: Gemini -> Muse AI -> GPT -> Claude
        for (const stage of PRIORITY_ORDER) {
          if (job.cancelRequested || ac.signal.aborted) {
            job.status = 'cancelled';
            job.message = 'Análisis del Cerebro IA cancelado por el propietario.';
            job.updatedAt = new Date(now()).toISOString();
            saveBrainJobsStore();
            notifyMuseDemand('brain_cancelled');
            return;
          }

          if (job.stages[stage]?.status === 'done' || job.stages[stage]?.status === 'skipped') {
            continue;
          }

          // Muse AI Web via isolated MCP Connector: park asynchronously (NO 45s timeout!) and trigger Cloudflare ON!
          if (stage === 'muse' && isMuseMcpUsableForJob(job)) {
            const waitStartIso = new Date(now()).toISOString();
            job.stages.muse = {
              status: 'awaiting_muse',
              executedBy: 'muse',
              substituted: false,
              substitutionReason: null,
              model: null,
              durationMs: null,
              startedAt: waitStartIso,
              completedAt: null,
              error: null
            };
            job.status = 'awaiting_muse';
            job.museWaitingSinceMs = now();
            job.message = 'Esperando respuesta creativa de Muse AI vía conector MCP (Cloudflare bajo demanda activo; GPT y Claude continuarán automáticamente).';
            job.updatedAt = waitStartIso;
            saveBrainJobsStore();
            scheduleBrainMuseWatchdog(job.jobId, job.museWaitTimeoutMs);
            notifyMuseDemand('brain_analysis_ready_for_muse');
            return;
          }

          const triedInStage = [];
          let stageSucceeded = false;
          const lastExec = job.completedProposals.at(-1)?.executedBy ?? null;

          while (triedInStage.length < PRIORITY_ORDER.length) {
            if (job.cancelRequested || ac.signal.aborted) {
              job.status = 'cancelled';
              job.updatedAt = new Date(now()).toISOString();
              saveBrainJobsStore();
              return;
            }
            const assigned = pickExecutableForBrainJobStage(job, stage, { triedInStage, lastExecutedProvider: lastExec });
            if (!assigned) break;
            triedInStage.push(assigned);

            const remainingAlive = PRIORITY_ORDER.filter((p) =>
              !job.failedProviders.some((f) => f.provider === p) &&
              isProviderAvailable(p, { allowAssistedMuse: false }).available
            );
            if (remainingAlive.length === 1 && job.completedProposals.length >= 1 && job.completedProposals.every((cp) => cp.executedBy === assigned)) {
              const subReason = `${stage.toUpperCase()} indisponible; responsabilidad consolidada en modo degradado con ${assigned.toUpperCase()}.`;
              job.substitutions.push({ stage, preferred: stage, executedBy: assigned, reason: subReason });
              job.stages[stage] = {
                status: 'done',
                executedBy: assigned,
                substituted: true,
                substitutionReason: subReason,
                model: job.completedProposals.at(-1).model,
                durationMs: 0,
                startedAt: new Date(now()).toISOString(),
                completedAt: new Date(now()).toISOString(),
                error: null
              };
              stageSucceeded = true;
              break;
            }

            const startedAtMs = now();
            const startedAtIso = new Date(startedAtMs).toISOString();
            job.status = 'running';
            job.stages[stage] = { ...job.stages[stage], status: 'running', executedBy: assigned, startedAt: startedAtIso };
            job.message = `${assigned.toUpperCase()} procesando etapa ${ROLE_PREFERENCES[stage].label}…`;
            job.updatedAt = startedAtIso;
            saveBrainJobsStore();

            const { systemInstructions, prompt } = buildJobStagePrompt(job, stage, assigned, [stage]);
            try {
              const snap = agentManager.getStatus().agents?.[assigned];
              const res = await withBrainStageDeadline((stageSignal) => agentManager.executeProvider(assigned, {
                confirmed: true,
                prompt,
                systemInstructions,
                model: snap?.selectedModel ?? null,
                timeoutMs: job.stageTimeoutMs,
                signal: stageSignal,
                pieceLabel: `BrainAnalysis:${job.brandName}:${stage}`,
                networks: ['facebook', 'instagram', 'youtube', 'tiktok']
              }), { signal: ac.signal, timeoutMs: job.stageTimeoutMs, label: assigned.toUpperCase() });
              const parsed = extractJsonFromAiText(res?.text);
              const validation = validateBrainStageProposal(parsed);
              if (!validation.valid) throw fail('INVALID_AGENT_JSON', validation.reason, 502);

              recordProviderSuccess(assigned);
              const doneMs = now();
              const durationMs = Number.isFinite(res?.latencyMs) ? res.latencyMs : Math.max(0, doneMs - startedAtMs);
              const substituted = assigned !== stage;
              const reason = substituted
                ? `${stage.toUpperCase()} indisponible (${job.museFallbackReason && stage === 'muse' ? job.museFallbackReason : (job.initialUnavailableReasons[stage] || job.failedProviders.find((f) => f.provider === stage)?.code || 'UNAVAILABLE')}); asumido automáticamente por ${assigned.toUpperCase()}.`
                : null;
              if (substituted) {
                job.substitutions.push({ stage, preferred: stage, executedBy: assigned, reason });
              }
              const modelName = res?.model || snap?.selectedModel || assigned;
              job.completedProposals.push({
                stage,
                roleLabel: ROLE_PREFERENCES[stage].label,
                executedBy: assigned,
                substituted,
                substitutionReason: reason,
                model: modelName,
                durationMs,
                tokensUsed: res?.tokensUsed ?? null,
                proposal: validation.proposal
              });
              job.stages[stage] = {
                status: 'done',
                executedBy: assigned,
                substituted,
                substitutionReason: reason,
                model: modelName,
                durationMs,
                startedAt: startedAtIso,
                completedAt: new Date(doneMs).toISOString(),
                error: null
              };
              saveBrainJobsStore();
              stageSucceeded = true;
              break;
            } catch (err) {
              if (ac.signal.aborted || err?.code === 'AGENT_CANCELLED') {
                job.status = 'cancelled';
                job.updatedAt = new Date(now()).toISOString();
                saveBrainJobsStore();
                return;
              }
              const code = err?.code || 'AGENT_EXECUTION_FAILED';
              const msg = err?.message || `Error ejecutando ${assigned.toUpperCase()}.`;
              recordProviderFailure(assigned, code, msg);
              job.failedProviders.push({ provider: assigned, stage, code, message: msg });
            }
          }

          if (!stageSucceeded) {
            job.stages[stage] = {
              status: 'failed',
              executedBy: null,
              substituted: false,
              substitutionReason: null,
              model: null,
              durationMs: null,
              error: { code: 'NO_AI_AVAILABLE', message: `Ninguna IA disponible pudo completar ${stage.toUpperCase()}.` }
            };
            saveBrainJobsStore();
          }
        }

        finalizeBrainJobResult(job);
      } finally {
        activeBrainWorkers.delete(jobId);
      }
    });

    activeBrainWorkers.set(jobId, { promise: runPromise, abortController: ac });
    return runPromise;
  }

  function startBrainAnalysisJob({
    channelId,
    brand = null,
    accounts = [],
    publications = [],
    batches = [],
    youtubeResearch = null,
    youtubeAnalytics = null,
    youtubeResearchError = null,
    primaryLanguage = null,
    targetLanguage = null,
    operatorTimezone = 'America/Lima',
    stageTimeoutMs = DEFAULT_BRAIN_STAGE_TIMEOUT_MS,
    museWaitTimeoutMs = DEFAULT_BRAIN_MUSE_WAIT_MS,
    forceRefresh = false,
    useMuseMcp = true,
    requireGeminiCoordinator = false,
    allowDegradedWithoutGemini = false
  } = {}) {
    const resolvedLanguage = normalizeBrainLanguage(targetLanguage || primaryLanguage || brand?.editorialLanguage || 'es');
    const { ch, brandName, dimensions, dataOriginLegend } = buildChannelBrainContext({
      channelId, brand, accounts, publications, batches, youtubeResearch, youtubeAnalytics, youtubeResearchError, primaryLanguage: resolvedLanguage, operatorTimezone
    });
    if (!ch) {
      throw fail('BRAIN_ANALYSIS_CHANNEL_REQUIRED', 'Debes seleccionar un canal válido para ejecutar el análisis con el Cerebro IA.', 400);
    }

    const statusSnap = agentManager.getStatus();
    const availableAtStart = [];
    const executableAtStart = [];
    const initialUnavailableReasons = {};

    for (const p of PRIORITY_ORDER) {
      const checkAll = isProviderAvailable(p, { allowAssistedMuse: true });
      const checkAuto = isProviderAvailable(p, { allowAssistedMuse: false });
      const museMcpOk = Boolean(p === 'muse' && useMuseMcp && checkAll.available && !isCloudflareBlockingMuse(statusSnap.agents?.muse));
      if (checkAll.available) availableAtStart.push(p);
      if (checkAuto.available || museMcpOk) {
        executableAtStart.push(p);
      } else {
        initialUnavailableReasons[p] = checkAuto.reason || checkAll.reason || 'AGENT_DISCONNECTED';
      }
    }

    const cacheKey = stableEntryHash({ channelId: ch, targetLanguage: resolvedLanguage, dimensions, executableAtStart });
    if (!forceRefresh) {
      const cached = brainAnalysisCache.get(cacheKey);
      if (cached && cached.expiresAtMs > now()) {
        const cachedAnalysis = { ...structuredClone(cached.result), reusedFromCache: true };
        const tsIso = new Date(now()).toISOString();
        const cachedJob = {
          jobId: `brain_${randomUUID()}`,
          requestKind: 'strategic_brain_analysis',
          channelId: ch,
          brandName,
          status: 'completed',
          message: 'Análisis reciente reutilizado desde caché (0 consultas adicionales).',
          createdAt: tsIso,
          updatedAt: tsIso,
          completedAt: tsIso,
          museWaitTimeoutMs,
          stageTimeoutMs,
          useMuseMcp: Boolean(useMuseMcp),
          availableAtStart,
          executableAtStart,
          initialUnavailableReasons,
          dimensions,
          dataOriginLegend,
          cacheKey,
          completedProposals: cachedAnalysis.executionReport?.proposalComparison ?? [],
          failedProviders: cachedAnalysis.executionReport?.failedProviders ?? [],
          substitutions: cachedAnalysis.executionReport?.substitutions ?? [],
          stages: Object.fromEntries(PRIORITY_ORDER.map((st, idx) => [st, cachedAnalysis.executionReport?.stageTrace?.[idx] || { status: 'done' }])),
          analysis: cachedAnalysis
        };
        brainJobsStore.jobs.push(cachedJob);
        if (brainJobsStore.jobs.length > MAX_PERSISTED_BRAIN_JOBS) {
          brainJobsStore.jobs.splice(0, brainJobsStore.jobs.length - MAX_PERSISTED_BRAIN_JOBS);
        }
        saveBrainJobsStore();
        return serializeBrainJob(cachedJob);
      }
    }

    const jobId = `brain_${randomUUID()}`;
    const tsIso = new Date(now()).toISOString();
    const geminiPauseAtStart = Boolean(executableAtStart.length > 0 && requireGeminiCoordinator && !allowDegradedWithoutGemini && !executableAtStart.includes('gemini'));
    const job = {
      jobId,
      requestKind: 'strategic_brain_analysis',
      channelId: ch,
      brandName,
      targetLanguage: resolvedLanguage,
      requireGeminiCoordinator: Boolean(requireGeminiCoordinator),
      allowDegradedWithoutGemini: Boolean(allowDegradedWithoutGemini),
      status: executableAtStart.length === 0 ? 'paused_no_agents' : geminiPauseAtStart ? 'paused_gemini_required' : 'running',
      message: executableAtStart.length === 0
        ? 'Ninguna inteligencia artificial ejecutable está disponible en este momento (Gemini, Muse AI, GPT, Claude).'
        : geminiPauseAtStart
          ? 'Pausa recuperable: Gemini (cerebro principal) no está disponible. Reintenta con Gemini o autoriza contingencia.'
          : `Iniciando Cerebro IA colectivo (${resolvedLanguage.toUpperCase()}) para ${brandName} (${PRIORITY_ORDER.map((x) => x.toUpperCase()).join(' → ')})…`,
      createdAt: tsIso,
      updatedAt: tsIso,
      completedAt: null,
      stageTimeoutMs: Math.max(20, Math.min(180_000, Number(stageTimeoutMs) || DEFAULT_BRAIN_STAGE_TIMEOUT_MS)),
      museWaitTimeoutMs: Number.isFinite(Number(museWaitTimeoutMs)) ? Number(museWaitTimeoutMs) : DEFAULT_BRAIN_MUSE_WAIT_MS,
      useMuseMcp: Boolean(useMuseMcp),
      forceSubstituteMuse: false,
      cancelRequested: false,
      availableAtStart,
      executableAtStart,
      initialUnavailableReasons,
      dimensions,
      dataOriginLegend,
      cacheKey,
      completedProposals: [],
      failedProviders: [],
      substitutions: [],
      stages: Object.fromEntries(PRIORITY_ORDER.map((st) => [st, {
        status: 'pending',
        executedBy: null,
        substituted: false,
        substitutionReason: null,
        model: null,
        durationMs: null,
        startedAt: null,
        completedAt: null,
        error: null
      }])),
      analysis: null
    };

    brainJobsStore.jobs.push(job);
    if (brainJobsStore.jobs.length > MAX_PERSISTED_BRAIN_JOBS) {
      brainJobsStore.jobs.splice(0, brainJobsStore.jobs.length - MAX_PERSISTED_BRAIN_JOBS);
    }

    if (executableAtStart.length === 0) {
      finalizeBrainJobResult(job);
      return serializeBrainJob(job);
    }

    if (geminiPauseAtStart) {
      saveBrainJobsStore();
      return serializeBrainJob(job);
    }

    saveBrainJobsStore();
    void kickBrainJobWorker(jobId);
    return serializeBrainJob(job);
  }

  function hasBrainJob(jobId) {
    return brainJobsStore.jobs.some((j) => j.jobId === jobId);
  }

  function getBrainAnalysisJob(jobId) {
    return serializeBrainJob(findBrainJob(jobId));
  }

  function getLatestBrainAnalysisJob(channelId = null) {
    const list = channelId
      ? brainJobsStore.jobs.filter((j) => j.channelId === channelId)
      : brainJobsStore.jobs;
    const latest = list.at(-1);
    return latest ? serializeBrainJob(latest) : null;
  }

  function listBrainAnalysisJobs(channelId = null) {
    const list = channelId
      ? brainJobsStore.jobs.filter((j) => j.channelId === channelId)
      : brainJobsStore.jobs;
    return list.map(serializeBrainJob).reverse();
  }

  function listPendingMuseBrainJobs(channelId = null) {
    const out = [];
    for (const job of brainJobsStore.jobs) {
      if (job.status !== 'awaiting_muse' || job.cancelRequested) continue;
      if (channelId && job.channelId !== channelId) continue;
      const shortId = String(job.jobId).slice(0, 12);
      out.push({
        batchId: job.jobId,
        jobId: job.jobId,
        requestKind: 'strategic_brain_analysis',
        channelId: job.channelId,
        brandName: job.brandName,
        conversationTitle: `MR AUTOPOST · Cerebro IA · ${job.brandName} · ${shortId}`,
        pieceCount: 1,
        pieceIds: [BRAIN_PIECE_ID],
        pieceLabels: [{ pieceId: BRAIN_PIECE_ID, label: `Análisis estratégico integral (${job.brandName})` }],
        createdAt: job.createdAt,
        updatedAt: job.updatedAt
      });
    }
    return out;
  }

  function getMuseBrainJobPayload(jobId) {
    const job = findBrainJob(jobId);
    if (job.status !== 'awaiting_muse') return null;
    const geminiProposal = job.completedProposals.find((p) => p.stage === 'gemini' || p.executedBy === 'gemini') || job.completedProposals[0] || null;
    const shortId = String(job.jobId).slice(0, 12);
    return {
      task: 'strategic_channel_brain_analysis',
      requestKind: 'strategic_brain_analysis',
      stage: 'muse',
      channelId: job.channelId,
      brandName: job.brandName,
      batchId: job.jobId,
      conversationTitle: `MR AUTOPOST · Cerebro IA · ${job.brandName} · ${shortId}`,
      totalItems: 1,
      items: [
        {
          pieceId: BRAIN_PIECE_ID,
          label: `Análisis estratégico integral (${job.brandName})`,
          channelId: job.channelId,
          verifiedDimensions: job.dimensions,
          isolatedChannelMemory: getChannelMemoryPromptContext(job.channelId),
          geminiProposal: geminiProposal ? {
            executedBy: geminiProposal.executedBy,
            summary: geminiProposal.proposal.summary,
            keyFindings: geminiProposal.proposal.keyFindings,
            recommendations: geminiProposal.proposal.recommendations
          } : null
        }
      ],
      requiredResponseSchema: {
        items: [
          {
            pieceId: BRAIN_PIECE_ID,
            summary: 'string (análisis creativo, narrativa, tendencias y retención basado en hechos reales)',
            keyFindings: ['string'],
            recommendations: [{ category: 'creatividad', text: 'string', rationale: 'string' }],
            evaluationOfPrevious: 'string (evaluación crítica de la estrategia previa de Gemini)',
            proposedActionPlan: ['string']
          }
        ],
        alternativeCompatibleSchemaNote: 'También compatible con contentSummary + copies por plataforma (facebook, instagram, youtube, tiktok).'
      }
    };
  }

  async function submitMuseBrainResponse({
    jobId,
    rawItem,
    model = null,
    source = 'muse_custom_connector_mcp'
  } = {}) {
    const job = findBrainJob(jobId);
    if (job.status !== 'awaiting_muse' || job.stages.muse?.status !== 'awaiting_muse') {
      throw fail('MUSE_BRAIN_NOT_AWAITING', 'Este análisis estratégico no está esperando respuesta de Muse AI.', 409);
    }

    const proposal = normalizeMuseBrainPayload(rawItem);
    clearBrainMuseWatchdog(jobId);

    // Record real Muse Web usage through agentManager without fabricating AI outputs
    const museRes = await agentManager.executeProvider('muse', {
      confirmed: true,
      prompt: `brain:${jobId}:piece:${BRAIN_PIECE_ID}`,
      assistedResponse: JSON.stringify(proposal),
      pieceLabel: `BrainAnalysis:${job.brandName}:muse`,
      networks: ['facebook', 'instagram', 'youtube', 'tiktok']
    });

    const doneMs = now();
    const waitStartMs = Number.isFinite(job.museWaitingSinceMs) ? job.museWaitingSinceMs : doneMs;
    const durationMs = Math.max(0, doneMs - waitStartMs);
    const modelName = model || museRes.model || 'muse-custom-connector';

    recordProviderSuccess('muse');
    job.completedProposals.push({
      stage: 'muse',
      roleLabel: ROLE_PREFERENCES.muse.label,
      executedBy: 'muse',
      substituted: false,
      substitutionReason: null,
      model: modelName,
      durationMs,
      tokensUsed: museRes.tokensUsed ?? null,
      proposal
    });
    job.stages.muse = {
      status: 'done',
      executedBy: 'muse',
      substituted: false,
      substitutionReason: null,
      model: modelName,
      source,
      tokensUsed: museRes.tokensUsed ?? null,
      durationMs,
      startedAt: job.stages.muse?.startedAt ?? new Date(waitStartMs).toISOString(),
      completedAt: new Date(doneMs).toISOString(),
      error: null
    };
    job.status = 'running';
    job.message = 'Muse AI validado vía MCP. Continuando automáticamente con GPT → Claude…';
    job.updatedAt = new Date(doneMs).toISOString();
    saveBrainJobsStore();

    notifyMuseDemand('brain_muse_submitted');
    void kickBrainJobWorker(jobId);

    return {
      acceptedIds: [BRAIN_PIECE_ID],
      job: serializeBrainJob(job)
    };
  }

  function resumeBrainAnalysisJob(jobId, { allowDegradedWithoutGemini = false } = {}) {
    const job = findBrainJob(jobId);
    if (job.status === 'cancelled') {
      throw fail('BRAIN_JOB_CANCELLED', 'No se puede reanudar un análisis cancelado; inicia uno nuevo.', 409);
    }
    if (job.status === 'completed') return serializeBrainJob(job);
    if (allowDegradedWithoutGemini) job.allowDegradedWithoutGemini = true;
    if (job.requireGeminiCoordinator && !job.allowDegradedWithoutGemini && !isProviderAvailable('gemini', { allowAssistedMuse: false }).available) {
      job.status = 'paused_gemini_required';
      job.message = 'Pausa recuperable: Gemini (cerebro principal) sigue sin conexión. Reintenta con Gemini o autoriza contingencia.';
      job.updatedAt = new Date(now()).toISOString();
      saveBrainJobsStore();
      return serializeBrainJob(job);
    }
    job.cancelRequested = false;
    job.status = 'running';
    job.message = 'Reanudando análisis del Cerebro IA sin repetir etapas completadas…';
    job.updatedAt = new Date(now()).toISOString();
    saveBrainJobsStore();
    void kickBrainJobWorker(jobId);
    return serializeBrainJob(job);
  }

  function fallbackMuseBrainJob(jobId, { reason = 'MUSE_UNAVAILABLE_CONTINGENCY' } = {}) {
    const job = findBrainJob(jobId);
    if (job.status !== 'awaiting_muse') return serializeBrainJob(job);
    clearBrainMuseWatchdog(jobId);
    job.forceSubstituteMuse = true;
    job.museFallbackReason = reason;
    job.stages.muse = {
      status: 'pending',
      executedBy: null,
      substituted: true,
      substitutionReason: reason,
      model: null,
      durationMs: null,
      startedAt: null,
      completedAt: null,
      error: null
    };
    job.status = 'running';
    job.message = `Contingencia activada (${reason}): continuando análisis estratégico con GPT → Claude sin bloquear.`;
    job.updatedAt = new Date(now()).toISOString();
    saveBrainJobsStore();
    notifyMuseDemand('brain_muse_contingency');
    void kickBrainJobWorker(jobId);
    return serializeBrainJob(job);
  }

  function cancelBrainAnalysisJob(jobId) {
    const job = findBrainJob(jobId);
    clearBrainMuseWatchdog(jobId);
    job.cancelRequested = true;
    const worker = activeBrainWorkers.get(jobId);
    if (worker) {
      worker.abortController.abort();
    } else if (!['completed', 'cancelled'].includes(job.status)) {
      job.status = 'cancelled';
      job.message = 'Análisis del Cerebro IA cancelado por el propietario.';
      job.updatedAt = new Date(now()).toISOString();
      saveBrainJobsStore();
    }
    notifyMuseDemand('brain_cancelled');
    return serializeBrainJob(job);
  }

  async function waitForBrainJobIdle(jobId) {
    const worker = activeBrainWorkers.get(jobId);
    if (worker) await worker.promise;
    return getBrainAnalysisJob(jobId);
  }

  return {
    assessAvailability,
    selectProviderForStage,
    recordProviderSuccess,
    recordProviderFailure,
    recordLearning,
    registerPublicationForEvaluation,
    getDuePostPublicationEvaluations,
    markPublicationEvaluated,
    getChannelMemoryPromptContext,
    getChannelMemory,
    getOrchestratorStatus,
    analyzeChannelWithBrain,
    setMuseDemandListener,
    startBrainAnalysisJob,
    resumeBrainAnalysisJob,
    hasBrainJob,
    getBrainAnalysisJob,
    getLatestBrainAnalysisJob,
    listBrainAnalysisJobs,
    listPendingMuseBrainJobs,
    getMuseBrainJobPayload,
    submitMuseBrainResponse,
    fallbackMuseBrainJob,
    cancelBrainAnalysisJob,
    waitForBrainJobIdle
  };
}
