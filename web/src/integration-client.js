// Cliente de la API de simulación (contracts/simulation-http.d.ts). Solo metadatos mínimos: nunca se envían archivos,
// nombres, rutas ni texto original. Mismo origen, cookie HttpOnly de sesión + cabecera CSRF en los POST.
// `configureClient` permite apuntar a otro servidor y a otro `fetch` (pruebas contra el servidor real de Codex en Node).
const cfg = { base: '', fetchImpl: (...args) => globalThis.fetch(...args) };
let csrf;
let ownerSecret = null; // operator secret stays in this tab's memory; never written to storage.

export function configureClient({ base = '', fetchImpl } = {}) {
  cfg.base = base; csrf = undefined; ownerSecret = null;
  if (fetchImpl) cfg.fetchImpl = fetchImpl;
}

/** Error del backend: `code` es el código de dominio (se traduce con errors-es.js); nunca se muestra su detalle técnico. */
export class ApiError extends Error {
  constructor(code, status) { super(`Simulación bloqueada: ${code}`); this.name = 'ApiError'; this.code = code; this.status = status; }
}

async function bootstrap(signal = null) {
  if (csrf) return;
  const response = await cfg.fetchImpl(`${cfg.base}/api/v1/demo/bootstrap`, { cache: 'no-store', credentials: 'same-origin', ...(signal?{signal}:{}) });
  if (!response.ok) throw new ApiError('DEMO_SESSION_REQUIRED', response.status);
  const data = await response.json();
  if (data.mode !== 'simulation') throw new ApiError('SERVER_MODE_UNEXPECTED', 0);
  csrf = data.csrf;
}

async function call(method, path, body, retried = false, signal = null) {
  await bootstrap(signal);
  const init = { method, credentials: 'same-origin', cache: 'no-store', ...(signal?{signal}:{}),
    headers: { ...(method === 'POST' ? { 'content-type': 'application/json', 'x-csrf-token': csrf } : {}),
      ...((path.startsWith('/api/v1/local/publishing/') || path.startsWith('/api/v1/local/hybrid/')) && ownerSecret ? { 'x-mr-owner-secret': ownerSecret } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
  const response = await cfg.fetchImpl(cfg.base + path, init);
  let data = {}; try { data = await response.json(); } catch { /* cuerpo vacío o no JSON */ }
  if (response.status === 401 && data.code === 'DEMO_SESSION_REQUIRED' && !retried) { csrf = undefined; if(method==='POST'&&path.startsWith('/api/v1/local/')&&body?.action!=='status')throw new ApiError('DEMO_SESSION_REQUIRED',401); return call(method, path, body, true, signal); } // la sesión de demo caduca a los 30 min
  if (!response.ok) throw new ApiError(data.code ?? String(response.status), response.status);
  return data;
}
const request = (path, body) => call('POST', path, body);

// Explicit, neutral fixture only. No user files, credentials or real API calls.
export const runEditorialPilot = () => request('/api/v1/demo/editorial-pilot', { confirmed: true });

export async function submitSimulation(channel, jobs, rec, consent) {
  const items = jobs.map(job => ({ target: job.target,
    accountId: channel.cuentas?.[job.platform]?.accountId ?? null,
    contentDigest: job.digest,
    ...(job.format === 'photos' ? { components: rec.images.map(image => ({
      order: image.order, digest: image.digest })) } : {}) }));
  if (items.some(item => !/^[a-f0-9]{64}$/.test(item.contentDigest ?? '')))
    throw new ApiError('INVALID_DIGEST', 0); // falta SHA-256 de un archivo: volver a seleccionar la carpeta
  return request('/api/v1/simulations', { channelId: channel.id,
    approved: consent === true, consent: consent === true, items });
}

export async function updatePause(scope, channelId, paused) {
  return request('/api/v1/demo/pause', { scope, channelId, paused });
}

/** GET /api/v1/channels → { channels: [{id, role, paused, accounts:[{id, platform, oauthStatus}]}] } */
export const loadChannels = () => call('GET', '/api/v1/channels');
/** GET /api/v1/capabilities → { platforms: registro de capacidades (cerrado por defecto) } */
export const loadCapabilities = () => call('GET', '/api/v1/capabilities');
/** GET /api/v1/publications?channelId= → { publications: [{idempotencyKey, target, state, blockers, remoteAction}] } */
export const loadPublications = (channelId) => call('GET', `/api/v1/publications?channelId=${encodeURIComponent(channelId)}`);

/** Transferencia SIMULADA de metadatos: solo cuenta bytes; no se envía ningún byte ni se llega a `transferred`. */
export const beginTransfer = ({ channelId, idempotencyKey, byteCount, chunkBytes }) =>
  request('/api/v1/transfers/init', { channelId, idempotencyKey, byteCount, chunkBytes });
export const confirmChunk = ({ sessionId, offset, length }) =>
  request('/api/v1/transfers/confirm', { sessionId, offset, length });

/** Motor Inteligente Gemini: consultas y planificación del mismo origen (cero inferencia en reposo). */
export const loadAiStatus = (channelId = '') =>
  call('GET', channelId ? `/api/v1/ai/status?channelId=${encodeURIComponent(channelId)}` : '/api/v1/ai/status');
export const loadAiCalendar = ({ channelId, view = 'monthly', year, month, startDate, markets = [] }) => {
  const qs = new URLSearchParams({ channelId, view });
  if (year) qs.set('year', String(year));
  if (month) qs.set('month', String(month));
  if (startDate) qs.set('startDate', String(startDate));
  if (markets.length) qs.set('markets', markets.join(','));
  return call('GET', `/api/v1/ai/calendar?${qs.toString()}`);
};
export const loadAiMemory = (channelId, timezone = 'America/Lima') =>
  call('GET', `/api/v1/ai/memory?channelId=${encodeURIComponent(channelId)}&timezone=${encodeURIComponent(timezone)}`);
export const requestEditorialPlan = (payload) => request('/api/v1/ai/editorial/plan', payload);
export const recommendAiCalendarSlots = (payload) => request('/api/v1/ai/calendar/recommend', payload);
export const recordAiMetrics = (payload) => request('/api/v1/ai/metrics', payload);

// Only explicit local account verification; read-only, no persistence.
export const checkLocalAccount = (platform,token,version,options={}) => request('/api/v1/local/account-check',{platform,token,version,...options});

export const sendYoutubeCaptions = body => request('/api/v1/local/youtube-captions',body);

export const localAiConnection = body => request('/api/v1/local/ai-connection',body);

export const startYoutubeOAuth = body => request('/api/v1/local/oauth/youtube/start',body);

export const loadConnectionsOverview = (channelId = 'demo') =>
  call('GET', `/api/v1/local/connections?channelId=${encodeURIComponent(channelId)}`);

export const runConnectionAction = (payload) =>
  request('/api/v1/local/connections/action', payload);

export const updateConnectionMonitor = (payload) =>
  request('/api/v1/local/connections/monitor', payload);

export const loadConnectionAlerts = ({ channelId = '', status = 'all', provider = '' } = {}) => {
  const qs = new URLSearchParams({ status });
  if (channelId) qs.set('channelId', channelId);
  if (provider) qs.set('provider', provider);
  return call('GET', `/api/v1/local/alerts?${qs.toString()}`);
};

export const clearResolvedAlerts = (payload = {}) =>
  request('/api/v1/local/alerts/clear', payload);

export const getYoutubeOAuthStatus=body=>request('/api/v1/local/oauth/youtube/status',body);

export const channelProfiles=body=>request('/api/v1/local/channel-profiles',body);

export const loadScheduleContext = channelId => request('/api/v1/local/schedule-context',{channelId});

export const loadWorkflowReadiness = channelId => call('GET','/api/v1/local/workflow-readiness?channelId='+encodeURIComponent(channelId));

export const loadRealBrands = () =>
  call('GET', '/api/v1/local/brands');

export const loadBrandsOverview = () =>
  call('GET', '/api/v1/local/brands/overview');

export const loadYoutubePlaylists = (channelId) =>
  call('GET', `/api/v1/local/youtube-playlists?channelId=${encodeURIComponent(channelId)}`);

export const runBrandAction = (payload) =>
  request('/api/v1/local/brands/action', payload);

export const loadZernioStatus = () =>
  call('GET', '/api/v1/local/zernio/status');

export const runZernioAction = (payload) =>
  request('/api/v1/local/zernio/action', payload);

export const loadHybridPreflight = (channelId) =>
  call('GET', `/api/v1/local/hybrid/preflight?channelId=${encodeURIComponent(channelId)}`);

export const loadHybridJobs = (channelId) =>
  call('GET', `/api/v1/local/hybrid/jobs?channelId=${encodeURIComponent(channelId)}`);

export const reconcileHybridJobs = (channelId) =>
  request('/api/v1/local/hybrid/reconcile', { channelId });

export const executeHybridItem = (body) =>
  request('/api/v1/local/hybrid/execute-item', body);

export const initHybridStream = (body) =>
  request('/api/v1/local/hybrid/stream/init', body);

export async function uploadHybridStreamAsset({ streamSessionId, role, file, order = 1, signal } = {}) {
  await bootstrap();
  if ((!ownerSecret && !ownerSessionUnlocked) || !file) throw new ApiError('OWNER_AUTH_REQUIRED', 403);
  const response = await cfg.fetchImpl(`${cfg.base}/api/v1/local/hybrid/stream/${encodeURIComponent(streamSessionId)}/asset`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    body: file,
    headers: {
      'content-type': 'application/octet-stream',
      'x-csrf-token': csrf,
      ...(ownerSecret ? { 'x-mr-owner-secret': ownerSecret } : {}),
      'x-mr-asset-role': String(role),
      'x-mr-asset-order': String(order),
      'x-mr-asset-mime': String(file.type || 'image/jpeg'),
      'x-mr-asset-name': String(file.name || (role === 'cover' ? 'cover.jpg' : `slide_${order}.jpg`))
    }
  });
  let data = {}; try { data = await response.json(); } catch {}
  if (!response.ok) throw new ApiError(data.code ?? String(response.status), response.status);
  return data;
}

export async function executeHybridStreamSession({ streamSessionId, file = null, signal } = {}) {
  await bootstrap();
  if (!ownerSecret && !ownerSessionUnlocked) throw new ApiError('OWNER_AUTH_REQUIRED', 403);
  const hasFile = Boolean(file && typeof file.size === 'number' && file.size > 0);
  const response = await cfg.fetchImpl(`${cfg.base}/api/v1/local/hybrid/stream/${encodeURIComponent(streamSessionId)}/execute`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    ...(hasFile ? { body: file } : {}),
    headers: {
      'x-csrf-token': csrf,
      ...(ownerSecret ? { 'x-mr-owner-secret': ownerSecret } : {}),
      ...(hasFile ? { 'content-type': 'application/octet-stream', 'x-mr-media-size': String(file.size) } : { 'content-type': 'application/json' })
    }
  });
  let data = {}; try { data = await response.json(); } catch {}
  if (!response.ok) throw new ApiError(data.code ?? String(response.status), response.status);
  return data;
}

export async function executeHybridStream({ brandId, approved = true, item, file, signal } = {}) {
  await bootstrap();
  if ((!ownerSecret && !ownerSessionUnlocked) || !file) throw new ApiError('OWNER_AUTH_REQUIRED', 403);
  const metaJson = JSON.stringify({ brandId, approved, item });
  const metaBytes = new TextEncoder().encode(metaJson);
  let bin = '';
  for (let i = 0; i < metaBytes.length; i += 0x8000) bin += String.fromCharCode(...metaBytes.subarray(i, i + 0x8000));
  const metaB64Url = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const response = await cfg.fetchImpl(`${cfg.base}/api/v1/local/hybrid/execute-stream`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    body: file,
    headers: {
      'content-type': 'application/octet-stream',
      'x-csrf-token': csrf,
      ...(ownerSecret ? { 'x-mr-owner-secret': ownerSecret } : {}),
      'x-mr-hybrid-meta': metaB64Url,
      'x-mr-media-size': String(file.size)
    }
  });
  let data = {}; try { data = await response.json(); } catch {}
  if (!response.ok) throw new ApiError(data.code ?? String(response.status), response.status);
  return data;
}

export const confirmHybridAssisted = (body) =>
  request('/api/v1/local/hybrid/confirm-assisted', body);

let ownerSessionUnlocked = false;
export const setPublishingOwnerSecret = value => { ownerSecret = typeof value === 'string' ? value : null; };
export const loadOwnerAuthStatus = async () => {
  const s = await call('GET', '/api/v1/local/owner-auth/status');
  ownerSessionUnlocked = Boolean(s?.unlocked);
  return s;
};
export const setupOwnerApprovalKey = async (body) => {
  const s = await request('/api/v1/local/owner-auth/setup', body);
  ownerSessionUnlocked = Boolean(s?.unlocked);
  return s;
};
export const authorizeOwnerSession = async (body) => {
  const s = await request('/api/v1/local/owner-auth/authorize', body);
  ownerSessionUnlocked = Boolean(s?.unlocked);
  return s;
};
export const changeOwnerApprovalKey = async (body) => {
  const s = await request('/api/v1/local/owner-auth/change', body);
  ownerSessionUnlocked = Boolean(s?.unlocked);
  return s;
};
export const revokeOwnerSession = async () => {
  const s = await request('/api/v1/local/owner-auth/revoke', {});
  ownerSessionUnlocked = Boolean(s?.unlocked);
  return s;
};
export const requestOwnerKeyRecovery = () => request('/api/v1/local/owner-auth/recovery/request', {});
export const confirmOwnerKeyRecovery = async (body) => {
  const s = await request('/api/v1/local/owner-auth/recovery/confirm', body);
  ownerSessionUnlocked = Boolean(s?.unlocked);
  return s;
};
export const loadPublishingAvailability = () => call('GET','/api/v1/local/publishing/availability');
export const approveOfficialBatch = body => request('/api/v1/local/publishing/approve',body);
export const reconcileOfficialTransfer = body => request('/api/v1/local/publishing/reconcile-transfer',body);
export const scheduleOfficialCaptions = body => request('/api/v1/local/publishing/captions',body);
export const scheduleVerifiedOfficial = body => request('/api/v1/local/publishing/schedule',body);
export const reconcileOfficialRemote = body => request('/api/v1/local/publishing/reconcile-remote',body);
export const loadOfficialPublications = brandId => call('GET',`/api/v1/local/publishing/items?brandId=${encodeURIComponent(brandId)}`);

/** Raw File/Blob to the same-origin streaming endpoint. Progress means bytes read for transfer, not remote acceptance. */
export async function transferOfficialMedia({ brandId, id, file, offset = 0, onProgress, signal }) {
  await bootstrap();
  if ((!ownerSecret && !ownerSessionUnlocked) || !file?.slice) throw new ApiError('OWNER_AUTH_REQUIRED',403);
  onProgress?.(offset,file.size);
  const poll=setInterval(()=>void call('GET',`/api/v1/local/publishing/progress/${encodeURIComponent(id)}?brandId=${encodeURIComponent(brandId)}`)
    .then(status=>onProgress?.(status.bytesForwarded,status.total)).catch(()=>{}),750);
  let response;
  try{response=await cfg.fetchImpl(`${cfg.base}/api/v1/local/publishing/transfer/${encodeURIComponent(id)}`,{
    method:'POST',credentials:'same-origin',cache:'no-store',signal,body:file.slice(offset),
    headers:{'content-type':'application/octet-stream','x-csrf-token':csrf,...(ownerSecret?{'x-mr-owner-secret':ownerSecret}:{}),
      'x-mr-brand-id':brandId,'x-mr-offset':String(offset),'x-mr-media-size':String(file.size-offset)}
  });}catch{throw new ApiError('TRANSFER_UNCERTAIN',0);}finally{clearInterval(poll);}
  let data={};try{data=await response.json();}catch{}
  if(!response.ok)throw new ApiError(data.code??'TRANSFER_UNCERTAIN',response.status);
  onProgress?.(file.size,file.size);
  return data;
}

export const chatgptAccountAction = payload => request('/api/v1/local/oauth/chatgpt',payload);

export const loadLocalAgentsStatus = () => call('GET', '/api/v1/local/agents/status');
export const runLocalAgentAction = (payload) => request('/api/v1/local/agents/action', payload);
export const runLocalAgentsConsensus = (payload) => request('/api/v1/local/agents/consensus', payload);
export const loadEditorialBatch = ({ channelId = '', batchId = '' } = {}) => {
  const qs = new URLSearchParams();
  if (channelId) qs.set('channelId', channelId);
  if (batchId) qs.set('batchId', batchId);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return call('GET', `/api/v1/local/agents/batch${suffix}`, undefined, false, AbortSignal.timeout(12000));
};
export const runEditorialBatchAction = (payload) => request('/api/v1/local/agents/batch', payload);
export const retryMissingBatchPieces = (batchId, updatedPieces = []) =>
  request('/api/v1/local/agents/batch', { action: 'retry_missing', batchId, updatedPieces });
export const recognizeMediaPiece = (payload) => request('/api/v1/local/media/recognize', payload);
export const runLabPreflight = (payload) => request('/api/v1/local/lab/preflight', payload);
export const loadBrainChannelAnalysis = ({ channelId = '', jobId = '' } = {}) => {
  const qs = new URLSearchParams();
  if (channelId) qs.set('channelId', channelId);
  if (jobId) qs.set('jobId', jobId);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return call('GET', `/api/v1/local/brain/analyze${suffix}`);
};
export const runBrainChannelAnalysis = ({ channelId, includeYoutubeResearch = true, primaryLanguage = null, targetLanguage = null, operatorTimezone = 'America/Lima', forceRefresh = false, async = true, allowDegradedWithoutGemini = false } = {}) =>
  request('/api/v1/local/brain/analyze', { channelId, includeYoutubeResearch, primaryLanguage, targetLanguage, operatorTimezone, forceRefresh, async, allowDegradedWithoutGemini });
export const runBrainAnalysisAction = ({ action, jobId, channelId = null, reason = '', allowDegradedWithoutGemini = false } = {}) =>
  request('/api/v1/local/brain/analyze', { action, jobId, channelId, reason, allowDegradedWithoutGemini });
export const loadVaultHealth = () => call('GET', '/api/v1/local/vault/health');
