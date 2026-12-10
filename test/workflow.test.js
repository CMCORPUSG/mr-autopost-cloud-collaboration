import test from 'node:test';
import assert from 'node:assert/strict';
import { simulatePublication } from '../src/core/planner.js';
import { State, transition } from '../src/core/states.js';
import { planRemoteSchedule } from '../src/core/scheduling.js';
import { leaseJob, expireLease, releaseAfterReconciliation } from '../src/core/queue.js';
import { defaultCapabilities } from '../src/core/capabilities.js';
import { registerAiAdapter, registerPlatformAdapter } from '../src/core/adapters.js';

const now = new Date('2026-12-01T12:00:00Z');
const channelId = 'channel-a';
const account = { id: 'account-a', channelId, platform: 'youtube', active: true,
  oauthStatus: 'valid', remoteId: 'remote-account-a', verifiedRemoteId: 'remote-account-a' };
const input = { channelId, accountId: account.id, platform: 'youtube', format: 'short',
  contentDigest: 'c'.repeat(64), consent: true, captions: { es: 'confirmed', en: 'confirmed' },
  scheduledFor: '2026-12-02T12:00:00Z' };
const context = { actorId: 'editor-a', memberships: [{ userId: 'editor-a', channelId, role: 'editor', active: true }],
  account, capabilities: defaultCapabilities, idempotencySecret: 'test-hmac-key-with-more-than-32-characters', now };

test('integration: simulation, approval, remote evidence, schedule and uncertain retry', () => {
  const simulation = simulatePublication(input, context);
  assert.equal(simulation.eligibleForTransfer, false);
  assert.equal(simulation.remoteAction, 'none');
  assert.equal(simulation.publication.state, State.PREPARED);
  assert.throws(() => registerPlatformAdapter({ platform: 'youtube' }, defaultCapabilities),
    { code: 'CAPABILITY_DISABLED' });
  assert.throws(() => registerAiAdapter({ provider: 'gpt', propose() {} },
    { authorized: true, maxAdditionalCost: 0 }), { code: 'AI_DISABLED' });

  const registry = { ...defaultCapabilities, youtube: { enabled: true,
    formats: { short: { publish: true, schedule: true, transfer: 'direct',
      remoteScheduling: true, verifiedApiVersion: 'test-only', verifiedAt: now.toISOString() } } } };
  const eligible = simulatePublication(input, { ...context, capabilities: registry });
  assert.equal(eligible.eligibleForTransfer, true);
  const publication = { ...eligible.publication, id: 'publication-a' };
  const awaiting = transition(publication, State.AWAITING_TRANSFER, null, now);
  const transferred = transition(awaiting, State.TRANSFERRED,
    { source: 'official_api', remoteId: 'remote-media-a', remoteStatus: 'transferred',
      observedAt: now.toISOString() }, now);
  assert.throws(() => planRemoteSchedule({ publication: transferred, account,
    capabilityRegistry: registry, approved: true, consent: true, channelPaused: true,
    captions: input.captions, now }), { code: 'PAUSED' });
  const job = planRemoteSchedule({ publication: transferred, account,
    capabilityRegistry: registry, approved: true, consent: true,
    captions: input.captions, now });
  const leased = leaseJob(job, now, 30);
  assert.equal(leased.state, 'leased');
  const uncertain = expireLease(leased, new Date(now.getTime() + 30000));
  assert.throws(() => releaseAfterReconciliation(uncertain, { source: 'official_api',
    remoteStatus: 'unknown' }), { code: 'RECONCILIATION_REQUIRED' });
  assert.equal(releaseAfterReconciliation(uncertain, { source: 'official_api',
    remoteStatus: 'absent', remoteId: 'r1', observedAt: now.toISOString() }).state, 'queued');
});
