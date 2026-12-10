// Official Gemini Local Agent Adapter — Google Antigravity CLI / ACP JSON-RPC stdio.
// Reuses existing Antigravity ACP binary even on C:, manages isolated GEMINI_HOME inside
// MR AUTOPOST CLOUD's own app data directory (NEVER reads/copies tokens from Sloth or browsers).
// Strips GEMINI_API_KEY / GOOGLE_API_KEY / Vertex env vars (zero paid API fallback).
// Denies ALL tool/file/terminal permission requests in editorial mode (NEVER yolo mode).

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { StdioJsonRpcClient } from './rpc-stdio.js';
import { agentAuthUrl } from '../../../web/src/agent-auth-links.js';
import { buildZeroCostEnv, createIsolatedEditorialWorkdir, detectLocalAgent } from './binary-detector.js';

const OAUTH_LINK_REGEX = /Open the following link to authenticate the ACP server:\s*(\S+)/i;

export function parseAntigravityResetMs(text) {
  const match = /reset in ([^.\n]+)/i.exec(String(text ?? ''));
  if (!match) return null;
  const units = { d: 86_400_000, h: 3_600_000, m: 60_000 };
  let total = 0;
  for (const [, count, unit] of match[1].matchAll(/(\d+)\s*(d|h|m)/gi)) {
    total += Number(count) * units[unit.toLowerCase()];
  }
  return total || null;
}

export function extractAntigravityModels(configOptions = []) {
  const modelOpt = (configOptions ?? []).find((o) => o?.category === 'model' || o?.id === 'model');
  if (!modelOpt) return [];
  const flat = (modelOpt.options ?? []).flatMap((x) => (Array.isArray(x?.options) ? x.options : [x]));
  return flat
    .filter((v) => typeof v?.value === 'string' && v.value)
    .map((v) => ({ id: v.value, label: v.name || v.value }));
}

export function createAntigravityLocalAdapter({
  projectRoot = process.cwd(),
  dataDir,
  env = process.env,
  spawnImpl = spawn,
  detectImpl = detectLocalAgent
} = {}) {
  const agyRoot = join(dataDir, 'antigravity');
  const metaFile = join(agyRoot, 'profiles-meta.json');
  let activeLogin = null; // { rpc, profileId, status, url, plan, error, tempDir, timer }

  function readMeta() {
    try {
      const parsed = JSON.parse(readFileSync(metaFile, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : { profiles: {} };
    } catch {
      return { profiles: {} };
    }
  }

  function saveMeta(meta) {
    mkdirSync(agyRoot, { recursive: true, mode: 0o700 });
    writeFileSync(metaFile, JSON.stringify(meta, null, 2), 'utf8');
  }

  function profileHome(profileId = 'default') {
    if (!/^[a-z0-9_-]{1,48}$/i.test(profileId)) throw Object.assign(new Error('INVALID_PROFILE_ID'), { code: 'INVALID_PROFILE_ID', status: 400 });
    const dir = join(agyRoot, 'homes', profileId);
    const settingsPath = join(dir, 'antigravity-acp', 'settings.json');
    if (!existsSync(settingsPath)) {
      mkdirSync(dirname(settingsPath), { recursive: true, mode: 0o700 });
      writeFileSync(settingsPath, JSON.stringify({ auth: { type: 'oauth-personal' } }, null, 2), 'utf8');
    }
    return dir;
  }

  function hasOfficialSessionFile(profileId = 'default') {
    // Only checks presence of Antigravity's own managed session marker; NEVER reads or copies token contents!
    return existsSync(join(agyRoot, 'homes', profileId, 'antigravity-acp', 'acp_token.json'));
  }

  async function openAcp({
    profileId = 'default',
    onNotification = () => {},
    onDiagnosticLine = () => {},
    onRawDiagnosticLine = () => {},
    onExit = () => {},
    initTimeoutMs = 180_000,
    signal = null
  } = {}) {
    const det = await detectImpl('gemini', { projectRoot, env });
    if(signal?.aborted)throw Object.assign(new Error('Inicio de Gemini cancelado.'),{code:'AGENT_CANCELLED'});
    if (!det.installed || !det.binaryPath) {
      throw Object.assign(new Error('Google Antigravity ACP no está instalado.'), { code: 'AGENT_NOT_INSTALLED', status: 409 });
    }
    const home = profileHome(profileId);
    const tempDir = join(tmpdir(), `mr-agy-${randomBytes(4).toString('hex')}`);
    mkdirSync(tempDir, { recursive: true });
    const harnessPath = det.harnessPath || join(dirname(det.binaryPath), process.platform === 'win32' ? 'localharness_external.exe' : 'localharness_external');
    const acpEnv = buildZeroCostEnv(env, {
      GEMINI_HOME: home,
      AGY_ACP_FORCE_FILE_STORAGE: '1',
      PYTHONUNBUFFERED: '1',
      ANTIGRAVITY_HARNESS_PATH: harnessPath,
      ...(process.platform === 'win32' ? { TEMP: tempDir, TMP: tempDir } : { TMPDIR: tempDir })
    });

    const cleanupTemp = () => {
      setTimeout(() => {
        try { rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
      }, 1500).unref?.();
    };

    const client = new StdioJsonRpcClient({
      name: 'Antigravity',
      command: det.binaryPath,
      args: process.platform === 'linux' ? ['--uid='] : [],
      cwd: createIsolatedEditorialWorkdir(),
      env: acpEnv,
      jsonrpcVersion: '2.0',
      onNotification,
      onDiagnosticLine,
      onRawDiagnosticLine,
      onServerRequest: (method) => {
        // Strict security: NEVER allow file access, terminal, or yolo permissions!
        if (method === 'session/request_permission') {
          return { outcome: { outcome: 'cancelled' } };
        }
        if (/ask_user_question|exit_plan_mode/i.test(method)) {
          return { outcome: 'cancelled' };
        }
        throw new Error('Permisos de sistema deshabilitados en modo editorial de MR AUTOPOST CLOUD.');
      },
      onExit: (err) => {
        cleanupTemp();
        onExit(err);
      },
      spawnImpl
    });

    try { await client.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'mr-autopost-cloud', version: '1.0.0' }
    }, { timeoutMs: initTimeoutMs, signal });
    if(signal?.aborted)throw Object.assign(new Error('Inicio de Gemini cancelado.'),{code:'AGENT_CANCELLED'});
    return { client, det, cleanupTemp };
    } catch(err) { client.close(); throw err; }
  }

  async function verify({ profileId = 'default', liveCheck = true } = {}) {
    const det = await detectImpl('gemini', { projectRoot, env });
    if (!det.installed || !det.binaryPath) {
      return {
        provider: 'gemini',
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
        lastError: { code: 'AGENT_NOT_INSTALLED', message: 'Google Antigravity ACP no detectado. Usa Instalar o 01_INSTALAR.bat.' }
      };
    }

    const meta = readMeta();
    const profMeta = meta.profiles?.[profileId] ?? {};
    if (!hasOfficialSessionFile(profileId)) {
      return {
        provider: 'gemini',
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
        lastError: { code: 'AGENT_DISCONNECTED', message: 'Inicia sesión con tu cuenta de Google en Antigravity ACP.' }
      };
    }

    if (!liveCheck) {
      const exhausted = Boolean(profMeta.quotaResetAt && Date.parse(profMeta.quotaResetAt) > Date.now());
      return {
        provider: 'gemini',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: true,
        state: exhausted ? 'QUOTA_EXHAUSTED' : 'ON',
        account: profMeta.account || 'Cuenta Google (Antigravity)',
        plan: profMeta.plan || 'Google Antigravity',
        models: profMeta.models ?? [],
        quota: {
          windows: [],
          exhausted,
          nextResetAt: exhausted ? profMeta.quotaResetAt : null,
          note: profMeta.plan ? `Plan detectado: ${profMeta.plan}` : 'Cuota administrada por tu cuenta de Google.'
        },
        lastError: exhausted ? { code: 'QUOTA_EXHAUSTED', message: `Cuota de Antigravity agotada hasta ${profMeta.quotaResetAt}.` } : null
      };
    }

    let client;
    try {
      const opened = await openAcp({ profileId, initTimeoutMs: 120_000 });
      client = opened.client;
      const authRes = await client.request('authenticate', { methodId: 'oauth-personal' }, { timeoutMs: 45_000 });
      const tier = authRes?._meta?.antigravity?.tier;
      const plan = tier?.name || (tier?.id === 'free-tier' ? 'Antigravity Starter (gratis)' : tier?.id) || profMeta.plan || 'Google Antigravity';
      const sessionRes = await client.request('session/new', {
        cwd: createIsolatedEditorialWorkdir(),
        mcpServers: []
      }, { timeoutMs: 60_000 });
      const models = extractAntigravityModels(sessionRes?.configOptions);

      meta.profiles[profileId] = {
        ...profMeta,
        account: authRes?._meta?.antigravity?.email || profMeta.account || 'Cuenta Google verificada',
        plan,
        models: models.length ? models : (profMeta.models ?? []),
        verifiedAt: new Date().toISOString()
      };
      saveMeta(meta);

      const exhausted = Boolean(meta.profiles[profileId].quotaResetAt && Date.parse(meta.profiles[profileId].quotaResetAt) > Date.now());
      return {
        provider: 'gemini',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: true,
        state: exhausted ? 'QUOTA_EXHAUSTED' : 'ON',
        account: meta.profiles[profileId].account,
        plan,
        models: meta.profiles[profileId].models,
        quota: {
          windows: [],
          exhausted,
          nextResetAt: exhausted ? meta.profiles[profileId].quotaResetAt : null,
          note: `Cuota autorizada por tu plan ${plan}.`
        },
        lastError: exhausted ? { code: 'QUOTA_EXHAUSTED', message: `Cuota de Antigravity agotada hasta ${meta.profiles[profileId].quotaResetAt}.` } : null
      };
    } catch (err) {
      return {
        provider: 'gemini',
        installed: true,
        version: det.version,
        binaryPath: det.binaryPath,
        binarySource: det.source,
        authenticated: false,
        state: 'ERROR',
        account: profMeta.account || null,
        plan: profMeta.plan || null,
        models: profMeta.models ?? [],
        quota: null,
        lastError: { code: err.code || 'AGENT_VERIFY_FAILED', message: err.message || 'No se pudo verificar sesión en Google Antigravity ACP.' }
      };
    } finally {
      client?.close();
    }
  }

  async function startLogin({ profileId = 'default' } = {}) {
    if (activeLogin && activeLogin.status === 'pending') {
      return { status: 'pending', authUrl: activeLogin.url, profileId: activeLogin.profileId };
    }
    cancelLogin();
    const state = { rpc: null, profileId, status: 'pending', url: null, plan: null, error: null, timer: null };
    activeLogin = state;

    // Run official ACP authenticate flow in background; captures OAuth URL from stdout/stderr.
    void (async () => {
      let client;
      try {
        const opened = await openAcp({
          profileId,
          initTimeoutMs: 180_000,
          onRawDiagnosticLine: (line) => {
            const m = OAUTH_LINK_REGEX.exec(line);
            const url = m ? agentAuthUrl('gemini', m[1]) : null;
            if (url && !state.url) state.url = url;
          }
        });
        client = opened.client;
        if (state.status !== 'pending') { client.close(); return; }
        state.rpc = client;
        const authRes = await client.request('authenticate', { methodId: 'oauth-personal' }, { timeoutMs: 300_000 });
        const tier = authRes?._meta?.antigravity?.tier;
        const plan = tier?.name || (tier?.id === 'free-tier' ? 'Antigravity Starter (gratis)' : tier?.id) || 'Google Antigravity';
        const sessionRes = await client.request('session/new', {
          cwd: createIsolatedEditorialWorkdir(),
          mcpServers: []
        }, { timeoutMs: 60_000 });
        const models = extractAntigravityModels(sessionRes?.configOptions);

        const meta = readMeta();
        meta.profiles[profileId] = {
          account: authRes?._meta?.antigravity?.email || 'Cuenta Google verificada',
          plan,
          models,
          verifiedAt: new Date().toISOString()
        };
        saveMeta(meta);
        if (state.status === 'pending') state.status = 'completed';
      } catch (err) {
        if (state.status === 'pending') {
          state.status = 'error';
          state.error = err.message || 'No se completó el inicio de sesión en Google Antigravity.';
        }
      } finally {
        clearTimeout(state.timer);
        client?.close();
      }
    })();

    state.timer = setTimeout(() => {
      if (state.status === 'pending') {
        state.status = 'error';
        state.error = 'Tiempo de autorización de Google Antigravity expirado (10 min).';
        try { state.rpc?.close(); } catch {}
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
    try { activeLogin.rpc?.close(); } catch {}
    activeLogin = null;
  }

  async function logout({ profileId = 'default' } = {}) {
    cancelLogin();
    const tokenPath = join(agyRoot, 'homes', profileId, 'antigravity-acp', 'acp_token.json');
    try { rmSync(tokenPath, { force: true }); } catch {}
    const meta = readMeta();
    if (meta.profiles?.[profileId]) {
      delete meta.profiles[profileId];
      saveMeta(meta);
    }
    return { disconnected: true };
  }

  async function executeEditorial({
    prompt,
    systemInstructions,
    model = null,
    profileId = 'default',
    timeoutMs = 120_000,
    signal = null,
    images = [],
    audio = null
  }) {
    if (!hasOfficialSessionFile(profileId)) {
      throw Object.assign(new Error('Google Antigravity no tiene sesión iniciada.'), { code: 'AGENT_DISCONNECTED' });
    }
    let client = null;
    let sessionId = null;
    let collectedText = '';
    const startedAt = Date.now();

    const onNotification = (method, params) => {
      if (method !== 'session/update') return;
      if (params?.sessionId && sessionId && params.sessionId !== sessionId) return;
      const u = params?.update;
      if (u?.sessionUpdate === 'agent_message_chunk' && u?.content?.type === 'text' && typeof u.content.text === 'string') {
        collectedText += u.content.text;
      }
    };

    const onAbort = () => {
      if (client && sessionId) {
        try { client.notify('session/cancel', { sessionId }); } catch {}
      }
      client?.close();
    };
    if (signal) {
      if (signal.aborted) throw Object.assign(new Error('Cancelado'), { code: 'AGENT_CANCELLED' });
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const opened = await openAcp({ profileId, onNotification, initTimeoutMs: Math.min(timeoutMs, 90_000), signal });
      client = opened.client;
      if(signal?.aborted)throw Object.assign(new Error('Gemini cancelado.'),{code:'AGENT_CANCELLED'});
      await client.request('authenticate', { methodId: 'oauth-personal' }, { timeoutMs: Math.min(timeoutMs, 45_000), signal });
      const sess = await client.request('session/new', {
        cwd: createIsolatedEditorialWorkdir(),
        mcpServers: []
      }, { timeoutMs: 45_000, signal });
      sessionId = sess?.sessionId;
      if (!sessionId) throw Object.assign(new Error('Antigravity ACP no devolvió sessionId.'), { code: 'AGENT_INVALID_RESPONSE' });

      if (model) {
        const modelOpt = (sess?.configOptions ?? []).find((o) => o?.category === 'model' || o?.id === 'model');
        if (modelOpt) {
          await client.request('session/set_config_option', { sessionId, configId: modelOpt.id, value: model }, { timeoutMs: 15_000, signal }).catch(() => {});
        } else {
          await client.request('session/set_model', { sessionId, modelId: model }, { timeoutMs: 15_000, signal }).catch(() => {});
        }
      }

      const fullPrompt = systemInstructions ? `${systemInstructions}\n\n${prompt}` : prompt;
      const validImages = Array.isArray(images)
        ? images.filter((img) => img && typeof img.data === 'string' && img.data.length > 0).slice(0, 6)
        : [];
      const promptBlocks = [{ type: 'text', text: fullPrompt }];
      for (const img of validImages) {
        promptBlocks.push({ type: 'image', data: img.data, mimeType: img.mime || 'image/jpeg' });
      }
      if (audio && typeof audio.data === 'string' && audio.data.length > 0) {
        promptBlocks.push({ type: 'audio', data: audio.data, mimeType: audio.mime || 'audio/wav' });
      }
      try {
        await client.request('session/prompt', {
          sessionId,
          prompt: promptBlocks
        }, { timeoutMs, signal });
      } catch (mmErr) {
        if (promptBlocks.length === 1 || signal?.aborted || mmErr?.code === 'AGENT_TIMEOUT') throw mmErr;
        collectedText = '';
        await client.request('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text: fullPrompt }]
        }, { timeoutMs, signal });
      }

      const clean = collectedText.trim();
      if (/^Usage Limit Reached\b/i.test(clean)) {
        const resetMs = parseAntigravityResetMs(clean);
        const resetAt = resetMs ? new Date(Date.now() + resetMs).toISOString() : null;
        const meta = readMeta();
        meta.profiles[profileId] = { ...(meta.profiles[profileId] ?? {}), quotaResetAt: resetAt };
        saveMeta(meta);
        throw Object.assign(new Error(`Cuota de Google Antigravity agotada.${resetAt ? ` Reinicia: ${resetAt}` : ''}`), { code: 'QUOTA_EXHAUSTED' });
      }

      return {
        provider: 'gemini',
        model: model || 'gemini-antigravity',
        text: clean,
        tokensUsed: { input: 0, output: 0, total: 0 },
        latencyMs: Date.now() - startedAt
      };
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
      client?.close();
    }
  }

  return {
    provider: 'gemini',
    verify,
    startLogin,
    pollLogin,
    cancelLogin,
    logout,
    executeEditorial
  };
}
