import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { hashPassword, verifyPassword, encryptCredential, decryptCredential } from '../src/core/auth.js';
import { State, transition } from '../src/core/states.js';
import { publicationKey } from '../src/core/idempotency.js';
import { defaultCapabilities, instagramContainerDeadline } from '../src/core/capabilities.js';
import { simulatePublication } from '../src/core/planner.js';
import { newJob, leaseJob, expireLease, releaseAfterReconciliation } from '../src/core/queue.js';
import { planRemoteSchedule, planLocalContainerPublish } from '../src/core/scheduling.js';

const secret = 'independent-test-secret-with-at-least-32-characters';
const digest = 'a'.repeat(64);
const now = new Date('2026-12-01T12:00:00Z');

function fixture(channelId = 'channel-0', actorId = 'user-0') {
  return {
    input: { channelId, platform: 'youtube', accountId: `account-${channelId}`,
      format: 'short', contentDigest: digest, consent: true,
      captions: { es: 'confirmed', en: 'confirmed' },
      scheduledFor: '2026-12-02T12:00:00Z' },
    context: { actorId, memberships: [{ userId: actorId, channelId, role: 'editor', active: true }],
      account: { id: `account-${channelId}`, channelId, platform: 'youtube', active: true,
        oauthStatus: 'valid', remoteId: `remote-${channelId}`, verifiedRemoteId: `remote-${channelId}` },
      capabilities: defaultCapabilities, idempotencySecret: secret, now }
  };
}

test('simulation isolates ten channels and performs no remote action', () => {
  const keys = new Set();
  for (let i = 0; i < 10; i++) {
    const { input, context } = fixture(`channel-${i}`, `user-${i}`);
    const result = simulatePublication(input, context);
    assert.equal(result.mode, 'simulation');
    assert.equal(result.publication.state, State.PREPARED);
    assert.equal(result.remoteAction, 'none');
    assert.equal(result.estimatedAdditionalCost, 0);
    assert.deepEqual(result.blockers, ['CAPABILITY_DISABLED']);
    keys.add(result.publication.idempotencyKey);
    assert.throws(() => simulatePublication(input, { ...context, actorId: `user-${(i + 1) % 10}` }),
      { code: 'FORBIDDEN' });
  }
  assert.equal(keys.size, 10);
});

test('destination ID is checked even within the same channel', () => {
  const { input, context } = fixture();
  assert.throws(() => simulatePublication({ ...input, accountId: 'another-account' }, context),
    { code: 'DESTINATION_MISMATCH' });
});

test('idempotency is stable and scoped to account and bytes', () => {
  const input = fixture().input;
  assert.equal(publicationKey(input, secret), publicationKey(input, secret));
  assert.notEqual(publicationKey(input, secret), publicationKey({ ...input, accountId: 'other' }, secret));
  assert.notEqual(publicationKey(input, secret), publicationKey({ ...input, contentDigest: 'b'.repeat(64) }, secret));
});

test('remote success needs official evidence and cannot be inferred from a local job', () => {
  const prepared = { state: State.PREPARED };
  const needsAction = transition(prepared, State.ACTION_REQUIRED, null, now);
  assert.throws(() => transition(needsAction, State.PUBLICATION_PENDING, null, now),
    { code: 'INVALID_TRANSITION' });
  const awaiting = transition(prepared, State.AWAITING_TRANSFER, null, now);
  assert.throws(() => transition(awaiting, State.TRANSFERRED, null, now),
    { code: 'REMOTE_EVIDENCE_REQUIRED' });
  const transferred = transition(awaiting, State.TRANSFERRED,
    { source: 'official_api', remoteId: 'r1', observedAt: now.toISOString(), remoteStatus: 'transferred' }, now);
  assert.throws(() => transition(transferred, State.REMOTE_SCHEDULED,
    { source: 'official_api', remoteId: 'r1', observedAt: now.toISOString() }, now),
  { code: 'SCHEDULE_EVIDENCE_REQUIRED' });
  const scheduled = transition(transferred, State.REMOTE_SCHEDULED,
    { source: 'official_api', remoteId: 'r1', observedAt: now.toISOString(),
      remoteStatus: 'scheduled', scheduledFor: '2026-12-02T12:00:00Z' }, now);
  assert.throws(() => transition(scheduled, State.PUBLISHED_CONFIRMED,
    { source: 'official_api', remoteId: 'r1', observedAt: now.toISOString(), remoteStatus: 'pending' }, now),
  { code: 'PUBLISH_EVIDENCE_REQUIRED' });
  assert.equal(transition(scheduled, State.PUBLISHED_CONFIRMED,
    { source: 'official_api', remoteId: 'r1', observedAt: now.toISOString(), remoteStatus: 'published' }, now).state,
  State.PUBLISHED_CONFIRMED);
  assert.throws(() => transition(transferred, State.REMOTE_SCHEDULED,
    { source: 'official_api', remoteId: 'r1', observedAt: now.toISOString(),
      remoteStatus: 'scheduled', scheduledFor: '2026-11-30T12:00:00Z' }, now),
  { code: 'PAST_REMOTE_SCHEDULE' });
  assert.throws(() => transition(transferred, State.REMOTE_SCHEDULED,
    { source: 'official_api', remoteId: 'r1', observedAt: '2026-11-30T12:00:00Z',
      remoteStatus: 'scheduled', scheduledFor: '2026-12-02T12:00:00Z' }, now),
  { code: 'STALE_REMOTE_EVIDENCE' });
});

test('expired lease cannot retry without official absence check', () => {
  const job = newJob({ channelId: 'c', publicationId: 'p', kind: 'schedule_remote', dueAt: now }, now);
  const leased = leaseJob(job, now, 30);
  const uncertain = expireLease(leased, new Date(now.getTime() + 30000));
  assert.equal(uncertain.state, 'reconcile');
  assert.throws(() => releaseAfterReconciliation(uncertain, { source: 'manual', remoteStatus: 'absent' }),
    { code: 'RECONCILIATION_REQUIRED' });
  assert.equal(releaseAfterReconciliation(uncertain,
    { source: 'official_api', remoteStatus: 'absent', remoteId: 'r1',
      observedAt: now.toISOString() }).state, 'queued');
});

test('password and credential envelope bind secrets to destination account', () => {
  const hash = hashPassword('a long test password');
  assert.equal(verifyPassword('a long test password', hash), true);
  assert.equal(verifyPassword('different password', hash), false);
  const key = randomBytes(32);
  const context = { channelId: 'c1', accountId: 'a1' };
  const envelope = encryptCredential('sensitive-token', key, context);
  assert.equal(decryptCredential(envelope, key, context), 'sensitive-token');
  assert.throws(() => decryptCredential(envelope, key, { channelId: 'c2', accountId: 'a1' }));
  assert.equal(JSON.stringify(envelope).includes('sensitive-token'), false);
});

test('Shorts need confirmed ES and EN captions before scheduling', () => {
  const { context } = fixture();
  const registry = { ...defaultCapabilities, youtube: { enabled: true,
    formats: { short: { schedule: true, transfer: 'manual', remoteScheduling: true,
      verifiedApiVersion: 'test-only', verifiedAt: now.toISOString() } } } };
  const publication = { id: 'p1', channelId: 'channel-0', accountId: 'account-channel-0',
    platform: 'youtube', format: 'short', state: State.TRANSFERRED,
    scheduledFor: '2026-12-02T12:00:00Z' };
  assert.throws(() => planRemoteSchedule({ publication, account: context.account,
    capabilityRegistry: registry, approved: true, consent: true,
    captions: { es: 'confirmed', en: 'selected' }, now }),
  { code: 'CAPTIONS_REQUIRED' });
  assert.equal(planRemoteSchedule({ publication, account: context.account, capabilityRegistry: registry,
    approved: true, consent: true, captions: { es: 'confirmed', en: 'confirmed' }, now }).kind, 'schedule_remote');
});

test('Instagram container stops before the safety deadline', () => {
  const created = '2026-12-01T00:00:00Z';
  assert.equal(instagramContainerDeadline(created, new Date('2026-12-01T00:01:00Z')).safe, true);
  assert.equal(instagramContainerDeadline(created, new Date('2026-12-01T19:59:00Z')).safe, true);
  assert.equal(instagramContainerDeadline(created, new Date('2026-12-01T20:00:00Z')).safe, false);
});

test('Instagram uses a local pending job, never remote scheduled', () => {
  const account = { id: 'ig-account', channelId: 'ig-channel', platform: 'instagram', active: true,
    oauthStatus: 'valid', remoteId: 'ig-remote', verifiedRemoteId: 'ig-remote' };
  const publication = { id: 'ig-post', accountId: account.id, channelId: account.channelId,
    platform: 'instagram', format: 'reel', state: State.TRANSFERRED,
    remoteId: 'container-1', scheduledFor: '2026-12-01T16:00:00Z' };
  const registry = { ...defaultCapabilities, instagram: { enabled: true,
    formats: { reel: { publish: true, schedule: true, transfer: 'bounded_stream',
      remoteScheduling: true, localCronPublishing: true,
      verifiedApiVersion: 'test-only', verifiedAt: now.toISOString() } } } };
  assert.throws(() => planRemoteSchedule({ publication, account, capabilityRegistry: registry,
    approved: true, consent: true, now }), { code: 'REMOTE_SCHEDULING_UNSUPPORTED' });
  const plan = planLocalContainerPublish({ publication, account, capabilityRegistry: registry,
    approved: true, consent: true, containerState: 'FINISHED',
    containerCreatedAt: '2026-12-01T10:00:00Z', now });
  assert.equal(plan.nextState, State.PUBLICATION_PENDING);
  assert.equal(plan.job.kind, 'publish_container');
  assert.throws(() => planLocalContainerPublish({ publication, account, capabilityRegistry: registry,
    approved: true, consent: true, containerState: 'IN_PROGRESS',
    containerCreatedAt: '2026-12-01T10:00:00Z', now }), { code: 'CONTAINER_NOT_READY' });
});
