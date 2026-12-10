// Modular Bot & Automation Architecture — MR AUTOPOST CLOUD
// Strictly enforces execution tier priority, explicit owner authorization, per-user/per-channel isolation,
// bounded retries, pause/cancel states, evidence recording, and hard blocks on any prohibited capability.
// ZERO external bots are pre-registered by default.

import { randomUUID } from 'node:crypto';

export const EXECUTION_PRIORITY = Object.freeze([
  'official_api',
  'official_connector',
  'permitted_automation',
  'human_intervention'
]);

export const PROHIBITED_BOT_CAPABILITIES = Object.freeze([
  'captcha_bypass',
  'anti_bot_evasion',
  'cookie_extraction',
  'session_theft',
  'credential_harvesting',
  'arbitrary_fs_read',
  'billing_activation'
]);

export const AUTOMATION_JOB_STATES = Object.freeze([
  'queued',
  'prevalidated',
  'authorized',
  'running',
  'paused',
  'awaiting_verification',
  'verified',
  'failed',
  'cancelled'
]);

const fail = (code, message, status = 400) =>
  Object.assign(new Error(message || code), { code, status });

export function validateBotAdapterContract(adapter) {
  if (!adapter || typeof adapter !== 'object') {
    throw fail('AUTOMATION_ADAPTER_INVALID', 'El adaptador debe ser un objeto válido.');
  }
  const id = String(adapter.adapterId || '').trim();
  if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(id)) {
    throw fail('AUTOMATION_ADAPTER_ID_INVALID', 'adapterId inválido (usa a-z, 0-9, - o _).');
  }
  if (!EXECUTION_PRIORITY.includes(adapter.tier)) {
    throw fail('AUTOMATION_TIER_INVALID', `Nivel no permitido: ${adapter.tier}`);
  }
  const caps = Array.isArray(adapter.capabilities) ? adapter.capabilities.map(String) : [];
  const forbidden = caps.filter((c) => PROHIBITED_BOT_CAPABILITIES.includes(c));
  if (forbidden.length > 0) {
    throw fail(
      'AUTOMATION_PROHIBITED_CAPABILITY',
      `Capacidades prohibidas rechazadas: ${forbidden.join(', ')}`,
      403
    );
  }
  if (adapter.requiresExplicitOwnerAuth === false) {
    throw fail('AUTOMATION_OWNER_AUTH_REQUIRED', 'Todo adaptador debe exigir autorización explícita del propietario.', 403);
  }
  return {
    adapterId: id,
    name: String(adapter.name || id).slice(0, 80),
    tier: adapter.tier,
    priorityRank: EXECUTION_PRIORITY.indexOf(adapter.tier),
    capabilities: [...new Set(caps)],
    allowedActions: Array.isArray(adapter.allowedActions) ? [...new Set(adapter.allowedActions.map(String))] : [],
    maxRetries: Math.max(0, Math.min(3, Number.isInteger(adapter.maxRetries) ? adapter.maxRetries : 1)),
    requiresExplicitOwnerAuth: true
  };
}

export function createAutomationRegistry({ now = Date.now } = {}) {
  const adapters = new Map();
  const jobs = new Map();

  function registerAdapter(adapter) {
    const clean = validateBotAdapterContract(adapter);
    adapters.set(clean.adapterId, clean);
    return { ...clean };
  }

  function listAdapters() {
    return [...adapters.values()].sort((a, b) => a.priorityRank - b.priorityRank);
  }

  function enqueueJob({
    channelId,
    userId,
    adapterId = null,
    tier = 'official_api',
    action,
    payload = {},
    prevalidated = false,
    authorizedByOwner = false,
    maxRetries = 1
  } = {}) {
    const ch = String(channelId || '').trim();
    const uid = String(userId || '').trim();
    const act = String(action || '').trim();
    if (!ch || !uid) throw fail('AUTOMATION_ISOLATION_CONTEXT_REQUIRED', 'channelId y userId son obligatorios para aislar la tarea.');
    if (!act) throw fail('AUTOMATION_ACTION_REQUIRED', 'action es obligatoria.');
    if (PROHIBITED_BOT_CAPABILITIES.includes(act)) {
      throw fail('AUTOMATION_PROHIBITED_CAPABILITY', `Acción prohibida rechazada: ${act}`, 403);
    }
    if (!EXECUTION_PRIORITY.includes(tier)) {
      throw fail('AUTOMATION_TIER_INVALID', `Nivel de ejecución inválido: ${tier}`);
    }
    if (prevalidated !== true) {
      throw fail('AUTOMATION_PREVALIDATION_REQUIRED', 'La tarea debe superar validaciones previas antes de entrar a la cola.');
    }
    if (authorizedByOwner !== true) {
      throw fail('AUTOMATION_AUTHORIZATION_REQUIRED', 'Se requiere autorización explícita del propietario.');
    }
    if (adapterId) {
      const reg = adapters.get(adapterId);
      if (!reg) throw fail('AUTOMATION_ADAPTER_NOT_FOUND', `Adaptador no registrado: ${adapterId}`, 404);
      if (reg.allowedActions.length && !reg.allowedActions.includes(act)) {
        throw fail('AUTOMATION_ACTION_FORBIDDEN', `Acción no autorizada para ${adapterId}: ${act}`, 403);
      }
      tier = reg.tier;
    }

    const operationId = `op_${randomUUID()}`;
    const ts = new Date(now()).toISOString();
    const job = {
      operationId,
      channelId: ch,
      userId: uid,
      adapterId: adapterId || null,
      tier,
      priorityRank: EXECUTION_PRIORITY.indexOf(tier),
      action: act,
      payloadSummary: typeof payload === 'object' && payload !== null ? Object.keys(payload).slice(0, 12) : [],
      state: 'authorized',
      attempts: 0,
      maxRetries: Math.max(0, Math.min(3, Number(maxRetries) || 0)),
      evidence: [],
      verification: null,
      pauseRequested: false,
      cancelRequested: false,
      createdAt: ts,
      updatedAt: ts
    };
    jobs.set(operationId, job);
    return { ...job };
  }

  function assertScope(job, { channelId, userId }) {
    if (!job) throw fail('AUTOMATION_JOB_NOT_FOUND', 'Operación no encontrada.', 404);
    if (channelId && job.channelId !== channelId) {
      throw fail('AUTOMATION_CHANNEL_ISOLATION_VIOLATION', 'No se permite cruzar operaciones entre canales.', 403);
    }
    if (userId && job.userId !== userId) {
      throw fail('AUTOMATION_USER_ISOLATION_VIOLATION', 'No se permite acceder a operaciones de otro usuario.', 403);
    }
  }

  function recordExecutionAttempt(operationId, { channelId = null, userId = null, ok, evidence = null, errorCode = null } = {}) {
    const job = jobs.get(operationId);
    assertScope(job, { channelId, userId });
    if (job.cancelRequested || job.state === 'cancelled') {
      throw fail('AUTOMATION_JOB_CANCELLED', 'La operación fue cancelada.', 409);
    }
    if (job.pauseRequested || job.state === 'paused') {
      throw fail('AUTOMATION_JOB_PAUSED', 'La operación está en pausa.', 409);
    }
    job.attempts += 1;
    job.updatedAt = new Date(now()).toISOString();
    if (ok) {
      job.state = 'awaiting_verification';
      if (evidence) job.evidence.push({ ...evidence, recordedAt: job.updatedAt });
    } else {
      const canRetry = job.attempts <= job.maxRetries;
      job.state = canRetry ? 'authorized' : 'failed';
      job.evidence.push({ errorCode: errorCode || 'EXECUTION_FAILED', recordedAt: job.updatedAt, attempt: job.attempts });
    }
    return { ...job };
  }

  function recordVerification(operationId, { channelId = null, userId = null, verified, detail = null } = {}) {
    const job = jobs.get(operationId);
    assertScope(job, { channelId, userId });
    if (job.state !== 'awaiting_verification') {
      throw fail('AUTOMATION_VERIFICATION_STATE_CONFLICT', 'Solo se verifican operaciones en awaiting_verification.');
    }
    job.verification = { verified: Boolean(verified), detail: detail ? String(detail).slice(0, 240) : null, verifiedAt: new Date(now()).toISOString() };
    job.state = verified ? 'verified' : 'failed';
    job.updatedAt = job.verification.verifiedAt;
    return { ...job };
  }

  function pauseJob(operationId, { channelId = null, userId = null } = {}) {
    const job = jobs.get(operationId);
    assertScope(job, { channelId, userId });
    if (['verified', 'cancelled'].includes(job.state)) return { ...job };
    job.pauseRequested = true;
    job.state = 'paused';
    job.updatedAt = new Date(now()).toISOString();
    return { ...job };
  }

  function cancelJob(operationId, { channelId = null, userId = null } = {}) {
    const job = jobs.get(operationId);
    assertScope(job, { channelId, userId });
    if (job.state === 'verified') return { ...job };
    job.cancelRequested = true;
    job.state = 'cancelled';
    job.updatedAt = new Date(now()).toISOString();
    return { ...job };
  }

  function getJob(operationId, scope = {}) {
    const job = jobs.get(operationId);
    assertScope(job, scope);
    return { ...job };
  }

  function listJobs({ channelId = null, userId = null } = {}) {
    return [...jobs.values()]
      .filter((j) => (!channelId || j.channelId === channelId) && (!userId || j.userId === userId))
      .map((j) => ({ ...j }));
  }

  return {
    registerAdapter,
    listAdapters,
    enqueueJob,
    recordExecutionAttempt,
    recordVerification,
    pauseJob,
    cancelJob,
    getJob,
    listJobs
  };
}
