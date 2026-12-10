// Centralized Local AI Agent Manager — MR AUTOPOST CLOUD
// Coordinates all four official local AI adapters (GPT/Codex, Claude Code, Gemini/Antigravity, Muse Code).
// Guarantees:
// - NEVER marks ON based solely on binary installation or opening a webpage.
// - NEVER falls back to paid API keys or enables automatic billing.
// - NEVER executes inference without explicit owner approval (confirmed === true).
// - Persists ONLY non-secret metadata (active profile, selected model, usage ledger, last verification).

import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync } from 'node:fs';
import { AGENT_OFFICIAL_METADATA, SUPPORTED_LOCAL_AGENTS, checkOfficialAgentUpdate, detectLocalAgent, installLocalAgent, isIsolatedInstall } from './binary-detector.js';
import { createCodexLocalAdapter } from './codex-adapter.js';
import { createClaudeLocalAdapter } from './claude-adapter.js';
import { createAntigravityLocalAdapter } from './antigravity-adapter.js';
import { createMuseWebAdapter } from './muse-web-adapter.js';

const STATE_VAULT_KEY = 'local-agents:state:v1';
const fail = (code, message, status = 400) => Object.assign(new Error(message || code), { code, status });

function defaultDataDir(projectRoot = process.cwd(), env = process.env) {
  if (env?.MR_AGENTS_DATA_DIR) {
    const dir = resolve(env.MR_AGENTS_DATA_DIR);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }
  if (isIsolatedInstall(projectRoot, env) || env?.MR_DATA_ROOT) {
    const base = env?.MR_DATA_ROOT ? resolve(env.MR_DATA_ROOT) : join(projectRoot, '.runtime');
    const dir = join(base, 'local-agents');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }
  const base = env.LOCALAPPDATA || env.XDG_DATA_HOME || tmpdir();
  const dir = join(base, 'MR AUTOPOST CLOUD', 'local-agents');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function emptyUsage() {
  return {
    calls: 0,
    turns: 0,
    failedTurns: 0,
    tokensInput: 0,
    tokensOutput: 0,
    tokensTotal: 0,
    errors: 0,
    activeDays: [],
    lastUsedAt: null,
    avgLatencyMs: null
  };
}

function isoDay(ts) {
  return new Date(ts).toISOString().slice(0, 10);
}

export function createLocalAgentManager({
  projectRoot = process.cwd(),
  dataDir = null,
  strictSessionIsolation = null,
  vault = null,
  env = process.env,
  adapters = null,
  chatgptOAuth = null,
  installImpl = installLocalAgent,
  detectImpl = detectLocalAgent,
  updateCheckImpl = checkOfficialAgentUpdate,
  now = Date.now
} = {}) {
  const isolated = strictSessionIsolation ?? isIsolatedInstall(projectRoot, env);
  const resolvedDataDir = dataDir || defaultDataDir(projectRoot, env);
  const resolvedAdapters = adapters || {
    gpt: createCodexLocalAdapter({ projectRoot, dataDir: resolvedDataDir, env, chatgptOAuth, detectImpl, strictSessionIsolation: isolated }),
    claude: createClaudeLocalAdapter({ projectRoot, dataDir: resolvedDataDir, env, detectImpl, strictSessionIsolation: isolated }),
    gemini: createAntigravityLocalAdapter({ projectRoot, dataDir: resolvedDataDir, env, detectImpl, strictSessionIsolation: isolated }),
    muse: createMuseWebAdapter({ projectRoot, env, vault, now, strictSessionIsolation: isolated })
  };

  const persisted = loadPersisted();
  const runtimeSnapshots = new Map();
  const inFlight = new Map();

  function loadPersisted() {
    const raw = vault?.get?.(STATE_VAULT_KEY);
    if (raw && typeof raw === 'object' && raw.providers) return raw;
    return {
      providers: Object.fromEntries(SUPPORTED_LOCAL_AGENTS.map((id) => [id, {
        activeProfile: 'default',
        profiles: ['default'],
        authMode: 'subscription',
        selectedModel: null,
        updateInfo: null,
        usage: emptyUsage(),
        lastVerifiedAt: null,
        lastVerifiedSnapshot: null
      }]))
    };
  }

  function savePersisted() {
    if (!vault?.set) return;
    // Strict Zero-Secret persistence: only non-secret state, model preferences, and counters.
    vault.set(STATE_VAULT_KEY, persisted);
  }

  function ensureProvider(provider) {
    if (!SUPPORTED_LOCAL_AGENTS.includes(provider)) {
      throw fail('AGENT_PROVIDER_UNKNOWN', `Proveedor de agente no soportado: ${provider}`, 400);
    }
    if (!persisted.providers[provider]) {
      persisted.providers[provider] = {
        activeProfile: 'default',
        profiles: ['default'],
        authMode: 'subscription',
        selectedModel: null,
        updateInfo: null,
        usage: emptyUsage(),
        lastVerifiedAt: null,
        lastVerifiedSnapshot: null
      };
    }
    return persisted.providers[provider];
  }

  function setMuseConnectorStatusProvider(fn) {
    if (typeof resolvedAdapters.muse?.setMcpStatusProvider === 'function') {
      resolvedAdapters.muse.setMcpStatusProvider(fn);
    }
  }

  function buildPublicRecord(provider) {
    const pState = ensureProvider(provider);
    const meta = AGENT_OFFICIAL_METADATA[provider];
    const adapter = resolvedAdapters[provider];
    const cachedSnap = runtimeSnapshots.get(provider) ?? pState.lastVerifiedSnapshot ?? null;
    const snap = provider === 'muse' && typeof adapter?.resolveLiveSnapshot === 'function'
      ? adapter.resolveLiveSnapshot(cachedSnap)
      : cachedSnap;
    const loginPoll = adapter?.pollLogin ? adapter.pollLogin() : { status: 'idle' };

    const isConnecting = loginPoll?.status === 'pending';
    const installed = Boolean(snap?.installed);
    const authenticated = Boolean(snap?.authenticated);
    const eligible = provider === 'muse' ? Boolean(snap?.eligible) : true;
    const quotaExhausted = Boolean(snap?.quota?.exhausted);

    // STRICT: NEVER show ON unless installed + authenticated + eligible + verified + quota not exhausted!
    let status = 'OFF';
    if (isConnecting) status = 'CONNECTING';
    else if (!snap) status = 'OFF';
    else if (!installed) status = 'NOT_INSTALLED';
    else if (snap.state === 'ERROR') status = 'ERROR';
    else if (quotaExhausted) status = 'QUOTA_EXHAUSTED';
    else if (authenticated && eligible) status = 'ON';
    else status = 'OFF';

    const availableModels = Array.isArray(snap?.models) ? snap.models : [];
    const selectedModel = pState.selectedModel && availableModels.some((m) => m.id === pState.selectedModel)
      ? pState.selectedModel
      : (pState.selectedModel || availableModels[0]?.id || null);

    return {
      provider,
      displayName: meta.displayName,
      engineName: meta.engineName,
      protocol: meta.protocol,
      installSource: meta.installSource,
      docsUrl: meta.docsUrl,
      portalUrl: snap?.portalUrl ?? meta.portalUrl ?? null,
      workspaceUrl: snap?.workspaceUrl ?? null,
      workspaceIsolationNotice: snap?.workspaceIsolationNotice ?? null,
      termsUrl: meta.termsUrl ?? snap?.termsUrl ?? null,
      accountUrl: meta.accountUrl ?? null,
      executionMode: snap?.executionMode ?? (adapter?.executionMode || 'cli_local'),
      planDistinction: snap?.planDistinction ?? null,
      providerRestriction: snap?.providerRestriction ?? null,
      installed,
      version: snap?.version ?? null,
      latestVersion: pState.updateInfo?.latestVersion ?? null,
      updateAvailable: Boolean(pState.updateInfo?.updateAvailable),
      binaryPath: snap?.binaryPath ?? null,
      binarySource: snap?.binarySource ?? null,
      runtimeDir: snap?.runtimeDir ?? null,
      browserName: snap?.browserName ?? null,
      browserPath: snap?.browserPath ?? null,
      portalReachable: snap?.portalReachable ?? null,
      authMode: pState.authMode || 'subscription',
      authenticated,
      eligible,
      verified: Boolean(snap && pState.lastVerifiedAt),
      status,
      power: status === 'ON' ? 'ON' : 'OFF',
      ledColor: status === 'ON' ? 'green' : status === 'CONNECTING' ? 'blue' : status === 'QUOTA_EXHAUSTED' ? 'amber' : status === 'ERROR' ? 'red' : 'gray',
      account: snap?.account ?? null,
      accountDetails: snap?.accountDetails ?? null,
      plan: snap?.plan ?? null,
      selectedModel,
      availableModels,
      quota: snap?.quota ?? null,
      promotionalBalance: snap?.promotionalBalance ?? null,
      connectedAt: snap?.connectedAt ?? null,
      sessionExpiresAt: snap?.sessionExpiresAt ?? null,
      sessionExpired: Boolean(snap?.sessionExpired),
      mcpPersistentReady: Boolean(snap?.mcpPersistentReady),
      assistedWebSession: snap?.assistedWebSession ?? null,
      mcpConnectorAuth: snap?.mcpConnectorAuth ?? null,
      siwc: snap?.siwc ?? null,
      usage: {
        ...emptyUsage(),
        ...pState.usage,
        turns: Number(pState.usage?.turns ?? pState.usage?.calls ?? 0),
        failedTurns: Number(pState.usage?.failedTurns ?? pState.usage?.errors ?? 0),
        activeDays: Array.isArray(pState.usage?.activeDays) ? pState.usage.activeDays : [],
        activeDaysCount: Array.isArray(pState.usage?.activeDays) ? pState.usage.activeDays.length : 0
      },
      activeProfile: pState.activeProfile,
      profiles: [...pState.profiles],
      login: loginPoll,
      lastVerifiedAt: pState.lastVerifiedAt,
      lastError: loginPoll?.status === 'error' && !authenticated ? { code: 'LOGIN_FAILED', message: loginPoll.error } : snap?.lastError ?? null,
      zeroCostEnforced: true,
      noPaidApiFallback: true
    };
  }

  function getStatus() {
    const agents = Object.fromEntries(SUPPORTED_LOCAL_AGENTS.map((id) => [id, buildPublicRecord(id)]));
    const list = SUPPORTED_LOCAL_AGENTS.map((id) => agents[id]);
    const readyProviders = list.filter((a) => a.status === 'ON').map((a) => a.provider);
    const missingProviders = SUPPORTED_LOCAL_AGENTS.filter((id) => !readyProviders.includes(id));
    return {
      agents,
      list,
      allFourReady: missingProviders.length === 0,
      readyCount: readyProviders.length,
      totalCount: SUPPORTED_LOCAL_AGENTS.length,
      readyProviders,
      missingProviders,
      mandatoryModeDefault: 'four_agents',
      zeroCostEnforced: true,
      checkedAt: new Date(now()).toISOString()
    };
  }

  async function verify(provider, { liveCheck = true } = {}) {
    if (resolvedAdapters[provider]?.pollLogin?.()?.status === 'pending') return buildPublicRecord(provider);
    const pState = ensureProvider(provider);
    const key = `verify:${provider}`;
    if (inFlight.has(key)) return inFlight.get(key);
    const run = (async () => {
      const adapter = resolvedAdapters[provider];
      const snap = await adapter.verify({ profileId: pState.activeProfile, liveCheck });
      runtimeSnapshots.set(provider, snap);
      pState.lastVerifiedAt = new Date(now()).toISOString();
      pState.lastVerifiedSnapshot = snap;
      if (!pState.selectedModel && snap?.models?.length) {
        pState.selectedModel = snap.models[0].id;
      }
      savePersisted();
      return buildPublicRecord(provider);
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, run);
    return run;
  }

  async function verifyAll({ liveCheck = true } = {}) {
    await Promise.all(SUPPORTED_LOCAL_AGENTS.map((id) => verify(id, { liveCheck }).catch(() => null)));
    return getStatus();
  }

  async function install(provider, { confirmed = false } = {}) {
    ensureProvider(provider);
    if (confirmed !== true) {
      throw fail('AGENT_INSTALL_APPROVAL_REQUIRED', 'Debes autorizar explícitamente la instalación del agente oficial.', 400);
    }
    const result = await installImpl(provider, { confirmed: true, projectRoot, env });
    const verified = await verify(provider, { liveCheck: false });
    return { installResult: result, agent: verified };
  }

  async function startLogin(provider, { profileId = null, switchAccount = false } = {}) {
    const pState = ensureProvider(provider);
    let targetProfile = profileId || pState.activeProfile;
    if (switchAccount) {
      if (provider === 'muse') {
        // Muse AI Web clears local session metadata and opens https://muse.ai/ for account switch.
        await resolvedAdapters.muse.logout().catch(() => {});
        targetProfile = 'default';
      } else {
        targetProfile = `acct-${Date.now().toString(36)}`;
        if (!pState.profiles.includes(targetProfile)) pState.profiles.push(targetProfile);
        pState.activeProfile = targetProfile;
        savePersisted();
      }
    } else if (profileId) {
      if (!pState.profiles.includes(profileId)) pState.profiles.push(profileId);
      pState.activeProfile = profileId;
      savePersisted();
    }
    const login = await resolvedAdapters[provider].startLogin({ profileId: targetProfile, switchAccount: Boolean(switchAccount) });
    return { login, agent: buildPublicRecord(provider) };
  }

  async function pollLogin(provider) {
    ensureProvider(provider);
    const login = resolvedAdapters[provider].pollLogin();
    if (login?.status === 'completed') {
      const agent = await verify(provider, { liveCheck: true });
      return { login, agent };
    }
    return { login, agent: buildPublicRecord(provider) };
  }

  function cancelLogin(provider) {
    ensureProvider(provider);
    resolvedAdapters[provider].cancelLogin?.();
    return { agent: buildPublicRecord(provider) };
  }

  async function confirmSession(provider, payload = {}) {
    const pState = ensureProvider(provider);
    const adapter = resolvedAdapters[provider];
    if (typeof adapter?.confirmSession !== 'function') {
      throw fail('SESSION_CONFIRM_UNSUPPORTED', `El proveedor ${provider} no utiliza confirmación de sesión web asistida.`, 400);
    }
    const snap = await adapter.confirmSession(payload);
    runtimeSnapshots.set(provider, snap);
    pState.lastVerifiedAt = new Date(now()).toISOString();
    pState.lastVerifiedSnapshot = snap;
    if (snap?.models?.length) {
      pState.selectedModel = snap.models[0].id;
    }
    savePersisted();
    return { agent: buildPublicRecord(provider) };
  }

  function setWorkspaceUrl(provider, workspaceUrl) {
    const pState = ensureProvider(provider);
    const adapter = resolvedAdapters[provider];
    if (typeof adapter?.setWorkspaceUrl !== 'function') {
      throw fail('WORKSPACE_URL_UNSUPPORTED', `El proveedor ${provider} no admite configuración de espacio de trabajo.`, 400);
    }
    const snap = adapter.setWorkspaceUrl(workspaceUrl);
    runtimeSnapshots.set(provider, snap);
    pState.lastVerifiedSnapshot = snap;
    savePersisted();
    return { agent: buildPublicRecord(provider) };
  }

  function createAssistedHandoff(provider, payload = {}) {
    ensureProvider(provider);
    if (payload?.confirmed !== true) {
      throw fail('AGENT_INFERENCE_APPROVAL_REQUIRED', 'Se requiere aprobación explícita del propietario para generar una solicitud asistida.', 400);
    }
    const adapter = resolvedAdapters[provider];
    if (typeof adapter?.createAssistedHandoff !== 'function') {
      throw fail('ASSISTED_HANDOFF_UNSUPPORTED', `El proveedor ${provider} no usa intercambio asistido.`, 400);
    }
    const handoff = adapter.createAssistedHandoff(payload);
    return { handoff, agent: buildPublicRecord(provider) };
  }

  function recordSuccessUsage(pState, result, startedAt) {
    const latencyMs = Number.isFinite(result.latencyMs) ? result.latencyMs : (now() - startedAt);
    const u = pState.usage;
    const prevCalls = u.calls;
    u.calls += 1;
    u.turns = (u.turns ?? prevCalls) + 1;
    u.tokensInput += Number(result.tokensUsed?.input || 0);
    u.tokensOutput += Number(result.tokensUsed?.output || 0);
    u.tokensTotal += Number(result.tokensUsed?.total || 0);
    const day = isoDay(now());
    u.activeDays = Array.isArray(u.activeDays) ? u.activeDays : [];
    if (!u.activeDays.includes(day)) u.activeDays = [...u.activeDays.slice(-90), day];
    u.lastUsedAt = new Date(now()).toISOString();
    u.avgLatencyMs = prevCalls === 0 ? latencyMs : Math.round(((u.avgLatencyMs || 0) * prevCalls + latencyMs) / u.calls);
    savePersisted();
    return latencyMs;
  }

  function submitAssistedResponse(provider, { confirmed = false, handoffId, responseText } = {}) {
    const pState = ensureProvider(provider);
    if (confirmed !== true) {
      throw fail('AGENT_INFERENCE_APPROVAL_REQUIRED', 'Se requiere aprobación explícita del propietario para registrar la respuesta asistida.', 400);
    }
    const adapter = resolvedAdapters[provider];
    if (typeof adapter?.submitAssistedResponse !== 'function') {
      throw fail('ASSISTED_HANDOFF_UNSUPPORTED', `El proveedor ${provider} no usa intercambio asistido.`, 400);
    }
    const startedAt = now();
    const result = adapter.submitAssistedResponse({ handoffId, responseText });
    const latencyMs = recordSuccessUsage(pState, result, startedAt);
    return {
      result: {
        provider,
        model: result.model || 'muse-web-assisted',
        text: result.text,
        tokensUsed: result.tokensUsed || { input: 0, output: 0, total: 0 },
        latencyMs,
        executionMode: 'assisted_web'
      },
      agent: buildPublicRecord(provider)
    };
  }

  async function selectProfile(provider, profileId) {
    const pState = ensureProvider(provider);
    if (!pState.profiles.includes(profileId)) {
      throw fail('PROFILE_NOT_FOUND', `Perfil ${profileId} no registrado para ${provider}.`, 404);
    }
    pState.activeProfile = profileId;
    savePersisted();
    return verify(provider, { liveCheck: true });
  }

  function setAuthMode(provider, mode) {
    const pState = ensureProvider(provider);
    if (mode !== 'subscription' && mode !== 'api_key') {
      throw fail('INVALID_AUTH_MODE', 'Modo de autenticación inválido (usa subscription o api_key).', 400);
    }
    pState.authMode = mode;
    savePersisted();
    return buildPublicRecord(provider);
  }

  async function checkUpdates(provider = null) {
    const targets = provider ? [provider] : SUPPORTED_LOCAL_AGENTS;
    for (const id of targets) {
      const pState = ensureProvider(id);
      const snap = runtimeSnapshots.get(id) ?? pState.lastVerifiedSnapshot;
      pState.updateInfo = await updateCheckImpl(id, { currentVersion: snap?.version ?? null });
    }
    savePersisted();
    return getStatus();
  }

  function selectModel(provider, modelId) {
    const pState = ensureProvider(provider);
    if (typeof modelId !== 'string' || !modelId.trim() || modelId.length > 160) {
      throw fail('INVALID_MODEL_ID', 'Identificador de modelo inválido.', 400);
    }
    const snap = runtimeSnapshots.get(provider) ?? pState.lastVerifiedSnapshot;
    const models = snap?.models ?? [];
    if (models.length > 0 && !models.some((m) => m.id === modelId.trim())) {
      throw fail('MODEL_NOT_AVAILABLE', `El modelo ${modelId} no figura en los modelos disponibles de ${provider}.`, 400);
    }
    pState.selectedModel = modelId.trim();
    savePersisted();
    return buildPublicRecord(provider);
  }

  async function disconnect(provider) {
    const pState = ensureProvider(provider);
    await resolvedAdapters[provider].logout({ profileId: pState.activeProfile });
    const prev = runtimeSnapshots.get(provider) ?? pState.lastVerifiedSnapshot;
    const nextSnap = {
      ...(prev ?? {}),
      provider,
      installed: Boolean(prev?.installed),
      authenticated: false,
      eligible: false,
      state: prev?.installed ? 'OFF' : 'NOT_INSTALLED',
      account: null,
      plan: null,
      quota: null,
      lastError: { code: 'AGENT_DISCONNECTED', message: 'Sesión desconectada por el propietario.' }
    };
    runtimeSnapshots.set(provider, nextSnap);
    pState.lastVerifiedSnapshot = nextSnap;
    pState.lastVerifiedAt = new Date(now()).toISOString();
    savePersisted();
    return buildPublicRecord(provider);
  }

  async function executeProvider(provider, {
    confirmed = false,
    prompt,
    systemInstructions = '',
    model = null,
    timeoutMs = 120_000,
    signal = null,
    assistedResponse = null,
    handoffId = null,
    pieceLabel = 'Pieza editorial',
    networks = [],
    images = [],
    audio = null
  } = {}) {
    if (confirmed !== true) {
      throw fail('AGENT_INFERENCE_APPROVAL_REQUIRED', 'No se permite ejecutar inferencia sin aprobación explícita del propietario.', 400);
    }
    const pState = ensureProvider(provider);
    const current = buildPublicRecord(provider);
    if (!current.installed) {
      throw fail('AGENT_NOT_INSTALLED', `${current.displayName} no está instalado.`, 409);
    }
    if (!current.authenticated || !current.eligible) {
      throw fail('AGENT_DISCONNECTED', current.lastError?.message || `${current.displayName} no tiene sesión autorizada.`, 409);
    }
    if (current.status === 'QUOTA_EXHAUSTED') {
      throw fail('QUOTA_EXHAUSTED', current.lastError?.message || `Cuota agotada para ${current.displayName}.`, 429);
    }

    const chosenModel = model || current.selectedModel || null;
    const adapter = resolvedAdapters[provider];
    const startedAt = now();

    try {
      const result = await adapter.executeEditorial({
        prompt,
        systemInstructions,
        model: chosenModel,
        profileId: pState.activeProfile,
        timeoutMs,
        signal,
        assistedResponse,
        handoffId,
        pieceLabel,
        networks,
        images,
        audio
      });
      const latencyMs = recordSuccessUsage(pState, result, startedAt);
      return {
        provider,
        model: result.model || chosenModel || 'default',
        text: result.text,
        tokensUsed: result.tokensUsed || { input: 0, output: 0, total: 0 },
        latencyMs,
        ...(result.executionMode ? { executionMode: result.executionMode } : {})
      };
    } catch (err) {
      if (err?.code === 'MUSE_ASSISTED_RESPONSE_REQUIRED') {
        throw err;
      }
      pState.usage.errors += 1;
      pState.usage.failedTurns = (pState.usage.failedTurns ?? 0) + 1;
      if (err?.code === 'QUOTA_EXHAUSTED') {
        const prev = runtimeSnapshots.get(provider) ?? pState.lastVerifiedSnapshot ?? {};
        const nextSnap = {
          ...prev,
          state: 'QUOTA_EXHAUSTED',
          quota: { ...(prev.quota ?? {}), exhausted: true },
          lastError: { code: 'QUOTA_EXHAUSTED', message: err.message }
        };
        runtimeSnapshots.set(provider, nextSnap);
        pState.lastVerifiedSnapshot = nextSnap;
      } else if (err?.code === 'AGENT_DISCONNECTED' || err?.code === 'MUSE_WEB_SESSION_EXPIRED') {
        const prev = runtimeSnapshots.get(provider) ?? pState.lastVerifiedSnapshot ?? {};
        const nextSnap = {
          ...prev,
          authenticated: false,
          eligible: false,
          sessionExpired: err?.code === 'MUSE_WEB_SESSION_EXPIRED',
          state: 'OFF',
          lastError: { code: err.code, message: err.message }
        };
        runtimeSnapshots.set(provider, nextSnap);
        pState.lastVerifiedSnapshot = nextSnap;
      }
      savePersisted();
      throw err;
    }
  }

  return {
    getStatus,
    verify,
    verifyAll,
    install,
    startLogin,
    pollLogin,
    cancelLogin,
    confirmSession,
    setWorkspaceUrl,
    createAssistedHandoff,
    submitAssistedResponse,
    selectProfile,
    selectModel,
    setAuthMode,
    checkUpdates,
    disconnect,
    executeProvider,
    setMuseConnectorStatusProvider
  };
}
