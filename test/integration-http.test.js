import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SimulationService } from '../src/integration/simulation-service.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { carouselDigest } from '../src/core/carousel.js';

const contentDigest = 'a'.repeat(64);
const principal = { id: 'user-a', memberships: [
  { userId: 'user-a', channelId: 'channel-a', role: 'owner', active: true }
] };
const account = { id: 'account-a', channelId: 'channel-a', platform: 'facebook',
  remoteId: 'fake-page', verifiedRemoteId: null, oauthStatus: 'missing', active: true };
const item = { target: 'fb_reel', accountId: 'account-a', contentDigest };
const batch = (channelId, items = [item]) => ({ channelId, approved: true, consent: true, items });

test('service rejects cross-channel access and source content fields', () => {
  const service = new SimulationService({ accounts: [account] });
  assert.throws(() => service.simulateBatch(principal, batch('channel-b')), { code: 'FORBIDDEN' });
  assert.throws(() => service.simulateBatch(principal, batch('channel-a', [
    { ...item, filename: 'secret.mp4' }])),
  { code: 'INVALID_REQUEST' });
  assert.throws(() => service.simulateBatch(principal, batch('channel-a', [
    { ...item, srt: 'original text' }])),
  { code: 'INVALID_REQUEST' });
  assert.throws(() => service.simulateBatch(principal, batch('channel-a', [
    { ...item, accountId: 'other-account' }])), { code: 'DESTINATION_MISMATCH' });
  assert.throws(() => service.simulateBatch(principal, { ...batch('channel-a'), consent: false }),
    { code: 'CONSENT_REQUIRED' });
  const first = service.simulateBatch(principal, batch('channel-a'));
  const again = service.simulateBatch(principal, batch('channel-a'));
  assert.equal(first.jobs[0].duplicate, false);
  assert.equal(again.jobs[0].duplicate, true);
  assert.equal(first.jobs[0].state, 'prepared');
  assert.equal(first.remoteAction, 'none');
  assert.equal(first.estimatedAdditionalCost, 0);
  assert.ok(first.jobs[0].blockers.includes('CAPABILITY_DISABLED'));
});

test('channel pause is scoped; global pause needs demo administrator', () => {
  const two = { ...principal, memberships: [...principal.memberships,
    { userId: 'user-a', channelId: 'channel-b', role: 'owner', active: true }] };
  const service = new SimulationService({ accounts: [account,
    { ...account, id: 'account-b', channelId: 'channel-b' }] });
  service.setPause(two, { scope: 'channel', channelId: 'channel-a', paused: true });
  assert.throws(() => service.simulateBatch(two, batch('channel-a')), { code: 'PAUSED' });
  assert.equal(service.simulateBatch(two, batch('channel-b', [
    { ...item, accountId: 'account-b' }])).jobs[0].state, 'prepared');
  assert.throws(() => service.setPause(two, { scope: 'global', paused: true }), { code: 'FORBIDDEN' });
});

test('batch validation is atomic and transfer offsets are monotonic', () => {
  const service = new SimulationService({ accounts: [account] });
  assert.throws(() => service.simulateBatch(principal, batch('channel-a', [item,
    { ...item, filename: 'original.mp4' }])), { code: 'INVALID_REQUEST' });
  assert.equal(service.listPublications(principal, 'channel-a').publications.length, 0);
  const job = service.simulateBatch(principal, batch('channel-a')).jobs[0];
  assert.equal(job.duplicate, false);
  const transfer = service.beginTransferSimulation(principal, { channelId: 'channel-a',
    idempotencyKey: job.idempotencyKey, byteCount: 10, chunkBytes: 4 });
  const confirm = (offset, length) => service.confirmChunkSimulation(principal, {
    sessionId: transfer.sessionId, offset, length });
  assert.equal(confirm(0, 4).confirmedOffset, 4);
  assert.equal(confirm(0, 4).duplicate, true);
  assert.throws(() => confirm(8, 2), { code: 'OFFSET_MISMATCH' });
  assert.equal(confirm(4, 4).confirmedOffset, 8);
  assert.equal(confirm(8, 2).confirmedOffset, 10);
  assert.throws(() => confirm(10, 1), { code: 'INVALID_CHUNK' });
  assert.throws(() => service.beginTransferSimulation({ id: 'other', memberships: [] },
    { channelId: 'channel-a', idempotencyKey: job.idempotencyKey,
      byteCount: 10, chunkBytes: 4 }), { code: 'FORBIDDEN' });
});

test('HTTP browser integration accepts metadata only and never claims a remote result', async t => {
  const server = createSimulationHttpServer({ demoOnly: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
  assert.equal(boot.status, 200);
  const { csrf, mode, authenticated } = await boot.json();
  assert.equal(mode, 'simulation');
  assert.equal(authenticated, false);
  const cookie = boot.headers.get('set-cookie').split(';')[0];
  const authGet = path => fetch(`${base}${path}`, { headers: { cookie } });
  const channels = await authGet('/api/v1/channels');
  assert.equal((await channels.json()).channels.length, 10);
  const capabilities = await authGet('/api/v1/capabilities');
  assert.equal((await capabilities.json()).mode, 'simulation');
  const post = (body, headers = {}) => fetch(`${base}/api/v1/simulations`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json',
      'x-csrf-token': csrf, ...headers }, body: JSON.stringify(body) });
  const digests = Array.from({ length: 10 }, (_, i) => String(i).repeat(64));
  const carousel = { target: 'ig_carrusel', accountId: 'sim-ig-demo',
    contentDigest: carouselDigest(digests),
    components: digests.map((digest, i) => ({ order: i + 1, digest })) };
  const plan = await post(batch('demo', [
    { ...item, accountId: 'sim-fb-demo' }, carousel
  ]));
  assert.equal(plan.status, 200);
  const result = await plan.json();
  assert.equal(result.jobs.length, 2);
  assert.ok(result.jobs.every(job => !['transferred', 'remote_scheduled', 'published_confirmed'].includes(job.state)));
  assert.equal(result.jobs[1].state, 'action_required');
  assert.ok(result.jobs[1].blockers.includes('MANUAL_OFFICIAL'));
  assert.equal((await post(batch('demo', [{ ...item, accountId: 'sim-fb-demo',
    originalScript: 'no' }]))).status, 400);
  assert.equal((await post(batch('demo', [{ ...carousel,
    contentDigest: contentDigest }]))).status, 400);
  assert.equal((await post(batch('demo', [{ ...item, accountId: 'sim-fb-demo' }]),
    { 'x-csrf-token': 'wrong' })).status, 403);
  const publications = await authGet('/api/v1/publications?channelId=demo');
  assert.equal((await publications.json()).publications.length, 2);
  assert.equal((await fetch(`${base}/src/app.js`)).status, 200);
  assert.equal((await fetch(`${base}/../README.md`)).status, 404);
  assert.equal((await fetch(`${base}/api/v1/unknown`)).status, 401);
});

test('simulation server has no filesystem write path or upload endpoint', () => {
  assert.throws(() => createSimulationHttpServer(), /DEMO_ONLY/);
  const code = readFileSync(new URL('../src/integration/simulation-http.js', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /writeFile|createWriteStream|mkdtemp|uploads|multipart\/form-data/);
});
