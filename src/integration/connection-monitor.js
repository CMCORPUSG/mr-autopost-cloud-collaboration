// Automatic Connection Supervisor & Unified Connection Manager — MR AUTOPOST CLOUD
// Coordinates social (Facebook, Instagram, YouTube, TikTok) and AI (Gemini, GPT, Claude, Muse)
// connections without breaking existing vault keys or credentials, with zero AI inference in monitoring.

import { createHash } from 'node:crypto';
import {
  ALL_PROVIDERS,
  ConnectionState,
  DEFAULT_MONITOR_INTERVAL_MINUTES,
  MONITOR_INTERVALS_MINUTES,
  PROVIDER_CATALOG,
  createConnectionSnapshot,
  defaultCapabilities,
  deriveExpirationState
} from '../core/connection-model.js';
import { verifyLocalAccount } from './local-account-check.js';
import { refreshGoogleAccount, GOOGLE_REFRESH_MARGIN_MS } from './local-google-oauth.js';
import { createConnectionAlertEngine } from './connection-alerts.js';

const fail = (code, status = 400) => Object.assign(new Error(code), { code, status });

const AI_MODEL_ENDPOINTS = Object.freeze({
  gemini: {
    url: 'https://generativelanguage.googleapis.com/v1beta/models',
    headers: key => ({ 'x-goog-api-key': key }),
    models: d => (d.models ?? []).filter(m => m.supportedGenerationMethods?.includes('generateContent')).map(m => m.name?.replace(/^models\//, ''))
  },
  gpt: {
    url: 'https://api.openai.com/v1/models',
    headers: key => ({ Authorization: 'Bearer ' + key }),
    models: d => (d.data ?? []).map(m => m.id)
  },
  claude: {
    url: 'https://api.anthropic.com/v1/models',
    headers: key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }),
    models: d => (d.data ?? []).map(m => m.id)
  }
});

const SANITIZED_ERROR_MESSAGES = Object.freeze({
  INVALID_ACCOUNT_INPUT: 'Credencial o parámetros inválidos.',
  INVALID_API_VERSION: 'Versión de API inválida.',
  TOKEN_EXPIRED: 'El proveedor rechazó la credencial en la consulta de identidad. Puede estar revocada o no ser válida; no implica necesariamente una fecha de caducidad.',
  PERMISSIONS_MISSING: 'Faltan permisos requeridos en la cuenta autorizada.',
  API_QUOTA_OR_RATE_LIMIT: 'Límite o cuota de API alcanzado. Esperando ventana segura.',
  QUOTA_EXHAUSTED: 'Cuota de API agotada temporalmente.',
  PROVIDER_UNAVAILABLE: 'No se pudo contactar al proveedor oficial.',
  INTERNET_LOST: 'Sin conectividad con el proveedor (posible pérdida de Internet).',
  PROVIDER_REQUEST_FAILED: 'El proveedor rechazó la solicitud.',
  PROVIDER_RESPONSE_INVALID: 'Respuesta inesperada del proveedor.',
  PROVIDER_AUTH_FAILED: 'Credencial rechazada por el proveedor.',
  OAUTH_REAUTH_REQUIRED: 'Se requiere nueva autorización OAuth manual.',
  NO_ACCOUNTS: 'No se encontraron páginas o cuentas vinculadas.',
  NO_MODELS_AVAILABLE: 'No se encontraron modelos habilitados para esta clave.',
  MANUAL_RENEWAL_REQUIRED: 'Este proveedor requiere renovación o autorización manual.',
  PROVIDER_PENDING_APPROVAL: 'Integración pendiente de aprobación oficial del proveedor.',
  REMOTE_REVOKE_UNSUPPORTED: 'El proveedor no ofrece revocación remota automática para este tipo de credencial.'
});

function sanitizeErrorMessage(code) {
  return SANITIZED_ERROR_MESSAGES[code] ?? 'No se pudo completar la operación.';
}

function parseRetryAfterMs(response, nowMs) {
  const header = response?.headers?.get?.('retry-after');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 30 * 60 * 1000);
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs) && dateMs > nowMs) return Math.min(dateMs - nowMs, 30 * 60 * 1000);
  return null;
}

async function inspectMetaPermissions({ token, version = 'v27.0', fetchImpl }) {
  const url = `https://graph.facebook.com/${version}/me/permissions`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    return null;
  }
  if (!response?.ok) return null;
  try {
    const body = await response.json();
    const granted = [];
    const declined = [];
    for (const row of body?.data ?? []) {
      if (!row?.permission) continue;
      if (row.status === 'granted') granted.push(String(row.permission));
      else declined.push(String(row.permission));
    }
    return { granted, declined };
  } catch {
    return null;
  }
}

async function revokeGoogleToken(token, fetchImpl) {
  let response;
  try {
    response = await fetchImpl('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw fail('PROVIDER_UNAVAILABLE', 502);
  }
  if (!response?.ok) throw fail('PROVIDER_REQUEST_FAILED', 400);
  return { revoked: true };
}

export function createConnectionMonitor({
  vault = null,
  fetchImpl = globalThis.fetch,
  allowedChannels = ['demo'],
  isAllowedChannel = null, getAllowedChannels = () => allowedChannels,
  getSocialTargets = null,
  onProfilesVerified = null,
  onGrantRefreshed = null,
  officialMode = false,
  localAiHandler = null,
  now = Date.now,
  random = Math.random,
  alertEngine = null
} = {}) {
  const alerts = alertEngine ?? createConnectionAlertEngine({ now });
  const checkChannelAllowed = (ch) => typeof isAllowedChannel === 'function' ? isAllowedChannel(ch) : allowedChannels.includes(ch);
  const grantFpOf = (provider, row) => {
    const fam = (provider === 'facebook' || provider === 'instagram') ? 'meta' : provider === 'youtube' ? 'google' : provider;
    const mat = row?.oauth?.refreshToken || row?.token || null;
    return mat ? createHash('sha256').update(`${fam}:${mat}`, 'utf8').digest('hex').slice(0, 16) : null;
  };
  const runtimeMeta = new Map(); // key -> non-secret state, history, backoff, capabilities
  const inflight = new Map();    // key -> Promise (single-flight deduplication)
  const memSocial = new Map();   // fallback when no vault
  const memAi = new Map();       // fallback when no vault

  const savedMonitor = vault?.get('monitor:config');
  let intervalMinutes = MONITOR_INTERVALS_MINUTES.includes(savedMonitor?.intervalMinutes)
    ? savedMonitor.intervalMinutes
    : DEFAULT_MONITOR_INTERVAL_MINUTES;
  let timer = null;
  let refreshTimer = null;
  let running = false;
  let lastSweepAt = null;
  let nextSweepAt = null;
  let stopped = false;

  const socialKey = (channelId, provider, credentialRef = null) => credentialRef || `social:${channelId}:${provider}`;
  // Legacy and explicit references to the same social credential must share one monitor state.
  const stateKey = (channelId, provider, credentialRef = null) =>
    PROVIDER_CATALOG[provider]?.category === 'social'
      ? `ref:${socialKey(channelId, provider, credentialRef)}`
      : `${channelId}:${provider}`;

  function readSocialRow(channelId, provider, credentialRef = null) {
    const k = socialKey(channelId, provider, credentialRef);
    return vault?.get(k) ?? memSocial.get(k) ?? null;
  }

  function saveSocialRow(channelId, provider, row, persist, credentialRef = null) {
    const k = socialKey(channelId, provider, credentialRef);
    if (persist && vault) vault.set(k, row);
    else if (vault?.get(k) && !persist) vault.remove(k);
    memSocial.set(k, row);
  }

  function removeSocialRow(channelId, provider, credentialRef = null) {
    const k = socialKey(channelId, provider, credentialRef);
    vault?.remove(k);
    memSocial.delete(k);
  }

  function readAiMap() {
    const fromVault = vault?.get('ai');
    if (fromVault && typeof fromVault === 'object') return fromVault;
    return Object.fromEntries(memAi);
  }

  function readAiRow(provider) {
    const map = readAiMap();
    return Object.hasOwn(map, provider) ? map[provider] : null;
  }

  function saveAiRow(provider, row) {
    memAi.set(provider, row);
    if (vault) {
      const map = { ...(vault.get('ai') ?? {}), [provider]: row };
      vault.set('ai', map);
    }
  }

  function removeAiRow(provider) {
    memAi.delete(provider);
    if (vault) {
      const map = { ...(vault.get('ai') ?? {}) };
      delete map[provider];
      vault.set('ai', map);
    }
  }

  function getMeta(channelId, provider, credentialRef = null) {
    const k = stateKey(channelId, provider, credentialRef);
    let m = runtimeMeta.get(k);
    if (!m) {
      m = {
        state: ConnectionState.NOT_CONFIGURED,
        connectedAt: null,
        lastCheckedAt: null,
        lastSuccessAt: null,
        permissionsGranted: null,
        permissionsMissing: null,
        capabilities: defaultCapabilities(provider),
        lastErrorCode: null,
        lastErrorMessage: null,
        monitoringSuspended: false,
        consecutiveFailures: 0,
        retryAfterAt: null,
        history: []
      };
      runtimeMeta.set(k, m);
    }
    return m;
  }

  function pushHistory(meta, action, state, detail) {
    meta.history.unshift({
      at: new Date(now()).toISOString(),
      action,
      state,
      detail: String(detail ?? '').slice(0, 200)
    });
    if (meta.history.length > 50) meta.history.length = 50;
  }

  function transitionMeta(channelId, provider, meta, nextState, {
    action = 'verify',
    detail = '',
    accountId = null,
    capabilities = null,
    errorCode = null
  } = {}) {
    const previousState = meta.state;
    const previousCapabilities = { ...meta.capabilities };
    meta.state = nextState;
    if (capabilities) meta.capabilities = { ...meta.capabilities, ...capabilities };
    meta.lastErrorCode = errorCode ?? null;
    meta.lastErrorMessage = errorCode ? sanitizeErrorMessage(errorCode) : null;
    pushHistory(meta, action, nextState, detail || (errorCode ? sanitizeErrorMessage(errorCode) : nextState));

    if (nextState !== ConnectionState.VERIFYING) {
      alerts.onTransition({
        channelId,
        provider,
        accountId,
        previousState: previousState === ConnectionState.VERIFYING ? (meta._preVerifyState ?? ConnectionState.NOT_CONFIGURED) : previousState,
        nextState,
        previousCapabilities,
        nextCapabilities: meta.capabilities,
        errorCode
      });
    } else {
      meta._preVerifyState = previousState;
    }
  }

  function computeNextCheckAt(channelId, provider, meta, hasCredential) {
    if (!hasCredential || meta.monitoringSuspended || intervalMinutes === 0) return null;
    if (meta.retryAfterAt && Date.parse(meta.retryAfterAt) > now()) return meta.retryAfterAt;
    if (nextSweepAt) return nextSweepAt;
    if (intervalMinutes > 0) return new Date(now() + intervalMinutes * 60_000).toISOString();
    return null;
  }

  function computeBackoffMs(failures) {
    const base = Math.min(30 * 60 * 1000, 15_000 * Math.pow(2, Math.max(0, failures - 1)));
    const jitter = Math.round(base * 0.2 * random());
    return base + jitter;
  }

  function evaluatePermissions(provider, grantedList) {
    const catalog = PROVIDER_CATALOG[provider];
    if (!catalog || !Array.isArray(grantedList)) {
      return { granted: null, missing: null, readOk: 'unknown', statsOk: 'unknown', publishOk: 'blocked_policy', permStatus: 'unknown' };
    }
    const grantedSet = new Set(grantedList);
    const reqRead = catalog.requiredReadPermissions ?? [];
    const reqStats = catalog.requiredStatsPermissions ?? [];
    const reqPub = catalog.requiredPublishPermissions ?? [];

    const missingRead = reqRead.filter(p => !grantedSet.has(p));
    const missingStats = reqStats.filter(p => !grantedSet.has(p));
    const missingPub = reqPub.filter(p => !grantedSet.has(p));
    const missing = [...new Set([...missingRead, ...missingStats, ...missingPub])];

    return {
      granted: [...grantedSet],
      missing,
      readOk: missingRead.length === 0 ? 'available' : 'unavailable',
      statsOk: missingStats.length === 0 ? 'available' : 'unavailable',
      // Publish remains blocked_policy in local official mode unless platform adapter + explicit approval exist,
      // even if scopes are present; if scopes are missing, clearly report 'unavailable'.
      publishOk: missingPub.length === 0 ? 'blocked_policy' : 'unavailable',
      permStatus: missingRead.length > 0 ? 'missing' : (missing.length > 0 ? 'partial' : 'verified')
    };
  }

  function buildSnapshot(channelId, provider, credentialRef = null) {
    const meta = getMeta(channelId, provider, credentialRef);
    const catalog = PROVIDER_CATALOG[provider];
    const nowMs = now();

    if (catalog.category === 'social') {
      const effKey = socialKey(channelId, provider, credentialRef);
      const row = readSocialRow(channelId, provider, credentialRef);
      const hasCredential = Boolean(row?.token);
      const expiresAt = row?.oauth?.expiresAt ?? row?.expiresAt ?? null;
      const expiry = deriveExpirationState(expiresAt, nowMs, provider==='youtube'&&row?.oauth?GOOGLE_REFRESH_MARGIN_MS:undefined);

      let effectiveState = meta.state;
      if (!hasCredential && effectiveState === ConnectionState.NOT_CONFIGURED && meta.history.length === 0) {
        effectiveState = ConnectionState.NOT_CONFIGURED;
      } else if (hasCredential && effectiveState === ConnectionState.NOT_CONFIGURED) {
        // Hydrated from vault after restart — not yet re-verified in this session, show honest state until startup check completes.
        effectiveState = expiry.status === 'expired'
          ? ConnectionState.EXPIRED
          : expiry.status === 'expiring'
            ? ConnectionState.EXPIRING
            : ConnectionState.CONNECTED;
        meta.connectedAt ??= row.connectedAt ?? row.verifiedAt ?? null;
        meta.lastSuccessAt ??= row.verifiedAt ?? null;
        meta.capabilities = {
          ...defaultCapabilities(provider),
          auth: row.oauth ? 'oauth' : 'token',
          read: expiry.status === 'expired' ? 'unavailable' : 'available',
          refresh: row.oauth ? 'automatic_oauth' : catalog.supportsTokenRefresh
        };
      }

      return createConnectionSnapshot({
        channelId,
        provider,
        accounts: row?.accounts ?? [],
        state: effectiveState,
        authMode: row ? (row.oauth ? 'oauth' : 'token') : 'none',
        tokenType: row ? (row.oauth ? 'google_oauth_user' : (provider === 'instagram' ? 'meta_user_ig_linked' : 'meta_user_page_access')) : null,
        saved: Boolean(vault?.get(effKey)),
        connectedAt: meta.connectedAt ?? row?.connectedAt ?? row?.verifiedAt ?? null,
        lastCheckedAt: meta.lastCheckedAt ?? row?.verifiedAt ?? null,
        lastSuccessAt: meta.lastSuccessAt ?? row?.verifiedAt ?? null,
        nextCheckAt: computeNextCheckAt(channelId, provider, meta, hasCredential),
        expiresAt,
        permissionsGranted: meta.permissionsGranted ?? row?.permissionsGranted ?? null,
        permissionsMissing: meta.permissionsMissing ?? row?.permissionsMissing ?? null,
        capabilities: meta.capabilities,
        lastErrorCode: meta.lastErrorCode,
        lastErrorMessage: meta.lastErrorMessage,
        monitoringSuspended: meta.monitoringSuspended,
        retryAfterAt: meta.retryAfterAt,
        history: meta.history,
        nowMs
      });
    }

    // AI provider
    const row = readAiRow(provider);
    const hasCredential = Boolean(row?.key);
    let effectiveState = meta.state;
    if (hasCredential && effectiveState === ConnectionState.NOT_CONFIGURED) {
      effectiveState = ConnectionState.CONNECTED;
      meta.connectedAt ??= row.verifiedAt ?? null;
      meta.lastSuccessAt ??= row.verifiedAt ?? null;
      meta.capabilities = {
        ...defaultCapabilities(provider),
        auth: 'api_key',
        read: 'available',
        permissions: 'verified',
        inference: row.testedModel ? 'available' : 'model_untested'
      };
    }

    return createConnectionSnapshot({
      channelId,
      provider,
      accountId: hasCredential ? `ai:${provider}` : null,
      accountName: hasCredential ? `${catalog.displayName} API (${(row.models ?? []).length} modelos)` : null,
      state: effectiveState,
      authMode: hasCredential ? 'api_key' : 'none',
      tokenType: hasCredential ? 'official_api_key' : null,
      saved: Boolean(vault?.get('ai')?.[provider]),
      connectedAt: meta.connectedAt ?? row?.verifiedAt ?? null,
      lastCheckedAt: meta.lastCheckedAt ?? row?.verifiedAt ?? null,
      lastSuccessAt: meta.lastSuccessAt ?? row?.verifiedAt ?? null,
      nextCheckAt: computeNextCheckAt(channelId, provider, meta, hasCredential),
      expiresAt: null, // API keys do not expose an expiration timestamp via official /models endpoint
      permissionsGranted: hasCredential ? ['models:list', ...(row.testedModel ? ['inference:verified'] : [])] : null,
      permissionsMissing: hasCredential && !row.testedModel ? ['inference:manual_test_pending'] : null,
      capabilities: meta.capabilities,
      models: row?.models ?? [],
      testedModel: row?.testedModel ?? null,
      lastErrorCode: meta.lastErrorCode,
      lastErrorMessage: meta.lastErrorMessage,
      monitoringSuspended: meta.monitoringSuspended,
      retryAfterAt: meta.retryAfterAt,
      history: meta.history,
      nowMs
    });
  }

  async function verifySocial(channelId, provider, { token = null, version = 'v27.0', remember = true, action = 'verify', inspectPerms = false, credentialRef = null } = {}) {
    const catalog = PROVIDER_CATALOG[provider];
    if (catalog.pendingExternalApproval) {
      throw fail('PROVIDER_PENDING_APPROVAL', 400);
    }

    const effKey = socialKey(channelId, provider, credentialRef);
    const meta = getMeta(channelId, provider, credentialRef);
    const existing = readSocialRow(channelId, provider, credentialRef);
    const useToken = token ?? existing?.token ?? null;
    const useVersion = version ?? existing?.version ?? 'v27.0';
    if (!useToken) throw fail('NO_ACCOUNTS', 400);

    transitionMeta(channelId, provider, meta, ConnectionState.VERIFYING, { action, detail: 'Verificando conexión con API oficial' });
    meta.lastCheckedAt = new Date(now()).toISOString();

    try {
      // A manual replacement must not retain refresh credentials from the old Google account.
      let currentRow = token ? null : existing;
      let activeToken = useToken;

      // Provider-specific renewal, independent of the general monitor interval.
      if (!token && provider==='youtube' && currentRow?.oauth && currentRow.oauth.expiresAt <= now() + GOOGLE_REFRESH_MARGIN_MS) {
        const prevFp = grantFpOf(provider, currentRow);
        currentRow = await refreshGoogleAccount(currentRow, fetchImpl, now);
        activeToken = currentRow.token;
        saveSocialRow(channelId, provider, currentRow, Boolean(vault?.get(effKey)), credentialRef);
        if (typeof onGrantRefreshed === 'function' && prevFp) {
          try { onGrantRefreshed({ provider, grantFingerprint: prevFp, updatedRow: currentRow }); } catch {}
        }
      }

      let result;
      try {
        result = await verifyLocalAccount({ platform: provider, token: activeToken, version: useVersion, includeProfile: true }, fetchImpl);
      } catch (err) {
        if (!token && provider==='youtube' && currentRow?.oauth && err.code === 'TOKEN_EXPIRED') {
          const prevFp = grantFpOf(provider, currentRow);
          currentRow = await refreshGoogleAccount(currentRow, fetchImpl, now);
          activeToken = currentRow.token;
          saveSocialRow(channelId, provider, currentRow, Boolean(vault?.get(effKey)), credentialRef);
          if (typeof onGrantRefreshed === 'function' && prevFp) {
            try { onGrantRefreshed({ provider, grantFingerprint: prevFp, updatedRow: currentRow }); } catch {}
          }
          result = await verifyLocalAccount({ platform: provider, token: activeToken, version: useVersion, includeProfile: true }, fetchImpl);
        } else {
          throw err;
        }
      }

      if (!result.verified) {
        meta.monitoringSuspended = true;
        transitionMeta(channelId, provider, meta, ConnectionState.INSUFFICIENT_PERMISSIONS, {
          action,
          detail: 'No se detectaron páginas o cuentas profesionales vinculadas.',
          errorCode: 'NO_ACCOUNTS',
          capabilities: {
            auth: currentRow?.oauth ? 'oauth' : 'token',
            read: 'unavailable',
            permissions: 'missing',
            stats: 'unavailable',
            publish: 'unavailable'
          }
        });
        return buildSnapshot(channelId, provider, credentialRef);
      }

      let permEval = null;
      if ((inspectPerms || action === 'permissions' || action === 'connect' || action === 'replace' || action === 'reconnect') && (provider === 'facebook' || provider === 'instagram')) {
        const permData = await inspectMetaPermissions({ token: activeToken, version: useVersion, fetchImpl });
        if (permData) {
          permEval = evaluatePermissions(provider, permData.granted);
        }
      } else if ((provider === 'facebook' || provider === 'instagram') && Array.isArray(currentRow?.permissionsGranted)) {
        permEval = evaluatePermissions(provider, currentRow.permissionsGranted);
      } else if (provider === 'youtube' && currentRow?.oauth) {
        permEval = evaluatePermissions('youtube', currentRow.oauth.scopes ?? ['https://www.googleapis.com/auth/youtube.readonly']);
      }

      const expiresAt = currentRow?.oauth?.expiresAt ?? currentRow?.expiresAt ?? null;
      const expiry = deriveExpirationState(expiresAt, now(), provider==='youtube'&&currentRow?.oauth?GOOGLE_REFRESH_MARGIN_MS:undefined);
      const nowIso = new Date(now()).toISOString();

      const persist = Boolean(vault) && (token ? remember === true : Boolean(vault.get(effKey)));
      const scopedAccounts = credentialRef && existing?.accounts?.length
        ? result.accounts.filter(a => existing.accounts.some(e => String(e.id) === String(a.id)))
        : result.accounts;
      const scopedProfiles = credentialRef && existing?.accounts?.length && Array.isArray(result.profiles)
        ? result.profiles.filter(p => existing.accounts.some(e => String(e.id) === String(p.id)))
        : result.profiles;
      // Never replace an established authorization with a different official identity.
      if (credentialRef && existing?.accounts?.length && (!scopedAccounts.length || (token && scopedAccounts.length !== existing.accounts.length))) {
        throw fail('DESTINATION_ACCOUNT_MISMATCH', 409);
      }
      const finalAccounts = scopedAccounts;
      const nextRow = {
        platform: provider,
        token: activeToken,
        version: useVersion,
        accounts: finalAccounts,
        ...(Array.isArray(scopedProfiles) ? { profiles: scopedProfiles } : (existing?.profiles ? { profiles: existing.profiles } : {})),
        connectedAt: existing?.connectedAt ?? nowIso,
        verifiedAt: nowIso,
        ...(permEval ? { permissionsGranted: permEval.granted, permissionsMissing: permEval.missing } : {}),
        ...(currentRow?.oauth ? { oauth: currentRow.oauth } : {}),
        ...(currentRow?.expiresAt != null ? { expiresAt: currentRow.expiresAt } : {})
      };
      saveSocialRow(channelId, provider, nextRow, persist, credentialRef);
      if (typeof onProfilesVerified === 'function' && Array.isArray(scopedProfiles) && scopedProfiles.length) {
        try {
          onProfilesVerified({
            channelId,
            platform: provider,
            credentialRef: effKey,
            profiles: scopedProfiles,
            verifiedAt: nowIso,
            explicitConnect: ['connect', 'replace', 'reconnect'].includes(action)
          });
        } catch {}
      }

      meta.connectedAt = nextRow.connectedAt;
      meta.lastSuccessAt = nowIso;
      meta.consecutiveFailures = 0;
      meta.retryAfterAt = null;
      meta.monitoringSuspended = false;
      if (permEval) {
        meta.permissionsGranted = permEval.granted;
        meta.permissionsMissing = permEval.missing;
      }

      const nextState = expiry.status === 'expiring'
        ? ConnectionState.EXPIRING
        : (permEval?.permStatus === 'missing' ? ConnectionState.INSUFFICIENT_PERMISSIONS : ConnectionState.CONNECTED);

      transitionMeta(channelId, provider, meta, nextState, {
        action,
        accountId: result.accounts[0]?.id ?? null,
        detail: `${result.accounts.length} cuenta(s) verificada(s) (solo lectura).`,
        capabilities: {
          auth: nextRow.oauth ? 'oauth' : 'token',
          read: 'available',
          permissions: permEval ? permEval.permStatus : 'unknown',
          stats: permEval ? permEval.statsOk : 'unknown',
          publish: permEval ? permEval.publishOk : 'blocked_policy',
          refresh: nextRow.oauth ? 'automatic_oauth' : catalog.supportsTokenRefresh
        }
      });

      return buildSnapshot(channelId, provider, credentialRef);
    } catch (err) {
      const code = err.code ?? 'PROVIDER_REQUEST_FAILED';
      const isAuthDead = ['TOKEN_EXPIRED', 'OAUTH_REAUTH_REQUIRED', 'PROVIDER_AUTH_FAILED'].includes(code);
      const isPermMissing = code === 'PERMISSIONS_MISSING';
      const isRateLimited = code === 'API_QUOTA_OR_RATE_LIMIT' || code === 'QUOTA_EXHAUSTED';
      const isUnavailable = ['PROVIDER_UNAVAILABLE','INTERNET_LOST','OAUTH_PROVIDER_UNAVAILABLE'].includes(code);

      let nextState = ConnectionState.ERROR;
      if (isAuthDead) {
        nextState = ConnectionState.EXPIRED;
        meta.monitoringSuspended = true; // Stop repetitive polling of definitively invalid tokens!
      } else if (isPermMissing) {
        nextState = ConnectionState.INSUFFICIENT_PERMISSIONS;
        meta.monitoringSuspended = true;
      } else if (isRateLimited) {
        nextState = ConnectionState.RATE_LIMITED;
        meta.consecutiveFailures += 1;
        meta.retryAfterAt = new Date(now() + computeBackoffMs(meta.consecutiveFailures)).toISOString();
      } else if (isUnavailable) {
        nextState = ConnectionState.PROVIDER_UNAVAILABLE;
        meta.consecutiveFailures += 1;
        meta.retryAfterAt = new Date(now() + computeBackoffMs(meta.consecutiveFailures)).toISOString();
      } else {
        // Bound retries for unexpected provider/vault errors, including malformed responses.
        meta.consecutiveFailures += 1;
        meta.retryAfterAt = new Date(now() + computeBackoffMs(meta.consecutiveFailures)).toISOString();
      }

      transitionMeta(channelId, provider, meta, nextState, {
        action,
        accountId: existing?.accounts?.[0]?.id ?? null,
        detail: sanitizeErrorMessage(code),
        errorCode: code,
        capabilities: {
          read: isAuthDead || isPermMissing ? 'unavailable' : meta.capabilities.read,
          permissions: isPermMissing ? 'missing' : meta.capabilities.permissions,
          publish: 'unavailable'
        }
      });

      if (action === 'connect' || action === 'replace' || action === 'reconnect' || action === 'renew') {
        throw fail(code, err.status ?? 400);
      }
      return buildSnapshot(channelId, provider, credentialRef);
    }
  }

  async function verifyAi(channelId, provider, { key = null, action = 'verify' } = {}) {
    const catalog = PROVIDER_CATALOG[provider];
    if (catalog.pendingExternalApproval || !Object.hasOwn(AI_MODEL_ENDPOINTS, provider)) {
      throw fail('PROVIDER_PENDING_APPROVAL', 400);
    }

    const meta = getMeta(channelId, provider);
    const existing = readAiRow(provider);
    const useKey = key ?? existing?.key ?? null;
    if (!useKey) throw fail('INVALID_AI_KEY', 400);

    if (typeof useKey !== 'string' || useKey.length < 8 || useKey.length > 8192 || /[\s\x00-\x1f]/.test(useKey)) {
      throw fail('INVALID_AI_KEY', 400);
    }

    transitionMeta(channelId, provider, meta, ConnectionState.VERIFYING, { action, detail: 'Verificando catálogo de modelos (0 tokens de inferencia)' });
    meta.lastCheckedAt = new Date(now()).toISOString();

    const endpoint = AI_MODEL_ENDPOINTS[provider];
    let response;
    try {
      // Monitoring ONLY queries /models — NEVER executes inference or spends tokens!
      response = await fetchImpl(endpoint.url, {
        method: 'GET',
        headers: endpoint.headers(useKey),
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      meta.consecutiveFailures += 1;
      meta.retryAfterAt = new Date(now() + computeBackoffMs(meta.consecutiveFailures)).toISOString();
      transitionMeta(channelId, provider, meta, ConnectionState.PROVIDER_UNAVAILABLE, {
        action,
        accountId: `ai:${provider}`,
        errorCode: 'PROVIDER_UNAVAILABLE',
        detail: sanitizeErrorMessage('PROVIDER_UNAVAILABLE')
      });
      if (action === 'connect' || action === 'replace') throw fail('PROVIDER_UNAVAILABLE', 502);
      return buildSnapshot(channelId, provider);
    }

    if (!response.ok) {
      const retryMs = parseRetryAfterMs(response, now());
      const isAuth = response.status === 401 || response.status === 403;
      const isRate = response.status === 429;
      const code = isAuth ? 'PROVIDER_AUTH_FAILED' : isRate ? 'QUOTA_EXHAUSTED' : 'PROVIDER_REQUEST_FAILED';

      if (isAuth) {
        meta.monitoringSuspended = true;
      } else {
        meta.consecutiveFailures += 1;
        meta.retryAfterAt = new Date(now() + (retryMs ?? computeBackoffMs(meta.consecutiveFailures))).toISOString();
      }

      transitionMeta(channelId, provider, meta, isAuth ? ConnectionState.EXPIRED : isRate ? ConnectionState.RATE_LIMITED : ConnectionState.ERROR, {
        action,
        accountId: `ai:${provider}`,
        errorCode: code,
        detail: sanitizeErrorMessage(code),
        capabilities: {
          read: isAuth ? 'unavailable' : meta.capabilities.read,
          inference: isAuth ? 'unavailable' : meta.capabilities.inference
        }
      });

      if (action === 'connect' || action === 'replace') throw fail(code, 400);
      return buildSnapshot(channelId, provider);
    }

    let models;
    try {
      models = [...new Set(endpoint.models(await response.json()).filter(x => typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(x)))].slice(0, 200);
    } catch {
      transitionMeta(channelId, provider, meta, ConnectionState.ERROR, { action, accountId: `ai:${provider}`, errorCode: 'PROVIDER_RESPONSE_INVALID' });
      if (action === 'connect' || action === 'replace') throw fail('PROVIDER_RESPONSE_INVALID', 400);
      return buildSnapshot(channelId, provider);
    }

    if (!models.length) {
      transitionMeta(channelId, provider, meta, ConnectionState.ERROR, { action, accountId: `ai:${provider}`, errorCode: 'NO_MODELS_AVAILABLE' });
      if (action === 'connect' || action === 'replace') throw fail('NO_MODELS_AVAILABLE', 400);
      return buildSnapshot(channelId, provider);
    }

    const nowIso = new Date(now()).toISOString();
    const testedModel = existing?.testedModel && models.includes(existing.testedModel) ? existing.testedModel : null;
    saveAiRow(provider, { key: useKey, models, verifiedAt: nowIso, testedModel });
    meta.connectedAt ??= nowIso;
    meta.lastSuccessAt = nowIso;
    meta.consecutiveFailures = 0;
    meta.retryAfterAt = null;
    meta.monitoringSuspended = false;

    transitionMeta(channelId, provider, meta, ConnectionState.CONNECTED, {
      action,
      accountId: `ai:${provider}`,
      detail: `${models.length} modelos verificados (0 tokens de inferencia).`,
      capabilities: {
        auth: 'api_key',
        read: 'available',
        permissions: 'verified',
        inference: testedModel ? 'available' : 'model_untested'
      }
    });

    // Keep localAiHandler in sync if present
    if (localAiHandler && (action === 'connect' || action === 'replace') && !vault) {
      try { await localAiHandler({ action: 'connect', provider, key: useKey }); } catch {}
    }

    return buildSnapshot(channelId, provider);
  }

  // Single-flight deduplicated execution per channelId:provider (or credentialRef)
  function runSingleFlight(channelId, provider, fn, credentialRef = null) {
    const k = stateKey(channelId, provider, credentialRef);
    if (inflight.has(k)) return inflight.get(k);
    const p = Promise.resolve().then(fn).finally(() => inflight.delete(k));
    inflight.set(k, p);
    return p;
  }

  async function handleAction(body = {}) {
    const { action = 'verify', channelId = 'demo', provider, token, key, version = 'v27.0', remember = true, credentialRef = null } = body;
    if (!checkChannelAllowed(channelId) || !ALL_PROVIDERS.includes(provider)) {
      throw fail('INVALID_ACCOUNT_INPUT', 400);
    }
    const catalog = PROVIDER_CATALOG[provider];
    const meta = getMeta(channelId, provider, credentialRef);

    if (action === 'history') {
      return { channelId, provider, history: [...meta.history] };
    }

    if (action === 'disconnect') {
      const prevRow = catalog.category === 'social' ? readSocialRow(channelId, provider, credentialRef) : readAiRow(provider);
      if (catalog.category === 'social') removeSocialRow(channelId, provider, credentialRef);
      else removeAiRow(provider);
      meta.monitoringSuspended = true;
      meta.permissionsGranted = null;
      meta.permissionsMissing = null;
      transitionMeta(channelId, provider, meta, ConnectionState.DISCONNECTED, {
        action: 'disconnect',
        accountId: prevRow?.accounts?.[0]?.id ?? (catalog.category === 'ai' ? `ai:${provider}` : null),
        detail: 'Credencial local eliminada (autorización remota intacta).',
        capabilities: defaultCapabilities(provider)
      });
      return { connection: buildSnapshot(channelId, provider, credentialRef), remoteRevoked: false };
    }

    if (action === 'revoke') {
      if (catalog.category !== 'social' || provider !== 'youtube') {
        throw fail('REMOTE_REVOKE_UNSUPPORTED', 400);
      }
      const row = readSocialRow(channelId, provider, credentialRef);
      const revokeTarget = row?.oauth?.refreshToken ?? row?.token ?? null;
      if (!revokeTarget) throw fail('NO_ACCOUNTS', 400);
      await revokeGoogleToken(revokeTarget, fetchImpl);
      removeSocialRow(channelId, provider, credentialRef);
      meta.monitoringSuspended = true;
      transitionMeta(channelId, provider, meta, ConnectionState.DISCONNECTED, {
        action: 'revoke',
        accountId: row?.accounts?.[0]?.id ?? null,
        detail: 'Autorización OAuth revocada remotamente y credencial local eliminada.',
        capabilities: defaultCapabilities(provider)
      });
      return { connection: buildSnapshot(channelId, provider, credentialRef), remoteRevoked: true };
    }

    if (action === 'renew') {
      if (catalog.category === 'social' && provider === 'youtube') {
        const effKey = socialKey(channelId, provider, credentialRef);
        const row = readSocialRow(channelId, provider, credentialRef);
        if (!row?.oauth) throw fail('MANUAL_RENEWAL_REQUIRED', 400);
        return runSingleFlight(channelId, provider, async () => {
          const refreshed = await refreshGoogleAccount(row, fetchImpl, now);
          saveSocialRow(channelId, provider, refreshed, Boolean(vault?.get(effKey)), credentialRef);
          const snap = await verifySocial(channelId, provider, { action: 'renew', inspectPerms: true, credentialRef });
          return { connection: snap, renewed: snap.capabilities.read==='available' && ['CONNECTED','EXPIRING','INSUFFICIENT_PERMISSIONS'].includes(snap.state) };
        }, credentialRef);
      }
      throw fail('MANUAL_RENEWAL_REQUIRED', 400);
    }

    if (['connect', 'replace', 'reconnect', 'verify', 'permissions'].includes(action)) {
      return runSingleFlight(channelId, provider, async () => {
        const snap = catalog.category === 'social'
          ? await verifySocial(channelId, provider, {
              token: (action === 'connect' || action === 'replace' || action === 'reconnect') ? (token ?? null) : null,
              version,
              remember,
              action,
              inspectPerms: action === 'permissions' || action === 'connect' || action === 'replace',
              credentialRef
            })
          : await verifyAi(channelId, provider, {
              key: (action === 'connect' || action === 'replace' || action === 'reconnect') ? (key ?? null) : null,
              action
            });
        return { connection: snap };
      }, credentialRef);
    }

    throw fail('INVALID_ACCOUNT_INPUT', 400);
  }

  function collectSocialSweepTargets(filterChannelId = null) {
    const out = [];
    const seenRefs = new Set();
    const realTargets = typeof getSocialTargets === 'function' ? (getSocialTargets() ?? []) : [];
    for (const t of realTargets) {
      if (filterChannelId && t.brandId !== filterChannelId && t.channelId !== filterChannelId) continue;
      const ref = t.credentialRef ?? `social:${t.channelId}:${t.provider}`;
      if (seenRefs.has(ref)) continue;
      seenRefs.add(ref);
      out.push({ channelId: t.channelId, provider: t.provider, credentialRef: ref, grantFingerprint: t.grantFingerprint ?? null });
    }
    const channels = filterChannelId ? [filterChannelId] : getAllowedChannels();
    for (const ch of channels) {
      for (const provider of ALL_PROVIDERS) {
        if (PROVIDER_CATALOG[provider]?.category !== 'social' || PROVIDER_CATALOG[provider]?.pendingExternalApproval) continue;
        const ref = `social:${ch}:${provider}`;
        if (seenRefs.has(ref)) continue;
        if (!readSocialRow(ch, provider, ref)?.token) continue;
        seenRefs.add(ref);
        out.push({ channelId: ch, provider, credentialRef: ref, grantFingerprint: null });
      }
    }
    return out;
  }

  async function sweepConfigured({ channelId = null } = {}) {
    const nowMs = now();
    const checked = [];
    const seenGrants = new Set();

    // 1. Social targets (including moved per-account social-acct:* references), deduplicated by grant
    for (const target of collectSocialSweepTargets(channelId)) {
      const { channelId: ch, provider, credentialRef } = target;
      const catalog = PROVIDER_CATALOG[provider];
      if (!catalog || catalog.pendingExternalApproval) continue;
      const useRef = credentialRef === `social:${ch}:${provider}` ? null : credentialRef;
      const meta = getMeta(ch, provider, useRef);
      if (meta.monitoringSuspended) continue;
      if (meta.retryAfterAt && Date.parse(meta.retryAfterAt) > nowMs) continue;

      const row = readSocialRow(ch, provider, useRef);
      if (!row?.token) continue;
      const fp = target.grantFingerprint ?? grantFpOf(provider, row);
      const grantKey = fp ? `${provider}:${fp}` : null;
      if (grantKey && seenGrants.has(grantKey)) continue;
      if (grantKey) seenGrants.add(grantKey);

      try {
        await runSingleFlight(ch, provider, () =>
          verifySocial(ch, provider, { action: 'monitor_sweep', credentialRef: useRef }),
          useRef
        );
        checked.push({ channelId: ch, provider, credentialRef });
      } catch {
        // Handled inside verifySocial
      }
    }

    // 2. AI providers (metadata /models only — zero inference tokens)
    const channels = channelId ? [channelId] : getAllowedChannels();
    for (const provider of ALL_PROVIDERS) {
      const catalog = PROVIDER_CATALOG[provider];
      if (catalog.category !== 'ai' || catalog.pendingExternalApproval) continue;
      const ch = channels[0] ?? 'demo';
      const meta = getMeta(ch, provider);
      if (meta.monitoringSuspended) continue;
      if (meta.retryAfterAt && Date.parse(meta.retryAfterAt) > nowMs) continue;
      if (!readAiRow(provider)?.key) continue;

      try {
        await runSingleFlight(ch, provider, () => verifyAi(ch, provider, { action: 'monitor_sweep' }));
        checked.push({ channelId: ch, provider });
      } catch {
        // Handled inside verifyAi
      }
    }

    lastSweepAt = new Date(now()).toISOString();
    if (intervalMinutes > 0 && running) {
      nextSweepAt = new Date(now() + intervalMinutes * 60_000).toISOString();
    } else {
      nextSweepAt = null;
    }
    return { checkedCount: checked.length, checked, lastSweepAt, nextSweepAt };
  }

  function scheduleTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (stopped || intervalMinutes === 0) {
      running = false;
      nextSweepAt = null;
      return;
    }
    running = true;
    const ms = intervalMinutes * 60_000;
    nextSweepAt = new Date(now() + ms).toISOString();
    timer = setInterval(() => {
      if (stopped) return;
      void sweepConfigured();
    }, ms);
    timer.unref?.();
  }

  function setIntervalMinutes(minutes) {
    const val = Number(minutes);
    if (!MONITOR_INTERVALS_MINUTES.includes(val)) {
      throw fail('INVALID_MONITOR_INTERVAL', 400);
    }
    intervalMinutes = val;
    if (vault) {
      vault.set('monitor:config', { intervalMinutes, updatedAt: new Date(now()).toISOString() });
    }
    if (!stopped) scheduleTimer();
    return getMonitorConfig();
  }

  function getMonitorConfig() {
    return {
      intervalMinutes,
      running,
      lastSweepAt,
      nextSweepAt,
      serverTimeUtc: new Date(now()).toISOString()
    };
  }

  function getOverview(channelId = 'demo') {
    if (!checkChannelAllowed(channelId)) throw fail('INVALID_ACCOUNT_INPUT', 400);
    return {
      channelId,
      officialMode: Boolean(officialMode),
      persistentVault: Boolean(vault),
      serverTimeUtc: new Date(now()).toISOString(),
      monitor: getMonitorConfig(),
      connections: ALL_PROVIDERS.map(p => buildSnapshot(channelId, p)),
      alerts: alerts.list({ channelId })
    };
  }

  async function sweepDueRefreshes() {
    if (stopped || !officialMode) return;
    const seenGrants = new Set();
    for (const target of collectSocialSweepTargets()) {
      if (target.provider !== 'youtube') continue;
      const { channelId, provider, credentialRef } = target;
      const useRef = credentialRef === `social:${channelId}:${provider}` ? null : credentialRef;
      const row = readSocialRow(channelId, provider, useRef);
      const meta = getMeta(channelId, provider, useRef);
      if (!row?.oauth?.refreshToken || !Number.isFinite(row.oauth.expiresAt) || row.oauth.expiresAt > now() + GOOGLE_REFRESH_MARGIN_MS || meta.monitoringSuspended || (meta.retryAfterAt && Date.parse(meta.retryAfterAt) > now())) continue;
      const fp = target.grantFingerprint ?? grantFpOf(provider, row);
      if (fp && seenGrants.has(fp)) continue; // Never refresh the same shared Google grant twice!
      if (fp) seenGrants.add(fp);
      try {
        await runSingleFlight(channelId, provider, () => verifySocial(channelId, provider, { action: 'automatic_refresh', credentialRef: useRef }), useRef);
      } catch {}
    }
  }

  function start({ runStartupCheck = true } = {}) {
    stopped = false;
    scheduleTimer();
    if(refreshTimer)clearInterval(refreshTimer);
    if(officialMode){refreshTimer=setInterval(()=>{void sweepDueRefreshes();},1000);refreshTimer.unref?.();}
    if (runStartupCheck && officialMode) {
      // Check configured connections on startup without blocking server boot
      queueMicrotask(() => { if (!stopped) void sweepConfigured(); });
    }
  }

  function stop() {
    stopped = true;
    if(refreshTimer){clearInterval(refreshTimer);refreshTimer=null;}
    running = false;
    nextSweepAt = null;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    getOverview,
    getSnapshotByCredentialRef: (channelId, provider, credentialRef) => buildSnapshot(channelId, provider, credentialRef),
    getMonitorConfig,
    setIntervalMinutes,
    sweepConfigured,
    sweepDueRefreshes,
    handleAction,
    alerts
  };
}
