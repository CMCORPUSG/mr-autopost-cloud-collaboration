import { requireThat } from './errors.js';
import { authorizeChannel, assertDestination } from './auth.js';
import { publicationKey } from './idempotency.js';
import { requireCapability, requireCaptionLanguages } from './capabilities.js';
import { State } from './states.js';

/** Pure planning path. It cannot contact platforms or AI providers. */
export function simulatePublication(input, context) {
  authorizeChannel({ actorId: context.actorId, channelId: input.channelId,
    memberships: context.memberships, requiredRole: 'editor' });
  assertDestination({ channelId: input.channelId, account: context.account, platform: input.platform });
  requireThat(context.account.id === input.accountId, 'DESTINATION_MISMATCH',
    'Destination account ID does not match');
  requireThat(/^[a-f0-9]{64}$/i.test(input.contentDigest ?? ''), 'INVALID_DIGEST',
    'A SHA-256 content digest is required');
  requireThat(input.consent === true, 'CONSENT_REQUIRED', 'Explicit destination consent is required');
  requireThat(context.channelPaused !== true && context.globalPaused !== true,
    'PAUSED', 'Publishing is paused');
  const key = publicationKey(input, context.idempotencySecret);
  const blockers = [];
  try {
    const capability = requireCapability(context.capabilities, input.platform, input.format, 'publish');
    if (capability.transfer === 'manual') blockers.push('MANUAL_TRANSFER_REQUIRED');
  }
  catch (error) { blockers.push(error.code); }
  if (input.format === 'short') {
    try { requireCaptionLanguages(input.format, input.captions); }
    catch (error) { blockers.push(error.code); }
  }
  if (context.account.oauthStatus !== 'valid') blockers.push('OAUTH_NOT_READY');
  if (context.account.verifiedRemoteId !== context.account.remoteId) blockers.push('ACCOUNT_NOT_VERIFIED');
  if (input.scheduledFor && (!Number.isFinite(new Date(input.scheduledFor).getTime()) ||
      new Date(input.scheduledFor) <= (context.now ?? new Date()))) blockers.push('INVALID_SCHEDULE');
  return {
    mode: 'simulation',
    publication: { channelId: input.channelId, platform: input.platform,
      accountId: input.accountId, format: input.format, state: State.PREPARED,
      idempotencyKey: key, scheduledFor: input.scheduledFor ?? null },
    eligibleForTransfer: blockers.length === 0,
    blockers,
    remoteAction: 'none',
    estimatedAdditionalCost: 0
  };
}
