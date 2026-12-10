import { randomUUID } from 'node:crypto';
import { encryptCredential, decryptCredential } from '../core/auth.js';
import { requireThat } from '../core/errors.js';

/**
 * MR AUTOPOST CLOUD — Encrypted Multi-Connection AI Manager (Phase 03)
 *
 * Manages multiple authorized connections per AI provider (Gemini, GPT, Claude,
 * Muse AI, Google Antigravity, optional remote authenticated Ollama, etc.).
 * - AES-256-GCM encryption via src/core/auth.js (master key injected by server).
 * - Official mechanisms only (api_byok, oauth_official with explicit inference scope, manual_briefing).
 * - Shared organization/billing-project quota awareness (e.g. Gemini + Antigravity).
 * - Transactional budget reservation with zero default spend.
 * - Zero idle polling or token consumption at rest.
 */

export const OFFICIAL_AUTH_MODES = Object.freeze([
  'api_byok',
  'oauth_official',
  'manual_briefing'
]);

const FORBIDDEN_AUTH_MODES = new Set([
  'cookie_session',
  'browser_automation',
  'private_session',
  'consumer_scraping'
]);

export class AiConnectionManager {
  constructor({ masterKey, instanceId = 'default-instance', nowFn = () => new Date() } = {}) {
    requireThat(Buffer.isBuffer(masterKey) && masterKey.length === 32,
      'INVALID_MASTER_KEY', 'A 32-byte server master key is required for AES-256-GCM');
    requireThat(typeof instanceId === 'string' && instanceId.length > 0,
      'INVALID_INSTANCE', 'instanceId is required for deployment isolation');
    this.masterKey = masterKey;
    this.instanceId = instanceId;
    this.nowFn = nowFn;
    this.connections = new Map(); // connectionId -> internal record
    this.sharedBuckets = new Map(); // billingProjectId -> { callsUsed, tokensUsed, spendUsd, reservedUsd }
    this.reservations = new Map(); // reservationId -> reservation
    this.auditLog = [];
  }

  _aadContext(channelScope, connectionId) {
    return {
      channelId: `${this.instanceId}:${channelScope}`,
      accountId: connectionId
    };
  }

  _getSharedBucket(billingProjectId) {
    if (!this.sharedBuckets.has(billingProjectId)) {
      this.sharedBuckets.set(billingProjectId, {
        callsUsed: 0,
        tokensUsed: 0,
        spendUsd: 0,
        reservedUsd: 0
      });
    }
    return this.sharedBuckets.get(billingProjectId);
  }

  /**
   * Register an authorized AI provider connection.
   * Multiple connections per provider are allowed (e.g. 2, 3 or 4 profiles).
   */
  addConnection(config) {
    requireThat(config && typeof config === 'object', 'INVALID_CONNECTION', 'Connection config required');
    const {
      connectionId = randomUUID(),
      provider,
      label,
      authMode = 'api_byok',
      ownerLabel = 'owner',
      secret = null,
      officialInferenceAuthorized = false,
      endpointUrl = null,
      capabilities = [],
      models = [],
      allowedChannels = null, // null = all channels in this instance, or array of channelIds
      quotaScope = ['gemini', 'antigravity'].includes(provider) ? 'shared_org' : 'independent', // 'independent' | 'shared_org'
      billingProjectId = null,
      dailyCallLimit = 100,
      dailyTokenLimit = 250000,
      maxBudgetUsd = 0,
      spendAuthorized = false,
      spendConsentId = null,
      circumventProviderLimits = false
    } = config;

    requireThat(typeof provider === 'string' && provider.length > 0, 'INVALID_PROVIDER', 'Provider is required');
    requireThat(!FORBIDDEN_AUTH_MODES.has(authMode), 'UNOFFICIAL_SESSION_FORBIDDEN',
      'Private consumer sessions, cookies and browser automation are forbidden');
    requireThat(OFFICIAL_AUTH_MODES.includes(authMode), 'INVALID_AUTH_MODE',
      `Unsupported authMode: ${authMode}`);
    requireThat(circumventProviderLimits !== true, 'TOS_EVASION_FORBIDDEN',
      'Rotating accounts to circumvent provider limits or terms is strictly forbidden');
    requireThat(!this.connections.has(connectionId), 'DUPLICATE_CONNECTION',
      `Connection ${connectionId} already exists`);

    if (authMode === 'oauth_official') {
      requireThat(officialInferenceAuthorized === true, 'OAUTH_INFERENCE_NOT_AUTHORIZED',
        'Identity login does not grant API inference rights; explicit official inference authorization required');
    }
    if (authMode === 'api_byok') {
      requireThat(typeof secret === 'string' && secret.trim().length >= 8, 'INVALID_SECRET',
        'API BYOK connection requires a valid credential');
    }
    if (provider === 'ollama_remote') {
      requireThat(typeof endpointUrl === 'string' && /^https:\/\//i.test(endpointUrl),
        'INSECURE_REMOTE_ENDPOINT', 'Remote Ollama endpoint must use authenticated HTTPS; local Ollama is not required');
    }

    requireThat(Number.isFinite(maxBudgetUsd) && maxBudgetUsd >= 0, 'INVALID_BUDGET',
      'maxBudgetUsd must be >= 0');
    if (maxBudgetUsd > 0) {
      requireThat(spendAuthorized === true && typeof spendConsentId === 'string' && spendConsentId.length > 0,
        'SPEND_CONSENT_REQUIRED', 'Positive AI budget requires explicit spendAuthorized and spendConsentId');
    }

    requireThat(Number.isSafeInteger(dailyCallLimit) && dailyCallLimit >= 0 && Number.isSafeInteger(dailyTokenLimit) && dailyTokenLimit >= 0,
      'INVALID_QUOTA', 'Call and token limits must be nonnegative integers');
    requireThat(['independent', 'shared_org'].includes(quotaScope), 'INVALID_QUOTA', 'Invalid quota scope');

    // Gemini and Google Antigravity default to shared_org quota unless explicitly verified independent
    const effectiveQuotaScope = (provider === 'antigravity' && !billingProjectId)
      ? 'shared_org'
      : quotaScope;
    const effectiveBillingProjectId = effectiveQuotaScope === 'shared_org'
      ? (billingProjectId ?? `shared:${['gemini', 'antigravity'].includes(provider) ? 'google-gemini-default' : provider}`)
      : null;

    const channelScope = Array.isArray(allowedChannels) && allowedChannels.length > 0
      ? [...allowedChannels].sort().join(',')
      : '*';

    const encryptedSecret = secret
      ? encryptCredential(secret, this.masterKey, this._aadContext(channelScope, connectionId))
      : null;

    const record = {
      connectionId,
      instanceId: this.instanceId,
      provider,
      label: label ?? `${provider}-${connectionId.slice(0, 6)}`,
      authMode,
      ownerLabel,
      officialInferenceAuthorized: authMode === 'oauth_official' ? true : false,
      endpointUrl,
      capabilities: [...capabilities],
      models: [...models],
      allowedChannels: Array.isArray(allowedChannels) ? new Set(allowedChannels) : null,
      channelScope,
      quotaScope: effectiveQuotaScope,
      billingProjectId: effectiveBillingProjectId,
      dailyCallLimit,
      dailyTokenLimit,
      maxBudgetUsd,
      spendAuthorized: maxBudgetUsd > 0 ? true : false,
      spendConsentId: maxBudgetUsd > 0 ? spendConsentId : null,
      status: 'active', // active | degraded | quota_exhausted | revoked
      verifiedAt: null,
      callsUsed: 0,
      tokensUsed: 0,
      spendUsd: 0,
      reservedUsd: 0,
      encryptedSecret,
      createdAt: this.nowFn().toISOString(),
      revokedAt: null
    };

    this.connections.set(connectionId, record);
    if (effectiveBillingProjectId) this._getSharedBucket(effectiveBillingProjectId);

    this.auditLog.push({
      action: 'connection_added',
      connectionId,
      provider,
      authMode,
      quotaScope: effectiveQuotaScope,
      maxBudgetUsd,
      at: record.createdAt
    });

    return this.getConnectionSummary(connectionId);
  }

  /**
   * Decrypt secret strictly inside server-side execution path (never exposed to frontend/logs).
   */
  resolveSecretForExecution(connectionId) {
    const conn = this.connections.get(connectionId);
    requireThat(conn && conn.status !== 'revoked', 'CONNECTION_UNAVAILABLE', 'Connection is missing or revoked');
    if (!conn.encryptedSecret) return null;
    return decryptCredential(conn.encryptedSecret, this.masterKey, this._aadContext(conn.channelScope, connectionId));
  }

  /**
   * Public-safe summary without secrets or encrypted envelopes.
   */
  getConnectionSummary(connectionId) {
    const conn = this.connections.get(connectionId);
    requireThat(conn, 'NOT_FOUND', `Connection ${connectionId} not found`);
    const shared = conn.billingProjectId ? this._getSharedBucket(conn.billingProjectId) : null;
    return {
      connectionId: conn.connectionId,
      instanceId: conn.instanceId,
      provider: conn.provider,
      label: conn.label,
      authMode: conn.authMode,
      ownerLabel: conn.ownerLabel,
      capabilities: [...conn.capabilities],
      models: [...conn.models],
      allowedChannels: conn.allowedChannels ? [...conn.allowedChannels] : null,
      quotaScope: conn.quotaScope,
      billingProjectId: conn.billingProjectId,
      dailyCallLimit: conn.dailyCallLimit,
      dailyTokenLimit: conn.dailyTokenLimit,
      callsUsed: shared ? shared.callsUsed : conn.callsUsed,
      tokensUsed: shared ? shared.tokensUsed : conn.tokensUsed,
      maxBudgetUsd: conn.maxBudgetUsd,
      spendUsd: Number((shared ? shared.spendUsd : conn.spendUsd).toFixed(6)),
      reservedUsd: Number((shared ? shared.reservedUsd : conn.reservedUsd).toFixed(6)),
      hasEncryptedSecret: conn.encryptedSecret !== null,
      status: conn.status,
      verifiedAt: conn.verifiedAt,
      createdAt: conn.createdAt,
      revokedAt: conn.revokedAt
    };
  }

  listConnections({ channelId = null, provider = null, includeRevoked = false } = {}) {
    const list = [];
    for (const conn of this.connections.values()) {
      if (!includeRevoked && conn.status === 'revoked') continue;
      if (provider && conn.provider !== provider) continue;
      if (channelId && conn.allowedChannels && !conn.allowedChannels.has(channelId)) continue;
      list.push(this.getConnectionSummary(conn.connectionId));
    }
    return list;
  }

  /**
   * Explicit on-demand connection test (never run automatically in background).
   */
  async testConnection(connectionId, verifierFn = null) {
    const conn = this.connections.get(connectionId);
    requireThat(conn, 'NOT_FOUND', `Connection ${connectionId} not found`);
    if (conn.status === 'revoked') {
      return { connectionId, ok: false, reason: 'CONNECTION_REVOKED', tokensUsed: 0 };
    }
    if (conn.authMode === 'manual_briefing') {
      conn.verifiedAt = this.nowFn().toISOString();
      return { connectionId, ok: true, mode: 'manual_briefing', verifiedAt: conn.verifiedAt, tokensUsed: 0 };
    }
    if (typeof verifierFn === 'function') {
      const secret = this.resolveSecretForExecution(connectionId);
      const outcome = await verifierFn({ provider: conn.provider, authMode: conn.authMode, hasSecret: Boolean(secret) });
      if (outcome?.ok) {
        conn.verifiedAt = this.nowFn().toISOString();
        conn.status = 'active';
        return { connectionId, ok: true, verifiedAt: conn.verifiedAt, tokensUsed: Number(outcome.tokensUsed ?? 0) };
      }
      conn.status = 'degraded';
      return { connectionId, ok: false, reason: outcome?.reason ?? 'VERIFICATION_FAILED', tokensUsed: 0 };
    }
    // Simulation/offline structural check (0 network calls, 0 tokens)
    const decrypted = this.resolveSecretForExecution(connectionId);
    const ok = Boolean(decrypted && decrypted.length >= 8);
    if (ok) conn.verifiedAt = this.nowFn().toISOString();
    return { connectionId, ok, mode: 'offline_structural_check', verifiedAt: conn.verifiedAt, tokensUsed: 0 };
  }

  /**
   * Check whether a connection can legally execute a task for channelId within quota & budget.
   */
  checkEligibility({ connectionId, channelId, taskType = null, estimatedCostUsd = 0, estimatedTokens = 0 }) {
    if (!Number.isFinite(estimatedCostUsd) || estimatedCostUsd < 0 || !Number.isSafeInteger(estimatedTokens) || estimatedTokens < 0) {
      return { eligible: false, reason: 'INVALID_USAGE_ESTIMATE' };
    }
    const conn = this.connections.get(connectionId);
    if (!conn) return { eligible: false, reason: 'NOT_FOUND' };
    if (conn.status !== 'active') return { eligible: false, reason: `STATUS_${conn.status.toUpperCase()}` };
    if (conn.allowedChannels && !conn.allowedChannels.has(channelId)) {
      return { eligible: false, reason: 'CHANNEL_NOT_AUTHORIZED' };
    }
    if (taskType && conn.capabilities.length > 0 && !conn.capabilities.includes(taskType)) {
      return { eligible: false, reason: 'CAPABILITY_MISSING' };
    }

    const usage = conn.billingProjectId ? this._getSharedBucket(conn.billingProjectId) : conn;
    // Include in-flight reservations: multiple awaits must not oversubscribe a shared quota.
    const pending = [...this.reservations.values()].filter(r => r.status === 'reserved' &&
      (conn.billingProjectId ? r.billingProjectId === conn.billingProjectId : r.connectionId === connectionId));
    if (usage.callsUsed + pending.length + 1 > conn.dailyCallLimit) {
      return { eligible: false, reason: 'DAILY_CALL_QUOTA_EXCEEDED' };
    }
    if (usage.tokensUsed + pending.reduce((sum, r) => sum + (r.estimatedTokens ?? 0), 0) + estimatedTokens > conn.dailyTokenLimit) {
      return { eligible: false, reason: 'DAILY_TOKEN_QUOTA_EXCEEDED' };
    }
    if (estimatedCostUsd > 0) {
      if (!conn.spendAuthorized || conn.maxBudgetUsd <= 0) {
        return { eligible: false, reason: 'ZERO_BUDGET_POLICY' };
      }
      if (usage.spendUsd + usage.reservedUsd + estimatedCostUsd > conn.maxBudgetUsd) {
        return { eligible: false, reason: 'BUDGET_EXCEEDED' };
      }
    }
    return { eligible: true, reason: 'OK', quotaScope: conn.quotaScope };
  }

  /**
   * Transactional budget & quota reservation before any provider call.
   */
  reserveBudget({ connectionId, channelId, taskType = null, estimatedCostUsd = 0, estimatedTokens = 0 }) {
    const check = this.checkEligibility({ connectionId, channelId, taskType, estimatedCostUsd, estimatedTokens });
    requireThat(check.eligible, check.reason, `Connection ${connectionId} not eligible: ${check.reason}`);
    const conn = this.connections.get(connectionId);
    const target = conn.billingProjectId ? this._getSharedBucket(conn.billingProjectId) : conn;
    target.reservedUsd += estimatedCostUsd;
    const reservationId = randomUUID();
    const reservation = {
      reservationId,
      connectionId,
      channelId,
      taskType,
      billingProjectId: conn.billingProjectId,
      estimatedCostUsd,
      estimatedTokens,
      status: 'reserved',
      createdAt: this.nowFn().toISOString()
    };
    this.reservations.set(reservationId, reservation);
    return { ...reservation };
  }

  commitUsage(reservationId, { tokensUsed = 0, actualCostUsd = 0 } = {}) {
    requireThat(Number.isSafeInteger(tokensUsed) && tokensUsed >= 0 && Number.isFinite(actualCostUsd) && actualCostUsd >= 0,
      'INVALID_USAGE', 'Actual usage must be nonnegative and finite');
    const res = this.reservations.get(reservationId);
    requireThat(res && res.status === 'reserved', 'INVALID_RESERVATION', 'Active reservation required');
    const conn = this.connections.get(res.connectionId);
    const target = res.billingProjectId ? this._getSharedBucket(res.billingProjectId) : conn;
    target.reservedUsd = Math.max(0, target.reservedUsd - res.estimatedCostUsd);
    target.spendUsd += actualCostUsd;
    target.callsUsed += 1;
    target.tokensUsed += tokensUsed;
    if (res.billingProjectId) {
      conn.callsUsed += 1;
      conn.tokensUsed += tokensUsed;
      conn.spendUsd += actualCostUsd;
    }
    res.status = 'committed';
    // Actual usage may exceed an estimate. Record the actual amount and stop future calls.
    if (target.spendUsd > conn.maxBudgetUsd || target.tokensUsed > conn.dailyTokenLimit) {
      for (const c of this.connections.values()) {
        if (c.status !== 'revoked' && (res.billingProjectId ? c.billingProjectId === res.billingProjectId : c.connectionId === conn.connectionId)) c.status = 'quota_exhausted';
      }
    }
    this.auditLog.push({
      action: 'usage_committed',
      connectionId: res.connectionId,
      channelId: res.channelId,
      taskType: res.taskType,
      tokensUsed,
      actualCostUsd,
      at: this.nowFn().toISOString()
    });
    return { committed: true, reservationId, tokensUsed, actualCostUsd };
  }

  releaseReservation(reservationId) {
    const res = this.reservations.get(reservationId);
    if (!res || res.status !== 'reserved') return { released: false };
    const conn = this.connections.get(res.connectionId);
    const target = res.billingProjectId ? this._getSharedBucket(res.billingProjectId) : conn;
    target.reservedUsd = Math.max(0, target.reservedUsd - res.estimatedCostUsd);
    res.status = 'released';
    return { released: true, reservationId };
  }

  /**
   * Individually revoke a connection and wipe its encrypted secret envelope.
   */
  revokeConnection(connectionId, reason = 'owner_revoked') {
    const conn = this.connections.get(connectionId);
    requireThat(conn, 'NOT_FOUND', `Connection ${connectionId} not found`);
    conn.status = 'revoked';
    conn.encryptedSecret = null;
    conn.revokedAt = this.nowFn().toISOString();
    this.auditLog.push({
      action: 'connection_revoked',
      connectionId,
      provider: conn.provider,
      reason,
      at: conn.revokedAt
    });
    return this.getConnectionSummary(connectionId);
  }
}
