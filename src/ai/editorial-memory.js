import { randomUUID } from 'node:crypto';
import { requireThat } from '../core/errors.js';

/**
 * MR AUTOPOST CLOUD — Independent Editorial Memory & Collaborative Learning (Phase 05)
 *
 * - Versioned, append-only editorial memory strictly isolated per channelId (+ platform + format).
 * - Official metric ingestion consumes ZERO AI tokens.
 * - Intelligent AI analysis (directed by Gemini with optional collaborators) activates
 *   ONLY on demand when sufficient new comparable evidence justifies it.
 * - Sanitizes external comments as untrusted data (anti-prompt-injection).
 * - Distinguishes correlation, hypothesis, and human-approved experiments.
 */

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/gi,
  /system\s*prompt/gi,
  /you\s+are\s+now\s+/gi,
  /<\s*script[^>]*>/gi
];

export function sanitizeExternalComment(rawText) {
  const clean = String(rawText ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
  let neutralized = clean;
  let flaggedInjection = false;
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(neutralized)) {
      flaggedInjection = true;
      neutralized = neutralized.replace(pattern, '[UNTRUSTED_TEXT_REDACTED]');
    }
  }
  return {
    text: neutralized,
    untrustedData: true,
    flaggedInjection
  };
}

export class EditorialMemoryEngine {
  constructor({
    instanceId = 'default-instance',
    brain = null,
    minEvidenceForAi = 3,
    nowFn = () => new Date()
  } = {}) {
    this.instanceId = instanceId;
    this.brain = brain;
    this.minEvidenceForAi = minEvidenceForAi;
    this.nowFn = nowFn;
    this.channels = new Map(); // channelId -> { outcomes, patterns, experiments, digests, lastLearningCount }
  }

  _ensureChannel(channelId) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    if (!this.channels.has(channelId)) {
      this.channels.set(channelId, {
        channelId,
        instanceId: this.instanceId,
        outcomes: [],
        patterns: [], // append-only versioned entries
        experiments: [],
        digests: [],
        lastLearningOutcomeCount: 0
      });
    }
    return this.channels.get(channelId);
  }

  /**
   * Record publication strategy metadata + official metrics outcome (0 AI tokens).
   * Never stores raw media, full scripts, or full SRT contents.
   */
  recordOutcome(channelId, outcome) {
    const store = this._ensureChannel(channelId);
    requireThat(outcome && typeof outcome === 'object', 'INVALID_OUTCOME', 'Outcome object required');
    requireThat(!outcome.channelId || outcome.channelId === channelId, 'CROSS_CHANNEL_DENIED',
      'Cross-channel outcome write is forbidden');
    requireThat(!outcome.rawMedia && !outcome.rawScript, 'MEDIA_PERSISTENCE_FORBIDDEN',
      'Only strategy metadata and official metrics may enter editorial memory');

    const safeComments = Array.isArray(outcome.audienceComments)
      ? outcome.audienceComments.map(sanitizeExternalComment)
      : [];

    const entry = {
      outcomeId: outcome.outcomeId ?? randomUUID(),
      channelId,
      publicationId: String(outcome.publicationId),
      platform: String(outcome.platform),
      format: String(outcome.format),
      topic: String(outcome.topic ?? 'general'),
      window: String(outcome.window ?? '7d'),
      strategyVersion: String(outcome.strategyVersion ?? 'v1'),
      hookStyle: outcome.hookStyle ?? 'standard',
      durationBucket: outcome.durationBucket ?? 'unknown',
      publishedHourUtc: Number.isInteger(outcome.publishedHourUtc) ? outcome.publishedHourUtc : null,
      metrics: {
        views: typeof outcome.views === 'number' ? outcome.views : null,
        retentionPct: typeof outcome.retentionPct === 'number' ? outcome.retentionPct : null,
        interactions: typeof outcome.interactions === 'number' ? outcome.interactions : null,
        followersDelta: typeof outcome.followersDelta === 'number' ? outcome.followersDelta : null,
        trafficType: outcome.trafficType ?? 'organic',
        source: outcome.metricSource ?? 'official_api',
        isFinal: outcome.isFinal !== false
      },
      safeComments,
      recordedAt: this.nowFn().toISOString()
    };

    store.outcomes.push(entry);
    return { recorded: true, outcomeId: entry.outcomeId, aiTokensConsumed: 0 };
  }

  /**
   * Deterministically compare outcomes within the same channel, platform, format, and window (0 AI tokens).
   */
  compareCohorts(channelId, { platform, format, window = '7d' }) {
    const store = this._ensureChannel(channelId);
    const cohort = store.outcomes.filter(o =>
      o.platform === platform &&
      o.format === format &&
      o.window === window &&
      o.metrics.trafficType !== 'paid'
    );

    if (cohort.length === 0) {
      return {
        channelId, platform, format, window,
        sampleSize: 0,
        baselineRetentionPct: 'N/D',
        baselineViews: 'N/D',
        positivePatterns: [],
        negativePatterns: [],
        aiTokensConsumed: 0
      };
    }

    const retVals = cohort.map(o => o.metrics.retentionPct).filter(v => typeof v === 'number');
    const viewVals = cohort.map(o => o.metrics.views).filter(v => typeof v === 'number');
    const avgRet = retVals.length ? retVals.reduce((a, b) => a + b, 0) / retVals.length : null;
    const avgViews = viewVals.length ? viewVals.reduce((a, b) => a + b, 0) / viewVals.length : null;

    // Group by hookStyle to detect candidate correlations
    const byHook = new Map();
    for (const item of cohort) {
      const group = byHook.get(item.hookStyle) ?? [];
      group.push(item);
      byHook.set(item.hookStyle, group);
    }

    const positivePatterns = [];
    const negativePatterns = [];
    for (const [hookStyle, items] of byHook.entries()) {
      const hookRets = items.map(i => i.metrics.retentionPct).filter(v => typeof v === 'number');
      if (!hookRets.length || avgRet === null) continue;
      const hookAvg = hookRets.reduce((a, b) => a + b, 0) / hookRets.length;
      const delta = Number((hookAvg - avgRet).toFixed(2));
      const pattern = {
        dimension: 'hookStyle',
        value: hookStyle,
        sampleSize: items.length,
        avgRetentionPct: Number(hookAvg.toFixed(2)),
        deltaVsCohortPct: delta,
        evidenceKind: 'correlation',
        confidence: items.length >= 10 ? 'moderate' : 'low'
      };
      if (delta >= 5) positivePatterns.push(pattern);
      else if (delta <= -5) negativePatterns.push(pattern);
    }

    return {
      channelId,
      platform,
      format,
      window,
      sampleSize: cohort.length,
      baselineRetentionPct: avgRet !== null ? Number(avgRet.toFixed(2)) : 'N/D',
      baselineViews: avgViews !== null ? Number(avgViews.toFixed(2)) : 'N/D',
      positivePatterns,
      negativePatterns,
      aiTokensConsumed: 0
    };
  }

  /**
   * Append a new versioned pattern to the channel's editorial memory (never overwrites prior history).
   */
  addPattern(channelId, { platform, format, summary, evidenceKind = 'hypothesis', sampleSize = 0, source = 'deterministic_cohort', weight = 1.0 }) {
    const store = this._ensureChannel(channelId);
    const existingVersions = store.patterns.filter(p => p.platform === platform && p.format === format && p.summary === summary);
    const entry = {
      patternId: randomUUID(),
      version: existingVersions.length + 1,
      channelId,
      platform,
      format,
      summary: String(summary),
      evidenceKind, // 'correlation' | 'hypothesis' | 'validated_experiment'
      sampleSize,
      source,
      status: 'pending', // 'pending' | 'validated' | 'adjusted' | 'discarded'
      recencyWeight: Number(Math.max(0.1, Math.min(1, weight)).toFixed(2)),
      createdAt: this.nowFn().toISOString()
    };
    store.patterns.push(entry);
    return entry;
  }

  /**
   * Owner review: validate, adjust, or discard a pattern (appends revision, preserves audit trail).
   */
  reviewPattern(channelId, patternId, { status, note = '', decayWeight = null }) {
    const store = this._ensureChannel(channelId);
    requireThat(['pending', 'validated', 'adjusted', 'discarded'].includes(status),
      'INVALID_STATUS', 'Invalid pattern status');
    const prev = store.patterns.find(p => p.patternId === patternId);
    requireThat(prev, 'NOT_FOUND', `Pattern ${patternId} not found in channel ${channelId}`);
    const next = {
      ...prev,
      patternId: randomUUID(),
      supersedes: prev.patternId,
      version: prev.version + 1,
      status,
      reviewNote: note,
      recencyWeight: decayWeight !== null ? Number(Math.max(0.1, Math.min(1, decayWeight)).toFixed(2)) : prev.recencyWeight,
      reviewedAt: this.nowFn().toISOString()
    };
    store.patterns.push(next);
    return next;
  }

  /**
   * Propose a comparable editorial experiment (requires explicit human approval before execution).
   */
  proposeExperiment(channelId, { platform, format, hypothesis, primaryMetric, evaluationCriteria }) {
    const store = this._ensureChannel(channelId);
    requireThat(hypothesis && primaryMetric && evaluationCriteria, 'INVALID_EXPERIMENT',
      'Hypothesis, primaryMetric and evaluationCriteria are required');
    const exp = {
      experimentId: randomUUID(),
      channelId,
      platform,
      format,
      hypothesis,
      primaryMetric,
      evaluationCriteria,
      status: 'awaiting_approval', // awaiting_approval | active | keep | adjust | discard
      approvedBy: null,
      approvedAt: null,
      resultSummary: null,
      createdAt: this.nowFn().toISOString()
    };
    store.experiments.push(exp);
    return exp;
  }

  approveExperiment(channelId, experimentId, approvedBy) {
    const store = this._ensureChannel(channelId);
    requireThat(typeof approvedBy === 'string' && approvedBy.length > 0, 'APPROVAL_REQUIRED', 'Approver required');
    const exp = store.experiments.find(e => e.experimentId === experimentId);
    requireThat(exp, 'NOT_FOUND', 'Experiment not found in this channel');
    exp.status = 'active';
    exp.approvedBy = approvedBy;
    exp.approvedAt = this.nowFn().toISOString();
    return { ...exp };
  }

  concludeExperiment(channelId, experimentId, { decision, resultSummary }) {
    const store = this._ensureChannel(channelId);
    requireThat(['keep', 'adjust', 'discard'].includes(decision), 'INVALID_DECISION',
      'Decision must be keep, adjust, or discard');
    const exp = store.experiments.find(e => e.experimentId === experimentId);
    requireThat(exp && exp.status === 'active', 'INVALID_EXPERIMENT_STATE', 'Experiment must be active');
    exp.status = decision;
    exp.resultSummary = String(resultSummary ?? '');
    exp.concludedAt = this.nowFn().toISOString();
    if (decision === 'keep') {
      this.addPattern(channelId, {
        platform: exp.platform,
        format: exp.format,
        summary: `Experimento validado (${exp.primaryMetric}): ${exp.hypothesis}`,
        evidenceKind: 'validated_experiment',
        sampleSize: 1,
        source: `experiment:${exp.experimentId}`,
        weight: 1.0
      });
    }
    return { ...exp };
  }

  /**
   * Run a learning cycle for a channel.
   * - Deterministic cohort analysis runs with 0 AI tokens.
   * - AI collaboration (Gemini director + optional helpers) activates ONLY when:
   *   useAi === true AND new comparable outcomes >= minEvidenceForAi AND brain is configured.
   */
  async runLearningCycle(channelId, { platform, format, window = '7d', language = 'es', useAi = false, maxBudgetUsd = 0, collaborative = false } = {}) {
    const store = this._ensureChannel(channelId);
    const newOutcomesCount = store.outcomes.length - store.lastLearningOutcomeCount;
    const cohort = this.compareCohorts(channelId, { platform, format, window });
    const resolvedLang = ['es', 'en', 'vi'].includes(String(language || '').toLowerCase()) ? String(language).toLowerCase() : 'es';

    const createdPatterns = [];
    for (const pos of cohort.positivePatterns) {
      createdPatterns.push(this.addPattern(channelId, {
        platform,
        format,
        summary: `Estilo "${pos.value}" superó el promedio de retención del cohorte en +${pos.deltaVsCohortPct}% (n=${pos.sampleSize}).`,
        evidenceKind: 'correlation',
        sampleSize: pos.sampleSize,
        source: 'deterministic_cohort'
      }));
    }

    let aiResult = null;
    let aiCalled = false;

    if (useAi && this.brain && newOutcomesCount >= this.minEvidenceForAi) {
      aiCalled = true;
      aiResult = await this.brain.collaborate({
        channelId,
        taskType: 'learning',
        triggerEvent: 'evidence_threshold_reached',
        language: resolvedLang,
        redactedBrief: `Aprendizaje editorial (${resolvedLang}) para ${platform}/${format} (${window}): muestra=${cohort.sampleSize}, retención promedio=${cohort.baselineRetentionPct}%, patrones positivos=${cohort.positivePatterns.length}, negativos=${cohort.negativePatterns.length}.`,
        evidenceRefs: [`cohort:${channelId}:${platform}:${format}:${window}:n${cohort.sampleSize}`],
        maxBudgetUsd,
        collaborative
      });
      if (aiResult?.selected?.summary) {
        createdPatterns.push(this.addPattern(channelId, {
          platform,
          format,
          summary: aiResult.selected.summary,
          evidenceKind: 'hypothesis',
          sampleSize: cohort.sampleSize,
          source: `ai:${aiResult.selected.selectedProvider}`
        }));
      }
      store.lastLearningOutcomeCount = store.outcomes.length;
    } else if (newOutcomesCount > 0) {
      store.lastLearningOutcomeCount = store.outcomes.length;
    }

    return {
      channelId,
      platform,
      format,
      window,
      newOutcomesEvaluated: newOutcomesCount,
      aiCalled,
      aiSkipReason: !useAi
        ? 'deterministic_only_requested'
        : (!this.brain ? 'no_brain_configured' : (newOutcomesCount < this.minEvidenceForAi ? 'insufficient_new_evidence' : null)),
      cohort,
      createdPatterns,
      aiResult,
      aiTokensConsumed: aiResult?.tokensUsedThisCall ?? 0,
      costUsd: aiResult?.costUsdThisCall ?? 0
    };
  }

  /**
   * Build a lightweight daily digest (America/Lima configurable).
   * If no new outcomes/patterns arrived, records "no_changes" with ZERO AI calls.
   */
  buildDailyDigest(channelId, { timezone = 'America/Lima' } = {}) {
    const store = this._ensureChannel(channelId);
    const now = this.nowFn();
    const dateLocal = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now);

    const lastDigest = store.digests[store.digests.length - 1] ?? null;
    const prevOutcomeCount = lastDigest?.outcomeCountSnapshot ?? 0;
    const prevPatternCount = lastDigest?.patternCountSnapshot ?? 0;
    const hasChanges = store.outcomes.length > prevOutcomeCount || store.patterns.length > prevPatternCount;

    const digest = {
      digestId: randomUUID(),
      channelId,
      dateLocal,
      timezone,
      status: hasChanges ? 'updated' : 'no_changes',
      newOutcomes: store.outcomes.length - prevOutcomeCount,
      newPatterns: store.patterns.length - prevPatternCount,
      activeExperiments: store.experiments.filter(e => e.status === 'active').length,
      pendingApprovals: store.experiments.filter(e => e.status === 'awaiting_approval').length,
      outcomeCountSnapshot: store.outcomes.length,
      patternCountSnapshot: store.patterns.length,
      aiTokensConsumed: 0,
      generatedAt: now.toISOString()
    };

    store.digests.push(digest);
    return digest;
  }

  /**
   * Export the complete isolated editorial memory for a single channel.
   */
  exportChannelMemory(channelId) {
    const store = this._ensureChannel(channelId);
    return {
      version: 'mr-editorial-memory-v1',
      instanceId: this.instanceId,
      channelId: store.channelId,
      exportedAt: this.nowFn().toISOString(),
      counts: {
        outcomes: store.outcomes.length,
        patterns: store.patterns.length,
        validatedPatterns: store.patterns.filter(p => p.status === 'validated').length,
        discardedPatterns: store.patterns.filter(p => p.status === 'discarded').length,
        experiments: store.experiments.length,
        digests: store.digests.length
      },
      outcomes: store.outcomes.map(o => ({ ...o })),
      patterns: store.patterns.map(p => ({ ...p })),
      experiments: store.experiments.map(e => ({ ...e })),
      digests: store.digests.map(d => ({ ...d }))
    };
  }
}
