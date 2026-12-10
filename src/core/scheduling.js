import { requireThat } from './errors.js';
import { requireCapability, requireCaptionLanguages, instagramContainerDeadline } from './capabilities.js';
import { newJob } from './queue.js';
import { State } from './states.js';

/** Metadata scheduling never implies that the platform accepted a schedule. */
export function planRemoteSchedule({ publication, account, capabilityRegistry, approved,
  consent, channelPaused, globalPaused, captions, now = new Date() }) {
  requireThat(approved === true, 'APPROVAL_REQUIRED', 'Editorial approval is required');
  requireThat(consent === true, 'CONSENT_REQUIRED', 'Destination consent is required');
  requireThat(channelPaused !== true && globalPaused !== true, 'PAUSED', 'Publishing is paused');
  requireThat(publication.state === State.TRANSFERRED, 'TRANSFER_REQUIRED',
    'Official transfer confirmation is required');
  requireThat(account.id === publication.accountId && account.channelId === publication.channelId &&
    account.platform === publication.platform &&
    account.active && !account.pausedAt && account.oauthStatus === 'valid' &&
    account.remoteId === account.verifiedRemoteId, 'DESTINATION_MISMATCH',
  'Destination identity, authorization or consent is invalid');
  requireThat(publication.scheduledFor && new Date(publication.scheduledFor) > now,
    'INVALID_SCHEDULE', 'A future schedule is required');
  requireThat(publication.platform === 'facebook' ||
    (publication.platform === 'youtube' && publication.format === 'short'),
  'REMOTE_SCHEDULING_UNSUPPORTED', 'This destination has no verified remote scheduling route');
  requireCapability(capabilityRegistry, publication.platform, publication.format, 'schedule');
  requireCaptionLanguages(publication.format, captions);
  return newJob({ channelId: publication.channelId, publicationId: publication.id,
    kind: 'schedule_remote', dueAt: now }, now);
}

/** Instagram's future publish is a local cron action, never a remote schedule claim. */
export function planLocalContainerPublish({ publication, account, capabilityRegistry, approved,
  consent, channelPaused, globalPaused, containerState, containerCreatedAt, now = new Date() }) {
  requireThat(publication.platform === 'instagram' && publication.format === 'reel',
    'UNSUPPORTED_TARGET', 'Only verified Instagram reel containers use this route');
  requireThat(approved === true && consent === true, 'APPROVAL_REQUIRED',
    'Approval and destination consent are required');
  requireThat(channelPaused !== true && globalPaused !== true && !account.pausedAt,
    'PAUSED', 'Publishing is paused');
  requireThat(account.id === publication.accountId && account.channelId === publication.channelId &&
    account.platform === publication.platform &&
    account.active && account.oauthStatus === 'valid' && account.remoteId === account.verifiedRemoteId,
  'DESTINATION_MISMATCH', 'Destination identity or authorization is invalid');
  requireThat(publication.state === State.TRANSFERRED && publication.remoteId &&
    containerState === 'FINISHED', 'CONTAINER_NOT_READY', 'Official container must be FINISHED');
  const capability = requireCapability(capabilityRegistry, 'instagram', 'reel', 'publish');
  requireThat(capability.localCronPublishing === true, 'CAPABILITY_DISABLED',
    'Local cron publishing has not been verified');
  const window = instagramContainerDeadline(containerCreatedAt, now);
  const due = new Date(publication.scheduledFor);
  requireThat(window.safe && Number.isFinite(due.getTime()) && due > now &&
    due < new Date(window.deadline), 'INSTAGRAM_CONTAINER_WINDOW',
  'Publish time must be inside the verified safe container window');
  return { nextState: State.PUBLICATION_PENDING,
    job: newJob({ channelId: publication.channelId, publicationId: publication.id,
      kind: 'publish_container', dueAt: due }, now) };
}
