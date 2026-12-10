import { randomUUID } from 'node:crypto';
import { requireThat } from './errors.js';

export const JobState = Object.freeze({ QUEUED: 'queued', LEASED: 'leased',
  RECONCILE: 'reconcile', DONE: 'done', ACTION_REQUIRED: 'action_required' });

export function newJob({ channelId, publicationId, kind, dueAt }, now = new Date()) {
  const due = new Date(dueAt);
  requireThat(Number.isFinite(due.getTime()), 'INVALID_DATE', 'Job due date is invalid');
  return { id: randomUUID(), channelId, publicationId, kind, state: JobState.QUEUED,
    dueAt: due.toISOString(), attempts: 0, leaseToken: null, leaseExpiresAt: null,
    createdAt: now.toISOString() };
}

export function leaseJob(job, now = new Date(), ttlSeconds = 60) {
  requireThat(job.state === JobState.QUEUED && new Date(job.dueAt) <= now,
    'JOB_NOT_DUE', 'Job is not available');
  requireThat(ttlSeconds > 0 && ttlSeconds <= 300, 'INVALID_LEASE', 'Lease must be 1–300 seconds');
  return { ...job, state: JobState.LEASED, attempts: job.attempts + 1,
    leaseToken: randomUUID(), leaseExpiresAt: new Date(now.getTime() + ttlSeconds * 1000).toISOString() };
}

/** An uncertain remote call must be reconciled before any retry. */
export function expireLease(job, now = new Date()) {
  requireThat(job.state === JobState.LEASED && new Date(job.leaseExpiresAt) <= now,
    'LEASE_NOT_EXPIRED', 'Lease is still active');
  return { ...job, state: JobState.RECONCILE, leaseToken: null, leaseExpiresAt: null };
}

export function releaseAfterReconciliation(job, evidence) {
  requireThat(job.state === JobState.RECONCILE, 'INVALID_JOB_STATE', 'Job is not awaiting reconciliation');
  requireThat(evidence?.source === 'official_api' && evidence?.remoteStatus === 'absent' &&
    evidence?.remoteId && evidence?.observedAt,
    'RECONCILIATION_REQUIRED', 'Official absence confirmation is required before retry');
  return { ...job, state: JobState.QUEUED };
}
