import { randomBytes } from 'node:crypto';
import { authorizeChannel } from '../core/auth.js';
import { defaultCapabilities } from '../core/capabilities.js';
import { DomainError, requireThat } from '../core/errors.js';
import { simulatePublication } from '../core/planner.js';
import { carouselDigest } from '../core/carousel.js';
import { randomUUID } from 'node:crypto';

export const TARGETS = Object.freeze({
  fb_reel: { platform: 'facebook', format: 'reel' },
  fb_fotos: { platform: 'facebook', format: 'photos' },
  ig_reel: { platform: 'instagram', format: 'reel' },
  ig_carrusel: { platform: 'instagram', format: 'photos', manual: true }
});

/** Demo-only in-memory control plane. No original content, file names or media bytes enter it. */
export class SimulationService {
  constructor({ accounts = [], capabilities = defaultCapabilities, secret = randomBytes(32).toString('hex') } = {}) {
    this.accounts = accounts;
    this.capabilities = capabilities;
    this.secret = secret;
    this.pausedAll = false;
    this.pausedChannels = new Set();
    this.seen = new Set();
    this.publications = new Map();
    this.transfers = new Map();
  }

  listChannels(principal) {
    return { mode: 'simulation', channels: principal.memberships.filter(m => m.active)
      .map(m => ({ id: m.channelId, role: m.role,
        paused: this.pausedAll || this.pausedChannels.has(m.channelId),
        accounts: this.accounts.filter(a => a.channelId === m.channelId)
          .map(a => ({ id: a.id, platform: a.platform, oauthStatus: a.oauthStatus })) })) };
  }

  listCapabilities() { return { mode: 'simulation', platforms: this.capabilities }; }

  listPublications(principal, channelId) {
    authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships,
      requiredRole: 'viewer' });
    return { mode: 'simulation', channelId,
      publications: [...(this.publications.get(channelId)?.values() ?? [])] };
  }

  setPause(principal, { scope, channelId, paused }) {
    requireThat(typeof paused === 'boolean', 'INVALID_REQUEST', 'Pause must be boolean');
    if (scope === 'global') {
      requireThat(principal.demoAdmin === true, 'FORBIDDEN', 'Global pause requires administrator');
      this.pausedAll = paused;
    } else {
      requireThat(scope === 'channel' && typeof channelId === 'string', 'INVALID_REQUEST', 'Invalid pause scope');
      authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships,
        requiredRole: 'owner' });
      if (paused) this.pausedChannels.add(channelId);
      else this.pausedChannels.delete(channelId);
    }
    return { mode: 'simulation', scope, channelId: scope === 'channel' ? channelId : null, paused };
  }

  simulateBatch(principal, request) {
    requireThat(request && Object.keys(request).sort().join(',') === 'approved,channelId,consent,items',
      'INVALID_REQUEST', 'Unexpected simulation fields');
    requireThat(request.approved === true, 'APPROVAL_REQUIRED', 'Editorial approval is required');
    requireThat(request.consent === true, 'CONSENT_REQUIRED', 'Destination consent is required');
    const { channelId, items } = request;
    authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships,
      requiredRole: 'editor' });
    requireThat(!this.pausedAll && !this.pausedChannels.has(channelId), 'PAUSED',
      'Publishing is paused');
    requireThat(Array.isArray(items) && items.length > 0 && items.length <= 64,
      'INVALID_REQUEST', 'Expected 1–64 simulation items');
    // Validate the whole batch before mutating deduplication or publication state.
    for (const item of items) {
      requireThat(item && ['accountId,contentDigest,target',
        'accountId,components,contentDigest,target'].includes(Object.keys(item).sort().join(',')) &&
        /^[a-f0-9]{64}$/i.test(item.contentDigest), 'INVALID_REQUEST',
      'Only account ID, target and SHA-256 digests are accepted');
      const target = TARGETS[item.target];
      requireThat(target, 'UNSUPPORTED_TARGET', 'Unknown simulation target');
      if (target.format === 'photos') {
        requireThat(Array.isArray(item.components) && item.components.length === 10 &&
          item.components.every((part, i) => part && Object.keys(part).sort().join(',') === 'digest,order' &&
            part.order === i + 1 && /^[a-f0-9]{64}$/.test(part.digest)),
        'INVALID_CAROUSEL', 'Ten ordered image digests are required');
        requireThat(carouselDigest(item.components.map(part => part.digest)) === item.contentDigest,
          'INVALID_CAROUSEL', 'Carousel digest does not match its ordered components');
      } else requireThat(!Object.hasOwn(item, 'components'), 'INVALID_REQUEST',
        'Video items cannot contain carousel components');
      const account = this.accounts.find(a => a.channelId === channelId && a.platform === target.platform);
      if (account) requireThat(account.id === item.accountId, 'DESTINATION_MISMATCH',
        'Destination account ID does not match the trusted account');
    }
    const jobs = items.map((item, index) => {
      const target = TARGETS[item.target];
      const account = this.accounts.find(a => a.channelId === channelId && a.platform === target.platform);
      if (!account) return { index, target: item.target, state: 'action_required',
        blockers: ['NO_ACCOUNT_CONFIGURED'], remoteAction: 'none', duplicate: false };
      const plan = simulatePublication({ channelId, accountId: account.id, platform: target.platform,
        format: target.format, contentDigest: item.contentDigest, consent: true },
      { actorId: principal.id, memberships: principal.memberships, account,
        capabilities: this.capabilities, idempotencySecret: this.secret,
        channelPaused: this.pausedChannels.has(channelId), globalPaused: this.pausedAll });
      const key = plan.publication.idempotencyKey;
      const duplicate = this.seen.has(key);
      this.seen.add(key);
      const summary = { index, target: item.target, state: target.manual ? 'action_required' : plan.publication.state,
        idempotencyKey: key, blockers: target.manual ? [...plan.blockers, 'MANUAL_OFFICIAL'] : plan.blockers,
        remoteAction: 'none', duplicate };
      const channelPublications = this.publications.get(channelId) ?? new Map();
      channelPublications.set(key, { idempotencyKey: key, target: item.target,
        state: summary.state, blockers: summary.blockers, remoteAction: 'none' });
      this.publications.set(channelId, channelPublications);
      return summary;
    });
    return { mode: 'simulation', remoteAction: 'none', estimatedAdditionalCost: 0, jobs };
  }

  beginTransferSimulation(principal, request) {
    const { channelId, idempotencyKey, byteCount, chunkBytes } = request ?? {};
    requireThat(Object.keys(request ?? {}).sort().join(',') === 'byteCount,channelId,chunkBytes,idempotencyKey' &&
      Number.isSafeInteger(byteCount) && byteCount >= 0 &&
      Number.isSafeInteger(chunkBytes) && chunkBytes > 0 && chunkBytes <= 4 * 1024 * 1024,
    'INVALID_REQUEST', 'Metadata-only transfer parameters are required');
    authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships,
      requiredRole: 'editor' });
    requireThat(this.publications.get(channelId)?.has(idempotencyKey), 'NOT_FOUND',
      'Publication is not in this channel');
    const sessionId = randomUUID();
    this.transfers.set(sessionId, { channelId, idempotencyKey, byteCount, chunkBytes,
      confirmedOffset: 0 });
    return { mode: 'simulation', sessionId, confirmedOffset: 0, maxChunkBytes: chunkBytes,
      remoteAction: 'none', transferState: 'metadata_only' };
  }

  confirmChunkSimulation(principal, request) {
    const { sessionId, offset, length } = request ?? {};
    requireThat(Object.keys(request ?? {}).sort().join(',') === 'length,offset,sessionId' &&
      Number.isSafeInteger(offset) && Number.isSafeInteger(length) && length > 0,
    'INVALID_REQUEST', 'Offset and length metadata are required');
    const transfer = this.transfers.get(sessionId);
    requireThat(transfer, 'NOT_FOUND', 'Simulation transfer session not found');
    authorizeChannel({ actorId: principal.id, channelId: transfer.channelId,
      memberships: principal.memberships, requiredRole: 'editor' });
    requireThat(length <= transfer.chunkBytes && offset + length <= transfer.byteCount,
      'INVALID_CHUNK', 'Chunk exceeds declared bounds');
    const duplicate = offset < transfer.confirmedOffset &&
      offset + length <= transfer.confirmedOffset;
    requireThat(offset === transfer.confirmedOffset || duplicate,
      'OFFSET_MISMATCH', 'Resume from the last confirmed offset');
    if (!duplicate) transfer.confirmedOffset += length;
    return { mode: 'simulation', sessionId, confirmedOffset: transfer.confirmedOffset,
      duplicate, remoteAction: 'none', transferState: 'metadata_only' };
  }
}

export function errorStatus(error) {
  if (!(error instanceof DomainError)) return 500;
  if (error.code === 'FORBIDDEN' || error.code === 'DESTINATION_MISMATCH') return 403;
  return 400;
}
