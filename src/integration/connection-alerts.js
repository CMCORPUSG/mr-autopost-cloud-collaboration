// Intelligent Connection Alerts Engine — MR AUTOPOST CLOUD
// Deduplicates by (channelId, provider, accountId, incidentType), fires only on state transitions,
// protects active errors from manual clearing, and prepares authorized SMTP notifications (never sent in tests).

import { ConnectionState } from '../core/connection-model.js';

export const AlertIncidentType = Object.freeze({
  TOKEN_EXPIRING: 'TOKEN_EXPIRING',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  INSUFFICIENT_PERMISSIONS: 'INSUFFICIENT_PERMISSIONS',
  PERMISSIONS_REVOKED: 'PERMISSIONS_REVOKED',
  INTERNET_LOST: 'INTERNET_LOST',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  QUOTA_EXHAUSTED: 'QUOTA_EXHAUSTED',
  ACCOUNT_DISCONNECTED: 'ACCOUNT_DISCONNECTED',
  PUBLISH_UNAVAILABLE: 'PUBLISH_UNAVAILABLE',
  CONNECTION_RESTORED: 'CONNECTION_RESTORED'
});

const INCIDENT_META = Object.freeze({
  [AlertIncidentType.TOKEN_EXPIRING]: { severity: 'warn', text: 'El token está próximo a vencer. Renuévalo antes de que caduque.' },
  [AlertIncidentType.TOKEN_EXPIRED]: { severity: 'error', text: 'El token ha vencido o fue rechazado por el proveedor. Se requiere renovación.' },
  [AlertIncidentType.INSUFFICIENT_PERMISSIONS]: { severity: 'warn', text: 'Permisos insuficientes para operar esta cuenta.' },
  [AlertIncidentType.PERMISSIONS_REVOKED]: { severity: 'error', text: 'Se revocaron permisos previamente concedidos en el proveedor.' },
  [AlertIncidentType.INTERNET_LOST]: { severity: 'error', text: 'Pérdida de conectividad a Internet detectada.' },
  [AlertIncidentType.PROVIDER_UNAVAILABLE]: { severity: 'error', text: 'La API oficial del proveedor no está disponible temporalmente.' },
  [AlertIncidentType.QUOTA_EXHAUSTED]: { severity: 'warn', text: 'Cuota o límite de solicitudes de la API alcanzado.' },
  [AlertIncidentType.ACCOUNT_DISCONNECTED]: { severity: 'warn', text: 'La cuenta fue desconectada.' },
  [AlertIncidentType.PUBLISH_UNAVAILABLE]: { severity: 'warn', text: 'La capacidad de publicación dejó de estar disponible.' },
  [AlertIncidentType.CONNECTION_RESTORED]: { severity: 'ok', text: 'La conexión fue restablecida y verificada.' }
});

const DEFAULT_RESOLVED_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_RESOLVED_TTL_MS = 60 * 1000;
const MAX_RESOLVED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_HISTORY_ITEMS = 200;

export function validateSmtpConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') {
    throw Object.assign(new Error('INVALID_SMTP_CONFIG'), { code: 'INVALID_SMTP_CONFIG', status: 400 });
  }
  const host = String(cfg.host ?? '').trim();
  const port = Number(cfg.port);
  const from = String(cfg.from ?? '').trim();
  const to = String(cfg.to ?? '').trim();
  if (!host || !/^[A-Za-z0-9.-]{3,253}$/.test(host)) {
    throw Object.assign(new Error('INVALID_SMTP_HOST'), { code: 'INVALID_SMTP_HOST', status: 400 });
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Object.assign(new Error('INVALID_SMTP_PORT'), { code: 'INVALID_SMTP_PORT', status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw Object.assign(new Error('INVALID_SMTP_ADDRESS'), { code: 'INVALID_SMTP_ADDRESS', status: 400 });
  }
  return {
    enabled: cfg.enabled === true,
    host,
    port,
    secure: cfg.secure !== false,
    from,
    to,
    authorized: cfg.authorized === true
  };
}

export function createConnectionAlertEngine({
  now = Date.now,
  resolvedTtlMs = DEFAULT_RESOLVED_TTL_MS,
  smtpTransport = null,
  allowRealEmail = false
} = {}) {
  const alerts = new Map();
  let ttlMs = clampTtl(resolvedTtlMs);
  let smtpConfig = null;
  const emailAudit = [];

  function clampTtl(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return DEFAULT_RESOLVED_TTL_MS;
    return Math.max(MIN_RESOLVED_TTL_MS, Math.min(MAX_RESOLVED_TTL_MS, Math.round(num)));
  }

  function dedupKey(channelId, provider, accountId, incidentType) {
    return `${channelId}:${provider}:${accountId || 'default'}:${incidentType}`;
  }

  function pruneExpiredResolved() {
    const t = now();
    for (const [key, item] of alerts) {
      if (item.status === 'resolved' && item.resolvedAt && Date.parse(item.resolvedAt) + ttlMs <= t) {
        alerts.delete(key);
      }
    }
    if (alerts.size > MAX_HISTORY_ITEMS) {
      const resolved = [...alerts.entries()]
        .filter(([, a]) => a.status === 'resolved')
        .sort((a, b) => Date.parse(a[1].lastSeenAt) - Date.parse(b[1].lastSeenAt));
      for (const [key] of resolved) {
        if (alerts.size <= MAX_HISTORY_ITEMS) break;
        alerts.delete(key);
      }
    }
  }

  function dispatchEmailIfAuthorized(alert) {
    if (!smtpConfig || !smtpConfig.enabled || !smtpConfig.authorized) return;
    // Automated tests & default runtime NEVER send real emails unless allowRealEmail === true and transport is provided.
    const isTestEnv = process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT !== undefined;
    if (!allowRealEmail || isTestEnv || typeof smtpTransport !== 'function') {
      emailAudit.push({
        at: new Date(now()).toISOString(),
        mode: 'suppressed_dry_run',
        to: smtpConfig.to,
        incidentType: alert.incidentType,
        provider: alert.provider,
        channelId: alert.channelId
      });
      return;
    }
    try {
      void Promise.resolve(smtpTransport({
        from: smtpConfig.from,
        to: smtpConfig.to,
        subject: `[MR AUTOPOST CLOUD] ${alert.provider} · ${alert.incidentType}`,
        text: `${alert.message} (${alert.channelId} / ${alert.provider})`
      })).catch(() => {});
    } catch {
      // Never crash monitoring on email delivery failure.
    }
  }

  function raise({ channelId, provider, accountId = null, incidentType, message = null }) {
    const meta = INCIDENT_META[incidentType];
    if (!meta) return null;
    pruneExpiredResolved();
    const key = dedupKey(channelId, provider, accountId, incidentType);
    const iso = new Date(now()).toISOString();
    const existing = alerts.get(key);

    // Deduplication: if this exact incident is already active, increment count without re-notifying.
    if (existing && existing.status === 'active') {
      existing.lastSeenAt = iso;
      existing.occurrences += 1;
      if (message) existing.message = String(message).slice(0, 300);
      return { alert: { ...existing }, notified: false };
    }

    const isRestored = incidentType === AlertIncidentType.CONNECTION_RESTORED;
    const entry = {
      id: key,
      channelId: String(channelId),
      provider: String(provider),
      accountId: accountId ? String(accountId) : null,
      incidentType,
      severity: meta.severity,
      status: isRestored ? 'resolved' : 'active',
      message: String(message ?? meta.text).slice(0, 300),
      firstSeenAt: iso,
      lastSeenAt: iso,
      resolvedAt: isRestored ? iso : null,
      occurrences: 1
    };
    alerts.set(key, entry);
    dispatchEmailIfAuthorized(entry);
    return { alert: { ...entry }, notified: true };
  }

  function resolveMatching({ channelId, provider, accountId = null, incidentTypes = null }) {
    const iso = new Date(now()).toISOString();
    let count = 0;
    for (const item of alerts.values()) {
      if (item.channelId !== channelId || item.provider !== provider) continue;
      if (accountId && item.accountId && item.accountId !== accountId) continue;
      if (item.status !== 'active') continue;
      if (Array.isArray(incidentTypes) && !incidentTypes.includes(item.incidentType)) continue;
      item.status = 'resolved';
      item.resolvedAt = iso;
      item.lastSeenAt = iso;
      count++;
    }
    return count;
  }

  function onTransition({ channelId, provider, accountId = null, previousState, nextState, previousCapabilities = null, nextCapabilities = null, errorCode = null }) {
    if (previousState === nextState && previousCapabilities?.publish === nextCapabilities?.publish) {
      return [];
    }
    const emitted = [];

    // Detect publication capability loss independently of connection state.
    if (previousCapabilities?.publish === 'available' && nextCapabilities?.publish && nextCapabilities.publish !== 'available') {
      const r = raise({ channelId, provider, accountId, incidentType: AlertIncidentType.PUBLISH_UNAVAILABLE });
      if (r?.notified) emitted.push(r.alert);
    }

    if (nextState === ConnectionState.CONNECTED) {
      const resolved = resolveMatching({ channelId, provider, accountId });
      const wasUnhealthy = previousState && [
        ConnectionState.EXPIRED,
        ConnectionState.DISCONNECTED,
        ConnectionState.PROVIDER_UNAVAILABLE,
        ConnectionState.RATE_LIMITED,
        ConnectionState.ERROR,
        ConnectionState.INSUFFICIENT_PERMISSIONS,
        ConnectionState.EXPIRING
      ].includes(previousState);
      if (wasUnhealthy || resolved > 0) {
        const r = raise({ channelId, provider, accountId, incidentType: AlertIncidentType.CONNECTION_RESTORED });
        if (r?.notified) emitted.push(r.alert);
      }
      return emitted;
    }

    const mapStateToIncident = () => {
      if (nextState === ConnectionState.EXPIRING) return AlertIncidentType.TOKEN_EXPIRING;
      if (nextState === ConnectionState.EXPIRED) return AlertIncidentType.TOKEN_EXPIRED;
      if (nextState === ConnectionState.INSUFFICIENT_PERMISSIONS) {
        return previousState === ConnectionState.CONNECTED
          ? AlertIncidentType.PERMISSIONS_REVOKED
          : AlertIncidentType.INSUFFICIENT_PERMISSIONS;
      }
      if (nextState === ConnectionState.RATE_LIMITED) return AlertIncidentType.QUOTA_EXHAUSTED;
      if (nextState === ConnectionState.DISCONNECTED) return AlertIncidentType.ACCOUNT_DISCONNECTED;
      if (nextState === ConnectionState.PROVIDER_UNAVAILABLE) {
        return errorCode === 'INTERNET_LOST' ? AlertIncidentType.INTERNET_LOST : AlertIncidentType.PROVIDER_UNAVAILABLE;
      }
      if (nextState === ConnectionState.ERROR) return AlertIncidentType.PROVIDER_UNAVAILABLE;
      return null;
    };

    const incidentType = mapStateToIncident();
    if (incidentType) {
      const r = raise({ channelId, provider, accountId, incidentType });
      if (r?.notified) emitted.push(r.alert);
    }
    return emitted;
  }

  function list({ channelId = null, provider = null, severity = null, status = 'all' } = {}) {
    pruneExpiredResolved();
    return [...alerts.values()]
      .filter(a => (!channelId || a.channelId === channelId)
        && (!provider || a.provider === provider)
        && (!severity || a.severity === severity)
        && (status === 'all' || a.status === status))
      .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))
      .map(a => ({ ...a }));
  }

  // Never removes or hides active errors!
  function clearResolved(channelId = null) {
    let removed = 0;
    for (const [key, item] of alerts) {
      if (channelId && item.channelId !== channelId) continue;
      if (item.status === 'resolved') {
        alerts.delete(key);
        removed++;
      }
    }
    return { removed, remainingActive: list({ channelId, status: 'active' }).length };
  }

  // Manual deletion of the displayed notification records only. Connection state and gates are untouched.
  function clearByIds(ids) {
    let removed = 0;
    for (const id of new Set(Array.isArray(ids) ? ids : [])) {
      if (alerts.delete(id)) removed++;
    }
    return { removed };
  }

  function setResolvedTtlMs(nextTtlMs) {
    ttlMs = clampTtl(nextTtlMs);
    pruneExpiredResolved();
    return ttlMs;
  }

  function configureSmtp(cfg) {
    smtpConfig = validateSmtpConfig(cfg);
    return {
      configured: true,
      enabled: smtpConfig.enabled,
      authorized: smtpConfig.authorized,
      host: smtpConfig.host,
      port: smtpConfig.port,
      from: smtpConfig.from,
      to: smtpConfig.to
    };
  }

  function getSmtpStatus() {
    if (!smtpConfig) return { configured: false, enabled: false, authorized: false };
    return {
      configured: true,
      enabled: smtpConfig.enabled,
      authorized: smtpConfig.authorized,
      host: smtpConfig.host,
      port: smtpConfig.port,
      from: smtpConfig.from,
      to: smtpConfig.to
    };
  }

  return {
    raise,
    resolveMatching,
    onTransition,
    list,
    clearResolved,
    clearByIds,
    setResolvedTtlMs,
    getResolvedTtlMs: () => ttlMs,
    configureSmtp,
    getSmtpStatus,
    getEmailAudit: () => emailAudit.map(x => ({ ...x }))
  };
}
