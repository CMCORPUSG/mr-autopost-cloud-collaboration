import { requireThat } from './errors.js';

export const State = Object.freeze({
  PREPARED: 'prepared',
  AWAITING_TRANSFER: 'awaiting_transfer',
  TRANSFERRED: 'transferred',
  REMOTE_SCHEDULED: 'remote_scheduled',
  PUBLICATION_PENDING: 'publication_pending',
  PUBLISHED_CONFIRMED: 'published_confirmed',
  ACTION_REQUIRED: 'action_required',
  BLOCKED: 'blocked',
  ERROR: 'error'
});

const transitions = Object.freeze({
  prepared: ['awaiting_transfer', 'action_required', 'blocked'],
  awaiting_transfer: ['transferred', 'action_required', 'blocked', 'error'],
  transferred: ['remote_scheduled', 'publication_pending', 'action_required', 'blocked', 'error'],
  remote_scheduled: ['publication_pending', 'published_confirmed', 'action_required', 'blocked', 'error'],
  publication_pending: ['published_confirmed', 'action_required', 'blocked', 'error'],
  published_confirmed: [],
  action_required: ['awaiting_transfer', 'transferred', 'blocked'],
  blocked: ['action_required'],
  error: ['action_required']
});

const remoteStates = new Set([State.TRANSFERRED, State.REMOTE_SCHEDULED, State.PUBLISHED_CONFIRMED]);

/** A remote state requires a positive observation from the official platform. */
export function transition(publication, next, evidence, now = new Date()) {
  requireThat(transitions[publication.state]?.includes(next), 'INVALID_TRANSITION',
    `${publication.state} -> ${next} is not permitted`);
  if (remoteStates.has(next)) {
    requireThat(evidence?.source === 'official_api' && evidence?.remoteId && evidence?.observedAt,
      'REMOTE_EVIDENCE_REQUIRED', 'Official remote observation is required');
    requireThat(Number.isFinite(new Date(evidence.observedAt).getTime()),
      'INVALID_REMOTE_EVIDENCE', 'Remote observation time is invalid');
    const observationAge = now.getTime() - new Date(evidence.observedAt).getTime();
    requireThat(observationAge >= -60000 && observationAge <= 300000,
      'STALE_REMOTE_EVIDENCE', 'Remote observation is outside the five-minute freshness window');
    requireThat(!publication.remoteId || publication.remoteId === evidence.remoteId,
      'REMOTE_ID_MISMATCH', 'Remote publication identity changed');
    if (next === State.TRANSFERRED) {
      requireThat(evidence.remoteStatus === 'transferred', 'TRANSFER_EVIDENCE_REQUIRED',
        'Remote transfer confirmation is required');
    }
    if (next === State.REMOTE_SCHEDULED) {
      requireThat(evidence.remoteStatus === 'scheduled' && evidence.scheduledFor,
        'SCHEDULE_EVIDENCE_REQUIRED', 'Remote schedule confirmation is required');
      requireThat(Number.isFinite(new Date(evidence.scheduledFor).getTime()),
        'INVALID_REMOTE_EVIDENCE', 'Remote scheduled time is invalid');
      requireThat(new Date(evidence.scheduledFor) > now,
        'PAST_REMOTE_SCHEDULE', 'Remote schedule must be in the future');
    }
    if (next === State.PUBLISHED_CONFIRMED) {
      requireThat(evidence.remoteStatus === 'published', 'PUBLISH_EVIDENCE_REQUIRED',
        'Published remote status is required');
    }
  }
  return {
    ...publication,
    state: next,
    remoteId: evidence?.remoteId ?? publication.remoteId ?? null,
    remoteObservedAt: evidence?.observedAt ?? publication.remoteObservedAt ?? null,
    updatedAt: now.toISOString()
  };
}
