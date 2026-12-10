// Independent Muse AI Web Adapter — MR AUTOPOST CLOUD
// Authorized Assisted Web Mode for https://muse.ai/ (personal Meta account & promotional tokens).
//
// SECURITY & COMPLIANCE GUARANTEES:
// - NEVER stores passwords, cookies, session tokens, or browser profile secrets.
// - NEVER exports or reads cookies/localStorage/tokens from Chrome, Edge, or any browser.
// - NEVER uses Playwright stealth, `--disable-blink-features=AutomationControlled`, CDP scraping,
//   reverse proxies, or private undocumented endpoints (e.g. /api/auth/check, /api/session, Noise WS).
// - NEVER bypasses CAPTCHA, MFA, or Meta Terms of Service (https://muse.ai/terms, Nov 17, 2026).
// - NEVER activates billing, requests payment cards, or falls back to paid APIs (`META_API_KEY`).
// - NEVER fabricates names, emails, plans, models, quotas, or promotional balances.
// - Keeps project runtime metadata strictly under <projectRoot>\.runtime\agents\muse-web.

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { buildZeroCostEnv } from './binary-detector.js';

export const MUSE_WEB_PORTAL_URL = 'https://muse.ai/';
export const DEFAULT_MUSE_WORKSPACE_URL = 'https://muse.ai/';
export const MUSE_WEB_TERMS_URL = 'https://muse.ai/terms';
export const MUSE_WEB_DOCS_URL = 'https://platform.muse.ai/docs';
export const MUSE_WEB_RUNTIME_VERSION = '1.0.0';
export const DEFAULT_MUSE_WEB_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

export function validateMuseWorkspaceUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 500) {
    throw fail('MUSE_WORKSPACE_URL_INVALID', 'Ingresa una URL HTTPS válida dentro de https://muse.ai/.', 400);
  }
  if (SECRET_PATTERN.test(raw)) {
    throw fail('MUSE_WEB_SECRET_FORBIDDEN', 'La URL del espacio de trabajo no puede contener tokens ni secretos.', 400);
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw fail('MUSE_WORKSPACE_URL_INVALID', 'Formato de URL inválido para el Espacio de trabajo Muse AI.', 400);
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || (host !== 'muse.ai' && !host.endsWith('.muse.ai'))) {
    throw fail('MUSE_WORKSPACE_URL_INVALID', 'Solo se permiten URLs HTTPS oficiales dentro de muse.ai para el Espacio de trabajo Muse AI.', 400);
  }
  return parsed.href;
}

export const MUSE_WEB_PROVIDER_RESTRICTION = Object.freeze({
  code: 'META_MUSE_WEB_NO_OFFICIAL_AUTOMATION_API',
  termsUrl: MUSE_WEB_TERMS_URL,
  docsUrl: MUSE_WEB_DOCS_URL,
  message:
    'Meta no ofrece una API oficial gratuita para consumir el saldo promocional de muse.ai sin método de pago (Muse Code / dev.meta.ai exige facturación), y las Condiciones complementarias de Muse (muse.ai/terms) prohíben la automatización no autorizada y la ingeniería inversa. MR AUTOPOST CLOUD opera en Modo Asistido Autorizado sin exportar cookies ni comprometer tu cuenta.'
});

const SESSION_VAULT_KEY = 'local-agents:muse-web:session:v1';
const SECRET_PATTERN = /(?:bearer\s+[a-z0-9._-]{12,}|(?:sessionid|c_user|xs|datr|fr|hatch_gw|hatch_vml|access_token|refresh_token|password|passwd)\s*[:=])/i;
const EMAIL_PATTERN = /^[^\s@<>]{1,120}@[^\s@<>]{1,120}\.[^\s@<>]{2,40}$/;

const fail = (code, message, status = 400, extra = {}) =>
  Object.assign(new Error(message || code), { code, status, ...extra });

export function museWebRuntimeDir(projectRoot = process.cwd()) {
  return join(projectRoot, '.runtime', 'agents', 'muse-web');
}

export function detectSystemBrowser({
  env = process.env,
  platform = process.platform,
  existsSyncImpl = existsSync
} = {}) {
  const candidates = [];
  if (env?.MR_MUSE_WEB_BROWSER) {
    candidates.push({ name: 'Navegador configurado', path: env.MR_MUSE_WEB_BROWSER, source: 'env_override' });
  }
  if (platform === 'win32') {
    const pf = env?.ProgramFiles || 'C:\\Program Files';
    const pf86 = env?.['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = env?.LOCALAPPDATA || '';
    candidates.push(
      { name: 'Google Chrome', path: join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), source: 'existing_system_c' },
      { name: 'Google Chrome (x86)', path: join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'), source: 'existing_system_c' },
      ...(local ? [{ name: 'Google Chrome (Usuario)', path: join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'), source: 'existing_system_c' }] : []),
      { name: 'Microsoft Edge', path: join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), source: 'existing_system_c' },
      { name: 'Microsoft Edge (x64)', path: join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), source: 'existing_system_c' }
    );
  } else if (platform === 'darwin') {
    candidates.push(
      { name: 'Google Chrome', path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', source: 'existing_system' },
      { name: 'Microsoft Edge', path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', source: 'existing_system' }
    );
  } else {
    candidates.push(
      { name: 'Google Chrome', path: '/usr/bin/google-chrome', source: 'existing_system' },
      { name: 'Chromium', path: '/usr/bin/chromium', source: 'existing_system' },
      { name: 'Chromium Browser', path: '/usr/bin/chromium-browser', source: 'existing_system' }
    );
  }
  for (const c of candidates) {
    if (c.path && existsSyncImpl(c.path)) return c;
  }
  return null;
}

const PORTAL_LAUNCHER_SOURCE = `// Official Muse AI Web launcher — MR AUTOPOST CLOUD
// Opens https://muse.ai/ directly in the user's existing browser with ZERO automation flags,
// ZERO CDP ports, and ZERO access to browser cookies or credentials.
import { spawn } from 'node:child_process';

const PORTAL_URL = 'https://muse.ai/';
const browserPath = process.argv[2] || '';

if (browserPath) {
  const proc = spawn(browserPath, [PORTAL_URL], { detached: true, stdio: 'ignore', windowsHide: false });
  proc.unref();
} else if (process.platform === 'win32') {
  const proc = spawn('cmd.exe', ['/d', '/s', '/c', 'start', '""', PORTAL_URL], { detached: true, stdio: 'ignore', windowsHide: true });
  proc.unref();
} else if (process.platform === 'darwin') {
  const proc = spawn('open', [PORTAL_URL], { detached: true, stdio: 'ignore' });
  proc.unref();
} else {
  const proc = spawn('xdg-open', [PORTAL_URL], { detached: true, stdio: 'ignore' });
  proc.unref();
}
`;

export function ensureMuseWebRuntime({
  projectRoot = process.cwd(),
  env = process.env,
  platform = process.platform,
  existsSyncImpl = existsSync
} = {}) {
  const dir = museWebRuntimeDir(projectRoot);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const browser = detectSystemBrowser({ env, platform, existsSyncImpl });
  const launcherPath = join(dir, 'open-muse-portal.mjs');
  const manifestPath = join(dir, 'manifest.json');

  writeFileSync(launcherPath, PORTAL_LAUNCHER_SOURCE, 'utf8');
  const manifest = {
    name: 'mr-autopost-muse-web-runtime',
    version: MUSE_WEB_RUNTIME_VERSION,
    mode: 'assisted_web_authorized',
    portalUrl: MUSE_WEB_PORTAL_URL,
    termsUrl: MUSE_WEB_TERMS_URL,
    docsUrl: MUSE_WEB_DOCS_URL,
    nodeVersion: process.version,
    reusedBrowser: browser ? { name: browser.name, path: browser.path, source: browser.source } : null,
    securityPolicy: {
      storesPasswords: false,
      exportsBrowserCookies: false,
      usesStealthOrEvasion: false,
      usesExternalProxy: false,
      activatesBilling: false,
      bypassesCaptchaOrMfa: false
    },
    updatedAt: new Date().toISOString()
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return {
    installed: true,
    runtimeDir: dir,
    manifestPath,
    launcherPath,
    version: MUSE_WEB_RUNTIME_VERSION,
    browser
  };
}

export function probeMuseWebRuntime({
  projectRoot = process.cwd(),
  env = process.env,
  platform = process.platform,
  existsSyncImpl = existsSync
} = {}) {
  const dir = museWebRuntimeDir(projectRoot);
  const manifestPath = join(dir, 'manifest.json');
  const launcherPath = join(dir, 'open-muse-portal.mjs');
  const browser = detectSystemBrowser({ env, platform, existsSyncImpl });
  if (!existsSyncImpl(manifestPath) || !existsSyncImpl(launcherPath)) {
    return {
      installed: false,
      runtimeDir: dir,
      manifestPath: null,
      launcherPath: null,
      version: null,
      browser
    };
  }
  let version = MUSE_WEB_RUNTIME_VERSION;
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (typeof parsed?.version === 'string' && parsed.version.trim()) version = parsed.version.trim();
  } catch {}
  return {
    installed: true,
    runtimeDir: dir,
    manifestPath,
    launcherPath,
    version,
    browser
  };
}

export function sanitizeMetadataField(value, maxLength = 120) {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (SECRET_PATTERN.test(cleaned)) {
    throw fail('MUSE_WEB_SECRET_FORBIDDEN', 'No pegues contraseñas, cookies ni tokens en los metadatos de Muse AI Web.', 400);
  }
  return cleaned.slice(0, maxLength);
}

export function sanitizeEmailField(value) {
  const cleaned = sanitizeMetadataField(value, 160);
  if (!cleaned) return null;
  if (!EMAIL_PATTERN.test(cleaned)) {
    throw fail('MUSE_WEB_INVALID_EMAIL', 'El correo electrónico indicado no tiene un formato válido.', 400);
  }
  return cleaned;
}

export function estimateObservedTokens(text) {
  const len = String(text ?? '').trim().length;
  if (!len) return 0;
  return Math.max(1, Math.ceil(len / 4));
}

function emptySessionState(workspaceUrl = DEFAULT_MUSE_WORKSPACE_URL) {
  return {
    confirmedByUser: false,
    workspaceUrl,
    accountName: null,
    accountEmail: null,
    plan: null,
    model: null,
    promotionalBalance: {
      verifiable: false,
      declaredLabel: null,
      declaredAt: null,
      exhausted: false,
      source: 'provider_not_exposed',
      note: 'Meta no expone una API oficial para leer el saldo promocional de muse.ai sin facturación.'
    },
    connectedAt: null,
    verifiedAt: null,
    expiresAt: null,
    lastPortalReachable: null,
    lastPortalHttpStatus: null,
    lastPortalCheckedAt: null
  };
}

function formatAccountDisplay(session) {
  if (session.accountName && session.accountEmail) {
    return `${session.accountName} (${session.accountEmail})`;
  }
  return session.accountEmail || session.accountName || null;
}

function defaultOpenPortal({ portalUrl, browser, spawnImpl = spawn, env = process.env } = {}) {
  try {
    const cleanEnv = buildZeroCostEnv(env);
    if (browser?.path) {
      const proc = spawnImpl(browser.path, [portalUrl], {
        detached: true,
        stdio: 'ignore',
        env: cleanEnv,
        windowsHide: false
      });
      proc.unref?.();
      return { opened: true, method: browser.name };
    }
    if (process.platform === 'win32') {
      const proc = spawnImpl('cmd.exe', ['/d', '/s', '/c', 'start', '""', portalUrl], {
        detached: true,
        stdio: 'ignore',
        env: cleanEnv,
        windowsHide: true
      });
      proc.unref?.();
      return { opened: true, method: 'windows_default_browser' };
    }
    return { opened: false, method: 'manual_link' };
  } catch {
    return { opened: false, method: 'manual_link' };
  }
}

export function createMuseWebAdapter({
  projectRoot = process.cwd(),
  env = process.env,
  vault = null,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  existsSyncImpl = existsSync,
  now = Date.now,
  sessionTtlMs = DEFAULT_MUSE_WEB_SESSION_TTL_MS,
  openPortalImpl = null
} = {}) {
  let session = loadSession();
  let activeLogin = null;
  const pendingHandoffs = new Map();
  let mcpStatusProvider = null;

  function setMcpStatusProvider(fn) {
    mcpStatusProvider = typeof fn === 'function' ? fn : null;
  }

  function getMcpAuthState() {
    if (typeof mcpStatusProvider !== 'function') return null;
    try {
      const s = mcpStatusProvider();
      return s && typeof s === 'object' ? s : null;
    } catch {
      return null;
    }
  }

  function isMcpPersistentReady(mcp) {
    return Boolean(mcp && (mcp.configured || (mcp.publicEndpointApproved && mcp.publicEndpointUrl)) && (mcp.bearerVerified || Boolean(mcp.tokenMasked)) && mcp.revoked !== true);
  }

  function loadSession() {
    const raw = vault?.get?.(SESSION_VAULT_KEY);
    if (raw && typeof raw === 'object') {
      const base = emptySessionState();
      let safeWorkspace = DEFAULT_MUSE_WORKSPACE_URL;
      if (typeof raw.workspaceUrl === 'string') {
        try { safeWorkspace = validateMuseWorkspaceUrl(raw.workspaceUrl); } catch {}
      }
      return {
        ...base,
        confirmedByUser: Boolean(raw.confirmedByUser),
        workspaceUrl: safeWorkspace,
        accountName: typeof raw.accountName === 'string' ? raw.accountName : null,
        accountEmail: typeof raw.accountEmail === 'string' ? raw.accountEmail : null,
        plan: typeof raw.plan === 'string' ? raw.plan : null,
        model: typeof raw.model === 'string' ? raw.model : null,
        promotionalBalance: {
          ...base.promotionalBalance,
          ...(raw.promotionalBalance && typeof raw.promotionalBalance === 'object' ? raw.promotionalBalance : {}),
          verifiable: false // Strictly never claim automatic API verification without an official API
        },
        connectedAt: typeof raw.connectedAt === 'string' ? raw.connectedAt : null,
        verifiedAt: typeof raw.verifiedAt === 'string' ? raw.verifiedAt : null,
        expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : null,
        lastPortalReachable: typeof raw.lastPortalReachable === 'boolean' ? raw.lastPortalReachable : null,
        lastPortalHttpStatus: Number.isInteger(raw.lastPortalHttpStatus) ? raw.lastPortalHttpStatus : null,
        lastPortalCheckedAt: typeof raw.lastPortalCheckedAt === 'string' ? raw.lastPortalCheckedAt : null
      };
    }
    return emptySessionState();
  }

  function saveSession() {
    if (!vault?.set) return;
    // Strictly non-secret metadata only; NEVER passwords, cookies, or bearer tokens.
    vault.set(SESSION_VAULT_KEY, session);
  }

  function pruneExpiredHandoffs() {
    const ts = now();
    for (const [id, entry] of pendingHandoffs) {
      if (entry.expiresAtMs <= ts) pendingHandoffs.delete(id);
    }
  }

  async function checkOfficialPortalReachability() {
    if (typeof fetchImpl !== 'function') {
      return { reachable: false, httpStatus: null, error: 'Fetch HTTP no disponible en este entorno.' };
    }
    try {
      const res = await fetchImpl(MUSE_WEB_PORTAL_URL, {
        method: 'GET',
        redirect: 'follow',
        headers: { accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(10_000)
      });
      const ok = Number(res?.status) >= 200 && Number(res?.status) < 500;
      return {
        reachable: ok,
        httpStatus: Number(res?.status) || null,
        error: ok ? null : `https://muse.ai/ devolvió HTTP ${res?.status ?? 'desconocido'}.`
      };
    } catch (err) {
      return {
        reachable: false,
        httpStatus: null,
        error: err?.message || 'No se pudo contactar con https://muse.ai/.'
      };
    }
  }

  function isSessionExpired(ts = now()) {
    if (!session.confirmedByUser) return false;
    if (!session.expiresAt) return true;
    const exp = Date.parse(session.expiresAt);
    return !Number.isFinite(exp) || ts >= exp;
  }

  function buildQuotaSnapshot() {
    const pb = session.promotionalBalance;
    return {
      windows: [],
      exhausted: Boolean(pb?.exhausted),
      verifiable: false,
      promotionalBalance: {
        verifiable: false,
        declaredLabel: pb?.declaredLabel ?? null,
        declaredAt: pb?.declaredAt ?? null,
        exhausted: Boolean(pb?.exhausted),
        source: pb?.declaredLabel ? 'user_portal_observation' : 'provider_not_exposed',
        note: pb?.declaredLabel
          ? 'Observado por el propietario en muse.ai (Meta no ofrece API oficial de cuota para cuentas web).'
          : 'No verificable automáticamente: Meta no expone API oficial de saldo promocional para muse.ai.'
      },
      note: pb?.exhausted
        ? 'Saldo promocional o cuota marcada como agotada por el propietario. Ejecución detenida.'
        : pb?.declaredLabel
          ? `Saldo declarado desde muse.ai: ${pb.declaredLabel} (no verificable por API).`
          : 'No verificable automáticamente por API; consulta tu saldo real en https://muse.ai/.'
    };
  }

  function buildSnapshot({ runtime, portalCheck = null, ts = now() }) {
    const expired = isSessionExpired(ts);
    const mcp = getMcpAuthState();
    const mcpPersistentReady = isMcpPersistentReady(mcp);
    const quota = buildQuotaSnapshot();
    const models = session.model
      ? [{ id: session.model, label: session.model, source: 'user_portal_observation' }]
      : mcpPersistentReady
        ? [{ id: 'muse-spark-mcp', label: 'Muse Spark (MCP)', source: 'mcp_persistent' }]
        : [];
    const base = {
      provider: 'muse',
      executionMode: 'assisted_web',
      installed: runtime.installed,
      version: runtime.version,
      binaryPath: runtime.launcherPath,
      binarySource: runtime.installed ? 'project_runtime' : null,
      runtimeDir: runtime.runtimeDir,
      browserName: runtime.browser?.name ?? null,
      browserPath: runtime.browser?.path ?? null,
      portalUrl: session.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL,
      workspaceUrl: session.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL,
      workspaceIsolationNotice: 'Toda interacción editorial se dirige exclusivamente al Espacio de trabajo Muse AI configurado, usando conversaciones independientes por canal y lote. Nunca se accede a tus conversaciones personales.',
      termsUrl: MUSE_WEB_TERMS_URL,
      portalReachable: portalCheck ? portalCheck.reachable : session.lastPortalReachable,
      portalHttpStatus: portalCheck ? portalCheck.httpStatus : session.lastPortalHttpStatus,
      account: formatAccountDisplay(session) || (mcpPersistentReady ? 'Conector MCP Muse AI (persistente)' : null),
      accountDetails: {
        name: session.accountName,
        email: session.accountEmail,
        exposedByProvider: false
      },
      plan: session.plan || (mcpPersistentReady ? 'MCP Automático bajo demanda' : null),
      models,
      quota,
      promotionalBalance: quota.promotionalBalance,
      connectedAt: session.connectedAt || mcp?.configuredAt || null,
      sessionExpiresAt: mcpPersistentReady ? null : session.expiresAt,
      sessionExpired: mcpPersistentReady ? false : expired,
      nextRealExpiryAt: mcpPersistentReady ? null : session.expiresAt,
      mcpPersistentReady,
      assistedWebSession: {
        confirmedByUser: Boolean(session.confirmedByUser),
        verifiedAt: session.verifiedAt,
        expiresAt: session.expiresAt,
        expired
      },
      mcpConnectorAuth: mcp
        ? {
            configured: Boolean(mcp.configured),
            persistent: mcpPersistentReady,
            running: Boolean(mcp.running),
            bearerVerified: Boolean(mcp.bearerVerified),
            liveExchangeVerified: Boolean(mcp.liveExchangeVerified),
            operationalState: mcp.operationalState || 'REPOSO',
            publicEndpointUrl: mcp.publicEndpointUrl || null,
            lastActivityAt: mcp.lastActivityAt || null,
            lastSubmitAt: mcp.lastSubmitAt || null,
            autoRenewalSupported: false,
            nextRealExpiryAt: null,
            onDemandLimitationNote: mcp.onDemandLimitationNote || null
          }
        : null,
      planDistinction: MUSE_WEB_PROVIDER_RESTRICTION.message,
      providerRestriction: MUSE_WEB_PROVIDER_RESTRICTION,
      pendingHandoffCount: pendingHandoffs.size
    };

    if (!runtime.installed) {
      return {
        ...base,
        authenticated: false,
        eligible: false,
        state: 'NOT_INSTALLED',
        lastError: {
          code: 'AGENT_NOT_INSTALLED',
          message: 'Componente local Muse AI Web no inicializado en .runtime\\agents\\muse-web. Usa Instalar o 01_INSTALAR.bat (cero costo, reutiliza tu navegador).'
        }
      };
    }

    if (mcpPersistentReady) {
      if (quota.exhausted) {
        return {
          ...base,
          authenticated: true,
          eligible: false,
          state: 'QUOTA_EXHAUSTED',
          lastError: {
            code: 'QUOTA_EXHAUSTED',
            message: 'El saldo promocional o límite de Muse AI Web fue reportado como agotado. Se detiene la ejecución para evitar cobros.'
          }
        };
      }
      return {
        ...base,
        authenticated: true,
        eligible: true,
        state: 'ON',
        lastError: null
      };
    }

    if (portalCheck && !portalCheck.reachable) {
      return {
        ...base,
        authenticated: Boolean(session.confirmedByUser && !expired),
        eligible: false,
        state: 'ERROR',
        lastError: {
          code: 'MUSE_WEB_UNREACHABLE',
          message: `No se pudo verificar disponibilidad de https://muse.ai/: ${portalCheck.error || 'sin conexión'}.`
        }
      };
    }

    if (!session.confirmedByUser) {
      return {
        ...base,
        authenticated: false,
        eligible: false,
        state: 'OFF',
        lastError: {
          code: 'AGENT_DISCONNECTED',
          message: 'Muse AI Web sin sesión confirmada. Pulsa "Iniciar sesión con Muse AI" para abrir https://muse.ai/ con tu cuenta personal y confirmar tu sesión en modo asistido.'
        }
      };
    }

    if (expired) {
      return {
        ...base,
        authenticated: false,
        eligible: false,
        state: 'OFF',
        lastError: {
          code: 'MUSE_WEB_SESSION_EXPIRED',
          message: 'La sesión asistida de Muse AI Web expiró. Verifica tu acceso en https://muse.ai/ y vuelve a confirmar la sesión.'
        }
      };
    }

    if (quota.exhausted) {
      return {
        ...base,
        authenticated: true,
        eligible: false,
        state: 'QUOTA_EXHAUSTED',
        lastError: {
          code: 'QUOTA_EXHAUSTED',
          message: 'El saldo promocional o límite de Muse AI Web fue reportado como agotado. Se detiene la ejecución para evitar cobros.'
        }
      };
    }

    return {
      ...base,
      authenticated: true,
      eligible: true,
      state: 'ON',
      lastError: null
    };
  }

  function resolveLiveSnapshot(cachedSnap = null) {
    const mcp = getMcpAuthState();
    const mcpReady = isMcpPersistentReady(mcp);
    if (!mcp && !cachedSnap) return cachedSnap;
    const runtime = cachedSnap?.installed
      ? {
          installed: true,
          version: cachedSnap.version,
          launcherPath: cachedSnap.binaryPath,
          runtimeDir: cachedSnap.runtimeDir,
          browser: cachedSnap.browserName ? { name: cachedSnap.browserName, path: cachedSnap.browserPath } : null
        }
      : probeMuseWebRuntime({ projectRoot, env, existsSyncImpl });
    if (mcpReady || (cachedSnap && !cachedSnap.mcpPersistentReady)) {
      return buildSnapshot({ runtime, ts: now() });
    }
    return cachedSnap;
  }

  async function verify({ liveCheck = true } = {}) {
    pruneExpiredHandoffs();
    const ts = now();
    const runtime = probeMuseWebRuntime({ projectRoot, env, existsSyncImpl });
    let portalCheck = null;
    if (runtime.installed && liveCheck) {
      portalCheck = await checkOfficialPortalReachability();
      session.lastPortalReachable = portalCheck.reachable;
      session.lastPortalHttpStatus = portalCheck.httpStatus;
      session.lastPortalCheckedAt = new Date(ts).toISOString();
      if (session.confirmedByUser && !isSessionExpired(ts) && portalCheck.reachable) {
        session.verifiedAt = new Date(ts).toISOString();
      }
      saveSession();
    }
    return buildSnapshot({ runtime, portalCheck, ts });
  }

  async function startLogin({ switchAccount = false, openBrowser = true } = {}) {
    const runtime = probeMuseWebRuntime({ projectRoot, env, existsSyncImpl }).installed
      ? probeMuseWebRuntime({ projectRoot, env, existsSyncImpl })
      : ensureMuseWebRuntime({ projectRoot, env, existsSyncImpl });

    if (switchAccount) {
      const preservedWorkspace = session.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL;
      session = emptySessionState(preservedWorkspace);
      pendingHandoffs.clear();
      saveSession();
    }

    const targetUrl = session.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL;
    const portalResult = openBrowser
      ? (openPortalImpl
          ? await openPortalImpl({ portalUrl: targetUrl, browser: runtime.browser })
          : defaultOpenPortal({ portalUrl: targetUrl, browser: runtime.browser, spawnImpl, env }))
      : { opened: false, method: 'manual_link' };

    activeLogin = {
      status: 'pending',
      mode: 'assisted_web',
      authUrl: targetUrl,
      workspaceUrl: targetUrl,
      userCode: null,
      switchAccount: Boolean(switchAccount),
      browserOpened: Boolean(portalResult?.opened),
      browserMethod: portalResult?.method ?? 'manual_link',
      requiresUserConfirmation: true,
      startedAt: new Date(now()).toISOString(),
      error: null,
      instructions: [
        `Inicia sesión manualmente con tu cuenta personal en tu Espacio de trabajo Muse AI (${targetUrl}) y completa tú mismo cualquier verificación MFA o CAPTCHA.`,
        'No se exportan cookies, contraseñas ni tokens de tu navegador y no se accede a tus conversaciones personales.',
        'Cuando veas tu sesión activa, pulsa "Confirmar sesión activa" en la tarjeta de Muse AI Web.'
      ]
    };
    return { ...activeLogin };
  }

  function setWorkspaceUrl(workspaceUrl) {
    const validated = validateMuseWorkspaceUrl(workspaceUrl);
    session.workspaceUrl = validated;
    saveSession();
    const runtime = probeMuseWebRuntime({ projectRoot, env, existsSyncImpl });
    return buildSnapshot({ runtime, ts: now() });
  }

  async function confirmSession({
    confirmedByUser = false,
    accountName = null,
    accountEmail = null,
    plan = null,
    model = null,
    promotionalBalance = null,
    quotaExhausted = false,
    sessionTtlHours = null,
    liveCheck = true
  } = {}) {
    if (confirmedByUser !== true) {
      throw fail('MUSE_WEB_CONFIRMATION_REQUIRED', 'Debes confirmar explícitamente que iniciaste sesión en https://muse.ai/.', 400);
    }

    const runtime = probeMuseWebRuntime({ projectRoot, env, existsSyncImpl }).installed
      ? probeMuseWebRuntime({ projectRoot, env, existsSyncImpl })
      : ensureMuseWebRuntime({ projectRoot, env, existsSyncImpl });

    const cleanName = sanitizeMetadataField(accountName, 100);
    const cleanEmail = sanitizeEmailField(accountEmail);
    const cleanPlan = sanitizeMetadataField(plan, 80);
    const cleanModel = sanitizeMetadataField(model, 80);
    const cleanPromo = sanitizeMetadataField(promotionalBalance, 100);

    const ttlMs = Number.isFinite(Number(sessionTtlHours)) && Number(sessionTtlHours) > 0 && Number(sessionTtlHours) <= 72
      ? Math.round(Number(sessionTtlHours) * 60 * 60 * 1000)
      : sessionTtlMs;

    const ts = now();
    let portalCheck = null;
    if (liveCheck) {
      portalCheck = await checkOfficialPortalReachability();
      if (!portalCheck.reachable) {
        activeLogin = {
          ...(activeLogin || {}),
          status: 'error',
          authUrl: MUSE_WEB_PORTAL_URL,
          error: `No se pudo contactar con https://muse.ai/ (${portalCheck.error || 'sin red'}).`
        };
        throw fail('MUSE_WEB_UNREACHABLE', activeLogin.error, 502);
      }
    }

    const isoNow = new Date(ts).toISOString();
    const preservedWorkspace = session.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL;
    session = {
      confirmedByUser: true,
      workspaceUrl: preservedWorkspace,
      accountName: cleanName,
      accountEmail: cleanEmail,
      plan: cleanPlan,
      model: cleanModel,
      promotionalBalance: {
        verifiable: false,
        declaredLabel: cleanPromo,
        declaredAt: cleanPromo ? isoNow : null,
        exhausted: Boolean(quotaExhausted),
        source: cleanPromo ? 'user_portal_observation' : 'provider_not_exposed',
        note: cleanPromo
          ? 'Observado por el propietario en muse.ai (Meta no expone API oficial de saldo).'
          : 'Meta no expone una API oficial para leer el saldo promocional de muse.ai sin facturación.'
      },
      connectedAt: session.connectedAt || isoNow,
      verifiedAt: isoNow,
      expiresAt: new Date(ts + ttlMs).toISOString(),
      lastPortalReachable: portalCheck ? portalCheck.reachable : true,
      lastPortalHttpStatus: portalCheck ? portalCheck.httpStatus : session.lastPortalHttpStatus,
      lastPortalCheckedAt: isoNow
    };
    saveSession();
    activeLogin = {
      status: 'completed',
      mode: 'assisted_web',
      authUrl: MUSE_WEB_PORTAL_URL,
      userCode: null,
      requiresUserConfirmation: false,
      error: null
    };
    return buildSnapshot({ runtime, portalCheck, ts });
  }

  function pollLogin() {
    if (!activeLogin) return { status: 'idle', authUrl: null, userCode: null, error: null };
    return { ...activeLogin };
  }

  function cancelLogin() {
    if (!activeLogin) return;
    activeLogin = null;
  }

  async function logout() {
    cancelLogin();
    pendingHandoffs.clear();
    const preservedWorkspace = session.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL;
    session = emptySessionState(preservedWorkspace);
    saveSession();
    return { disconnected: true };
  }

  function assertReadyForEditorial() {
    const runtime = probeMuseWebRuntime({ projectRoot, env, existsSyncImpl });
    if (!runtime.installed) {
      throw fail('AGENT_NOT_INSTALLED', 'Muse AI Web no está inicializado en .runtime\\agents\\muse-web.', 409);
    }
    const mcpReady = isMcpPersistentReady(getMcpAuthState());
    if (!mcpReady) {
      if (!session.confirmedByUser) {
        throw fail('AGENT_DISCONNECTED', 'Muse AI Web no tiene sesión activa. Inicia sesión en https://muse.ai/ y confírmala primero.', 409);
      }
      if (isSessionExpired(now())) {
        throw fail('MUSE_WEB_SESSION_EXPIRED', 'La sesión asistida de Muse AI Web expiró. Vuelve a confirmar tu sesión en https://muse.ai/.', 409);
      }
    }
    if (session.promotionalBalance?.exhausted) {
      throw fail('QUOTA_EXHAUSTED', 'Saldo promocional o cuota de Muse AI Web agotada. Ejecución detenida.', 429);
    }
    return runtime;
  }

  function createAssistedHandoff({
    pieceLabel = 'Pieza editorial',
    prompt,
    systemInstructions = '',
    model = null,
    networks = [],
    channelId = 'default',
    batchId = null
  } = {}) {
    assertReadyForEditorial();
    pruneExpiredHandoffs();
    const targetUrl = session.workspaceUrl || DEFAULT_MUSE_WORKSPACE_URL;
    const scopeId = `MR-AUTOPOST::${String(channelId || 'default')}::${String(batchId || 'individual')}`;
    const combinedPrompt = [
      `[ESPACIO DE TRABAJO MUSE AI: ${targetUrl} | CONVERSACIÓN INDEPENDIENTE: ${scopeId}]`,
      systemInstructions ? String(systemInstructions).trim() : '',
      String(prompt ?? '').trim()
    ].filter(Boolean).join('\n\n');
    if (!combinedPrompt) {
      throw fail('MUSE_WEB_PROMPT_REQUIRED', 'Se requiere un prompt editorial válido para Muse AI Web.', 400);
    }

    if (pendingHandoffs.size >= 20) {
      const oldestKey = pendingHandoffs.keys().next().value;
      if (oldestKey) pendingHandoffs.delete(oldestKey);
    }

    const handoffId = randomUUID();
    const createdAtMs = now();
    const expiresAtMs = createdAtMs + 30 * 60_000;
    const entry = {
      handoffId,
      pieceLabel: String(pieceLabel || 'Pieza editorial').slice(0, 140),
      portalUrl: targetUrl,
      workspaceUrl: targetUrl,
      conversationScope: scopeId,
      model: model || session.model || 'muse-web-assisted',
      networks: Array.isArray(networks) ? [...networks] : [],
      promptText: combinedPrompt,
      inputTokensEstimated: estimateObservedTokens(combinedPrompt),
      createdAt: new Date(createdAtMs).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresAtMs,
      consumed: false
    };
    pendingHandoffs.set(handoffId, entry);
    return {
      handoffId: entry.handoffId,
      pieceLabel: entry.pieceLabel,
      portalUrl: entry.portalUrl,
      workspaceUrl: entry.workspaceUrl,
      conversationScope: entry.conversationScope,
      model: entry.model,
      networks: entry.networks,
      promptText: entry.promptText,
      inputTokensEstimated: entry.inputTokensEstimated,
      createdAt: entry.createdAt,
      expiresAt: entry.expiresAt,
      instructions: [
        '1. Copia el bloque editorial generado a partir de la investigación y propuesta de Gemini.',
        `2. Ábrelo exclusivamente en tu Espacio de trabajo Muse AI (${targetUrl}) en una conversación independiente para este canal y lote.`,
        '3. Pega la respuesta real de Muse AI Web aquí para continuar exactamente con GPT y Claude.'
      ]
    };
  }

  function submitAssistedResponse({ handoffId, responseText } = {}) {
    assertReadyForEditorial();
    pruneExpiredHandoffs();
    const entry = pendingHandoffs.get(String(handoffId || ''));
    if (!entry || entry.consumed) {
      throw fail('MUSE_HANDOFF_NOT_FOUND', 'La solicitud asistida de Muse AI Web no existe, ya fue usada o expiró. Genera una nueva.', 404);
    }
    const text = String(responseText ?? '').trim();
    if (!text) {
      throw fail('MUSE_RESPONSE_REQUIRED', 'Pega la respuesta real devuelta por Muse AI Web antes de continuar.', 400);
    }
    if (text.length > 200_000) {
      throw fail('MUSE_RESPONSE_TOO_LARGE', 'La respuesta de Muse AI Web supera el límite permitido (200.000 caracteres).', 413);
    }
    entry.consumed = true;
    pendingHandoffs.delete(entry.handoffId);

    const outputTokens = estimateObservedTokens(text);
    const inputTokens = entry.inputTokensEstimated;
    return {
      provider: 'muse',
      model: entry.model,
      text,
      tokensUsed: {
        input: inputTokens,
        output: outputTokens,
        total: inputTokens + outputTokens,
        observedLocalEstimate: true
      },
      latencyMs: Math.max(1, now() - Date.parse(entry.createdAt)),
      executionMode: 'assisted_web',
      handoffId: entry.handoffId
    };
  }

  async function executeEditorial({
    prompt,
    systemInstructions = '',
    model = null,
    assistedResponse = null,
    handoffId = null,
    pieceLabel = 'Pieza editorial',
    networks = []
  } = {}) {
    assertReadyForEditorial();
    if (handoffId && typeof assistedResponse === 'string') {
      return submitAssistedResponse({ handoffId, responseText: assistedResponse });
    }
    if (typeof assistedResponse === 'string' && assistedResponse.trim()) {
      const text = assistedResponse.trim();
      const inputTokens = estimateObservedTokens(`${systemInstructions}\n${prompt}`);
      const outputTokens = estimateObservedTokens(text);
      return {
        provider: 'muse',
        model: model || session.model || 'muse-web-assisted',
        text,
        tokensUsed: {
          input: inputTokens,
          output: outputTokens,
          total: inputTokens + outputTokens,
          observedLocalEstimate: true
        },
        latencyMs: 1,
        executionMode: 'assisted_web'
      };
    }

    const handoff = createAssistedHandoff({ pieceLabel, prompt, systemInstructions, model, networks });
    const mcpReady = isMcpPersistentReady(getMcpAuthState());
    throw fail(
      'MUSE_ASSISTED_RESPONSE_REQUIRED',
      mcpReady
        ? 'Lote disponible para Muse vía conector MCP automático (sin intervención manual). Esperando ejecución programada.'
        : 'Muse AI Web requiere tu intervención manual autorizada en https://muse.ai/ para devolver su respuesta real antes de pasar a GPT y Claude.',
      202,
      { handoff }
    );
  }

  return {
    provider: 'muse',
    executionMode: 'assisted_web',
    verify,
    startLogin,
    confirmSession,
    setWorkspaceUrl,
    pollLogin,
    cancelLogin,
    logout,
    createAssistedHandoff,
    submitAssistedResponse,
    executeEditorial,
    setMcpStatusProvider,
    resolveLiveSnapshot
  };
}
