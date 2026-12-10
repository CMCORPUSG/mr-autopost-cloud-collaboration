import { randomUUID } from 'node:crypto';
import { requireThat } from '../core/errors.js';

/**
 * MR AUTOPOST CLOUD — Runtime Performance, Retention (24/48/72h) & Security Policy (Phase 09)
 *
 * - Single codebase supporting CLOUD (cPanel) and LOCAL (localhost, configurable data root).
 * - Zero heavy dependencies (no n8n, Redis, Docker, or video transcoding).
 * - Configurable temporary retention: 24, 48, or 72 hours (default 24h) per channel/batch.
 * - Pre-upload disk & bandwidth budget reservation respecting hosting limits.
 * - Idempotent cleanup ONLY when retention elapsed AND all dependent destinations are confirmed.
 * - Exceptional retention protection + sanitized alerts for failed/pending files (never silent delete).
 * - Strict instance/channel isolation & single active publisher lock for shared channels.
 */

export const RUNTIME_PROFILES = Object.freeze(['CLOUD', 'LOCAL']);
export const RETENTION_HOURS_OPTIONS = Object.freeze([24, 48, 72]);

const MB = 1024 * 1024;
const GB = 1024 * MB;

export function createRuntimeProfile({
  profile = 'CLOUD',
  instanceId,
  baseUrl = null,
  localDataRoot = process.env.MR_DATA_ROOT || process.cwd(),
  diskTotalBytes = 5 * GB,
  diskFreeReserveBytes = 1 * GB,
  maxTempMediaBytes = 2 * GB,
  monthlyBandwidthBudgetBytes = 5 * GB,
  maxHeavyTransferConcurrency = 1,
  defaultRetentionHours = 24,
  hostingVideoPolicyConfirmed = false
} = {}) {
  requireThat(RUNTIME_PROFILES.includes(profile), 'INVALID_PROFILE', 'Profile must be CLOUD or LOCAL');
  requireThat(typeof instanceId === 'string' && instanceId.length > 0, 'INVALID_INSTANCE', 'instanceId is required');
  requireThat(RETENTION_HOURS_OPTIONS.includes(defaultRetentionHours), 'INVALID_RETENTION',
    'Default retention must be 24, 48, or 72 hours');
  requireThat(maxHeavyTransferConcurrency >= 1 && maxHeavyTransferConcurrency <= 4,
    'INVALID_CONCURRENCY', 'Heavy transfer concurrency must be 1–4');

  const isLocal = profile === 'LOCAL';
  return Object.freeze({
    profile,
    instanceId,
    bindHost: isLocal ? '127.0.0.1' : '0.0.0.0',
    baseUrl: baseUrl ?? (isLocal ? 'http://127.0.0.1:4173' : null),
    localDataRoot: isLocal ? localDataRoot : null,
    directLocalReadPreferred: isLocal,
    neverDeleteUserOriginals: true,
    mediaProcessingAllowed: false, // No video rendering or transcoding on hosting
    heavyDependenciesAllowed: false, // No n8n, Redis, etc.
    diskTotalBytes,
    diskFreeReserveBytes,
    maxTempMediaBytes,
    monthlyBandwidthBudgetBytes,
    maxHeavyTransferConcurrency,
    defaultRetentionHours,
    hostingVideoPolicyConfirmed,
    cloudMediaTransferBlockedReason: (!isLocal && !hostingVideoPolicyConfirmed)
      ? 'HOSTING_VIDEO_POLICY_UNCONFIRMED'
      : null
  });
}

export class RetentionAndQuotaManager {
  constructor({ profileConfig, nowFn = () => new Date() } = {}) {
    requireThat(profileConfig && RUNTIME_PROFILES.includes(profileConfig.profile),
      'INVALID_PROFILE', 'Valid profileConfig required');
    this.config = profileConfig;
    this.nowFn = nowFn;
    this.diskUsedBytes = 0;
    this.bandwidthUsedBytes = 0;
    this.activeHeavyTransfers = 0;
    this.channelRetentionOverrides = new Map(); // channelId -> 24 | 48 | 72
    this.managedFiles = new Map(); // opaqueFileId -> record
    this.alerts = [];
    this.publisherLocks = new Map(); // `${channelId}:${platform}:${remoteAccountId}` -> { instanceId, claimedAt }
  }

  setChannelRetentionHours(channelId, hours) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    requireThat(RETENTION_HOURS_OPTIONS.includes(hours), 'INVALID_RETENTION',
      'Retention hours must be 24, 48, or 72');
    this.channelRetentionOverrides.set(channelId, hours);
    return { channelId, retentionHours: hours };
  }

  getRetentionHours(channelId, batchOverrideHours = null) {
    if (batchOverrideHours !== null && batchOverrideHours !== undefined) {
      requireThat(RETENTION_HOURS_OPTIONS.includes(batchOverrideHours), 'INVALID_RETENTION',
        'Batch retention hours must be 24, 48, or 72');
      return batchOverrideHours;
    }
    return this.channelRetentionOverrides.get(channelId) ?? this.config.defaultRetentionHours;
  }

  /**
   * Estimate disk + bidirectional bandwidth before accepting a batch transfer.
   * Refuses transfer if it compromises free disk margin, temp cap, bandwidth budget, or concurrency.
   */
  estimateAndCheckTransferBudget({
    fileBytes,
    destinationCount = 1,
    directBrowserToPlatform = false,
    expectedRetryFactor = 1.2
  }) {
    requireThat(Number.isFinite(fileBytes) && fileBytes >= 0, 'INVALID_SIZE', 'Valid fileBytes required');
    requireThat(Number.isInteger(destinationCount) && destinationCount >= 1, 'INVALID_DESTINATIONS',
      'destinationCount >= 1 required');

    if (directBrowserToPlatform) {
      return {
        allowed: true,
        route: 'direct_browser_to_platform',
        estimatedDiskBytes: 0,
        estimatedHostingBandwidthBytes: 0,
        blockers: []
      };
    }

    const blockers = [];
    if (this.config.profile === 'CLOUD' && !this.config.hostingVideoPolicyConfirmed) {
      blockers.push('HOSTING_VIDEO_POLICY_UNCONFIRMED');
    }

    const estimatedDiskBytes = fileBytes;
    const inboundBytes = fileBytes;
    const outboundBytes = Math.ceil(fileBytes * destinationCount * expectedRetryFactor);
    const estimatedHostingBandwidthBytes = inboundBytes + outboundBytes;

    const maxUsableDisk = Math.min(
      this.config.maxTempMediaBytes,
      Math.max(0, this.config.diskTotalBytes - this.config.diskFreeReserveBytes)
    );

    if (this.diskUsedBytes + estimatedDiskBytes > maxUsableDisk) {
      blockers.push('DISK_QUOTA_OR_RESERVE_EXCEEDED');
    }
    if (this.bandwidthUsedBytes + estimatedHostingBandwidthBytes > this.config.monthlyBandwidthBudgetBytes) {
      blockers.push('BANDWIDTH_BUDGET_EXCEEDED');
    }
    if (this.activeHeavyTransfers >= this.config.maxHeavyTransferConcurrency) {
      blockers.push('CONCURRENCY_LIMIT_REACHED');
    }

    return {
      allowed: blockers.length === 0,
      route: this.config.profile === 'LOCAL' ? 'local_managed_copy' : 'cloud_temp_relay',
      estimatedDiskBytes,
      estimatedHostingBandwidthBytes,
      remainingDiskBytes: Math.max(0, maxUsableDisk - this.diskUsedBytes),
      remainingBandwidthBytes: Math.max(0, this.config.monthlyBandwidthBudgetBytes - this.bandwidthUsedBytes),
      blockers
    };
  }

  /**
   * Register a managed temporary file (opaque ID, outside document root, never a user original).
   */
  registerManagedTempFile({
    channelId,
    batchId,
    byteCount,
    dependentDestinations = [],
    retentionHours = null,
    isUserOriginal = false
  }) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    requireThat(isUserOriginal !== true, 'ORIGINAL_FILE_MUST_NOT_BE_MANAGED_TEMP',
      'User originals must never be registered for automatic deletion');
    requireThat(Array.isArray(dependentDestinations) && dependentDestinations.length > 0,
      'DESTINATIONS_REQUIRED', 'At least one dependent destination is required');

    const budget = this.estimateAndCheckTransferBudget({
      fileBytes: byteCount,
      destinationCount: dependentDestinations.length,
      directBrowserToPlatform: false
    });
    requireThat(budget.allowed, budget.blockers[0] ?? 'QUOTA_EXCEEDED',
      `Transfer rejected by hosting/runtime policy: ${budget.blockers.join(', ')}`);

    const hours = this.getRetentionHours(channelId, retentionHours);
    const now = this.nowFn();
    const expiresAt = new Date(now.getTime() + hours * 3600_000).toISOString();
    const opaqueFileId = `tmp_${this.config.instanceId}_${randomUUID().replace(/-/g, '')}`;

    const record = {
      opaqueFileId,
      instanceId: this.config.instanceId,
      channelId,
      batchId,
      byteCount,
      retentionHours: hours,
      uploadedAt: now.toISOString(),
      expiresAt,
      activeJobIds: new Set(),
      dependentDestinations: dependentDestinations.map(d => ({
        platform: d.platform,
        status: d.status ?? 'prepared'
      })),
      exceptionalRetention: false,
      deleted: false,
      deletedAt: null,
      isUserOriginal: false
    };

    this.diskUsedBytes += byteCount;
    this.bandwidthUsedBytes += budget.estimatedHostingBandwidthBytes;
    this.managedFiles.set(opaqueFileId, record);

    return {
      opaqueFileId,
      channelId,
      retentionHours: hours,
      expiresAt,
      byteCount
    };
  }

  updateDestinationStatus(opaqueFileId, platform, status) {
    const file = this.managedFiles.get(opaqueFileId);
    requireThat(file && !file.deleted, 'NOT_FOUND', 'Managed temp file not found');
    const dest = file.dependentDestinations.find(d => d.platform === platform);
    requireThat(dest, 'NOT_FOUND', `Destination ${platform} not registered for file ${opaqueFileId}`);
    dest.status = status;
    return { opaqueFileId, platform, status };
  }

  attachActiveJob(opaqueFileId, jobId) {
    const file = this.managedFiles.get(opaqueFileId);
    requireThat(file && !file.deleted, 'NOT_FOUND', 'Managed temp file not found');
    file.activeJobIds.add(jobId);
  }

  detachActiveJob(opaqueFileId, jobId) {
    const file = this.managedFiles.get(opaqueFileId);
    if (file) file.activeJobIds.delete(jobId);
  }

  /**
   * Idempotent retention cleanup evaluator (safe for short cron ticks).
   * - Deletes ONLY when expired AND all dependent destinations === 'published_confirmed' AND 0 active jobs.
   * - Protects failed/pending/unconfirmed files with exceptionalRetention and emits sanitized alerts.
   */
  evaluateRetentionCleanup() {
    const now = this.nowFn();
    const deletedIds = [];
    const retainedActive = [];
    const exceptionalAlerts = [];

    for (const file of this.managedFiles.values()) {
      if (file.deleted) continue;
      if (new Date(file.expiresAt) > now) {
        retainedActive.push(file.opaqueFileId);
        continue;
      }

      const allConfirmed = file.dependentDestinations.every(d => d.status === 'published_confirmed');
      const hasActiveJobs = file.activeJobIds.size > 0;

      if (allConfirmed && !hasActiveJobs && !file.isUserOriginal) {
        file.deleted = true;
        file.deletedAt = now.toISOString();
        this.diskUsedBytes = Math.max(0, this.diskUsedBytes - file.byteCount);
        deletedIds.push(file.opaqueFileId);
      } else {
        file.exceptionalRetention = true;
        const pendingOrFailed = file.dependentDestinations.filter(d => d.status !== 'published_confirmed');
        const alert = {
          alertId: randomUUID(),
          instanceId: this.config.instanceId,
          channelId: file.channelId,
          opaqueFileId: file.opaqueFileId,
          reason: hasActiveJobs ? 'ACTIVE_JOBS_IN_PROGRESS' : 'DESTINATIONS_NOT_CONFIRMED',
          pendingDestinations: pendingOrFailed.map(d => ({ platform: d.platform, status: d.status })),
          retentionState: 'exceptional_retention',
          allowedActions: ['retry', 'reschedule', 'discard'],
          // Strictly sanitized: never includes secrets, tokens, or raw file content
          sanitized: true,
          createdAt: now.toISOString()
        };
        this.alerts.push(alert);
        exceptionalAlerts.push(alert);
      }
    }

    return {
      evaluatedAt: now.toISOString(),
      deletedIds,
      retainedActive,
      exceptionalAlerts,
      diskUsedBytes: this.diskUsedBytes
    };
  }

  /**
   * Explicit owner resolution for an exceptionally retained file (e.g. discard after review).
   */
  resolveExceptionalFile(opaqueFileId, { action, approvedBy }) {
    requireThat(typeof approvedBy === 'string' && approvedBy.length > 0, 'APPROVAL_REQUIRED', 'Owner approval required');
    requireThat(['retry', 'reschedule', 'discard'].includes(action), 'INVALID_ACTION',
      'Action must be retry, reschedule, or discard');
    const file = this.managedFiles.get(opaqueFileId);
    requireThat(file && !file.deleted, 'NOT_FOUND', 'Managed temp file not found');

    if (action === 'discard' && !file.isUserOriginal) {
      file.deleted = true;
      file.deletedAt = this.nowFn().toISOString();
      file.exceptionalRetention = false;
      this.diskUsedBytes = Math.max(0, this.diskUsedBytes - file.byteCount);
    }
    return { opaqueFileId, action, approvedBy, deleted: file.deleted };
  }

  /**
   * Enforce single active publisher responsibility per remote account across independent deployments.
   */
  claimPublisherResponsibility({ channelId, platform, remoteAccountId, instanceId = this.config.instanceId }) {
    const key = `${channelId}:${platform}:${remoteAccountId}`;
    const existing = this.publisherLocks.get(key);
    if (existing && existing.instanceId !== instanceId) {
      requireThat(false, 'CONCURRENT_PUBLISHER_LOCKED',
        `Remote account ${remoteAccountId} is actively owned by instance ${existing.instanceId}; execute formal handover first`);
    }
    const lock = { key, channelId, platform, remoteAccountId, instanceId, claimedAt: this.nowFn().toISOString() };
    this.publisherLocks.set(key, lock);
    return lock;
  }

  releasePublisherResponsibility({ channelId, platform, remoteAccountId, instanceId = this.config.instanceId }) {
    const key = `${channelId}:${platform}:${remoteAccountId}`;
    const existing = this.publisherLocks.get(key);
    if (!existing) return { released: false };
    requireThat(existing.instanceId === instanceId, 'FORBIDDEN', 'Only active owner instance may release lock');
    this.publisherLocks.delete(key);
    return { released: true, key };
  }
}
