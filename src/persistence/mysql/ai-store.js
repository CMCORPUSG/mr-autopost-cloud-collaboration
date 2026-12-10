import { randomUUID } from 'node:crypto';
import { encryptCredential, decryptCredential } from '../../core/auth.js';
import { requireThat } from '../../core/errors.js';

/**
 * MR AUTOPOST CLOUD — Persistent MariaDB/MySQL AI Store & Transactional Quota Ledger
 *
 * Uses InnoDB row-level locks (`SELECT ... FOR UPDATE`) with deadlock retry for:
 *   - Encrypted AI connections (AES-256-GCM bound to instanceId + channelScope + connectionId)
 *   - Atomic daily call/token/budget reservations across concurrent workers & shared org buckets
 *   - Crash/restart recovery of expired reservations (`expireStaleReservations`)
 *   - Persistent inference deduplication cache across restarts
 *   - Strict channel-isolated metrics, append-only editorial memory, and calendar items
 */

function sqlDate(value) {
  return new Date(value).toISOString().slice(0, 23).replace('T', ' ');
}

function periodDayUtc(date = new Date()) {
  return new Date(date).toISOString().slice(0, 10);
}

function usdToMicros(usd) {
  requireThat(typeof usd === 'number' && Number.isFinite(usd) && usd >= 0, 'INVALID_BUDGET', 'Budget/cost must be a finite non-negative number');
  const micros = Math.ceil(usd * 1_000_000 - 1e-9);
  requireThat(Number.isSafeInteger(micros), 'INVALID_BUDGET', 'Budget exceeds safe precision');
  return micros;
}

function microsToUsd(cents) {
  return Number((Number(cents ?? 0) / 1_000_000).toFixed(6));
}

function bucketKeyFor(conn) {
  if (conn.quota_scope === 'shared_org' && conn.billing_project_id) {
    return `shared:${conn.billing_project_id}`;
  }
  return `conn:${conn.connection_id}`;
}

export class MySqlAiStore {
  constructor(pool, { masterKey, instanceId = 'default-instance', nowFn = () => new Date() } = {}) {
    requireThat(pool && typeof pool.getConnection === 'function' && typeof pool.execute === 'function',
      'INVALID_POOL', 'mysql2-compatible pool is required');
    requireThat(Buffer.isBuffer(masterKey) && masterKey.length === 32,
      'INVALID_MASTER_KEY', '32-byte masterKey is required for AES-256-GCM');
    requireThat(typeof instanceId === 'string' && instanceId.length > 0,
      'INVALID_INSTANCE', 'instanceId is required');
    this.pool = pool;
    this.masterKey = masterKey;
    this.instanceId = instanceId;
    this.nowFn = nowFn;
  }

  _aad(channelScope, connectionId) {
    return { channelId: `${this.instanceId}:${channelScope}`, accountId: connectionId };
  }

  async _withTx(fn) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();
        const result = await fn(conn);
        await conn.commit();
        return result;
      } catch (err) {
        try { await conn.rollback(); } catch { /* ignore rollback error */ }
        if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(err?.code) && attempt < 5) {
          await new Promise(r => setTimeout(r, 10 * (attempt + 1)));
          continue;
        }
        throw err;
      } finally {
        conn.release();
      }
    }
  }

  /**
   * Persist an encrypted AI provider connection (never stores plaintext secrets).
   */
  async upsertConnection(config) {
    const now = this.nowFn();
    const connectionId = config.connectionId ?? randomUUID();
    const provider = String(config.provider ?? '');
    const authMode = String(config.authMode ?? 'api_byok');
    requireThat(provider.length > 0, 'INVALID_PROVIDER', 'provider required');
    requireThat(['api_byok', 'oauth_official', 'manual_briefing'].includes(authMode),
      'UNOFFICIAL_SESSION_FORBIDDEN', 'Only official auth modes are permitted');
    if (authMode === 'oauth_official') {
      requireThat(config.officialInferenceAuthorized === true, 'OAUTH_INFERENCE_NOT_AUTHORIZED',
        'OAuth identity login requires explicit official inference authorization');
    }
    const maxBudgetMicros = Math.floor(Number(config.maxBudgetUsd ?? 0) * 1_000_000 + 1e-9);
    requireThat(Number.isSafeInteger(maxBudgetMicros) && maxBudgetMicros >= 0, 'INVALID_BUDGET', 'Invalid budget');
    if (maxBudgetMicros > 0) {
      requireThat(config.spendAuthorized === true && typeof config.spendConsentId === 'string' && config.spendConsentId.length > 0,
        'SPEND_CONSENT_REQUIRED', 'Positive budget requires explicit spend consent');
    }

    const effectiveQuotaScope = (provider === 'gemini' || provider === 'antigravity') && !config.quotaScope
      ? 'shared_org'
      : (config.quotaScope ?? 'independent');
    const effectiveBillingProjectId = effectiveQuotaScope === 'shared_org'
      ? (config.billingProjectId ?? (provider === 'gemini' || provider === 'antigravity' ? 'google-gemini-default' : `shared-${provider}`))
      : null;

    const allowedChannels = Array.isArray(config.allowedChannels) ? [...new Set(config.allowedChannels)].sort() : null;
    const channelScope = allowedChannels && allowedChannels.length > 0 ? allowedChannels.join(',') : '*';

    let enc = null;
    if (config.secret) {
      requireThat(typeof config.secret === 'string' && config.secret.trim().length >= 8,
        'INVALID_SECRET', 'Valid credential required');
      enc = encryptCredential(config.secret, this.masterKey, this._aad(channelScope, connectionId));
    }

    requireThat(config.circumventProviderLimits !== true, 'TOS_EVASION_FORBIDDEN', 'Quota evasion forbidden');
    requireThat(Number.isSafeInteger(Number(config.dailyCallLimit ?? 100)) && Number(config.dailyCallLimit ?? 100) >= 0 && Number.isSafeInteger(Number(config.dailyTokenLimit ?? 250000)) && Number(config.dailyTokenLimit ?? 250000) >= 0, 'INVALID_QUOTA', 'Invalid quota');
    const nowSql = sqlDate(now);
    await this.pool.execute(`INSERT INTO ai_connections (
        connection_id, instance_id, provider, label, auth_mode, owner_label,
        official_inference_authorized, endpoint_url, capabilities_json, models_json,
        allowed_channels_json, channel_scope, quota_scope, billing_project_id,
        daily_call_limit, daily_token_limit, max_budget_microusd, spend_authorized,
        spend_consent_id, status, key_version, ciphertext, iv, auth_tag,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
`, [
      connectionId, this.instanceId, provider, config.label ?? `${provider}-${connectionId.slice(0, 6)}`,
      authMode, config.ownerLabel ?? 'owner', authMode === 'oauth_official',
      config.endpointUrl ?? null, JSON.stringify(config.capabilities ?? []), JSON.stringify(config.models ?? []),
      allowedChannels ? JSON.stringify(allowedChannels) : null, channelScope,
      effectiveQuotaScope, effectiveBillingProjectId,
      Number(config.dailyCallLimit ?? 100), Number(config.dailyTokenLimit ?? 250000),
      maxBudgetMicros, maxBudgetMicros > 0, maxBudgetMicros > 0 ? config.spendConsentId : null,
      enc ? enc.version : null,
      enc ? Buffer.from(enc.ciphertext, 'base64') : null,
      enc ? Buffer.from(enc.iv, 'base64') : null,
      enc ? Buffer.from(enc.tag, 'base64') : null,
      nowSql, nowSql
    ]);

    return this.getConnectionSummary(connectionId);
  }

  async resolveSecretForExecution(connectionId) {
    const [rows] = await this.pool.execute(
      `SELECT connection_id, channel_scope, status, key_version, ciphertext, iv, auth_tag
       FROM ai_connections WHERE instance_id = ? AND connection_id = ?`,
      [this.instanceId, connectionId]
    );
    const row = rows[0];
    requireThat(row && row.status !== 'revoked', 'CONNECTION_UNAVAILABLE', 'Connection missing or revoked');
    if (!row.ciphertext) return null;
    return decryptCredential({
      version: Number(row.key_version),
      ciphertext: Buffer.from(row.ciphertext).toString('base64'),
      iv: Buffer.from(row.iv).toString('base64'),
      tag: Buffer.from(row.auth_tag).toString('base64')
    }, this.masterKey, this._aad(row.channel_scope, row.connection_id));
  }

  async getConnectionSummary(connectionId) {
    const [rows] = await this.pool.execute(
      `SELECT connection_id, instance_id, provider, label, auth_mode, owner_label,
              capabilities_json, models_json, allowed_channels_json, quota_scope,
              billing_project_id, daily_call_limit, daily_token_limit, max_budget_microusd,
              spend_authorized, status, (ciphertext IS NOT NULL) AS has_secret,
              verified_at, revoked_at, created_at
       FROM ai_connections WHERE instance_id = ? AND connection_id = ?`,
      [this.instanceId, connectionId]
    );
    const r = rows[0];
    requireThat(r, 'NOT_FOUND', `Connection ${connectionId} not found`);
    return {
      connectionId: r.connection_id,
      instanceId: r.instance_id,
      provider: r.provider,
      label: r.label,
      authMode: r.auth_mode,
      ownerLabel: r.owner_label,
      capabilities: JSON.parse(r.capabilities_json || '[]'),
      models: JSON.parse(r.models_json || '[]'),
      allowedChannels: r.allowed_channels_json ? JSON.parse(r.allowed_channels_json) : null,
      quotaScope: r.quota_scope,
      billingProjectId: r.billing_project_id,
      dailyCallLimit: Number(r.daily_call_limit),
      dailyTokenLimit: Number(r.daily_token_limit),
      maxBudgetUsd: microsToUsd(r.max_budget_microusd),
      spendAuthorized: Boolean(r.spend_authorized),
      hasEncryptedSecret: Boolean(r.has_secret),
      status: r.status,
      verifiedAt: r.verified_at,
      revokedAt: r.revoked_at,
      createdAt: r.created_at
    };
  }

  async listConnections({ channelId = null, provider = null, includeRevoked = false } = {}) {
    const [rows] = await this.pool.execute(
      `SELECT connection_id, allowed_channels_json, provider, status
       FROM ai_connections WHERE instance_id = ?`,
      [this.instanceId]
    );
    const out = [];
    for (const r of rows) {
      if (!includeRevoked && r.status === 'revoked') continue;
      if (provider && r.provider !== provider) continue;
      if (channelId && r.allowed_channels_json) {
        const allowed = JSON.parse(r.allowed_channels_json);
        if (!allowed.includes(channelId)) continue;
      }
      out.push(await this.getConnectionSummary(r.connection_id));
    }
    return out;
  }

  async revokeConnection(connectionId) {
    const nowSql = sqlDate(this.nowFn());
    const [result] = await this.pool.execute(
      `UPDATE ai_connections
       SET status = 'revoked', ciphertext = NULL, iv = NULL, auth_tag = NULL,
           key_version = NULL, revoked_at = ?, updated_at = ?
       WHERE instance_id = ? AND connection_id = ?`,
      [nowSql, nowSql, this.instanceId, connectionId]
    );
    requireThat(result.affectedRows === 1, 'NOT_FOUND', `Connection ${connectionId} not found`);
    return this.getConnectionSummary(connectionId);
  }

  /**
   * Transactional quota + budget reservation in MariaDB/MySQL using row locks (`FOR UPDATE`).
   * Safe under high concurrency and across shared organization/billing buckets.
   */
  async checkEligibility({ connectionId, channelId, taskType = null, estimatedCostUsd = 0, estimatedTokens = 0 }) {
    if (!Number.isFinite(estimatedCostUsd) || estimatedCostUsd < 0 || !Number.isSafeInteger(estimatedTokens) || estimatedTokens < 0) return { eligible: false, reason: 'INVALID_USAGE_ESTIMATE' };
    const [rows] = await this.pool.execute('SELECT * FROM ai_connections WHERE instance_id = ? AND connection_id = ?', [this.instanceId, connectionId]);
    const conn = rows[0];
    if (!conn) return { eligible: false, reason: 'NOT_FOUND' };
    if (conn.status !== 'active') return { eligible: false, reason: 'CONNECTION_UNAVAILABLE' };
    if (conn.allowed_channels_json && !JSON.parse(conn.allowed_channels_json).includes(channelId)) return { eligible: false, reason: 'CHANNEL_NOT_AUTHORIZED' };
    const capabilities = JSON.parse(conn.capabilities_json || '[]');
    if (taskType && capabilities.length && !capabilities.includes(taskType)) return { eligible: false, reason: 'CAPABILITY_MISSING' };
    if (estimatedCostUsd > 0 && (!conn.spend_authorized || usdToMicros(estimatedCostUsd) > Number(conn.max_budget_microusd))) return { eligible: false, reason: 'BUDGET_EXCEEDED' };
    // reserveBudget enforces the authoritative locked ledger, including concurrent reservations.
    return { eligible: true, reason: 'OK' };
  }

  async reserveBudget({
    connectionId,
    channelId,
    taskType = 'general',
    estimatedCostUsd = 0,
    estimatedTokens = 0,
    ttlSeconds = 120
  }) {
    requireThat(Number.isFinite(estimatedTokens) && estimatedTokens >= 0, 'INVALID_USAGE', 'Invalid estimatedTokens');
    const estCostMicros = usdToMicros(Number(estimatedCostUsd ?? 0));
    const estTokens = Math.ceil(Number(estimatedTokens ?? 0));
    const now = this.nowFn();
    const day = periodDayUtc(now);
    const nowSql = sqlDate(now);
    const expSql = sqlDate(new Date(now.getTime() + ttlSeconds * 1000));

    return this._withTx(async (tx) => {
      const [connRows] = await tx.execute(
        `SELECT * FROM ai_connections WHERE instance_id = ? AND connection_id = ? FOR UPDATE`,
        [this.instanceId, connectionId]
      );
      const conn = connRows[0];
      requireThat(conn, 'NOT_FOUND', `Connection ${connectionId} not found`);
      requireThat(conn.status === 'active', `STATUS_${String(conn.status).toUpperCase()}`,
        `Connection ${connectionId} is not active`);
      if (conn.allowed_channels_json) {
        const allowed = JSON.parse(conn.allowed_channels_json);
        requireThat(allowed.includes(channelId), 'CHANNEL_NOT_AUTHORIZED', 'Channel not authorized for connection');
      }

      const caps = JSON.parse(conn.capabilities_json || '[]');
      requireThat(taskType === 'general' || !caps.length || caps.includes(taskType), 'CAPABILITY_MISSING', 'Capability not authorized');
      const bucketKey = bucketKeyFor(conn);
      await tx.execute(
        `INSERT IGNORE INTO ai_quota_ledger (
           instance_id, bucket_key, period_day, daily_call_limit, daily_token_limit,
           max_budget_microusd, calls_used, calls_reserved, tokens_used, tokens_reserved,
           spent_cost_microusd, reserved_cost_microusd, overrun_blocked, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, FALSE, ?)`,
        [this.instanceId, bucketKey, day, Number(conn.daily_call_limit), Number(conn.daily_token_limit),
          Number(conn.max_budget_microusd), nowSql]
      );

      const [ledgerRows] = await tx.execute(
        `SELECT * FROM ai_quota_ledger
         WHERE instance_id = ? AND bucket_key = ? AND period_day = ? FOR UPDATE`,
        [this.instanceId, bucketKey, day]
      );
      const ledger = ledgerRows[0];
      // A shared bucket cannot inherit a looser limit from the first connection.
      ledger.daily_call_limit = Math.min(Number(ledger.daily_call_limit), Number(conn.daily_call_limit));
      ledger.daily_token_limit = Math.min(Number(ledger.daily_token_limit), Number(conn.daily_token_limit));
      ledger.max_budget_microusd = Math.min(Number(ledger.max_budget_microusd), Number(conn.max_budget_microusd));
      requireThat(!ledger.overrun_blocked, 'STATUS_QUOTA_EXHAUSTED', 'Quota bucket blocked due to prior overrun');
      requireThat(Number(ledger.calls_used) + Number(ledger.calls_reserved) + 1 <= Number(ledger.daily_call_limit),
        'DAILY_CALL_QUOTA_EXCEEDED', 'Daily call quota exceeded');
      requireThat(Number(ledger.tokens_used) + Number(ledger.tokens_reserved) + estTokens <= Number(ledger.daily_token_limit),
        'DAILY_TOKEN_QUOTA_EXCEEDED', 'Daily token quota exceeded');
      if (estCostMicros > 0) {
        requireThat(Boolean(conn.spend_authorized) && Number(ledger.max_budget_microusd) > 0,
          'ZERO_BUDGET_POLICY', 'Spending is disabled (zero budget policy)');
        requireThat(Number(ledger.spent_cost_microusd) + Number(ledger.reserved_cost_microusd) + estCostMicros <= Number(ledger.max_budget_microusd),
          'BUDGET_EXCEEDED', 'Authorized budget exceeded');
      }

      await tx.execute(
        `UPDATE ai_quota_ledger
         SET calls_reserved = calls_reserved + 1,
             tokens_reserved = tokens_reserved + ?,
             reserved_cost_microusd = reserved_cost_microusd + ?,
             updated_at = ?
         WHERE instance_id = ? AND bucket_key = ? AND period_day = ?`,
        [estTokens, estCostMicros, nowSql, this.instanceId, bucketKey, day]
      );

      const reservationId = randomUUID();
      await tx.execute(
        `INSERT INTO ai_reservations (
           reservation_id, instance_id, connection_id, channel_id, bucket_key, period_day,
           task_type, estimated_tokens, estimated_cost_microusd, status, expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?)`,
        [reservationId, this.instanceId, connectionId, channelId, bucketKey, day,
          taskType, estTokens, estCostMicros, expSql, nowSql, nowSql]
      );

      return {
        reservationId,
        connectionId,
        channelId,
        bucketKey,
        periodDay: day,
        estimatedTokens: estTokens,
        estimatedCostUsd: microsToUsd(estCostMicros),
        status: 'reserved'
      };
    });
  }

  /**
   * Atomically commit actual usage and detect/block any overrun against authorized limits.
   */
  async commitUsage(reservationId, { tokensUsed = 0, actualCostUsd = 0 } = {}) {
    requireThat(Number.isFinite(tokensUsed) && tokensUsed >= 0, 'INVALID_USAGE', 'Invalid tokensUsed');
    const actualCostMicros = usdToMicros(Number(actualCostUsd ?? 0));
    const actualTokens = Math.ceil(Number(tokensUsed ?? 0));
    const nowSql = sqlDate(this.nowFn());

    return this._withTx(async (tx) => {
      const [resRows] = await tx.execute(
        `SELECT * FROM ai_reservations WHERE instance_id = ? AND reservation_id = ? FOR UPDATE`,
        [this.instanceId, reservationId]
      );
      const res = resRows[0];
      requireThat(res && res.status === 'reserved', 'INVALID_RESERVATION', 'Active reservation required');

      const [ledgerRows] = await tx.execute(
        `SELECT * FROM ai_quota_ledger
         WHERE instance_id = ? AND bucket_key = ? AND period_day = ? FOR UPDATE`,
        [this.instanceId, res.bucket_key, res.period_day]
      );
      const ledger = ledgerRows[0];
      const nextCallsUsed = Number(ledger.calls_used) + 1;
      const nextTokensUsed = Number(ledger.tokens_used) + actualTokens;
      const nextSpentMicros = Number(ledger.spent_cost_microusd) + actualCostMicros;
      const overrun = nextSpentMicros > Number(ledger.max_budget_microusd) ||
        nextTokensUsed > Number(ledger.daily_token_limit);

      await tx.execute(
        `UPDATE ai_quota_ledger
         SET calls_used = ?,
             calls_reserved = GREATEST(0, calls_reserved - 1),
             tokens_used = ?,
             tokens_reserved = GREATEST(0, tokens_reserved - ?),
             spent_cost_microusd = ?,
             reserved_cost_microusd = GREATEST(0, reserved_cost_microusd - ?),
             overrun_blocked = IF(? = 1, TRUE, overrun_blocked),
             updated_at = ?
         WHERE instance_id = ? AND bucket_key = ? AND period_day = ?`,
        [nextCallsUsed, nextTokensUsed, Number(res.estimated_tokens), nextSpentMicros,
          Number(res.estimated_cost_microusd), overrun ? 1 : 0, nowSql,
          this.instanceId, res.bucket_key, res.period_day]
      );

      await tx.execute(
        `UPDATE ai_reservations
         SET status = 'committed', actual_tokens = ?, actual_cost_microusd = ?, updated_at = ?
         WHERE instance_id = ? AND reservation_id = ?`,
        [actualTokens, actualCostMicros, nowSql, this.instanceId, reservationId]
      );

      return {
        committed: true,
        reservationId,
        tokensUsed: actualTokens,
        actualCostUsd: microsToUsd(actualCostMicros),
        overrunBlocked: overrun
      };
    });
  }

  /**
   * Release a reservation (e.g. when a provider call fails before consuming quota).
   */
  async releaseReservation(reservationId) {
    const nowSql = sqlDate(this.nowFn());
    return this._withTx(async (tx) => {
      const [resRows] = await tx.execute(
        `SELECT * FROM ai_reservations WHERE instance_id = ? AND reservation_id = ? FOR UPDATE`,
        [this.instanceId, reservationId]
      );
      const res = resRows[0];
      if (!res || res.status !== 'reserved') return { released: false };

      await tx.execute(
        `UPDATE ai_quota_ledger
         SET calls_reserved = GREATEST(0, calls_reserved - 1),
             tokens_reserved = GREATEST(0, tokens_reserved - ?),
             reserved_cost_microusd = GREATEST(0, reserved_cost_microusd - ?),
             updated_at = ?
         WHERE instance_id = ? AND bucket_key = ? AND period_day = ?`,
        [Number(res.estimated_tokens), Number(res.estimated_cost_microusd), nowSql,
          this.instanceId, res.bucket_key, res.period_day]
      );

      await tx.execute(
        `UPDATE ai_reservations SET status = 'released', updated_at = ?
         WHERE instance_id = ? AND reservation_id = ?`,
        [nowSql, this.instanceId, reservationId]
      );
      return { released: true, reservationId };
    });
  }

  /**
   * Crash/restart recovery: release reservations whose TTL expired without committing.
   */
  async expireStaleReservations(now = this.nowFn()) {
    const nowSql = sqlDate(now);
    return this._withTx(async (tx) => {
      const [staleRows] = await tx.execute(
        `SELECT reservation_id, bucket_key, period_day, estimated_tokens, estimated_cost_microusd
         FROM ai_reservations
         WHERE instance_id = ? AND status = 'reserved' AND expires_at <= ? FOR UPDATE`,
        [this.instanceId, nowSql]
      );
      for (const res of staleRows) {
        await tx.execute(
          `UPDATE ai_quota_ledger
           SET calls_reserved = GREATEST(0, calls_reserved - 1),
               tokens_reserved = GREATEST(0, tokens_reserved - ?),
               reserved_cost_microusd = GREATEST(0, reserved_cost_microusd - ?),
               updated_at = ?
           WHERE instance_id = ? AND bucket_key = ? AND period_day = ?`,
          [Number(res.estimated_tokens), Number(res.estimated_cost_microusd), nowSql,
            this.instanceId, res.bucket_key, res.period_day]
        );
        await tx.execute(
          `UPDATE ai_reservations SET status = 'expired', updated_at = ?
           WHERE instance_id = ? AND reservation_id = ?`,
          [nowSql, this.instanceId, res.reservation_id]
        );
      }
      return { expiredCount: staleRows.length };
    });
  }

  async getLedgerSnapshot(bucketKey, day = periodDayUtc(this.nowFn())) {
    const [rows] = await this.pool.execute(
      `SELECT * FROM ai_quota_ledger WHERE instance_id = ? AND bucket_key = ? AND period_day = ?`,
      [this.instanceId, bucketKey, day]
    );
    return rows[0] ?? null;
  }

  /** Persistent deduplication cache across restarts. */
  async getCachedInference(channelId, taskType, sourceDigest) {
    const [rows] = await this.pool.execute(
      `SELECT result_json, expires_at FROM ai_inference_cache
       WHERE instance_id = ? AND channel_id = ? AND task_type = ? AND source_digest = ?`,
      [this.instanceId, channelId, taskType, sourceDigest]
    );
    const row = rows[0];
    if (!row) return null;
    if (row.expires_at && new Date(`${String(row.expires_at).replace(' ', 'T')}Z`) <= this.nowFn()) return null;
    return JSON.parse(row.result_json);
  }

  async saveCachedInference(channelId, taskType, sourceDigest, result, ttlHours = 24) {
    const now = this.nowFn();
    const expires = ttlHours ? sqlDate(new Date(now.getTime() + ttlHours * 3600_000)) : null;
    await this.pool.execute(
      `INSERT INTO ai_inference_cache (instance_id, channel_id, task_type, source_digest, result_json, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE result_json = VALUES(result_json), expires_at = VALUES(expires_at)`,
      [this.instanceId, channelId, taskType, sourceDigest, JSON.stringify(result), sqlDate(now), expires]
    );
  }

  /** Channel-isolated official metric persistence (0 AI tokens). */
  async recordMetricSnapshot(channelId, record) {
    requireThat(!record.channelId || record.channelId === channelId, 'CROSS_CHANNEL_DENIED', 'Channel mismatch');
    const id = randomUUID();
    const nowSql = sqlDate(this.nowFn());
    await this.pool.execute(
      `INSERT INTO channel_metric_snapshots (
         id, instance_id, channel_id, publication_id, platform, format, window_key, topic,
         data_origin, traffic_type, is_final, views, reach, retention_pct, interactions,
         followers_delta, published_hour_utc, observed_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, this.instanceId, channelId, String(record.publicationId), String(record.platform),
        String(record.format), String(record.window ?? '7d'), String(record.topic ?? 'general'),
        String(record.dataOrigin ?? 'official_api'), String(record.trafficType ?? 'organic'),
        record.isFinal !== false, record.views ?? null, record.reach ?? null,
        record.retentionPct ?? null, record.interactions ?? null, record.followersDelta ?? null,
        record.publishedHourUtc ?? null, sqlDate(record.observedAt ?? this.nowFn()), nowSql
      ]
    );
    return { id, channelId };
  }

  async listChannelMetrics(channelId, { window = null, platform = null } = {}) {
    const params = [this.instanceId, channelId];
    let sql = `SELECT * FROM channel_metric_snapshots WHERE instance_id = ? AND channel_id = ?`;
    if (window) { sql += ' AND window_key = ?'; params.push(window); }
    if (platform) { sql += ' AND platform = ?'; params.push(platform); }
    sql += ' ORDER BY observed_at DESC';
    const [rows] = await this.pool.execute(sql, params);
    return rows;
  }

  /** Append-only versioned editorial memory per channel. */
  async appendMemoryEntry(channelId, entry) {
    const entryId = entry.entryId ?? randomUUID();
    const nowSql = sqlDate(this.nowFn());
    await this.pool.execute(
      `INSERT INTO editorial_memory_entries (
         entry_id, instance_id, channel_id, platform, format, version, supersedes_id,
         summary, evidence_kind, sample_size, source, status, recency_weight, review_note, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entryId, this.instanceId, channelId, String(entry.platform), String(entry.format),
        Number(entry.version ?? 1), entry.supersedesId ?? null, String(entry.summary),
        String(entry.evidenceKind ?? 'hypothesis'), Number(entry.sampleSize ?? 0),
        String(entry.source ?? 'deterministic_cohort'), String(entry.status ?? 'pending'),
        Number(entry.recencyWeight ?? 1.0), entry.reviewNote ?? null, nowSql
      ]
    );
    return { entryId, channelId };
  }

  async listChannelMemory(channelId) {
    const [rows] = await this.pool.execute(
      `SELECT * FROM editorial_memory_entries WHERE instance_id = ? AND channel_id = ? ORDER BY created_at ASC`,
      [this.instanceId, channelId]
    );
    return rows;
  }

  /** Persisted international calendar items per channel. */
  async upsertCalendarItem(channelId, item) {
    const nowSql = sqlDate(this.nowFn());
    await this.pool.execute(
      `INSERT INTO editorial_calendar_items (
         item_id, instance_id, channel_id, title, format, scheduled_date, scheduled_at_utc,
         selected_platforms_json, platform_states_json, state, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         title = VALUES(title), scheduled_date = VALUES(scheduled_date),
         scheduled_at_utc = VALUES(scheduled_at_utc),
         selected_platforms_json = VALUES(selected_platforms_json),
         platform_states_json = VALUES(platform_states_json),
         state = VALUES(state), updated_at = VALUES(updated_at)`,
      [
        String(item.itemId), this.instanceId, channelId, String(item.title), String(item.format ?? 'reel'),
        String(item.scheduledDate).slice(0, 10), item.scheduledAtUtc ? sqlDate(item.scheduledAtUtc) : null,
        JSON.stringify(item.selectedPlatforms ?? []), JSON.stringify(item.platformStates ?? {}),
        String(item.state ?? 'prepared'), nowSql, nowSql
      ]
    );
    return { itemId: item.itemId, channelId };
  }

  async listChannelCalendarItems(channelId) {
    const [rows] = await this.pool.execute(
      `SELECT * FROM editorial_calendar_items WHERE instance_id = ? AND channel_id = ? ORDER BY scheduled_date ASC`,
      [this.instanceId, channelId]
    );
    return rows.map(r => ({
      itemId: r.item_id,
      channelId: r.channel_id,
      title: r.title,
      format: r.format,
      scheduledDate: r.scheduled_date,
      scheduledAtUtc: r.scheduled_at_utc,
      selectedPlatforms: JSON.parse(r.selected_platforms_json || '[]'),
      platformStates: JSON.parse(r.platform_states_json || '{}'),
      state: r.state
    }));
  }
}
