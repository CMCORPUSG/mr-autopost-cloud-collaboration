import { createHash } from 'node:crypto';
import { requireThat } from '../core/errors.js';

/**
 * MR AUTOPOST CLOUD — Collaborative Multi-AI Brain (Phase 02)
 *
 * Gemini acts as primary director when authorized and available, able to request
 * support from GPT, Claude, Muse AI and other officially compatible providers.
 * Works cleanly with 4, 3, 2, 1 or 0 connected providers (deterministic fallback).
 * Strictly event-driven: zero inference at rest.
 */

export const BASE_PROVIDERS = Object.freeze([
  'gemini',
  'gpt',
  'claude',
  'muse',
  'antigravity',
  'ollama_remote'
]);

export const TASK_TYPES = Object.freeze([
  'research',
  'strategy',
  'analytics',
  'creativity',
  'editorial_copy',
  'learning',
  'audit',
  'translation'
]);

export const ALLOWED_TRIGGER_EVENTS = Object.freeze([
  'new_script',
  'batch_ready',
  'manual_review_requested',
  'evidence_threshold_reached',
  'explicit_user_action'
]);

const FORBIDDEN_CLAIM_PATTERNS = [
  /garantiz[ao]\w*\s+viral/i,
  /100%\s+viral/i,
  /guaranteed\s+viral/i,
  /asegur[ao]\w*\s+millones/i
];

function stableDigest(value) {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

function deterministicFallbackProposal(request) {
  const brief = String(request.redactedBrief ?? '').trim();
  const topic = brief ? brief.slice(0, 80) : 'Tema editorial pendiente de revisión';
  return {
    provider: 'deterministic_engine',
    connectionId: null,
    modelVersion: 'rules-v1',
    mode: 'deterministic_fallback',
    summary: `Propuesta determinista sin IA para "${topic}" (${request.taskType}).`,
    recommendations: [
      {
        action: 'human_editorial_review',
        rationale: 'Operación sin proveedores IA activos o con presupuesto en cero; se aplican reglas deterministas.',
        confidence: 'low',
        evidenceType: 'rule_based'
      }
    ],
    evidence: Array.isArray(request.evidenceRefs) ? [...request.evidenceRefs] : [],
    uncertainty: [
      'Generado sin inferencia IA; revisar título, enfoque y horario antes de aprobar.',
      'No se estiman métricas ni viralidad.'
    ],
    tokensUsed: 0,
    costUsd: 0,
    humanApprovalRequired: true
  };
}

export class CollaborativeBrain {
  constructor({
    director = 'gemini',
    connectionManager = null,
    cacheStore = null,
    maxRounds = 2,
    nowFn = () => new Date()
  } = {}) {
    requireThat(typeof director === 'string' && director.length > 0, 'INVALID_DIRECTOR',
      'Director provider name is required');
    requireThat(Number.isInteger(maxRounds) && maxRounds >= 1 && maxRounds <= 2, 'INVALID_ROUNDS',
      'Collaborative rounds must be 1 or 2 to avoid redundant token usage');
    this.director = director;
    this.connectionManager = connectionManager;
    this.cacheStore = cacheStore;
    this.maxRounds = maxRounds;
    this.nowFn = nowFn;
    this.adapters = new Map(); // connectionId -> adapter
    this.qualityHistory = new Map(); // `${channelId}:${taskType}:${provider}` -> { sum, count }
    this.resultCache = new Map(); // `${channelId}:${taskType}:${sourceDigest}` -> result
    this.inFlight = new Map(); // single-flight concurrent deduplication
    this.auditLog = [];
    this.idleCallsBlocked = 0;
  }

  /**
   * Register an officially compatible provider adapter under a specific connectionId.
   * Does not perform any network call or spend tokens on registration.
   */
  registerAdapter(adapter) {
    requireThat(adapter && typeof adapter === 'object', 'INVALID_ADAPTER', 'Adapter object required');
    requireThat(typeof adapter.connectionId === 'string' && adapter.connectionId.length > 0,
      'INVALID_ADAPTER', 'Adapter connectionId is required');
    requireThat(typeof adapter.provider === 'string' && adapter.provider.length > 0,
      'INVALID_ADAPTER', 'Adapter provider is required');
    requireThat(Array.isArray(adapter.capabilities) && adapter.capabilities.length > 0,
      'INVALID_ADAPTER', 'Adapter capabilities list is required');
    requireThat(typeof adapter.execute === 'function',
      'INVALID_ADAPTER', 'Adapter execute(task) function is required');
    requireThat(Number.isFinite(Number(adapter.estimatedCostPerCallUsd ?? 0)) && Number(adapter.estimatedCostPerCallUsd ?? 0) >= 0,
      'INVALID_BUDGET', 'Adapter estimate must be finite and nonnegative');
    this.adapters.set(adapter.connectionId, {
      connectionId: adapter.connectionId,
      provider: adapter.provider,
      modelVersion: adapter.modelVersion ?? 'unspecified',
      mode: adapter.mode ?? 'api_byok',
      capabilities: [...adapter.capabilities],
      estimatedCostPerCallUsd: Number(adapter.estimatedCostPerCallUsd ?? 0),
      active: adapter.active !== false,
      channelIds: adapter.channelIds ? new Set(adapter.channelIds) : null,
      execute: adapter.execute
    });
    return { registered: true, connectionId: adapter.connectionId, provider: adapter.provider };
  }

  unregisterAdapter(connectionId) {
    return this.adapters.delete(connectionId);
  }

  getQualityScore(channelId, taskType, provider) {
    const key = `${channelId}:${taskType}:${provider}`;
    const stats = this.qualityHistory.get(key);
    // Neutral prior (0.65) until enough observations accumulate; never locks a permanent winner
    if (!stats || stats.count === 0) return 0.65;
    return Number((stats.sum / stats.count).toFixed(4));
  }

  recordQualityFeedback({ channelId, taskType, provider, score }) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    requireThat(TASK_TYPES.includes(taskType), 'INVALID_TASK_TYPE', `Unsupported taskType: ${taskType}`);
    requireThat(typeof score === 'number' && score >= 0 && score <= 1, 'INVALID_SCORE',
      'Quality score must be between 0 and 1');
    const key = `${channelId}:${taskType}:${provider}`;
    const prev = this.qualityHistory.get(key) ?? { sum: 0, count: 0 };
    // Exponential recency blend when sample grows so obsolete performance decays naturally
    const next = prev.count >= 20
      ? { sum: prev.sum * 0.9 + score, count: prev.count * 0.9 + 1 }
      : { sum: prev.sum + score, count: prev.count + 1 };
    this.qualityHistory.set(key, next);
    return this.getQualityScore(channelId, taskType, provider);
  }

  /**
   * Dynamically select eligible providers/connections for a task based on capabilities,
   * authorization, budget, channel scope, director preference, and historical quality.
   */
  async assignTask({ channelId, taskType, maxBudgetUsd = 0, preferredProviders = [], excludeConnectionIds = [] }) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    requireThat(TASK_TYPES.includes(taskType), 'INVALID_TASK_TYPE', `Unsupported taskType: ${taskType}`);
    requireThat(Number.isFinite(maxBudgetUsd) && maxBudgetUsd >= 0, 'INVALID_BUDGET', 'Budget must be finite and nonnegative');
    const excluded = new Set(excludeConnectionIds);

    const candidates = [];
    for (const adapter of this.adapters.values()) {
      if (!adapter.active || excluded.has(adapter.connectionId)) continue;
      if (adapter.channelIds && !adapter.channelIds.has(channelId)) continue;
      if (!adapter.capabilities.includes(taskType)) continue;
      if (adapter.estimatedCostPerCallUsd > maxBudgetUsd) continue;

      if (this.connectionManager) {
        const check = await this.connectionManager.checkEligibility({
          connectionId: adapter.connectionId,
          channelId,
          taskType,
          estimatedCostUsd: adapter.estimatedCostPerCallUsd
        });
        if (!check.eligible) continue;
      }

      const quality = this.getQualityScore(channelId, taskType, adapter.provider);
      const directorBonus = adapter.provider === this.director ? 0.15 : 0;
      const preferredBonus = preferredProviders.includes(adapter.provider) ? 0.08 : 0;
      const freeBonus = adapter.estimatedCostPerCallUsd === 0 ? 0.05 : 0;
      candidates.push({
        connectionId: adapter.connectionId,
        provider: adapter.provider,
        modelVersion: adapter.modelVersion,
        mode: adapter.mode,
        estimatedCostUsd: adapter.estimatedCostPerCallUsd,
        qualityScore: quality,
        rankScore: Number((quality + directorBonus + preferredBonus + freeBonus).toFixed(4))
      });
    }

    candidates.sort((a, b) => b.rankScore - a.rankScore || a.estimatedCostUsd - b.estimatedCostUsd);
    return {
      channelId,
      taskType,
      directorAvailable: candidates.some(c => c.provider === this.director),
      assigned: candidates[0] ?? null,
      fallbacks: candidates.slice(1),
      totalEligible: candidates.length
    };
  }

  /**
   * Evaluate a single AI response for evidence grounding, honesty, and policy compliance.
   */
  evaluateResponse(response) {
    const flags = [];
    let score = 0.5;
    const text = `${response?.summary ?? ''} ${JSON.stringify(response?.recommendations ?? [])}`;
    for (const pattern of FORBIDDEN_CLAIM_PATTERNS) {
      if (pattern.test(text)) {
        flags.push('FORBIDDEN_VIRALITY_PROMISE');
        score -= 0.4;
      }
    }
    if (typeof response?.summary === 'string' && response.summary.trim().length > 10) score += 0.15;
    else flags.push('MISSING_SUMMARY');

    if (Array.isArray(response?.recommendations) && response.recommendations.length > 0) score += 0.15;
    else flags.push('NO_RECOMMENDATIONS');

    if (Array.isArray(response?.evidence) && response.evidence.length > 0) score += 0.1;
    else flags.push('LOW_EVIDENCE');

    if (Array.isArray(response?.uncertainty) && response.uncertainty.length > 0) score += 0.1;
    else flags.push('UNCERTAINTY_NOT_DISCLOSED');

    return {
      score: Number(Math.max(0, Math.min(1, score)).toFixed(4)),
      valid: !flags.includes('FORBIDDEN_VIRALITY_PROMISE') && !flags.includes('MISSING_SUMMARY'),
      flags
    };
  }

  /**
   * Contrast evidence and recommendations across multiple collaborating AI responses.
   */
  contrastEvidence(proposals) {
    const validProposals = proposals.filter(p => p.evaluation?.valid);
    const sharedEvidence = new Map();
    const actionVotes = new Map();

    for (const item of validProposals) {
      for (const ref of item.response.evidence ?? []) {
        sharedEvidence.set(ref, (sharedEvidence.get(ref) ?? 0) + 1);
      }
      for (const rec of item.response.recommendations ?? []) {
        const key = String(rec.action ?? 'unspecified');
        const entry = actionVotes.get(key) ?? { action: key, supporters: [], rationales: [] };
        entry.supporters.push(item.provider);
        if (rec.rationale) entry.rationales.push(rec.rationale);
        actionVotes.set(key, entry);
      }
    }

    const corroboratedEvidence = [...sharedEvidence.entries()]
      .filter(([, count]) => count > 1)
      .map(([ref, count]) => ({ ref, count }));
    const agreements = [...actionVotes.values()].filter(v => v.supporters.length > 1);
    const divergences = [...actionVotes.values()].filter(v => v.supporters.length === 1);

    return {
      totalProposals: proposals.length,
      validProposals: validProposals.length,
      corroboratedEvidence,
      agreements,
      divergences,
      hasConflict: validProposals.length > 1 && agreements.length === 0
    };
  }

  /**
   * Select the best-supported recommendation based on evaluation score, evidence, and director review.
   */
  selectRecommendation(proposals, contrast) {
    const valid = proposals.filter(p => p.evaluation?.valid);
    if (valid.length === 0) return null;
    const ranked = [...valid].sort((a, b) => {
      const scoreDiff = b.evaluation.score - a.evaluation.score;
      if (Math.abs(scoreDiff) > 0.05) return scoreDiff;
      const aDirector = a.provider === this.director ? 1 : 0;
      const bDirector = b.provider === this.director ? 1 : 0;
      return bDirector - aDirector;
    });
    const winner = ranked[0];
    return {
      selectedProvider: winner.provider,
      selectedConnectionId: winner.connectionId,
      modelVersion: winner.modelVersion,
      score: winner.evaluation.score,
      summary: winner.response.summary,
      recommendations: winner.response.recommendations,
      evidence: winner.response.evidence ?? [],
      uncertainty: winner.response.uncertainty ?? [],
      corroboratedCount: contrast.corroboratedEvidence.length,
      humanApprovalRequired: true
    };
  }

  /**
   * Execute an on-demand collaborative task.
   * Rejects idle triggers, deduplicates by sourceDigest, supports 0..N providers,
   * redistributes automatically on failure/quota exhaustion, and caps at maxRounds <= 2.
   */
  async collaborate(request) {
    requireThat(request && typeof request === 'object', 'INVALID_REQUEST', 'Collaboration request required');
    const {
      channelId,
      taskType,
      triggerEvent,
      redactedBrief = '',
      sourceDigest = stableDigest({ channelId, taskType, redactedBrief, context: request.context ?? null }),
      maxBudgetUsd = 0,
      collaborative = false,
      maxCollaborators = 3,
      evidenceRefs = [],
      context = {}
    } = request;

    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    requireThat(TASK_TYPES.includes(taskType), 'INVALID_TASK_TYPE', `Unsupported taskType: ${taskType}`);

    if (!ALLOWED_TRIGGER_EVENTS.includes(triggerEvent)) {
      this.idleCallsBlocked += 1;
      requireThat(false, 'ZERO_IDLE_INFERENCE',
        `AI inference blocked for non-justified event "${triggerEvent}"; zero tokens consumed at rest`);
    }

    const cacheKey = `${channelId}:${taskType}:${sourceDigest}`;
    if (request.bypassCache !== true) {
      if (this.resultCache.has(cacheKey)) {
        const cached = this.resultCache.get(cacheKey);
        return { ...cached, fromCache: true, tokensUsedThisCall: 0, costUsdThisCall: 0 };
      }
      if (this.cacheStore && typeof this.cacheStore.getCachedInference === 'function') {
        const persisted = await this.cacheStore.getCachedInference(channelId, taskType, sourceDigest);
        if (persisted) {
          this.resultCache.set(cacheKey, persisted);
          return { ...persisted, fromCache: true, persistedCacheHit: true, tokensUsedThisCall: 0, costUsdThisCall: 0 };
        }
      }
      if (this.inFlight.has(cacheKey)) {
        const shared = await this.inFlight.get(cacheKey);
        return { ...shared, fromCache: true, coalescedConcurrent: true, tokensUsedThisCall: 0, costUsdThisCall: 0 };
      }
    }

    const runPromise = this._executeCollaboration({
      channelId, taskType, triggerEvent, redactedBrief, sourceDigest,
      maxBudgetUsd, collaborative, maxCollaborators, evidenceRefs, context, cacheKey
    });
    if (request.bypassCache !== true) this.inFlight.set(cacheKey, runPromise);
    try {
      return await runPromise;
    } finally {
      if (this.inFlight.get(cacheKey) === runPromise) this.inFlight.delete(cacheKey);
    }
  }

  async _executeCollaboration({
    channelId, taskType, triggerEvent, redactedBrief, sourceDigest,
    maxBudgetUsd, collaborative, maxCollaborators, evidenceRefs, context, cacheKey
  }) {
    const assignment = await this.assignTask({ channelId, taskType, maxBudgetUsd });
    const eligibleOrder = assignment.assigned
      ? [assignment.assigned, ...assignment.fallbacks]
      : [];

    if (eligibleOrder.length === 0) {
      const fallback = deterministicFallbackProposal({ taskType, redactedBrief, evidenceRefs });
      const result = {
        mode: 'deterministic_fallback',
        channelId,
        taskType,
        triggerEvent,
        sourceDigest,
        roundsExecuted: 0,
        fromCache: false,
        directorUsed: false,
        providersConsulted: [],
        failures: [],
        contrast: { totalProposals: 0, validProposals: 0, corroboratedEvidence: [], agreements: [], divergences: [], hasConflict: false },
        selected: {
          selectedProvider: fallback.provider,
          selectedConnectionId: null,
          modelVersion: fallback.modelVersion,
          score: 0.6,
          summary: fallback.summary,
          recommendations: fallback.recommendations,
          evidence: fallback.evidence,
          uncertainty: fallback.uncertainty,
          corroboratedCount: 0,
          humanApprovalRequired: true
        },
        tokensUsedThisCall: 0,
        costUsdThisCall: 0,
        recordedAt: this.nowFn().toISOString()
      };
      this.resultCache.set(cacheKey, result);
      if (this.cacheStore && typeof this.cacheStore.saveCachedInference === 'function') {
        await this.cacheStore.saveCachedInference(channelId, taskType, sourceDigest, result);
      }
      this.auditLog.push({
        channelId, taskType, triggerEvent, sourceDigest, mode: result.mode,
        providers: [], tokensUsed: 0, costUsd: 0, at: result.recordedAt
      });
      return result;
    }

    // Round 1: execute director (or primary) + optional collaborators; redistribute on failure
    const targetCount = collaborative ? Math.min(maxCollaborators, eligibleOrder.length) : 1;
    const proposals = [];
    const failures = [];
    let remainingBudget = maxBudgetUsd;
    let totalTokens = 0;
    let totalCost = 0;

    for (const candidate of eligibleOrder) {
      if (proposals.filter(p => p.evaluation?.valid).length >= targetCount) break;
      if (candidate.estimatedCostUsd > remainingBudget) continue;
      const adapter = this.adapters.get(candidate.connectionId);
      let reservation = null;
      try {
        if (this.connectionManager) {
          reservation = await this.connectionManager.reserveBudget({
            connectionId: candidate.connectionId,
            channelId,
            taskType,
            estimatedCostUsd: candidate.estimatedCostUsd
          });
        }
        const raw = await adapter.execute({
          channelId,
          taskType,
          redactedBrief,
          sourceDigest,
          evidenceRefs,
          context,
          round: 1
        });
        const tokens = Number(raw?.tokensUsed ?? 0);
        const cost = Number(raw?.costUsd ?? candidate.estimatedCostUsd ?? 0);
        totalTokens += tokens;
        totalCost += cost;
        remainingBudget = Math.max(0, remainingBudget - cost);
        if (reservation && this.connectionManager) {
          await this.connectionManager.commitUsage(reservation.reservationId, {
            tokensUsed: tokens,
            actualCostUsd: cost
          });
        }
        const evaluation = this.evaluateResponse(raw);
        proposals.push({
          connectionId: candidate.connectionId,
          provider: candidate.provider,
          modelVersion: raw?.modelVersion ?? candidate.modelVersion,
          round: 1,
          response: raw,
          evaluation,
          tokensUsed: tokens,
          costUsd: cost
        });
      } catch (err) {
        if (reservation && this.connectionManager) {
          await this.connectionManager.releaseReservation(reservation.reservationId);
        }
        failures.push({
          connectionId: candidate.connectionId,
          provider: candidate.provider,
          reason: err?.code ?? err?.message ?? 'PROVIDER_ERROR'
        });
      }
    }

    // If every eligible provider failed, fall back cleanly to deterministic engine
    if (!proposals.some(p => p.evaluation?.valid)) {
      const fallback = deterministicFallbackProposal({ taskType, redactedBrief, evidenceRefs });
      const result = {
        mode: 'deterministic_fallback',
        channelId,
        taskType,
        triggerEvent,
        sourceDigest,
        roundsExecuted: 1,
        fromCache: false,
        directorUsed: false,
        providersConsulted: [],
        failures,
        contrast: { totalProposals: 0, validProposals: 0, corroboratedEvidence: [], agreements: [], divergences: [], hasConflict: false },
        selected: {
          selectedProvider: fallback.provider,
          selectedConnectionId: null,
          modelVersion: fallback.modelVersion,
          score: 0.6,
          summary: fallback.summary,
          recommendations: fallback.recommendations,
          evidence: fallback.evidence,
          uncertainty: [...fallback.uncertainty, 'Todos los proveedores elegibles fallaron o agotaron cuota.'],
          corroboratedCount: 0,
          humanApprovalRequired: true
        },
        tokensUsedThisCall: totalTokens,
        costUsdThisCall: Number(totalCost.toFixed(6)),
        recordedAt: this.nowFn().toISOString()
      };
      this.auditLog.push({
        channelId, taskType, triggerEvent, sourceDigest, mode: result.mode,
        providers: [], failures: failures.length, tokensUsed: totalTokens, costUsd: result.costUsdThisCall,
        at: result.recordedAt
      });
      return result;
    }

    let roundsExecuted = 1;
    let contrast = this.contrastEvidence(proposals);

    // Optional Round 2: only if maxRounds === 2, conflict detected, and director is available with budget
    if (this.maxRounds === 2 && contrast.hasConflict) {
      const directorCandidate = eligibleOrder.find(c => c.provider === this.director) ?? eligibleOrder[0];
      const directorAdapter = directorCandidate ? this.adapters.get(directorCandidate.connectionId) : null;
      if (directorAdapter && directorCandidate.estimatedCostUsd <= remainingBudget) {
        let reservation = null;
        try {
          if (this.connectionManager) {
            reservation = await this.connectionManager.reserveBudget({
              connectionId: directorCandidate.connectionId,
              channelId,
              taskType,
              estimatedCostUsd: directorCandidate.estimatedCostUsd
            });
          }
          const synthesis = await directorAdapter.execute({
            channelId,
            taskType,
            redactedBrief,
            sourceDigest,
            evidenceRefs,
            context: { ...context, round1Proposals: proposals.map(p => ({ provider: p.provider, summary: p.response.summary, recommendations: p.response.recommendations })) },
            round: 2
          });
          const tokens = Number(synthesis?.tokensUsed ?? 0);
          const cost = Number(synthesis?.costUsd ?? directorCandidate.estimatedCostUsd ?? 0);
          totalTokens += tokens;
          totalCost += cost;
          if (reservation && this.connectionManager) {
            await this.connectionManager.commitUsage(reservation.reservationId, {
              tokensUsed: tokens,
              actualCostUsd: cost
            });
          }
          const evaluation = this.evaluateResponse(synthesis);
          proposals.push({
            connectionId: directorCandidate.connectionId,
            provider: directorCandidate.provider,
            modelVersion: synthesis?.modelVersion ?? directorCandidate.modelVersion,
            round: 2,
            response: synthesis,
            evaluation,
            tokensUsed: tokens,
            costUsd: cost
          });
          roundsExecuted = 2;
          contrast = this.contrastEvidence(proposals);
        } catch (err) {
          if (reservation && this.connectionManager) {
            await this.connectionManager.releaseReservation(reservation.reservationId);
          }
          failures.push({
            connectionId: directorCandidate.connectionId,
            provider: directorCandidate.provider,
            reason: `ROUND2_${err?.code ?? err?.message ?? 'ERROR'}`
          });
        }
      }
    }

    const selected = this.selectRecommendation(proposals, contrast) ?? {
      ...deterministicFallbackProposal({ taskType, redactedBrief, evidenceRefs }),
      selectedProvider: 'deterministic_engine',
      selectedConnectionId: null,
      score: 0.5,
      corroboratedCount: 0
    };

    const result = {
      mode: selected.selectedProvider === 'deterministic_engine' ? 'deterministic_fallback' : 'ai_collaborative',
      channelId,
      taskType,
      triggerEvent,
      sourceDigest,
      roundsExecuted,
      fromCache: false,
      directorUsed: proposals.some(p => p.provider === this.director),
      providersConsulted: [...new Set(proposals.map(p => p.provider))],
      failures,
      contrast,
      selected,
      tokensUsedThisCall: totalTokens,
      costUsdThisCall: Number(totalCost.toFixed(6)),
      recordedAt: this.nowFn().toISOString()
    };

    this.resultCache.set(cacheKey, result);
    if (this.cacheStore && typeof this.cacheStore.saveCachedInference === 'function') {
      await this.cacheStore.saveCachedInference(channelId, taskType, sourceDigest, result);
    }
    this.auditLog.push({
      channelId,
      taskType,
      triggerEvent,
      sourceDigest,
      mode: result.mode,
      providers: result.providersConsulted,
      tokensUsed: totalTokens,
      costUsd: result.costUsdThisCall,
      at: result.recordedAt
    });
    return result;
  }

  getIdleStatus() {
    return {
      status: 'idle',
      idleTokensConsumed: 0,
      idleCallsBlocked: this.idleCallsBlocked,
      cachedAnalyses: this.resultCache.size,
      totalAuditEntries: this.auditLog.length
    };
  }
}
