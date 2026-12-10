// Official Claude Local Agent Adapter — Claude Code CLI / Claude Agent SDK.
// Strictly uses personal Claude subscription auth (claude.ai plan); strips ANTHROPIC_API_KEY
// and third-party cloud env vars so paid API fallback NEVER triggers automatically.
// Executes editorial tasks with ZERO tools (--tools "" --strict-mcp-config --setting-sources "")
// and NEVER uses bypassPermissions or dangerously-skip-permissions.

import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { terminateProcessTree } from './rpc-stdio.js';
import { buildZeroCostEnv, createIsolatedEditorialWorkdir, detectLocalAgent, isIsolatedInstall } from './binary-detector.js';

export const CLAUDE_SUBSCRIPTION_MODELS = Object.freeze([
  { id: 'sonnet', label: 'Claude Sonnet (plan personal)' },
  { id: 'opus', label: 'Claude Opus (plan personal)' },
  { id: 'haiku', label: 'Claude Haiku (plan personal)' }
]);

function execCli(exe, args, { env, cwd, timeoutMs = 20_000, stdinText = null, signal = null, spawnImpl = spawn } = {}) {
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Operación de Claude cancelada.'), { code: 'AGENT_CANCELLED' }));
      return;
    }
    const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(exe);
    const proc = spawnImpl(exe, args, {
      cwd,
      env,
      windowsHide: true,
      shell: useShell,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    };
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolvePromise(value);
    };
    const timer = setTimeout(() => {
      finish(Object.assign(new Error('Claude Code excedió el tiempo límite.'), { code: 'AGENT_TIMEOUT' }));
      terminateProcessTree(proc);
    }, timeoutMs);

    const onAbort = () => {
      finish(Object.assign(new Error('Operación de Claude cancelada.'), { code: 'AGENT_CANCELLED' }));
      terminateProcessTree(proc);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (err) => finish(err));
    proc.on('exit', (code) => {
      finish(null, { code, stdout, stderr });
    });

    if (stdinText !== null) {
      try {
        proc.stdin.write(stdinText);
        proc.stdin.end();
      } catch {}
    } else {
      try { proc.stdin.end(); } catch {}
    }
  });
}

export function createClaudeLocalAdapter({
  projectRoot = process.cwd(),
  dataDir,
  env = process.env,
  spawnImpl = spawn,
  execFileImpl = execFile,
  detectImpl = detectLocalAgent,
  strictSessionIsolation = isIsolatedInstall(projectRoot, env)
} = {}) {
  const profilesDir = join(dataDir, 'claude-profiles');
  const metaFile = join(profilesDir, 'profiles-meta.json');
  let activeLogin = null; // { proc, profileId, status, url, error, timer }
  const authVerifyCache = new Map(); // profileId -> { expiresAt, status }
  const AUTH_CACHE_TTL_MS = 60_000;

  function readMeta() {
    try {
      const parsed = JSON.parse(readFileSync(metaFile, 'utf8'));
      return parsed && typeof parsed === 'object' && parsed.profiles ? parsed : { profiles: {} };
    } catch {
      return { profiles: {} };
    }
  }

  function saveMeta(meta) {
    mkdirSync(profilesDir, { recursive: true, mode: 0o700 });
    writeFileSync(metaFile, JSON.stringify(meta, null, 2), 'utf8');
  }

  function invalidateAuthCache(profileId = null) {
    if (!profileId) authVerifyCache.clear();
    else authVerifyCache.delete(profileId);
  }

  function profileEnv(profileId) {
    if (!strictSessionIsolation && (!profileId || profileId === 'default')) return buildZeroCostEnv(env);
    const pid = profileId || 'default';
    if (!/^[a-z0-9_-]{1,48}$/i.test(pid)) throw Object.assign(new Error('INVALID_PROFILE_ID'), { code: 'INVALID_PROFILE_ID', status: 400 });
    const dir = join(profilesDir, pid);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return buildZeroCostEnv(env, {
      CLAUDE_CONFIG_DIR: dir,
      CLAUDE_SECURESTORAGE_CONFIG_DIR: dir,
      XDG_CONFIG_HOME: dir,
      XDG_DATA_HOME: dir,
      XDG_CACHE_HOME: join(dir, 'cache'),
      HOME: dir
    });
  }

  async function verify({ profileId = 'default' } = {}) {
    const det = await detectImpl('claude', { projectRoot, env, execFileImpl });
    if (!det.installed || !det.binaryPath) {
      return {
        provider: 'claude',
        installed: false,
        version: null,
        binaryPath: null,
        binarySource: null,
        authenticated: false,
        state: 'NOT_INSTALLED',
        account: null,
        plan: null,
        models: [],
        quota: null,
        lastError: { code: 'AGENT_NOT_INSTALLED', message: 'Claude Code no detectado. Usa Instalar o 01_INSTALAR.bat.' }
      };
    }

    if (strictSessionIsolation && !readMeta().profiles?.[profileId]?.authorizedByUser) {
      return {
        provider: 'claude',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: false,
        state: 'OFF',
        account: null,
        plan: null,
        models: CLAUDE_SUBSCRIPTION_MODELS.map((m) => ({ ...m })),
        quota: null,
        lastError: { code: 'AGENT_DISCONNECTED', message: 'Inicia sesión con tu cuenta personal de Claude para habilitar este agente.' }
      };
    }

    try {
      const res = await execCli(det.binaryPath, ['auth', 'status'], {
        env: profileEnv(profileId),
        cwd: createIsolatedEditorialWorkdir(),
        timeoutMs: 15_000,
        spawnImpl
      });
      let parsed = null;
      try { parsed = JSON.parse(res.stdout.trim()); } catch {}

      const isSubscription = Boolean(parsed?.loggedIn) && (parsed.authMethod === 'claude.ai' || parsed.storedClaudeAiLogin === true);
      if (!isSubscription) {
        return {
          provider: 'claude',
          installed: true,
          version: det.version,
          binaryPath: det.binaryPath,
          binarySource: det.source,
          authenticated: false,
          state: 'OFF',
          account: null,
          plan: null,
          models: CLAUDE_SUBSCRIPTION_MODELS.map((m) => ({ ...m })),
          quota: null,
          lastError: {
            code: 'AGENT_DISCONNECTED',
            message: parsed?.loggedIn
              ? 'Sesión detectada no corresponde a plan personal claude.ai (API de pago deshabilitada).'
              : 'Inicia sesión con tu cuenta personal de Claude para habilitar este agente.'
          }
        };
      }

      const expired = parsed.loginExpiresAt && Date.parse(parsed.loginExpiresAt) < Date.now();
      if (expired) {
        return {
          provider: 'claude',
          installed: true,
          version: det.version,
          binaryPath: det.binaryPath,
          binarySource: det.source,
          authenticated: false,
          state: 'OFF',
          account: parsed.email || null,
          plan: parsed.subscriptionType || parsed.planTier || null,
          models: CLAUDE_SUBSCRIPTION_MODELS.map((m) => ({ ...m })),
          quota: null,
          lastError: { code: 'SESSION_EXPIRED', message: 'La sesión oficial de Claude expiró. Reconecta tu cuenta.' }
        };
      }

      const okSnap = {
        provider: 'claude',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: true,
        state: 'ON',
        account: parsed.email || parsed.orgName || 'Cuenta personal de Claude',
        plan: parsed.subscriptionType || parsed.planTier || 'Claude Personal',
        loginExpiresAt: parsed.loginExpiresAt || null,
        models: CLAUDE_SUBSCRIPTION_MODELS.map((m) => ({ ...m })),
        quota: {
          windows: [],
          exhausted: false,
          note: 'Asignación incluida en el plan personal de Claude (sin API de pago).'
        },
        lastError: null
      };
      authVerifyCache.set(profileId, { expiresAt: Date.now() + AUTH_CACHE_TTL_MS, status: okSnap });
      return okSnap;
    } catch (err) {
      return {
        provider: 'claude',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: false,
        state: 'ERROR',
        account: null,
        plan: null,
        models: [],
        quota: null,
        lastError: { code: err.code || 'AGENT_VERIFY_FAILED', message: err.message || 'No se pudo consultar el estado de Claude Code.' }
      };
    }
  }

  async function startLogin({ profileId = 'default' } = {}) {
    invalidateAuthCache(profileId);
    if (activeLogin && activeLogin.status === 'pending') {
      return { status: 'pending', authUrl: activeLogin.url, profileId: activeLogin.profileId };
    }
    cancelLogin();
    const det = await detectImpl('claude', { projectRoot, env, execFileImpl });
    if (!det.installed || !det.binaryPath) {
      throw Object.assign(new Error('Claude Code no está instalado.'), { code: 'AGENT_NOT_INSTALLED', status: 409 });
    }
    const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(det.binaryPath);
    const proc = spawnImpl(det.binaryPath, ['auth', 'login'], {
      cwd: createIsolatedEditorialWorkdir(),
      env: profileEnv(profileId),
      windowsHide: false,
      shell: useShell,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const state = { proc, profileId, status: 'pending', url: null, error: null, timer: null };
    activeLogin = state;

    const captureUrl = (chunk) => {
      const m = /(https:\/\/claude\.ai\/[^\s"']+)/i.exec(String(chunk));
      if (m && !state.url) state.url = m[1];
    };
    proc.stdout?.on('data', captureUrl);
    proc.stderr?.on('data', captureUrl);
    proc.on('error', (err) => {
      state.status = 'error';
      state.error = err.message;
      clearTimeout(state.timer);
    });
    proc.on('exit', (code) => {
      clearTimeout(state.timer);
      if (state.status !== 'pending') return;
      if (code === 0) {
        const meta = readMeta();
        meta.profiles[profileId] = { authorizedByUser: true, authorizedAt: new Date().toISOString() };
        saveMeta(meta);
        state.status = 'completed';
      } else {
        state.status = 'error';
        state.error = `claude auth login finalizó con código ${code}.`;
      }
    });
    state.timer = setTimeout(() => {
      if (state.status === 'pending') {
        state.status = 'error';
        state.error = 'Tiempo de autorización de Claude expirado (10 min).';
        terminateProcessTree(proc);
      }
    }, 10 * 60_000);
    state.timer.unref?.();

    return { status: 'pending', authUrl: state.url, profileId };
  }

  function pollLogin() {
    if (!activeLogin) return { status: 'idle', authUrl: null, error: null };
    return {
      status: activeLogin.status,
      authUrl: activeLogin.url,
      profileId: activeLogin.profileId,
      error: activeLogin.error
    };
  }

  function cancelLogin() {
    if (!activeLogin) return;
    clearTimeout(activeLogin.timer);
    activeLogin.status = 'cancelled';
    terminateProcessTree(activeLogin.proc);
    activeLogin = null;
  }

  async function logout({ profileId = 'default' } = {}) {
    invalidateAuthCache(profileId);
    cancelLogin();
    const meta = readMeta();
    if (meta.profiles?.[profileId]) {
      delete meta.profiles[profileId];
      saveMeta(meta);
    }
    const det = await detectImpl('claude', { projectRoot, env, execFileImpl });
    if (!det.installed || !det.binaryPath) return { disconnected: true };
    await execCli(det.binaryPath, ['auth', 'logout'], {
      env: profileEnv(profileId),
      cwd: createIsolatedEditorialWorkdir(),
      timeoutMs: 15_000,
      spawnImpl
    });
    return { disconnected: true };
  }

  async function executeEditorial({
    prompt,
    systemInstructions,
    model = 'sonnet',
    profileId = 'default',
    timeoutMs = 120_000,
    signal = null
  }) {
    const det = await detectImpl('claude', { projectRoot, env, execFileImpl });
    if (!det.installed || !det.binaryPath) {
      throw Object.assign(new Error('Claude Code no está instalado.'), { code: 'AGENT_NOT_INSTALLED' });
    }
    const cachedAuth = authVerifyCache.get(profileId);
    const status = (cachedAuth && cachedAuth.expiresAt > Date.now())
      ? cachedAuth.status
      : await verify({ profileId });
    if (!status.authenticated) {
      invalidateAuthCache(profileId);
      throw Object.assign(new Error(status.lastError?.message || 'Claude no tiene sesión activa.'), { code: 'AGENT_DISCONNECTED' });
    }

    const cwd = createIsolatedEditorialWorkdir();
    const fullPrompt = systemInstructions
      ? `${systemInstructions}\n\n${prompt}`
      : prompt;

    // ZERO tools, ZERO MCP servers, ZERO project settings, ZERO bypassPermissions!
    const args = [
      '-p',
      '--output-format', 'json',
      '--tools', '',
      '--strict-mcp-config',
      '--setting-sources', '',
      '--no-session-persistence',
      '--permission-mode', 'default',
      '--permission-prompts', 'none',
      '--max-turns', '1',
      ...(model ? ['--model', String(model)] : [])
    ];

    const startedAt = Date.now();
    const res = await execCli(det.binaryPath, args, {
      env: profileEnv(profileId),
      cwd,
      timeoutMs,
      stdinText: fullPrompt,
      signal,
      spawnImpl
    });

    const combined = `${res.stdout}\n${res.stderr}`;
    if (/rate limit|usage limit|quota|overloaded|429|limit reached/i.test(combined) && res.code !== 0) {
      throw Object.assign(new Error('Cuota del plan de Claude agotada temporalmente.'), { code: 'QUOTA_EXHAUSTED' });
    }
    if (/not logged in|authentication|unauthorized|expired/i.test(combined) && res.code !== 0) {
      invalidateAuthCache(profileId);
      throw Object.assign(new Error('Sesión de Claude no válida o expirada.'), { code: 'AGENT_DISCONNECTED' });
    }
    if (res.code !== 0) {
      throw Object.assign(new Error(`Claude Code devolvió error (código ${res.code}).`), { code: 'AGENT_EXECUTION_FAILED' });
    }

    let parsed;
    try {
      parsed = JSON.parse(res.stdout.trim());
    } catch {
      throw Object.assign(new Error('Claude Code devolvió salida JSON no interpretable.'), { code: 'AGENT_INVALID_RESPONSE' });
    }
    if (parsed?.is_error) {
      const msg = String(parsed.result || 'Error reportado por Claude Code');
      const code = /rate limit|usage limit|quota|limit reached/i.test(msg) ? 'QUOTA_EXHAUSTED' : 'AGENT_EXECUTION_FAILED';
      throw Object.assign(new Error(msg), { code });
    }

    const text = typeof parsed?.result === 'string' ? parsed.result.trim() : '';
    const usage = parsed?.usage ?? {};
    const input = Number(usage.input_tokens || 0);
    const output = Number(usage.output_tokens || 0);
    const resolvedModel = parsed?.modelUsage ? Object.keys(parsed.modelUsage)[0] : (model || 'sonnet');

    return {
      provider: 'claude',
      model: resolvedModel || model || 'sonnet',
      text,
      tokensUsed: { input, output, total: input + output },
      latencyMs: Date.now() - startedAt
    };
  }

  return {
    provider: 'claude',
    verify,
    startLogin,
    pollLogin,
    cancelLogin,
    logout,
    executeEditorial
  };
}
