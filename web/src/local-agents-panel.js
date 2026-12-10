// Local AI Agents UI Panel — MR AUTOPOST CLOUD (adapted from Sloth MIT agent-settings UX)
// Provides:
// - Lateral provider sidebar menu (GPT, Claude, Gemini, Muse AI) with real ON/OFF LEDs
// - Default "Tu suscripción" vs optional "API Key" mode selector (zero automatic paid fallback)
// - Connect, Install, Add Another Account, Switch Active Account, Check Updates, Verify, Disconnect
// - Installed version & update availability, available models, tokens, turns, active days, quotas & error diagnostics
// - Preserves one-row-per-provider list in order GPT, Claude, Gemini, Muse AI & responsive light/dark themes.

import { esc, badge, button, platformLogo, cloudflareLogo } from './components.js';
import { t, formatNumber, formatDate as i18nFormatDate } from './i18n/index.js';

const ORDER = ['gemini', 'muse', 'gpt', 'claude'];

import { agentAuthUrl } from './agent-auth-links.js';
// Bundled vector marks: no external image request.
const BRAND_MARKS=Object.freeze({"gemini":"<svg class=\"agent-brand-mark\" aria-hidden=\"true\" focusable=\"false\" height=\"32\" style=\"flex:none;line-height:1\" viewBox=\"0 0 24 24\" width=\"32\" xmlns=\"http://www.w3.org/2000/svg\"><title>Gemini</title><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"#3186FF\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-0-_R_0_)\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-1-_R_0_)\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-2-_R_0_)\"></path><defs><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-0-_R_0_\" x1=\"7\" x2=\"11\" y1=\"15.5\" y2=\"12\"><stop stop-color=\"#08B962\"></stop><stop offset=\"1\" stop-color=\"#08B962\" stop-opacity=\"0\"></stop></linearGradient><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-1-_R_0_\" x1=\"8\" x2=\"11.5\" y1=\"5.5\" y2=\"11\"><stop stop-color=\"#F94543\"></stop><stop offset=\"1\" stop-color=\"#F94543\" stop-opacity=\"0\"></stop></linearGradient><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-2-_R_0_\" x1=\"3.5\" x2=\"17.5\" y1=\"13.5\" y2=\"12\"><stop stop-color=\"#FABC12\"></stop><stop offset=\".46\" stop-color=\"#FABC12\" stop-opacity=\"0\"></stop></linearGradient></defs></svg>","muse":"<svg class=\"agent-brand-mark\" aria-hidden=\"true\" focusable=\"false\" fill=\"none\" height=\"32\" style=\"flex:none;line-height:1\" viewBox=\"0 0 24 24\" width=\"32\" xmlns=\"http://www.w3.org/2000/svg\"><title>Muse</title><path d=\"M5.91 3.869C6.777 3.869 7.396 4.546 7.396 5.607 7.396 6.669 7.225 7.626 6.941 9.659 6.738 11.084 6.389 13.258 6.243 14.162 6.523 13.628 7.178 12.378 7.294 12.144 8.666 9.375 10.096 6.901 10.508 6.246 11.054 5.372 11.535 5.021 12.278 5.021 12.664 5.022 13.124 5.217 13.352 5.477 13.66 5.829 13.725 6.398 13.714 7.019 13.698 7.97 13.574 9.486 13.405 11.177 13.33 11.929 13.185 13.466 13.087 14.496 13.965 12.925 15.591 10.035 16.246 9.025 16.817 8.146 17.392 7.579 18.164 7.579 18.83 7.579 19.651 8.05 19.603 9.302 19.531 11.149 19.264 15.174 19.143 16.979 19.96 15.79 21.033 14.029 21.436 13.367 21.842 12.698 22.26 12.157 22.894 12.139 23.544 12.12 23.979 12.562 23.999 13.244 24.019 13.927 23.612 14.694 23.072 15.565 22.486 16.511 21.831 17.523 21.033 18.468 20.236 19.413 19.502 20.131 18.384 20.131 17.382 20.131 16.677 19.465 16.628 18.246 16.602 17.607 16.723 16.234 16.814 15.16 16.92 13.917 17.048 12.717 17.137 11.923 16.256 13.535 14.402 16.912 13.568 18.23 12.752 19.52 12.355 19.974 11.493 19.975 10.631 19.975 10.253 19.354 10.241 18.42 10.227 17.407 10.988 11.324 11.246 9.297 10.828 10.191 9.801 12.385 9.157 13.69 8.534 14.953 7.489 17.135 6.73 18.393 6.184 19.298 5.57 19.975 4.66 19.975 3.75 19.975 3.236 19.363 3.236 18.379 3.236 17.395 3.521 15.756 3.827 13.723 3.98 12.739 4.155 11.667 4.352 10.53 4.496 9.708 4.746 8.26 4.9 7.371 4.2 8.461 2.941 10.423 2.558 11.014 2.131 11.671 1.749 12.15 1.115 12.15 0.416 12.15 0 11.605 0 10.971 0 10.337 0.322 9.848 0.846 8.988 1.518 7.883 2.726 6.377 3.388 5.586 4.168 4.654 4.947 3.869 5.91 3.869Z\" fill=\"url(#lobe-icons-muse-_R_0_)\"></path><defs><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-muse-_R_0_\" x1=\"31.979\" x2=\"5.981\" y1=\"26.171\" y2=\"-3.014\"><stop offset=\".255\" stop-color=\"#0082FB\"></stop><stop offset=\".697\" stop-color=\"#0064E0\"></stop><stop offset=\"1\" stop-color=\"#0040DC\"></stop></linearGradient></defs></svg>","gpt":"<svg class=\"agent-brand-mark\" aria-hidden=\"true\" focusable=\"false\" fill=\"#10A37F\" fill-rule=\"evenodd\" height=\"32\" style=\"flex:none;line-height:1\" viewBox=\"0 0 24 24\" width=\"32\" xmlns=\"http://www.w3.org/2000/svg\"><title>OpenAI</title><path d=\"M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z\"></path></svg>","claude":"<svg class=\"agent-brand-mark\" aria-hidden=\"true\" focusable=\"false\" height=\"32\" style=\"flex:none;line-height:1\" viewBox=\"0 0 24 24\" width=\"32\" xmlns=\"http://www.w3.org/2000/svg\"><title>Claude</title><path d=\"M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z\" fill=\"#D97757\" fill-rule=\"nonzero\"></path></svg>"});
export const aiProviderLogo=(id,placement='stage')=>ORDER.includes(id)?BRAND_MARKS[id].replace(/lobe-icons-[A-Za-z0-9_-]+/g,m=>m+'-'+placement):'';

const META = Object.freeze({
  gpt: { name: 'ChatGPT / GPT', engine: 'OpenAI ChatGPT · acceso local autorizado vía Codex CLI (distinto del modelo ChatGPT)', supportsApiKey: true },
  claude: { name: 'Claude', engine: 'Claude Code / Agent SDK', supportsApiKey: true },
  gemini: { name: 'Gemini', engine: 'Cerebro principal · Google Antigravity (ACP)', supportsApiKey: true },
  muse: { name: 'Muse AI Web', engine: 'Muse AI Web · Modo Asistido Autorizado (muse.ai)', supportsApiKey: false }
});

function formatDate(iso) {
  return i18nFormatDate(iso);
}

function formatQuotaHtml(agent) {
  const q = agent?.quota;
  if (!q) return '<span>N/D</span>';
  if (Array.isArray(q.windows) && q.windows.length > 0) {
    return `<div class="agent-quota-bars">${q.windows.map((w) => {
      const used = Math.max(0, Math.min(100, Math.round(Number(w.usedPercent ?? 0))));
      const rem = 100 - used;
      const reset = w.resetsAt ? ` · reinicia ${formatDate(w.resetsAt)}` : '';
      return `<div class="agent-quota-row"><span>${esc(w.name)}: <strong>${rem}% libre</strong>${esc(reset)}</span><progress value="${used}" max="100"></progress></div>`;
    }).join('')}</div>`;
  }
  if (q.exhausted) return `<span>Agotada${q.nextResetAt ? ' (reinicia ' + esc(formatDate(q.nextResetAt)) + ')' : ''}</span>`;
  if (q.note) return `<span>${esc(q.note)}</span>`;
  return '<span>N/D</span>';
}

function formatVersion(agent) {
  if (!agent?.installed) return 'No instalada';
  const base = agent.version || 'detectada';
  if (agent.updateAvailable && agent.latestVersion) return `${base} (actualización disponible: ${agent.latestVersion})`;
  if (agent.latestVersion) return `${base} (al día)`;
  return base;
}

function statusPill(agent) {
  const status = agent?.status || 'OFF';
  const map = {
    ON: { color: 'green', power: 'ON', label: t('dashboard.connectedBadge') },
    CONNECTING: { color: 'blue', power: 'OFF', label: t('common.loading') },
    QUOTA_EXHAUSTED: { color: 'amber', power: 'OFF', label: t('ai.quota') },
    ERROR: { color: 'red', power: 'OFF', label: t('brain.failed') },
    NOT_INSTALLED: { color: 'gray', power: 'OFF', label: t('common.notInstalled') },
    OFF: { color: 'gray', power: 'OFF', label: t('common.disconnected') }
  };
  const info = map[status] || map.OFF;
  return `<span class="conn-led-badge" data-agent-status="${esc(status)}" data-led-color="${esc(info.color)}">` +
    `<span class="conn-led-dot conn-led-dot--${esc(info.color)}" aria-hidden="true"></span>` +
    `<span class="conn-power-pill conn-power-pill--${esc(info.power)}">${esc(info.power)}</span>` +
    `<span>${esc(info.label)}</span>` +
    `</span>`;
}

function installLabel(agent) {
  if (!agent?.installed) return t('common.notInstalled');
  if (agent.binarySource === 'existing_system_c' || agent.binarySource === 'system_path') {
    return t('common.installedSystem');
  }
  if (agent.binarySource === 'project_runtime') return t('common.installedLocal');
  return t('common.installed');
}

export function renderLocalAgentsSection({
  localAgentsState,
  selectedProvider = 'gemini',
  apiConnections = [],
  busy = false,
  busyProviders = new Set(),
  officialMode = false,
  museUi = null,
  museConnector = null,
  cloudflareTunnel = null
} = {}) {
  const agentsMap = localAgentsState?.agents ?? {};
  const connector = museConnector ?? localAgentsState?.museConnector ?? null;
  const cf = cloudflareTunnel ?? localAgentsState?.cloudflareTunnel ?? null;
  const readyCount = localAgentsState?.readyCount ?? 0;
  const allFourReady = localAgentsState?.allFourReady === true;
  const activeId = ORDER.includes(selectedProvider) ? selectedProvider : 'gemini';

  const detail = (label, value) =>
    `<div class="conn-detail"><span>${esc(label)}</span><strong>${esc(value ?? 'N/D')}</strong></div>`;

  const banner = `<div class="row between local-agents-summary" data-local-agents-summary="true">` +
    `<div>` +
      `<strong>Orquestador Colectivo MR (cuentas personales · resiliente · sin punto único de fallo)</strong>` +
      `<p class="hint">Gemini (coordinador preferente) · Muse AI · GPT · Claude colaboran y se sustituyen dinámicamente ante fallos o cuotas: <strong>${readyCount}/4 verificados</strong>. Predeterminado: <strong>Tu suscripción</strong> (cero costos adicionales).</p>` +
    `</div>` +
    `<div class="row">` +
      `${badge(allFourReady ? '4/4 equipo completo' : readyCount >= 2 ? `${readyCount}/4 modo resiliente` : readyCount === 1 ? '1/4 modo degradado' : '0/4 en espera', allFourReady ? 'ok' : readyCount >= 1 ? 'info' : 'warn')}` +
      `${button(busy ? t('common.loading') : t('ai.verifyAll'), { accion: 'local-agent-verify-all', variante: 'primary', disabled: busy || !officialMode })}` +
      `${button(t('ai.checkUpdates'), { accion: 'local-agent-check-updates', disabled: busy || !officialMode })}` +
    `</div>` +
  `</div>`;

  // Sloth-inspired lateral provider sidebar menu (responsive: stacks cleanly on mobile)
  const sidebar = `<nav class="agents-sidebar" aria-label="Menú lateral de proveedores IA">` +
    ORDER.map((id) => {
      const a = agentsMap[id] ?? { status: 'OFF', installed: false };
      const meta = META[id];
      const dotColor = a.status === 'ON' ? 'green' : a.status === 'CONNECTING' ? 'blue' : a.status === 'QUOTA_EXHAUSTED' ? 'amber' : a.status === 'ERROR' ? 'red' : 'gray';
      const power = a.status === 'ON' ? 'ON' : 'OFF';
      return `<button type="button" class="agents-sidebar__item ${id === activeId ? 'is-active' : ''}" data-action="local-agent-focus:${id}" aria-pressed="${id === activeId}">` +
        `<span class="ai-logo ai-logo--${id}" aria-hidden="true">${aiProviderLogo(id,'sidebar')}</span>` +
        `<span class="agents-sidebar__text"><strong>${esc(meta.name)}</strong><small>${esc(a.account || (a.installed ? 'Listo para conectar' : 'Sin instalar'))}</small></span>` +
        `<span class="agents-sidebar__status"><span class="conn-led-dot conn-led-dot--${dotColor}"></span><small>${power}</small></span>` +
      `</button>`;
    }).join('') +
  `</nav>`;

  const rows = ORDER.map((id) => {
    const a = agentsMap[id] ?? { provider: id, installed: false, authenticated: false, status: 'OFF', authMode: 'subscription', availableModels: [], profiles: ['default'], activeProfile: 'default', usage: null };
    const meta = META[id];
    const rowBusy = busyProviders.has(id);
    const loginPending = a.login?.status === 'pending';
    const models = Array.isArray(a.availableModels) ? a.availableModels : [];
    const profiles = Array.isArray(a.profiles) && a.profiles.length ? a.profiles : ['default'];
    const authMode = a.authMode === 'api_key' && meta.supportsApiKey ? 'api_key' : 'subscription';
    const apiConn = apiConnections.find((x) => x.provider === id);
    const usage = a.usage ?? {};
    const turns = Number(usage.turns ?? usage.calls ?? 0);
    const activeDays = Number(usage.activeDaysCount ?? (Array.isArray(usage.activeDays) ? usage.activeDays.length : 0));
    const tokensTotal = formatNumber(Number(usage.tokensTotal ?? 0));

    const modeTabs = id === 'muse'
      ? `<div class="agent-mode-switch" role="group" aria-label="Modalidad de acceso ${esc(meta.name)}">` +
          `<span class="badge badge--info">Modo Asistido Autorizado · muse.ai</span>` +
          `<span class="hint">Cuenta personal · sin tarjeta bancaria · sin exportación de cookies ni automatización prohibida</span>` +
        `</div>`
      : `<div class="agent-mode-switch" role="group" aria-label="Modalidad de acceso ${esc(meta.name)}">` +
          `<button type="button" class="btn ${authMode === 'subscription' ? 'btn--primary' : 'btn--secondary'}" data-action="local-agent-mode:${id}:subscription" aria-pressed="${authMode === 'subscription'}" ${rowBusy ? 'disabled' : ''}>${esc(t('ai.yourSubscription'))}</button>` +
          `${meta.supportsApiKey
            ? `<button type="button" class="btn ${authMode === 'api_key' ? 'btn--primary' : 'btn--secondary'}" data-action="local-agent-mode:${id}:api_key" aria-pressed="${authMode === 'api_key'}" ${rowBusy ? 'disabled' : ''}>${esc(t('ai.apiKeyOptional'))}</button>`
            : `<span class="hint">Acceso oficial verificado</span>`}` +
        `</div>`;

    const modelSelect = models.length
      ? `<label class="agent-model-select"><span>${esc(t('ai.selectedModel'))}</span><select data-action="local-agent-model:${id}" ${rowBusy || !officialMode ? 'disabled' : ''}>` +
          models.map((m) => `<option value="${esc(m.id)}" ${m.id === a.selectedModel ? 'selected' : ''}>${esc(m.label || m.id)}</option>`).join('') +
        `</select></label>`
      : '';

    const profileSelect = profiles.length > 1
      ? `<label class="agent-model-select"><span>${esc(t('ai.activeAccount'))}</span><select data-action="local-agent-profile:${id}" ${rowBusy || !officialMode ? 'disabled' : ''}>` +
          profiles.map((p) => `<option value="${esc(p)}" ${p === a.activeProfile ? 'selected' : ''}>${esc(p === 'default' ? t('ai.mainAccount') : p)}</option>`).join('') +
        `</select></label>`
      : '';

    const museWorkspaceUrl = agentAuthUrl('muse', a.workspaceUrl || a.portalUrl) || 'https://muse.ai/';
    const loginUrl = agentAuthUrl(id, a.login?.authUrl) || (id === 'muse' ? museWorkspaceUrl : null);
    const loginNotice = a.login?.status === 'pending' && id === 'muse'
      ? `<div class="muse-web-box" role="region" aria-label="Confirmación de sesión Muse AI Web">` +
          `<strong>Inicio de sesión autorizado en Espacio de trabajo Muse AI:</strong>` +
          `<p class="hint">1. Abre exclusivamente tu espacio <a href="${esc(museWorkspaceUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(museWorkspaceUrl)}</a> e inicia sesión con tu cuenta personal (resuelve tú mismo MFA/CAPTCHA si aparece; nunca accedemos a tus conversaciones personales). 2. Completa solo los datos reales visibles (opcional; nunca pegues contraseñas, cookies ni tokens) y confirma tu sesión.</p>` +
          `<div class="row"><a class="btn btn--primary" href="${esc(museWorkspaceUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Abrir Espacio de trabajo Muse AI</a></div>` +
          `<div class="muse-web-grid">` +
            `<label>Nombre visible (opcional)<input id="museWebName" type="text" maxlength="100" autocomplete="off" placeholder="Tal como aparece en muse.ai"></label>` +
            `<label>Correo vinculado (opcional)<input id="museWebEmail" type="email" maxlength="160" autocomplete="off" placeholder="usuario@example.com"></label>` +
            `<label>Plan detectado en portal (opcional)<input id="museWebPlan" type="text" maxlength="80" autocomplete="off" placeholder="Ej. Personal / Promocional"></label>` +
            `<label>Modelo visible en portal (opcional)<input id="museWebModel" type="text" maxlength="80" autocomplete="off" placeholder="Ej. Muse Spark"></label>` +
            `<label>Saldo promocional observado (opcional)<input id="museWebPromo" type="text" maxlength="100" autocomplete="off" placeholder="Ej. lectura real en muse.ai"></label>` +
          `</div>` +
          `<label class="muse-web-check"><input id="museWebConfirmed" type="checkbox"> Confirmo que inicié sesión personalmente en https://muse.ai/ sin exportar cookies ni registrar método de pago.</label>` +
          `<div class="row">` +
            `${button('Confirmar sesión activa', { accion: 'muse-web-confirm-session', variante: 'primary', disabled: rowBusy })}` +
            `${button('Cancelar', { accion: 'local-agent-cancel-login:muse', disabled: rowBusy })}` +
          `</div>` +
        `</div>`
      : a.login?.status === 'pending'
        ? `<div class="conn-error-box" role="status"><strong>Autorización oficial en curso:</strong> Completa el inicio de sesión en tu navegador.` +
            `${loginUrl ? ` <a class="btn btn--primary" href="${esc(loginUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Abrir autorización oficial</a>` : '<span> Preparando el enlace oficial… Si el agente abre el navegador por su cuenta, completa allí el acceso.</span>'}` +
            `${a.login.userCode ? ` · Código: <code>${esc(a.login.userCode)}</code>` : ''} ` +
            `${button('Cancelar', { accion: `local-agent-cancel-login:${id}` })}</div>`
        : '';

    const diagnosticText = !loginPending && a.lastError?.message
      ? `<div class="conn-error-box" role="alert"><strong>Diagnóstico (${esc(a.lastError.code || 'AVISO')}):</strong> ${esc(a.lastError.message)}</div>`
      : (id === 'muse' && !loginPending
          ? `<div class="muse-web-restriction" role="status"><strong>Diagnóstico:</strong> ${a.status === 'ON'
              ? `Sesión asistida verificada (${esc(a.browserName || 'navegador del sistema')}${a.sessionExpiresAt ? ` · vence ${esc(formatDate(a.sessionExpiresAt))}` : ''}). Portal https://muse.ai/ accesible.`
              : 'Sin sesión confirmada. Inicia sesión en https://muse.ai/ y confírmala para habilitar Muse AI Web.'}</div>`
          : '');

    const apiKeyPanel = authMode === 'api_key' && meta.supportsApiKey
      ? `<div class="agent-apikey-note"><p class="hint">Alternativa opcional con API Key oficial (${apiConn ? `clave verificada · ${apiConn.models?.length ?? 0} modelos` : 'sin clave guardada'}). Nunca se usa como fallback automático de tu suscripción.</p><div class="row">${button('Configurar API Key opcional', { accion: `ai-connection-open:${id}`, disabled: rowBusy })}${apiConn ? button('Desconectar API Key', { accion: `ai-connection-row-disconnect:${id}`, disabled: rowBusy }) : ''}</div></div>`
      : '';

    const musePromoText = a.promotionalBalance?.declaredLabel
      ? `${a.promotionalBalance.declaredLabel} (declarado en portal · no verificable por API)`
      : 'No verificable automáticamente (Meta no expone API de saldo)';

    const museWorkspaceBox = id === 'muse'
      ? `<div class="muse-web-box" role="region" aria-label="Configuración de Espacio de trabajo Muse AI">` +
          `<div class="row between"><strong>Espacio de trabajo Muse AI</strong><a class="btn btn--secondary" href="${esc(museWorkspaceUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Abrir espacio</a></div>` +
          `<label>URL del Espacio de trabajo Muse AI (uso editorial exclusivo)<input id="museWorkspaceUrl" type="url" maxlength="500" autocomplete="off" value="${esc(museWorkspaceUrl)}" placeholder="https://muse.ai/..."></label>` +
          `<p class="hint">Toda interacción editorial se dirige exclusivamente a esta URL usando conversaciones independientes por canal y lote. Nunca se accede a tus conversaciones personales.</p>` +
          `<div class="row">${button(t('ai.saveWorkspace'), { accion: 'muse-web-save-workspace', disabled: rowBusy || !officialMode })}</div>` +
        `</div>`
      : '';

    const museConnectorBadge = connector?.liveExchangeVerified
      ? badge('Intercambio real con Muse verificado', 'ok')
      : connector?.publicExposureActive
        ? badge('Esperando primer intercambio real de Muse', 'info')
        : badge('Conector local aislado · pendiente aprobación HTTPS', 'warn');

    const museConnectorBox = id === 'muse' && connector
      ? `<div class="muse-web-box" role="region" aria-label="Muse Custom Connector MCP">` +
          `<div class="row between"><strong>Muse Custom Connector (MCP Streamable HTTP · sin copiar/pegar JSON)</strong>${museConnectorBadge}</div>` +
          `<p class="hint">Gateway aislado exclusivamente para solicitudes editoriales en <code>${esc(connector.localMcpUrl || 'http://127.0.0.1:4174/mcp')}</code> (${connector.running ? 'activo en 127.0.0.1' : 'detenido'}). Nunca expone el servidor principal de MR AUTOPOST CLOUD, tus tokens sociales ni conversaciones personales.</p>` +
          `<div class="conn-details">` +
            `${detail('Configuración MCP persistente', a.mcpPersistentReady ? 'Sí (endpoint HTTPS y credenciales cifradas)' : connector.publicExposureActive ? 'Configurado' : 'Solo local')}` +
            `${detail('Protocolo MCP', connector.protocol || 'mcp-streamable-http-2025-03-26')}` +
            `${detail('Espacio exclusivo', connector.workspaceName || 'MR AUTOPOST CLOUD')}` +
            `${detail('Sesión confirmada', a.authenticated ? 'Sí' : 'No')}` +
            `${detail('Autenticación verificada', (a.verified || a.mcpPersistentReady) ? 'Sí (MCP persistente)' : 'No')}` +
            `${detail('Estado bajo demanda', connector.operationalState || 'REPOSO')}` +
            `${detail('Renovación automática', 'No requerida para Bearer estático (recuperación automática ante fallos transitorios)')}` +
            `${detail('Próxima expiración real', a.mcpPersistentReady ? 'Sin caducidad interna de 8 h (persistente tras reinicio)' : formatDate(a.sessionExpiresAt))}` +
            `${detail('Consumo verificable', `${connector.verifiableConsumption?.observedBatches ?? 0} lotes · cuota global de muse.ai no verificable por API`)}` +
            `${detail('Conector disponible', connector.running ? `Sí (127.0.0.1:${connector.localPort || 4174})` : 'Detenido')}` +
            `${detail('Herramientas reconocidas', connector.telemetry?.lastToolsListAt ? `4 herramientas (${formatDate(connector.telemetry.lastToolsListAt)})` : 'Pendiente')}` +
            `${detail('Primer intercambio editorial validado', connector.liveExchangeVerified ? `Sí (${connector.telemetry?.totalExchangesVerified ?? 0})` : 'Pendiente (no simulado)')}` +
            `${detail('Publicación real confirmada', 'Solo tras respuesta oficial de plataforma (Cronograma / Laboratorio)')}` +
            `${detail('Último envío real de Muse', formatDate(connector.telemetry?.lastSubmitAt))}` +
            `${detail('Contingencias', 'Automática hacia GPT / Claude si Muse excede plazo o falla')}` +
          `</div>` +
          `<label>Endpoint HTTPS público aprobado para Muse (opcional, apunta solo al puerto aislado ${esc(String(connector.localPort || 4174))})<input id="museConnectorPublicUrl" type="url" maxlength="500" autocomplete="off" value="${esc(connector.publicEndpointUrl || '')}" placeholder="https://muse-editorial.tu-dominio.com/mcp"></label>` +
          `<label>Frecuencia de tarea programada en Muse (minutos · mínimo documentado en /loop: 5 min, defecto: 10 min)<input id="museConnectorInterval" type="number" min="1" max="1440" value="${esc(String(connector.scheduledIntervalMinutes || 5))}"></label>` +
          `<label class="muse-web-check"><input id="museConnectorPublicApproved" type="checkbox" ${connector.publicEndpointApproved ? 'checked' : ''}> Apruebo explícitamente activar este endpoint HTTPS autenticado y limitado solo al conector editorial MCP (sin exponer el servidor principal).</label>` +
          `<div class="row">` +
            `${button(t('ai.saveConnector'), { accion: 'muse-connector-save', variante: 'primary', disabled: rowBusy || !officialMode })}` +
            `${button(t('ai.showToken'), { accion: 'muse-connector-reveal-token', disabled: rowBusy || !officialMode })}` +
            `${button(t('ai.rotateToken'), { accion: 'muse-connector-rotate-token', disabled: rowBusy || !officialMode })}` +
          `</div>` +
          `${museUi?.revealedToken ? `<div class="conn-error-box" role="status"><strong>Token Bearer (cópialo solo en el Secure Credentials Store de Muse):</strong> <code>${esc(museUi.revealedToken)}</code></div>` : ''}` +
          `<details class="technical-details"><summary>Prompts listos para configurar el Custom Connector y la Tarea Programada en Muse</summary>` +
            `<p class="hint">1. Pega este prompt una sola vez en tu espacio editorial de Muse para crear el conector personalizado:</p>` +
            `<pre class="muse-web-prompt">${esc(connector.setupPrompt || '')}</pre>` +
            `<div class="row">${button('Copiar prompt del conector', { accion: 'muse-connector-copy-setup' })}</div>` +
            `<p class="hint">2. Luego crea la tarea programada nativa en Muse (frecuencia mínima documentada: 5m / defecto 10m; verifica el límite exacto en tu pestaña Próximas de muse.ai):</p>` +
            `<pre class="muse-web-prompt">${esc(connector.scheduledTaskPrompt || '')}</pre>` +
            `<div class="row">${button('Copiar prompt de tarea programada', { accion: 'muse-connector-copy-schedule' })}</div>` +
          `</details>` +
        `</div>`
      : '';

    const cfStateMap = {
      ON: { tone: 'ok', label: 'ON · Túnel activo bajo demanda' },
      STARTING: { tone: 'info', label: 'Iniciando túnel…' },
      RECONNECTING: { tone: 'warn', label: 'Reconectando túnel…' },
      DRAINING: { tone: 'info', label: 'Cerrando tras drenar solicitudes…' },
      STOPPED_TIMEOUT: { tone: 'warn', label: 'OFF · Detenido por límite de actividad' },
      ERROR: { tone: 'bad', label: 'Error · Túnel detenido' },
      NOT_INSTALLED: { tone: 'neutral', label: 'cloudflared no instalado' },
      OFF: { tone: 'neutral', label: 'OFF · Apagado (bajo demanda)' }
    };
    const cfBadgeInfo = cfStateMap[cf?.state] || cfStateMap.OFF;
    const cfUptimeMin = cf?.uptimeMs ? Math.floor(cf.uptimeMs / 60000) : 0;
    const museCloudflareBox = id === 'muse' && cf
      ? `<div class="muse-web-box" role="region" aria-label="Cloudflare Tunnel bajo demanda para Muse">` +
          `<div class="row between"><span class="row">${cloudflareLogo('Cloudflare')}<strong>Cloudflare Tunnel bajo demanda (solo puerto ${esc(String(cf.exposedPort || 4174))} · apagado por defecto)</strong></span>${badge(cfBadgeInfo.label, cfBadgeInfo.tone)}</div>` +
          `<p class="hint">Se enciende únicamente cuando Gemini termina y hay piezas pendientes para Muse AI, y se apaga automáticamente cuando Muse entrega todos los resultados o si pausas/cancelas. Nunca se inicia con Windows ni instala servicios; Gemini, GPT y Claude no dependen de Cloudflare.</p>` +
          `<div class="conn-details">` +
            `${detail('Estado real de Cloudflare', cfBadgeInfo.label)}` +
            `${detail('PID del proceso', cf.pid ? String(cf.pid) : 'Inactivo')}` +
            `${detail('Diagnóstico real', cf.diagnostic || 'N/D')}` +
            `${detail('Binario cloudflared', cf.installed ? `${cf.binaryPath || 'Detectado'} (${cf.version || 'versión detectada'} · ${cf.binarySource === 'project_runtime' ? 'runtime local' : 'reutilizado'})` : 'No instalado (colocar en .runtime\\cloudflared\\cloudflared.exe o instalar)')}` +
            `${detail('Modo preferido', cf.mode === 'named_tunnel' ? 'Named Tunnel (URL HTTPS permanente · cero costo)' : 'Quick Tunnel (efímero · no recomendado)')}` +
            `${detail('URL HTTPS permanente', cf.publicHostnameUrl || 'Sin configurar')}` +
            `${detail('Token Named Tunnel (bóveda cifrada)', cf.tunnelTokenConfigured ? (cf.tunnelTokenMasked || 'Guardado cifrado') : 'No configurado')}` +
            `${detail('Origen exclusivo expuesto', `${cf.targetLocalUrl || 'http://127.0.0.1:4174'} (autenticación Bearer obligatoria)`)}` +
            `${detail('Actividad y reconexiones', `${cfUptimeMin} min / máx ${cf.maxActiveMinutes || 45} min · ${cf.telemetry?.reconnects ?? 0} reconexión(es)`) }` +
            `${detail('Último apagado', cf.telemetry?.lastStoppedAt ? `${formatDate(cf.telemetry.lastStoppedAt)} (${cf.telemetry.lastStopReason || 'ok'})` : 'N/D')}` +
          `</div>` +
          `${cf.telemetry?.lastError?.message ? `<div class="conn-error-box" role="alert"><strong>Cloudflare (${esc(cf.telemetry.lastError.code || 'AVISO')}):</strong> ${esc(cf.telemetry.lastError.message)}</div>` : ''}` +
          `<label>URL HTTPS permanente de tu Cloudflare Named Tunnel (apuntando solo a http://127.0.0.1:4174)<input id="cfPublicHostnameUrl" type="url" maxlength="500" autocomplete="off" value="${esc(cf.publicHostnameUrl || '')}" placeholder="https://muse-editorial.tu-dominio.com/mcp"></label>` +
          `<label>Token del Named Tunnel (Zero Trust gratuito · guardado cifrado en bóveda, nunca en texto plano)<input id="cfTunnelToken" type="password" maxlength="2048" autocomplete="new-password" placeholder="${cf.tunnelTokenConfigured ? 'Token guardado (deja vacío para conservarlo)' : 'Pega aquí tu token de Cloudflare Named Tunnel'}"></label>` +
          `<label>Límite máximo de actividad continua (minutos, 5..240)<input id="cfMaxActiveMinutes" type="number" min="5" max="240" value="${esc(String(cf.maxActiveMinutes || 45))}"></label>` +
          `<label class="muse-web-check"><input id="cfEnabled" type="checkbox" ${cf.enabled ? 'checked' : ''}> Habilitar encendido automático bajo demanda de Cloudflare SOLO cuando Gemini deje trabajo pendiente para Muse AI (apagado automático al terminar, pausar o cancelar).</label>` +
          `<div class="row conn-actions">` +
            `${button(t('ai.cfSave'), { accion: 'cf-save', variante: 'primary', disabled: rowBusy || !officialMode })}` +
            `${button(t('ai.cfStart'), { accion: 'cf-start', disabled: rowBusy || !officialMode || cf.running })}` +
            `${button(t('ai.cfStop'), { accion: 'cf-stop', disabled: rowBusy || !officialMode || !cf.running })}` +
            `${button(t('ai.cfVerify'), { accion: 'cf-verify', disabled: rowBusy || !officialMode })}` +
            `${button(t('ai.cfReconnect'), { accion: 'cf-reconnect', disabled: rowBusy || !officialMode || !cf.tunnelTokenConfigured })}` +
          `</div>` +
        `</div>`
      : '';

    const museAssistedPanel = id === 'muse' && a.status === 'ON'
      ? `<details class="technical-details muse-web-handoff"><summary>Respaldo manual avanzado para Muse AI Web (opcional)</summary>` +
          `<div class="row between"><strong>Prueba editorial corta asistida (cero cargos)</strong>` +
          `${button('Preparar prueba editorial corta', { accion: 'muse-web-test-handoff', disabled: rowBusy || !officialMode })}</div>` +
          `${museUi?.handoff
            ? `<p class="hint">1. Copia este prompt editorial y envíalo en tu Espacio de trabajo Muse AI (<a href="${esc(museWorkspaceUrl)}" target="_blank" rel="noopener noreferrer">${esc(museWorkspaceUrl)}</a>). 2. Pega abajo la respuesta real.</p>` +
              `<pre class="muse-web-prompt">${esc(museUi.handoff.promptText)}</pre>` +
              `<div class="row">${button('Copiar prompt', { accion: 'muse-web-copy-handoff' })}<a class="btn btn--secondary" href="${esc(museWorkspaceUrl)}" target="_blank" rel="noopener noreferrer">Abrir espacio de trabajo</a></div>` +
              `<label>Respuesta real devuelta por Muse AI Web<textarea id="museWebTestReply" class="muse-web-textarea" rows="4" placeholder="Pega aquí la respuesta real de Muse AI Web…">${esc(museUi.replyDraft ?? '')}</textarea></label>` +
              `<div class="row">${button('Validar y registrar respuesta real', { accion: 'muse-web-submit-handoff', variante: 'primary', disabled: rowBusy })}${button('Cerrar prueba', { accion: 'muse-web-clear-handoff' })}</div>`
            : ''}` +
          `${museUi?.lastResult ? `<p class="hint" role="status"><strong>Última respuesta real validada:</strong> ${esc(museUi.lastResult.text.slice(0, 220))}${museUi.lastResult.text.length > 220 ? '…' : ''} (${esc(String(museUi.lastResult.tokensUsed?.total ?? 0))} tokens observados locales)</p>` : ''}` +
        `</details>`
      : '';

    const museNote = id === 'muse'
      ? `<p class="hint">Portal oficial: <a href="https://muse.ai/" target="_blank" rel="noopener noreferrer">muse.ai</a> · Condiciones: <a href="https://muse.ai/terms" target="_blank" rel="noopener noreferrer">muse.ai/terms</a> · Plataforma: <a href="https://platform.muse.ai/docs" target="_blank" rel="noopener noreferrer">platform.muse.ai/docs</a>. Meta Muse Code exige método de pago y muse.ai/terms prohíbe automatización no autorizada; por seguridad de tu cuenta personal y tu saldo promocional, MR AUTOPOST CLOUD opera en Modo Asistido Autorizado sin exportar cookies ni activar cobros.</p>`
      : '';

    const detailsHtml = id === 'muse'
      ? `<div class="conn-details">` +
          `${detail('Estado real', a.status === 'ON' ? 'ON · Conectado (Modo Asistido)' : a.sessionExpired ? 'OFF · Sesión expirada' : a.status === 'QUOTA_EXHAUSTED' ? 'OFF · Cuota agotada' : 'OFF · Desconectado')}` +
          `${detail('Espacio de trabajo Muse AI', museWorkspaceUrl)}` +
          `${detail('Cuenta vinculada', a.account ?? 'No expuesta por el proveedor')}` +
          `${detail('Plan detectado', a.plan ?? 'No verificable automáticamente')}` +
          `${detail('Modelo disponible', a.selectedModel ?? (models[0]?.label || 'No expuesto por muse.ai Web'))}` +
          `${detail('Consumo verificable', `${tokensTotal} tokens observados · ${turns} turnos (${Number(usage.failedTurns ?? 0)} fallidos)`)}` +
          `${detail('Saldo promocional verificable', musePromoText)}` +
          `${detail('Última conexión', formatDate(a.connectedAt || a.lastVerifiedAt))}` +
          `${detail('Última verificación', formatDate(a.lastVerifiedAt))}` +
          `${detail('Componente local', a.installed ? `Listo en .runtime\\agents\\muse-web (${a.browserName || 'navegador del sistema'})` : 'Pendiente de inicializar')}` +
        `</div>`
      : `<div class="conn-details">` +
          `${detail('Instalación', installLabel(a))}` +
          `${detail('Versión actual y actualización', formatVersion(a))}` +
          `${detail('Cuenta detectada', a.account ?? 'Sin sesión')}` +
          `${detail('Plan', a.plan ?? 'N/D')}` +
          `${detail('Modelo seleccionado', a.selectedModel ?? 'N/D')}` +
          `${detail('Modelos disponibles', models.length ? String(models.length) : 'N/D')}` +
          `${detail('Consumo de tokens', `${tokensTotal} tokens`)}` +
          `${detail('Turnos realizados', `${turns} turnos (${Number(usage.failedTurns ?? 0)} fallidos)`)}` +
          `${detail('Días activos', `${activeDays} días`)}` +
          `${detail('Última verificación', formatDate(a.lastVerifiedAt))}` +
        `</div>`;

    const actionsHtml = id === 'muse'
      ? `<div class="row conn-actions">` +
          `${!a.installed ? button(t('social.connectAccount'), { accion: 'local-agent-install:muse', variante: 'primary', disabled: rowBusy || loginPending || !officialMode }) : ''}` +
          `${a.installed ? button(t('social.connectAccount'), { accion: 'local-agent-login:muse', variante: !a.authenticated ? 'primary' : 'secondary', disabled: rowBusy || loginPending || !officialMode }) : ''}` +
          `${button(rowBusy ? t('common.analyzing') : t('common.verifyNow'), { accion: 'local-agent-verify:muse', disabled: rowBusy || loginPending || !officialMode })}` +
          `${a.installed ? button(t('common.replace'), { accion: 'local-agent-switch:muse', disabled: rowBusy || loginPending || !officialMode }) : ''}` +
          `${a.installed && a.authenticated ? button(t('common.disconnect'), { accion: 'local-agent-disconnect:muse', disabled: rowBusy || loginPending || !officialMode }) : ''}` +
        `</div>`
      : `<div class="row conn-actions">` +
          `${!a.installed ? button('Install', { accion: `local-agent-install:${id}`, variante: 'primary', disabled: rowBusy || loginPending || !officialMode }) : ''}` +
          `${a.installed && !a.authenticated ? button(t('social.connectAccount'), { accion: `local-agent-login:${id}`, variante: 'primary', disabled: rowBusy || loginPending || !officialMode }) : ''}` +
          `${a.installed ? button(t('common.reconnect'), { accion: `local-agent-reconnect:${id}`, disabled: rowBusy || loginPending || !officialMode }) : ''}` +
          `${a.installed ? button(t('overview.addChannel'), { accion: `local-agent-switch:${id}`, disabled: rowBusy || loginPending || !officialMode }) : ''}` +
          `${button(rowBusy ? t('common.analyzing') : t('common.verifyNow'), { accion: `local-agent-verify:${id}`, disabled: rowBusy || loginPending || !officialMode })}` +
          `${a.installed && a.authenticated ? button(t('common.disconnect'), { accion: `local-agent-disconnect:${id}`, disabled: rowBusy || loginPending || !officialMode }) : ''}` +
          `${id === 'gpt' ? button('Sign in with ChatGPT', { accion: `ai-connection-open:${id}`, disabled: rowBusy }) : ''}` +
        `</div>`;

    return `<article class="card connection-row connection-row--${id} ${id === activeId ? 'is-focused-agent' : ''}" data-local-agent-card="${id}" data-agent-state="${esc(a.status || 'OFF')}">` +
      `<div class="conn-head">` +
        `<span class="conn-logo conn-logo--ai ai-logo--${id}" aria-hidden="true">${aiProviderLogo(id,'card')}</span>` +
        `<div class="conn-identity"><h2 class="ctitle">${esc(meta.name)}</h2><small class="hint">${esc(meta.engine)}</small></div>` +
        `${statusPill(a)}` +
      `</div>` +
      `${modeTabs}` +
      `${detailsHtml}` +
      `<div class="agent-quota-box"><small>${esc(t('ai.quota'))}:</small>${formatQuotaHtml(a)}</div>` +
      `<div class="row">${modelSelect}${profileSelect}</div>` +
      `${loginNotice}` +
      `${museWorkspaceBox}` +
      `${museConnectorBox}` +
      `${museCloudflareBox}` +
      `${diagnosticText}` +
      `${museAssistedPanel}` +
      `${apiKeyPanel}` +
      `${museNote}` +
      `${actionsHtml}` +
    `</article>`;
  }).join('');

  return `${banner}<div class="agents-workspace">${sidebar}<div class="connection-list">${rows}</div></div>`;
}

function formatElapsedMmSs(startIso, endIso = null) {
  const startMs = Date.parse(startIso || '');
  if (!Number.isFinite(startMs)) return '00:00';
  const endMs = endIso ? Date.parse(endIso) : Date.now();
  const sec = Math.max(0, Math.floor(((Number.isFinite(endMs) ? endMs : Date.now()) - startMs) / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

function batchStatusMeta(status) {
  if (status === 'running') return { tone: 'info', label: t('dashboard.batchRunning') };
  if (status === 'awaiting_muse_batch') return { tone: 'info', label: t('brain.awaitingMuse') };
  if (status === 'paused' || status === 'paused_gemini_required') return { tone: 'warn', label: t('brain.pausedTitle') };
  if (status === 'completed') return { tone: 'ok', label: t('brain.done') };
  if (status === 'partial_completed' || status === 'completed_with_errors') return { tone: 'warn', label: t('common.pending') };
  if (status === 'cancelled') return { tone: 'bad', label: t('common.cancel') };
  return { tone: 'neutral', label: status || t('common.pending') };
}

function stageBadgeText(status) {
  const map = {
    pending: t('common.pending'),
    running: t('common.processing'),
    awaiting_user: t('brain.awaitingMuse'),
    done: t('brain.done'),
    reused_cache: t('brain.cacheReused'),
    failed: t('brain.failed'),
    excluded: t('common.remove'),
    skipped: t('brain.skipped'),
    cancelled: t('common.cancel')
  };
  return map[status] || status || t('common.pending');
}

export function renderBackgroundBatchPanel({
  batch = null,
  notifications = [],
  busy = false,
  replyDraft = '',
  museConnector = null,
  pollError = ''
} = {}) {
  const unread = (notifications ?? []).filter((n) => !n.read);
  const notifHtml = unread.length
    ? `<div class="batch-notif-bar" role="status" aria-live="polite">` +
        `<div><strong>${esc(unread[0].title)}</strong><span>${esc(unread[0].message)}</span></div>` +
        `${button('Entendido', { accion: 'batch-ack-notifs', disabled: busy })}` +
      `</div>`
    : '';

  if (!batch) return notifHtml;

  const statusInfo = batchStatusMeta(batch.status);
  const prog = batch.progress || { completedPieces: 0, totalPieces: 0, failedPieces: 0, percent: 0, byAgent: {} };
  const stageKeys = ['youtube_research', 'gemini', 'muse', 'gpt', 'claude'];
  const elapsedLabel = `${t('common.elapsed')}: ${formatElapsedMmSs(batch.createdAt, ['completed', 'partial_completed', 'completed_with_errors', 'cancelled'].includes(batch.status) ? batch.updatedAt : null)}`;

  const agentCards = stageKeys.map((key) => {
    const st = prog.byAgent?.[key] || { label: key, completed: 0, total: prog.totalPieces || 0, percent: 0, status: 'pending', running: 0, awaitingUser: 0, failed: 0 };
    const logo = key === 'youtube_research'
      ? platformLogo('youtube', 'YouTube Research')
      : `<span class="ai-logo ai-logo--${key}" aria-hidden="true">${aiProviderLogo(key, 'batch-' + key)}</span>`;
    const stateText = st.running > 0
      ? 'Procesando…'
      : st.awaitingUser > 0
        ? `Lote disponible para Muse (${st.awaitingUser})`
        : st.failed > 0
          ? `Con error (${st.failed})`
          : st.total > 0 && st.completed === st.total
            ? 'Completado'
            : st.skipped > 0
              ? 'Omitido o cancelado (' + st.skipped + ')'
              : 'En cola';
    return `<div class="batch-agent-card batch-agent-card--${esc(st.status)}" data-batch-agent="${esc(key)}">` +
      `<div class="batch-agent-head">${logo}<div><strong>${esc(st.label)}</strong><small>${esc(stateText)}</small></div><span class="batch-agent-count">${st.completed}/${st.total}</span></div>` +
      `<progress value="${st.percent}" max="100" aria-label="Progreso de ${esc(st.label)}"></progress>` +
    `</div>`;
  }).join('');

  const handoff = batch.museBatchHandoff;
  const handoffWorkspaceUrl = agentAuthUrl('muse', handoff?.workspaceUrl || handoff?.portalUrl) || 'https://muse.ai/';
  const connectorLive = Boolean(museConnector?.running);
  const connectorPublic = Boolean(museConnector?.publicExposureActive);
  const museStateLabel = museConnector?.operationalState === 'PROCESANDO'
    ? 'Lote reclamado · Muse procesando'
    : museConnector?.operationalState === 'CONECTANDO'
      ? 'Preparando solicitud · Cloudflare conectando'
      : connectorPublic
        ? 'Lote disponible para Muse · esperando ejecución programada'
        : 'Conector MCP local listo';
  const museBox = handoff
    ? `<div class="muse-web-handoff batch-muse-box" role="region" aria-label="Intercambio automático MCP con Muse AI">` +
        `<div class="row between"><strong>Muse AI (MCP automático) · ${handoff.pieceCount} pieza${handoff.pieceCount === 1 ? '' : 's'} agrupadas tras Gemini</strong>` +
        `${badge(museStateLabel, connectorPublic ? 'info' : 'warn')}</div>` +
        `<p class="hint">${connectorPublic
          ? `Todas las piezas pendientes fueron agrupadas en una sola solicitud MCP autenticada (${museConnector?.operationalState || 'DEMANDA'}). Tu tarea programada en tu espacio editorial reclama y procesa todo el lote automáticamente y continúa con GPT → Claude sin intervención manual.`
          : `El conector personalizado MCP está listo en modo local aislado (<code>${esc(museConnector?.localMcpUrl || 'http://127.0.0.1:4174/mcp')}</code>). Configura el endpoint HTTPS en <strong>Muse AI Web</strong> para procesarlo automáticamente sin copiar ni pegar JSON.`}</p>` +
        `<details class="technical-details"><summary>Respaldo manual opcional (avanzado)</summary>` +
          `<p class="hint">Solo si necesitas enviar manualmente en tu <strong>Espacio de trabajo Muse AI</strong> (<a href="${esc(handoffWorkspaceUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(handoffWorkspaceUrl)}</a>).</p>` +
          `<pre class="muse-web-prompt">${esc(handoff.promptText)}</pre>` +
          `<div class="row">` +
            `${button('Copiar lote para Muse', { accion: 'batch-muse-copy', disabled: busy })}` +
            `<a class="btn btn--secondary" href="${esc(handoffWorkspaceUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Abrir Espacio de trabajo Muse AI</a>` +
          `</div>` +
          `<label>Respuesta JSON real devuelta por Muse AI Web<textarea id="batchMuseReply" class="muse-web-textarea" rows="6" placeholder='{"items":[{"pieceId":"1","contentSummary":"...","copies":[...]}]}'>${esc(replyDraft)}</textarea></label>` +
          `<div class="row">` +
            `${button(busy ? 'Validando…' : 'Enviar respuesta a GPT → Claude', { accion: 'batch-muse-submit:' + batch.batchId, variante: 'primary', disabled: busy })}` +
          `</div>` +
        `</details>` +
      `</div>`
    : '';

  const pieceRows = (batch.pieces ?? []).map((p) => {
    const chips = stageKeys.map((k) => {
      const s = p.stages?.[k]?.status || 'pending';
      const tone = s === 'done' || s === 'reused_cache' ? 'ok' : s === 'running' ? 'info' : s === 'awaiting_user' ? 'warn' : s === 'failed' ? 'bad' : 'neutral';
      const short = k === 'youtube_research' ? 'YouTube' : k === 'muse' ? 'Muse' : k.toUpperCase();
      const label = stageBadgeText(s);
      return `<span class="badge badge--${tone}" title="${esc(label)}">${esc(short)}: ${esc(label)}</span>`;
    }).join('');
    const errMsg = p.exclusionMessage || stageKeys.map((k) => p.stages?.[k]?.error?.message).find(Boolean);
    const recNote = p.mediaRecognition?.recognitionMode && p.mediaRecognition.recognitionMode !== 'script_srt'
      ? `<small class="hint">Reconocimiento: ${esc(p.mediaRecognition.recognitionMode)}${p.mediaRecognition.providerUsed ? ` (${esc(p.mediaRecognition.providerUsed.toUpperCase())})` : ''}</small>`
      : '';
    const evidence = stageKeys.map(k=>{
      const s=p.stages?.[k];
      if(!s||!['done','reused_cache'].includes(s.status))return '';
      const sub=s.substituted&&s.executedBy?' · asumido por '+s.executedBy.toUpperCase():'';
      const model=s.model?' · '+s.model:'';
      const dur=Number.isFinite(s.durationMs)?' · '+s.durationMs+' ms':'';
      return '<small class="hint">'+esc(k==='youtube_research'?'YouTube':k.toUpperCase())+': '+esc(s.status==='reused_cache'?'Caché reutilizado':'Completado')+esc(sub)+esc(model)+esc(dur)+'</small>';
    }).filter(Boolean).join('');
    return `<div class="batch-piece-row" data-batch-piece="${esc(p.pieceId)}">` +
      `<div class="row between"><strong>${esc(p.label)}</strong><div class="row">${chips}</div></div>` +
      `${recNote}${errMsg ? `<small class="hint">Aviso: ${esc(errMsg)}</small>` : ''}` + evidence +
    `</div>`;
  }).join('');

  const canPause = batch.status === 'running';
  const canResume = batch.status === 'paused' || batch.status === 'awaiting_muse_batch';
  const canFallbackMuse = batch.status === 'awaiting_muse_batch';
  const canRetry = (prog.failedPieces > 0 || prog.excludedPieces > 0) && batch.status !== 'running';
  const canCancel = !['completed', 'partial_completed', 'cancelled'].includes(batch.status);
  const summaryStatsLine = `Cargadas: ${prog.totalLoadedPieces ?? prog.totalPieces ?? 0} · Reconocidas: ${prog.recognizedPieces ?? 0} · Completadas: ${prog.completedPieces ?? 0} · Pendientes: ${prog.pendingPieces ?? 0} · Excluidas: ${prog.excludedPieces ?? 0}` +
    (prog.destinations ? ` · Destinos listos: ${prog.destinations.ready}/${prog.destinations.total}` : '');

  const meta = batch.collectiveMeta;
  const collectiveBanner = meta && (meta.substitutions?.length || meta.limitations?.length)
    ? `<div class="muse-web-restriction" role="status">` +
        `<strong>Orquestador Colectivo MR (${esc(meta.healthMode || 'resilient_partial')}):</strong> ` +
        `${meta.participatingProviders?.length ? `Participaron: ${esc(meta.participatingProviders.map((x) => x.toUpperCase()).join(', '))}. ` : ''}` +
        `${meta.substitutions?.length ? `Sustituciones: ${esc(meta.substitutions.map((s) => `${s.preferred.toUpperCase()}→${s.assigned.toUpperCase()}`).join(', '))}. ` : ''}` +
        `${meta.limitations?.length ? esc(meta.limitations.join(' ')) : ''}` +
      `</div>`
    : '';

  return `${notifHtml}<section class="card batch-monitor" data-batch-id="${esc(batch.batchId)}" data-batch-status="${esc(batch.status)}">` +
    `<div class="card__body">` +
      `<div class="row between">` +
        `<div><strong>${esc(t('schedule.batchMonitorTitle'))}</strong><p class="hint">${esc(batch.message || '')}</p><small>${esc(summaryStatsLine)}</small>${pollError?`<p role="status" class="hint">${esc(pollError)}</p>`:''}<small>${esc(elapsedLabel)} · ${esc(formatDate(batch.updatedAt))}</small></div>` +
        `<div class="row">${badge(`${statusInfo.label} · ${prog.percent}%`, statusInfo.tone)}</div>` +
      `</div>` +
      `${collectiveBanner}` +
      `<progress value="${prog.percent}" max="100" aria-label="Progreso total del lote"></progress>` +
      `<div class="batch-agent-grid">${agentCards}</div>` +
      `<div class="row conn-actions">` +
        `${canPause ? button(t('schedule.pauseBatch'), { accion: 'batch-pause:' + batch.batchId, disabled: busy }) : ''}` +
        `${canResume ? button(t('schedule.resumeBatch'), { accion: 'batch-resume:' + batch.batchId, variante: batch.status === 'paused' ? 'primary' : 'secondary', disabled: busy }) : ''}` +
        `${canFallbackMuse ? button(t('schedule.fallbackMuse'), { accion: 'batch-fallback-muse:' + batch.batchId, disabled: busy }) : ''}` +
        `${canRetry ? button(t('schedule.retryMissing'), { accion: 'batch-retry-missing:' + batch.batchId, variante: 'primary', disabled: busy }) : ''}` +
        `${canCancel ? button(t('schedule.cancelBatch'), { accion: 'batch-cancel:' + batch.batchId, disabled: busy }) : ''}` +
      `</div>` +
      `${museBox}` +
      `<details class="technical-details" ${(prog.failedPieces > 0 || prog.excludedPieces > 0) ? 'open' : ''}><summary>Detalle por pieza (${prog.completedPieces}/${prog.totalPieces} completadas)</summary><div class="batch-piece-list">${pieceRows}</div></details>` +
    `</div>` +
  `</section>`;
}
