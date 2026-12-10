import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MySqlStore } from '../src/persistence/mysql/store.js';
import { requireCapability } from '../src/core/capabilities.js';

if (!process.env.MYSQL_TEST_URL) {
  test('MySQL integration requires MYSQL_TEST_URL', { skip: true }, () => {});
} else {
  test('MySQL migration, concurrent claims, idempotency and IG expiry', async () => {
    const mysql = await import('mysql2/promise');
    const url = new URL(process.env.MYSQL_TEST_URL);
    const config = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password), database: url.pathname.slice(1), timezone: 'Z',
      dateStrings: true, connectionLimit: 12,
      // CI uses an isolated loopback MySQL service. Production connections require verified TLS.
      allowPublicKeyRetrieval: url.hostname === '127.0.0.1' || url.hostname === 'localhost' };
    const setup = await mysql.createConnection({ ...config, multipleStatements: true });
    const schema = await readFile(new URL('../src/persistence/mysql/001_foundation.sql', import.meta.url), 'utf8');
    await setup.query(schema);
    await setup.end();
    const pool = mysql.createPool(config);
    const store = new MySqlStore(pool);
    const now = new Date('2026-12-01T12:00:00Z');
    const channelId = '00000000-0000-4000-8000-000000000001';
    const fbAccount = '00000000-0000-4000-8000-000000000002';
    const igAccount = '00000000-0000-4000-8000-000000000003';
    try {
      await pool.execute(`INSERT INTO channels (id, slug, display_name, created_at)
        VALUES (?, 'test-channel', 'Test Channel', '2026-12-01 00:00:00')`, [channelId]);
      for (const [id, platform] of [[fbAccount, 'facebook'], [igAccount, 'instagram']]) {
        await pool.execute(`INSERT INTO platform_accounts
          (id, channel_id, platform, remote_account_id, active, created_at)
          VALUES (?, ?, ?, ?, TRUE, '2026-12-01 00:00:00')`,
        [id, channelId, platform, `remote-${platform}`]);
      }
      const plan = { publication: { channelId, accountId: fbAccount, platform: 'facebook',
        format: 'reel', state: 'prepared', idempotencyKey: 'a'.repeat(64) } };
      const created = await Promise.all(Array.from({ length: 8 }, () => store.createOrGetPublication(plan, now)));
      assert.equal(new Set(created.map(row => row.id)).size, 1);
      assert.equal(created.filter(row => row.created).length, 1);
      const publicationId = created[0].id;
      const dueAt = now.toISOString();
      const jobs = Array.from({ length: 8 }, (_, i) => ({ id: `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        channelId, publicationId, kind: `test_${i}`, dueAt, createdAt: dueAt }));
      await Promise.all(jobs.map(job => store.enqueue(job)));
      const claimed = await Promise.all(Array.from({ length: 8 }, () => store.claimDueJob(now, 60)));
      assert.equal(claimed.filter(Boolean).length, 8);
      assert.equal(new Set(claimed.map(job => job.id)).size, 8);
      for (const job of claimed.slice(1)) {
        assert.equal(await store.completeJob(channelId, job.id, job.lease_token), true);
        assert.equal(await store.completeJob(channelId, job.id, job.lease_token), false);
      }
      const uncertain = claimed[0];
      assert.equal(await store.expireLeases(new Date(now.getTime() + 61000)), 1);
      await assert.rejects(() => store.retryAfterReconciliation(channelId, uncertain.id,
        { source: 'manual', remoteStatus: 'absent' }, new Date(now.getTime() + 61000)),
      { code: 'RECONCILIATION_REQUIRED' });
      assert.equal(await store.retryAfterReconciliation(channelId, uncertain.id,
        { source: 'official_api', remoteStatus: 'absent', remoteId: 'remote-media',
          observedAt: new Date(now.getTime() + 61000).toISOString() },
        new Date(now.getTime() + 61000)), true);
      const retried = await store.claimDueJob(new Date(now.getTime() + 61000), 60);
      assert.equal(retried.id, uncertain.id);
      assert.equal(await store.failJob(channelId, retried.id, retried.lease_token, 'REMOTE_UNKNOWN'), true);
      const generation = await store.rescheduleJob({ channelId, publicationId,
        kind: uncertain.kind, dueAt: new Date(now.getTime() + 120000) }, now);
      assert.equal(generation.generation, 1);
      const rescheduled = await store.claimDueJob(new Date(now.getTime() + 120000));
      assert.equal(rescheduled.id, generation.id);
      assert.equal(await store.completeJob(channelId, rescheduled.id, rescheduled.lease_token), true);

      await store.transitionPublication({ channelId, publicationId, next: 'awaiting_transfer' }, now);
      const evidence = { source: 'official_api', remoteId: 'fb-media-1', remoteStatus: 'transferred',
        observedAt: now.toISOString() };
      await store.transitionPublication({ channelId, publicationId, next: 'transferred', evidence }, now);
      await store.transitionPublication({ channelId, publicationId, next: 'publication_pending' }, now);
      const [[saved]] = await pool.execute(`SELECT remote_observed_at FROM publications
        WHERE channel_id = ? AND id = ?`, [channelId, publicationId]);
      assert.equal(saved.remote_observed_at, '2026-12-01 12:00:00.000');

      const igPlan = { publication: { channelId, accountId: igAccount, platform: 'instagram',
        format: 'reel', state: 'prepared', idempotencyKey: 'b'.repeat(64) } };
      const ig = await store.createOrGetPublication(igPlan, now);
      await store.transitionPublication({ channelId, publicationId: ig.id, next: 'awaiting_transfer' }, now);
      await store.transitionPublication({ channelId, publicationId: ig.id, next: 'transferred',
        evidence: { source: 'official_api', remoteId: 'ig-container-1', remoteStatus: 'transferred',
          observedAt: now.toISOString() } }, now);
      const expiry = new Date('2026-12-02T12:00:00Z');
      await store.recordContainer({ channelId, publicationId: ig.id, containerId: 'ig-container-1',
        createdAt: now, expiresAt: expiry }, now);
      const expiryJob = await store.claimDueJob(new Date(expiry.getTime() + 1000));
      assert.equal(expiryJob.kind, 'expire_container');
      assert.deepEqual(await store.expireContainerJob(channelId, expiryJob.id, expiryJob.lease_token,
        new Date(expiry.getTime() + 1000)), { expired: true });
      const [[expired]] = await pool.execute('SELECT state FROM publications WHERE id = ?', [ig.id]);
      assert.equal(expired.state, 'action_required');

      await pool.execute(`INSERT INTO capability_verifications
        (platform, format, action, enabled, transfer_method, remote_scheduling,
         local_cron_publishing, api_version, verified_at, source_url)
        VALUES ('instagram', 'reel', 'publish', TRUE, 'bounded_stream', FALSE, TRUE,
         'test-only', '2026-12-01 12:00:00', 'https://developers.facebook.com/test')`);
      const registry = await store.loadCapabilityRegistry();
      assert.equal(requireCapability(registry, 'instagram', 'reel', 'publish').localCronPublishing, true);
    } finally { await pool.end(); }
  });
}
