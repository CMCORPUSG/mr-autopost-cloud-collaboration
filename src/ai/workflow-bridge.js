import { authorizeChannel } from '../core/auth.js';
import { defaultCapabilities, Platforms } from '../core/capabilities.js';
import { requireThat } from '../core/errors.js';
import { simulatePublication } from '../core/planner.js';
import { JobState, newJob, leaseJob, expireLease, releaseAfterReconciliation } from '../core/queue.js';
import { planRemoteSchedule, planLocalContainerPublish } from '../core/scheduling.js';
import { State, transition } from '../core/states.js';

/**
 * MR AUTOPOST CLOUD — MR Workflow Engine Integration Bridge (Phase 08)
 *
 * Reuses the existing core workflow engine (src/core/queue.js, states.js, planner.js,
 * scheduling.js, capabilities.js, auth.js) without introducing n8n, Redis, or a
 * duplicate job scheduler.
 *
 * Connects: Editorial Intelligence -> Preparation -> Human/Batch Approval ->
 * Simulation/Scheduling -> Official Transfer/Publish (or Manual Step) -> Metrics -> Learning.
 */

function detectManualRequirement(platform, format, capabilities) {
  if (platform === 'instagram' && format === 'photos') {
    return {
      requiresManualIntervention: true,
      reason: 'MANUAL_OFFICIAL_IG_CAROUSEL',
      instructions: 'Carrusel de Instagram (10 imágenes): publicar mediante flujo manual oficial para respetar política de almacenamiento y API.'
    };
  }
  const cap = capabilities?.[platform]?.formats?.[format];
  if (!capabilities?.[platform]?.enabled || !cap?.publish) {
    return {
      requiresManualIntervention: true,
      reason: 'CAPABILITY_NOT_VERIFIED_OR_DISABLED',
      instructions: `La capacidad oficial de publicación para ${platform}/${format} aún no está verificada o habilitada; usar flujo manual oficial.`
    };
  }
  if (cap.transfer === 'manual') {
    return {
      requiresManualIntervention: true,
      reason: 'MANUAL_TRANSFER_REQUIRED',
      instructions: `La transferencia para ${platform}/${format} requiere paso manual oficial.`
    };
  }
  return { requiresManualIntervention: false, reason: null, instructions: null };
}

export class WorkflowEngineBridge {
  constructor({
    capabilities = defaultCapabilities,
    idempotencySecret,
    channelAnalyzer = null,
    editorialMemory = null,
    maxConcurrentJobs = 1,
    nowFn = () => new Date()
  } = {}) {
    requireThat(typeof idempotencySecret === 'string' && idempotencySecret.length >= 16,
      'INVALID_SECRET', 'idempotencySecret (>=16 chars) is required');
    this.capabilities = capabilities;
    this.idempotencySecret = idempotencySecret;
    this.channelAnalyzer = channelAnalyzer;
    this.editorialMemory = editorialMemory;
    this.maxConcurrentJobs = maxConcurrentJobs;
    this.nowFn = nowFn;
    this.jobs = new Map(); // jobId -> job
    this.publications = new Map(); // idempotencyKey -> publication
    this.pausedChannels = new Set();
    this.globalPaused = false;
  }

  setChannelPause(channelId, paused) {
    if (paused) this.pausedChannels.add(channelId);
    else this.pausedChannels.delete(channelId);
  }

  setGlobalPause(paused) {
    this.globalPaused = Boolean(paused);
  }

  /**
   * Connect editorial proposals to MR Workflow Engine:
   * - Validates authorization, approval, consent, pause state, and owner-selected platforms.
   * - Calls src/core/planner.js#simulatePublication and enqueues via src/core/queue.js#newJob.
   * - Never creates jobs for unselected networks and never spends AI tokens.
   */
  approveAndPrepareBatch({
    actorId,
    memberships,
    channelId,
    approved,
    consent,
    accounts = [],
    proposals = [],
    requestedTargets = null // optional explicit filter; rejected if outside proposal.selectedPlatforms
  }) {
    requireThat(approved === true, 'APPROVAL_REQUIRED', 'Explicit batch/editorial approval is required');
    requireThat(consent === true, 'CONSENT_REQUIRED', 'Explicit destination consent is required');
    authorizeChannel({ actorId, channelId, memberships, requiredRole: 'editor' });
    requireThat(!this.globalPaused && !this.pausedChannels.has(channelId), 'PAUSED', 'Channel or global publishing is paused');

    // Validate all requested destinations before enqueuing any job.
    requireThat(Array.isArray(proposals) && (requestedTargets === null || Array.isArray(requestedTargets)), 'INVALID_REQUEST', 'Invalid proposal batch');
    for (const piece of proposals) {
      const selected = new Set(piece.selectedPlatforms ?? []);
      for (const platform of requestedTargets ?? selected) {
        requireThat(Platforms.includes(platform), 'UNSUPPORTED_PLATFORM', 'Unsupported platform');
        requireThat(selected.has(platform), 'UNSELECTED_DESTINATION_REJECTED', 'Destination was not selected by owner');
      }
    }
    const now = this.nowFn();
    const results = [];

    for (const piece of proposals) {
      const allowedPlatforms = new Set(piece.selectedPlatforms ?? []);
      const targetsToRun = requestedTargets
        ? requestedTargets
        : [...allowedPlatforms];

      for (const platform of targetsToRun) {
        requireThat(Platforms.includes(platform), 'UNSUPPORTED_PLATFORM', `Unsupported platform: ${platform}`);
        requireThat(allowedPlatforms.has(platform), 'UNSELECTED_DESTINATION_REJECTED',
          `Platform "${platform}" was not selected by owner for piece "${piece.pieceId}"`);

        const adaptation = piece.adaptations?.[platform];
        const format = adaptation?.format ?? (platform === 'youtube' ? 'short' : (piece.format === 'photos' ? 'photos' : 'reel'));
        const account = accounts.find(a => a.channelId === channelId && a.platform === platform && a.active);
        const manualCheck = detectManualRequirement(platform, format, this.capabilities);

        if (!account) {
          results.push({
            pieceId: piece.pieceId,
            platform,
            format,
            state: State.ACTION_REQUIRED,
            blockers: ['NO_ACCOUNT_CONFIGURED'],
            requiresManualIntervention: true,
            manualInstructions: `Vincular cuenta oficial autorizada de ${platform} para el canal ${channelId}.`,
            jobId: null,
            duplicate: false,
            remoteAction: 'none'
          });
          continue;
        }

        const plan = simulatePublication({
          channelId,
          accountId: account.id,
          platform,
          format,
          contentDigest: piece.contentDigest,
          captions: adaptation?.captionsStatus,
          consent: true,
          scheduledFor: piece.scheduleRecommendation?.slots?.find(s => s.platform === platform)?.recommendedUtc ?? null
        }, {
          actorId,
          memberships,
          account,
          capabilities: this.capabilities,
          idempotencySecret: this.idempotencySecret,
          channelPaused: this.pausedChannels.has(channelId),
          globalPaused: this.globalPaused,
          now
        });

        const key = plan.publication.idempotencyKey;
        const duplicate = this.publications.has(key);
        const finalState = manualCheck.requiresManualIntervention ? State.ACTION_REQUIRED : plan.publication.state;
        const blockers = manualCheck.requiresManualIntervention
          ? [...new Set([...plan.blockers, manualCheck.reason])]
          : plan.blockers;

        let job = null;
        if (!duplicate) {
          const pubRecord = {
            id: key,
            ...plan.publication,
            state: finalState,
            pieceId: piece.pieceId,
            blockers,
            requiresManualIntervention: manualCheck.requiresManualIntervention,
            manualInstructions: manualCheck.instructions
          };
          this.publications.set(key, pubRecord);

          // Enqueue using existing src/core/queue.js
          job = newJob({
            channelId,
            publicationId: key,
            kind: manualCheck.requiresManualIntervention ? 'manual_action' : 'prepare_transfer',
            dueAt: now
          }, now);
          if (manualCheck.requiresManualIntervention) {
            job.state = JobState.ACTION_REQUIRED;
          }
          this.jobs.set(job.id, job);
        }

        results.push({
          pieceId: piece.pieceId,
          platform,
          format,
          idempotencyKey: key,
          state: finalState,
          blockers,
          requiresManualIntervention: manualCheck.requiresManualIntervention,
          manualInstructions: manualCheck.instructions,
          jobId: job?.id ?? null,
          duplicate,
          remoteAction: 'none'
        });
      }
    }

    return {
      mode: 'workflow_bridge',
      channelId,
      approved: true,
      aiTokensConsumed: 0,
      estimatedAdditionalCost: 0,
      results
    };
  }

  /**
   * Schedule a transferred publication using existing src/core/scheduling.js helpers.
   */
  scheduleTransferredPublication({
    publication,
    account,
    approved,
    consent,
    captions,
    containerState = null,
    containerCreatedAt = null
  }) {
    const now = this.nowFn();
    if (publication.platform === 'instagram' && publication.format === 'reel') {
      const localPlan = planLocalContainerPublish({
        publication,
        account,
        capabilityRegistry: this.capabilities,
        approved,
        consent,
        channelPaused: this.pausedChannels.has(publication.channelId),
        globalPaused: this.globalPaused,
        containerState,
        containerCreatedAt,
        now
      });
      this.jobs.set(localPlan.job.id, localPlan.job);
      return { kind: 'local_container_cron', ...localPlan };
    }

    if (publication.platform === 'facebook' || (publication.platform === 'youtube' && publication.format === 'short')) {
      const job = planRemoteSchedule({
        publication,
        account,
        capabilityRegistry: this.capabilities,
        approved,
        consent,
        channelPaused: this.pausedChannels.has(publication.channelId),
        globalPaused: this.globalPaused,
        captions,
        now
      });
      this.jobs.set(job.id, job);
      return { kind: 'remote_schedule', job };
    }

    return {
      kind: 'manual_required',
      reason: 'REMOTE_SCHEDULING_UNSUPPORTED',
      instructions: `Programación remota oficial no verificada para ${publication.platform}/${publication.format}; completar manualmente.`
    };
  }

  /**
   * Lightweight cron tick: leases due jobs from existing queue with bounded concurrency.
   * Strictly ZERO AI inference during cron ticks!
   */
  runCronTick({ ttlSeconds = 60 } = {}) {
    const now = this.nowFn();
    const leased = [];
    const expired = [];

    if (this.globalPaused) {
      return { leased, expired, paused: true, aiTokensConsumed: 0 };
    }

    // 1. Move any expired active leases into RECONCILE (never auto-retry without reconciliation)
    for (const [id, job] of this.jobs.entries()) {
      if (job.state === JobState.LEASED && new Date(job.leaseExpiresAt) <= now) {
        const reconciled = expireLease(job, now);
        this.jobs.set(id, reconciled);
        expired.push(reconciled);
      }
    }

    // 2. Count currently active leases and enforce concurrency cap
    const activeLeases = [...this.jobs.values()].filter(j => j.state === JobState.LEASED).length;
    const availableSlots = Math.max(0, this.maxConcurrentJobs - activeLeases);

    // 3. Lease due queued jobs for non-paused channels
    for (const [id, job] of this.jobs.entries()) {
      if (leased.length >= availableSlots) break;
      if (job.state !== JobState.QUEUED) continue;
      if (this.pausedChannels.has(job.channelId)) continue;
      if (new Date(job.dueAt) > now) continue;
      const next = leaseJob(job, now, ttlSeconds);
      this.jobs.set(id, next);
      leased.push(next);
    }

    return { leased, expired, paused: false, aiTokensConsumed: 0 };
  }

  /**
   * Reconcile an expired lease using official API absence evidence before re-queuing.
   */
  reconcileExpiredJob(jobId, officialEvidence) {
    const job = this.jobs.get(jobId);
    requireThat(job, 'NOT_FOUND', `Job ${jobId} not found`);
    const requeued = releaseAfterReconciliation(job, officialEvidence);
    this.jobs.set(jobId, requeued);
    return requeued;
  }

  /**
   * Advance publication state using src/core/states.js#transition (requires official evidence for remote states).
   */
  advancePublicationState(idempotencyKey, nextState, evidence) {
    const pub = this.publications.get(idempotencyKey);
    requireThat(pub, 'NOT_FOUND', `Publication ${idempotencyKey} not found`);
    const updated = transition(pub, nextState, evidence, this.nowFn());
    this.publications.set(idempotencyKey, updated);
    return updated;
  }

  /**
   * Connect post-publication official metrics to ChannelAnalyzer & EditorialMemory (0 AI tokens).
   */
  async recordPublishedMetricsAndLearn(channelId, metricRecord, { triggerLearning = false, useAi = false, maxBudgetUsd = 0 } = {}) {
    if (this.channelAnalyzer) {
      this.channelAnalyzer.recordPublicationMetrics(channelId, metricRecord);
    }
    if (this.editorialMemory) {
      this.editorialMemory.recordOutcome(channelId, metricRecord);
    }
    let learning = null;
    if (triggerLearning && this.editorialMemory) {
      learning = await this.editorialMemory.runLearningCycle(channelId, {
        platform: metricRecord.platform,
        format: metricRecord.format,
        window: metricRecord.window ?? '7d',
        useAi,
        maxBudgetUsd
      });
    }
    return {
      ingested: true,
      learning,
      aiTokensConsumed: learning?.aiTokensConsumed ?? 0
    };
  }
}
