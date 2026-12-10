// On-Demand Cloudflare Named Tunnel Manager for Muse MCP Connector — MR AUTOPOST CLOUD
//
// MANDATORY SECURITY & OPERATIONAL GUARANTEES:
// - OFF by default: NEVER starts on Windows boot, NEVER installs a Windows service,
//   NEVER runs when there is no pending editorial work for Muse AI.
// - Activated strictly ON DEMAND when Gemini finishes and pending Muse batches exist.
// - Automatically stops when Muse delivers all pending results, or when the owner pauses/cancels
//   (gracefully draining active in-flight Muse requests first).
// - Prefers Cloudflare Named Tunnel with permanent HTTPS URL (Zero Trust Free tier, zero cost).
// - Exposes EXCLUSIVELY the isolated Muse MCP Connector port (default 4174, NEVER main app 4173)
//   with mandatory Bearer authentication.
// - Runs silently in background (`windowsHide: true`, zero visible windows) and terminates cleanly.
// - Reuses existing system `cloudflared` installations first; places own runtime files strictly in
//   `<projectRoot>\.runtime\cloudflared`.
// - Recovers from unexpected disconnects with bounded exponential backoff without losing batches
//   or duplicating queries; shuts down automatically on prolonged errors or max activity timeout.
// - Gemini, GPT, and Claude NEVER depend on Cloudflare.

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { buildZeroCostEnv } from './binary-detector.js';
import { terminateProcessTree } from './rpc-stdio.js';
import { DEFAULT_MUSE_CONNECTOR_PORT, validatePublicConnectorUrl } from './muse-mcp-connector.js';

export const CLOUDFLARE_VAULT_KEY = 'local-agents:muse-cloudflare:v1';
export const DEFAULT_CLOUDFLARE_MAX_ACTIVE_MINUTES = 45;
export const DEFAULT_CLOUDFLARE_MAX_CONSECUTIVE_ERRORS = 4;
export const DEFAULT_CLOUDFLARE_DRAIN_GRACE_MS = 15_000;
export const CLOUDFLARE_RUNTIME_VERSION = '1.0.0';

export const CLOUDFLARE_OFFLINE_MUSE_POLICY = Object.freeze({
  expectedHttpStatusWhenOff: 530,
  cloudflareErrorCodeWhenOff: 1033,
  failFastInstruction:
    'Si el conector MCP devuelve error de conexión o HTTP 530/502/503 (túnel bajo demanda apagado porque no hay lotes pendientes), NO reintentes, NO ejecutes diagnósticos y finaliza de inmediato con una respuesta breve ("Sin lote activo") para evitar consumo innecesario de tokens.',
  verificationNote:
    'Cuando el Named Tunnel está detenido, el borde de Cloudflare responde inmediatamente HTTP 530 (Error 1033) sin colgar la conexión. El comportamiento exacto de la tarea programada de Muse ante HTTP 530 debe confirmarse en vivo en la pestaña Próximas (Upcoming) de muse.ai.'
});

const fail = (code, message, status = 400, extra = {}) =>
  Object.assign(new Error(message || code), { code, status, ...extra });

export function cloudflaredRuntimeDir(projectRoot = process.cwd()) {
  return join(projectRoot, '.runtime', 'cloudflared');
}

export function ensureCloudflaredRuntimeDir(projectRoot = process.cwd()) {
  const dir = cloudflaredRuntimeDir(projectRoot);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const manifestPath = join(dir, 'manifest.json');
  const manifest = {
    name: 'mr-autopost-cloudflare-on-demand',
    version: CLOUDFLARE_RUNTIME_VERSION,
    onDemandOnly: true,
    startOnWindowsBoot: false,
    installWindowsService: false,
    preferredMode: 'named_tunnel',
    exposedPort: DEFAULT_MUSE_CONNECTOR_PORT,
    zeroCost: true,
    updatedAt: new Date().toISOString()
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return { dir, manifestPath };
}

function readBinaryVersion(binaryPath, { execFileImpl = execFile, env = process.env } = {}) {
  return new Promise((resolvePromise) => {
    try {
      execFileImpl(
        binaryPath,
        ['--version'],
        { env: buildZeroCostEnv(env), windowsHide: true, timeout: 6_000 },
        (err, stdout, stderr) => {
          if (err) { resolvePromise(null); return; }
          const text = `${stdout || ''}\n${stderr || ''}`.trim();
          const m = /cloudflared\s+version\s+([^\s(]+)/i.exec(text) || /([0-9]+\.[0-9]+\.[0-9]+)/.exec(text);
          resolvePromise(m ? m[1] : (text.slice(0, 48) || null));
        }
      );
    } catch {
      resolvePromise(null);
    }
  });
}

function findInPath(binaryName, { execFileImpl = execFile, platform = process.platform, env = process.env } = {}) {
  return new Promise((resolvePromise) => {
    const cmd = platform === 'win32' ? 'where.exe' : 'which';
    try {
      execFileImpl(cmd, [binaryName], { env: buildZeroCostEnv(env), windowsHide: true, timeout: 5_000 }, (err, stdout) => {
        if (err || !stdout) { resolvePromise(null); return; }
        const first = String(stdout).split(/\r?\n/).map((s) => s.trim()).find(Boolean);
        resolvePromise(first || null);
      });
    } catch {
      resolvePromise(null);
    }
  });
}

export async function detectCloudflaredBinary({
  projectRoot = process.cwd(),
  env = process.env,
  platform = process.platform,
  existsSyncImpl = existsSync,
  execFileImpl = execFile
} = {}) {
  const candidates = [];
  if (env?.MR_CLOUDFLARED_PATH) {
    candidates.push({ path: env.MR_CLOUDFLARED_PATH, source: 'env_override' });
  }
  const exeName = platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  candidates.push({ path: join(cloudflaredRuntimeDir(projectRoot), exeName), source: 'project_runtime' });

  if (platform === 'win32') {
    const pf = env?.ProgramFiles || 'C:\\Program Files';
    const pf86 = env?.['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = env?.LOCALAPPDATA || '';
    const userProfile = env?.USERPROFILE || '';
    candidates.push(
      { path: join(pf, 'cloudflared', 'cloudflared.exe'), source: 'existing_system_c' },
      { path: join(pf86, 'cloudflared', 'cloudflared.exe'), source: 'existing_system_c' },
      ...(local ? [{ path: join(local, 'cloudflared', 'cloudflared.exe'), source: 'existing_system_c' }] : []),
      ...(userProfile ? [{ path: join(userProfile, '.cloudflared', 'cloudflared.exe'), source: 'existing_system_c' }] : [])
    );
  } else {
    candidates.push(
      { path: '/usr/local/bin/cloudflared', source: 'existing_system' },
      { path: '/usr/bin/cloudflared', source: 'existing_system' }
    );
  }

  for (const c of candidates) {
    if (c.path && existsSyncImpl(c.path)) {
      const version = await readBinaryVersion(c.path, { execFileImpl, env });
      return { installed: true, binaryPath: c.path, binarySource: c.source, version };
    }
  }

  const fromPath = await findInPath(exeName, { execFileImpl, platform, env });
  if (fromPath && existsSyncImpl(fromPath)) {
    const version = await readBinaryVersion(fromPath, { execFileImpl, env });
    return { installed: true, binaryPath: fromPath, binarySource: 'system_path', version };
  }

  return {
    installed: false,
    binaryPath: null,
    binarySource: null,
    version: null,
    expectedProjectPath: join(cloudflaredRuntimeDir(projectRoot), exeName)
  };
}

function maskTunnelToken(token) {
  if (typeof token !== 'string' || token.length < 12) return null;
  return `${token.slice(0, 6)}…${token.slice(-4)}`;
}

export function sanitizeCloudflareToken(value) {
  if (value === null || value === undefined || value === '') return null;
  const cleaned = String(value).trim();
  if (!cleaned) return null;
  if (cleaned.length < 20 || cleaned.length > 2048 || /\s/.test(cleaned)) {
    throw fail(
      'CLOUDFLARE_TOKEN_INVALID',
      'El token de Cloudflare Named Tunnel tiene un formato inválido (no debe contener espacios y debe ser el token oficial de Zero Trust).',
      400
    );
  }
  return cleaned;
}

export function createCloudflareTunnelManager({
  museMcpConnector,
  vault = null,
  projectRoot = process.cwd(),
  env = process.env,
  now = Date.now,
  spawnImpl = spawn,
  execFileImpl = execFile,
  existsSyncImpl = existsSync,
  fetchImpl = globalThis.fetch,
  detectBinaryImpl = null,
  reconnectBaseDelayMs = 2_000,
  drainPollMs = 250
} = {}) {
  if (!museMcpConnector?.getStatus || !museMcpConnector?.start) {
    throw fail('CLOUDFLARE_CONNECTOR_REQUIRED', 'Se requiere museMcpConnector aislado para administrar Cloudflare bajo demanda.', 500);
  }

  let config = null;
  let state = 'OFF'; // OFF | STARTING | ON | RECONNECTING | DRAINING | STOPPED_TIMEOUT | ERROR | NOT_INSTALLED
  let childProc = null;
  let startInFlight = null;
  let startedAtMs = null;
  let tunnelConnected = false;
  let registeredConnections = 0;
  let reconnectTimer = null;
  let maxActivityTimer = null;
  let drainTimer = null;
  let manualStopRequested = false;
  let demandActive = false;
  let lastDemandSnapshot = { pendingBatchCount: 0, activeClaimCount: 0 };
  let lastBinaryProbe = null;
  let recentLogs = [];

  const pidFilePath = () => join(cloudflaredRuntimeDir(projectRoot), 'tunnel.pid.json');

  function writePidFile(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return;
    try {
      ensureCloudflaredRuntimeDir(projectRoot);
      writeFileSync(pidFilePath(), JSON.stringify({
        pid,
        startedAt: new Date(now()).toISOString(),
        exposedPort: Number(museMcpConnector.getStatus().localPort || DEFAULT_MUSE_CONNECTOR_PORT),
        mode: config.mode
      }) + '\n', 'utf8');
    } catch {}
  }

  function clearPidFile() {
    try {
      const p = pidFilePath();
      if (existsSync(p)) unlinkSync(p);
    } catch {}
  }

  function cleanupOrphanPidFile() {
    const p = pidFilePath();
    if (!existsSync(p)) return { hadOrphan: false };
    try {
      const meta = JSON.parse(readFileSync(p, 'utf8'));
      const orphanPid = Number(meta?.pid);
      if (Number.isInteger(orphanPid) && orphanPid > 0 && orphanPid !== process.pid && orphanPid !== childProc?.pid) {
        try {
          process.kill(orphanPid, 0);
          // Process still alive from previous crashed run: terminate only this tracked cloudflared child
          terminateProcessTree({ pid: orphanPid, kill: (sig) => process.kill(orphanPid, sig) });
          clearPidFile();
          return { hadOrphan: true, terminatedPid: orphanPid };
        } catch {
          // Process already exited; just remove stale PID record
          clearPidFile();
          return { hadOrphan: false, cleanedStalePid: orphanPid };
        }
      }
      clearPidFile();
      return { hadOrphan: false };
    } catch {
      clearPidFile();
      return { hadOrphan: false };
    }
  }

  function loadConfig() {
    const raw = vault?.get?.(CLOUDFLARE_VAULT_KEY);
    if (raw && typeof raw === 'object') {
      return {
        enabled: Boolean(raw.enabled),
        onDemandAutoManage: raw.onDemandAutoManage !== false,
        mode: raw.mode === 'quick_tunnel' ? 'quick_tunnel' : 'named_tunnel',
        tunnelToken: typeof raw.tunnelToken === 'string' && raw.tunnelToken ? raw.tunnelToken : null,
        publicHostnameUrl: typeof raw.publicHostnameUrl === 'string' && raw.publicHostnameUrl ? raw.publicHostnameUrl : null,
        maxActiveMinutes: Number.isInteger(raw.maxActiveMinutes) ? raw.maxActiveMinutes : DEFAULT_CLOUDFLARE_MAX_ACTIVE_MINUTES,
        maxConsecutiveErrors: Number.isInteger(raw.maxConsecutiveErrors) ? raw.maxConsecutiveErrors : DEFAULT_CLOUDFLARE_MAX_CONSECUTIVE_ERRORS,
        drainGraceMs: Number.isInteger(raw.drainGraceMs) ? raw.drainGraceMs : DEFAULT_CLOUDFLARE_DRAIN_GRACE_MS,
        telemetry: {
          starts: Number(raw.telemetry?.starts ?? 0),
          autoStarts: Number(raw.telemetry?.autoStarts ?? 0),
          autoStops: Number(raw.telemetry?.autoStops ?? 0),
          reconnects: Number(raw.telemetry?.reconnects ?? 0),
          consecutiveErrors: Number(raw.telemetry?.consecutiveErrors ?? 0),
          lastStartedAt: raw.telemetry?.lastStartedAt ?? null,
          lastStoppedAt: raw.telemetry?.lastStoppedAt ?? null,
          lastStopReason: raw.telemetry?.lastStopReason ?? null,
          lastVerifiedAt: raw.telemetry?.lastVerifiedAt ?? null,
          lastVerifyOk: typeof raw.telemetry?.lastVerifyOk === 'boolean' ? raw.telemetry.lastVerifyOk : null,
          lastVerifyHttpStatus: Number.isInteger(raw.telemetry?.lastVerifyHttpStatus) ? raw.telemetry.lastVerifyHttpStatus : null,
          lastError: raw.telemetry?.lastError ?? null
        }
      };
    }
    return {
      enabled: false, // STRICT: OFF by default!
      onDemandAutoManage: true,
      mode: 'named_tunnel',
      tunnelToken: null,
      publicHostnameUrl: null,
      maxActiveMinutes: DEFAULT_CLOUDFLARE_MAX_ACTIVE_MINUTES,
      maxConsecutiveErrors: DEFAULT_CLOUDFLARE_MAX_CONSECUTIVE_ERRORS,
      drainGraceMs: DEFAULT_CLOUDFLARE_DRAIN_GRACE_MS,
      telemetry: {
        starts: 0,
        autoStarts: 0,
        autoStops: 0,
        reconnects: 0,
        consecutiveErrors: 0,
        lastStartedAt: null,
        lastStoppedAt: null,
        lastStopReason: null,
        lastVerifiedAt: null,
        lastVerifyOk: null,
        lastVerifyHttpStatus: null,
        lastError: null
      }
    };
  }

  function saveConfig(next = config) {
    config = next;
    if (vault?.set) {
      vault.set(CLOUDFLARE_VAULT_KEY, config);
    }
  }

  config = loadConfig();

  function clearTimers() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (maxActivityTimer) { clearTimeout(maxActivityTimer); maxActivityTimer = null; }
    if (drainTimer) { clearTimeout(drainTimer); drainTimer = null; }
  }

  function recordLog(line) {
    const clean = String(line || '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
    if (!clean) return;
    // Never log tunnel tokens
    const redacted = config.tunnelToken ? clean.split(config.tunnelToken).join('[REDACTED]') : clean;
    recentLogs.push({ at: new Date(now()).toISOString(), text: redacted.slice(0, 260) });
    if (recentLogs.length > 20) recentLogs = recentLogs.slice(-20);
  }

  function getTargetPort() {
    const port = Number(museMcpConnector.getStatus().localPort || DEFAULT_MUSE_CONNECTOR_PORT);
    // Hard security guard: NEVER expose main MR AUTOPOST CLOUD app port (4173)
    if (port === 4173) {
      throw fail('CLOUDFLARE_MAIN_PORT_FORBIDDEN', 'Prohibido exponer el puerto principal 4173. Cloudflare solo puede apuntar al conector editorial aislado (4174).', 403);
    }
    return port;
  }

  async function probeBinary() {
    const det = detectBinaryImpl
      ? await detectBinaryImpl({ projectRoot, env, existsSyncImpl, execFileImpl })
      : await detectCloudflaredBinary({ projectRoot, env, existsSyncImpl, execFileImpl });
    lastBinaryProbe = det;
    return det;
  }

  function hasValidNamedTunnelConfig() {
    return Boolean(config.mode === 'named_tunnel' && config.tunnelToken && config.publicHostnameUrl);
  }

  function scheduleMaxActivityTimeout() {
    if (maxActivityTimer) clearTimeout(maxActivityTimer);
    const ms = Math.max(1, Number(config.maxActiveMinutes || DEFAULT_CLOUDFLARE_MAX_ACTIVE_MINUTES)) * 60_000;
    maxActivityTimer = setTimeout(() => {
      if (childProc) {
        // Gracefully drain any in-flight Muse claim before shutting down at the activity limit!
        void stop({ reason: 'max_activity_limit_reached', drainActive: true, nextState: 'STOPPED_TIMEOUT' });
      }
    }, ms);
    maxActivityTimer.unref?.();
  }

  async function start({ reason = 'manual_owner', isAuto = false } = {}) {
    if (childProc && (state === 'ON' || state === 'STARTING')) {
      return getStatus();
    }
    if (startInFlight) {
      return startInFlight;
    }

    startInFlight = (async () => {
      const targetPort = getTargetPort();
      if (config.mode === 'named_tunnel' && !config.tunnelToken) {
        throw fail(
          'CLOUDFLARE_NAMED_TUNNEL_TOKEN_REQUIRED',
          'Configura primero el token de tu Cloudflare Named Tunnel (gratuito en Zero Trust) antes de iniciar.',
          400
        );
      }

      const binary = await probeBinary();
      if (!binary.installed || !binary.binaryPath) {
        state = 'NOT_INSTALLED';
        config.telemetry.lastError = {
          code: 'CLOUDFLARED_NOT_INSTALLED',
          message: `cloudflared no detectado. Instala o coloca cloudflared.exe en ${binary.expectedProjectPath} o en el sistema.`
        };
        saveConfig();
        throw fail('CLOUDFLARED_NOT_INSTALLED', config.telemetry.lastError.message, 409);
      }

      // Clean up any stale/orphaned cloudflared process tracked from a previous crash before spawning
      cleanupOrphanPidFile();

      // Always ensure the isolated authenticated MCP connector is running on 127.0.0.1:4174 first!
      await museMcpConnector.start();
      ensureCloudflaredRuntimeDir(projectRoot);

      clearTimers();
      manualStopRequested = false;
      tunnelConnected = false;
      registeredConnections = 0;
      state = 'STARTING';

      const args = config.mode === 'named_tunnel'
        ? ['tunnel', '--no-autoupdate', 'run']
        : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${targetPort}`];

      // Pass Named Tunnel token via TUNNEL_TOKEN env var so it NEVER appears in process command-line listings!
      const procEnv = buildZeroCostEnv(env, {
        ...(config.mode === 'named_tunnel' && config.tunnelToken ? { TUNNEL_TOKEN: config.tunnelToken } : {}),
        NO_AUTOUPDATE: 'true'
      });

      const proc = spawnImpl(binary.binaryPath, args, {
        cwd: cloudflaredRuntimeDir(projectRoot),
        env: procEnv,
        windowsHide: true,
        detached: false,
        stdio: ['ignore', 'pipe', 'pipe']
      });

      childProc = proc;
      startedAtMs = now();
      writePidFile(proc.pid);
      config.telemetry.starts += 1;
      if (isAuto) config.telemetry.autoStarts += 1;
      config.telemetry.lastStartedAt = new Date(startedAtMs).toISOString();
      config.telemetry.lastError = null;
      state = 'ON';
      saveConfig();
      scheduleMaxActivityTimeout();

      const onOutput = (chunk) => {
        const text = String(chunk || '');
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          recordLog(line);
          if (/registered tunnel connection|connection.*registered/i.test(line)) {
            tunnelConnected = true;
            registeredConnections += 1;
            config.telemetry.consecutiveErrors = 0;
            if (state === 'STARTING' || state === 'RECONNECTING') {
              state = 'ON';
              saveConfig();
            }
          }
        }
      };
      proc.stdout?.on('data', onOutput);
      proc.stderr?.on('data', onOutput);

      proc.on('error', (err) => {
        if (childProc !== proc) return;
        childProc = null;
        startedAtMs = null;
        tunnelConnected = false;
        registeredConnections = 0;
        clearPidFile();
        clearTimers();
        handleUnexpectedExit(err?.message || 'Error al ejecutar cloudflared.');
      });

      proc.on('exit', (code, signal) => {
        if (childProc !== proc) return;
        childProc = null;
        startedAtMs = null;
        tunnelConnected = false;
        registeredConnections = 0;
        clearPidFile();
        clearTimers();
        if (manualStopRequested) {
          return;
        }
        handleUnexpectedExit(`cloudflared se detuvo inesperadamente (código ${code ?? 'N/D'}${signal ? `, señal ${signal}` : ''}).`);
      });

      return getStatus();
    })();

    try {
      return await startInFlight;
    } finally {
      startInFlight = null;
    }
  }

  function handleUnexpectedExit(message) {
    config.telemetry.consecutiveErrors = Number(config.telemetry.consecutiveErrors || 0) + 1;
    config.telemetry.lastError = {
      code: 'CLOUDFLARE_DISCONNECTED',
      message
    };
    config.telemetry.lastStoppedAt = new Date(now()).toISOString();

    if (!demandActive || !config.enabled || !config.onDemandAutoManage) {
      state = 'ERROR';
      config.telemetry.lastStopReason = 'unexpected_exit_no_demand';
      saveConfig();
      return;
    }

    if (config.telemetry.consecutiveErrors > config.maxConsecutiveErrors) {
      state = 'ERROR';
      config.telemetry.lastStopReason = 'prolonged_errors_shutdown';
      config.telemetry.lastError = {
        code: 'CLOUDFLARE_PROLONGED_ERRORS',
        message: `Túnel detenido tras ${config.telemetry.consecutiveErrors} errores consecutivos (${message}). El lote pendiente se conserva intacto sin repetir consultas.`
      };
      saveConfig();
      return;
    }

    state = 'RECONNECTING';
    config.telemetry.reconnects += 1;
    saveConfig();
    const backoffMs = Math.min(30_000, reconnectBaseDelayMs * (2 ** (config.telemetry.consecutiveErrors - 1)));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (manualStopRequested || !demandActive) {
        state = 'OFF';
        return;
      }
      void start({ reason: 'auto_reconnect', isAuto: true }).catch((err) => {
        handleUnexpectedExit(err?.message || 'Fallo al reconectar Cloudflare.');
      });
    }, backoffMs);
    reconnectTimer.unref?.();
  }

  async function waitForActiveClaimsToDrain(graceMs) {
    const deadline = now() + Math.max(0, Number(graceMs || 0));
    while (now() < deadline) {
      const active = museMcpConnector.getStatus().activeClaims?.length || 0;
      if (active === 0) return true;
      await new Promise((r) => setTimeout(r, Math.min(drainPollMs, Math.max(10, deadline - now()))));
    }
    return (museMcpConnector.getStatus().activeClaims?.length || 0) === 0;
  }

  async function stop({
    reason = 'manual_owner',
    isAuto = false,
    drainActive = true,
    nextState = 'OFF'
  } = {}) {
    manualStopRequested = true;
    clearTimers();

    if (childProc && drainActive) {
      const activeClaims = museMcpConnector.getStatus().activeClaims?.length || 0;
      if (activeClaims > 0 && config.drainGraceMs > 0) {
        state = 'DRAINING';
        await waitForActiveClaimsToDrain(config.drainGraceMs);
      }
    }

    const proc = childProc;
    childProc = null;
    startedAtMs = null;
    tunnelConnected = false;
    registeredConnections = 0;
    if (proc) {
      terminateProcessTree(proc);
    }
    clearPidFile();

    state = nextState;
    if (isAuto) config.telemetry.autoStops += 1;
    config.telemetry.lastStoppedAt = new Date(now()).toISOString();
    config.telemetry.lastStopReason = reason;
    saveConfig();
    return getStatus();
  }

  async function reconnect() {
    await stop({ reason: 'manual_reconnect', drainActive: false, nextState: 'OFF' });
    config.telemetry.consecutiveErrors = 0;
    config.telemetry.reconnects += 1;
    saveConfig();
    return start({ reason: 'manual_reconnect', isAuto: false });
  }

  async function verify() {
    const binary = await probeBinary();
    const mcpStatus = museMcpConnector.getStatus();
    let localMcpHealthy = false;
    let publicReachable = null;
    let publicHttpStatus = null;
    let publicError = null;

    if (mcpStatus.running && typeof fetchImpl === 'function') {
      try {
        const res = await fetchImpl(mcpStatus.localHealthUrl, { method: 'GET', signal: AbortSignal.timeout(5_000) });
        localMcpHealthy = res.status === 200;
      } catch {
        localMcpHealthy = false;
      }
    }

    if (config.publicHostnameUrl && typeof fetchImpl === 'function') {
      try {
        const healthUrl = new URL('/health', config.publicHostnameUrl).href;
        const res = await fetchImpl(healthUrl, { method: 'GET', signal: AbortSignal.timeout(8_000) });
        publicHttpStatus = Number(res.status) || null;
        publicReachable = res.status === 200;
        if (res.status === 530) {
          publicError = 'Cloudflare devolvió HTTP 530 (túnel apagado bajo demanda, comportamiento esperado cuando está OFF).';
        } else if (!publicReachable) {
          publicError = `El endpoint HTTPS devolvió HTTP ${res.status}.`;
        }
      } catch (err) {
        publicReachable = false;
        publicError = err?.message || 'No se pudo contactar con el endpoint HTTPS.';
      }
    }

    if (!binary.installed && state === 'OFF') {
      state = 'NOT_INSTALLED';
    } else if (binary.installed && state === 'NOT_INSTALLED') {
      state = 'OFF';
    }

    config.telemetry.lastVerifiedAt = new Date(now()).toISOString();
    config.telemetry.lastVerifyOk = Boolean(binary.installed && (state !== 'ON' || (localMcpHealthy && publicReachable !== false)));
    config.telemetry.lastVerifyHttpStatus = publicHttpStatus;
    saveConfig();

    return {
      ...getStatus(),
      verification: {
        checkedAt: config.telemetry.lastVerifiedAt,
        binaryInstalled: binary.installed,
        localMcpRunning: mcpStatus.running,
        localMcpHealthy,
        publicReachable,
        publicHttpStatus,
        publicError
      }
    };
  }

  function configure({
    enabled = undefined,
    onDemandAutoManage = undefined,
    mode = undefined,
    tunnelToken = undefined,
    publicHostnameUrl = undefined,
    maxActiveMinutes = undefined,
    maxConsecutiveErrors = undefined,
    drainGraceMs = undefined
  } = {}) {
    const next = { ...config };
    if (enabled !== undefined) next.enabled = Boolean(enabled);
    if (onDemandAutoManage !== undefined) next.onDemandAutoManage = Boolean(onDemandAutoManage);
    if (mode !== undefined) {
      if (mode !== 'named_tunnel' && mode !== 'quick_tunnel') {
        throw fail('CLOUDFLARE_MODE_INVALID', 'Modo inválido (usa named_tunnel preferido o quick_tunnel).', 400);
      }
      next.mode = mode;
    }
    if (tunnelToken !== undefined) {
      next.tunnelToken = sanitizeCloudflareToken(tunnelToken);
    }
    if (publicHostnameUrl !== undefined) {
      next.publicHostnameUrl = publicHostnameUrl ? validatePublicConnectorUrl(publicHostnameUrl) : null;
    }
    if (maxActiveMinutes !== undefined) {
      const m = Number(maxActiveMinutes);
      if (!Number.isInteger(m) || m < 5 || m > 240) {
        throw fail('CLOUDFLARE_MAX_ACTIVE_INVALID', 'El límite de actividad debe estar entre 5 y 240 minutos.', 400);
      }
      next.maxActiveMinutes = m;
    }
    if (maxConsecutiveErrors !== undefined) {
      const e = Number(maxConsecutiveErrors);
      if (!Number.isInteger(e) || e < 1 || e > 10) {
        throw fail('CLOUDFLARE_MAX_ERRORS_INVALID', 'El límite de errores consecutivos debe estar entre 1 y 10.', 400);
      }
      next.maxConsecutiveErrors = e;
    }
    if (drainGraceMs !== undefined) {
      const d = Number(drainGraceMs);
      if (!Number.isInteger(d) || d < 0 || d > 120_000) {
        throw fail('CLOUDFLARE_DRAIN_INVALID', 'El tiempo de espera de drenado debe estar entre 0 y 120000 ms.', 400);
      }
      next.drainGraceMs = d;
    }

    saveConfig(next);

    // Sync permanent HTTPS URL with museMcpConnector if approved & enabled
    if (next.enabled && next.publicHostnameUrl && typeof museMcpConnector.configure === 'function') {
      try {
        museMcpConnector.configure({
          publicEndpointUrl: next.publicHostnameUrl,
          publicEndpointApproved: true
        });
      } catch {}
    } else if (!next.enabled && typeof museMcpConnector.configure === 'function') {
      try {
        museMcpConnector.configure({ publicEndpointApproved: false });
      } catch {}
    }

    if (!next.enabled && childProc) {
      void stop({ reason: 'owner_disabled', isAuto: true, drainActive: true });
    }
    return getStatus();
  }

  async function syncDemand({ pendingBatchCount = 0, activeClaimCount = 0, reason = 'queue_update' } = {}) {
    lastDemandSnapshot = {
      pendingBatchCount: Number(pendingBatchCount || 0),
      activeClaimCount: Number(activeClaimCount || 0)
    };
    const hasPending = lastDemandSnapshot.pendingBatchCount > 0;
    demandActive = hasPending;

    if (!config.enabled || !config.onDemandAutoManage) {
      return { action: 'noop_disabled', state };
    }

    // Immediate shutdown on pause/cancel or when all Muse pending items are delivered!
    if (!hasPending || reason === 'owner_paused' || reason === 'owner_cancelled') {
      if (childProc || state === 'RECONNECTING' || state === 'ON' || state === 'STARTING') {
        const stopReason = reason === 'owner_paused' || reason === 'owner_cancelled'
          ? reason
          : 'all_muse_results_delivered';
        await stop({ reason: stopReason, isAuto: true, drainActive: true, nextState: 'OFF' });
        return { action: 'auto_stopped', reason: stopReason, state };
      }
      return { action: 'already_off', state };
    }

    // Demand exists (Gemini finished and Muse has pending pieces): auto-start ONLY if configured!
    if (hasPending && !childProc && state !== 'STARTING' && state !== 'RECONNECTING') {
      if (config.mode === 'named_tunnel' && !hasValidNamedTunnelConfig()) {
        return { action: 'noop_unconfigured', state };
      }
      try {
        await start({ reason: `on_demand_${reason}`, isAuto: true });
        return { action: 'auto_started', reason, state };
      } catch (err) {
        return { action: 'auto_start_failed', error: err?.message || 'Error iniciando Cloudflare', state };
      }
    }

    return { action: 'already_active', state };
  }

  function getStatus() {
    const mcp = museMcpConnector.getStatus();
    const uptimeMs = startedAtMs ? Math.max(0, now() - startedAtMs) : 0;
    return {
      enabled: config.enabled,
      onDemandOnly: true,
      onDemandAutoManage: config.onDemandAutoManage,
      startOnWindowsBoot: false,
      windowsServiceInstalled: false,
      zeroCostEnforced: true,
      independentFromGeminiGptClaude: true,
      mode: config.mode,
      preferredMode: 'named_tunnel',
      state,
      running: Boolean(childProc && (state === 'ON' || state === 'STARTING' || state === 'DRAINING')),
      pid: childProc?.pid ?? null,
      tunnelConnected,
      registeredConnections,
      diagnostic: config.telemetry.lastError?.message
        || (state === 'ON'
          ? (tunnelConnected
              ? `Túnel operativo (PID ${childProc?.pid ?? 'N/D'}, ${registeredConnections} conexión(es) registradas en Cloudflare).`
              : `Proceso cloudflared iniciado (PID ${childProc?.pid ?? 'N/D'}), verificando registro en borde Cloudflare…`)
          : state === 'OFF'
            ? 'Apagado bajo demanda (sin solicitudes activas de Muse).'
            : `Estado actual: ${state}.`),
      installed: Boolean(lastBinaryProbe?.installed),
      binaryPath: lastBinaryProbe?.binaryPath ?? null,
      binarySource: lastBinaryProbe?.binarySource ?? null,
      version: lastBinaryProbe?.version ?? null,
      runtimeDir: cloudflaredRuntimeDir(projectRoot),
      targetLocalUrl: `http://127.0.0.1:${mcp.localPort || DEFAULT_MUSE_CONNECTOR_PORT}`,
      exposedPort: mcp.localPort || DEFAULT_MUSE_CONNECTOR_PORT,
      authEnforced: true,
      publicHostnameUrl: config.publicHostnameUrl,
      tunnelTokenConfigured: Boolean(config.tunnelToken),
      tunnelTokenMasked: maskTunnelToken(config.tunnelToken),
      maxActiveMinutes: config.maxActiveMinutes,
      maxConsecutiveErrors: config.maxConsecutiveErrors,
      drainGraceMs: config.drainGraceMs,
      uptimeMs,
      demandActive,
      pendingBatchCount: lastDemandSnapshot.pendingBatchCount,
      activeClaimCount: mcp.activeClaims?.length || 0,
      offlineMusePolicy: CLOUDFLARE_OFFLINE_MUSE_POLICY,
      telemetry: { ...config.telemetry },
      recentLogs: recentLogs.slice(-8)
    };
  }

  return {
    getStatus,
    configure,
    start,
    stop,
    reconnect,
    verify,
    syncDemand,
    probeBinary,
    cleanupOrphanPidFile
  };
}
