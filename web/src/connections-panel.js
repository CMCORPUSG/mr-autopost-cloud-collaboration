// Smart Connections & Monitoring UI Module — MR AUTOPOST CLOUD
// Independent module for Muse AI coordination. Zero browser storage of secrets.

import { esc, badge, button, platformLogo } from './components.js';
import { t, formatDate as i18nFormatDate } from './i18n/index.js';

const capLabel = (key) => ({
  available: t('common.available'),
  unavailable: t('common.unavailable'),
  unknown: t('common.nd'),
  verified: t('dashboard.readyBadge'),
  partial: t('dashboard.connectedPartial'),
  missing: t('common.pending'),
  blocked_policy: t('common.readOnlyBlocked'),
  pending_approval: t('common.pendingApproval'),
  not_applicable: t('common.nd'),
  automatic_oauth: 'OAuth 2.0',
  manual_reauth: t('common.reconnect'),
  api_key_static: 'API Key',
  unsupported: t('common.unavailable'),
  model_untested: t('common.unverified')
}[key] ?? key ?? t('common.nd'));

const tokenLabel = (key) => ({
  not_configured: t('common.notConfigured'),
  expired: t('brain.failed'),
  expiring: t('common.pending'),
  valid: t('dashboard.connectedBadge'),
  active_no_expiry_reported: t('common.on'),
  unavailable: t('common.unavailable')
}[key] ?? key ?? t('common.nd'));

const INTERVAL_OPTIONS = [
  [1, 'Cada 1 minuto'],
  [5, 'Cada 5 minutos (predeterminado)'],
  [10, 'Cada 10 minutos'],
  [15, 'Cada 15 minutos'],
  [30, 'Cada 30 minutos'],
  [0, 'Verificación manual']
];

export function formatLocalDate(iso, tz = 'America/Lima') {
  return i18nFormatDate(iso, { timeZone: tz || 'America/Lima' });
}

export function formatDurationMs(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return t('common.nd');
  const abs = Math.max(0, Math.floor(ms / 1000));
  if (abs < 60) return `${abs} s`;
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  if (mins < 60) return `${mins} min ${secs} s`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return `${hours} h ${remMins} min`;
  const days = Math.floor(hours / 24);
  return `${days} d ${hours % 24} h`;
}

export function renderLedIndicator(snapshot) {
  const led = snapshot?.led ?? { color: 'gray', animated: false, power: 'OFF', label: 'Cuenta no configurada' };
  const state = snapshot?.state ?? 'NOT_CONFIGURED';
  return `<span class="conn-led-badge" data-conn-state="${esc(state)}" data-led-color="${esc(led.color)}">` +
    `<span class="conn-led-dot conn-led-dot--${esc(led.color)}" aria-hidden="true"></span>` +
    `<span class="conn-power-pill conn-power-pill--${esc(led.power)}">${esc(led.power)}</span>` +
    `<span>${esc(led.label)}</span>` +
    `</span>`;
}

export function renderToast(toast) {
  if (!toast?.message) return '';
  const tone = toast.tone ?? 'info';
  return `<div class="conn-toast conn-toast--${esc(tone)}" role="status" aria-live="polite">` +
    `<span>${esc(toast.message)}</span>` +
    `${button(t('common.close'), { accion: 'conn-toast-close' })}` +
    `</div>`;
}

export function renderMonitorBar({ monitor, officialMode, busy }) {
  const interval = monitor?.intervalMinutes ?? 5;
  const options = INTERVAL_OPTIONS.map(([val, label]) =>
    `<option value="${val}" ${Number(interval) === val ? 'selected' : ''}>${esc(label)}</option>`
  ).join('');
  return `<section class="conn-monitor-bar" aria-label="${esc(t('social.monitorTitle'))}">` +
    `<div class="conn-monitor-controls">` +
      `<label>${esc(t('social.monitorTitle'))} <select id="connMonitorInterval" data-action="conn-interval" ${!officialMode || busy ? 'disabled' : ''}>${options}</select></label>` +
      `${button(busy ? t('common.loading') : t('common.verifyNow'), { accion: 'conn-sweep-now', variante: 'primary', disabled: !officialMode || busy })}` +
      `${button(t('common.refresh'), { accion: 'local-account-refresh', disabled: busy })}` +
    `</div>` +
    `<div class="conn-monitor-meta">` +
      `<span>${esc(t('channels.lastSync'))}: <strong>${esc(formatLocalDate(monitor?.lastSweepAt))}</strong></span>` +
      `<span>${esc(t('social.nextCheck'))}: <strong data-live-until="${esc(monitor?.nextSweepAt ?? '')}">${monitor?.nextSweepAt ? esc(formatDurationMs(Date.parse(monitor.nextSweepAt) - Date.now())) : esc(t('common.pending'))}</strong></span>` +
      `<span><strong>${officialMode ? esc(t('app.officialMode')) : esc(t('app.simMode'))}</strong></span>` +
    `</div>` +
  `</section>`;
}

export function renderPermissionsBlock(snapshot) {
  const granted = snapshot?.permissionsGranted;
  const missing = snapshot?.permissionsMissing;
  if (!granted && !missing) return '<strong>N/D (consultar permisos)</strong>';
  const gHtml = (granted ?? []).map(p => `<span class="conn-perm-tag conn-perm-tag--ok">✓ ${esc(p)}</span>`).join('');
  const mHtml = (missing ?? []).map(p => `<span class="conn-perm-tag conn-perm-tag--missing">! ${esc(p)}</span>`).join('');
  return `<div class="conn-perm-tags">${gHtml}${mHtml || '<span class="conn-perm-tag conn-perm-tag--ok">Sin faltantes detectados</span>'}</div>`;
}

export function renderConnectionCard({ snapshot, formats, isBusy, formHtml = '', officialMode = false }) {
  const key = snapshot.provider;
  const name = snapshot.displayName;
  const caps = snapshot.capabilities ?? {};
  const isConnected = snapshot.state === 'CONNECTED' || snapshot.state === 'EXPIRING' || snapshot.state === 'INSUFFICIENT_PERMISSIONS';
  const needsCredential = snapshot.state === 'NOT_CONFIGURED' || snapshot.state === 'EXPIRED' || snapshot.state === 'DISCONNECTED' || snapshot.state === 'ERROR';
  const canAutoRenew = caps.refresh === 'automatic_oauth' && snapshot.saved;
  const viaZernio = snapshot.authMode === 'zernio_api_key';

  const historyItems = (snapshot.history ?? []).slice(0, 12).map(h =>
    `<li><span><strong>${esc(h.action)}</strong> · ${esc(h.detail)}</span><small>${esc(formatLocalDate(h.at))}</small></li>`
  ).join('');

  return `<section class="card platform-card platform-card--${esc(key)}" data-conn-card="${esc(key)}" data-conn-state="${esc(snapshot.state)}">` +
    `<div class="platform-hero">` +
      `<span class="platform-orb platform-orb--a" aria-hidden="true"></span>` +
      `<span class="platform-orb platform-orb--b" aria-hidden="true"></span>` +
      `<span class="platform-logo-lg">${platformLogo(key, name)}</span>` +
      `<div><h2 class="ctitle">${esc(name)}</h2><p class="sub tight">${esc(formats)}</p></div>` +
      `${renderLedIndicator(snapshot)}` +
    `</div>` +
    `<div class="card__body">` +
      `<div class="status-list">` +
        `<div class="row between"><span>${esc(t('channels.activeDestination'))}</span><strong>${esc(snapshot.accountName || t('common.notConfigured'))}</strong></div>` +
        `<div class="row between"><span>${esc(t('social.accountId'))}</span><strong>${esc(snapshot.accountId??t('common.nd'))}</strong></div>` +
        `<div class="row between"><span>${esc(t('recognition.tableStatus'))}</span><strong>${esc(snapshot.state)}</strong></div>` +
        `<div class="row between"><span>Token</span><strong>${esc(tokenLabel(snapshot.tokenStatus))}</strong></div>` +
        `<div class="row between"><span>${esc(t('social.connectedAt'))}</span><strong>${esc(formatLocalDate(snapshot.connectedAt))}</strong></div>` +
        `<div class="row between"><span>${esc(t('channels.lastSync'))}</span><strong>${esc(formatLocalDate(snapshot.lastSuccessAt))}</strong></div>` +
        `<div class="row between"><span>${esc(t('common.elapsed'))}</span><strong data-live-since="${esc(snapshot.lastSuccessAt ?? '')}">${snapshot.lastSuccessAt ? esc(formatDurationMs(Date.now() - Date.parse(snapshot.lastSuccessAt))) : esc(t('common.nd'))}</strong></div>` +
        `<div class="row between"><span>${esc(t('social.nextCheck'))}</span><strong data-live-until="${esc(snapshot.nextCheckAt ?? '')}">${snapshot.nextCheckAt ? esc(formatDurationMs(Date.parse(snapshot.nextCheckAt) - Date.now())) : esc(t('common.nd'))}</strong></div>` +
        `<div class="row between"><span>${esc(t('social.tokenExpiry'))}</span><strong>${esc(formatLocalDate(snapshot.expiresAt))}</strong></div>` +
        `<div class="row between"><span>${esc(t('social.timeRemaining'))}</span><strong data-live-expiry="${esc(snapshot.expiresAt ?? '')}">${snapshot.expiresAt ? esc(formatDurationMs(Date.parse(snapshot.expiresAt) - Date.now())) : esc(t('common.nd'))}</strong></div>` +
        `<div class="row between"><span>${esc(t('social.lastError'))}</span><strong>${esc(snapshot.lastError?.message ?? t('common.none'))}</strong></div>` +
      `</div>` +
      `<div class="conn-caps-grid" aria-label="${esc(name)}">` +
        `<div class="conn-cap-item"><span>${esc(t('channels.readCap'))}</span><strong>${esc(capLabel(caps.read))}</strong></div>` +
        `<div class="conn-cap-item"><span>${esc(t('social.stats'))}</span><strong>${esc(capLabel(caps.stats))}</strong></div>` +
        `<div class="conn-cap-item"><span>${esc(t('channels.publishCap'))}</span><strong>${esc(capLabel(caps.publish))}</strong></div>` +
        `<div class="conn-cap-item"><span>${esc(t('common.refresh'))}</span><strong>${esc(capLabel(caps.refresh))}</strong></div>` +
      `</div>` +
      `<div><small>${esc(t('social.permissions'))}:</small>${renderPermissionsBlock(snapshot)}</div>` +
      `${snapshot.lastError ? `<div class="conn-error-box" role="alert"><strong>${esc(snapshot.lastError.code)}:</strong> ${esc(snapshot.lastError.message)}</div>` : ''}` +
      `${snapshot.pendingExternalApproval ? `<p class="hint">${esc(snapshot.pendingReason)}</p>` : ''}` +
      `<p class="row">` +
        `${viaZernio ? button(t('common.verifyNow'), {accion:'zernio-refresh',variante:'primary',disabled:isBusy||!officialMode}) : snapshot.pendingExternalApproval
          ? button(t('common.pendingApproval'), { disabled: true })
          : needsCredential
            ? button(snapshot.state === 'DISCONNECTED' ? t('common.reconnect') : t('social.connectAccount'), { accion: 'local-account-open:' + key, variante: 'primary', disabled: isBusy })
            : button(isBusy ? t('common.loading') : t('common.verifyNow'), { accion: 'conn-verify:' + key, variante: 'primary', disabled: isBusy || !officialMode })}` +
        `${!viaZernio && !snapshot.pendingExternalApproval && isConnected ? button(t('social.changeToken'), { accion: 'local-account-open:' + key, disabled: isBusy }) : ''}` +
      `</p>` +
      (viaZernio ? '<p class="hint">Zernio API v2.</p>' : `<details class="platform-more"><summary>${esc(t('history.title'))}</summary>` +
        `<p class="row">` +
          `${button(t('social.permissions'), { accion: 'conn-permissions:' + key, disabled: snapshot.pendingExternalApproval || !snapshot.saved || isBusy || !officialMode })}` +
          `${button(t('common.reconnect'), { accion: canAutoRenew ? 'conn-renew:' + key : 'local-account-open:' + key, disabled: snapshot.pendingExternalApproval || isBusy })}` +
          `${button(t('common.disconnect'), { accion: 'conn-disconnect:' + key, disabled: snapshot.pendingExternalApproval || (!snapshot.saved && !isConnected) || isBusy })}` +
          `${key === 'youtube' && snapshot.authMode === 'oauth' ? button('Revoke OAuth', { accion: 'conn-revoke:' + key, disabled: isBusy || !officialMode }) : ''}` +
        `</p>` +
        `${historyItems ? `<ul class="conn-history-list">${historyItems}</ul>` : '<p class="hint">Sin historial de conexión en esta sesión.</p>'}` +
      `</details>`) +
      `${formHtml}` +
      `${(snapshot.accounts ?? []).map(a => `<p class="hint">✓ ${esc(a.name)} · ${esc(a.id)}</p>`).join('')}` +
    `</div>` +
  `</section>`;
}

export function renderZernioCard({ zernio = null, preflight = null, busy = false, officialMode = false } = {}) {
  const connected = zernio?.connected === true;
  const zcrActive = zernio?.zeroContentRetention?.active === true;
  const consent = zernio?.tempStorageConsent === true;
  const accounts = zernio?.accounts ?? [];
  const used = zernio?.accountsUsed ?? accounts.length;
  const limit = zernio?.accountLimit ?? 2;

  const statusBadge = !connected
    ? badge('Sin conectar', 'neutral')
    : !zcrActive
      ? badge('ZCR inactivo (bloqueado)', 'bad')
      : !consent
        ? badge('Falta consentimiento temporal', 'warn')
        : badge('Zernio v2 listo (IG + TikTok)', 'ok');

  const accountRows = accounts.length
    ? accounts.map(a => `<p class="hint">✓ <strong>${esc(a.platform)}</strong>: ${esc(a.name)} ${a.username ? '(' + esc(a.username) + ')' : ''} · ID ${esc(a.id)}</p>`).join('')
    : '<p class="hint">Conecta tu API Key de Zernio para detectar automáticamente Instagram y TikTok.</p>';

  const netRows = preflight?.networks
    ? `<div class="conn-caps-grid">${Object.values(preflight.networks).map(n =>
        `<div class="conn-cap-item"><span>${esc(n.platform)} (${esc(n.adapter)})</span><strong>${n.publishReady ? 'Publicación lista' : esc(n.reason)}</strong></div>`
      ).join('')}</div>`
    : '';

  return `<section class="card platform-card" data-zernio-card="true"><div class="card__body">` +
    `<div class="row between">` +
      `<div><h2 class="ctitle">Zernio API v2 (Instagram + TikTok · Plan ${esc(zernio?.plan ?? 'free')})</h2><p class="sub tight">Cuentas usadas: ${used}/${limit} · Retención cero: ${zcrActive ? 'ACTIVA (none)' : 'NO VERIFICADA'}</p></div>` +
      `${statusBadge}` +
    `</div>` +
    `${accountRows}` +
    `${netRows}` +
    `${!connected
      ? `<div class="local-account-form"><label>API Key de Zernio<input id="zernioApiKey" class="token-field" type="password" autocomplete="new-password" data-lpignore="true" data-1p-ignore="true" spellcheck="false" placeholder="Pega tu API Key oficial de Zernio"></label>` +
        `<label><input type="checkbox" id="zernioTempConsent"> Autorizo almacenamiento temporal de Zernio (eliminación automática bajo Zero Content Retention)</label>` +
        `<div class="row">${button(busy ? 'Conectando…' : 'Conectar Zernio y detectar cuentas', { accion: 'zernio-connect', variante: 'primary', disabled: busy || !officialMode })}</div></div>`
      : `<div class="row">` +
        `<label><input type="checkbox" data-action="zernio-consent" ${consent ? 'checked' : ''} ${busy ? 'disabled' : ''}> Consentimiento de almacenamiento temporal Zernio (ZCR)</label>` +
        `${button(busy ? 'Verificando…' : 'Verificar Zernio y 4 redes', { accion: 'zernio-refresh', variante: 'primary', disabled: busy || !officialMode })}` +
        `${button('Desconectar Zernio', { accion: 'zernio-disconnect', disabled: busy || !officialMode })}` +
      `</div>`}` +
  `</div></section>`;
}

export function renderAlertsPanel({ alerts = [], filterStatus = 'all', filterProvider = '' } = {}) {
  const filtered = alerts.filter(a =>
    (filterStatus === 'all' || a.status === filterStatus) &&
    (!filterProvider || a.provider === filterProvider)
  );
  const activeCount = alerts.filter(a => a.status === 'active').length;
  const resolvedCount = alerts.filter(a => a.status === 'resolved').length;

  const rows = filtered.length
    ? filtered.map(a =>
        `<div class="conn-alert-row conn-alert-row--${esc(a.status)}">` +
          `<div>` +
            `${badge(a.status === 'active' ? 'Activo' : 'Resuelto', a.status === 'active' ? (a.severity === 'error' ? 'bad' : 'warn') : 'ok')} ` +
            `<strong>${esc(a.provider)} · ${esc(a.incidentType)}</strong>` +
            `<p class="hint">${esc(a.message)} (ocurrencias: ${a.occurrences})</p>` +
          `</div>` +
          `<small>${esc(formatLocalDate(a.lastSeenAt))}</small>` +
        `</div>`
      ).join('')
    : '<p class="hint">Sin alertas de conexión registradas para este filtro.</p>';

  return `<section class="card conn-alerts-panel"><div class="card__body">` +
    `<div class="row between">` +
      `<h3>${esc(t('social.alertsTitle'))} (${activeCount} / ${resolvedCount})</h3>` +
      `${button(t('social.clearResolved'), { accion: 'conn-alerts-clear', disabled: alerts.length === 0 })}` +
    `</div>` +
    `<div class="filters">` +
      `<select id="connAlertStatus" aria-label="Filtrar estado de alertas">` +
        `<option value="all" ${filterStatus === 'all' ? 'selected' : ''}>Todas</option>` +
        `<option value="active" ${filterStatus === 'active' ? 'selected' : ''}>Solo activas</option>` +
        `<option value="resolved" ${filterStatus === 'resolved' ? 'selected' : ''}>Solo resueltas</option>` +
      `</select>` +
      `<select id="connAlertProvider" aria-label="Filtrar proveedor de alertas">` +
        `<option value="" ${!filterProvider ? 'selected' : ''}>Todos los proveedores</option>` +
        `${['facebook', 'instagram', 'youtube', 'tiktok', 'gemini', 'gpt', 'claude', 'muse'].map(p => `<option value="${p}" ${filterProvider === p ? 'selected' : ''}>${p}</option>`).join('')}` +
      `</select>` +
    `</div>` +
    `${rows}` +
    `<p class="hint">Limpiar elimina los avisos de esta marca, no repara conexiones ni cambia permisos. Las incidencias nuevas podrán volver a aparecer.</p>` +
  `</div></section>`;
}

let liveTimer = null;
export function startLiveCounters() {
  if (liveTimer) return;
  liveTimer = setInterval(() => {
    const nowMs = Date.now();
    for (const el of document.querySelectorAll('[data-live-since]')) {
      const iso = el.dataset.liveSince;
      if (!iso) continue;
      const ts = Date.parse(iso);
      if (Number.isFinite(ts)) el.textContent = formatDurationMs(nowMs - ts);
    }
    for (const el of document.querySelectorAll('[data-live-until]')) {
      const iso = el.dataset.liveUntil;
      if (!iso) continue;
      const ts = Date.parse(iso);
      if (Number.isFinite(ts)) el.textContent = ts > nowMs ? formatDurationMs(ts - nowMs) : 'En curso / pendiente';
    }
    for (const el of document.querySelectorAll('[data-live-expiry]')) {
      const iso = el.dataset.liveExpiry;
      if (!iso) continue;
      const ts = Date.parse(iso);
      if (Number.isFinite(ts)) el.textContent = ts > nowMs ? formatDurationMs(ts - nowMs) : 'Vencido';
    }
  }, 1000);
}
