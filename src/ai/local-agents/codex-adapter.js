// Official GPT Local Agent Adapter — OpenAI Codex CLI / App Server via JSON-RPC stdio.
// Strictly uses ChatGPT personal subscription login (forced_login_method="chatgpt");
// strips OPENAI_API_KEY / CODEX_API_KEY so paid API fallback NEVER occurs automatically.
// Runs editorial turns in isolated read-only sandbox with all interactive tool requests denied.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { StdioJsonRpcClient } from './rpc-stdio.js';
import { buildZeroCostEnv, createIsolatedEditorialWorkdir, detectLocalAgent, isIsolatedInstall } from './binary-detector.js';

function tomlValue(value) {
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(', ')}]`;
  if (value && typeof value === 'object') {
    return `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)} = ${tomlValue(v)}`).join(', ')} }`;
  }
  return JSON.stringify(value);
}

export function parseCodexRateLimits(response) {
  const byId = response?.rateLimitsByLimitId && Object.keys(response.rateLimitsByLimitId).length
    ? Object.entries(response.rateLimitsByLimitId)
    : (response?.rateLimits ? [[response.rateLimits.limitId ?? 'codex', response.rateLimits]] : []);
  const windows = [];
  let exhausted = false;
  let nextResetAt = null;

  for (const [id, limit] of byId) {
    for (const [idx, win] of [limit?.primary, limit?.secondary].entries()) {
      if (!win || !Number.isFinite(win.usedPercent)) continue;
      const mins = win.windowDurationMins;
      const baseName = typeof mins === 'number' && mins > 0
        ? (mins >= 43200 ? 'Mes' : mins >= 10080 ? 'Semana' : mins === 300 ? 'Sesión de 5 horas' : mins >= 60 ? `Sesión de ${mins / 60} horas` : `Sesión de ${mins} minutos`)
        : (idx === 0 ? 'Sesión' : 'Semana');
      const usedPercent = Math.max(0, Math.min(100, Number(win.usedPercent)));
      const resetIso = typeof win.resetsAt === 'number' && win.resetsAt > 0
        ? new Date(win.resetsAt * 1000).toISOString()
        : null;
      if (usedPercent >= 100) {
        exhausted = true;
        if (resetIso && (!nextResetAt || resetIso < nextResetAt)) nextResetAt = resetIso;
      }
      windows.push({
        name: id === 'codex' ? baseName : `${baseName} · ${limit?.limitName || id}`,
        usedPercent,
        remainingPercent: Math.max(0, 100 - usedPercent),
        resetsAt: resetIso
      });
    }
  }
  return { windows, exhausted, nextResetAt, source: 'codex_app_server_rpc' };
}

export function createCodexLocalAdapter({
  projectRoot = process.cwd(),
  dataDir,
  env = process.env,
  spawnImpl = spawn,
  detectImpl = detectLocalAgent,
  chatgptOAuth = null,
  strictSessionIsolation = isIsolatedInstall(projectRoot, env)
} = {}) {
  const profilesDir = join(dataDir, 'codex-profiles');
  const metaFile = join(profilesDir, 'profiles-meta.json');
  let activeLogin = null; // { rpc, loginId, profileId, url, userCode, startedAt, status, error, timer }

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

  function profileHome(profileId) {
    if (!strictSessionIsolation && (!profileId || profileId === 'default')) return null;
    const pid = profileId || 'default';
    if (!/^[a-z0-9_-]{1,48}$/i.test(pid)) throw Object.assign(new Error('INVALID_PROFILE_ID'), { code: 'INVALID_PROFILE_ID', status: 400 });
    const dir = join(profilesDir, pid);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  function hasIsolatedSession(profileId = 'default') {
    const h = profileHome(profileId);
    if (!h) return false;
    return Boolean(existsSync(join(h, 'auth.json')) || readMeta().profiles?.[profileId]?.authorizedByUser);
  }

  async function openRpc({ profileId = 'default', onNotification = () => {}, onExit = () => {}, cwd = createIsolatedEditorialWorkdir(), signal = null } = {}) {
    const det = await detectImpl('gpt', { projectRoot, env });
    if (!det.installed || !det.binaryPath) {
      throw Object.assign(new Error('OpenAI Codex CLI no está instalado.'), { code: 'AGENT_NOT_INSTALLED', status: 409 });
    }
    const home = profileHome(profileId);
    const rpcEnv = buildZeroCostEnv(env, home ? {
      CODEX_HOME: home,
      XDG_CONFIG_HOME: home,
      XDG_DATA_HOME: home,
      XDG_CACHE_HOME: join(home, 'cache')
    } : {});
    const config = {
      model_provider: 'openai',
      forced_login_method: 'chatgpt',
      ...(home ? { cli_auth_credentials_store: 'file' } : {})
    };
    const args = [
      'app-server',
      '--listen',
      'stdio://',
      ...Object.entries(config).flatMap(([k, v]) => ['-c', `${k}=${tomlValue(v)}`])
    ];
    const client = new StdioJsonRpcClient({
      name: 'Codex',
      command: det.binaryPath,
      args,
      cwd,
      env: rpcEnv,
      onNotification,
      onServerRequest: () => {
        throw new Error('Herramientas interactivas deshabilitadas en MR AUTOPOST CLOUD.');
      },
      onExit,
      spawnImpl
    });
    await client.request('initialize', {
      clientInfo: { name: 'mr-autopost-cloud', title: 'MR AUTOPOST CLOUD', version: '1.0.0' }
    }, { timeoutMs: 30_000, signal });
    client.notify('initialized');
    return { client, det };
  }

  async function verify({ profileId = 'default' } = {}) {
    const det = await detectImpl('gpt', { projectRoot, env });
    const siwcStatus = chatgptOAuth ? chatgptOAuth.status() : null;
    if (!det.installed) {
      return {
        provider: 'gpt',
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
        siwc: siwcStatus,
        lastError: { code: 'AGENT_NOT_INSTALLED', message: 'Codex CLI no detectado. Usa Instalar o 01_INSTALAR.bat.' }
      };
    }

    if (strictSessionIsolation && !hasIsolatedSession(profileId)) {
      return {
        provider: 'gpt',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: false,
        state: 'OFF',
        account: null,
        plan: null,
        models: [],
        quota: null,
        siwc: siwcStatus,
        lastError: { code: 'AGENT_DISCONNECTED', message: 'Inicia sesión con tu cuenta personal de ChatGPT en Codex.' }
      };
    }

    let client;
    try {
      const opened = await openRpc({ profileId });
      client = opened.client;
      const acctRes = await client.request('account/read', { refreshToken: false }, { timeoutMs: 20_000 });
      const account = acctRes?.account ?? null;
      const isChatGpt = account?.type === 'chatgpt';

      let models = [];
      try {
        let cursor = null;
        do {
          const mRes = await client.request('model/list', { cursor, limit: 100 }, { timeoutMs: 20_000 });
          for (const m of mRes?.data ?? []) {
            if (typeof m?.model === 'string' && m.model) {
              models.push({
                id: m.model,
                label: m.displayName || m.model,
                defaultEffort: m.defaultReasoningEffort ?? null
              });
            }
          }
          cursor = mRes?.nextCursor ?? null;
        } while (cursor && models.length < 100);
      } catch {}

      let quota = null;
      if (isChatGpt) {
        try {
          const limRes = await client.request('account/rateLimits/read', {}, { timeoutMs: 20_000 });
          quota = parseCodexRateLimits(limRes);
        } catch {}
      }

      if (!isChatGpt) {
        return {
          provider: 'gpt',
          installed: true,
          version: det.version,
          binaryPath: det.binaryPath,
          binarySource: det.source,
          authenticated: false,
          state: 'OFF',
          account: null,
          plan: null,
          models,
          quota: null,
          siwc: siwcStatus,
          lastError: { code: 'AGENT_DISCONNECTED', message: 'Inicia sesión con tu cuenta personal de ChatGPT en Codex.' }
        };
      }

      return {
        provider: 'gpt',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: true,
        state: quota?.exhausted ? 'QUOTA_EXHAUSTED' : 'ON',
        account: account.email || 'Cuenta ChatGPT verificada',
        plan: account.planType || 'ChatGPT',
        models,
        quota,
        siwc: siwcStatus,
        lastError: quota?.exhausted
          ? { code: 'QUOTA_EXHAUSTED', message: `Cuota de ChatGPT/Codex agotada.${quota.nextResetAt ? ` Reinicia: ${quota.nextResetAt}` : ''}` }
          : null
      };
    } catch (err) {
      return {
        provider: 'gpt',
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
        siwc: siwcStatus,
        lastError: { code: err.code || 'AGENT_VERIFY_FAILED', message: err.message || 'No se pudo verificar Codex App Server.' }
      };
    } finally {
      client?.close();
    }
  }

  async function startLogin({ profileId = 'default' } = {}) {
    if (activeLogin && activeLogin.status === 'pending') {
      return {
        status: 'pending',
        authUrl: activeLogin.url,
        userCode: activeLogin.userCode,
        profileId: activeLogin.profileId
      };
    }
    cancelLogin();
    const state = {
      rpc: null,
      loginId: null,
      profileId,
      url: null,
      userCode: null,
      status: 'pending',
      error: null,
      timer: null
    };
    activeLogin = state;

    const { client } = await openRpc({
      profileId,
      onNotification: (method, params) => {
        if (method === 'account/login/completed' && params?.loginId === state.loginId) {
          state.status = params.success ? 'completed' : 'error';
          state.error = params.success ? null : (params.error || 'Inicio de sesión de ChatGPT rechazado.');
          if (params.success) {
            const meta = readMeta();
            meta.profiles[profileId] = { authorizedByUser: true, authorizedAt: new Date().toISOString() };
            saveMeta(meta);
          }
          clearTimeout(state.timer);
          client.close();
        }
      },
      onExit: () => {
        if (state.status === 'pending') {
          state.status = 'error';
          state.error = 'El proceso de inicio de sesión de Codex se cerró antes de completar.';
        }
      }
    });
    state.rpc = client;

    try {
      const res = await client.request('account/login/start', { type: 'chatgpt' }, { timeoutMs: 30_000 });
      state.loginId = res?.loginId ?? null;
      state.url = res?.verificationUrl || res?.authUrl || null;
      state.userCode = res?.userCode || null;
      state.timer = setTimeout(() => {
        if (state.status === 'pending') {
          state.status = 'error';
          state.error = 'El inicio de sesión de Codex expiró (15 min).';
          client.close();
        }
      }, 15 * 60_000);
      state.timer.unref?.();
      return {
        status: 'pending',
        authUrl: state.url,
        userCode: state.userCode,
        profileId
      };
    } catch (err) {
      state.status = 'error';
      state.error = err.message;
      client.close();
      throw err;
    }
  }

  function pollLogin() {
    if (!activeLogin) return { status: 'idle', authUrl: null, userCode: null, error: null };
    return {
      status: activeLogin.status,
      authUrl: activeLogin.url,
      userCode: activeLogin.userCode,
      profileId: activeLogin.profileId,
      error: activeLogin.error
    };
  }

  function cancelLogin() {
    if (!activeLogin) return;
    clearTimeout(activeLogin.timer);
    activeLogin.status = 'cancelled';
    try { activeLogin.rpc?.close(); } catch {}
    activeLogin = null;
  }

  async function logout({ profileId = 'default' } = {}) {
    cancelLogin();
    const meta = readMeta();
    if (meta.profiles?.[profileId]) {
      delete meta.profiles[profileId];
      saveMeta(meta);
    }
    const home = profileHome(profileId);
    if (home) {
      try { rmSync(join(home, 'auth.json'), { force: true }); } catch {}
    }
    let client;
    try {
      const opened = await openRpc({ profileId });
      client = opened.client;
      await client.request('account/logout', {}, { timeoutMs: 15_000 });
      return { disconnected: true };
    } finally {
      client?.close();
    }
  }

  async function executeEditorial({
    prompt,
    systemInstructions,
    model = null,
    profileId = 'default',
    timeoutMs = 120_000,
    signal = null,
    images = []
  }) {
    const cwd = createIsolatedEditorialWorkdir();
    let threadId = null;
    let turnId = null;
    let client = null;
    let collectedText = '';
    let tokensUsed = { input: 0, output: 0, total: 0 };
    let resolveTurn;
    let rejectTurn;
    const turnDone = new Promise((res, rej) => { resolveTurn = res; rejectTurn = rej; });

    const onNotification = (method, params) => {
      if (!params || (params.threadId && threadId && params.threadId !== threadId)) return;
      if (method === 'turn/started' && params.turn?.id) turnId = params.turn.id;
      if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
        collectedText += params.delta;
      }
      if (method === 'item/completed' && params.item?.type === 'agentMessage' && typeof params.item.text === 'string') {
        if (!collectedText || params.item.text.length >= collectedText.length) {
          collectedText = params.item.text;
        }
      }
      if (method === 'thread/tokenUsage/updated' && params.tokenUsage?.total) {
        const t = params.tokenUsage.total;
        tokensUsed = {
          input: Number(t.inputTokens || 0),
          output: Number(t.outputTokens || 0),
          total: Number(t.totalTokens || (Number(t.inputTokens || 0) + Number(t.outputTokens || 0)))
        };
      }
      if (method === 'error' && !params.willRetry) {
        const msg = params.error?.message || 'Error en turno de Codex';
        const code = /usage limit|rate limit|quota|429/i.test(msg) ? 'QUOTA_EXHAUSTED' : 'AGENT_EXECUTION_FAILED';
        rejectTurn(Object.assign(new Error(msg), { code }));
      }
      if (method === 'turn/completed' && params.turn) {
        if (params.turn.status === 'completed') resolveTurn();
        else if (params.turn.status === 'interrupted') rejectTurn(Object.assign(new Error('Turno cancelado en Codex.'), { code: 'AGENT_CANCELLED' }));
        else {
          const msg = params.turn.error?.message || `Codex terminó con estado ${params.turn.status}`;
          const code = /usage limit|rate limit|quota|429/i.test(msg) ? 'QUOTA_EXHAUSTED' : 'AGENT_EXECUTION_FAILED';
          rejectTurn(Object.assign(new Error(msg), { code }));
        }
      }
    };

    const onExit = (err) => {
      rejectTurn(err || Object.assign(new Error('Codex se cerró antes de completar el turno.'), { code: 'AGENT_PROCESS_EXITED' }));
    };

    const timer = setTimeout(() => {
      if (client && threadId && turnId) {
        void client.request('turn/interrupt', { threadId, turnId }, { timeoutMs: 3000 }).catch(() => {});
      }
      rejectTurn(Object.assign(new Error('Codex excedió el tiempo límite editorial.'), { code: 'AGENT_TIMEOUT' }));
    }, timeoutMs);

    const onAbort = () => {
      if (client && threadId && turnId) {
        void client.request('turn/interrupt', { threadId, turnId }, { timeoutMs: 3000 }).catch(() => {});
      }
      rejectTurn(Object.assign(new Error('Ejecución de Codex cancelada.'), { code: 'AGENT_CANCELLED' }));
    };
    if (signal) {
      if (signal.aborted) { clearTimeout(timer); throw Object.assign(new Error('Cancelado'), { code: 'AGENT_CANCELLED' }); }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const startedAt = Date.now();
    try {
      const opened = await openRpc({ profileId, onNotification, onExit, cwd, signal });
      client = opened.client;

      const acct = await client.request('account/read', { refreshToken: false }, { timeoutMs: 15_000, signal });
      if (acct?.account?.type !== 'chatgpt') {
        throw Object.assign(new Error('Cuenta de ChatGPT no conectada en Codex.'), { code: 'AGENT_DISCONNECTED' });
      }

      const startRes = await client.request('thread/start', {
        ...(model ? { model } : {}),
        modelProvider: 'openai',
        cwd,
        approvalPolicy: 'never',
        sandbox: 'read-only',
        developerInstructions: systemInstructions || 'Responde únicamente con JSON válido. No ejecutes herramientas ni comandos.'
      }, { timeoutMs: 25_000, signal });
      threadId = startRes?.thread?.id;
      if (!threadId) throw Object.assign(new Error('Codex no devolvió thread.id'), { code: 'AGENT_INVALID_RESPONSE' });

      const validImages = Array.isArray(images)
        ? images.filter((img) => img && typeof img.data === 'string' && img.data.length > 0).slice(0, 6)
        : [];
      const textOnlyInput = [{ type: 'text', text: prompt, text_elements: [] }];
      const multimodalInput = validImages.length
        ? [
            ...textOnlyInput,
            ...validImages.map((img) => ({
              type: 'image',
              url: `data:${img.mime || 'image/jpeg'};base64,${img.data}`
            }))
          ]
        : textOnlyInput;

      let turnRes;
      try {
        turnRes = await client.request('turn/start', {
          threadId,
          input: multimodalInput,
          summary: 'concise'
        }, { timeoutMs: 25_000, signal });
      } catch (imgErr) {
        if (!validImages.length || signal?.aborted || imgErr?.code === 'AGENT_TIMEOUT') throw imgErr;
        turnRes = await client.request('turn/start', {
          threadId,
          input: textOnlyInput,
          summary: 'concise'
        }, { timeoutMs: 25_000, signal });
      }
      if (turnRes?.turn?.id) turnId = turnRes.turn.id;

      await turnDone;
      return {
        provider: 'gpt',
        model: model || startRes?.thread?.model || 'codex-default',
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
    provider: 'gpt',
    verify,
    startLogin,
    pollLogin,
    cancelLogin,
    logout,
    executeEditorial
  };
}
