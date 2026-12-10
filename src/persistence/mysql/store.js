import { randomUUID } from 'node:crypto';
import { transition } from '../../core/states.js';
import { requireThat } from '../../core/errors.js';
import { loadCapabilities } from './capability-loader.js';

function sqlDate(value) { return new Date(value).toISOString().slice(0, 23).replace('T', ' '); }
function utcDate(value) {
  if (value instanceof Date) return value;
  return new Date(`${String(value).replace(' ', 'T')}Z`);
}

/** mysql2-like pool is injected; no database connection or host assumption at import time. */
export class MySqlStore {
  constructor(pool) { this.pool = pool; }

  async loadCapabilityRegistry() {
    const [rows] = await this.pool.execute('SELECT * FROM capability_verifications');
    return loadCapabilities(rows);
  }

  async createOrGetPublication(plan, now = new Date()) {
    const p = plan.publication;
    const id = randomUUID();
    const date = sqlDate(now);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute(`INSERT INTO publications
        (id, channel_id, account_id, platform, format, state, idempotency_key, proposed_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE id = id`, [id, p.channelId, p.accountId, p.platform, p.format,
        p.state, p.idempotencyKey, p.scheduledFor ? sqlDate(p.scheduledFor) : null, date, date]);
      const [rows] = await connection.execute(
        'SELECT id, channel_id, account_id, platform, format, state, idempotency_key FROM publications WHERE idempotency_key = ?',
        [p.idempotencyKey]);
      requireThat(rows.length === 1 && rows[0].channel_id === p.channelId && rows[0].account_id === p.accountId,
        'IDEMPOTENCY_CONFLICT', 'Idempotency key belongs to another destination');
      await connection.commit();
      return { id: rows[0].id, created: rows[0].id === id, state: rows[0].state };
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  async enqueue(job) {
    const [result] = await this.pool.execute(`INSERT INTO jobs
      (id, channel_id, publication_id, kind, generation, state, due_at, attempts, created_at)
      VALUES (?, ?, ?, ?, ?, 'queued', ?, 0, ?) ON DUPLICATE KEY UPDATE id = id`,
    [job.id, job.channelId, job.publicationId, job.kind, job.generation ?? 0,
      sqlDate(job.dueAt), sqlDate(job.createdAt)]);
    return result.affectedRows === 1;
  }

  /** A new generation is allowed only after the previous one is terminal. */
  async rescheduleJob({ channelId, publicationId, kind, dueAt }, now = new Date()) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(`SELECT generation, state FROM jobs
        WHERE channel_id = ? AND publication_id = ? AND kind = ?
        ORDER BY generation DESC LIMIT 1 FOR UPDATE`, [channelId, publicationId, kind]);
      requireThat(!rows.length || ['done', 'action_required'].includes(rows[0].state),
        'JOB_STILL_ACTIVE', 'Active job cannot be rescheduled');
      const id = randomUUID();
      const generation = rows.length ? rows[0].generation + 1 : 0;
      await connection.execute(`INSERT INTO jobs
        (id, channel_id, publication_id, kind, generation, state, due_at, attempts, created_at)
        VALUES (?, ?, ?, ?, ?, 'queued', ?, 0, ?)`,
      [id, channelId, publicationId, kind, generation, sqlDate(dueAt), sqlDate(now)]);
      await connection.commit();
      return { id, generation };
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  /** Atomic UPDATE claim works without SKIP LOCKED; only one worker receives the token. */
  async claimDueJob(now = new Date(), ttlSeconds = 60) {
    requireThat(ttlSeconds > 0 && ttlSeconds <= 300, 'INVALID_LEASE', 'Invalid lease duration');
    const token = randomUUID();
    const expires = new Date(now.getTime() + ttlSeconds * 1000);
    let result;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        [result] = await this.pool.execute(`UPDATE jobs
          SET state = 'leased', lease_token = ?, lease_expires_at = ?, attempts = attempts + 1
          WHERE state = 'queued' AND due_at <= ? ORDER BY due_at, id LIMIT 1`,
        [token, sqlDate(expires), sqlDate(now)]);
        break;
      } catch (error) {
        if (!['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code) || attempt === 5) throw error;
        await new Promise(resolve => setTimeout(resolve, 5 * 2 ** attempt));
      }
    }
    if (!result.affectedRows) return null;
    const [rows] = await this.pool.execute('SELECT * FROM jobs WHERE lease_token = ?', [token]);
    return rows[0] ?? null;
  }

  async expireLeases(now = new Date()) {
    const [result] = await this.pool.execute(`UPDATE jobs SET state = 'reconcile', lease_token = NULL,
      lease_expires_at = NULL WHERE state = 'leased' AND lease_expires_at <= ?`, [sqlDate(now)]);
    return result.affectedRows;
  }

  async retryAfterReconciliation(channelId, jobId, evidence, now = new Date()) {
    requireThat(evidence?.source === 'official_api' && evidence.remoteStatus === 'absent' &&
      evidence.remoteId && evidence.observedAt &&
      now.getTime() - new Date(evidence.observedAt).getTime() >= -60000 &&
      now.getTime() - new Date(evidence.observedAt).getTime() <= 300000,
      'RECONCILIATION_REQUIRED', 'Official absence check is required');
    const [result] = await this.pool.execute(`UPDATE jobs SET state = 'queued'
      WHERE channel_id = ? AND id = ? AND state = 'reconcile'`, [channelId, jobId]);
    return result.affectedRows === 1;
  }

  async completeJob(channelId, jobId, leaseToken) {
    const [result] = await this.pool.execute(`UPDATE jobs SET state = 'done', lease_token = NULL,
      lease_expires_at = NULL WHERE channel_id = ? AND id = ? AND state = 'leased' AND lease_token = ?`,
    [channelId, jobId, leaseToken]);
    return result.affectedRows === 1;
  }

  async failJob(channelId, jobId, leaseToken, errorCode) {
    requireThat(/^[A-Z0-9_]{1,64}$/.test(errorCode), 'INVALID_ERROR_CODE', 'Safe error code required');
    const [result] = await this.pool.execute(`UPDATE jobs SET state = 'action_required',
      lease_token = NULL, lease_expires_at = NULL, last_error_code = ?
      WHERE channel_id = ? AND id = ? AND state = 'leased' AND lease_token = ?`,
    [errorCode, channelId, jobId, leaseToken]);
    return result.affectedRows === 1;
  }

  /** Store container identity and expiry atomically with its expiration job. */
  async recordContainer({ channelId, publicationId, containerId, createdAt,
    expiresAt, transferSessionExpiresAt }, now = new Date()) {
    requireThat(containerId && new Date(expiresAt) > now && new Date(createdAt) <= now,
      'INVALID_CONTAINER', 'Valid official container times are required');
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [publications] = await connection.execute(`SELECT * FROM publications
        WHERE channel_id = ? AND id = ? FOR UPDATE`, [channelId, publicationId]);
      requireThat(publications.length === 1 && publications[0].platform === 'instagram' &&
        publications[0].format === 'reel', 'UNSUPPORTED_TARGET', 'Only Instagram reel containers use this route');
      await connection.execute(`UPDATE publications SET container_id = ?, container_created_at = ?,
        container_expires_at = ?, transfer_session_expires_at = ?, updated_at = ?
        WHERE channel_id = ? AND id = ?`, [containerId, sqlDate(createdAt), sqlDate(expiresAt),
        transferSessionExpiresAt ? sqlDate(transferSessionExpiresAt) : null,
        sqlDate(now), channelId, publicationId]);
      const [previous] = await connection.execute(`SELECT generation FROM jobs WHERE channel_id = ?
        AND publication_id = ? AND kind = 'expire_container' ORDER BY generation DESC LIMIT 1`,
      [channelId, publicationId]);
      const generation = previous.length ? previous[0].generation + 1 : 0;
      await connection.execute(`INSERT INTO jobs (id, channel_id, publication_id, kind, generation,
        state, due_at, attempts, remote_reference_id, created_at)
        VALUES (?, ?, ?, 'expire_container', ?, 'queued', ?, 0, ?, ?)`,
      [randomUUID(), channelId, publicationId, generation, sqlDate(expiresAt), containerId, sqlDate(now)]);
      await connection.commit();
      return { generation };
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  async expireContainerJob(channelId, jobId, leaseToken, now = new Date()) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [jobs] = await connection.execute(`SELECT * FROM jobs WHERE channel_id = ? AND id = ?
        AND kind = 'expire_container' AND state = 'leased' AND lease_token = ? FOR UPDATE`,
      [channelId, jobId, leaseToken]);
      requireThat(jobs.length === 1, 'LEASE_MISMATCH', 'Expiration job lease is invalid');
      const job = jobs[0];
      const [publications] = await connection.execute(`SELECT * FROM publications
        WHERE channel_id = ? AND id = ? FOR UPDATE`, [channelId, job.publication_id]);
      requireThat(publications.length === 1, 'NOT_FOUND', 'Publication not found');
      const current = publications[0];
      const expired = current.container_id === job.remote_reference_id &&
        utcDate(current.container_expires_at) <= now &&
        ['awaiting_transfer', 'transferred', 'publication_pending'].includes(current.state);
      if (expired) {
        await connection.execute(`UPDATE publications SET state = 'action_required',
          version = version + 1, updated_at = ? WHERE channel_id = ? AND id = ?`,
        [sqlDate(now), channelId, current.id]);
        await connection.execute(`INSERT INTO publication_events
          (channel_id, publication_id, previous_state, next_state, evidence_source, occurred_at)
          VALUES (?, ?, ?, 'action_required', 'local_expiry', ?)`,
        [channelId, current.id, current.state, sqlDate(now)]);
      }
      await connection.execute(`UPDATE jobs SET state = 'done', lease_token = NULL,
        lease_expires_at = NULL WHERE channel_id = ? AND id = ?`, [channelId, jobId]);
      await connection.commit();
      return { expired };
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  async transitionPublication({ channelId, publicationId, next, evidence, actorId }, now = new Date()) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(`SELECT * FROM publications
        WHERE channel_id = ? AND id = ? FOR UPDATE`, [channelId, publicationId]);
      requireThat(rows.length === 1, 'NOT_FOUND', 'Publication not found in channel');
      const current = rows[0];
      const updated = transition({ state: current.state, remoteId: current.remote_id,
        remoteObservedAt: current.remote_observed_at ? utcDate(current.remote_observed_at).toISOString() : null },
      next, evidence, now);
      await connection.execute(`UPDATE publications SET state = ?, remote_id = ?, remote_observed_at = ?,
        version = version + 1, updated_at = ? WHERE channel_id = ? AND id = ?`,
      [updated.state, updated.remoteId, updated.remoteObservedAt ? sqlDate(updated.remoteObservedAt) : null,
        sqlDate(now), channelId, publicationId]);
      await connection.execute(`INSERT INTO publication_events
        (channel_id, publication_id, previous_state, next_state, remote_status, evidence_source, actor_id, occurred_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [channelId, publicationId, current.state, next,
        evidence?.remoteStatus ?? null, evidence?.source ?? null, actorId ?? null, sqlDate(now)]);
      await connection.commit();
      return updated;
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }
}
