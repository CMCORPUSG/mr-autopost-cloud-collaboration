// Unified Connection Model & Carousel Target Evaluator — MR AUTOPOST CLOUD
// Pure domain module: zero network, zero secret storage, safe for backend and Muse AI contracts.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const ConnectionState = Object.freeze({
  NOT_CONFIGURED: 'NOT_CONFIGURED',
  VERIFYING: 'VERIFYING',
  CONNECTED: 'CONNECTED',
  EXPIRING: 'EXPIRING',
  INSUFFICIENT_PERMISSIONS: 'INSUFFICIENT_PERMISSIONS',
  EXPIRED: 'EXPIRED',
  DISCONNECTED: 'DISCONNECTED',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  RATE_LIMITED: 'RATE_LIMITED',
  ERROR: 'ERROR'
});

export const VALID_CONNECTION_STATES = Object.freeze(Object.values(ConnectionState));

export const MONITOR_INTERVALS_MINUTES = Object.freeze([1, 5, 10, 15, 30, 0]);
export const DEFAULT_MONITOR_INTERVAL_MINUTES = 5;

export const CONNECTION_LED_MAP = Object.freeze({
  [ConnectionState.CONNECTED]: Object.freeze({
    color: 'green',
    animated: false,
    power: 'ON',
    label: 'ON – Conexión activa y verificada'
  }),
  [ConnectionState.VERIFYING]: Object.freeze({
    color: 'blue',
    animated: true,
    power: 'STANDBY',
    label: 'Verificando conexión'
  }),
  [ConnectionState.EXPIRING]: Object.freeze({
    color: 'yellow',
    animated: false,
    power: 'ON',
    label: 'Token próximo a vencer'
  }),
  [ConnectionState.INSUFFICIENT_PERMISSIONS]: Object.freeze({
    color: 'yellow',
    animated: false,
    power: 'ON',
    label: 'Permisos insuficientes'
  }),
  [ConnectionState.RATE_LIMITED]: Object.freeze({
    color: 'yellow',
    animated: false,
    power: 'ON',
    label: 'Límite de API alcanzado'
  }),
  [ConnectionState.EXPIRED]: Object.freeze({
    color: 'red',
    animated: false,
    power: 'OFF',
    label: 'OFF – Token vencido'
  }),
  [ConnectionState.DISCONNECTED]: Object.freeze({
    color: 'red',
    animated: false,
    power: 'OFF',
    label: 'OFF – Desconectado'
  }),
  [ConnectionState.PROVIDER_UNAVAILABLE]: Object.freeze({
    color: 'red',
    animated: false,
    power: 'OFF',
    label: 'OFF – Proveedor no disponible'
  }),
  [ConnectionState.ERROR]: Object.freeze({
    color: 'red',
    animated: false,
    power: 'OFF',
    label: 'OFF – Error de conexión'
  }),
  [ConnectionState.NOT_CONFIGURED]: Object.freeze({
    color: 'gray',
    animated: false,
    power: 'OFF',
    label: 'Cuenta no configurada'
  })
});

export function connectionLed(state) {
  return CONNECTION_LED_MAP[state] ?? CONNECTION_LED_MAP[ConnectionState.NOT_CONFIGURED];
}

export const PROVIDER_CATALOG = Object.freeze({
  facebook: Object.freeze({
    provider: 'facebook',
    category: 'social',
    displayName: 'Facebook',
    preferredAuth: 'oauth',
    fallbackAuth: 'token',
    supportsOfficialOAuth: true,
    supportsTokenRefresh: 'manual_reauth',
    supportsRemoteRevoke: false,
    requiredReadPermissions: Object.freeze(['pages_show_list', 'pages_read_engagement']),
    requiredPublishPermissions: Object.freeze(['pages_manage_posts', 'pages_read_engagement']),
    requiredStatsPermissions: Object.freeze(['read_insights']),
    docsUrl: 'https://developers.facebook.com/docs/graph-api/'
  }),
  instagram: Object.freeze({
    provider: 'instagram',
    category: 'social',
    displayName: 'Instagram',
    preferredAuth: 'oauth',
    fallbackAuth: 'token',
    supportsOfficialOAuth: true,
    supportsTokenRefresh: 'manual_reauth',
    supportsRemoteRevoke: false,
    requiredReadPermissions: Object.freeze(['pages_show_list', 'instagram_basic']),
    requiredPublishPermissions: Object.freeze(['instagram_content_publish', 'instagram_basic']),
    requiredStatsPermissions: Object.freeze(['instagram_manage_insights']),
    docsUrl: 'https://developers.facebook.com/docs/instagram-platform/'
  }),
  youtube: Object.freeze({
    provider: 'youtube',
    category: 'social',
    displayName: 'YouTube',
    preferredAuth: 'oauth',
    fallbackAuth: 'token',
    supportsOfficialOAuth: true,
    supportsTokenRefresh: 'automatic_oauth',
    supportsRemoteRevoke: true,
    requiredReadPermissions: Object.freeze(['https://www.googleapis.com/auth/youtube.readonly']),
    requiredPublishPermissions: Object.freeze(['https://www.googleapis.com/auth/youtube.force-ssl', 'https://www.googleapis.com/auth/youtube.upload']),
    requiredStatsPermissions: Object.freeze(['https://www.googleapis.com/auth/yt-analytics.readonly']),
    docsUrl: 'https://developers.google.com/youtube/v3'
  }),
  tiktok: Object.freeze({
    provider: 'tiktok',
    category: 'social',
    displayName: 'TikTok',
    preferredAuth: 'oauth',
    fallbackAuth: 'none',
    supportsOfficialOAuth: false,
    supportsTokenRefresh: 'unsupported',
    supportsRemoteRevoke: false,
    pendingExternalApproval: true,
    pendingReason: 'Verificación empresarial y auditoría oficial de TikTok Content Posting API pendientes.',
    requiredReadPermissions: Object.freeze(['user.info.basic']),
    requiredPublishPermissions: Object.freeze(['video.publish']),
    requiredStatsPermissions: Object.freeze(['video.list']),
    docsUrl: 'https://developers.tiktok.com/doc/content-posting-api-get-started'
  }),
  gemini: Object.freeze({
    provider: 'gemini',
    category: 'ai',
    displayName: 'Gemini',
    preferredAuth: 'api_key',
    fallbackAuth: 'none',
    supportsOfficialOAuth: false,
    supportsTokenRefresh: 'api_key_static',
    supportsRemoteRevoke: false,
    docsUrl: 'https://ai.google.dev/gemini-api/docs'
  }),
  gpt: Object.freeze({
    provider: 'gpt',
    category: 'ai',
    displayName: 'GPT (OpenAI)',
    preferredAuth: 'api_key',
    fallbackAuth: 'none',
    supportsOfficialOAuth: false,
    supportsTokenRefresh: 'api_key_static',
    supportsRemoteRevoke: false,
    docsUrl: 'https://platform.openai.com/docs/api-reference'
  }),
  claude: Object.freeze({
    provider: 'claude',
    category: 'ai',
    displayName: 'Claude (Anthropic)',
    preferredAuth: 'api_key',
    fallbackAuth: 'none',
    supportsOfficialOAuth: false,
    supportsTokenRefresh: 'api_key_static',
    supportsRemoteRevoke: false,
    docsUrl: 'https://docs.anthropic.com/'
  }),
  muse: Object.freeze({
    provider: 'muse',
    category: 'ai',
    displayName: 'Muse AI',
    preferredAuth: 'pending_official_docs',
    fallbackAuth: 'none',
    supportsOfficialOAuth: false,
    supportsTokenRefresh: 'unsupported',
    supportsRemoteRevoke: false,
    pendingExternalApproval: true,
    pendingReason: 'Condicionado a documentación y endpoint oficial verificable de Muse AI.',
    docsUrl: null
  })
});

export const ALL_PROVIDERS = Object.freeze(Object.keys(PROVIDER_CATALOG));
export const SOCIAL_PROVIDERS = Object.freeze(ALL_PROVIDERS.filter(p => PROVIDER_CATALOG[p].category === 'social'));
export const AI_PROVIDERS = Object.freeze(ALL_PROVIDERS.filter(p => PROVIDER_CATALOG[p].category === 'ai'));

const EXPIRING_THRESHOLD_MS = 24 * 60 * 60 * 1000; // 24 hours

export function defaultCapabilities(provider) {
  const meta = PROVIDER_CATALOG[provider];
  if (!meta) {
    return {
      auth: 'none',
      read: 'unavailable',
      permissions: 'unknown',
      stats: 'unavailable',
      publish: 'unavailable',
      refresh: 'unsupported',
      inference: 'not_applicable'
    };
  }
  if (meta.category === 'ai') {
    return {
      auth: meta.pendingExternalApproval ? 'pending_official_docs' : 'none',
      read: 'unavailable',
      permissions: 'unknown',
      stats: 'not_applicable',
      publish: 'not_applicable',
      refresh: meta.supportsTokenRefresh,
      inference: 'unavailable'
    };
  }
  return {
    auth: 'none',
    read: 'unavailable',
    permissions: 'unknown',
    stats: 'unavailable',
    publish: meta.pendingExternalApproval ? 'pending_approval' : 'blocked_policy',
    refresh: meta.supportsTokenRefresh,
    inference: 'not_applicable'
  };
}

export function deriveExpirationState(expiresAt, nowMs = Date.now(), thresholdMs = EXPIRING_THRESHOLD_MS) {
  if (!expiresAt) return { status: 'unknown', remainingMs: null };
  const ts = typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return { status: 'unknown', remainingMs: null };
  const remainingMs = ts - nowMs;
  if (remainingMs <= 0) return { status: 'expired', remainingMs: 0 };
  if (remainingMs <= thresholdMs) return { status: 'expiring', remainingMs };
  return { status: 'valid', remainingMs };
}

export function createConnectionSnapshot({
  channelId,
  provider,
  accountId = null,
  accountName = null,
  accounts = [],
  state = ConnectionState.NOT_CONFIGURED,
  authMode = 'none',
  tokenType = null,
  saved = false,
  connectedAt = null,
  lastCheckedAt = null,
  lastSuccessAt = null,
  nextCheckAt = null,
  expiresAt = null,
  permissionsGranted = null,
  permissionsMissing = null,
  capabilities = null,
  models = [],
  testedModel = null,
  lastErrorCode = null,
  lastErrorMessage = null,
  monitoringSuspended = false,
  retryAfterAt = null,
  history = [],
  nowMs = Date.now()
} = {}) {
  const meta = PROVIDER_CATALOG[provider] ?? { displayName: provider, category: 'unknown' };
  const safeState = VALID_CONNECTION_STATES.includes(state) ? state : ConnectionState.ERROR;
  const led = connectionLed(safeState);
  const expiry = deriveExpirationState(expiresAt, nowMs, provider==='youtube'&&authMode==='oauth'?300_000:undefined);
  const caps = { ...defaultCapabilities(provider), ...(capabilities ?? {}) };
  const elapsedSinceSuccessMs = lastSuccessAt && Number.isFinite(Date.parse(lastSuccessAt))
    ? Math.max(0, nowMs - Date.parse(lastSuccessAt))
    : null;

  return {
    channelId: String(channelId ?? 'demo'),
    provider: String(provider ?? ''),
    category: meta.category,
    displayName: meta.displayName,
    accountId: accountId ?? (accounts[0]?.id ?? null),
    accountName: accountName ?? (accounts.length ? accounts.map(a => a.name).join(', ') : null),
    accounts: accounts.map(a => ({ id: String(a.id), name: String(a.name), ...(a.type ? { type: String(a.type) } : {}) })),
    state: safeState,
    power: led.power,
    led,
    authMode,
    tokenType: tokenType ?? null,
    saved: Boolean(saved),
    connectedAt: connectedAt ?? null,
    lastCheckedAt: lastCheckedAt ?? null,
    lastSuccessAt: lastSuccessAt ?? null,
    elapsedSinceSuccessMs,
    nextCheckAt: nextCheckAt ?? null,
    expiresAt: expiresAt ? (typeof expiresAt === 'number' ? new Date(expiresAt).toISOString() : String(expiresAt)) : null,
    tokenStatus: safeState === ConnectionState.NOT_CONFIGURED
      ? 'not_configured'
      : safeState === ConnectionState.EXPIRED
        ? 'expired'
        : safeState === ConnectionState.EXPIRING
          ? 'expiring'
          : safeState === ConnectionState.CONNECTED || safeState === ConnectionState.INSUFFICIENT_PERMISSIONS
            ? (expiry.status === 'unknown' ? 'active_no_expiry_reported' : expiry.status)
            : 'unavailable',
    remainingMs: expiry.remainingMs,
    permissionsGranted: Array.isArray(permissionsGranted) ? [...permissionsGranted] : null,
    permissionsMissing: Array.isArray(permissionsMissing) ? [...permissionsMissing] : null,
    capabilities: caps,
    models: Array.isArray(models) ? [...models] : [],
    testedModel: testedModel ?? null,
    lastError: lastErrorCode ? { code: String(lastErrorCode), message: String(lastErrorMessage ?? lastErrorCode) } : null,
    monitoringSuspended: Boolean(monitoringSuspended),
    retryAfterAt: retryAfterAt ?? null,
    pendingExternalApproval: Boolean(meta.pendingExternalApproval),
    pendingReason: meta.pendingReason ?? null,
    history: Array.isArray(history) ? history.slice(0, 50) : []
  };
}

// Fase 10: Flexible carousel limits per platform API without arbitrary 10-image cap in preparation,
// never truncating or splitting without user approval, blocking only incompatible targets.
export const CAROUSEL_PLATFORM_LIMITS = Object.freeze({
  facebook: Object.freeze({ min: 2, max: 35, apiVersion: 'v27.0', notes: 'Publicación multifoto según límites efectivos de Graph API.' }),
  instagram: Object.freeze({ min: 2, max: 10, apiVersion: 'v27.0', notes: 'Instagram Graph API limita carruseles a 10 elementos (JPEG).' }),
  tiktok: Object.freeze({ min: 2, max: 35, apiVersion: 'v2', notes: 'TikTok Photo Post admite hasta 35 imágenes cuando la app esté auditada.' }),
  youtube: Object.freeze({ min: 0, max: 0, apiVersion: 'v3', notes: 'YouTube Data API no admite carruseles de fotos en Shorts.' })
});

export function evaluateCarouselTargets(imageCount, requestedPlatforms = ['facebook', 'instagram', 'tiktok', 'youtube']) {
  const count = Number(imageCount);
  if (!Number.isInteger(count) || count < 0) {
    throw Object.assign(new Error('Invalid carousel image count'), { code: 'INVALID_CAROUSEL_COUNT' });
  }
  const targets = {};
  for (const platform of requestedPlatforms) {
    const limit = CAROUSEL_PLATFORM_LIMITS[platform];
    if (!limit || limit.max === 0) {
      targets[platform] = {
        compatible: false,
        state: 'blocked',
        reason: 'PLATFORM_CAROUSEL_UNSUPPORTED',
        maxAllowed: 0,
        requiresSplitApproval: false,
        autoSplitApplied: false,
        autoTruncated: false
      };
      continue;
    }
    if (count < limit.min) {
      targets[platform] = {
        compatible: false,
        state: 'blocked',
        reason: 'CAROUSEL_TOO_FEW_IMAGES',
        maxAllowed: limit.max,
        requiresSplitApproval: false,
        autoSplitApplied: false,
        autoTruncated: false
      };
      continue;
    }
    if (count > limit.max) {
      targets[platform] = {
        compatible: false,
        state: 'blocked',
        reason: 'CAROUSEL_EXCEEDS_PLATFORM_LIMIT',
        maxAllowed: limit.max,
        requiresSplitApproval: true,
        autoSplitApplied: false,
        autoTruncated: false
      };
      continue;
    }
    targets[platform] = {
      compatible: true,
      state: 'prepared',
      reason: null,
      maxAllowed: limit.max,
      requiresSplitApproval: false,
      autoSplitApplied: false,
      autoTruncated: false
    };
  }
  return {
    imageCount: count,
    preparationAllowed: count >= 2,
    autoSplitApplied: false,
    autoTruncated: false,
    targets
  };
}

// Immutable Official Destination Contract for Codex execution & revalidation (zero secrets, server HMAC-signed).
export function createDestinationContract({
  bindingId = null,
  brandId,
  platform,
  officialAccountId,
  credentialRef,
  grantFingerprint = null,
  authorizedScopes = [],
  publishAuthorized = false,
  expiresAt = null,
  capturedAt = new Date().toISOString(),
  signingKey = null
} = {}) {
  const bId = String(brandId ?? '').trim();
  const plat = String(platform ?? '').trim();
  const acctId = String(officialAccountId ?? '').trim();
  const credRef = String(credentialRef ?? '').trim();
  const fp = grantFingerprint ? String(grantFingerprint).trim() : null;
  const bind = bindingId ? String(bindingId).trim() : null;
  const scopes = Array.isArray(authorizedScopes) ? [...new Set(authorizedScopes.map(String))].sort() : [];
  const pubAuth = publishAuthorized === true;
  const exp = expiresAt ? String(expiresAt) : null;
  if (!bId || !SOCIAL_PROVIDERS.includes(plat) || !acctId || !credRef) {
    throw Object.assign(new Error('INVALID_DESTINATION_CONTRACT'), { code: 'INVALID_DESTINATION_CONTRACT', status: 400 });
  }
  const canonicalPayload = `mr-autopost:destination-contract:v2\n${bind ?? ''}\n${bId}\n${plat}\n${acctId}\n${credRef}\n${fp ?? ''}\n${scopes.join(',')}\n${pubAuth ? '1' : '0'}\n${exp ?? ''}\n${capturedAt}`;
  const contractDigest = createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
  const signature = Buffer.isBuffer(signingKey) && signingKey.length >= 16
    ? createHmac('sha256', signingKey).update(canonicalPayload, 'utf8').digest('hex')
    : null;
  return Object.freeze({
    version: 'v2',
    bindingId: bind,
    brandId: bId,
    platform: plat,
    officialAccountId: acctId,
    credentialRef: credRef,
    grantFingerprint: fp,
    authorizedScopes: Object.freeze(scopes),
    publishAuthorized: pubAuth,
    expiresAt: exp,
    capturedAt: String(capturedAt),
    contractDigest,
    signature
  });
}

export function verifyDestinationContractDigest(contract, { signingKey = null } = {}) {
  if (!contract || typeof contract !== 'object' || contract.version !== 'v2') return false;
  try {
    const recomputed = createDestinationContract({
      bindingId: contract.bindingId,
      brandId: contract.brandId,
      platform: contract.platform,
      officialAccountId: contract.officialAccountId,
      credentialRef: contract.credentialRef,
      grantFingerprint: contract.grantFingerprint,
      authorizedScopes: contract.authorizedScopes,
      publishAuthorized: contract.publishAuthorized,
      expiresAt: contract.expiresAt,
      capturedAt: contract.capturedAt,
      signingKey
    });
    if (recomputed.contractDigest !== contract.contractDigest) return false;
    if (Buffer.isBuffer(signingKey) && signingKey.length >= 16) {
      if (typeof contract.signature !== 'string' || contract.signature.length !== recomputed.signature.length) return false;
      return timingSafeEqual(Buffer.from(contract.signature, 'utf8'), Buffer.from(recomputed.signature, 'utf8'));
    }
    return true;
  } catch {
    return false;
  }
}
