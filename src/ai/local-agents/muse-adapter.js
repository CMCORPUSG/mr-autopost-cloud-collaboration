// Official Muse Local Agent Adapter — Meta Muse Code CLI / MSP JSON-RPC stdio.
// Strictly uses official `muse login`, `muse logout`, `muse usage`, and `muse serve`.
// Strips META_API_KEY and disables shell/write/session-log (`--disable-shell --disable-write --no-session-log`);
// NEVER uses `--disable-sandbox`, `allowAll`, or `:unrestricted` permission profiles.
// Clearly distinguishes owner's https://muse.ai/ subscription from Meta Muse Code eligibility (https://dev.meta.ai/docs/muse-code).

import { extractAgentAuthUrl } from '../../../web/src/agent-auth-links.js';
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import { StdioJsonRpcClient, terminateProcessTree } from './rpc-stdio.js';
import { buildZeroCostEnv, createIsolatedEditorialWorkdir, detectLocalAgent, isIsolatedInstall } from './binary-detector.js';

function uuidv7() {
  const b = randomBytes(16);
  b.writeUIntBE(Date.now(), 0, 6);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function normalizeMuseRoot(cwd) {
  let real = cwd;
  try { real = realpathSync.native(cwd); } catch {}
  return process.platform === 'win32' && !real.startsWith('\\\\') ? `\\\\?\\${real}` : real;
}

function runMuseCli(exe, args, { env, cwd, timeoutMs = 20_000, spawnImpl = spawn } = {}) {
  return new Promise((resolvePromise, reject) => {
    const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(exe);
    const proc = spawnImpl(exe, args, {
      cwd,
      env,
      windowsHide: true,
      shell: useShell,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      reject(Object.assign(new Error('Muse Code CLI excedió el tiempo límite.'), { code: 'AGENT_TIMEOUT' }));
      terminateProcessTree(proc);
    }, timeoutMs);
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (err) => { clearTimeout(timer); reject(err); });
    proc.on('exit', (code) => { clearTimeout(timer); resolvePromise({ code, stdout, stderr }); });
  });
}

export function parseMuseUsageOutput(stdout, stderr, exitCode) {
  const combined = `${stdout ?? ''}\n${stderr ?? ''}`.trim();
  if (/not logged in|run `muse login`|login required|unauthenticated/i.test(combined)) {
    return {
      authenticated: false,
      eligible: false,
      quota: null,
      reason: 'Muse Code no tiene sesión activa. Inicia sesión con tu cuenta de Meta para comprobar elegibilidad (plan Muse Code es independiente de muse.ai).'
    };
  }
  if (/no subscription|not eligible|upgrade|billing required|plan required|no access/i.test(combined)) {
    return {
      authenticated: true,
      eligible: false,
      quota: { windows: [], exhausted: true, rawSummary: combined.slice(0, 300) },
      reason: 'Cuenta de Meta autenticada, pero sin acceso/plan activo de Muse Code (distinto de la suscripción de muse.ai). No se contratará ningún plan automáticamente.'
    };
  }
  if (exitCode !== 0) {
    return {
      authenticated: false,
      eligible: false,
      quota: null,
      reason: combined.slice(0, 240) || `muse usage devolvió código ${exitCode}.`
    };
  }
  const pctMatch = /(\d+(?:\.\d+)?)\s*%/g;
  const pcts = [...combined.matchAll(pctMatch)].map((m) => Number(m[1]));
  const exhausted = /quota exceeded|limit reached|100\s*%\s*used|0\s*%\s*remaining/i.test(combined);
  const emailMatch = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(combined);
  return {
    authenticated: true,
    eligible: true,
    account: emailMatch ? emailMatch[1] : 'Cuenta Meta Muse Code verificada',
    quota: {
      windows: pcts.slice(0, 4).map((p, idx) => ({
        name: idx === 0 ? 'Asignación Muse Code' : `Ventana ${idx + 1}`,
        usedPercent: Math.max(0, Math.min(100, p)),
        remainingPercent: Math.max(0, 100 - Math.min(100, p)),
        resetsAt: null
      })),
      exhausted,
      rawSummary: combined.slice(0, 300)
    },
    reason: null
  };
}

export function createMuseLocalAdapter({
  projectRoot = process.cwd(),
  env = process.env,
  spawnImpl = spawn,
  execFileImpl = execFile,
  detectImpl = detectLocalAgent,
  strictSessionIsolation = isIsolatedInstall(projectRoot, env)
} = {}) {
  let activeLogin = null; // { proc, status, url, error, timer }
  let isolatedSessionAuthorized = false;

  function museEnv() {
    return buildZeroCostEnv(env, { MUSE_NO_AUTO_UPDATE: '1' });
  }

  async function openMsp({ onNotification = () => {}, onExit = () => {}, cwd = createIsolatedEditorialWorkdir() } = {}) {
    const det = await detectImpl('muse', { projectRoot, env, execFileImpl });
    if (!det.installed || !det.binaryPath) {
      throw Object.assign(new Error('Meta Muse Code CLI no está instalado.'), { code: 'AGENT_NOT_INSTALLED', status: 409 });
    }
    // Safe read-only editorial invocation: shell & write disabled, no session log, NO --disable-sandbox!
    const client = new StdioJsonRpcClient({
      name: 'Muse Code',
      command: det.binaryPath,
      args: ['serve', '--disable-shell', '--disable-write', '--no-session-log'],
      cwd,
      env: museEnv(),
      jsonrpcVersion: '2.0',
      onNotification,
      onServerRequest: () => {
        throw new Error('Herramientas interactivas deshabilitadas en modo editorial.');
      },
      onExit,
      spawnImpl
    });

    await client.request('initialize', {
      clientInfo: { name: 'mr-autopost-cloud', title: 'MR AUTOPOST CLOUD', version: '1.0.0' },
      capabilities: { requestedCapabilities: [] }
    }, { timeoutMs: 45_000 });
    client.notify('initialized', {});
    return { client, det };
  }

  async function listModelsSafe() {
    let client;
    try {
      const opened = await openMsp();
      client = opened.client;
      const res = await client.request('model/list', {}, { timeoutMs: 25_000 });
      const models = Array.isArray(res?.models) ? res.models : [];
      return [...models]
        .sort((a, b) => Number(Boolean(b?.isDefault)) - Number(Boolean(a?.isDefault)))
        .filter((m) => typeof m?.modelId === 'string' && m.modelId)
        .map((m) => ({ id: m.modelId, label: m.displayLabel || m.modelId }));
    } catch {
      return [];
    } finally {
      client?.close();
    }
  }

  async function verify() {
    const det = await detectImpl('muse', { projectRoot, env, execFileImpl });
    const planDistinction = 'Suscripción muse.ai (https://muse.ai/) es distinta del acceso a Meta Muse Code CLI/MSP (https://dev.meta.ai/docs/muse-code). No se contrata ningún plan automáticamente.';
    if (!det.installed || !det.binaryPath) {
      return {
        provider: 'muse',
        installed: false,
        version: null,
        binaryPath: null,
        binarySource: null,
        authenticated: false,
        eligible: false,
        state: 'NOT_INSTALLED',
        account: null,
        plan: null,
        models: [],
        quota: null,
        planDistinction,
        lastError: { code: 'AGENT_NOT_INSTALLED', message: 'Meta Muse Code no detectado. Usa Instalar o 01_INSTALAR.bat.' }
      };
    }

    if (strictSessionIsolation && !isolatedSessionAuthorized) {
      return {
        provider: 'muse',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: false,
        eligible: false,
        state: 'OFF',
        account: null,
        plan: null,
        models: [],
        quota: null,
        planDistinction,
        lastError: { code: 'AGENT_DISCONNECTED', message: 'Muse Code sin sesión autorizada en esta instalación aislada.' }
      };
    }

    try {
      const usageRes = await runMuseCli(det.binaryPath, ['usage'], {
        env: museEnv(),
        cwd: createIsolatedEditorialWorkdir(),
        timeoutMs: 20_000,
        spawnImpl
      });
      const parsed = parseMuseUsageOutput(usageRes.stdout, usageRes.stderr, usageRes.code);
      const models = parsed.authenticated && parsed.eligible ? await listModelsSafe() : [];

      if (!parsed.authenticated) {
        return {
          provider: 'muse',
          installed: true,
          version: det.version,
          binaryPath: det.binaryPath,
          binarySource: det.source,
          authenticated: false,
          eligible: false,
          state: 'OFF',
          account: null,
          plan: null,
          models,
          quota: null,
          planDistinction,
          lastError: { code: 'AGENT_DISCONNECTED', message: parsed.reason }
        };
      }

      if (!parsed.eligible) {
        return {
          provider: 'muse',
          installed: true,
          version: det.version,
          binaryPath: det.binaryPath,
          binarySource: det.source,
          authenticated: true,
          eligible: false,
          state: 'ERROR',
          account: parsed.account || 'Cuenta Meta autenticada',
          plan: 'Sin plan Muse Code elegible',
          models,
          quota: parsed.quota,
          planDistinction,
          lastError: { code: 'MUSE_CODE_NOT_ELIGIBLE', message: parsed.reason }
        };
      }

      return {
        provider: 'muse',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: true,
        eligible: true,
        state: parsed.quota?.exhausted ? 'QUOTA_EXHAUSTED' : 'ON',
        account: parsed.account || 'Cuenta Meta Muse Code',
        plan: 'Meta Muse Code',
        models,
        quota: parsed.quota,
        planDistinction,
        lastError: parsed.quota?.exhausted
          ? { code: 'QUOTA_EXHAUSTED', message: 'Límite de uso de Muse Code alcanzado.' }
          : null
      };
    } catch (err) {
      return {
        provider: 'muse',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: false,
        eligible: false,
        state: 'ERROR',
        account: null,
        plan: null,
        models: [],
        quota: null,
        planDistinction,
        lastError: { code: err.code || 'AGENT_VERIFY_FAILED', message: err.message || 'No se pudo verificar Muse Code.' }
      };
    }
  }

  async function startLogin() {
    if (activeLogin && activeLogin.status === 'pending') {
      return { status: 'pending', authUrl: activeLogin.url, userCode: activeLogin.userCode };
    }
    cancelLogin();
    const det = await detectImpl('muse', { projectRoot, env, execFileImpl });
    if (!det.installed || !det.binaryPath) {
      throw Object.assign(new Error('Meta Muse Code no está instalado.'), { code: 'AGENT_NOT_INSTALLED', status: 409 });
    }
    const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(det.binaryPath);
    const proc = spawnImpl(det.binaryPath, ['login'], {
      cwd: createIsolatedEditorialWorkdir(),
      env: museEnv(),
      windowsHide: true,
      shell: useShell,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const state = { proc, status: 'pending', url: null, userCode: null, error: null, timer: null };
    activeLogin = state;

    const captureUrl = () => {
      let buffer = '';
      return chunk => {
        buffer += String(chunk);
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop().slice(-16000);
        for(const line of [...lines,buffer]){
          if(line===buffer&&!/[A-Z0-9]{4}-[A-Z0-9]{4}(?:\s|$)/i.test(line))continue;
          const url = extractAgentAuthUrl('muse',line);
          if (url && !state.url) state.url = url;
          const code=/(?:code[=:\s]+|c[oó]digo[=:\s]+)([A-Z0-9]{4}-[A-Z0-9]{4})\b/i.exec(line);
          if(code)state.userCode=code[1];
        }
      };
    };
    proc.stdout?.on('data', captureUrl());
    proc.stderr?.on('data', captureUrl());
    proc.on('error', (err) => {
      state.status = 'error';
      state.error = err.message;
      clearTimeout(state.timer);
    });
    proc.on('exit', async (code) => {
      clearTimeout(state.timer);
      if (state.status !== 'pending') return;
      if (code === 0) {isolatedSessionAuthorized = true; state.status = 'completed';return;}
      try {
        isolatedSessionAuthorized = true;
        const snap=await verify();
        if(activeLogin!==state||state.status!=='pending')return;
        if(snap.authenticated){state.status='completed';return;}
      } catch {}
      isolatedSessionAuthorized = false;
      if(activeLogin!==state||state.status!=='pending')return;
      state.status='error';
      state.error='Muse Code terminó con código '+code+'. Abre PowerShell, ejecuta muse y elige iniciar sesión con navegador; después vuelve y pulsa Verificar conexión. Comprueba que tu cuenta de Meta tenga acceso a Muse Code.';
    });
    state.timer = setTimeout(() => {
      if (state.status === 'pending') {
        state.status = 'error';
        state.error = 'Tiempo de autorización de Muse Code expirado (10 min).';
        terminateProcessTree(proc);
      }
    }, 10 * 60_000);
    state.timer.unref?.();

    return { status: 'pending', authUrl: state.url, userCode: state.userCode };
  }

  function pollLogin() {
    if (!activeLogin) return { status: 'idle', authUrl: null, error: null };
    return { status: activeLogin.status, authUrl: activeLogin.url, userCode: activeLogin.userCode, error: activeLogin.error };
  }

  function cancelLogin() {
    if (!activeLogin) return;
    clearTimeout(activeLogin.timer);
    activeLogin.status = 'cancelled';
    terminateProcessTree(activeLogin.proc);
    activeLogin = null;
  }

  async function logout() {
    isolatedSessionAuthorized = false;
    cancelLogin();
    const det = await detectImpl('muse', { projectRoot, env, execFileImpl });
    if (!det.installed || !det.binaryPath) return { disconnected: true };
    await runMuseCli(det.binaryPath, ['logout'], {
      env: museEnv(),
      cwd: createIsolatedEditorialWorkdir(),
      timeoutMs: 15_000,
      spawnImpl
    });
    return { disconnected: true };
  }

  async function executeEditorial({
    prompt,
    systemInstructions,
    model = null,
    timeoutMs = 90_000,
    signal = null
  }) {
    const status = await verify();
    if (!status.installed) throw Object.assign(new Error('Muse Code no está instalado.'), { code: 'AGENT_NOT_INSTALLED' });
    if (!status.authenticated) throw Object.assign(new Error('Muse Code no tiene sesión activa.'), { code: 'AGENT_DISCONNECTED' });
    if (!status.eligible) throw Object.assign(new Error(status.lastError?.message || 'Cuenta sin elegibilidad para Muse Code.'), { code: 'MUSE_CODE_NOT_ELIGIBLE' });

    const cwd = createIsolatedEditorialWorkdir();
    let client = null;
    const sessionId = uuidv7();
    let turnId = '';
    let collectedText = '';
    let tokensUsed = { input: 0, output: 0, total: 0 };
    let resolveTurn;
    let rejectTurn;
    const turnDone = new Promise((res, rej) => { resolveTurn = res; rejectTurn = rej; });

    const onNotification = (method, p) => {
      if (p?.sessionId && p.sessionId !== sessionId) return;
      if (method === 'turn/started') turnId ||= p.turnId;
      if (method === 'item/delta' && (p.field ?? 'text') === 'text' && typeof p.delta === 'string') {
        collectedText += p.delta;
      }
      if (method === 'session/tokenUsage') {
        const u = p.usage ?? {};
        const inp = Number(p.promptTokens ?? u.inputTokens ?? 0);
        const out = Number(u.outputTokens ?? 0);
        tokensUsed = { input: tokensUsed.input + inp, output: tokensUsed.output + out, total: tokensUsed.total + inp + out };
      }
      if (method === 'approval/requested') {
        // Strict security: deny/reject any tool approval request in editorial mode!
        const deny = (p.availableChoices ?? []).find((c) => c.decision === 'denied' || c.decision === 'rejected');
        if (deny) {
          void client?.request('approval/decide', { commandId: uuidv7(), approvalId: p.approvalId, requirementId: p.currentRequirementId, choiceId: deny.choiceId }).catch(() => {});
        }
      }
      if (method === 'userInput/requested') {
        void client?.request('userInput/cancel', { commandId: uuidv7(), userInputId: p.userInputId, reason: 'Modo editorial no admite formularios.' }).catch(() => {});
      }
      if (method === 'turn/completed') {
        if (p.terminal === 'completed') resolveTurn();
        else if (p.terminal === 'cancelled') rejectTurn(Object.assign(new Error('Turno cancelado en Muse Code.'), { code: 'AGENT_CANCELLED' }));
        else {
          const msg = p.error?.message || p.reason || 'Muse Code falló al completar el turno.';
          const code = p.error?.kind === 'authRequired' || /not logged in|unauthenticated/i.test(msg)
            ? 'AGENT_DISCONNECTED'
            : /quota|usage limit|429/i.test(msg) ? 'QUOTA_EXHAUSTED' : 'AGENT_EXECUTION_FAILED';
          rejectTurn(Object.assign(new Error(msg), { code }));
        }
      }
    };

    const onExit = (err) => {
      rejectTurn(err || Object.assign(new Error('Muse Code se cerró inesperadamente.'), { code: 'AGENT_PROCESS_EXITED' }));
    };

    const timer = setTimeout(() => {
      if (client) void client.request('turn/interrupt', { commandId: uuidv7(), sessionId, ...(turnId ? { turnId } : {}) }, { timeoutMs: 3000 }).catch(() => {});
      rejectTurn(Object.assign(new Error('Muse Code excedió el tiempo límite editorial.'), { code: 'AGENT_TIMEOUT' }));
    }, timeoutMs);

    const onAbort = () => {
      if (client) void client.request('turn/interrupt', { commandId: uuidv7(), sessionId, ...(turnId ? { turnId } : {}) }, { timeoutMs: 3000 }).catch(() => {});
      rejectTurn(Object.assign(new Error('Ejecución de Muse Code cancelada.'), { code: 'AGENT_CANCELLED' }));
    };
    if (signal) {
      if (signal.aborted) { clearTimeout(timer); throw Object.assign(new Error('Cancelado'), { code: 'AGENT_CANCELLED' }); }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const startedAt = Date.now();
    try {
      const opened = await openMsp({ onNotification, onExit, cwd });
      client = opened.client;

      await client.request('session/start', {
        commandId: uuidv7(),
        sessionId,
        workspaceRoot: cwd,
        approvalMode: 'default',
        providerId: 'meta',
        ...(model ? { modelId: model } : {}),
        config: { mcpServers: {} }
      }, { timeoutMs: 30_000, signal });

      const fullPrompt = systemInstructions ? `${systemInstructions}\n\n${prompt}` : prompt;
      const cmdId = uuidv7();
      turnId = cmdId;
      await client.request('turn/start', {
        commandId: cmdId,
        sessionId,
        input: [{ type: 'text', text: fullPrompt }],
        displayText: 'Editorial consensus prompt',
        workspaceRoots: [normalizeMuseRoot(cwd)],
        ifBusy: 'queue'
      }, { timeoutMs: 30_000, signal });

      await turnDone;
      return {
        provider: 'muse',
        model: model || 'muse-default',
        text: collectedText.trim(),
        tokensUsed,
        latencyMs: Date.now() - startedAt
      };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      client?.close();
    }
  }

  return {
    provider: 'muse',
    verify,
    startLogin,
    pollLogin,
    cancelLogin,
    logout,
    executeEditorial
  };
}
